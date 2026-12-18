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
import { selectCursorAwareStep } from './utils/cursorState';

export const App: React.FC = () => {
  const defaultExample = EXAMPLE_LIBRARY[0];

  const [language, setLanguage] = useState<SupportedLanguage>(defaultExample.language);
  const [selectedExampleId, setSelectedExampleId] = useState<string>(defaultExample.id);
  const [code, setCode] = useState<string>(defaultExample.code);
  const [stdin, setStdin] = useState<string>('');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [fontSize, setFontSize] = useState<number>(13);

  // Two independent visualization modes: 'live' (default) vs 'play' (dedicated step-by-step)
  const [vizMode, setVizMode] = useState<'live' | 'play'>('live');
  const [autoLive, setAutoLive] = useState<boolean>(true);
  const [cursorLine, setCursorLine] = useState<number>(19);

  // Clean panel layout (bottom drawer collapsed by default for spacious everyday workspace)
  const [leftWidthPct, setLeftWidthPct] = useState<number>(46);
  const [bottomHeightPx, setBottomHeightPx] = useState<number>(220);
  const [bottomOpen, setBottomOpen] = useState<boolean>(false);
  const [fullScreenViz, setFullScreenViz] = useState<boolean>(false);

  // Execution & playback state
  const [running, setRunning] = useState<boolean>(false);
  const [trace, setTrace] = useState<TraceResponse | null>(null);
  const [lastValidTrace, setLastValidTrace] = useState<TraceResponse | null>(null);
  const [playStepIndex, setPlayStepIndex] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(450);
  const [breakpoints, setBreakpoints] = useState<Set<number>>(new Set());
  const [selectedView, setSelectedView] = useState<VisualizationKind>('auto');

  // Secondary menu & settings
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
  const staticAnalysis = useMemo(() => analyzeCppStatic(code), [code]);

  // Preserve last valid visualization if latest code has a syntax error
  const isStaleTrace = Boolean(trace && !trace.ok && lastValidTrace && lastValidTrace.steps.length > 0);
  const displayTrace = isStaleTrace ? lastValidTrace : trace;

  // In Live mode, select the cursor-aware runtime state automatically; in Play mode, use playStepIndex
  const cursorSelection = useMemo(
    () => selectCursorAwareStep(displayTrace?.steps || [], cursorLine, code),
    [displayTrace, cursorLine, code]
  );

  const activeStepIndex = vizMode === 'live' ? cursorSelection.stepIndex : playStepIndex;
  const currentStep =
    vizMode === 'live'
      ? cursorSelection.step
      : displayTrace && displayTrace.steps.length > 0
        ? displayTrace.steps[Math.min(playStepIndex, displayTrace.steps.length - 1)]
        : null;
  const prevStep =
    vizMode === 'live'
      ? cursorSelection.prevStep
      : displayTrace && playStepIndex > 0 && playStepIndex < displayTrace.steps.length
        ? displayTrace.steps[playStepIndex - 1]
        : null;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.setProperty('--editor-font-size', `${fontSize}px`);
  }, [fontSize]);

  const handleRunTrace = useCallback(async () => {
    setRunning(true);
    setPlaying(false);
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
        setPlayStepIndex(0);
      }
      if (!data.ok || data.diagnostics.length > 0 || data.runtimeError) {
        setBottomTab('errors');
        setBottomOpen(true);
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
      setBottomTab('errors');
      setBottomOpen(true);
    } finally {
      setRunning(false);
    }
  }, [code, language, stdin, maxSteps, timeoutMs]);

  // Automatic debounced execution in Live mode (900ms typing pause)
  useEffect(() => {
    if (!autoLive || !code.trim()) return;
    const timer = window.setTimeout(() => {
      handleRunTrace();
    }, 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, language, stdin, autoLive]);

  // Playback timer (only active in Play Visualizer mode)
  useEffect(() => {
    if (vizMode !== 'play' || !playing || !displayTrace || displayTrace.steps.length === 0) return;
    const timer = window.setInterval(() => {
      setPlayStepIndex((prev) => {
        const next = prev + 1;
        if (next >= displayTrace.steps.length) {
          setPlaying(false);
          return prev;
        }
        if (breakpoints.has(displayTrace.steps[next].line)) {
          setPlaying(false);
        }
        return next;
      });
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [vizMode, playing, displayTrace, speedMs, breakpoints]);

  const switchVizMode = (nextMode: 'live' | 'play') => {
    setPlaying(false);
    setVizMode(nextMode);
    if (nextMode === 'play') {
      setPlayStepIndex(0);
      if (!displayTrace) handleRunTrace();
    }
  };

  const stepForward = () => {
    if (!displayTrace || displayTrace.steps.length === 0) return;
    setPlaying(false);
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
    setSelectedExampleId(ex.id);
    setLanguage(ex.language);
    setCode(ex.code);
    setStdin(ex.stdin || '');
    setSelectedView('auto');
    setPlayStepIndex(0);
    setPlaying(false);
  };

  const handleLoadExercise = (ex: PracticeExercise) => {
    setLanguage('cpp');
    setCode(ex.starterCode);
    setStdin(ex.testCases[0]?.input || '');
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
      setLeftWidthPct(Math.min(72, Math.max(24, pct)));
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

  // Highlight active line in Play mode; in Live mode only highlight error lines so typing stays distraction-free
  const activeLine = vizMode === 'play' && currentStep ? currentStep.line : null;
  const errorLine = trace?.runtimeError?.line ?? trace?.diagnostics[0]?.line ?? null;
  const problemCount = (trace?.diagnostics.length || 0) + (trace?.runtimeError ? 1 : 0);
  const categories = Array.from(new Set(EXAMPLE_LIBRARY.map((e) => e.category)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      {/* Clean 6-Item Top Bar */}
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
            <option value="cpp">C++</option>
            <option value="python">Python</option>
          </select>

          <select
            className="select"
            aria-label="Examples"
            value={selectedExampleId}
            onChange={(e) => handleSelectExample(e.target.value)}
            style={{ maxWidth: 210 }}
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
            className={`btn btn-ghost ${autoLive && vizMode === 'live' ? 'btn-active' : ''}`}
            onClick={() => {
              if (vizMode === 'play') {
                switchVizMode('live');
              } else {
                setAutoLive((v) => !v);
              }
            }}
            title={autoLive ? 'Live auto-visualization active (click to pause)' : 'Auto-visualization paused (click to resume)'}
          >
            <Radio size={12} />
            {running
              ? 'Updating…'
              : isStaleTrace
                ? 'Previous state'
                : autoLive
                  ? 'Live'
                  : 'Live Paused'}
          </button>

          {/* Dedicated Play Visualizer Toggle */}
          {vizMode === 'live' ? (
            <button className="btn btn-primary" onClick={() => switchVizMode('play')}>
              <Play size={12} />
              Play Visualizer
            </button>
          ) : (
            <button className="btn btn-active" onClick={() => switchVizMode('live')}>
              <Radio size={12} />
              Exit Play Mode
            </button>
          )}

          {/* Secondary Settings Menu (Progressive Disclosure) */}
          <button
            className={`btn btn-ghost ${showSettingsMenu ? 'btn-active' : ''}`}
            onClick={() => setShowSettingsMenu((s) => !s)}
            title="Settings & tools"
          >
            <Settings size={14} />
          </button>

          {showSettingsMenu && (
            <div
              style={{
                position: 'absolute',
                top: 38,
                right: 0,
                width: 248,
                background: 'var(--bg-panel)',
                border: '1px solid var(--border-strong)',
                borderRadius: 3,
                boxShadow: 'var(--shadow-subtle)',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                zIndex: 40,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Theme</span>
                <button className="btn" onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}>
                  {theme === 'dark' ? <Sun size={12} /> : <Moon size={12} />}
                  {theme === 'dark' ? 'Light' : 'Dark'}
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Editor Font</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button className="btn" onClick={() => setFontSize((f) => Math.max(11, f - 1))}>A−</button>
                  <button className="btn" onClick={() => setFontSize((f) => Math.min(20, f + 1))}>A+</button>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Auto-run on type</span>
                <button className={`btn ${autoLive ? 'btn-active' : ''}`} onClick={() => setAutoLive((a) => !a)}>
                  {autoLive ? 'On' : 'Off'}
                </button>
              </div>

              {!autoLive && (
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    setShowSettingsMenu(false);
                    handleRunTrace();
                  }}
                >
                  Run Manually Now
                </button>
              )}

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setCode((c) => formatCode(c, language));
                    setShowSettingsMenu(false);
                  }}
                >
                  <Code2 size={13} /> Format Code
                </button>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setFullScreenViz((f) => !f);
                    setShowSettingsMenu(false);
                  }}
                >
                  {fullScreenViz ? <Minimize2 size={13} /> : <Maximize2 size={13} />}{' '}
                  {fullScreenViz ? 'Exit Full-Screen Canvas' : 'Full-Screen Canvas'}
                </button>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowCompare(true);
                    setShowSettingsMenu(false);
                  }}
                >
                  <GitCompare size={13} /> Compare Algorithms
                </button>
                <button
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowPractice(true);
                    setShowSettingsMenu(false);
                  }}
                >
                  <GraduationCap size={13} /> Practice Exercises
                </button>
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-muted)' }}>
                  Max Steps
                  <input
                    type="number"
                    className="select"
                    style={{ width: 76 }}
                    value={maxSteps}
                    onChange={(e) => setMaxSteps(Number(e.target.value) || 1500)}
                  />
                </label>
                <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-muted)' }}>
                  Timeout (ms)
                  <input
                    type="number"
                    className="select"
                    style={{ width: 76 }}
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
                  <span>Editor</span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'none' }}>
                    Line {cursorLine}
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
                    onCursorLineChange={setCursorLine}
                    onToggleBreakpoint={toggleBreakpoint}
                    onRunShortcut={handleRunTrace}
                  />
                </div>
              </section>
              <div className="resizer-v" onMouseDown={startHorizontalResize} />
            </>
          )}

          {/* RIGHT PANEL: VISUALIZATION CANVAS */}
          <section className="pane" style={{ flex: 1 }}>
            {/* Mode 2 Only: Dedicated Playback Controls & Timeline */}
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
                    <RotateCcw size={13} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex === 0}
                    onClick={stepBackward}
                    title="Previous step"
                  >
                    <StepBack size={13} />
                  </button>
                  <button
                    className={`btn ${playing ? 'btn-active' : 'btn-primary'}`}
                    disabled={!displayTrace || displayTrace.steps.length === 0}
                    onClick={() => setPlaying((p) => !p)}
                    title={playing ? 'Pause' : 'Play'}
                  >
                    {playing ? <Pause size={13} /> : <Play size={13} />}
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
                    <Square size={12} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex >= displayTrace.steps.length - 1}
                    onClick={stepForward}
                    title="Next step"
                  >
                    <StepForward size={13} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex >= displayTrace.steps.length - 1}
                    onClick={stepForward}
                    title="Step into"
                  >
                    <ArrowDownToLine size={13} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex >= displayTrace.steps.length - 1}
                    onClick={stepOver}
                    title="Step over"
                  >
                    <ArrowRightFromLine size={13} />
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={!displayTrace || playStepIndex >= displayTrace.steps.length - 1}
                    onClick={stepOut}
                    title="Step out"
                  >
                    <ArrowUpFromLine size={13} />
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

                {currentStep && (
                  <div className="explanation-strip">
                    <span>{currentStep.explanation}</span>
                    {currentStep.changedVariables.length > 0 && (
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', flexShrink: 0 }}>
                        updated: {currentStep.changedVariables.join(', ')}
                      </span>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Stale Trace Banner when code is temporarily invalid */}
            {isStaleTrace && (
              <div className="stale-strip">
                <span>
                  Showing state from last valid run — fix line {trace?.diagnostics[0]?.line || 1} to update automatically.
                </span>
                <button
                  className="btn btn-ghost"
                  style={{ padding: '1px 6px', fontSize: 11 }}
                  onClick={() => {
                    setBottomTab('errors');
                    setBottomOpen(true);
                  }}
                >
                  View Problem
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
                onToggleVizMode={switchVizMode}
                step={currentStep}
                prevStep={prevStep}
                staticAnalysis={staticAnalysis}
                selectedView={selectedView}
                detectedStructures={displayTrace?.detectedStructures || []}
                memoryLeaks={displayTrace?.memoryLeaks || []}
                limitations={displayTrace?.limitations || []}
                cursorNote={cursorSelection.note}
                onSelectView={setSelectedView}
              />
            </div>
          </section>
        </div>

        {/* BOTTOM DRAWER: COLLAPSIBLE CONSOLE, PROBLEMS & ADVANCED DEBUGGING */}
        {!fullScreenViz && (
          <>
            {bottomOpen ? (
              <>
                <div className="resizer-h" onMouseDown={startVerticalResize} />
                <section className="pane" style={{ height: bottomHeightPx, flexShrink: 0, position: 'relative' }}>
                  <button
                    className="btn btn-ghost"
                    style={{ position: 'absolute', top: 3, right: 8, zIndex: 4, padding: '2px 6px', fontSize: 11 }}
                    onClick={() => setBottomOpen(false)}
                    title="Collapse bottom panel"
                  >
                    <ChevronDown size={13} /> Hide
                  </button>
                  <BottomPanel
                    activeTab={bottomTab}
                    onSelectTab={setBottomTab}
                    trace={trace}
                    currentStep={currentStep}
                    currentStepIndex={activeStepIndex}
                    stdin={stdin}
                    onStdinChange={setStdin}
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
                  height: 30,
                  background: 'var(--bg-surface)',
                  borderTop: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0 10px',
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    className="btn btn-ghost"
                    style={{ padding: '2px 6px', fontSize: 11 }}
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
                      padding: '2px 6px',
                      fontSize: 11,
                      color: problemCount > 0 ? 'var(--state-error)' : undefined,
                    }}
                    onClick={() => {
                      setBottomTab('errors');
                      setBottomOpen(true);
                    }}
                  >
                    Problems ({problemCount})
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{ padding: '2px 6px', fontSize: 11 }}
                    onClick={() => {
                      setBottomTab('assistant');
                      setBottomOpen(true);
                    }}
                  >
                    Assistant
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{ padding: '2px 6px', fontSize: 11 }}
                    onClick={() => {
                      setBottomTab('variables');
                      setBottomOpen(true);
                    }}
                  >
                    Debug Tools
                  </button>
                </div>

                <button
                  className="btn btn-ghost"
                  style={{ padding: '2px 6px', fontSize: 11 }}
                  onClick={() => setBottomOpen(true)}
                  title="Expand console & debug panel"
                >
                  <ChevronUp size={13} /> Open Panel
                </button>
              </footer>
            )}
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
