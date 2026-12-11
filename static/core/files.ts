// A program's files in one text, as the server takes them (src/files.nabi):
// main.nabi's text, then each other file after a line of its own,
// `-- util.nabi --`. A program of one file is just its text, so links,
// shares and stored code from before keep their meaning.

export type Files = [name: string, text: string][];

export const MAIN = "main.nabi";
export const MAX_FILES = 16;
const MAX_NAME = 64;

/** Whether `n` can name a file: `util.nabi`, `util/math.nabi`. */
export function validName(n: string): boolean {
  return n.length <= MAX_NAME && /^[a-z_][a-z0-9_]*(\/[a-z_][a-z0-9_]*)?\.nabi$/.test(n);
}

function header(line: string): string | null {
  const m = line.replace(/\r$/, "").match(/^-- (.+) --$/);
  return m && validName(m[1]!) ? m[1]! : null;
}

/** The files of `text`, main.nabi first. */
export function split(text: string): Files {
  const out: Files = [];
  let name = MAIN, buf = "", explicit = false;
  for (const line of text.split(/(?<=\n)/)) {
    const n = header(line.replace(/\n$/, ""));
    if (n === null) { buf += line; continue; }
    if (!(out.length === 0 && name === MAIN && !explicit && buf === "")) out.push([name, buf]);
    else explicit = true;
    name = n;
    buf = "";
  }
  out.push([name, buf]);
  return out;
}

/** `files` as one text (split's inverse). */
export function join(files: Files): string {
  if (files.length === 1 && files[0]![0] === MAIN) return files[0]![1];
  let out = "";
  for (const [n, t] of files) {
    if (out || n !== MAIN) out += `-- ${n} --\n`;
    out += t;
    if (t && !t.endsWith("\n")) out += "\n";
  }
  return out;
}
