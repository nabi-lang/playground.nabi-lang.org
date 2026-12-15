// The toolchains the server offers, from the page's nabi-toolchains
// meta (`id:release:mjs version:ls version:packages` each, the default
// first): a module runs under the nabi.mjs of the toolchain that built
// it, and the editor's language server is that toolchain's too.

export interface Toolchain {
  /** What a request and a link name it by: its release, `0.2.3`. */
  id: string;
  release: string;
  /** Its runner's address, versioned. */
  mjs: string;
  /** Its language server's files, versioned; null without one. */
  ls: { mjs: string; wasm: string; packages: string } | null;
  /** The packages its programs may use, `+` joined (`json+specfun=special`). */
  packages: string;
}

/** The toolchains of a nabi-toolchains meta's `content`. */
export function parseToolchains(content: string): Toolchain[] {
  return content.split(",").filter(Boolean).map((item) => {
    const [id = "", release = "", v = "", lv = "", packages = ""] = item.split(":");
    const at = `/toolchains/${encodeURIComponent(id)}/`;
    return {
      id,
      release,
      mjs: `${at}nabi.mjs${v ? `?v=${v}` : ""}`,
      ls: lv ? { mjs: `${at}nabils.mjs?v=${lv}`, wasm: `${at}nabils.wasm?v=${lv}`, packages: `${at}packages/` } : null,
      packages,
    };
  }).filter((t) => /^[\w.-]+$/.test(t.id));
}

export const TOOLCHAINS: Toolchain[] = parseToolchains(globalThis.document?.querySelector<HTMLMetaElement>('meta[name="nabi-toolchains"]')?.content ?? "");

/** The toolchain named `id`, else the default; a page without the meta runs /nabi.mjs. */
export function toolchain(id: string): Toolchain {
  return TOOLCHAINS.find((t) => t.id === id) ?? TOOLCHAINS[0] ?? { id: "", release: "", mjs: "/nabi.mjs", ls: null, packages: "" };
}

/** `id` when the server has it and it is not the default, else "". */
export function chosen(id: string): string {
  return TOOLCHAINS.length > 1 && TOOLCHAINS.some((t) => t.id === id) && TOOLCHAINS[0]!.id !== id ? id : "";
}
