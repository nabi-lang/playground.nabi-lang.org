// The language server's worker: nabils built for wasm (the toolchain's
// nabils.mjs and nabils.wasm, from this site) behind core/ls.ts's Host,
// off the page's thread, as editor/transport.ts asks it. The page
// starts one a toolchain; a crash of nabils ends it, and the page may
// start another.
import { Host } from "./core/ls.ts";
import type { Bundle, Diagnostic, Position, Request, Server } from "./core/ls.ts";

/** What the page sends. */
export type LsRequest =
  | { start: { mjs: string; wasm: string; packages: string; base: string } }
  | { sync: [string, string][] }
  | { ask: { id: number; request: Request; file: string; at: Position; files: [string, string][] } };
/** What goes back. */
export type LsReply =
  | { ready: true }
  | { id: number; result: unknown }
  | { file: string; diagnostics: Diagnostic[] }
  | { dead: string };

interface WorkerScope {
  onmessage: ((ev: MessageEvent<LsRequest>) => void) | null;
  postMessage(msg: LsReply): void;
}
declare const self: WorkerScope;

// only this site's own files
const OURS = /^\/toolchains\/[\w.-]+\/nabils\.(mjs|wasm)(\?v=\w*)?$/;
const PKGS = /^\/toolchains\/[\w.-]+\/packages\/$/;

let host: Host | null = null;
let dead = false;
// messages wait for the server to start, and run in order
let queue: Promise<void> = Promise.resolve();

function handle(m: LsRequest): void {
  if (dead || !host) return;
  if ("sync" in m) host.sync(m.sync);
  else if ("ask" in m) {
    host.sync(m.ask.files);
    self.postMessage({ id: m.ask.id, result: host.ask(m.ask.request, m.ask.file, m.ask.at) });
  }
}

async function start(o: { mjs: string; wasm: string; packages: string; base: string }): Promise<void> {
  if (!OURS.test(o.mjs) || !OURS.test(o.wasm) || !PKGS.test(o.base)) throw new Error("not this site's language server");
  const version = o.wasm.split("?v=")[1] ?? "";
  const { start: begin } = (await import(o.mjs)) as { start: (wasm: string, options: object) => Promise<Server> };
  let h: Host | null = null;
  const server = await begin(o.wasm, {
    onMessage: (msg: Parameters<Host["receive"]>[0]) => h?.receive(msg),
    onError: (e: unknown) => {
      dead = true;
      self.postMessage({ dead: String((e as Error)?.message ?? e) });
    },
    onStderr: () => {},
  });
  h = new Host(server, {
    packages: o.packages,
    load: async (name): Promise<Bundle | null> => {
      const res = await fetch(`${o.base}${name}.json${version ? `?v=${version}` : ""}`);
      return res.ok ? ((await res.json()) as Bundle) : null;
    },
    diagnostics: (file, diagnostics) => self.postMessage({ file, diagnostics }),
  });
  h.initialize();
  host = h;
  self.postMessage({ ready: true });
}

self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    if ("start" in data) {
      try {
        await start(data.start);
      } catch (e) {
        dead = true;
        self.postMessage({ dead: String((e as Error)?.message ?? e) });
      }
      return;
    }
    handle(data);
  });
};
