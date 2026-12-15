// nabic's diagnostics: each `error[..]: msg` / `warning: msg` block, its
// `--> util.nabi:<line>:<col>`, the caret run under the code, and its
// `= note:` / `= help:` lines; and the language server's, as LSP has
// them (fromLsp).
import type { Text } from "@codemirror/state";
import type { Diag } from "../editor/lint.tsx";
import type { Diagnostic } from "./ls.ts";

/** A place in the program: `main.nabi:3:5`, `util/math.nabi:1:1`. */
export const PLACE = /^([a-z_][a-z0-9_]*(?:\/[a-z_][a-z0-9_]*)?\.nabi):(\d+):(\d+)/;

export function parseDiags(text: string): Diag[] {
  const found: Diag[] = [];
  let d: Diag | null = null;
  for (const line of text.split("\n")) {
    let m;
    // nabic's closing tally (`could not build main (1 error, ..)`) is no
    // diagnostic of its own
    if (/^error: could not (build|compile) /.test(line)) {
      d = null;
    } else if ((m = line.match(/^(error|warning)(\[\w+\])?: (.*)$/))) {
      d = { kind: m[1]! + (m[2] || ""), warn: m[1] === "warning", head: m[3]!, notes: [], line: 0, col: 0, len: 1 };
      found.push(d);
    } else if (!d) {
      continue;
    } else if ((m = line.replace(/^\s*--> /, "").match(PLACE)) && /^\s*--> /.test(line) && !d.line) {
      d.file = m[1]!;
      d.line = +m[2]!;
      d.col = +m[3]!;
    } else if ((m = line.match(/^\s*\|\s*(\^+)\s*(.*)$/)) && d.len === 1) {
      d.len = m[1]!.length;
      if (m[2]) d.notes.push(["label", m[2]]);
    } else if ((m = line.match(/^\s*= (note|help): (.*)$/))) {
      d.notes.push([m[1]!, m[2]!]);
    }
  }
  // A caret label reads as part of the headline, not as a note.
  for (const x of found) x.notes = x.notes.map(([k, t]): [string, string] => (k === "label" ? ["here", t] : [k, t]));
  return found;
}

/** The code points in `s`. */
const points = (s: string): number => [...s].length;

/** nabils' diagnostic `d` on `doc`, the text of `file`, as a Diag. */
export function fromLsp(doc: Text, file: string, d: Diagnostic): Diag {
  const [head = "", ...rest] = d.message.split("\n");
  const notes = rest.filter((l) => l.trim()).map((l): [string, string] => {
    const m = l.match(/^\s*(note|help|warning|error): (.*)$/);
    return m ? [m[1]!, m[2]!] : ["note", l.trim()];
  });
  const warn = d.severity !== undefined && d.severity !== 1;
  const kind = (warn ? "warning" : "error") + (d.code !== undefined && d.code !== "" ? `[${d.code}]` : "");
  const { start, end } = d.range;
  if (start.line + 1 > doc.lines) return { file, kind, warn, head, notes, line: 0, col: 0, len: 1 };
  const text = doc.line(start.line + 1).text;
  const len = points(end.line === start.line ? text.slice(start.character, end.character) : text.slice(start.character));
  return { file, kind, warn, head, notes, line: start.line + 1, col: points(text.slice(0, start.character)) + 1, len: Math.max(len, 1) };
}
