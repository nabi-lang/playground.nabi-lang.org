// The runtime the worker imports from the site root as /nabi.mjs
// (nabi/targets/nabi.mjs). A rooted name cannot be declared as such, so
// the pattern matches it.
declare module "*/nabi.mjs" {
  export interface LoadOptions {
    args?: string[];
    env?: Record<string, string>;
    write?: (fd: number, bytes: Uint8Array) => void;
    // standard input: read through, then at its end
    stdin?: Uint8Array;
    // what `std::js::call(name, arg)` calls, by name
    functions?: Record<string, (arg: string) => unknown>;
    // import modules for the program's `wasm_import_module` externs
    imports?: WebAssembly.Imports;
  }
  export interface App {
    exports: Record<string, unknown>;
    main(): number;
    // on the event loop where the engine has JSPI, else main(); absent
    // before 0.1.14
    run?(): Promise<number>;
  }
  // whether run() can give the thread back while the program waits
  export const canSuspend: boolean;
  export function run(wasm: BufferSource | WebAssembly.Module | Response | Promise<Response>, opts?: LoadOptions): Promise<number>;
  export function load(wasm: BufferSource | WebAssembly.Module | Response | Promise<Response>, opts?: LoadOptions): Promise<App>;
}
