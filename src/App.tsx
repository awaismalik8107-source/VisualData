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
  PanelBottomClose,
  PanelBottomOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from 'lucide-react';
import type {
  AIAssistResponse,
  AIProviderConfig,
  AssistantMode,
  SupportedLanguage,
  TraceResponse,
  VisualizationKind,
} from '../shared/types';
import { EXAMPLE_LIBRARY, type PracticeExercise } from './data/examples';
import { CodeEditor } from './components/CodeEditor';
import { VisualizationPanel } from './components/visualizers/VisualizationPanel';
import { BottomPanel, type BottomTab } from './components/BottomPanel';
import { CompareModal } from './components/CompareModal';
import { PracticeModal } from './components/PracticeModal';
import { formatCode } from './utils/codeFormatter';
import { analyzeCppStatic } from './utils/staticAnalyzer';

export const App: React.FC = () => {
  const defaultExample = EXAMPLE_LIBRARY[0];

  const [language, setLanguage] = useState<SupportedLanguage>(defaultExample.language);
  const [selectedExampleId, setSelectedExampleId] = useState<string>(defaultExample.id);
  const [code, setCode] = useState<string>(defaultExample.code);
  const [stdin, setStdin] = useState<string>('');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [fontSize, setFontSize] = useState<number>(13);

  // Panel layout state
  const [leftWidthPct, setLeftWidthPct] = useState<number>(46);
  const [bottomHeightPx, setBottomHeightPx] = useState<number>(230);
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(false);
  const [bottomCollapsed, setBottomCollapsed] = useState<boolean>(false);
  const [fullScreenViz, setFullScreenViz] = useState<boolean>(false);

  // Execution & playback state
  const [running, setRunning] = useState<boolean>(false);
  const [trace, setTrace] = useState<TraceResponse | null>(null);
  const [lastValidTrace, setLastValidTrace] = useState<TraceResponse | null>(null);
  const [autoRun, setAutoRun] = useState<boolean>(true);
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(450);
  const [breakpoints, setBreakpoints] = useState<Set<number>>(new Set());
  const [selectedView, setSelectedView] = useState<VisualizationKind>('auto');

  // Config limits
  const [maxSteps, setMaxSteps] = useState<number>(1500);
  const [timeoutMs, setTimeoutMs] = useState<number>(5000);
  const [showSettings, setShowSettings] = useState<boolean>(false);

  // Bottom panel & learning tools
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
  const staticAnalysis = useMemo(() => analyzeCppStatic(code), [code]);

  // Preserve last successful visualization if latest compile failed
  const isStaleTrace = Boolean(trace && !trace.ok && lastValidTrace && lastValidTrace.steps.length > 0);
  const displayTrace = isStaleTrace ? lastValidTrace : trace;
  const currentStep =
    displayTrace && displayTrace.steps.length > 0
      ? displayTrace.steps[Math.min(stepIndex, displayTrace.steps.length - 1)]
      : null;
  const prevStep =
    displayTrace && stepIndex > 0 && stepIndex < displayTrace.steps.length
      ? displayTrace.steps[stepIndex - 1]
      : null;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.setProperty('--editor-font-size', `${fontSize}px`);
  }, [fontSize]);

  // Execute & trace current program
  const handleRunTrace = useCallback(async () => {
    setRunning(true);
    setPlaying(false);
    setAiResponse(null);
    try {
      const res = await fetch('/api/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          language,
          stdin,
          maxSteps,
          timeoutMs,
        }),
      });
      const data = (await res.json()) as TraceResponse;
      setTrace(data);
      if (data.ok && data.steps.length > 0) {
        setLastValidTrace(data);
        setStepIndex(0);
        setSelectedView('auto');
      }

      if (!data.ok || data.diagnostics.length > 0 || data.runtimeError) {
        setBottomTab('errors');
      } else if (data.stdout) {
        setBottomTab('console');
      }
    } catch (err) {
      setTrace({
        ok: false,
        language,
        compileTimeMs: 0,
        executionTimeMs: 0,
        diagnostics: [
          {
            line: 1,
            column: 1,
            severity: 'error',
            message: err instanceof Error ? err.message : 'Failed to connect to execution server.',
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
      setBottomTab('errors');
    } finally {
      setRunning(false);
    }
  }, [code, language, stdin, maxSteps, timeoutMs]);

  // Auto-run after 1.4s of typing inactivity (when enabled)
  useEffect(() => {
    if (!autoRun || !code.trim()) return;
    const timer = window.setTimeout(() => {
      handleRunTrace();
    }, 1400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, language, autoRun]);

  // Playback timer with breakpoint support
  useEffect(() => {
    if (!playing || !displayTrace || displayTrace.steps.length === 0) return;
    const timer = window.setInterval(() => {
      setStepIndex((prev) => {
        const next = prev + 1;
        if (next >= displayTrace.steps.length) {
          setPlaying(false);
          return prev;
        }
        const nextLine = displayTrace.steps[next].line;
        if (breakpoints.has(nextLine)) {
          setPlaying(false);
        }
        return next;
      });
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [playing, displayTrace, speedMs, breakpoints]);

  // Step Into / Over / Out helpers using real callStack depths
  const stepForward = () => {
    if (!displayTrace || displayTrace.steps.length === 0) return;
    setPlaying(false);
    setStepIndex((i) => Math.min(displayTrace.steps.length - 1, i + 1));
  };

  const stepBackward = () => {
    if (!displayTrace || displayTrace.steps.length === 0) return;
    setPlaying(false);
    setStepIndex((i) => Math.max(0, i - 1));
  };

  const stepOver = () => {
    if (!displayTrace || !currentStep) return;
    setPlaying(false);
    const curDepth = currentStep.callStack.length;
    for (let i = stepIndex + 1; i < displayTrace.steps.length; i++) {
      if (displayTrace.steps[i].callStack.length <= curDepth) {
        setStepIndex(i);
        return;
      }
    }
    setStepIndex(displayTrace.steps.length - 1);
  };

  const stepOut = () => {
    if (!displayTrace || !currentStep) return;
    setPlaying(false);
    const curDepth = currentStep.callStack.length;
    for (let i = stepIndex + 1; i < displayTrace.steps.length; i++) {
      if (displayTrace.steps[i].callStack.length < curDepth) {
        setStepIndex(i);
        return;
      }
    }
    setStepIndex(displayTrace.steps.length - 1);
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
    setSelectedExampleId(ex.id);
    setLanguage(ex.language);
    setCode(ex.code);
    setStdin(ex.stdin || '');
    setTrace(null);
    setStepIndex(0);
    setPlaying(false);
  };

  const handleLoadExercise = (ex: PracticeExercise) => {
    setLanguage('cpp');
    setCode(ex.starterCode);
    setStdin(ex.testCases[0]?.input || '');
    setTrace(null);
    setStepIndex(0);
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
          stats: currentStep?.stats || trace?.steps[trace.steps.length - 1]?.stats || null,
          providerConfig: aiConfig,
        }),
      });
      const data = (await res.json()) as AIAssistResponse;
      setAiResponse(data);
    } finally {
      setAiLoading(false);
    }
  };

  // Resizable panel drag handlers
  const startHorizontalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = mainSplitRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setLeftWidthPct(Math.min(75, Math.max(22, pct)));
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
      setBottomHeightPx(Math.min(480, Math.max(110, next)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const activeLine = currentStep ? currentStep.line : null;
  const errorLine = trace?.runtimeError?.line ?? trace?.diagnostics[0]?.line ?? null;

  // Group examples by category
  const categories = Array.from(new Set(EXAMPLE_LIBRARY.map((e) => e.category)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      {/* Top Toolbar */}
      <header className="topbar">
        <div className="topbar-group">
          <div className="brand">
            <span className="brand-mark">CT</span>
            <span>CodeTrace</span>
          </div>

          <select
            className="select"
            aria-label="Language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
          >
            <option value="cpp">C++20 (Primary)</option>
            <option value="python">Python 3</option>
            <option value="javascript">JavaScript (Planned)</option>
          </select>

          <select
            className="select"
            aria-label="Example Algorithm"
            value={selectedExampleId}
            onChange={(e) => handleSelectExample(e.target.value)}
            style={{ maxWidth: 220 }}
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

          <button className="btn btn-primary" disabled={running} onClick={handleRunTrace} title="Compile & Trace (Ctrl+Enter)">
            <Play size={13} />
            {running ? 'Tracing…' : 'Run & Trace'}
          </button>

          <button
            className={`btn btn-ghost ${autoRun ? 'btn-active' : ''}`}
            onClick={() => setAutoRun((a) => !a)}
            title="Automatically compile & trace after typing pauses"
          >
            Auto: {autoRun ? 'On' : 'Off'}
          </button>

          <button
            className="btn btn-ghost"
            onClick={() => setCode((c) => formatCode(c, language))}
            title="Auto-format code"
          >
            <Code2 size={14} />
            Format
          </button>
        </div>

        <div className="topbar-group">
          <button className="btn btn-ghost" onClick={() => setShowCompare(true)} title="Side-by-side algorithm comparison">
            <GitCompare size={14} />
            Compare
          </button>
          <button className="btn btn-ghost" onClick={() => setShowPractice(true)} title="Practice exercises & test cases">
            <GraduationCap size={14} />
            Practice
          </button>
          <div className="divider-v" />
          <button className="btn btn-ghost" onClick={() => setFontSize((f) => Math.max(11, f - 1))} title="Decrease font size">
            A-
          </button>
          <button className="btn btn-ghost" onClick={() => setFontSize((f) => Math.min(20, f + 1))} title="Increase font size">
            A+
          </button>
          <button className="btn btn-ghost" onClick={() => setShowSettings((s) => !s)} title="Execution limits">
            <Settings size={14} />
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => setLeftCollapsed((c) => !c)}
            title={leftCollapsed ? 'Show code editor' : 'Collapse code editor'}
          >
            {leftCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => setBottomCollapsed((c) => !c)}
            title={bottomCollapsed ? 'Show debug panel' : 'Collapse debug panel'}
          >
            {bottomCollapsed ? <PanelBottomOpen size={14} /> : <PanelBottomClose size={14} />}
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => setFullScreenViz((f) => !f)}
            title="Toggle full-screen visualization"
          >
            {fullScreenViz ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="Switch dark/light theme"
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      {/* Optional Execution Settings Strip */}
      {showSettings && (
        <div
          style={{
            padding: '6px 12px',
            background: 'var(--bg-surface)',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            fontSize: 12,
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            Max Trace Steps:
            <input
              type="number"
              className="select"
              style={{ width: 82 }}
              min={50}
              max={8000}
              value={maxSteps}
              onChange={(e) => setMaxSteps(Number(e.target.value) || 1500)}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            Timeout (ms):
            <input
              type="number"
              className="select"
              style={{ width: 82 }}
              min={500}
              max={15000}
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number(e.target.value) || 5000)}
            />
          </label>
          <span style={{ color: 'var(--text-muted)' }}>
            {trace?.compiler ? `Engine: ${trace.compiler}` : 'Real local execution with isolated temp workspace'}
          </span>
        </div>
      )}

      {/* Main Workspace */}
      <div className="workspace">
        <div className="main-split" ref={mainSplitRef}>
          {/* LEFT PANEL: CODE EDITOR */}
          {!fullScreenViz && !leftCollapsed && (
            <>
              <section className="pane" style={{ width: `${leftWidthPct}%` }}>
                <div className="pane-header">
                  <span>Code Editor · {language.toUpperCase()}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Click gutter for breakpoints · Ctrl+F find · Ctrl+Enter run
                  </span>
                </div>
                <div className="pane-body">
                  <CodeEditor
                    code={code}
                    language={language}
                    theme={theme}
                    activeLine={activeLine}
                    errorLine={errorLine}
                    breakpoints={breakpoints}
                    diagnostics={trace?.diagnostics || []}
                    currentStep={currentStep}
                    staticAnalysis={staticAnalysis}
                    onChange={setCode}
                    onToggleBreakpoint={toggleBreakpoint}
                    onRunShortcut={handleRunTrace}
                  />
                </div>
              </section>
              <div className="resizer-v" onMouseDown={startHorizontalResize} />
            </>
          )}

          {/* RIGHT PANEL: INTERACTIVE VISUALIZATION */}
          <section className="pane" style={{ flex: 1 }}>
            <div className="pane-header">
              <span>Interactive Visualization</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {currentStep
                  ? `Line ${currentStep.line} · ${currentStep.functionName}()`
                  : trace?.compiler || 'Idle'}
              </span>
            </div>

            {/* Playback & Timeline Controls */}
            <div className="playback-bar">
              <button
                className="btn btn-ghost"
                disabled={!trace || trace.steps.length === 0}
                onClick={() => {
                  setPlaying(false);
                  setStepIndex(0);
                }}
                title="Restart"
              >
                <RotateCcw size={13} />
              </button>
              <button
                className="btn btn-ghost"
                disabled={!trace || stepIndex === 0}
                onClick={stepBackward}
                title="Step Backward"
              >
                <StepBack size={13} />
              </button>
              <button
                className={`btn ${playing ? 'btn-active' : ''}`}
                disabled={!trace || trace.steps.length === 0}
                onClick={() => setPlaying((p) => !p)}
                title={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <button
                className="btn btn-ghost"
                disabled={!trace || trace.steps.length === 0}
                onClick={() => {
                  setPlaying(false);
                  setStepIndex(0);
                }}
                title="Stop"
              >
                <Square size={12} />
              </button>
              <button
                className="btn btn-ghost"
                disabled={!trace || stepIndex >= trace.steps.length - 1}
                onClick={stepForward}
                title="Step Forward / Step Into"
              >
                <StepForward size={13} />
              </button>
              <button
                className="btn btn-ghost"
                disabled={!trace || stepIndex >= trace.steps.length - 1}
                onClick={stepForward}
                title="Step Into"
              >
                <ArrowDownToLine size={13} />
              </button>
              <button
                className="btn btn-ghost"
                disabled={!trace || stepIndex >= trace.steps.length - 1}
                onClick={stepOver}
                title="Step Over"
              >
                <ArrowRightFromLine size={13} />
              </button>
              <button
                className="btn btn-ghost"
                disabled={!trace || stepIndex >= trace.steps.length - 1}
                onClick={stepOut}
                title="Step Out"
              >
                <ArrowUpFromLine size={13} />
              </button>

              <input
                type="range"
                className="timeline-slider"
                min={0}
                max={Math.max(0, (displayTrace?.steps.length || 1) - 1)}
                value={stepIndex}
                disabled={!displayTrace || displayTrace.steps.length === 0}
                onChange={(e) => {
                  setPlaying(false);
                  setStepIndex(Number(e.target.value));
                }}
                aria-label="Execution timeline"
              />

              <span className="step-badge">
                {displayTrace && displayTrace.steps.length > 0 ? `${stepIndex + 1} / ${displayTrace.steps.length}` : '0 / 0'}
              </span>

              <select
                className="select"
                aria-label="Playback speed"
                value={speedMs}
                onChange={(e) => setSpeedMs(Number(e.target.value))}
                style={{ fontSize: 11, padding: '2px 6px' }}
              >
                <option value={1000}>0.5x</option>
                <option value={450}>1x</option>
                <option value={220}>2x</option>
                <option value={90}>4x</option>
              </select>
            </div>

            {/* Stale Trace Banner when current code has syntax error */}
            {isStaleTrace && (
              <div className="stale-strip">
                <span>
                  Showing visualization from earlier valid run — current code has {trace?.diagnostics.length || 1}{' '}
                  compilation issue(s).
                </span>
                <button className="btn btn-ghost" style={{ padding: '1px 6px', fontSize: 11 }} onClick={() => setBottomTab('errors')}>
                  View Errors
                </button>
              </div>
            )}

            {/* Active Step Explanation / Runtime Error Strip */}
            {displayTrace?.runtimeError && stepIndex === displayTrace.steps.length - 1 ? (
              <div className="explanation-strip error">
                <span>
                  <strong>Runtime Error (Line {displayTrace.runtimeError.line}):</strong> {displayTrace.runtimeError.message}
                </span>
              </div>
            ) : currentStep ? (
              <div className="explanation-strip">
                <span>{currentStep.explanation}</span>
                {currentStep.changedVariables.length > 0 && (
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', flexShrink: 0 }}>
                    changed: {currentStep.changedVariables.join(', ')}
                  </span>
                )}
              </div>
            ) : null}

            <div className="pane-body">
              <VisualizationPanel
                step={currentStep}
                prevStep={prevStep}
                staticAnalysis={staticAnalysis}
                selectedView={selectedView}
                detectedStructures={displayTrace?.detectedStructures || []}
                memoryLeaks={displayTrace?.memoryLeaks || []}
                limitations={displayTrace?.limitations || []}
                onSelectView={setSelectedView}
              />
            </div>
          </section>
        </div>

        {/* BOTTOM PANEL: DEBUGGING & OUTPUT */}
        {!fullScreenViz && !bottomCollapsed && (
          <>
            <div className="resizer-h" onMouseDown={startVerticalResize} />
            <section className="pane" style={{ height: bottomHeightPx, flexShrink: 0 }}>
              <BottomPanel
                activeTab={bottomTab}
                onSelectTab={setBottomTab}
                trace={trace}
                currentStep={currentStep}
                currentStepIndex={stepIndex}
                stdin={stdin}
                onStdinChange={setStdin}
                watchlist={watchlist}
                onAddWatch={(name) => setWatchlist((w) => (w.includes(name) ? w : [...w, name]))}
                onRemoveWatch={(name) => setWatchlist((w) => w.filter((x) => x !== name))}
                onJumpToStep={(idx) => {
                  setPlaying(false);
                  setStepIndex(idx);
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
        )}
      </div>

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
