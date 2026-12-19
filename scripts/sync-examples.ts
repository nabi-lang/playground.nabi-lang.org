// Copies the example packages of nabi-lang/nabi that run in the browser
// into static/examples/, one program each: src/main.nabi, then each other
// module after a `-- path --` line (the page's multi-file text). Test and
// bench modules (tests.nabi, benches.nabi) are left out; they are
// #[cfg(test)] and the page cannot run them.
//
//   node scripts/sync-examples.ts                  copy at the ref in nabi-examples.rev
//   node scripts/sync-examples.ts --from DIR       copy from a nabi checkout, pin its HEAD
//   node scripts/sync-examples.ts --check [--from DIR]
//                                                  fail if static/examples/ differs
//
// The ref is a release tag (v0.2.6) or a commit. Never edit these
// examples here: change them in nabi's examples/, then sync.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The packages to copy, by their directory in nabi's examples/; each is
// also the page's example name (#example=orbit). Labels are in
// static/ui/text.ts, the order in static/play.tsx.
export const EXAMPLES = ["args-derive", "game-loop", "orbit", "curve-fit", "mandelbrot"];

// The page's limits on a program (src/files.nabi: MAX_FILES; src/main.nabi: MAX_SOURCE).
const MAX_FILES = 16;
const MAX_BYTES = 64 * 1024;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const revFile = path.join(root, "nabi-examples.rev");
const out = path.join(root, "static", "examples");

const args = process.argv.slice(2);
const check = args.includes("--check");
const at = args.indexOf("--from");
const from = at >= 0 ? path.resolve(args[at + 1] ?? "") : null;

const run = (cmd: string, a: string[], cwd?: string): string =>
  execFileSync(cmd, a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

// nabi's examples/ at the pinned ref.
async function examples(): Promise<string> {
  if (from) return path.join(from, "examples");
  const rev = fs.readFileSync(revFile, "utf8").trim();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nabi-examples-"));
  const url = `https://codeload.github.com/nabi-lang/nabi/tar.gz/${rev}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status} ${r.statusText}`);
  fs.writeFileSync(path.join(tmp, "src.tar.gz"), Buffer.from(await r.arrayBuffer()));
  // Only examples/, under the archive's top directory (nabi-<ref>).
  const top = run("tar", ["-tzf", "src.tar.gz"], tmp).split("\n")[0]!.split("/")[0]!;
  run("tar", ["-xzf", "src.tar.gz", `${top}/examples`], tmp);
  return path.join(tmp, top, "examples");
}

// The .nabi files under `dir`, as paths relative to it.
function sources(dir: string, sub = ""): string[] {
  const found: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) found.push(...sources(dir, rel));
    else if (e.name.endsWith(".nabi") && e.name !== "tests.nabi" && e.name !== "benches.nabi") found.push(rel);
  }
  return found;
}

// One package as the page's program text.
function program(dir: string, name: string): string {
  const src = path.join(dir, name, "src");
  const files = sources(src).sort((a, b) => (a === "main.nabi" ? -1 : b === "main.nabi" ? 1 : a < b ? -1 : a > b ? 1 : 0));
  if (files[0] !== "main.nabi") throw new Error(`${name}: no src/main.nabi`);
  if (files.length > MAX_FILES) throw new Error(`${name}: ${files.length} files, the page takes ${MAX_FILES}`);
  for (const f of files) {
    if (f.split("/").length > 2) throw new Error(`${name}: ${f} is more than one directory deep`);
  }
  const text = files
    .map((f, i) => (i === 0 ? "" : `-- ${f} --\n`) + fs.readFileSync(path.join(src, f), "utf8"))
    .join("");
  const whole = `// examples/${name} in github.com/nabi-lang/nabi\n` + text;
  if (Buffer.byteLength(whole) > MAX_BYTES) throw new Error(`${name}: over the page's ${MAX_BYTES} bytes`);
  return whole;
}

const dir = await examples();
let differ = 0;
for (const name of EXAMPLES) {
  const want = program(dir, name);
  const dest = path.join(out, `${name}.nabi`);
  if (check) {
    if (!fs.existsSync(dest) || fs.readFileSync(dest, "utf8") !== want) {
      console.log(`static/examples/${name}.nabi differs from nabi's examples/${name}; run node scripts/sync-examples.ts`);
      differ++;
    }
  } else {
    fs.writeFileSync(dest, want);
  }
}
if (!check) {
  console.log("static/examples/ updated");
  if (from) {
    const git = (...a: string[]): string => run("git", ["-C", from, ...a]);
    if (git("status", "--porcelain", "examples")) console.log(`warning: ${from}/examples has uncommitted changes`);
    fs.writeFileSync(revFile, git("rev-parse", "HEAD") + "\n");
  }
  console.log(`nabi-examples.rev: ${fs.readFileSync(revFile, "utf8").trim()}`);
}
process.exit(differ ? 1 : 0);
