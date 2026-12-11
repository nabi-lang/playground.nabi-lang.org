// The toolchains the server offers, from the page's nabi-toolchains
// meta (`id:release:version` each, the default first): a module runs
// under the nabi.mjs of the toolchain that built it.

export interface Toolchain {
  /** What a request and a link name it by: its series, `0.2`. */
  id: string;
  release: string;
  /** Its runner's address, versioned. */
  mjs: string;
}

export const TOOLCHAINS: Toolchain[] = (document.querySelector<HTMLMetaElement>('meta[name="nabi-toolchains"]')?.content ?? "")
  .split(",").filter(Boolean).map((item) => {
    const [id = "", release = "", v = ""] = item.split(":");
    return { id, release, mjs: `/toolchains/${encodeURIComponent(id)}/nabi.mjs${v ? `?v=${v}` : ""}` };
  }).filter((t) => /^[\w.-]+$/.test(t.id));

/** The toolchain named `id`, else the default; a page without the meta runs /nabi.mjs. */
export function toolchain(id: string): Toolchain {
  return TOOLCHAINS.find((t) => t.id === id) ?? TOOLCHAINS[0] ?? { id: "", release: "", mjs: "/nabi.mjs" };
}

/** `id` when the server has it and it is not the default, else "". */
export function chosen(id: string): string {
  return TOOLCHAINS.length > 1 && TOOLCHAINS.some((t) => t.id === id) && TOOLCHAINS[0]!.id !== id ? id : "";
}
