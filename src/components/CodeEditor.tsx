import React, { useEffect, useRef } from 'react';
import { EditorState, StateEffect, StateField, RangeSet } from '@codemirror/state';
import {
  EditorView,
  Decoration,
  GutterMarker,
  gutter,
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
import type { CompilerDiagnostic, SupportedLanguage } from '../../shared/types';

interface CodeEditorProps {
  code: string;
  language: SupportedLanguage;
  theme: 'dark' | 'light';
  activeLine: number | null;
  errorLine: number | null;
  breakpoints: Set<number>;
  diagnostics: CompilerDiagnostic[];
  onChange: (nextCode: string) => void;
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
  { label: 'vector', type: 'class', detail: 'std::vector<T>', apply: 'vector<int> ' },
  { label: 'stack', type: 'class', detail: 'std::stack<T>', apply: 'stack<int> ' },
  { label: 'queue', type: 'class', detail: 'std::queue<T>', apply: 'queue<int> ' },
  { label: 'priority_queue', type: 'class', detail: 'std::priority_queue<T>', apply: 'priority_queue<int> ' },
  { label: 'unordered_map', type: 'class', detail: 'std::unordered_map<K,V>' },
  { label: 'unordered_set', type: 'class', detail: 'std::unordered_set<T>' },
  { label: 'pair', type: 'class', detail: 'std::pair<A,B>' },
  { label: 'string', type: 'class', detail: 'std::string' },
  { label: 'nullptr', type: 'keyword' },
  { label: 'swap', type: 'function', detail: 'std::swap(a, b)' },
  { label: 'sort', type: 'function', detail: 'std::sort(begin, end)' },
  { label: 'cout', type: 'variable', detail: 'std::cout << ' },
  { label: 'cin', type: 'variable', detail: 'std::cin >> ' },
  { label: 'endl', type: 'constant' },
  { label: 'struct', type: 'keyword' },
  { label: 'return', type: 'keyword' },
  { label: 'while', type: 'keyword' },
  { label: 'for', type: 'keyword', apply: 'for (int i = 0; i < n; i++) {\n    \n}' },
  { label: 'push_back', type: 'method' },
  { label: 'emplace_back', type: 'method' },
  { label: 'size', type: 'method', apply: 'size()' },
  { label: 'empty', type: 'method', apply: 'empty()' },
  { label: 'front', type: 'method', apply: 'front()' },
  { label: 'top', type: 'method', apply: 'top()' },
  { label: 'pop', type: 'method', apply: 'pop()' },
];

const darkHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#7aa2f7' },
  { tag: [tags.typeName, tags.className], color: '#73c6b6' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#9ec5fe' },
  { tag: tags.number, color: '#e0af68' },
  { tag: tags.string, color: '#9ece6a' },
  { tag: tags.comment, color: '#636f88', fontStyle: 'italic' },
  { tag: tags.operator, color: '#89ddff' },
  { tag: tags.meta, color: '#bb9af7' },
]);

const lightHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#2b5bb5' },
  { tag: [tags.typeName, tags.className], color: '#1b7f79' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#1e4ea8' },
  { tag: tags.number, color: '#b45309' },
  { tag: tags.string, color: '#2e7d32' },
  { tag: tags.comment, color: '#7c889e', fontStyle: 'italic' },
  { tag: tags.operator, color: '#3b6fd8' },
  { tag: tags.meta, color: '#7c3aed' },
]);

function getLangExtension(lang: SupportedLanguage) {
  if (lang === 'python') return python();
  if (lang === 'javascript') return javascript();
  return cpp();
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code,
  language,
  theme,
  activeLine,
  errorLine,
  breakpoints,
  diagnostics,
  onChange,
  onToggleBreakpoint,
  onRunShortcut,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onToggleBpRef = useRef(onToggleBreakpoint);
  const onRunRef = useRef(onRunShortcut);

  onChangeRef.current = onChange;
  onToggleBpRef.current = onToggleBreakpoint;
  onRunRef.current = onRunShortcut;

  // Rebuild editor when language or theme changes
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

    const cppAutoComplete = autocompletion({
      override:
        language === 'cpp'
          ? [
              (ctx) => {
                const word = ctx.matchBefore(/[A-Za-z_]\w*/);
                if (!word || (word.from === word.to && !ctx.explicit)) return null;
                return { from: word.from, options: CPP_COMPLETIONS };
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

  // Sync external code changes (e.g. loading example or formatting)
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

  // Sync active execution line & error line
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

  // Sync breakpoints
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setBreakpointsEffect.of(Array.from(breakpoints)),
    });
  }, [breakpoints]);

  // Sync compiler diagnostics as inline lint squiggles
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
