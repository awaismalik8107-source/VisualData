import React, { useEffect, useRef } from 'react';
import { EditorState, StateEffect, StateField, RangeSet } from '@codemirror/state';
import {
  EditorView,
  Decoration,
  WidgetType,
  GutterMarker,
  gutter,
  hoverTooltip,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  HighlightStyle,
  foldGutter,
} from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, type Completion } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { setDiagnostics, lintGutter, type Diagnostic } from '@codemirror/lint';
import { cpp } from '@codemirror/lang-cpp';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { tags } from '@lezer/highlight';
import type { CompilerDiagnostic, SupportedLanguage, TraceStep, TracedValue } from '../../shared/types';
import type { StaticAnalysisResult } from '../utils/staticAnalyzer';

interface CodeEditorProps {
  code: string;
  language: SupportedLanguage;
  theme: 'dark' | 'light';
  activeLine: number | null;
  errorLine: number | null;
  focusRange?: { startLine: number; endLine: number } | null;
  onExpandFullCode?: () => void;
  breakpoints: Set<number>;
  diagnostics: CompilerDiagnostic[];
  currentStep: TraceStep | null;
  staticAnalysis: StaticAnalysisResult;
  onChange: (nextCode: string) => void;
  onCursorLineChange?: (line: number) => void;
  onToggleBreakpoint: (line: number) => void;
  onRunShortcut: () => void;
}

const setActiveLineEffect = StateEffect.define<{ active: number | null; error: number | null }>();
const setBreakpointsEffect = StateEffect.define<number[]>();
const setFocusRangeEffect = StateEffect.define<{ startLine: number; endLine: number } | null>();

class CollapsedRegionWidget extends WidgetType {
  constructor(readonly fromLine: number, readonly toLine: number, readonly onExpand?: () => void) {
    super();
  }
  eq(other: CollapsedRegionWidget) {
    return this.fromLine === other.fromLine && this.toLine === other.toLine;
  }
  toDOM() {
    const el = document.createElement('div');
    el.style.cssText =
      'padding:2px 10px;margin:2px 0;font-family:var(--font-ui);font-size:11.5px;color:var(--text-muted);background:var(--bg-surface);border:1px dashed var(--border-strong);border-radius:5px;cursor:pointer;display:inline-block;';
    el.textContent = `⋯ Lines ${this.fromLine}–${this.toLine} collapsed in Function Focus (click to view full program) ⋯`;
    el.onclick = () => this.onExpand?.();
    return el;
  }
}

function createFocusField(onExpandRef: React.MutableRefObject<(() => void) | undefined>) {
  return StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      let next = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (e.is(setFocusRangeEffect)) {
          const range = e.value;
          if (!range) {
            next = Decoration.none;
            continue;
          }
          const totalLines = tr.state.doc.lines;
          const startL = Math.max(1, Math.min(range.startLine, totalLines));
          const endL = Math.max(startL, Math.min(range.endLine, totalLines));
          const decos = [];
          if (startL > 1) {
            const from = tr.state.doc.line(1).from;
            const to = tr.state.doc.line(startL - 1).to;
            decos.push(
              Decoration.replace({
                widget: new CollapsedRegionWidget(1, startL - 1, () => onExpandRef.current?.()),
                block: true,
              }).range(from, to)
            );
          }
          if (endL < totalLines) {
            const from = tr.state.doc.line(endL + 1).from;
            const to = tr.state.doc.line(totalLines).to;
            decos.push(
              Decoration.replace({
                widget: new CollapsedRegionWidget(endL + 1, totalLines, () => onExpandRef.current?.()),
                block: true,
              }).range(from, to)
            );
          }
          next = Decoration.set(decos);
        }
      }
      return next;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const el = document.createElement('div');
    el.className = 'cm-breakpoint-dot';
    el.title = 'Breakpoint (click to toggle)';
    return el;
  }
}

const bpMarker = new BreakpointMarker();

const breakpointField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setBreakpointsEffect)) {
        const builders: Array<{ from: number; value: GutterMarker }> = [];
        for (const lineNo of e.value) {
          if (lineNo >= 1 && lineNo <= tr.state.doc.lines) {
            builders.push({ from: tr.state.doc.line(lineNo).from, value: bpMarker });
          }
        }
        builders.sort((a, b) => a.from - b.from);
        next = RangeSet.of(builders.map((b) => b.value.range(b.from)));
      }
    }
    return next;
  },
});

const execLineField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setActiveLineEffect)) {
        const decos = [];
        const { active, error } = e.value;
        if (active && active >= 1 && active <= tr.state.doc.lines) {
          const line = tr.state.doc.line(active);
          decos.push(Decoration.line({ class: 'cm-active-exec-line' }).range(line.from));
        }
        if (error && error >= 1 && error <= tr.state.doc.lines) {
          const line = tr.state.doc.line(error);
          decos.push(Decoration.line({ class: 'cm-error-exec-line' }).range(line.from));
        }
        decos.sort((a, b) => a.from - b.from);
        next = Decoration.set(decos);
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const CPP_COMPLETIONS: Completion[] = [
  { label: 'class', type: 'keyword', apply: 'class Name {\npublic:\n    \n};' },
  { label: 'struct', type: 'keyword', apply: 'struct Node {\n    int data;\n    Node* next;\n};' },
  { label: 'vector', type: 'class', detail: 'std::vector<T>', apply: 'vector<int> ' },
  { label: 'stack', type: 'class', detail: 'std::stack<T>', apply: 'stack<int> ' },
  { label: 'queue', type: 'class', detail: 'std::queue<T>', apply: 'queue<int> ' },
  { label: 'priority_queue', type: 'class', detail: 'std::priority_queue<T>', apply: 'priority_queue<int> ' },
  { label: 'unordered_map', type: 'class', detail: 'std::unordered_map<K,V>' },
  { label: 'unordered_set', type: 'class', detail: 'std::unordered_set<T>' },
  { label: 'pair', type: 'class', detail: 'std::pair<A,B>' },
  { label: 'string', type: 'class', detail: 'std::string' },
  { label: 'nullptr', type: 'keyword' },
  { label: 'new', type: 'keyword' },
  { label: 'delete', type: 'keyword' },
  { label: 'swap', type: 'function', detail: 'std::swap(a, b)' },
  { label: 'sort', type: 'function', detail: 'std::sort(begin, end)' },
  { label: 'cout', type: 'variable', detail: 'std::cout << ' },
  { label: 'cin', type: 'variable', detail: 'std::cin >> ' },
  { label: 'endl', type: 'constant' },
  { label: 'return', type: 'keyword' },
  { label: 'while', type: 'keyword' },
  { label: 'for', type: 'keyword', apply: 'for (int i = 0; i < n; i++) {\n    \n}' },
];

const STL_MEMBER_COMPLETIONS: Record<string, Completion[]> = {
  vector: [
    { label: 'push_back', type: 'method', detail: 'void push_back(val)' },
    { label: 'pop_back', type: 'method', detail: 'void pop_back()' },
    { label: 'size', type: 'method', detail: 'size_t size()' },
    { label: 'empty', type: 'method', detail: 'bool empty()' },
    { label: 'front', type: 'method', detail: 'T& front()' },
    { label: 'back', type: 'method', detail: 'T& back()' },
    { label: 'begin', type: 'method', detail: 'iterator begin()' },
    { label: 'end', type: 'method', detail: 'iterator end()' },
    { label: 'clear', type: 'method', detail: 'void clear()' },
  ],
  stack: [
    { label: 'push', type: 'method', detail: 'void push(val)' },
    { label: 'pop', type: 'method', detail: 'void pop()' },
    { label: 'top', type: 'method', detail: 'T& top()' },
    { label: 'size', type: 'method', detail: 'size_t size()' },
    { label: 'empty', type: 'method', detail: 'bool empty()' },
  ],
  queue: [
    { label: 'push', type: 'method', detail: 'void push(val)' },
    { label: 'pop', type: 'method', detail: 'void pop()' },
    { label: 'front', type: 'method', detail: 'T& front()' },
    { label: 'back', type: 'method', detail: 'T& back()' },
    { label: 'size', type: 'method', detail: 'size_t size()' },
    { label: 'empty', type: 'method', detail: 'bool empty()' },
  ],
  string: [
    { label: 'length', type: 'method', detail: 'size_t length()' },
    { label: 'size', type: 'method', detail: 'size_t size()' },
    { label: 'empty', type: 'method', detail: 'bool empty()' },
    { label: 'substr', type: 'method', detail: 'string substr(pos, len)' },
    { label: 'push_back', type: 'method', detail: 'void push_back(char)' },
  ],
};

// Refined, readable syntax highlighting on clean white background
const lightHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#7c3aed', fontWeight: '500' },
  { tag: [tags.typeName, tags.className], color: '#0f766e', fontWeight: '500' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#1d4ed8' },
  { tag: tags.number, color: '#b45309' },
  { tag: tags.string, color: '#15803d' },
  { tag: tags.comment, color: '#737373', fontStyle: 'italic' },
  { tag: tags.operator, color: '#525252' },
  { tag: tags.meta, color: '#9333ea' },
  { tag: tags.variableName, color: '#171717' },
]);

const darkHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#c4b5fd', fontWeight: '500' },
  { tag: [tags.typeName, tags.className], color: '#5eead4', fontWeight: '500' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#93c5fd' },
  { tag: tags.number, color: '#fcd34d' },
  { tag: tags.string, color: '#86efac' },
  { tag: tags.comment, color: '#737373', fontStyle: 'italic' },
  { tag: tags.operator, color: '#a3a3a3' },
  { tag: tags.meta, color: '#d8b4fe' },
  { tag: tags.variableName, color: '#f5f5f5' },
]);

function getLangExtension(lang: SupportedLanguage) {
  if (lang === 'python') return python();
  if (lang === 'javascript') return javascript();
  return cpp();
}

function fmtHoverVal(v: TracedValue): string {
  if (v.kind === 'primitive') return String(v.value);
  if (v.kind === 'string') return `"${String(v.value)}"`;
  if (v.kind === 'pointer') return v.pointsTo ? `${v.pointsTo}${v.dangling ? ' (dangling!)' : ''}` : 'nullptr';
  if (v.kind === 'array') return `[${(v.elements || []).slice(0, 6).map((e) => String(e.value ?? '')).join(', ')}]`;
  return String(v.value ?? v.type);
}

/**
 * Infers variable -> base type bindings from C++ source for context-aware member completion (`head->`, `arr.`).
 */
function inferVarTypes(docText: string): Map<string, string> {
  const map = new Map<string, string>();
  const regex = /\b(?:const\s+)?(?:std::)?([A-Za-z_][A-Za-z0-9_]*)(?:\s*<[^>]+>)?\s*[*&]*\s+([A-Za-z_][A-Za-z0-9_]*)\b/g;
  const skip = new Set(['return', 'if', 'else', 'for', 'while', 'class', 'struct', 'new', 'delete', 'using', 'namespace']);
  let m: RegExpExecArray | null;
  while ((m = regex.exec(docText)) !== null) {
    const typeName = m[1];
    const varName = m[2];
    if (!skip.has(typeName) && !skip.has(varName)) {
      map.set(varName, typeName);
    }
  }
  return map;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code,
  language,
  theme,
  activeLine,
  errorLine,
  focusRange = null,
  onExpandFullCode,
  breakpoints,
  diagnostics,
  currentStep,
  staticAnalysis,
  onChange,
  onCursorLineChange,
  onToggleBreakpoint,
  onRunShortcut,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onCursorRef = useRef(onCursorLineChange);
  const onToggleBpRef = useRef(onToggleBreakpoint);
  const onRunRef = useRef(onRunShortcut);
  const onExpandRef = useRef(onExpandFullCode);
  const stepRef = useRef(currentStep);
  const analysisRef = useRef(staticAnalysis);

  onChangeRef.current = onChange;
  onCursorRef.current = onCursorLineChange;
  onToggleBpRef.current = onToggleBreakpoint;
  onRunRef.current = onRunShortcut;
  onExpandRef.current = onExpandFullCode;
  stepRef.current = currentStep;
  analysisRef.current = staticAnalysis;

  useEffect(() => {
    if (!containerRef.current) return;

    const bpGutter = gutter({
      class: 'cm-breakpoint-gutter',
      markers: (v) => v.state.field(breakpointField),
      domEventHandlers: {
        mousedown(view, line) {
          const lineNo = view.state.doc.lineAt(line.from).number;
          onToggleBpRef.current(lineNo);
          return true;
        },
      },
    });

    const symbolHover = hoverTooltip((view, pos) => {
      const { from, to, text } = view.state.doc.lineAt(pos);
      let start = pos;
      let end = pos;
      while (start > from && /[A-Za-z0-9_]/.test(text[start - from - 1])) start--;
      while (end < to && /[A-Za-z0-9_]/.test(text[end - from])) end++;
      if (start === end) return null;
      const word = text.slice(start - from, end - from);

      const step = stepRef.current;
      if (step) {
        const top = step.callStack[step.callStack.length - 1];
        const found = top?.variables.find((v) => v.name === word) || step.globals.find((g) => g.name === word);
        if (found) {
          return {
            pos: start,
            end,
            above: true,
            create() {
              const dom = document.createElement('div');
              dom.style.padding = '6px 10px';
              dom.innerHTML = `<div style="font-family:var(--font-mono)"><strong>${found.name}</strong> : ${found.type}</div><div style="font-family:var(--font-mono);margin-top:2px">= ${fmtHoverVal(found.value)}</div><div style="font-size:10px;color:var(--text-muted);margin-top:2px">${found.address}</div>`;
              return { dom };
            },
          };
        }
      }

      const analysis = analysisRef.current;
      const cls = analysis.classes.find((c) => c.name === word);
      if (cls) {
        return {
          pos: start,
          end,
          above: true,
          create() {
            const dom = document.createElement('div');
            dom.style.padding = '6px 10px';
            dom.textContent = `${cls.kind} ${cls.name} (line ${cls.line}) · ${cls.attributes.length} field(s)`;
            return { dom };
          },
        };
      }

      const fn = analysis.functions.find((f) => f.name === word);
      if (fn) {
        return {
          pos: start,
          end,
          above: true,
          create() {
            const dom = document.createElement('div');
            dom.style.padding = '6px 10px';
            dom.textContent = `${fn.returnType} ${fn.name}(${fn.params}) — line ${fn.line}`;
            return { dom };
          },
        };
      }

      return null;
    });

    const cppAutoComplete = autocompletion({
      override:
        language === 'cpp'
          ? [
              (ctx) => {
                const docText = ctx.state.doc.toString();
                // 1. Member completion after `head->` or `obj.`
                const memberMatch = ctx.matchBefore(/([A-Za-z_][A-Za-z0-9_]*)\s*(->|\.)\s*([A-Za-z0-9_]*)/);
                if (memberMatch) {
                  const m = memberMatch.text.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(->|\.)\s*([A-Za-z0-9_]*)$/);
                  if (m) {
                    const objName = m[1];
                    const typed = m[3] || '';
                    const varTypes = inferVarTypes(docText);
                    const typeName = varTypes.get(objName);
                    const cls = typeName ? analysisRef.current.classes.find((c) => c.name === typeName) : undefined;
                    const memberFrom = memberMatch.to - typed.length;

                    if (cls) {
                      const opts: Completion[] = cls.attributes.map((a) => ({
                        label: a.name,
                        type: 'property',
                        detail: a.type,
                      }));
                      if (opts.length > 0) return { from: memberFrom, options: opts };
                    }
                    if (typeName && STL_MEMBER_COMPLETIONS[typeName]) {
                      return { from: memberFrom, options: STL_MEMBER_COMPLETIONS[typeName] };
                    }
                  }
                }

                // 2. General identifier / class / function / variable completion
                const word = ctx.matchBefore(/[A-Za-z_]\w*/);
                if (!word || (word.from === word.to && !ctx.explicit)) return null;

                const varTypes = inferVarTypes(docText);
                const varOpts: Completion[] = Array.from(varTypes.entries()).map(([name, t]) => ({
                  label: name,
                  type: 'variable',
                  detail: t,
                }));

                const fnOpts: Completion[] = analysisRef.current.functions.map((f) => ({
                  label: f.name,
                  type: 'function',
                  detail: `(${f.params}) -> ${f.returnType}`,
                }));

                const clsOpts: Completion[] = analysisRef.current.classes.map((c) => ({
                  label: c.name,
                  type: 'class',
                  detail: c.kind,
                }));

                return {
                  from: word.from,
                  options: [...varOpts, ...clsOpts, ...fnOpts, ...CPP_COMPLETIONS],
                };
              },
            ]
          : undefined,
    });

    const focusField = createFocusField(onExpandRef);

    const state = EditorState.create({
      doc: code,
      extensions: [
        breakpointField,
        execLineField,
        focusField,
        bpGutter,
        lineNumbers(),
        foldGutter(),
        lintGutter(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        symbolHover,
        cppAutoComplete,
        getLangExtension(language),
        syntaxHighlighting(theme === 'dark' ? darkHighlight : lightHighlight),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              onRunRef.current();
              return true;
            },
          },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const lineNo = update.state.doc.lineAt(head).number;
            onCursorRef.current?.(lineNo);
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, theme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== code) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: code },
      });
    }
  }, [code]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setActiveLineEffect.of({ active: activeLine, error: errorLine }),
    });
    if (activeLine && activeLine >= 1 && activeLine <= view.state.doc.lines) {
      const pos = view.state.doc.line(activeLine).from;
      view.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: 'nearest' }),
      });
    }
  }, [activeLine, errorLine]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setFocusRangeEffect.of(focusRange),
    });
    if (focusRange && focusRange.startLine >= 1 && focusRange.startLine <= view.state.doc.lines) {
      const pos = view.state.doc.line(focusRange.startLine).from;
      view.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: 'start' }),
      });
    }
  }, [focusRange]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setBreakpointsEffect.of(Array.from(breakpoints)),
    });
  }, [breakpoints]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cmDiags: Diagnostic[] = [];
    for (const d of diagnostics) {
      const lineNo = Math.min(Math.max(d.line, 1), view.state.doc.lines);
      const lineInfo = view.state.doc.line(lineNo);
      const from = Math.min(lineInfo.from + Math.max(0, d.column - 1), lineInfo.to);
      const to = Math.min(Math.max(from + 1, lineInfo.to), view.state.doc.length);
      cmDiags.push({
        from,
        to: Math.max(from, to),
        severity: d.severity === 'warning' ? 'warning' : d.severity === 'note' ? 'info' : 'error',
        message: d.suggestion ? `${d.message}\nHint: ${d.suggestion}` : d.message,
      });
    }
    view.dispatch(setDiagnostics(view.state, cmDiags));
  }, [diagnostics]);

  return <div ref={containerRef} style={{ height: '100%', width: '100%' }} />;
};
