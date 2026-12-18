import React, { useEffect, useRef } from 'react';
import { EditorState, StateEffect, StateField, RangeSet } from '@codemirror/state';
import {
  EditorView,
  Decoration,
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
  { label: 'push_back', type: 'method' },
  { label: 'size', type: 'method', apply: 'size()' },
  { label: 'empty', type: 'method', apply: 'empty()' },
];

// Refined monochromatic syntax highlighting (high contrast, zero garish colors)
const darkHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#ffffff', fontWeight: '600' },
  { tag: [tags.typeName, tags.className], color: '#e5e5e5', fontWeight: '600' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#f0f0f0' },
  { tag: tags.number, color: '#d4d4d4' },
  { tag: tags.string, color: '#b8b8b8' },
  { tag: tags.comment, color: '#6e6e6e', fontStyle: 'italic' },
  { tag: tags.operator, color: '#c0c0c0' },
  { tag: tags.meta, color: '#a8a8a8' },
]);

const lightHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#0a0a0a', fontWeight: '600' },
  { tag: [tags.typeName, tags.className], color: '#1c1c1c', fontWeight: '600' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#242424' },
  { tag: tags.number, color: '#3a3a3a' },
  { tag: tags.string, color: '#525252' },
  { tag: tags.comment, color: '#8a8a8a', fontStyle: 'italic' },
  { tag: tags.operator, color: '#242424' },
  { tag: tags.meta, color: '#555555' },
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

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code,
  language,
  theme,
  activeLine,
  errorLine,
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
  const stepRef = useRef(currentStep);
  const analysisRef = useRef(staticAnalysis);

  onChangeRef.current = onChange;
  onCursorRef.current = onCursorLineChange;
  onToggleBpRef.current = onToggleBreakpoint;
  onRunRef.current = onRunShortcut;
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

      // 1. Live runtime variable inspection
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
              dom.style.padding = '5px 8px';
              dom.innerHTML = `<div><strong>${found.name}</strong> : ${found.type}</div><div>value = ${fmtHoverVal(found.value)}</div><div style="opacity:0.65">addr ${found.address}</div>`;
              return { dom };
            },
          };
        }
      }

      // 2. Static class / function hover info
      const analysis = analysisRef.current;
      const cls = analysis.classes.find((c) => c.name === word);
      if (cls) {
        return {
          pos: start,
          end,
          above: true,
          create() {
            const dom = document.createElement('div');
            dom.style.padding = '5px 8px';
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
            dom.style.padding = '5px 8px';
            dom.textContent = `${fn.returnType} ${fn.name}(${fn.params}) — defined at line ${fn.line}`;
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
                const word = ctx.matchBefore(/[A-Za-z_]\w*/);
                if (!word || (word.from === word.to && !ctx.explicit)) return null;
                const dynamicOptions: Completion[] = [
                  ...analysisRef.current.classes.map((c) => ({ label: c.name, type: 'class', detail: c.kind })),
                  ...analysisRef.current.functions.map((f) => ({ label: f.name, type: 'function', detail: f.returnType })),
                  ...CPP_COMPLETIONS,
                ];
                return { from: word.from, options: dynamicOptions };
              },
            ]
          : undefined,
    });

    const state = EditorState.create({
      doc: code,
      extensions: [
        breakpointField,
        execLineField,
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
