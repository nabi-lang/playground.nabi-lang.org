// The page's nabi-toolchains meta.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseToolchains } from "./toolchains.ts";

test("toolchains and their language servers", () => {
  const [a, b, ...rest] = parseToolchains("0.2.3:0.2.3:abc:def:json+specfun=special,0.2.1:0.2.1:::,bad id:x:y:z:");
  assert.deepEqual(a, {
    id: "0.2.3",
    release: "0.2.3",
    mjs: "/toolchains/0.2.3/nabi.mjs?v=abc",
    ls: { mjs: "/toolchains/0.2.3/nabils.mjs?v=def", wasm: "/toolchains/0.2.3/nabils.wasm?v=def", packages: "/toolchains/0.2.3/packages/" },
    packages: "json+specfun=special",
  });
  assert.deepEqual(b, { id: "0.2.1", release: "0.2.1", mjs: "/toolchains/0.2.1/nabi.mjs", ls: null, packages: "" });
  assert.equal(rest.length, 0);
});
