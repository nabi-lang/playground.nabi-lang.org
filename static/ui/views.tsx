// What the output pane shows, rendered into #views: the program's
// output, or one of the stages nabic can write out (POST /api/emit).
import type { VNode } from "preact";
import { T } from "./text.ts";

/** The kinds /api/emit takes, in the order the tabs show them. */
export const EMITS = ["source", "expansions", "hir", "mir", "asm", "listing"] as const;

export function Views({ current, pick }: { current: string; pick: (v: string) => void }): VNode {
  const all = ["out", ...EMITS];
  const key = (ev: KeyboardEvent, i: number): void => {
    const to = ev.key === "ArrowRight" ? i + 1 : ev.key === "ArrowLeft" ? i - 1 : -1;
    if (to < 0 || to >= all.length) return;
    ev.preventDefault();
    pick(all[to]!);
    (ev.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return <>{all.map((v, i) => <button key={v} type="button" role="tab" class="vt" aria-selected={v === current} tabIndex={v === current ? 0 : -1}
    aria-controls={v === "out" ? "out" : "emit"} title={v === "out" ? undefined : T.emitTitles[v]} onClick={() => pick(v)} onKeyDown={(ev) => key(ev, i)}>
    {v === "out" ? T.output : T.emits[v]}
  </button>)}</>;
}
