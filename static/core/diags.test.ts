// nabic's diagnostics as the output has them, and the language
// server's as LSP has them, both as the editor's Diag.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Text } from "@codemirror/state";
import { fromLsp, parseDiags } from "./diags.ts";

test("nabic's text", () => {
  const d = parseDiags("error[E0040]: mismatched types\n  --> util.nabi:2:5\n   |\n 2 |     x\n   |     ^^^ here\n   = help: drop it\nerror: could not build main (1 error)\n");
  assert.deepEqual(d, [{ kind: "error[E0040]", warn: false, head: "mismatched types", notes: [["here", "here"], ["help", "drop it"]], line: 2, col: 5, len: 3, file: "util.nabi" }]);
});

test("nabils' diagnostics", () => {
  const doc = Text.of(["fn main() {", '    let é: i32 = "s";', "}"]);
  const d = fromLsp(doc, "main.nabi", {
    range: { start: { line: 1, character: 17 }, end: { line: 1, character: 20 } },
    severity: 1,
    code: "E0040",
    message: "mismatched types: `let é` expects `i32`, found `str`\nhelp: drop `: i32`\nsomething else",
  });
  assert.deepEqual(d, { file: "main.nabi", kind: "error[E0040]", warn: false, head: "mismatched types: `let é` expects `i32`, found `str`", notes: [["help", "drop `: i32`"], ["note", "something else"]], line: 2, col: 18, len: 3 });
  const w = fromLsp(doc, "main.nabi", { range: { start: { line: 0, character: 3 }, end: { line: 2, character: 0 } }, severity: 2, message: "unused" });
  assert.equal(w.kind, "warning");
  assert.equal(w.len, 8);
  assert.equal(fromLsp(doc, "main.nabi", { range: { start: { line: 9, character: 0 }, end: { line: 9, character: 1 } }, message: "x" }).line, 0);
});
