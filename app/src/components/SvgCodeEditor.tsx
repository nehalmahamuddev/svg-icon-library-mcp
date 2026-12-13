import React, { useEffect, useRef } from "react";
import { Compartment, EditorState, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo, undo } from "@codemirror/commands";
import { HighlightStyle, foldGutter, syntaxHighlighting } from "@codemirror/language";
import { xml } from "@codemirror/lang-xml";
import { javascript } from "@codemirror/lang-javascript";
import { searchKeymap } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { normalizeHex } from "../utils/svgTransforms";

// Exact svgviewer.dev CodeMirror syntax palette
const svgViewerHighlightStyle = HighlightStyle.define([
  { tag: t.comment, color: "#a3a3a3" },
  { tag: [t.tagName, t.typeName, t.angleBracket, t.punctuation], color: "#f87171" },
  { tag: [t.attributeName, t.propertyName], color: "#fb923c" },
  { tag: [t.attributeValue, t.string], color: "#34d399" },
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword], color: "#f87171" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "#e5e5e5" },
  { tag: [t.number, t.bool], color: "#fbbf24" },
  { tag: [t.operator, t.bracket, t.brace], color: "#a3a3a3" },
]);

class ColorSwatchWidget extends WidgetType {
  readonly color: string;
  readonly from: number;
  readonly to: number;

  constructor(color: string, from: number, to: number) {
    super();
    this.color = color;
    this.from = from;
    this.to = to;
  }

  eq(other: ColorSwatchWidget) {
    return other.color === this.color && other.from === this.from && other.to === this.to;
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-inline-color-swatch";
    const input = document.createElement("input");
    input.type = "color";
    input.value = normalizeHex(this.color);
    input.setAttribute("aria-label", `Pick color ${this.color}`);
    input.title = `Change color ${this.color}`;
    input.addEventListener("input", (e) => {
      const next = (e.target as HTMLInputElement).value;
      const curText = view.state.sliceDoc(this.from, this.to);
      if (curText.toLowerCase() !== next.toLowerCase()) {
        view.dispatch({
          changes: { from: this.from, to: this.to, insert: next },
        });
      }
    });
    wrap.appendChild(input);
    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

const INLINE_HEX_RE = /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;

function buildColorDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.sliceDoc(from, to);
    INLINE_HEX_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = INLINE_HEX_RE.exec(text)) !== null) {
      const start = from + match.index;
      const end = start + match[0].length;
      const deco = Decoration.widget({
        widget: new ColorSwatchWidget(match[0], start, end),
        side: -1,
      });
      builder.add(start, start, deco);
    }
  }
  return builder.finish();
}

const inlineColorSwatchesPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildColorDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildColorDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

export interface SvgCodeEditorHandle {
  undo: () => void;
  redo: () => void;
}

interface SvgCodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  lineWrap: boolean;
  onCursorChange?: (line: number, col: number) => void;
  editorRef?: React.MutableRefObject<SvgCodeEditorHandle | null>;
}

export const SvgCodeEditor: React.FC<SvgCodeEditorProps> = ({
  value,
  onChange,
  lineWrap,
  onCursorChange,
  editorRef,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const wrapCompartmentRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onCursorRef = useRef(onCursorChange);
  const emitTimerRef = useRef<number | null>(null);
  const lastEmittedRef = useRef<string>(value);
  onChangeRef.current = onChange;
  onCursorRef.current = onCursorChange;

  useEffect(() => {
    if (!hostRef.current) return;

    const wrapComp = wrapCompartmentRef.current;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        foldGutter(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        xml(),
        syntaxHighlighting(svgViewerHighlightStyle),
        inlineColorSwatchesPlugin,
        wrapComp.of(lineWrap ? EditorView.lineWrapping : []),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const nextDoc = update.state.doc.toString();
            if (emitTimerRef.current) window.clearTimeout(emitTimerRef.current);
            emitTimerRef.current = window.setTimeout(() => {
              emitTimerRef.current = null;
              lastEmittedRef.current = nextDoc;
              onChangeRef.current(nextDoc);
            }, 80);
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const lineObj = update.state.doc.lineAt(head);
            onCursorRef.current?.(lineObj.number, head - lineObj.from);
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;

    if (editorRef) {
      editorRef.current = {
        undo: () => {
          undo(view);
          view.focus();
        },
        redo: () => {
          redo(view);
          view.focus();
        },
      };
    }

    return () => {
      if (emitTimerRef.current) {
        window.clearTimeout(emitTimerRef.current);
        emitTimerRef.current = null;
      }
      view.destroy();
      viewRef.current = null;
      if (editorRef) editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external value changes (e.g. selecting a new icon, Optimize, Prettify, Rotate, Colors)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (value === lastEmittedRef.current) return;
    if (emitTimerRef.current) {
      window.clearTimeout(emitTimerRef.current);
      emitTimerRef.current = null;
    }
    const current = view.state.doc.toString();
    if (current !== value) {
      lastEmittedRef.current = value;
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // Toggle line wrapping dynamically
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompartmentRef.current.reconfigure(lineWrap ? EditorView.lineWrapping : []),
    });
  }, [lineWrap]);

  return <div ref={hostRef} className="h-full w-full overflow-hidden" />;
};

// ── Read-Only JSX / TSX Syntax-Highlighted Viewer (for React & React Native tabs) ──

interface ReadOnlyCodeViewerProps {
  value: string;
}

export const ReadOnlyCodeViewer: React.FC<ReadOnlyCodeViewerProps> = ({ value }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        foldGutter(),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.lineWrapping,
        javascript({ jsx: true, typescript: true }),
        syntaxHighlighting(svgViewerHighlightStyle),
      ],
    });
    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cur = view.state.doc.toString();
    if (cur !== value) {
      view.dispatch({
        changes: { from: 0, to: cur.length, insert: value },
      });
    }
  }, [value]);

  return <div ref={hostRef} className="h-full w-full overflow-hidden bg-[#262626]" />;
};
