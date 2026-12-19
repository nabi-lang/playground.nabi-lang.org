// The playground page: the editor (editor/, CodeMirror) with the
// program's files as tabs, the compile request and a worker that runs
// the module (core/runner.ts), the toolchain picker, the compiler's
// stages (POST /api/emit) beside the output, examples, and share links
// (a short /p/<id> link the server stores, else the program deflated in
// the link's #fragment). What the script builds besides the editor (the
// transcript, the tabs, the example list, the Run button's face) comes
// from Preact components in ui/, rendered into the page's own elements.
import { render } from "preact";
import { createEditor } from "./editor/view.ts";
import type { Diag } from "./editor/view.ts";
import { workerTransport } from "./editor/transport.ts";
import type { Highlighter } from "./highlight.ts";
import { Examples } from "./ui/examples.tsx";
import { RunLabel } from "./ui/run-label.tsx";
import { Tabs } from "./ui/tabs.tsx";
import { Views } from "./ui/views.tsx";
import { BASE, PREFIX, T } from "./ui/text.ts";
import { MAX_FILES, validName } from "./core/files.ts";
import { can, pack, setting, unpack } from "./core/link.ts";
import { createRunner, failure, noAnswer, query } from "./core/runner.ts";
import { createTranscript } from "./core/transcript.tsx";
import { TOOLCHAINS, chosen, toolchain } from "./core/toolchains.ts";

// An element the page always has.
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
// Elements that keep a pending animation or timer on themselves.
type Resizable = HTMLElement & { rz?: Animation };
type Timed = HTMLButtonElement & { reset?: ReturnType<typeof setTimeout> };
const out = $<HTMLPreElement>("out");
const status = $("status");
const runBtn = $<HTMLButtonElement>("run");
const pick = $<HTMLSelectElement>("example");
const opt = $<HTMLSelectElement>("opt");
const pos = $("pos");
const diagBtn = $<HTMLButtonElement>("diag");
// only when the server has more than one toolchain
const tcPick = document.getElementById("toolchain") as HTMLSelectElement | null;
// The toolchain a request names: "" for the default (the newest).
const tc = (): string => chosen(tcPick?.value ?? "");

// Motion (nabi.css): what changes size after the visitor's first touch
// eases from the old size to the new; before it (load-time state) and
// with reduced motion it snaps. #diag and #reset fade only once live.
const still = matchMedia("(prefers-reduced-motion: reduce)");
let live = false;
function wake(): void {
  if (live) return;
  live = true;
  diagBtn.classList.add("appear");
  $("reset").classList.add("appear");
}
addEventListener("pointerdown", wake, { capture: true, once: true });
addEventListener("keydown", wake, { capture: true, once: true });
// nabiResize of the kit's copy.js: run change, then ease el's width and
// height to the result. One line, cut not wrapped, while it catches up.
function resize(el: Resizable, change: () => void): void {
  const w0 = el.offsetWidth, h0 = el.offsetHeight;
  if (el.rz) el.rz.cancel();
  change();
  const w1 = el.offsetWidth, h1 = el.offsetHeight;
  if (!live || still.matches || !el.animate || !w0 || !w1 || (w0 === w1 && h0 === h1)) return;
  const from: Keyframe = { overflow: "hidden", whiteSpace: "nowrap", textOverflow: "clip" }, to: Keyframe = { ...from };
  if (w0 !== w1) { from.width = `${w0}px`; to.width = `${w1}px`; }
  if (h0 !== h1) { from.height = `${h0}px`; to.height = `${h1}px`; }
  el.rz = el.animate([from, to], { duration: 200, easing: "cubic-bezier(.2,0,0,1)" });
}

// The diagnostics that point into the program: the last failed
// compile's, cleared on the next edit (lint.tsx clears the editor's
// own), or the language server's, as it checks after edits.
let diags: Diag[] = [];
// nabils in a worker (editor/transport.ts), started once the page has
// loaded.
const transport = workerTransport(() => toolchain(tc()));

const editor = createEditor($("editor"), {
  labelledBy: "ed-label",
  describedBy: "ed-help diag",
  run: () => { void run(); },
  changed: () => {
    if (diags.length && !transport.live()) { diags = []; showDiagCount(); }
    keep();
  },
  moved: (line, col) => { pos.textContent = T.pos(line, col); },
  transport,
  diagnosed: (list) => { diags = list; showDiagCount(); },
  files: () => drawTabs(),
});

// The files as tabs above the editor; the label screen readers hear
// names the one shown.
const tabs = $("tabs");
const edFile = $("ed-file");
// the markup's own stand-ins go; Preact draws these from here on
tabs.textContent = "";
function drawTabs(): void {
  edFile.textContent = editor.current();
  render(<Tabs names={editor.names()} current={editor.current()} open={(n) => editor.open(n)} add={addFile} remove={removeFile} />, tabs);
}
function addFile(): void {
  if (editor.names().length >= MAX_FILES) { say(T.tooManyFiles(MAX_FILES), "bad"); return; }
  const raw = prompt(T.newFileAsk, "util.nabi");
  if (raw === null) return;
  const n = raw.trim().replace(/^\.\//, "");
  const name = n && !n.endsWith(".nabi") ? `${n}.nabi` : n;
  if (!validName(name)) { say(T.badName(raw.trim()), "bad"); return; }
  if (editor.names().includes(name)) { editor.open(name); say(T.taken(name), "bad"); return; }
  editor.add(name);
  editor.focus();
}
function removeFile(n: string): void {
  if (editor.text().includes(`-- ${n} --\n`) && !/^\s*$/.test(fileText(n)) && !confirm(T.removeAsk(n))) return;
  editor.remove(n);
}
// The text of file `n` of the program.
function fileText(n: string): string {
  const all = editor.text();
  const at = all.indexOf(`-- ${n} --\n`);
  if (at < 0) return "";
  const rest = all.slice(at + n.length + 7);
  const next = rest.search(/^-- [a-z_][a-z0-9_/]*\.nabi --$/m);
  return next < 0 ? rest : rest.slice(0, next);
}
// Until the start-up below has put the first code in, typing would be
// lost under it.
editor.setReadOnly(true);

// nabi-syntax's tree-sitter highlighting (highlight.ts), loaded after
// the page; until then, or if it cannot load, the editor's own lexer.
addEventListener("load", () => {
  import("/highlight.js")
    .then(() => globalThis.nabiHighlight)
    .then((h) => { if (h) editor.setHighlighter(h); })
    .catch(() => {});
  transport.wake();
  transport.sync(editor.text());
});

function setDiags(list: Diag[]): void {
  diags = list;
  editor.setDiagnostics(list);
  showDiagCount();
}

function showDiagCount(): void {
  const errs = diags.filter((d) => !d.warn).length, warns = diags.length - errs;
  const parts: string[] = [];
  if (errs) parts.push(T.errors(errs));
  if (warns) parts.push(T.warnings(warns));
  const text = parts.join(", ");
  // keeps its last count while it fades out
  diagBtn.hidden = !text;
  if (text && text !== diagBtn.textContent) resize(diagBtn, () => { diagBtn.textContent = text; });
  diagBtn.classList.toggle("w", !errs && warns > 0);
  diagBtn.title = diags.some((d) => d.line) ? T.firstDiag : "";
}
// Puts the caret at line:col of `file` and scrolls it into view. On
// stacked panes the editor comes back into view too.
function goTo(line: number, col: number, file?: string): void {
  editor.goTo(line, col, file);
  const pane = editor.view.dom.closest(".ed-pane")!.getBoundingClientRect();
  if (pane.top < 0 || pane.bottom > innerHeight) editor.view.dom.closest(".ed-pane")!.scrollIntoView({ block: "nearest" });
}
// The count jumps to the first diagnostic with a place in the source.
diagBtn.addEventListener("click", () => {
  const d = diags.find((x) => x.line);
  if (d) goTo(d.line, d.col, d.file);
});

// What the editor shows: the visitor's own code ("mine", kept in
// localStorage "play.mine"), code from a share link ("link", kept in
// "play.link"), or an example. Picking an example never touches "mine";
// edits to an example are kept per example ("play.ex.<name>") until
// Reset example puts it back.

// An example that uses a package the server does not have is left out:
// main.nabi names them in <meta name="nabi-examples-off">.
const OFF = new Set((document.querySelector<HTMLMetaElement>('meta[name="nabi-examples-off"]')?.content ?? "").split(","));
const EXAMPLES: [file: string, label: string][] = [
  "hello", "sums", "none", "errors", "iter", "structs", "traits", "strings",
  "modules", "input", "words", "arrays", "json", "table", "stats", "linalg",
  "plot", "ode", "signal", "optimize", "science", "units", "literals",
  "operators", "pipe", "gen", "async", "using", "reflect", "derive", "gc",
  "life", "sudoku", "bigint", "interpreter", "error", "try",
].filter((f) => !OFF.has(f)).map((f) => [f, T.examples[f] ?? f]);
// Whole programs from nabi's examples/, copied by scripts/sync-examples.ts
// at the ref in nabi-examples.rev.
const PROGRAMS: [file: string, label: string][] = [
  "args-derive", "game-loop", "orbit", "curve-fit", "mandelbrot",
].filter((f) => !OFF.has(f)).map((f) => [f, T.examples[f] ?? f]);
// "Code from the link" joins the list once there is such code.
let hasLink = false;
const drawExamples = (): void => render(<Examples list={EXAMPLES} programs={PROGRAMS} link={hasLink} />, pick);
drawExamples();
const NAMES = new Set([...EXAMPLES, ...PROGRAMS].map(([file]) => file));

const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem(k, v); } catch {} },
  del(k: string): void { try { localStorage.removeItem(k); } catch {} },
};
const texts = new Map<string, string>();
async function exampleText(file: string): Promise<string> {
  if (!texts.has(file)) {
    // a proxy's error page is not an example
    const res = await fetch(`/examples/${file}.nabi`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    texts.set(file, await res.text());
  }
  return texts.get(file)!;
}

let view = "mine";
let mine = "";
let linked: string | null = null;
const resetBtn = $<HTMLButtonElement>("reset");

// The example a #example=<name> address names, or null. What follows
// the name is ignored: a link pasted from prose often carries a `)` or
// `.` (or its %-escape) along with it.
function exampleIn(hash: string): string | null {
  const m = hash.match(/^#example=([\w-]+)/);
  return m && NAMES.has(m[1]!) ? m[1]! : null;
}
// The address of a view: an example by name, else the bare page. A
// share's or a link's address stays until the first edit.
function addressFor(v: string): string { return NAMES.has(v) ? `${BASE}#example=${v}` : BASE; }
function syncAddress(): void {
  const to = addressFor(view);
  if (location.pathname + location.search + location.hash !== to) history.replaceState(null, "", to);
}

// Untouched Hello world is still Hello world, not "Your code".
function syncPick(): void {
  const text = editor.text();
  pick.value = view === "mine" && text === texts.get("hello") ? "hello" : view;
  resetBtn.hidden = !(NAMES.has(view) && texts.has(view) && text !== texts.get(view));
}
function show(text: string, v: string): void {
  view = v;
  if (v === "mine" || v === "link") store.set("play.view", v);
  editor.load(text);
  diags = [];
  showDiagCount();
  syncPick();
}
function keep(): void {
  const text = editor.text();
  if (view === "mine") { mine = text; store.set("play.mine", mine); }
  else if (view === "link") { linked = text; store.set("play.link", linked); }
  else if (text === texts.get(view)) store.del(`play.ex.${view}`);
  else store.set(`play.ex.${view}`, text);
  syncPick();
  syncAddress();
}
function addLinkOption(): void {
  if (!hasLink) { hasLink = true; drawExamples(); }
}
// An example as last edited here, and what it prints.
async function showExample(name: string): Promise<void> {
  let orig: string;
  editor.setReadOnly(true);
  try { orig = await exampleText(name); } catch { say(T.down, "bad"); return; } finally { editor.setReadOnly(false); }
  show(store.get(`play.ex.${name}`) ?? orig, name);
  const sample = SAMPLE_INPUT[name];
  if (sample && !stdinEd.value.trim()) { setStdin(sample); stdinOpen(true); }
  run(true);
}
pick.addEventListener("change", async () => {
  const v = pick.value;
  if (v === "mine") show(mine, "mine");
  else if (v === "link") show(linked!, "link");
  else await showExample(v);
  syncAddress();
});
// Reset example goes in as one edit, so Undo brings the edits back.
resetBtn.addEventListener("click", () => {
  const orig = texts.get(view);
  if (orig === undefined) return;
  editor.replace(orig);
  editor.goTo(1, 1);
});
// An address typed or pasted over this page's: an example opens here, a
// link's code goes through the start-up below.
addEventListener("hashchange", () => {
  const ex = exampleIn(location.hash);
  if (ex) showExample(ex);
  else if (/^#(code|src)=/.test(location.hash)) location.reload();
  else if (/^#example=/.test(location.hash)) syncAddress();
});

// Safari only lets a click write the clipboard if the write starts in
// the click itself, so the link goes in as a promise; then writeText;
// then false, and the caller shows the link to copy by hand.
async function copyText(text: Promise<string>): Promise<boolean> {
  if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
    try {
      const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return true;
    } catch {}
  }
  try { await navigator.clipboard.writeText(await text); return true; } catch { return false; }
}

const shareBtn = $<Timed>("share");
const shareBar = $<HTMLDivElement>("sharebar");
const shareUrl = $<HTMLInputElement>("share-url");
// The bar slides open (nabi.css .reveal); shut, it is inert.
function shareBarOpen(on: boolean): void {
  shareBar.classList.toggle("open", on);
  (shareBar.firstElementChild as HTMLElement).inert = !on;
}
function label(btn: HTMLElement, text: string): void { resize(btn, () => { btn.textContent = text; }); }
function flash(text: string): void {
  label(shareBtn, text);
  clearTimeout(shareBtn.reset);
  shareBtn.reset = setTimeout(() => label(shareBtn, T.share), 2000);
}
// A short /p/<id> link the server stores; without one (offline, rate
// limited, no store), the code in the link itself.
async function shortLink(src: string, q: string): Promise<string> {
  const res = await fetch("/api/share", { method: "POST", body: src, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const id = res.ok ? (await res.text()).trim() : "";
  if (!/^[a-z2-7]{10}$/.test(id)) throw new Error(`HTTP ${res.status}`);
  return `${location.origin}${PREFIX}/p/${id}${q ? `#${q}` : ""}`;
}
shareBtn.addEventListener("click", async () => {
  const q = [opt.value !== "0" ? `opt=${opt.value}` : "", tc() ? `toolchain=${tc()}` : ""].filter(Boolean).join("&");
  const src = editor.text();
  const link = shortLink(src, q).catch(() => pack(src).then((frag) => `${location.origin}${BASE}#${frag}${q ? `&${q}` : ""}`));
  const copied = await copyText(link);
  let url: string;
  try { url = await link; } catch { flash(T.shareFailed); return; }
  history.replaceState(null, "", url);
  if (copied) { shareBarOpen(false); flash(T.copied); return; }
  shareUrl.value = url;
  shareBarOpen(true);
  shareUrl.focus({ preventScroll: true });
  shareUrl.select();
});
$("share-close").addEventListener("click", () => { shareBarOpen(false); shareBtn.focus(); });
shareUrl.addEventListener("keydown", (ev) => { if (ev.key === "Escape") $("share-close").click(); });


function say(text: string, kind?: string): void {
  if (text !== status.textContent) resize(status, () => { status.textContent = text; });
  status.dataset.kind = kind || "";
}

// The output transcript (core/transcript.tsx); Copy once it has text.
const copyBtn = $<Timed>("copy-out");
const transcript = createTranscript(out, () => { copyBtn.disabled = false; }, (file, line, col) => goTo(line, col, file));
const print = transcript.print;
const showRich = transcript.rich;
const clearOut = transcript.clear;
$("clear").addEventListener("click", () => { clearOut(); copyBtn.disabled = true; say(""); });

copyBtn.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(out.innerText); label(copyBtn, T.copyDone); }
  catch { label(copyBtn, T.copyFailed); }
  clearTimeout(copyBtn.reset);
  copyBtn.reset = setTimeout(() => label(copyBtn, T.copy), 2000);
});

// Diagnostics in the output, and in the editor.
function showErrors(text: string): void {
  setDiags(transcript.errors(text));
}

// While a run is in flight the Run button is Stop.
const RUN_TITLE = T.runTitle(/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Enter" : "Ctrl+Enter");

function busy(on: boolean): void {
  if (on && !runBtn.dataset.running) runBtn.style.minWidth = `${runBtn.offsetWidth}px`;
  if (!on) runBtn.style.minWidth = "";
  render(<RunLabel stop={on} />, runBtn);
  runBtn.title = on ? T.stop : RUN_TITLE;
  if (on) { runBtn.dataset.running = "1"; runBtn.removeAttribute("aria-keyshortcuts"); }
  else { delete runBtn.dataset.running; runBtn.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter"); }
}

// Stacked panes: bring the output up so the result (or the errors) is
// in view without scrolling for it.
function reveal(): void {
  if (!matchMedia("(max-width: 860px)").matches) return;
  const pane = out.closest(".out-pane")!;
  const hdr = document.querySelector<HTMLElement>(".hdr")!;
  const cover = getComputedStyle(hdr).position === "sticky" ? hdr.offsetHeight : 0;
  const top = pane.getBoundingClientRect().top - cover;
  if (top < innerHeight * 0.35) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  scrollTo({ top: scrollY + top, behavior: still ? "auto" : "smooth" });
}

const runner = createRunner({
  print,
  rich: showRich,
  say,
  busy,
  errors(text) {
    showErrors(text);
    const n = diags.filter((d) => !d.warn).length;
    say(n ? T.errors(n) : T.failed, "bad");
  },
  stdin: () => stdinEd.value,
});

async function run(auto = false): Promise<void> {
  showView("out");
  clearOut();
  setDiags([]);
  if (!auto) reveal();
  await runner.run(editor.text(), opt.value, toolchain(tc()), tc());
}
runBtn.addEventListener("click", () => { if (runner.running()) runner.stop(); else void run(); });
document.addEventListener("keydown", (ev) => {
  if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter" && !editor.view.dom.contains(ev.target as Node | null)) { ev.preventDefault(); run(); }
});
busy(false);

// The output pane shows the program's output, or a stage of the
// compiler (POST /api/emit) for the program as it is now. A stage's
// text is kept by program, level and toolchain, so going back to it
// asks nothing again.
const views = $("views");
views.textContent = "";
const emitOut = $<HTMLPreElement>("emit");
const stdinBtnEl = $<HTMLButtonElement>("stdin-btn");
let view_ = "out";
let emitGen = 0;
const emitted = new Map<string, string>();
function showView(v: string): void {
  view_ = v;
  render(<Views current={v} pick={pickView} />, views);
  out.hidden = v !== "out";
  emitOut.hidden = v === "out";
  stdinBtnEl.hidden = v !== "out";
}
function pickView(v: string): void {
  showView(v);
  if (v !== "out") void showEmit(v);
}
async function showEmit(kind: string): Promise<void> {
  const me = ++emitGen;
  const src = editor.text();
  const key = `${kind}\n${opt.value}\n${tc()}\n${src}`;
  const known = emitted.get(key);
  if (known !== undefined) { emitOut.textContent = known || T.emitEmpty; return; }
  emitOut.textContent = "";
  say(T.emitting);
  let res: Response, body: string;
  try {
    res = await fetch(`/api/emit?kind=${kind}&${query(opt.value, tc())}`, { method: "POST", body: src, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    body = await res.text();
  } catch {
    if (me === emitGen) say(noAnswer(), "bad");
    return;
  }
  if (me !== emitGen || view_ !== kind) return;
  if (!res.ok) { say(failure(res, body), "bad"); emitOut.textContent = failure(res, body); return; }
  if (res.headers.has("X-Nabi-Diagnostics")) {
    // what stops a build stops a stage: the errors show as a run's would
    showView("out");
    clearOut();
    showErrors(body);
    say(T.errors(Math.max(1, diags.filter((d) => !d.warn).length)), "bad");
    return;
  }
  emitted.set(key, body);
  if (emitted.size > 24) emitted.delete(emitted.keys().next().value!);
  say("");
  emitOut.textContent = body || T.emitEmpty;
  emitOut.scrollTop = 0;
}
showView("out");
// A stage shown is for the level and toolchain picked.
for (const el of [opt, tcPick]) el?.addEventListener("change", () => { if (view_ !== "out") void showEmit(view_); });
// another toolchain, another language server
tcPick?.addEventListener("change", () => transport.sync(editor.text()));

// Format: nabi fmt on the server, through the same sandbox as a build.
// The new text goes in as one edit, so Undo brings the old back.
const fmtBtn = $<HTMLButtonElement>("fmt");
fmtBtn.addEventListener("click", async () => {
  const src = editor.text();
  if (!src.trim()) return;
  fmtBtn.disabled = true;
  let res: Response, body: string;
  try {
    res = await fetch(`/api/fmt?${query(opt.value, tc())}`, { method: "POST", body: src, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    body = await res.text();
  } catch {
    say(noAnswer(), "bad");
    fmtBtn.disabled = false;
    return;
  }
  fmtBtn.disabled = false;
  if (editor.text() !== src) return;
  if (!res.ok) { say(failure(res, body), "bad"); return; }
  if (res.headers.has("X-Nabi-Diagnostics")) {
    runner.stop();
    showView("out");
    clearOut();
    showErrors(body);
    say(T.cannotFormat, "bad");
    return;
  }
  if (body === src) { say(T.alreadyFormatted); return; }
  editor.replace(body);
  say(T.formatted);
});

// The menu closes on Escape, on a click outside it, and on a pick.
const more = $<HTMLDetailsElement>("more");
document.addEventListener("click", (ev) => { if (more.open && !more.contains(ev.target as Node | null)) more.open = false; });
more.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && more.open) { more.open = false; more.querySelector("summary")!.focus(); }
});

// On a phone the optimisation picker says only -O0 / -O2, so the
// example picker keeps room for its name.
const narrow = matchMedia("(max-width: 480px)");
function optLabels(): void {
  const [o0, o2] = opt.options;
  o0!.text = narrow.matches ? "-O0" : T.optDebug;
  o2!.text = narrow.matches ? "-O2" : T.optRelease;
  for (const o of tcPick?.options ?? []) {
    const t = TOOLCHAINS.find((x) => x.id === o.value);
    if (t) o.text = narrow.matches ? t.release : `nabi ${t.release}`;
  }
}
narrow.addEventListener("change", optLabels);
optLabels();

// Standard input: the Input button opens a box whose text the program
// reads as stdin (kept in localStorage "play.stdin"). Shut, the button
// shows a dot while the box holds text.
const stdinBtn = $<HTMLButtonElement>("stdin-btn");
const stdinBox = $("stdin-box");
const stdinEd = $<HTMLTextAreaElement>("stdin");
// What an example that reads stdin is given when the box is empty.
const SAMPLE_INPUT: Record<string, string> = {
  input: "3\n4.5\n10\n",
  "args-derive": "Clear rules,\nfree as a butterfly.\n",
};
function stdinOpen(on: boolean): void {
  stdinBox.classList.toggle("open", on);
  (stdinBox.firstElementChild as HTMLElement).inert = !on;
  stdinBtn.setAttribute("aria-expanded", String(on));
  stdinBtn.classList.toggle("has", !on && !!stdinEd.value);
  store.set("play.stdin.open", on ? "1" : "");
}
function setStdin(text: string): void {
  stdinEd.value = text;
  store.set("play.stdin", text);
}
stdinEd.value = store.get("play.stdin") ?? "";
stdinOpen(store.get("play.stdin.open") === "1");
stdinBtn.addEventListener("click", () => {
  const on = !stdinBox.classList.contains("open");
  stdinOpen(on);
  if (on) stdinEd.focus({ preventScroll: true });
});
stdinEd.addEventListener("input", () => store.set("play.stdin", stdinEd.value));
stdinEd.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") { stdinOpen(false); stdinBtn.focus(); }
});

// The language switch takes the address's #fragment (an example, a
// link's code) along to the other language's page.
for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-lang], .lang-menu a[hreflang]")) {
  a.addEventListener("click", () => { a.href = a.pathname + location.hash; });
}

// The skip link puts the caret in the editor, not just the scroll.
document.querySelector(".skip")!.addEventListener("click", (ev) => { ev.preventDefault(); editor.focus(); });

// Start: the visitor's code (or Hello world), then a link's code (a
// /p/<id> page carries it in #shared) or a #example=<name>. A link
// replaces "mine" only while mine is empty or untouched Hello world.

(async () => {
  try { await startUp(); } finally { editor.setReadOnly(false); }
})();
async function startUp(): Promise<void> {
  const om = setting(location.hash, "opt");
  if (om === "0" || om === "2") opt.value = om;
  const tm = setting(location.hash, "toolchain");
  if (tcPick && TOOLCHAINS.some((t) => t.id === tm)) tcPick.value = tm;
  const was = store.get("play.view");
  mine = store.get("play.mine") ?? store.get("play.code") ?? "";
  store.del("play.code");
  if (mine) { store.set("play.mine", mine); show(mine, "mine"); }
  linked = store.get("play.link");
  if (linked !== null) addLinkOption();
  const hello = await exampleText("hello").catch(() => "");
  // only on a /p/<id> page
  const pre = document.getElementById("shared");
  const m = location.hash.match(/^#(code|src)=([\w-]+)/);
  const ex = exampleIn(location.hash);
  let text: string | null = null, open = was === "link" && linked !== null ? "link" : "mine";
  if (pre) {
    text = pre.textContent;
    // the modules the server already has for it
    for (const o of ["0", "2"]) {
      const k = pre.dataset[`wasm${o}`];
      if (k && /^[0-9a-f]{64}$/.test(k)) runner.remember(o, "", text ?? "", k);
    }
  }
  else if (m) {
    if (m[1] === "code" && !can("DecompressionStream")) say(T.linkTooNew, "bad");
    else try { text = await unpack(m[1]!, m[2]!); } catch { say(T.linkDamaged, "bad"); }
  }
  if (text !== null) {
    open = "mine";
    if (text !== mine) {
      if (!mine || mine === hello) { mine = text; store.set("play.mine", mine); }
      else { linked = text; store.set("play.link", linked); addLinkOption(); open = "link"; }
    }
  }
  if (!mine) mine = hello;
  // An unknown example opens what a bare address would, quietly.
  if (/^#example=/.test(location.hash) && !ex) history.replaceState(null, "", BASE);
  if (text === null && ex) { await showExample(ex); return; }
  if (open === "link") show(linked!, "link");
  else if (editor.text() !== mine || view !== "mine") show(mine, "mine");
  else syncPick();
  // An example shows what it prints straight away; the visitor's own
  // code and a link's wait for Run.
  if (pick.value !== "mine" && pick.value !== "link") run(true);
  else if (!out.childNodes.length) transcript.hint();
}

// A draggable divider resizes the editor vs the output (desktop only).
const divider = document.querySelector<HTMLElement>(".divider");
const panes = document.querySelector<HTMLElement>(".ws");
if (divider && panes) {
  const SPLIT_KEY = "play.split";
  const apply = (pct: number): void => {
    const v = Math.max(25, Math.min(75, pct));
    panes.style.setProperty("--split", v + "%");
    divider.setAttribute("aria-valuenow", String(Math.round(v)));
  };
  apply(parseFloat(store.get(SPLIT_KEY) ?? "") || 60);
  const pctAt = (clientX: number): number => {
    const r = panes.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * 100;
  };
  const save = (): void => {
    const cur = panes.style.getPropertyValue("--split");
    if (cur) store.set(SPLIT_KEY, String(parseFloat(cur)));
  };
  divider.addEventListener("pointerdown", (ev) => {
    if (matchMedia("(max-width: 860px)").matches) return;
    ev.preventDefault();
    divider.setPointerCapture(ev.pointerId);
    panes.classList.add("dragging");
    const move = (e: PointerEvent): void => apply(pctAt(e.clientX));
    const up = (): void => {
      divider.removeEventListener("pointermove", move);
      divider.removeEventListener("pointerup", up);
      panes.classList.remove("dragging");
      save();
    };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("pointerup", up);
  });
  divider.addEventListener("keydown", (ev) => {
    const cur = parseFloat(panes.style.getPropertyValue("--split")) || 60;
    const keys: Record<string, number> = { ArrowLeft: cur - 3, ArrowRight: cur + 3, Home: 25, End: 75 };
    const to = keys[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    apply(to);
    save();
  });
}
