import { get, put, BlobPreconditionFailedError } from "@vercel/blob";
import type { SnapshotStore } from "./sqlite-d1";

// All functions share one private SQLite snapshot. Read the origin and use
// conditional writes, so simultaneous requests cannot overwrite each other.
export const vercelStore: SnapshotStore = {
  async getWithMetadata(key) {
    const result = await get(key, { access: "private", useCache: false });
    if (!result) return null;
    if (result.statusCode !== 200 || !result.blob.etag) throw new Error("Invalid database snapshot");
    return { data: await new Response(result.stream).arrayBuffer(), etag: result.blob.etag };
  },
  async set(key, data, { onlyIfMatch, onlyIfNew }) {
    if (!onlyIfNew && !onlyIfMatch) throw new Error("Missing snapshot version");
    try {
      await put(key, Buffer.from(data), {
        access: "private", addRandomSuffix: false, contentType: "application/octet-stream",
        ...(onlyIfMatch ? { ifMatch: onlyIfMatch } : { allowOverwrite: false }),
      });
      return { modified: true };
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) return { modified: false };
      // Concurrent first requests may both see a missing initial snapshot.
      if (onlyIfNew && await this.getWithMetadata(key, { type: "arrayBuffer", consistency: "strong" })) {
        return { modified: false };
      }
      throw error;
    }
  },
};
