// The program's files as tabs, rendered into #tabs: one a file (main.nabi
// first, then the modules), each but main.nabi with its remove button,
// then the button that adds one. Left and right arrows move between
// the tabs.
import type { VNode } from "preact";
import { T } from "./text.ts";

export interface TabsProps {
  names: string[];
  current: string;
  open: (name: string) => void;
  /** Without these, the files are as they came: no add, no remove. */
  add?: () => void;
  remove?: (name: string) => void;
}

export function Tabs({ names, current, open, add, remove }: TabsProps): VNode {
  const key = (ev: KeyboardEvent, i: number): void => {
    const to = ev.key === "ArrowRight" ? i + 1 : ev.key === "ArrowLeft" ? i - 1 : ev.key === "Home" ? 0 : ev.key === "End" ? names.length - 1 : -1;
    if (to < 0 || to >= names.length) return;
    ev.preventDefault();
    open(names[to]!);
    (ev.currentTarget as HTMLElement).parentElement?.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return <>
    {names.map((n, i) => <span key={n} class={n === current ? "tab on" : "tab"}>
      <button type="button" role="tab" aria-selected={n === current} aria-controls="editor" tabIndex={n === current ? 0 : -1} onClick={() => open(n)} onKeyDown={(ev) => key(ev, i)}>{n}</button>
      {i > 0 && remove && <button type="button" class="x" aria-label={T.removeFile(n)} title={T.removeFile(n)} onClick={() => remove(n)}>×</button>}
    </span>)}
    {add && <button type="button" class="add" aria-label={T.newFile} title={T.newFile} onClick={add}>+</button>}
  </>;
}
