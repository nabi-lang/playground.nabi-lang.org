// The language server's side of the page, as the worker (nabils.ts)
// runs it: nabils built for wasm (the toolchain's nabils.mjs and
// nabils.wasm) on a file system in memory, kept in step with the
// program's files, with the sources of the packages the program names
// fetched from the server and mounted. No DOM here, so node runs it too
// (ls.test.ts).

/** What nabils.mjs's `start` gives: the part of its Server used here. */
export interface Server {
  send(message: object): void;
  addFiles(files: Record<string, string>): void;
  addPackage(name: string, files: Record<string, string>, root?: string): string;
  addExtern(name: string, root: string): void;
  dispose(): void;
}

/** A package's sources (GET /toolchains/<id>/packages/<name>.json). */
export interface Bundle {
  name: string;
  root: string;
  /** Its normal dependencies: the name its code uses, the package. */
  deps: [string, string][];
  files: Record<string, string>;
}

/** What the editor asks. */
export type Request = "completion" | "hover" | "definition";

/** An LSP position: 0-based line, UTF-16 character. */
export interface Position {
  line: number;
  character: number;
}

/** One of nabils' diagnostics, as LSP has it. */
export interface Diagnostic {
  range: { start: Position; end: Position };
  severity?: number;
  code?: string | number;
  message: string;
}

const METHODS: Record<Request, string> = {
  completion: "textDocument/completion",
  hover: "textDocument/hover",
  definition: "textDocument/definition",
};

/**
 * `json+specfun=special` (the page's list) as alias to package: what a
 * program may name, and which package that is.
 */
export function packageMap(list: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const item of list.split(/[+,]/)) {
    const [alias = "", real = alias] = item.trim().split("=");
    if (/^[a-z_][a-z0-9_]*$/.test(alias) && /^[a-z_][a-z0-9_]*$/.test(real)) m.set(alias, real);
  }
  return m;
}

/** `code` without its comments and the insides of its strings. */
function codeOnly(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}

/**
 * The names of `names` that `code` uses as a package, `n::..` or
 * `use n`, as the server decides which a build gets (main.nabi uses).
 */
export function usedPackages(code: string, names: Iterable<string>): string[] {
  const c = codeOnly(code);
  const out: string[] = [];
  for (const n of names) {
    if (new RegExp(`(?<![\\w:])${n}::|\\buse\\s+${n}(?![\\w])`).test(c)) out.push(n);
  }
  return out;
}

export interface HostOptions {
  /** The page's package list (packageMap). */
  packages: string;
  /** A package's sources, or null when there are none. */
  load: (name: string) => Promise<Bundle | null>;
  /** nabils' diagnostics for a file of the program. */
  diagnostics: (file: string, list: Diagnostic[]) => void;
}

/**
 * One page's nabils: the program's files as open documents under
 * /play/<n>/ (a new n when a file goes, as the file system in memory
 * cannot lose one), requests answered at once, diagnostics as nabils
 * checks after an edit.
 */
export class Host {
  private id = 0;
  private replies = new Map<number, unknown>();
  // the files open now, and their versions
  private open = new Map<string, { text: string; version: number }>();
  private gen = 0;
  // packages by name: mounted, or on their way
  private mounted = new Map<string, Promise<boolean>>();
  private names: Map<string, string>;
  private server: Server;
  private o: HostOptions;

  constructor(server: Server, o: HostOptions) {
    this.server = server;
    this.o = o;
    this.names = packageMap(o.packages);
  }

  /** The address of a file of the program. */
  uri(file: string): string {
    return `file:///play/${this.gen}/${file}`;
  }

  /** The file of the program `uri` names, or null (the library, a package). */
  file(uri: string): string | null {
    const pre = `file:///play/${this.gen}/`;
    return uri.startsWith(pre) && this.open.has(uri.slice(pre.length)) ? uri.slice(pre.length) : null;
  }

  /** What the server sends: nabils.mjs's onMessage. */
  receive(msg: { id?: number; method?: string; result?: unknown; params?: { uri: string; diagnostics: Diagnostic[] } }): void {
    if (typeof msg.id === "number" && !msg.method) {
      this.replies.set(msg.id, msg.result ?? null);
      return;
    }
    if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
      const f = this.file(msg.params.uri);
      if (f) this.o.diagnostics(f, msg.params.diagnostics);
    }
  }

  private request(method: string, params: object): unknown {
    const id = ++this.id;
    this.server.send({ jsonrpc: "2.0", id, method, params });
    const r = this.replies.get(id) ?? null;
    this.replies.delete(id);
    return r;
  }

  private notify(method: string, params: object): void {
    this.server.send({ jsonrpc: "2.0", method, params });
  }

  initialize(): void {
    this.request("initialize", { processId: null, rootUri: null, capabilities: {} });
    this.notify("initialized", {});
  }

  /**
   * The program is now `files` (main.nabi first): what changed goes to
   * nabils, which checks once the edits settle. Packages it names that
   * are not mounted yet are fetched; once they are, everything is
   * checked again.
   */
  sync(files: [string, string][]): void {
    const names = new Set(files.map(([n]) => n));
    if ([...this.open.keys()].some((n) => !names.has(n))) {
      for (const n of this.open.keys()) this.notify("textDocument/didClose", { textDocument: { uri: this.uri(n) } });
      this.open.clear();
      this.gen++;
    }
    // the files around the open documents, where `mod util;` finds them
    const disk: Record<string, string> = {};
    for (const [n, t] of files) disk[`/play/${this.gen}/${n}`] = t;
    this.server.addFiles(disk);
    for (const [n, text] of files) {
      const was = this.open.get(n);
      if (!was) {
        this.open.set(n, { text, version: 1 });
        this.notify("textDocument/didOpen", { textDocument: { uri: this.uri(n), languageId: "nabi", version: 1, text } });
      } else if (was.text !== text) {
        was.text = text;
        was.version++;
        this.notify("textDocument/didChange", { textDocument: { uri: this.uri(n), version: was.version }, contentChanges: [{ text }] });
      }
    }
    const want = usedPackages(files.map(([, t]) => t).join("\n"), this.names.keys()).filter((a) => !this.mounted.has(a));
    if (want.length) void Promise.all(want.map((a) => this.mount(a))).then((ok) => { if (ok.some(Boolean)) this.recheck(); });
  }

  // Every open file as changed, so nabils checks it again.
  private recheck(): void {
    for (const [n, f] of this.open) {
      f.version++;
      this.notify("textDocument/didChange", { textDocument: { uri: this.uri(n), version: f.version }, contentChanges: [{ text: f.text }] });
    }
  }

  /** Mounts what the program calls `alias`, and what that imports. */
  private mount(alias: string): Promise<boolean> {
    let p = this.mounted.get(alias);
    if (p) return p;
    const real = this.names.get(alias) ?? alias;
    p = (async (): Promise<boolean> => {
      const root = await this.mountReal(real);
      if (!root) return false;
      if (alias !== real) this.server.addExtern(alias, root);
      return true;
    })();
    this.mounted.set(alias, p);
    return p;
  }

  private reals = new Map<string, Promise<string | null>>();

  // Package `name` under its own name, its dependencies first; its root
  // file, or null.
  private mountReal(name: string): Promise<string | null> {
    let p = this.reals.get(name);
    if (p) return p;
    p = (async (): Promise<string | null> => {
      const b = await this.o.load(name).catch(() => null);
      if (!b || b.name !== name || b.files[b.root] === undefined) return null;
      for (const [as, pkg] of b.deps ?? []) {
        const r = await this.mountReal(pkg);
        if (r && as !== pkg) this.server.addExtern(as, r);
      }
      const dir = this.server.addPackage(name, b.files, b.root);
      return `${dir}/${b.root}`;
    })();
    this.reals.set(name, p);
    return p;
  }

  /**
   * nabils' answer to `request` at `at` in `file`, with the program's
   * files named as the program names them; null when there is none.
   */
  ask(request: Request, file: string, at: Position): unknown {
    if (!this.open.has(file)) return null;
    const r = this.request(METHODS[request], { textDocument: { uri: this.uri(file) }, position: at });
    return request === "definition" ? this.named(r) : r;
  }

  // A definition's location(s), each in a file of the program as its
  // name (`util.nabi`); others (the library, a package) are left out.
  private named(r: unknown): unknown {
    const list = (Array.isArray(r) ? r : r ? [r] : []) as { uri?: string; targetUri?: string }[];
    const out = [];
    for (const l of list) {
      const f = this.file(l.uri ?? l.targetUri ?? "");
      if (f) out.push({ ...l, uri: f, targetUri: f });
    }
    return out.length ? out : null;
  }

  dispose(): void {
    this.server.dispose();
  }
}
