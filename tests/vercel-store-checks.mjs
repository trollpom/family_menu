import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const code = ts.transpileModule(readFileSync("lib/netlify/vercel-store.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
class BlobPreconditionFailedError extends Error {}
let data = null, version = 0;
const mock = {
  BlobPreconditionFailedError,
  async head(){return {etag:String(version)}},
  async get(key, options) {
    assert.equal(key, "snapshot");
    assert.deepEqual(options, {access: "private", useCache: false});
    return data && {statusCode: 200, stream: new Response(data).body, blob: {etag: '"'+version+'"'}};
  },
  async put(key, bytes, options) {
    assert.equal(options.access, "private");
    assert.equal(options.addRandomSuffix, false);
    if (options.allowOverwrite === false && data) throw Error("already exists");
    if (options.ifMatch && options.ifMatch !== String(version)) throw new BlobPreconditionFailedError();
    data = bytes;
    version++;
  },
};
const out = {};
new Function("exports", "require", code)(out, name => {
  assert.equal(name, "@vercel/blob");
  return mock;
});
const store = out.vercelStore;
const read = () => store.getWithMetadata("snapshot");
const save = async (v, condition) => (await store.set("snapshot", Uint8Array.of(v).buffer, condition)).modified;
assert.equal(await read(), null);
assert.equal(await save(1, {onlyIfNew:true}), true);
assert.equal(await save(2, {onlyIfNew:true}), false);
const { etag } = await read();
assert.equal(await save(3, {onlyIfMatch:etag}), true);
assert.equal(await save(4, {onlyIfMatch:etag}), false);
assert.equal(new Uint8Array((await read()).data)[0], 3);
await assert.rejects(save(5, {}));
console.log("Private Blob adapter passed mocked snapshot and conflict tests");
