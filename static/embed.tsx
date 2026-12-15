// The playground in an iframe (/embed): the editor with the program's
// files as tabs, Run, and the output under them; nothing kept in the
// visitor's browser. The program comes from the address:
//
//   /embed/p/<id>              a share
//   /embed#code=<deflated>     the program in the link (or #src=)
//   /embed#example=<name>      one of static/examples/
//
// and `&opt=2`, `&toolchain=0.2.1` and `&run=1` (run at once) may
// follow in the fragment. "Open in the playground" takes the program, as
// it is now, to the whole page in a new tab. The language server starts
// when the editor is first focused, so a page with many embeds loads
// none until one is used.
import { render } from "preact";
import { createEditor } from "./editor/view.ts";
import { workerTransport } from "./editor/transport.ts";
import type { Highlighter } from "./highlight.ts";
import { RunLabel } from "./ui/run-label.tsx";
import { Tabs } from "./ui/tabs.tsx";
import { BASE, PREFIX, T } from "./ui/text.ts";
import { can, pack, setting, unpack } from "./core/link.ts";
import { createRunner, query } from "./core/runner.ts";
import { createTranscript } from "./core/transcript.tsx";
import { TOOLCHAINS, chosen, toolchain } from "./core/toolchains.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const out = $<HTMLPreElement>("out");
const status = $("status");
const runBtn = $<HTMLButtonElement>("run");
const openLink = $<HTMLAnchorElement>("open");
const tabs = $("tabs");
const edFile = $("ed-file");

const hash = location.hash;
const opt = setting(hash, "opt") === "2" ? "2" : "0";
const tcWanted = setting(hash, "toolchain");
const tc = chosen(TOOLCHAINS.some((t) => t.id === tcWanted) ? tcWanted : "");

const say = (text: string, kind?: string): void => {
  status.textContent = text;
  status.dataset.kind = kind || "";
};

const transport = workerTransport(() => toolchain(tc));
const editor = createEditor($("editor"), {
  labelledBy: "ed-label",
  describedBy: "",
  run: () => { void run(); },
  changed: () => { link(); },
  moved: () => {},
  transport,
  files: () => {
    edFile.textContent = editor.current();
    // one file: no tabs, the editor has the room
    tabs.hidden = editor.names().length < 2;
    render(<Tabs names={editor.names()} current={editor.current()} open={(n) => editor.open(n)} />, tabs);
  },
});
editor.setReadOnly(true);
editor.view.contentDOM.addEventListener("focus", () => { transport.wake(); transport.sync(editor.text()); }, { once: true });
addEventListener("load", () => {
  import("/highlight.js")
    .then(() => globalThis.nabiHighlight)
    .then((h: Highlighter | null | undefined) => { if (h) editor.setHighlighter(h); })
    .catch(() => {});
});

const transcript = createTranscript(out, () => {}, (file, line, col) => editor.goTo(line, col, file));

function busy(on: boolean): void {
  render(<RunLabel stop={on} />, runBtn);
  runBtn.title = on ? T.stop : T.runTitle(/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Enter" : "Ctrl+Enter");
}
const runner = createRunner({
  print: transcript.print,
  rich: transcript.rich,
  say,
  busy,
  errors(text) {
    const diags = transcript.errors(text);
    editor.setDiagnostics(diags);
    const n = diags.filter((d) => !d.warn).length;
    say(n ? T.errors(n) : T.failed, "bad");
  },
  stdin: () => "",
});
async function run(): Promise<void> {
  transcript.clear();
  editor.setDiagnostics([]);
  await runner.run(editor.text(), opt, toolchain(tc), tc);
}
runBtn.addEventListener("click", () => { if (runner.running()) runner.stop(); else void run(); });
busy(false);

// "Open in the playground": the share's own page while the program is
// as shared, else the program in the link. Kept current as it is edited.
let shared: string | null = null;
let shareId = "";
let linkTimer: ReturnType<typeof setTimeout> | 0 = 0;
function link(): void {
  clearTimeout(linkTimer);
  linkTimer = setTimeout(async () => {
    const src = editor.text();
    const q = [opt !== "0" ? `opt=${opt}` : "", tc ? `toolchain=${tc}` : ""].filter(Boolean).join("&");
    if (shareId && src === shared) { openLink.href = `${PREFIX}/p/${shareId}${q ? `#${q}` : ""}`; return; }
    try { openLink.href = `${BASE}#${await pack(src)}${q ? `&${q}` : ""}`; } catch { openLink.href = BASE; }
  }, 300);
}

async function startUp(): Promise<void> {
  const pre = document.getElementById("shared");
  const m = hash.match(/^#(code|src)=([\w-]+)/);
  const ex = hash.match(/^#example=([\w-]+)/);
  let text: string | null = null;
  if (pre) {
    text = pre.textContent ?? "";
    shared = text;
    shareId = location.pathname.split("/").pop() ?? "";
    for (const o of ["0", "2"]) {
      const k = pre.dataset[`wasm${o}`];
      if (k && /^[0-9a-f]{64}$/.test(k)) runner.remember(o, "", text, k);
    }
  } else if (m) {
    if (m[1] === "code" && !can("DecompressionStream")) say(T.linkTooNew, "bad");
    else try { text = await unpack(m[1]!, m[2]!); } catch { say(T.linkDamaged, "bad"); }
  }
  if (text === null) {
    const name = ex ? ex[1]! : "hello";
    try {
      const res = await fetch(`/examples/${name}.nabi`);
      if (res.ok) text = await res.text();
    } catch {}
  }
  editor.load(text ?? "");
  link();
  if (setting(hash, "run") === "1" && text !== null) void run();
  else transcript.hint();
}
void startUp().finally(() => editor.setReadOnly(false));
