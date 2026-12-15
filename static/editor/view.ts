// The playground's editor: CodeMirror 6 with Nabi's highlighting,
// folding and indentation (syntax.ts), nabic's diagnostics (lint.tsx)
// and nabils' diagnostics as the visitor types, completion, hover and
// definitions (lsp.ts, transport.ts). A program may
// have several files (core/files.ts): each keeps its own state (text,
// undo history, caret, diagnostics) and one view shows the open one.
// play.tsx and embed.tsx drive it through the Editor below.
import "./style.ts";
import { Compartment, EditorSelection, EditorState, Prec } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import {
  EditorView, crosshairCursor, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter,
  highlightSpecialChars, keymap, lineNumbers, rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, codeFolding, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import type { Highlighter } from "../highlight.ts";
import { diagnostics, show as showDiags, at } from "./lint.tsx";
import { fromLsp } from "../core/diags.ts";
import type { Diag } from "./lint.tsx";
import { folding, highlighting, indentation, repaint } from "./syntax.ts";
import { language } from "./lsp.ts";
import { T } from "../ui/text.ts";
import type { Transport } from "./transport.ts";
import type { Position } from "./transport.ts";
import { MAIN, join, split } from "../core/files.ts";
import type { Files } from "../core/files.ts";

export type { Diag };

export interface Options {
  /** What the content is called and described by (element ids). */
  labelledBy: string;
  describedBy: string;
  /** Ctrl/⌘+Enter. */
  run: () => void;
  /** After every change of the text. */
  changed: () => void;
  /** After the caret moves: its 1-based line and character column. */
  moved: (line: number, col: number) => void;
  /** nabils; none, and the editor has no completion, hover or definitions. */
  transport?: Transport;
  /** nabils' diagnostics for the whole program, after each check. */
  diagnosed?: (diags: Diag[]) => void;
  /** After a file is opened, added or removed, or a program loaded. */
  files?: () => void;
}

export interface Editor {
  readonly view: EditorView;
  /** The program: every file in one text (core/files.ts). */
  text(): string;
  /** A new program with no undo history: another example, a link's code. */
  load(text: string): void;
  /** The program replaced, each changed file as one edit, so Undo brings the old back. */
  replace(text: string): void;
  /** The caret at nabic's line:col (characters, from 1) in `file`, in view. */
  goTo(line: number, col: number, file?: string): void;
  /** The files' names, main.nabi first, and the one shown. */
  names(): string[];
  current(): string;
  open(name: string): void;
  /** A new empty file, opened. */
  add(name: string): void;
  /** A file other than main.nabi, gone. */
  remove(name: string): void;
  /** The caret's 1-based line and character column. */
  caret(): { line: number; col: number };
  setDiagnostics(diags: Diag[]): void;
  setHighlighter(h: Highlighter | null): void;
  /** While on, the text cannot be changed (it is loading). */
  setReadOnly(on: boolean): void;
  focus(): void;
}

// Comments, brackets and when to re-indent, for CodeMirror's commands.
const nabiData = EditorState.languageData.of(() => [{
  commentTokens: { line: "//", block: { open: "/*", close: "*/" } },
  closeBrackets: { brackets: ["(", "[", "{", '"'], stringPrefixes: ["f", "r"] },
  indentOnInput: /^\s*[}\])]$/,
  wordChars: "_",
}]);

export function createEditor(parent: HTMLElement, o: Options): Editor {
  let highlighter: Highlighter | null = null;
  let locked = false;
  const readOnly = new Compartment();
  const extensions: Extension[] = [
    lineNumbers(),
    highlightActiveLineGutter(),
    foldGutter({ markerDOM: (open) => marker(open) }),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    codeFolding(),
    EditorState.phrases.of(T.phrases),
    nabiData,
    indentation,
    folding,
    highlighting(() => highlighter, () => { highlighter = null; }),
    diagnostics(() => o.transport?.live() ?? false),
    Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => { o.run(); return true; } }])),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      // Tab indents; Escape, then Tab, leaves the editor (CodeMirror's
      // tab focus mode), so the keyboard is never trapped.
      indentWithTab,
    ]),
    EditorView.contentAttributes.of({
      "aria-labelledby": o.labelledBy,
      "aria-describedby": o.describedBy,
      spellcheck: "false",
      autocapitalize: "off",
      autocorrect: "off",
      translate: "no",
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) { o.changed(); synced(); }
      if (u.docChanged || u.selectionSet) {
        const c = caretOf(u.state);
        o.moved(c.line, c.col);
      }
    }),
  ];
  // Every file's state but the shown one's, which is the view's.
  const states = new Map<string, EditorState>();
  let order: string[] = [MAIN];
  let shown = MAIN;
  const ctx = {
    program: (): string => api.text(),
    file: (): string => shown,
    jump(file: string, from: Position, to: Position): boolean {
      if (!order.includes(file)) return false;
      show(file);
      const st = view.state;
      const a = offsetOf(st, from), b = offsetOf(st, to);
      const line = st.doc.lineAt(a);
      view.dispatch({
        selection: EditorSelection.single(a, b),
        effects: [EditorView.scrollIntoView(a, { y: "center" }), EditorView.announce.of(T.definedAt(line.number, line.text.trim()))],
        userEvent: "select.definition",
      });
      view.focus();
      return true;
    },
  };
  if (o.transport) extensions.push(language(o.transport, ctx));
  // The program goes to nabils a moment after the typing stops; its
  // diagnostics come back a file at a time.
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  function synced(): void {
    if (!o.transport) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => o.transport!.sync(api.text()), 150);
  }
  const live = new Map<string, Diag[]>();
  // Shows `diags` in file `n`, shown or not.
  function put(n: string, diags: Diag[]): void {
    if (n === shown) view.dispatch(showDiags(view.state, diags));
    else states.set(n, states.get(n)!.update(showDiags(states.get(n)!, diags)).state);
  }
  if (o.transport) {
    o.transport.diagnostics = (file, list) => {
      if (file === "") {
        // the server is gone: so is what it said
        for (const n of live.keys()) if (order.includes(n)) put(n, []);
        live.clear();
      } else if (order.includes(file)) {
        const mine = list.map((d) => fromLsp(stateOf(file).doc, file, d));
        live.set(file, mine);
        put(file, mine);
      }
      o.diagnosed?.([...live.values()].flat());
    };
  }
  const state = (doc: string): EditorState => EditorState.create({ doc, extensions: [extensions, readOnly.of(EditorState.readOnly.of(locked))] });
  const view = new EditorView({ state: state(""), parent });
  const stateOf = (n: string): EditorState => (n === shown ? view.state : states.get(n)!);
  const moved = (): void => {
    const c = caretOf(view.state);
    o.moved(c.line, c.col);
  };
  // Shows file `n`: its own state, with the lock and highlighter as now.
  function show(n: string): void {
    if (n === shown || !order.includes(n)) return;
    states.set(shown, view.state);
    shown = n;
    view.setState(states.get(n)!);
    states.delete(n);
    view.dispatch({ effects: [readOnly.reconfigure(EditorState.readOnly.of(locked)), repaint.of(null)] });
    moved();
    o.files?.();
  }

  const api: Editor = {
    view,
    text: () => join(order.map((n): [string, string] => [n, stateOf(n).doc.toString()])),
    load(text) {
      const files: Files = split(text);
      states.clear();
      order = files.map(([n]) => n);
      shown = MAIN;
      for (const [n, t] of files.slice(1)) states.set(n, state(t));
      view.setState(state(files[0]![1]));
      view.scrollDOM.scrollTop = view.scrollDOM.scrollLeft = 0;
      live.clear();
      moved();
      o.files?.();
      synced();
    },
    replace(text) {
      const files = split(text);
      // only when the same files come back (a format), else a new program
      if (files.map(([n]) => n).join("\n") !== order.join("\n")) { api.load(text); return; }
      for (const [n, t] of files) {
        if (stateOf(n).doc.toString() === t) continue;
        if (n !== shown) {
          const st = states.get(n)!;
          states.set(n, st.update({ changes: { from: 0, to: st.doc.length, insert: t }, userEvent: "input.replace" }).state);
          synced();
          continue;
        }
        const { line, col } = caretOf(view.state);
        const top = view.scrollDOM.scrollTop;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t }, userEvent: "input.replace" });
        const doc = view.state.doc;
        view.dispatch({ selection: EditorSelection.cursor(at(doc, Math.min(line, doc.lines), col)) });
        view.scrollDOM.scrollTop = top;
      }
    },
    goTo(line, col, file) {
      if (file) show(file);
      const pos = at(view.state.doc, line, col);
      view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: "center" }) });
      view.focus();
    },
    names: () => [...order],
    current: () => shown,
    open: (n) => show(n),
    add(n) {
      if (order.includes(n)) { show(n); return; }
      order.push(n);
      states.set(n, state(""));
      show(n);
      o.changed();
      synced();
    },
    remove(n) {
      if (n === MAIN || !order.includes(n)) return;
      if (n === shown) show(MAIN);
      order = order.filter((x) => x !== n);
      states.delete(n);
      live.delete(n);
      o.files?.();
      o.changed();
      synced();
    },
    caret: () => caretOf(view.state),
    setDiagnostics(diags) {
      for (const n of order) put(n, diags.filter((d) => (d.file ?? MAIN) === n));
    },
    setHighlighter(h) {
      highlighter = h;
      view.dispatch({ effects: repaint.of(null) });
    },
    setReadOnly(on) {
      locked = on;
      view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(on)) });
    },
    focus: () => view.focus(),
  };
  return api;
}

// The offset of LSP position `p` in `state`, clipped to its document.
function offsetOf(state: EditorState, p: Position): number {
  const n = Math.min(Math.max(p.line + 1, 1), state.doc.lines);
  const line = state.doc.line(n);
  return Math.min(line.from + Math.max(p.character, 0), line.to);
}

// The caret's line and its column in characters, as nabic counts them.
function caretOf(state: EditorState): { line: number; col: number } {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return { line: line.number, col: [...line.text.slice(0, head - line.from)].length + 1 };
}

// The fold gutter's chevron.
function marker(open: boolean): HTMLElement {
  const span = document.createElement("span");
  span.className = open ? "fold open" : "fold";
  span.setAttribute("aria-hidden", "true");
  span.textContent = open ? "⌄" : "›";
  return span;
}
