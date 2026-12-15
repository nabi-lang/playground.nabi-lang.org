// The language server's host (ls.ts) against a stand-in server, and,
// when NABILS_WASM names a nabils.wasm (beside its nabils.mjs), against
// the real one:
//
//   NABILS_WASM=dl/nabils-0.2.3-wasm32/nabils.wasm npm test
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { Host, packageMap, usedPackages } from "./ls.ts";
import type { Bundle, Diagnostic, Server } from "./ls.ts";

test("package lists and uses", () => {
  assert.deepEqual([...packageMap("json+specfun=special+Bad+x=../y")], [["json", "json"], ["specfun", "special"]]);
  const names = ["json", "stats", "plot"];
  assert.deepEqual(usedPackages("use json;\nfn main() { stats::mean(xs) }", names), ["json", "stats"]);
  assert.deepEqual(usedPackages('// plot::line\nlet s = "json::x"; std::stats::y; jsonx::a; my_plot::b', names), []);
  assert.deepEqual(usedPackages("/* use json */ use  plot::line;", names), ["plot"]);
});

// A stand-in server: what the host sends, the files it writes, and the
// answers a request gets (by method); bind() gives it the host to answer.
interface Stub {
  server: Server;
  sent: { method: string; params: Record<string, unknown> }[];
  files: Record<string, string>;
  bind(h: Host): void;
}
function stub(answers: Record<string, unknown> = {}): Stub {
  const sent: Stub["sent"] = [];
  const files: Record<string, string> = {};
  let h: Host | null = null;
  const server: Server = {
    send(m) {
      const msg = m as { id?: number; method: string; params: Record<string, unknown> };
      sent.push(msg);
      if (msg.id !== undefined) h?.receive({ id: msg.id, result: answers[msg.method] ?? null });
    },
    addFiles: (f) => { Object.assign(files, f); },
    addPackage: (name, f, root = "src/lib.nabi") => {
      for (const [p, t] of Object.entries(f)) files[`/nabi/packages/${name}/${p}`] = t;
      sent.push({ method: "package", params: { name, root } });
      return `/nabi/packages/${name}`;
    },
    addExtern: (name, root) => { sent.push({ method: "extern", params: { name, root } }); },
    dispose: () => {},
  };
  return { server, sent, files, bind: (x) => { h = x; } };
}

test("files are opened, changed and closed as the program changes", () => {
  const s = stub({ "textDocument/definition": { uri: "file:///play/0/util.nabi", range: {} } });
  const got: [string, Diagnostic[]][] = [];
  const h = new Host(s.server, { packages: "", load: async () => null, diagnostics: (f, l) => got.push([f, l]) });
  s.bind(h);
  h.initialize();
  h.sync([["main.nabi", "mod util;\n"], ["util.nabi", "pub fn f() {}\n"]]);
  h.sync([["main.nabi", "mod util;\n"], ["util.nabi", "pub fn f() {}\n"]]);
  h.sync([["main.nabi", "mod util;\nfn main() {}\n"], ["util.nabi", "pub fn f() {}\n"]]);
  const methods = s.sent.map((m) => m.method);
  assert.deepEqual(methods, ["initialize", "initialized", "textDocument/didOpen", "textDocument/didOpen", "textDocument/didChange"]);
  assert.equal(s.files["/play/0/util.nabi"], "pub fn f() {}\n");
  assert.deepEqual(h.ask("definition", "main.nabi", { line: 0, character: 4 }), [{ uri: "util.nabi", targetUri: "util.nabi", range: {} }]);
  assert.equal(h.ask("hover", "nope.nabi", { line: 0, character: 0 }), null);
  h.receive({ method: "textDocument/publishDiagnostics", params: { uri: "file:///play/0/util.nabi", diagnostics: [] } });
  h.receive({ method: "textDocument/publishDiagnostics", params: { uri: "file:///nabi/lib/std/src/lib.nabi", diagnostics: [] } });
  assert.deepEqual(got, [["util.nabi", []]]);
  // a file gone: everything again under a new root, so `mod util;`
  // no longer finds the old one
  s.sent.length = 0;
  h.sync([["main.nabi", "fn main() {}\n"]]);
  assert.deepEqual(s.sent.map((m) => [m.method, (m.params.textDocument as { uri: string }).uri]), [
    ["textDocument/didClose", "file:///play/0/main.nabi"],
    ["textDocument/didClose", "file:///play/0/util.nabi"],
    ["textDocument/didOpen", "file:///play/1/main.nabi"],
  ]);
  assert.equal(h.file("file:///play/0/main.nabi"), null);
});

test("packages the program names are mounted with what they import", async () => {
  const s = stub();
  const asked: string[] = [];
  const bundles: Record<string, Bundle> = {
    stats: { name: "stats", root: "src/lib.nabi", deps: [["linalg", "linalg"], ["specfun", "special"]], files: { "src/lib.nabi": "" } },
    linalg: { name: "linalg", root: "src/lib.nabi", deps: [], files: { "src/lib.nabi": "" } },
    special: { name: "special", root: "src/lib.nabi", deps: [], files: { "src/lib.nabi": "" } },
  };
  const h = new Host(s.server, { packages: "linalg+special+specfun=special+stats+json", load: async (n) => { asked.push(n); return bundles[n] ?? null; }, diagnostics: () => {} });
  s.bind(h);
  h.sync([["main.nabi", "fn main() { stats::mean(xs); json::parse(s) }\n"]]);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(asked.sort(), ["json", "linalg", "special", "stats"]);
  const mounts = s.sent.filter((m) => m.method === "package" || m.method === "extern").map((m) => `${m.method} ${m.params.name}`);
  assert.deepEqual(mounts, ["package linalg", "package special", "extern specfun", "package stats"]);
  // checked again once they are there
  assert.equal(s.sent.at(-1)!.method, "textDocument/didChange");
  // asked once
  h.sync([["main.nabi", "fn main() { stats::mean(xs) }\n"]]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked.length, 4);
});

const wasm = process.env.NABILS_WASM;
test("the real nabils", { skip: !wasm || !existsSync(wasm) ? "NABILS_WASM is not set" : false }, async () => {
  const path = resolve(wasm!);
  const { start } = (await import(pathToFileURL(resolve(dirname(path), "nabils.mjs")).href)) as { start: (w: URL, o: object) => Promise<Server & { idle(): void }> };
  const diags = new Map<string, Diagnostic[]>();
  let h: Host | null = null;
  const server = await start(pathToFileURL(path), { onMessage: (m: Parameters<Host["receive"]>[0]) => h?.receive(m), onStderr: () => {} });
  const greet: Bundle = { name: "greet", root: "src/lib.nabi", deps: [], files: { "src/lib.nabi": "/// Says hello.\npub fn hello() -> str {\n    \"hello\"\n}\n" } };
  h = new Host(server, { packages: "greet", load: async (n) => (n === "greet" ? greet : null), diagnostics: (f, l) => diags.set(f, l) });
  h.initialize();
  const main = "mod util;\nuse greet::hello;\n\nfn main() {\n    let v = util::twice(2);\n    println(hello());\n}\n\nfn bad() {\n    let s: i32 = hello();\n}\n";
  h.sync([["main.nabi", main], ["util.nabi", "pub fn twice(n: i32) -> i32 {\n    n * 2\n}\n"]]);
  await new Promise((r) => setTimeout(r, 50));
  server.idle();
  const d = diags.get("main.nabi") ?? [];
  assert.equal(d.length, 1, JSON.stringify(d));
  assert.equal(d[0]!.range.start.line, 9);
  assert.match(d[0]!.message, /mismatched types/);
  assert.deepEqual(diags.get("util.nabi"), []);
  // fixed: warnings only; the requests answer on a program that checks
  h.sync([["main.nabi", main.replace(": i32", "")], ["util.nabi", "pub fn twice(n: i32) -> i32 {\n    n * 2\n}\n"]]);
  server.idle();
  assert.deepEqual(diags.get("main.nabi")?.map((x) => x.severity), [2, 2, 2]);
  const def = h.ask("definition", "main.nabi", { line: 4, character: 19 }) as { uri: string }[];
  assert.equal(def[0]!.uri, "util.nabi");
  const hover = h.ask("hover", "main.nabi", { line: 5, character: 13 }) as { contents: { value: string } };
  assert.match(hover.contents.value, /fn hello\(\) -> str/);
  const comp = h.ask("completion", "main.nabi", { line: 4, character: 18 }) as { items?: { label: string }[] } | { label: string }[];
  const items = Array.isArray(comp) ? comp : comp.items ?? [];
  assert.ok(items.some((i) => i.label.startsWith("twice")), JSON.stringify(items.map((i) => i.label)));
  h.dispose();
});
