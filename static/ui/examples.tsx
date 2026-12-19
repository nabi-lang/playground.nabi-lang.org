// The example picker's options, rendered into #example: the examples,
// the programs from nabi's examples/ in a group of their own, the code
// from a share link once there is one, then the visitor's own.
import type { VNode } from "preact";
import { T } from "./text.ts";

type List = readonly (readonly [file: string, label: string])[];

export function Examples({ list, programs, link }: { list: List; programs: List; link: boolean }): VNode {
  const option = ([file, label]: readonly [string, string]): VNode => <option key={file} value={file}>{label}</option>;
  return <>
    {list.map(option)}
    {programs.length > 0 && <optgroup label={T.programs}>{programs.map(option)}</optgroup>}
    {link && <option key="link" value="link">{T.fromLink}</option>}
    <option key="mine" value="mine">{T.mine}</option>
  </>;
}
