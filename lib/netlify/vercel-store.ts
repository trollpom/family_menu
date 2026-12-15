import { get, head, put, BlobPreconditionFailedError } from "@vercel/blob";
import type { SnapshotStore } from "./sqlite-d1";

// A download's HTTP ETag can have different quoting or refer to a transfer
// encoding. Keep a content fingerprint so we can reconcile it with the
// authoritative metadata token without ever saving over a newer snapshot.
async function fingerprint(bytes: ArrayBuffer) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
}
async function read(key:string) {
  const result = await get(key, { access: "private", useCache: false });
  if (!result) return null;
  if (result.statusCode !== 200 || !result.blob.etag) throw new Error("Invalid database snapshot");
  const data = await new Response(result.stream).arrayBuffer();
  return { data, etag: result.blob.etag, hash: await fingerprint(data) };
}
async function write(key:string, data:ArrayBuffer, ifMatch?:string) {
  return put(key, Buffer.from(data), {
    access: "private", addRandomSuffix: false, contentType: "application/octet-stream",
    ...(ifMatch ? { ifMatch, allowOverwrite: true } : { allowOverwrite: false }),
  });
}
export const vercelStore: SnapshotStore = {
  async getWithMetadata(key) {
    const current=await read(key);
    return current && {data:current.data, etag:JSON.stringify([current.etag,current.hash])};
  },
  async set(key, data, { onlyIfMatch, onlyIfNew }) {
    if (!onlyIfNew && !onlyIfMatch) throw new Error("Missing snapshot version");
    if (onlyIfNew) {
      try { await write(key,data); return {modified:true}; }
      catch (error) {
        if (await read(key)) return {modified:false};
        throw error;
      }
    }
    const [downloadTag,hash]=JSON.parse(onlyIfMatch!) as [string,string];
    if (!downloadTag || !hash) throw new Error("Missing database ETag");
    try {
      await write(key,data,downloadTag);
      return {modified:true};
    } catch (error) {
      if (!(error instanceof BlobPreconditionFailedError)) throw error;
    }
    const before=(await head(key)).etag;
    if (!before) throw new Error("Missing Blob metadata ETag");
    const fresh=await read(key);
    if (!fresh || fresh.hash!==hash || before!==(await head(key)).etag) return {modified:false};
    const bare=before.replace(/^W\//,'').replace(/^"(.+)"$/,'$1');
    const candidates=new Set([before,bare,'"'+bare+'"']);
    candidates.delete(downloadTag);
    for(const etag of candidates) {
      if(!etag) continue;
      try {
        await write(key,data,etag);
        return {modified:true};
      } catch(error) {
        if (!(error instanceof BlobPreconditionFailedError)) throw error;
      }
    }
    console.warn("Snapshot conflict after metadata check", {different:before!==downloadTag,quoted:before!==bare});
    return {modified:false};
  },
};
