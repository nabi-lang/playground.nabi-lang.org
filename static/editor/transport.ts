// How the editor reaches nabils: the language server built for wasm,
// run in a Worker on the page (nabils.ts), one for the toolchain picked.
// Nothing goes to the server but the requests for nabils.mjs,
// nabils.wasm and the sources of the packages the program names, all
// static files.
import type { Diagnostic, Position, Request } from "../core/ls.ts";
import type { LsReply, LsRequest } from "../nabils.ts";
import { split } from "../core/files.ts";
import type { Toolchain } from "../core/toolchains.ts";

export type { Diagnostic, Position, Request };

export interface Transport {
  /**
   * nabils' `result` for `request` at `at` in `file` of program `code`
   * (core/files.ts), or null when there is none, or no answer came in
   * time: the editor carries on without.
   */
  ask(request: Request, code: string, file: string, at: Position, signal: AbortSignal): Promise<unknown>;
  /** The program is now `code`: nabils checks it once edits settle. */
  sync(code: string): void;
  /** Lets the server start: until then nothing is asked or checked. */
  wake(): void;
  /** Whether a server runs (or is starting) for the page. */
  live(): boolean;
  /** Where nabils' diagnostics for a file go; file "" clears them all. */
  diagnostics: ((file: string, list: Diagnostic[]) => void) | null;
}

// The most a request waits for its answer, in ms; one sent before the
// server is up, which waits for nabils.wasm to load, waits longer.
const TIMEOUT = 3000;
const FIRST = 30_000;
// A server that crashed is started again at most this many times.
const RESTARTS = 3;

/**
 * nabils in a Worker for the toolchain `toolchain()` gives, started on
 * wake(); a new one when the toolchain changes. A toolchain without
 * the server (no `ls` in its meta) has none, and the editor goes
 * without.
 */
export function workerTransport(toolchain: () => Toolchain): Transport {
  let worker: Worker | null = null;
  let tcId = "";
  let ready = false;
  let woken = false;
  let restarts = 0;
  let seq = 0;
  const waiting = new Map<number, (v: unknown) => void>();
  let last = "";

  function stop(): void {
    worker?.terminate();
    worker = null;
    ready = false;
    for (const done of [...waiting.values()]) done(null);
    waiting.clear();
  }

  // The worker for the toolchain picked now, started when there is none.
  function current(): Worker | null {
    const tc = toolchain();
    if (worker && tc.id !== tcId) {
      stop();
      restarts = 0;
      t.diagnostics?.("", []);
    }
    if (worker || !woken || !tc.ls || restarts > RESTARTS) return worker;
    tcId = tc.id;
    const w = new Worker("/nabils.js", { type: "module" });
    w.onmessage = ({ data }: MessageEvent<LsReply>) => {
      if (w !== worker) return;
      if ("ready" in data) { ready = true; return; }
      if ("dead" in data) {
        stop();
        restarts++;
        t.diagnostics?.("", []);
        return;
      }
      if ("id" in data) { waiting.get(data.id)?.(data.result); return; }
      t.diagnostics?.(data.file, data.diagnostics);
    };
    // no module workers (Firefox < 114), or the script failed to load
    w.onerror = (ev) => {
      ev.preventDefault();
      if (w !== worker) return;
      stop();
      restarts = RESTARTS + 1;
    };
    w.postMessage({ start: { mjs: tc.ls.mjs, wasm: tc.ls.wasm, packages: tc.packages, base: tc.ls.packages } } satisfies LsRequest);
    worker = w;
    if (last) w.postMessage({ sync: split(last) } satisfies LsRequest);
    return w;
  }

  const t: Transport = {
    diagnostics: null,
    ask(request, code, file, at, signal): Promise<unknown> {
      const w = current();
      if (!w || signal.aborted) return Promise.resolve(null);
      last = code;
      const id = ++seq;
      return new Promise((resolve) => {
        const done = (v: unknown): void => {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          waiting.delete(id);
          resolve(v);
        };
        const abort = (): void => done(null);
        const timer = setTimeout(abort, ready ? TIMEOUT : FIRST);
        signal.addEventListener("abort", abort, { once: true });
        waiting.set(id, done);
        w.postMessage({ ask: { id, request, file, at, files: split(code) } } satisfies LsRequest);
      });
    },
    sync(code): void {
      if (code === last && worker) return;
      last = code;
      current()?.postMessage({ sync: split(code) } satisfies LsRequest);
    },
    wake(): void {
      woken = true;
      current();
    },
    live: () => worker !== null,
  };
  return t;
}
