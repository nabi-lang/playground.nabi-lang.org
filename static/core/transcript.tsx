// The output transcript in a <pre>: queued and written once a frame, as
// few nodes as there are colour changes, and capped: a program printing
// 200,000 lines must not cost a node and a layout per line. Program
// output only ever goes in as text (ui/output.tsx).
import { render } from "preact";
import type { VNode } from "preact";
import { Batch, Output } from "../ui/output.tsx";
import type { Chunk } from "../ui/output.tsx";
import { T } from "../ui/text.ts";
import type { Diag } from "../editor/lint.tsx";
import { PLACE, parseDiags } from "./diags.ts";
import { MAX_CHARS, MAX_LINES } from "./runner.ts";

export interface Transcript {
  /** Output, by class; `always` is for the run's own notes, which still show after a cut. */
  print(text: string, cls?: string, always?: boolean): void;
  /** A `display(x)` value: its picture (SVG, else PNG), else its text. */
  rich(b: Record<string, string>): void;
  clear(): void;
  /** The line shown before the first run. */
  hint(): void;
  /** nabic's diagnostics, coloured as nabic colours them in a terminal; they come back parsed. */
  errors(text: string): Diag[];
}

/**
 * The transcript in `out`; `flushed` after each frame's write, `goTo`
 * when a `util.nabi:L:C` in it is clicked.
 */
export function createTranscript(out: HTMLElement, flushed: () => void, goTo: (file: string, line: number, col: number) => void): Transcript {
  let queue: Chunk[] = [];
  let frame = 0;
  let shown = { lines: 0, chars: 0, cut: false };
  // a batch a flush, or the hint before the first run
  let batches: VNode[] = [];
  let hinted = false;
  const draw = (): void => render(<Output batches={batches} hint={hinted} />, out);

  function put(text: string, cls: string, at?: [string, number, number]): void {
    const last = queue[queue.length - 1];
    if (last && last[1] === cls && cls !== "img" && !at && !last[2]) last[0] += text;
    else queue.push([text, cls, at]);
    if (!frame) frame = requestAnimationFrame(flush);
  }
  function print(text: string, cls = "", always = false): void {
    if (!text) return;
    if (always) { put(text, cls); return; }
    if (shown.cut) return;
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
      if (++shown.lines === MAX_LINES) { text = text.slice(0, i + 1); shown.cut = true; break; }
    }
    shown.chars += text.length;
    if (shown.chars > MAX_CHARS) {
      text = text.slice(0, text.length - (shown.chars - MAX_CHARS)) + "\n";
      shown.cut = true;
    }
    put(text, cls);
    if (shown.cut) put(`\n${T.truncated(shown.lines)}\n`, "warn");
  }
  function flush(): void {
    frame = 0;
    const atEnd = out.scrollHeight - out.scrollTop - out.clientHeight < 32;
    batches.push(<Batch chunks={queue} />);
    queue = [];
    draw();
    if (atEnd) out.scrollTop = out.scrollHeight;
    flushed();
  }
  out.addEventListener("click", (ev) => {
    const b = (ev.target as Element).closest<HTMLElement>(".loc");
    if (!b) return;
    const [file, line, col] = b.dataset.at!.split(":") as [string, string, string];
    goTo(file, +line, +col);
  });

  return {
    print,
    rich(b) {
      if (shown.cut) return;
      const svg = b["image/svg+xml"];
      const png = b["image/png"];
      if (svg) put(`data:image/svg+xml;base64,${b64std(new TextEncoder().encode(svg))}`, "img");
      else if (png && /^[A-Za-z0-9+/=]+$/.test(png)) put(`data:image/png;base64,${png}`, "img");
      else if (b["text/plain"]) print(b["text/plain"].replace(/\n*$/, "\n"));
    },
    clear() {
      cancelAnimationFrame(frame);
      frame = 0;
      queue = [];
      shown = { lines: 0, chars: 0, cut: false };
      batches = [];
      hinted = false;
      draw();
    },
    hint() {
      hinted = true;
      draw();
    },
    errors(text) {
      const diags = parseDiags(text);
      const bad = diags.some((d) => !d.warn);
      for (const line of text.replace(/\n+$/, "").split("\n")) {
        let m;
        if ((m = line.match(/^(error|warning)(\[\w+\])?(:.*)$/))) {
          print(m[1]! + (m[2] || ""), m[1] === "error" ? "e" : "w");
          print(m[3] + "\n");
        } else if ((m = line.match(/^(\s*)(-->|=|\d* ?\|)(.*)$/))) {
          print(m[1]!);
          print(m[2]!, "g");
          const sp = m[3]!.match(/^\s*/)![0];
          const loc = m[2] === "-->" && m[3]!.slice(sp.length).match(PLACE);
          if (loc) {
            print(sp);
            put(loc[0], "loc", [loc[1]!, +loc[2]!, +loc[3]!]);
            print(m[3]!.slice(sp.length + loc[0].length) + "\n");
            continue;
          }
          const caret = m[3]!.match(/^(\s*)(\^+)(.*)$/);
          if (caret) { print(caret[1]!); print(caret[2]!, bad ? "e" : "w"); print(caret[3] + "\n"); }
          else print(m[3] + "\n");
        } else {
          print(line + "\n");
        }
      }
      return diags;
    },
  };
}

function b64std(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
