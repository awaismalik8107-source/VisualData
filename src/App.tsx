import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  StepForward,
  StepBack,
  ArrowDownToLine,
  ArrowRightFromLine,
  ArrowUpFromLine,
  Sun,
  Moon,
  Maximize2,
  Minimize2,
  Code2,
  GitCompare,
  GraduationCap,
  Settings,
  Radio,
  ChevronUp,
  ChevronDown,
  FunctionSquare,
} from 'lucide-react';
import type {
  AIAssistResponse,
  AIProviderConfig,
  AssistantMode,
  DetectedFunctionInfo,
  ExecutionStatus,
  FunctionFocusConfig,
  InputPreset,
  LabelDisplayMode,
  RepeatMode,
  SupportedLanguage,
  TraceResponse,
  VisualizationKind,
} from '../shared/types';
import { extractClassesAndFunctions, generateTestInputsForFunction } from '../shared/functionAnalysis';
import { EXAMPLE_LIBRARY, type PracticeExercise } from './data/examples';
import { CodeEditor } from './components/CodeEditor';
import { VisualizationPanel } from './components/visualizers/VisualizationPanel';
import { BottomPanel, type BottomTab } from './components/BottomPanel';
import { CompareModal } from './components/CompareModal';
import { PracticeModal } from './components/PracticeModal';
import { FunctionPickerModal } from './components/FunctionPickerModal';
import { EditInputsModal } from './components/EditInputsModal';
import { InteractiveInputModal } from './components/InteractiveInputModal';
import { formatCode } from './utils/codeFormatter';
import { analyzeCppStatic } from './utils/staticAnalyzer';
import { selectCursorAwareStep } from './utils/cursorState';

/**
 * Parser-aware editing boundary heuristic:
 * Returns true when code appears structurally incomplete (unbalanced braces/parens or trailing operator)
 * so adaptive debounce waits longer instead of firing premature compilation errors while typing.
 */
function looksIncompleteEdit(code: string): boolean {
  let braces = 0;
  let parens = 0;
  for (const ch of code) {
    if (ch === '{') braces++;
    else if (ch === '}') braces--;
    else if (ch === '(') parens++;
    else if (ch === ')') parens--;
  }
  if (braces !== 0 || parens !== 0) return true;
  const lastNonEmpty = code
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  if (!lastNonEmpty) return true;
  if (/(->|\.|=|\+|-|\*|\/|,|\(|<)$/.test(lastNonEmpty)) return true;
  return false;
}

const WORKSPACE_STORAGE_KEY = 'codetrace_workspace_v1';

interface SavedWorkspace {
  code?: string;
  language?: SupportedLanguage;
  selectedExampleId?: string;
  theme?: 'light' | 'dark';
  fontSize?: number;
  labelMode?: LabelDisplayMode;
}

function loadSavedWorkspace(): SavedWorkspace {
  try {
    return JSON.parse(localStorage.getItem(WORKSPACE_STORAGE_KEY) || '{}') as SavedWorkspace;
  } catch {
    return {};
  }
}

export const App: React.FC = () => {
  const defaultExample = EXAMPLE_LIBRARY[0];
  const saved = useMemo(() => loadSavedWorkspace(), []);

  const [language, setLanguage] = useState<SupportedLanguage>(saved.language || defaultExample.language);
  const [selectedExampleId, setSelectedExampleId] = useState<string>(saved.selectedExampleId || defaultExample.id);
  const [code, setCode] = useState<string>(saved.code ?? defaultExample.code);
  const [stdin, setStdin] = useState<string>('');
  const [theme, setTheme] = useState<'light' | 'dark'>(saved.theme || 'light');
  const [fontSize, setFontSize] = useState<number>(saved.fontSize || 13);
  const [pythonAvailable, setPythonAvailable] = useState<boolean>(true);

  // Two independent visualization modes: 'live' (default) vs 'play'
  const [vizMode, setVizMode] = useState<'live' | 'play'>('live');
  const [autoLive, setAutoLive] = useState<boolean>(true);
  const [debounceBaseMs, setDebounceBaseMs] = useState<number>(1100);
  const [cursorLine, setCursorLine] = useState<number>(19);
  const [selectedOccurrence, setSelectedOccurrence] = useState<number | null>(null);

  // Independent Function Focus Mode
  const [functionFocus, setFunctionFocus] = useState<FunctionFocusConfig | null>(null);
  const [expandFullCode, setExpandFullCode] = useState<boolean>(false);
  const [showFunctionPicker, setShowFunctionPicker] = useState<boolean>(false);
  const [showEditInputs, setShowEditInputs] = useState<boolean>(false);
  const [inputHistory, setInputHistory] = useState<string[]>([]);

  // Workspace layout
  const [leftWidthPct, setLeftWidthPct] = useState<number>(46);
  const [bottomHeightPx, setBottomHeightPx] = useState<number>(220);
  const [bottomOpen, setBottomOpen] = useState<boolean>(false);
  const [fullScreenViz, setFullScreenViz] = useState<boolean>(false);

  // Execution & playback state
  const [running, setRunning] = useState<boolean>(false);
  const [execStatus, setExecStatus] = useState<ExecutionStatus>('idle');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [showInputModal, setShowInputModal] = useState<boolean>(false);
  const [sendingInput, setSendingInput] = useState<boolean>(false);
  const [labelMode, setLabelMode] = useState<LabelDisplayMode>(saved.labelMode || 'combined');
  const [trace, setTrace] = useState<TraceResponse | null>(null);
  const [lastValidTrace, setLastValidTrace] = useState<TraceResponse | null>(null);
  const [playStepIndex, setPlayStepIndex] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(450);
  const [breakpoints, setBreakpoints] = useState<Set<number>>(new Set());
  const [selectedView, setSelectedView] = useState<VisualizationKind>('auto');

  // Settings & secondary tools
  const [showSettingsMenu, setShowSettingsMenu] = useState<boolean>(false);
  const [maxSteps, setMaxSteps] = useState<number>(1500);
  const [timeoutMs, setTimeoutMs] = useState<number>(5000);

  // Bottom drawer & learning tools
  const [bottomTab, setBottomTab] = useState<BottomTab>('console');
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [assistantMode, setAssistantMode] = useState<AssistantMode>('learning');
  const [aiConfig, setAiConfig] = useState<AIProviderConfig>({ provider: 'none' });
  const [aiResponse, setAiResponse] = useState<AIAssistResponse | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [showCompare, setShowCompare] = useState<boolean>(false);
  const [showPractice, setShowPractice] = useState<boolean>(false);
  const [completedExercises, setCompletedExercises] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('codetrace_completed') || '[]');
    } catch {
      return [];
    }
  });

  const mainSplitRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef<number>(0);

  const staticAnalysis = useMemo(() => analyzeCppStatic(code), [code]);
  const { classes: parsedClasses, functions: detectedFunctions } = useMemo(
    () => extractClassesAndFunctions(code),
    [code]
  );

  const isStaleTrace = Boolean(trace && !trace.ok && lastValidTrace && lastValidTrace.steps.length > 0);
  const displayTrace = isStaleTrace ? lastValidTrace : trace;

  const cursorSelection = useMemo(
    () => selectCursorAwareStep(displayTrace?.steps || [], cursorLine, code, selectedOccurrence),
    [displayTrace, cursorLine, code, selectedOccurrence]
  );

  // Compute loop iteration metadata for current line (works in both Live & Play modes!)
  const loopIterationInfo = useMemo(() => {
    const steps = displayTrace?.steps || [];
    if (steps.length === 0) return null;
    if (vizMode === 'live') {
      if (cursorSelection.totalOccurrences && cursorSelection.totalOccurrences > 1) {
        return {
          current: cursorSelection.occurrence ?? cursorSelection.totalOccurrences,
          total: cursorSelection.totalOccurrences,
          indices: cursorSelection.occurrenceStepIndices || [],
        };
      }
      return null;
    }
    // Play mode: find all occurrences of the current step's line
    const curStep = steps[Math.min(playStepIndex, steps.length - 1)];
    if (!curStep) return null;
    const indices: number[] = [];
    for (let i = 0; i < steps.length; i++) {
      if (steps[i].line === curStep.line) indices.push(i);
    }
    if (indices.length <= 1) return null;
    const pos = indices.indexOf(curStep.index);
    return {
      current: pos >= 0 ? pos + 1 : 1,
      total: indices.length,
      indices,
    };
  }, [displayTrace, vizMode, cursorSelection, playStepIndex]);

  const handleStepLoopIteration = (delta: -1 | 1) => {
    if (!loopIterationInfo) return;
    const nextOcc = Math.min(loopIterationInfo.total, Math.max(1, loopIterationInfo.current + delta));
    if (vizMode === 'live') {
      setSelectedOccurrence(nextOcc);
    } else {
      setPlaying(false);
      const targetStepIdx = loopIterationInfo.indices[nextOcc - 1];
      if (targetStepIdx !== undefined) setPlayStepIndex(targetStepIdx);
    }
  };

  const activeStepIndex =
    vizMode === 'live'
      ? activeSessionId && displayTrace && displayTrace.steps.length > 0
        ? displayTrace.steps.length - 1
        : cursorSelection.stepIndex
      : playStepIndex;
  const currentStep =
    displayTrace && displayTrace.steps.length > 0
      ? displayTrace.steps[Math.min(activeStepIndex, displayTrace.steps.length - 1)]
      : null;
  const prevStep =
    displayTrace && activeStepIndex > 0 && activeStepIndex < displayTrace.steps.length
      ? displayTrace.steps[activeStepIndex - 1]
      : null;

  // Auto-save workspace to localStorage so user code survives refresh
  useEffect(() => {
    try {
      localStorage.setItem(
        WORKSPACE_STORAGE_KEY,
        JSON.stringify({ code, language, selectedExampleId, theme, fontSize, labelMode })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [code, language, selectedExampleId, theme, fontSize, labelMode]);

  // Query backend /api/health to gate unavailable languages (e.g. Python on Vercel)
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((h: { engines?: { python?: { available?: boolean } } }) => {
        if (h?.engines?.python && h.engines.python.available === false) {
          setPythonAvailable(false);
          setLanguage((cur) => (cur === 'python' ? 'cpp' : cur));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.setProperty('--editor-font-size', `${fontSize}px`);
  }, [fontSize]);

  // Detect if C++ code reads from stdin interactively (`cin >>`, `getline(cin`, `cin.get`, `scanf`)
  const codeUsesInteractiveInput = useMemo(
    () => language === 'cpp' && !stdin.trim() && /\b(cin\s*>>|getline\s*\(\s*(?:std::)?cin|cin\.get|scanf\s*\()/.test(code),
    [code, language, stdin]
  );

  // Execute with request cancellation so superseded compilations never overwrite newer results
  const executeTrace = useCallback(
    async (overrideFocus?: FunctionFocusConfig | null) => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      if (activeSessionId) {
        fetch('/api/session/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: activeSessionId }),
        }).catch(() => {});
        setActiveSessionId(null);
        setShowInputModal(false);
      }

      const controller = new AbortController();
      abortRef.current = controller;
      const myReqId = ++reqIdRef.current;

      const activeFocus = overrideFocus !== undefined ? overrideFocus : functionFocus;
      const useInteractive = codeUsesInteractiveInput && !activeFocus;

      setRunning(true);
      setExecStatus('compiling');
      setPlaying(false);
      try {
        const endpoint = useInteractive ? '/api/session/start' : '/api/execute';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            code,
            language,
            stdin,
            maxSteps,
            timeoutMs,
            functionFocus: language === 'cpp' ? activeFocus : null,
          }),
        });
        if (myReqId !== reqIdRef.current) return;
        const data = (await res.json()) as TraceResponse;
        if (myReqId !== reqIdRef.current) return;

        setTrace(data);
        if (data.status === 'waiting_input' && data.sessionId) {
          setActiveSessionId(data.sessionId);
          setExecStatus('waiting_input');
          setInputHistory([]);
          if (data.steps.length > 0) {
            setLastValidTrace(data);
            setPlayStepIndex(data.steps.length - 1);
          }
          // Live Visualizer: inline terminal without automatic modal interruption
          // Play Visualizer: open movable popup at input boundary
          if (vizMode === 'play') {
            setShowInputModal(true);
          } else {
            setShowInputModal(false);
            setBottomTab('console');
            setBottomOpen(true);
          }
        } else {
          setActiveSessionId(null);
          setShowInputModal(false);
          setExecStatus(data.ok ? 'completed' : 'failed');
          if (data.ok && data.steps.length > 0) {
            setLastValidTrace(data);
            setPlayStepIndex(0);
          }
        }
        if (!data.ok || data.runtimeError) {
          setBottomTab('errors');
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        if (myReqId !== reqIdRef.current) return;
        setExecStatus('failed');
        setTrace({
          ok: false,
          language,
          status: 'failed',
          errorCategory: 'backend',
          compileTimeMs: 0,
          executionTimeMs: 0,
          diagnostics: [
            {
              line: 1,
              column: 1,
              severity: 'error',
              message: err instanceof Error ? err.message : 'Execution server unreachable.',
            },
          ],
          memoryLeaks: [],
          danglingWarnings: [],
          stdout: '',
          steps: [],
          truncated: false,
          detectedStructures: [],
          limitations: [],
        });
      } finally {
        if (myReqId === reqIdRef.current) {
          setRunning(false);
        }
      }
    },
    [code, language, stdin, maxSteps, timeoutMs, functionFocus, activeSessionId, codeUsesInteractiveInput]
  );

  const handleSendInteractiveInput = async (value: string) => {
    if (!activeSessionId) return;
    setSendingInput(true);
    setExecStatus('running');
    const nextHistory = [...inputHistory, value];
    setInputHistory(nextHistory);
    try {
      const res = await fetch('/api/session/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSessionId,
          input: value,
          code,
          language,
          inputs: nextHistory,
          maxSteps,
          timeoutMs,
        }),
      });
      const data = (await res.json()) as TraceResponse;
      setTrace(data);
      if (data.steps.length > 0) {
        setLastValidTrace(data);
        // Synchronize playhead & visualizer immediately to latest runtime state
        setPlayStepIndex(data.steps.length - 1);
      }

      if (data.status === 'waiting_input' && data.sessionId) {
        setActiveSessionId(data.sessionId);
        setExecStatus('waiting_input');
        setShowInputModal(vizMode === 'play');
      } else {
        setActiveSessionId(null);
        setShowInputModal(false);
        setExecStatus(data.ok ? 'completed' : 'failed');
      }
    } finally {
      setSendingInput(false);
    }
  };

  const replayInteractiveInputs = async (nextInputs: string[]) => {
    setSendingInput(true);
    setExecStatus('running');
    setInputHistory(nextInputs);

    if (activeSessionId && activeSessionId !== 'vercel-stateless') {
      fetch('/api/session/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSessionId }),
      }).catch(() => {});
    }

    try {
      const combinedStdin = nextInputs.length > 0 ? nextInputs.join('\n') + '\n' : '';
      const res = await fetch('/api/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          language,
          stdin: combinedStdin,
          maxSteps,
          timeoutMs,
          functionFocus: null,
        }),
      });
      const data = (await res.json()) as TraceResponse;
      setTrace(data);
      if (data.steps.length > 0) setLastValidTrace(data);
      if (data.status === 'waiting_input' && data.sessionId) {
        setActiveSessionId(data.sessionId);
        setExecStatus('waiting_input');
        setShowInputModal(true);
      } else {
        setActiveSessionId(null);
        setShowInputModal(false);
        setExecStatus(data.ok ? 'completed' : 'failed');
      }
    } finally {
      setSendingInput(false);
    }
  };

  const handleDeletePreviousInput = () => {
    if (inputHistory.length === 0) return;
    replayInteractiveInputs(inputHistory.slice(0, -1));
  };

  const handleClearInputs = () => {
    setStdin('');
    replayInteractiveInputs([]);
  };

  const handleStopInteractiveSession = () => {
    if (activeSessionId) {
      fetch('/api/session/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSessionId }),
      }).catch(() => {});
    }
    setActiveSessionId(null);
    setShowInputModal(false);
    setExecStatus('paused');
  };

  // Adaptive parser-aware debounced auto-execution (1.1s on complete boundaries, 2.5s if mid-edit)
  useEffect(() => {
    if (!autoLive || !code.trim()) return;
    const delay = looksIncompleteEdit(code) ? Math.min(3000, debounceBaseMs + 1400) : debounceBaseMs;
    const timer = window.setTimeout(() => {
      executeTrace();
    }, delay);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, language, stdin, autoLive, debounceBaseMs]);

  // Playback timer (Play Visualizer mode only)
  useEffect(() => {
    if (vizMode !== 'play' || !playing) return;
    const total = displayTrace?.steps.length ?? 0;
    if (total === 0) {
      setPlaying(false);
      if (activeSessionId && execStatus === 'waiting_input') {
        setShowInputModal(true);
      }
      return;
    }
    const timer = window.setInterval(() => {
      setPlayStepIndex((prev) => {
        const next = prev + 1;
        if (next >= total) {
          setPlaying(false);
          if (activeSessionId && execStatus === 'waiting_input') {
            setShowInputModal(true);
          }
          return prev;
        }
        if (breakpoints.has(displayTrace!.steps[next].line)) {
          setPlaying(false);
        }
        return next;
      });
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [vizMode, playing, displayTrace, speedMs, breakpoints, activeSessionId, execStatus]);

  const handleSelectFunction = (fn: DetectedFunctionInfo) => {
    const args = generateTestInputsForFunction(fn, parsedClasses, 'normal');
    const nextFocus: FunctionFocusConfig = {
      functionId: fn.id,
      functionName: fn.name,
      className: fn.className,
      signature: fn.signature,
      startLine: fn.line,
      endLine: fn.endLine,
      preset: 'normal',
      args,
      repeatCount: 1,
      repeatMode: 'persistent',
    };
    setFunctionFocus(nextFocus);
    setExpandFullCode(false);
    setShowFunctionPicker(false);
    setSelectedView('auto');
    setCursorLine(fn.line + 1);
    executeTrace(nextFocus);
  };

  const handleApplyPreset = (preset: InputPreset) => {
    if (!functionFocus) return;
    const fn = detectedFunctions.find((f) => f.id === functionFocus.functionId);
    if (!fn) return;
    const args = generateTestInputsForFunction(fn, parsedClasses, preset);
    const nextFocus: FunctionFocusConfig = { ...functionFocus, preset, args };
    setFunctionFocus(nextFocus);
    executeTrace(nextFocus);
  };

  const handleApplyCustomInputs = (nextFocus: FunctionFocusConfig) => {
    setFunctionFocus(nextFocus);
    executeTrace(nextFocus);
  };

  const handleUpdateFunctionRepeat = (repeatCount: number, repeatMode: RepeatMode) => {
    if (!functionFocus) return;
    const nextFocus: FunctionFocusConfig = { ...functionFocus, repeatCount, repeatMode };
    setFunctionFocus(nextFocus);
    executeTrace(nextFocus);
  };

  const handleExitFunctionFocus = () => {
    setFunctionFocus(null);
    setExpandFullCode(false);
    executeTrace(null);
  };

  const switchVizMode = (nextMode: 'live' | 'play') => {
    setPlaying(false);
    setVizMode(nextMode);
    if (nextMode === 'live') {
      setShowInputModal(false);
    } else if (nextMode === 'play') {
      setPlayStepIndex(0);
      if (!displayTrace) {
        executeTrace();
      } else if (activeSessionId && execStatus === 'waiting_input' && displayTrace.steps.length <= 1) {
        setShowInputModal(true);
      }
    }
  };

  const stepForward = () => {
    if (!displayTrace || displayTrace.steps.length === 0) {
      if (vizMode === 'play' && activeSessionId && execStatus === 'waiting_input') {
        setShowInputModal(true);
      }
      return;
    }
    setPlaying(false);
    if (playStepIndex >= displayTrace.steps.length - 1) {
      if (vizMode === 'play' && activeSessionId && execStatus === 'waiting_input') {
        setShowInputModal(true);
      }
      return;
    }
    setPlayStepIndex((i) => Math.min(displayTrace.steps.length - 1, i + 1));
  };

  const stepBackward = () => {
    if (!displayTrace || displayTrace.steps.length === 0) return;
    setPlaying(false);
    setPlayStepIndex((i) => Math.max(0, i - 1));
  };

  const stepOver = () => {
    if (!displayTrace || !currentStep) return;
    setPlaying(false);
    const curDepth = currentStep.callStack.length;
    for (let i = playStepIndex + 1; i < displayTrace.steps.length; i++) {
      if (displayTrace.steps[i].callStack.length <= curDepth) {
        setPlayStepIndex(i);
        return;
      }
    }
    setPlayStepIndex(displayTrace.steps.length - 1);
  };

  const stepOut = () => {
    if (!displayTrace || !currentStep) return;
    setPlaying(false);
    const curDepth = currentStep.callStack.length;
    for (let i = playStepIndex + 1; i < displayTrace.steps.length; i++) {
      if (displayTrace.steps[i].callStack.length < curDepth) {
        setPlayStepIndex(i);
        return;
      }
    }
    setPlayStepIndex(displayTrace.steps.length - 1);
  };

  const toggleBreakpoint = useCallback((line: number) => {
    setBreakpoints((prev) => {
      const next = new Set(prev);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });
  }, []);

  const handleSelectExample = (id: string) => {
    const ex = EXAMPLE_LIBRARY.find((e) => e.id === id);
    if (!ex) return;
    // Clear previous example's trace immediately so old diagram never appears unlabeled next to new source
    setTrace(null);
    setLastValidTrace(null);
    setActiveSessionId(null);
    setShowInputModal(false);
    setInputHistory([]);
    setSelectedExampleId(ex.id);
    setLanguage(ex.language);
    setCode(ex.code);
    setStdin(ex.stdin || '');
    setFunctionFocus(null);
    setExpandFullCode(false);
    setSelectedView('auto');
    setPlayStepIndex(0);
    setPlaying(false);
  };

  const handleLoadExercise = (ex: PracticeExercise) => {
    setLanguage('cpp');
    setCode(ex.starterCode);
    setStdin(ex.testCases[0]?.input || '');
    setFunctionFocus(null);
    setPlayStepIndex(0);
    setPlaying(false);
  };

  const handleMarkCompleted = (id: string) => {
    setCompletedExercises((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      localStorage.setItem('codetrace_completed', JSON.stringify(next));
      return next;
    });
  };

  const handleAskAssistant = async (prompt?: string) => {
    setAiLoading(true);
    try {
      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: assistantMode,
          language,
          code,
          prompt,
          currentStep,
          diagnostics: trace?.diagnostics || [],
          runtimeError: trace?.runtimeError || null,
          stats: currentStep?.stats || displayTrace?.steps[displayTrace.steps.length - 1]?.stats || null,
          providerConfig: aiConfig,
        }),
      });
      const data = (await res.json()) as AIAssistResponse;
      setAiResponse(data);
    } finally {
      setAiLoading(false);
    }
  };

  const startHorizontalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = mainSplitRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setLeftWidthPct(Math.min(70, Math.max(26, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startVerticalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = bottomHeightPx;
    const onMove = (ev: MouseEvent) => {
      const next = startH + (startY - ev.clientY);
      setBottomHeightPx(Math.min(440, Math.max(120, next)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const activeLine = vizMode === 'play' && currentStep ? currentStep.line : null;
  const errorLine =
    trace?.errorCategory === 'instrumentation'
      ? null
      : (trace?.runtimeError?.line ?? trace?.diagnostics.find((d) => d.line > 0)?.line ?? null);
  const problemCount = (trace?.diagnostics.length || 0) + (trace?.runtimeError ? 1 : 0);
  const categories = Array.from(new Set(EXAMPLE_LIBRARY.map((e) => e.category)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      {/* Clean White-First Top Navigation (Zero Duplicate Controls) */}
      <header className="topbar">
        <div className="topbar-group">
          <div className="brand">
            <span className="brand-mark">CT</span>
            <span>CodeTrace</span>
          </div>

          <select
            className="select"
            aria-label="Programming language"
            value={language}
            onChange={(e) => {
              setLanguage(e.target.value as SupportedLanguage);
              setFunctionFocus(null);
            }}
          >
            <option value="cpp">C++</option>
            <option value="python" disabled={!pythonAvailable}>
              {pythonAvailable ? 'Python' : 'Python (Local / Docker only)'}
            </option>
          </select>

          <select
            className="select"
            aria-label="Examples"
            value={selectedExampleId}
            onChange={(e) => handleSelectExample(e.target.value)}
            style={{ maxWidth: 215 }}
          >
            {categories.map((cat) => (
              <optgroup key={cat} label={cat}>
                {EXAMPLE_LIBRARY.filter((e) => e.category === cat).map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="topbar-group" style={{ position: 'relative' }}>
          {/* Live Mode Status Indicator */}
          <button
            className="status-pill"
            onClick={() => {
              if (vizMode === 'play') switchVizMode('live');
              else setAutoLive((v) => !v);
            }}
            title={autoLive ? 'Live analysis active (click to pause)' : 'Live analysis paused (click to resume)'}
          >
            <span
              className={`status-dot ${
                running || execStatus === 'waiting_input'
                  ? 'updating'
                  : isStaleTrace
                    ? 'stale'
                    : !autoLive
                      ? 'paused'
                      : ''
              }`}
            />
            {execStatus === 'waiting_input'
              ? 'Waiting for input…'
              : running
                ? 'Compiling…'
                : isStaleTrace
                  ? 'Last valid'
                  : autoLive
                    ? 'Visualization ready'
                    : 'Paused'}
          </button>

          {/* Visualize Function Button (beside Play Visualizer) */}
          {language === 'cpp' && (
            <button
              className={`btn ${functionFocus ? 'btn-active' : ''}`}
              onClick={() => setShowFunctionPicker(true)}
              title="Visualize a single function or class method independently"
            >
              <FunctionSquare size={14} strokeWidth={1.75} />
              Visualize Function
            </button>
          )}

          {/* Play Visualizer Button (single primary location, no duplicates) */}
          {vizMode === 'live' ? (
            <button className="btn btn-primary" onClick={() => switchVizMode('play')}>
              <Play size={13} strokeWidth={1.75} />
              Play Visualizer
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => switchVizMode('live')}>
              <Radio size={13} strokeWidth={1.75} />
              Back to Live
            </button>
          )}

          {/* Settings Menu */}
          <button
            className={`btn btn-ghost ${showSettingsMenu ? 'btn-active' : ''}`}
            onClick={() => setShowSettingsMenu((s) => !s)}
            aria-label="Settings"
            title="Settings & tools"
          >
            <Settings size={15} strokeWidth={1.75} />
          </button>

          {showSettingsMenu && (
            <div
              style={{
                position: 'absolute',
                top: 38,
                right: 0,
                width: 260,
                background: 'var(--bg-panel)',
                border: '1px solid var(--border)',
                borderRadius: 10,
                boxShadow: 'var(--shadow-popover)',
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                zIndex: 40,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Appearance</span>
                <button className="btn" onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}>
                  {theme === 'light' ? <Moon size={13} strokeWidth={1.75} /> : <Sun size={13} strokeWidth={1.75} />}
                  {theme === 'light' ? 'Dark' : 'Light'}
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Editor Font</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button className="btn" onClick={() => setFontSize((f) => Math.max(11, f - 1))}>A−</button>
                  <button className="btn" onClick={() => setFontSize((f) => Math.min(20, f + 1))}>A+</button>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Auto-run</span>
                <button className={`btn ${autoLive ? 'btn-active' : ''}`} onClick={() => setAutoLive((a) => !a)}>
                  {autoLive ? 'On' : 'Off'}
                </button>
              </div>

              <button
                className="btn"
                onClick={() => {
                  setShowSettingsMenu(false);
                  executeTrace();
                }}
              >
                Run Compilation Now
              </button>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setCode((c) => formatCode(c, language));
                    setShowSettingsMenu(false);
                  }}
                >
                  <Code2 size={14} strokeWidth={1.75} /> Format Code
                </button>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setFullScreenViz((f) => !f);
                    setShowSettingsMenu(false);
                  }}
                >
                  {fullScreenViz ? <Minimize2 size={14} strokeWidth={1.75} /> : <Maximize2 size={14} strokeWidth={1.75} />}{' '}
                  {fullScreenViz ? 'Exit Full-Screen' : 'Full-Screen Canvas'}
                </button>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowCompare(true);
                    setShowSettingsMenu(false);
                  }}
                >
                  <GitCompare size={14} strokeWidth={1.75} /> Compare Algorithms
                </button>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowPractice(true);
                    setShowSettingsMenu(false);
                  }}
                >
                  <GraduationCap size={14} strokeWidth={1.75} /> Practice Exercises
                </button>
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Analysis Delay (ms)
                  <input
                    type="number"
                    className="select"
                    style={{ width: 80, height: 26 }}
                    min={400}
                    max={3000}
                    value={debounceBaseMs}
                    onChange={(e) => setDebounceBaseMs(Number(e.target.value) || 1100)}
                  />
                </label>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Max Trace Steps
                  <input
                    type="number"
                    className="select"
                    style={{ width: 80, height: 26 }}
                    value={maxSteps}
                    onChange={(e) => setMaxSteps(Number(e.target.value) || 1500)}
                  />
                </label>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Timeout (ms)
                  <input
                    type="number"
                    className="select"
                    style={{ width: 80, height: 26 }}
                    value={timeoutMs}
                    onChange={(e) => setTimeoutMs(Number(e.target.value) || 5000)}
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="workspace" onClick={() => showSettingsMenu && setShowSettingsMenu(false)}>
        <div className="main-split" ref={mainSplitRef}>
          {/* LEFT PANEL: CLEAN CODE EDITOR */}
          {!fullScreenViz && (
            <>
              <section className="pane" style={{ width: `${leftWidthPct}%` }}>
                <div className="pane-header">
                  <span>
                    {functionFocus
                      ? `Focused: ${functionFocus.className ? `${functionFocus.className}::` : ''}${functionFocus.functionName}()`
                      : 'Source Code'}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {functionFocus && (
                      <button
                        className="btn btn-ghost"
                        style={{ height: 24, fontSize: 11.5 }}
                        onClick={() => setExpandFullCode((e) => !e)}
                      >
                        {expandFullCode ? 'Collapse Unrelated' : 'Show Full Program'}
                      </button>
                    )}
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Line {cursorLine}</span>
                  </div>
                </div>
                <div className="pane-body">
                  <CodeEditor
                    code={code}
                    language={language}
                    theme={theme}
                    activeLine={activeLine}
                    errorLine={errorLine}
                    focusRange={
                      functionFocus && !expandFullCode && functionFocus.startLine && functionFocus.endLine
                        ? { startLine: functionFocus.startLine, endLine: functionFocus.endLine }
                        : null
                    }
                    onExpandFullCode={() => setExpandFullCode(true)}
                    breakpoints={breakpoints}
                    diagnostics={trace?.diagnostics || []}
                    currentStep={currentStep}
                    staticAnalysis={staticAnalysis}
                    onChange={setCode}
                    onCursorLineChange={(ln) => {
                      setCursorLine(ln);
                      setSelectedOccurrence(null);
                    }}
                    onToggleBreakpoint={toggleBreakpoint}
                    onRunShortcut={() => executeTrace()}
                  />
                </div>
              </section>
              <div className="resizer-v" onMouseDown={startHorizontalResize} />
            </>
          )}

          {/* RIGHT PANEL: INTERACTIVE VISUALIZATION */}
          <section className="pane" style={{ flex: 1 }}>
            {/* Play Mode Only: Step-by-Step Playback Controls */}
            {vizMode === 'play' && (
              <>
                <div className="playback-bar">
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || displayTrace.steps.length === 0}
                    onClick={() => {
                      setPlaying(false);
                      setPlayStepIndex(0);
                    }}
                    title="Restart"
                  >
                    <RotateCcw size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex === 0}
                    onClick={stepBackward}
                    title="Previous step"
                  >
                    <StepBack size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    className={`btn ${playing ? 'btn-active' : 'btn-primary'}`}
                    disabled={!displayTrace || displayTrace.steps.length === 0}
                    onClick={() => setPlaying((p) => !p)}
                    title={playing ? 'Pause' : 'Play'}
                  >
                    {playing ? <Pause size={14} strokeWidth={1.75} /> : <Play size={14} strokeWidth={1.75} />}
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || displayTrace.steps.length === 0}
                    onClick={() => {
                      setPlaying(false);
                      setPlayStepIndex(0);
                    }}
                    title="Stop"
                  >
                    <Square size={12} strokeWidth={1.75} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={
                      (!displayTrace || playStepIndex >= displayTrace.steps.length - 1) &&
                      !(activeSessionId && execStatus === 'waiting_input')
                    }
                    onClick={stepForward}
                    title="Next step"
                  >
                    <StepForward size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex >= displayTrace.steps.length - 1}
                    onClick={stepForward}
                    title="Step into"
                  >
                    <ArrowDownToLine size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex >= displayTrace.steps.length - 1}
                    onClick={stepOver}
                    title="Step over"
                  >
                    <ArrowRightFromLine size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex >= displayTrace.steps.length - 1}
                    onClick={stepOut}
                    title="Step out"
                  >
                    <ArrowUpFromLine size={14} strokeWidth={1.75} />
                  </button>

                  <input
                    type="range"
                    className="timeline-slider"
                    min={0}
                    max={Math.max(0, (displayTrace?.steps.length || 1) - 1)}
                    value={playStepIndex}
                    disabled={!displayTrace || displayTrace.steps.length === 0}
                    onChange={(e) => {
                      setPlaying(false);
                      setPlayStepIndex(Number(e.target.value));
                    }}
                    aria-label="Execution timeline"
                  />

                  <span className="step-badge">
                    {displayTrace && displayTrace.steps.length > 0
                      ? `${playStepIndex + 1} / ${displayTrace.steps.length}`
                      : '0 / 0'}
                  </span>

                  {activeSessionId && execStatus === 'waiting_input' && (
                    <button
                      className="btn btn-primary"
                      style={{ height: 28, fontSize: 12 }}
                      onClick={() => setShowInputModal(true)}
                    >
                      Enter Input
                    </button>
                  )}

                  <select
                    className="select"
                    aria-label="Playback speed"
                    value={speedMs}
                    onChange={(e) => setSpeedMs(Number(e.target.value))}
                    style={{ fontSize: 12, height: 28 }}
                  >
                    <option value={1000}>0.5x</option>
                    <option value={450}>1x</option>
                    <option value={220}>2x</option>
                    <option value={90}>4x</option>
                  </select>
                </div>

                {currentStep && (
                  <div className="explanation-strip">
                    <span>{currentStep.explanation}</span>
                    {currentStep.changedVariables.length > 0 && (
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', flexShrink: 0 }}>
                        updated: {currentStep.changedVariables.join(', ')}
                      </span>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Stale Trace Notice */}
            {isStaleTrace && (
              <div className="stale-strip">
                <span>
                  Showing visualization from last valid run — fix line {trace?.diagnostics[0]?.line || 1} to refresh.
                </span>
                <button
                  className="btn"
                  style={{ height: 24, fontSize: 11.5 }}
                  onClick={() => {
                    setBottomTab('errors');
                    setBottomOpen(true);
                  }}
                >
                  View Diagnostics
                </button>
              </div>
            )}

            {displayTrace?.runtimeError && activeStepIndex === displayTrace.steps.length - 1 && (
              <div className="explanation-strip error">
                <span>
                  <strong>Runtime Error (Line {displayTrace.runtimeError.line}):</strong> {displayTrace.runtimeError.message}
                </span>
              </div>
            )}

            <div className="pane-body">
              <VisualizationPanel
                vizMode={vizMode}
                labelMode={labelMode}
                onSelectLabelMode={setLabelMode}
                functionFocus={functionFocus}
                onUpdateFunctionRepeat={handleUpdateFunctionRepeat}
                onEditInputs={() => setShowEditInputs(true)}
                onExitFunctionFocus={handleExitFunctionFocus}
                step={currentStep}
                prevStep={prevStep}
                staticAnalysis={staticAnalysis}
                selectedView={selectedView}
                detectedStructures={displayTrace?.detectedStructures || []}
                memoryLeaks={displayTrace?.memoryLeaks || []}
                platformWarnings={displayTrace?.platformWarnings || []}
                limitations={displayTrace?.limitations || []}
                cursorNote={cursorSelection.note}
                loopIteration={loopIterationInfo ? { current: loopIterationInfo.current, total: loopIterationInfo.total } : null}
                onStepLoopIteration={handleStepLoopIteration}
                onSelectView={setSelectedView}
              />
            </div>
          </section>
        </div>

        {/* COLLAPSIBLE BOTTOM PANEL */}
        {!fullScreenViz && (
          <>
            {bottomOpen ? (
              <>
                <div className="resizer-h" onMouseDown={startVerticalResize} />
                <section className="pane" style={{ height: bottomHeightPx, flexShrink: 0, position: 'relative' }}>
                  <button
                    className="btn btn-ghost"
                    style={{ position: 'absolute', top: 4, right: 10, zIndex: 4, height: 28, fontSize: 12 }}
                    onClick={() => setBottomOpen(false)}
                    title="Collapse bottom panel"
                  >
                    <ChevronDown size={14} strokeWidth={1.75} /> Hide
                  </button>
                  <BottomPanel
                    activeTab={bottomTab}
                    onSelectTab={setBottomTab}
                    trace={trace}
                    currentStep={currentStep}
                    currentStepIndex={activeStepIndex}
                    stdin={stdin}
                    onStdinChange={setStdin}
                    waitingForInput={execStatus === 'waiting_input' && Boolean(activeSessionId)}
                    sendingInput={sendingInput}
                    inputHistory={inputHistory}
                    onSendTerminalInput={handleSendInteractiveInput}
                    onDeletePreviousInput={handleDeletePreviousInput}
                    onClearInputs={handleClearInputs}
                    onStopSession={handleStopInteractiveSession}
                    watchlist={watchlist}
                    onAddWatch={(name) => setWatchlist((w) => (w.includes(name) ? w : [...w, name]))}
                    onRemoveWatch={(name) => setWatchlist((w) => w.filter((x) => x !== name))}
                    onJumpToStep={(idx) => {
                      setVizMode('play');
                      setPlaying(false);
                      setPlayStepIndex(idx);
                    }}
                    assistantMode={assistantMode}
                    onAssistantModeChange={setAssistantMode}
                    aiConfig={aiConfig}
                    onAiConfigChange={setAiConfig}
                    aiResponse={aiResponse}
                    aiLoading={aiLoading}
                    onAskAssistant={handleAskAssistant}
                  />
                </section>
              </>
            ) : (
              <footer
                style={{
                  height: 34,
                  background: 'var(--bg-surface)',
                  borderTop: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0 12px',
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    className="btn btn-ghost"
                    style={{ height: 26, fontSize: 12 }}
                    onClick={() => {
                      setBottomTab('console');
                      setBottomOpen(true);
                    }}
                  >
                    Console
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{
                      height: 26,
                      fontSize: 12,
                      color: problemCount > 0 ? 'var(--state-error)' : undefined,
                    }}
                    onClick={() => {
                      setBottomTab('errors');
                      setBottomOpen(true);
                    }}
                  >
                    Diagnostics ({problemCount})
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{ height: 26, fontSize: 12 }}
                    onClick={() => {
                      setBottomTab('variables');
                      setBottomOpen(true);
                    }}
                  >
                    Variables
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{ height: 26, fontSize: 12 }}
                    onClick={() => {
                      setBottomTab('assistant');
                      setBottomOpen(true);
                    }}
                  >
                    Assistant
                  </button>
                </div>

                <button
                  className="btn btn-ghost"
                  style={{ height: 26, fontSize: 12 }}
                  onClick={() => setBottomOpen(true)}
                >
                  <ChevronUp size={14} strokeWidth={1.75} /> Open Panel
                </button>
              </footer>
            )}
          </>
        )}
      </div>

      {showInputModal && activeSessionId && (
        <InteractiveInputModal
          outputText={trace?.waitingPrompt ?? trace?.stdout ?? ''}
          sending={sendingInput}
          inputHistory={inputHistory}
          onSubmitInput={handleSendInteractiveInput}
          onDeletePreviousInput={handleDeletePreviousInput}
          onClearInputs={handleClearInputs}
          onMinimize={() => {
            setShowInputModal(false);
            setBottomTab('console');
            setBottomOpen(true);
          }}
          onStopSession={handleStopInteractiveSession}
        />
      )}
      {showFunctionPicker && (
        <FunctionPickerModal
          functions={detectedFunctions}
          activeFunctionId={functionFocus?.functionId}
          onSelect={handleSelectFunction}
          onClose={() => setShowFunctionPicker(false)}
        />
      )}
      {showEditInputs && functionFocus && (
        <EditInputsModal
          focus={functionFocus}
          onApply={handleApplyCustomInputs}
          onApplyPreset={handleApplyPreset}
          onClose={() => setShowEditInputs(false)}
        />
      )}
      {showCompare && <CompareModal onClose={() => setShowCompare(false)} />}
      {showPractice && (
        <PracticeModal
          currentCode={code}
          completedIds={completedExercises}
          onLoadExercise={handleLoadExercise}
          onMarkCompleted={handleMarkCompleted}
          onClose={() => setShowPractice(false)}
        />
      )}
    </div>
  );
};

export default App;
