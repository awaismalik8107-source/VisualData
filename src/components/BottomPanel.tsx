import React, { useState } from 'react';
import type {
  AIAssistResponse,
  AIProviderConfig,
  AssistantMode,
  TraceResponse,
  TraceStep,
  TracedValue,
} from '../../shared/types';

export type BottomTab = 'console' | 'errors' | 'variables' | 'history' | 'stats' | 'assistant';

interface Props {
  activeTab: BottomTab;
  onSelectTab: (tab: BottomTab) => void;
  trace: TraceResponse | null;
  currentStep: TraceStep | null;
  currentStepIndex: number;
  stdin: string;
  onStdinChange: (val: string) => void;
  waitingForInput?: boolean;
  sendingInput?: boolean;
  inputHistory?: string[];
  onSendTerminalInput?: (val: string) => void;
  onDeletePreviousInput?: () => void;
  onClearInputs?: () => void;
  onStopSession?: () => void;
  watchlist: string[];
  onAddWatch: (name: string) => void;
  onRemoveWatch: (name: string) => void;
  onJumpToStep: (idx: number) => void;
  assistantMode: AssistantMode;
  onAssistantModeChange: (m: AssistantMode) => void;
  aiConfig: AIProviderConfig;
  onAiConfigChange: (cfg: AIProviderConfig) => void;
  aiResponse: AIAssistResponse | null;
  aiLoading: boolean;
  onAskAssistant: (prompt?: string) => void;
}

function fmtShort(v: TracedValue): string {
  if (v.kind === 'primitive') return String(v.value);
  if (v.kind === 'string') return `"${String(v.value)}"`;
  if (v.kind === 'pointer') return v.pointsTo ? `${v.pointsTo}${v.dangling ? ' (dangling!)' : ''}` : 'nullptr';
  if (v.kind === 'array' || v.kind === 'container') {
    const els = v.elements || [];
    return `[${els.slice(0, 8).map(fmtShort).join(', ')}${els.length > 8 ? ', …' : ''}]`;
  }
  if (v.kind === 'matrix') {
    return `${v.elements?.length || 0}×${v.elements?.[0]?.elements?.length || 0} matrix`;
  }
  if (v.kind === 'struct' && v.fields) {
    return `{ ${Object.entries(v.fields)
      .slice(0, 4)
      .map(([k, fv]) => `${k}: ${fmtShort(fv)}`)
      .join(', ')} }`;
  }
  return String(v.value ?? '');
}

export const BottomPanel: React.FC<Props> = ({
  activeTab,
  onSelectTab,
  trace,
  currentStep,
  currentStepIndex,
  stdin,
  onStdinChange,
  waitingForInput = false,
  sendingInput = false,
  inputHistory = [],
  onSendTerminalInput,
  onDeletePreviousInput,
  onClearInputs,
  onStopSession,
  watchlist,
  onAddWatch,
  onRemoveWatch,
  onJumpToStep,
  assistantMode,
  onAssistantModeChange,
  aiConfig,
  onAiConfigChange,
  aiResponse,
  aiLoading,
  onAskAssistant,
}) => {
  const [watchInput, setWatchInput] = useState('');
  const [termInput, setTermInput] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [showAiSettings, setShowAiSettings] = useState(false);

  const errorCount =
    (trace?.diagnostics.length || 0) +
    (trace?.runtimeError ? 1 : 0) +
    (trace?.memoryLeaks.length || 0) +
    (trace?.danglingWarnings.length || 0);

  const topFrame = currentStep?.callStack[currentStep.callStack.length - 1];
  const allVars = topFrame?.variables || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header" style={{ paddingLeft: 4 }}>
        <div className="tabs">
          <button className={`tab ${activeTab === 'console' ? 'active' : ''}`} onClick={() => onSelectTab('console')}>
            Console &amp; Input
          </button>
          <button className={`tab ${activeTab === 'errors' ? 'active' : ''}`} onClick={() => onSelectTab('errors')}>
            Diagnostics {errorCount > 0 ? `(${errorCount})` : ''}
          </button>
          <button className={`tab ${activeTab === 'variables' ? 'active' : ''}`} onClick={() => onSelectTab('variables')}>
            Variables &amp; Watch
          </button>
          <button className={`tab ${activeTab === 'history' ? 'active' : ''}`} onClick={() => onSelectTab('history')}>
            History ({trace?.steps.length || 0})
          </button>
          <button className={`tab ${activeTab === 'stats' ? 'active' : ''}`} onClick={() => onSelectTab('stats')}>
            Statistics
          </button>
          <button className={`tab ${activeTab === 'assistant' ? 'active' : ''}`} onClick={() => onSelectTab('assistant')}>
            Assistant ({assistantMode})
          </button>
        </div>
      </div>

      <div className="pane-body">
        {activeTab === 'console' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 260px', height: '100%', minHeight: 120 }}>
            <div style={{ borderRight: '1px solid var(--border)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div
                style={{
                  padding: '6px 12px',
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  borderBottom: '1px solid var(--border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span>
                  Terminal Output{' '}
                  {waitingForInput && (
                    <span style={{ color: 'var(--state-modified)', fontWeight: 600 }}>· Waiting for input</span>
                  )}
                </span>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  {onDeletePreviousInput && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ height: 22, fontSize: 11, padding: '0 6px' }}
                      disabled={sendingInput || inputHistory.length === 0}
                      onClick={onDeletePreviousInput}
                    >
                      Delete Previous
                    </button>
                  )}
                  {onClearInputs && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ height: 22, fontSize: 11, padding: '0 6px' }}
                      disabled={sendingInput || (inputHistory.length === 0 && !stdin)}
                      onClick={onClearInputs}
                    >
                      Clear Inputs
                    </button>
                  )}
                  {waitingForInput && onStopSession && (
                    <button className="btn btn-ghost" style={{ height: 22, fontSize: 11 }} onClick={onStopSession}>
                      Stop
                    </button>
                  )}
                </div>
              </div>

              <div style={{ flex: 1, overflow: 'auto' }}>
                <pre className="console-box">
                  {waitingForInput
                    ? trace?.waitingPrompt ?? trace?.stdout ?? ''
                    : currentStep
                      ? currentStep.stdout || '(no output yet at this step)'
                      : trace?.stdout || '(output will appear here)'}
                </pre>
                {inputHistory.length > 0 && (
                  <div
                    style={{
                      padding: '4px 14px 8px',
                      fontSize: 11,
                      color: 'var(--text-muted)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span className="mono">Entered inputs: {inputHistory.map((h) => `"${h}"`).join(', ')}</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {onDeletePreviousInput && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ height: 22, fontSize: 11, padding: '0 6px' }}
                          disabled={sendingInput}
                          onClick={onDeletePreviousInput}
                        >
                          Delete Previous
                        </button>
                      )}
                      {onClearInputs && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ height: 22, fontSize: 11, padding: '0 6px' }}
                          disabled={sendingInput}
                          onClick={onClearInputs}
                        >
                          Clear Inputs
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {waitingForInput && onSendTerminalInput && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (sendingInput) return;
                    onSendTerminalInput(termInput);
                    setTermInput('');
                  }}
                  style={{
                    display: 'flex',
                    gap: 6,
                    padding: '6px 10px',
                    borderTop: '1px solid var(--border)',
                    background: 'var(--bg-surface)',
                  }}
                >
                  <input
                    className="select mono"
                    style={{ flex: 1, height: 28 }}
                    value={termInput}
                    onChange={(e) => setTermInput(e.target.value)}
                    disabled={sendingInput}
                    placeholder="Enter input for program and press Enter..."
                  />
                  <button type="submit" className="btn btn-primary" style={{ height: 28 }} disabled={sendingInput}>
                    {sendingInput ? 'Sending…' : 'Send'}
                  </button>
                </form>
              )}
            </div>

            <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 11.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
                Preset Stdin (optional)
              </label>
              <textarea
                className="stdin-input"
                value={stdin}
                onChange={(e) => onStdinChange(e.target.value)}
                placeholder="Optional pre-filled inputs (leave empty for interactive terminal)..."
              />
            </div>
          </div>
        )}

        {activeTab === 'errors' && (
          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {errorCount === 0 ? (
              <div style={{ color: 'var(--text-muted)' }}>No compilation errors, runtime errors, or memory warnings.</div>
            ) : (
              <>
                {trace?.diagnostics.map((d, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 4,
                      background: 'var(--state-error-bg)',
                      border: '1px solid var(--state-error)',
                      fontSize: 12,
                    }}
                  >
                    <div className="mono" style={{ color: 'var(--state-error)', fontWeight: 600 }}>
                      [{d.severity.toUpperCase()}] Line {d.line}:{d.column} — {d.message}
                    </div>
                    {d.suggestion && (
                      <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>Suggested fix: {d.suggestion}</div>
                    )}
                  </div>
                ))}

                {trace?.runtimeError && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 4,
                      background: 'var(--state-error-bg)',
                      border: '1px solid var(--state-error)',
                      fontSize: 12,
                    }}
                  >
                    <div className="mono" style={{ color: 'var(--state-error)', fontWeight: 600 }}>
                      [RUNTIME: {trace.runtimeError.type.toUpperCase()}] Line {trace.runtimeError.line} — {trace.runtimeError.message}
                    </div>
                    <div style={{ color: 'var(--text-primary)', marginTop: 4 }}>{trace.runtimeError.explanation}</div>
                  </div>
                )}

                {trace?.danglingWarnings.map((w, idx) => (
                  <div
                    key={`d-${idx}`}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 4,
                      background: 'var(--state-modified-bg)',
                      border: '1px solid var(--state-modified)',
                      fontSize: 12,
                    }}
                  >
                    <strong>Dangling Pointer Warning</strong> (Step {w.step + 1}, Line {w.line}): Variable{' '}
                    <span className="mono">{w.variable}</span> still holds freed address{' '}
                    <span className="mono">{w.address}</span>.
                  </div>
                ))}

                {trace?.memoryLeaks.map((l, idx) => (
                  <div
                    key={`l-${idx}`}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 4,
                      background: 'var(--state-modified-bg)',
                      border: '1px solid var(--state-modified)',
                      fontSize: 12,
                    }}
                  >
                    <strong>Memory Leak:</strong> <span className="mono">{l.type}</span> ({l.size} bytes) allocated at line{' '}
                    {l.allocatedAtLine} (<span className="mono">{l.address}</span>) was never freed.
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {activeTab === 'variables' && (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <div style={{ padding: '6px 10px', display: 'flex', gap: 6, alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
              <input
                className="select"
                style={{ width: 180 }}
                value={watchInput}
                onChange={(e) => setWatchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && watchInput.trim()) {
                    onAddWatch(watchInput.trim());
                    setWatchInput('');
                  }
                }}
                placeholder="Add variable to watchlist..."
              />
              <button
                className="btn"
                onClick={() => {
                  if (watchInput.trim()) {
                    onAddWatch(watchInput.trim());
                    setWatchInput('');
                  }
                }}
              >
                Watch
              </button>
              {watchlist.map((w) => {
                const found = allVars.find((v) => v.name === w);
                return (
                  <span key={w} className="pointer-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {w}: {found ? fmtShort(found.value) : 'n/a'}
                    <button
                      onClick={() => onRemoveWatch(w)}
                      style={{ color: 'inherit', fontSize: 10, padding: 0, border: 'none' }}
                      title="Remove from watchlist"
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>

            <div style={{ flex: 1, overflow: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Variable</th>
                    <th>Type</th>
                    <th>Address</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  {allVars.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ color: 'var(--text-muted)' }}>
                        No variables in current frame.
                      </td>
                    </tr>
                  ) : (
                    allVars.map((v) => (
                      <tr key={v.name} className={v.changed ? 'changed' : ''}>
                        <td style={{ fontWeight: 600 }}>{v.name}</td>
                        <td style={{ color: 'var(--text-secondary)' }}>{v.type}</td>
                        <td style={{ color: 'var(--text-muted)' }}>{v.address}</td>
                        <td>{fmtShort(v.value)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'history' && (
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 64 }}>Step</th>
                <th style={{ width: 64 }}>Line</th>
                <th style={{ width: 120 }}>Function</th>
                <th>Operation</th>
              </tr>
            </thead>
            <tbody>
              {(trace?.steps || []).map((s) => (
                <tr
                  key={s.index}
                  onClick={() => onJumpToStep(s.index)}
                  style={{
                    cursor: 'pointer',
                    background: s.index === currentStepIndex ? 'var(--state-active-bg)' : undefined,
                  }}
                >
                  <td>#{s.index + 1}</td>
                  <td>L{s.line}</td>
                  <td>{s.functionName}()</td>
                  <td style={{ fontFamily: 'var(--font-ui)', color: 'var(--text-secondary)' }}>{s.explanation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {activeTab === 'stats' && (
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>
              Measured Runtime Statistics (Actual Execution)
            </div>
            <div className="stat-grid">
              <div className="stat-box">
                <div className="stat-label">Traced Steps</div>
                <div className="stat-val">{currentStep?.stats?.steps ?? trace?.steps.length ?? 0}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Comparisons</div>
                <div className="stat-val">{currentStep?.stats?.comparisons ?? 0}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Assignments / Updates</div>
                <div className="stat-val">{currentStep?.stats?.assignments ?? 0}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Swaps</div>
                <div className="stat-val">{currentStep?.stats?.swaps ?? 0}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Function Calls</div>
                <div className="stat-val">{currentStep?.stats?.functionCalls ?? 0}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Max Recursion Depth</div>
                <div className="stat-val">{currentStep?.stats?.maxDepth ?? 0}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Peak Heap Bytes</div>
                <div className="stat-val">{currentStep?.stats?.peakHeapBytes ?? 0} B</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Compile / Exec Time</div>
                <div className="stat-val">
                  {trace ? `${trace.compileTimeMs}ms / ${trace.executionTimeMs}ms` : '—'}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'assistant' && (
          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {(['practice', 'assisted', 'learning'] as AssistantMode[]).map((m) => (
                <button
                  key={m}
                  className={`btn ${assistantMode === m ? 'btn-active' : ''}`}
                  onClick={() => onAssistantModeChange(m)}
                >
                  {m.charAt(0).toUpperCase() + m.slice(1)} Mode
                </button>
              ))}
              <input
                className="select"
                style={{ flex: 1, minWidth: 160 }}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="Ask about this step, error, or complexity..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onAskAssistant(aiPrompt);
                }}
              />
              <button className="btn btn-primary" disabled={aiLoading} onClick={() => onAskAssistant(aiPrompt)}>
                {aiLoading ? 'Analyzing…' : 'Analyze Step'}
              </button>
              <button className="btn btn-ghost" onClick={() => setShowAiSettings((s) => !s)}>
                Provider ({aiConfig.provider})
              </button>
            </div>

            {showAiSettings && (
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  flexWrap: 'wrap',
                  padding: 8,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 4,
                }}
              >
                <select
                  className="select"
                  value={aiConfig.provider}
                  onChange={(e) =>
                    onAiConfigChange({ ...aiConfig, provider: e.target.value as AIProviderConfig['provider'] })
                  }
                >
                  <option value="none">Offline Grounded Analyzer (No AI Key)</option>
                  <option value="ollama">Local Ollama</option>
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="anthropic">Anthropic</option>
                </select>
                {aiConfig.provider !== 'none' && (
                  <>
                    <input
                      className="select"
                      placeholder="Model (optional)"
                      value={aiConfig.model || ''}
                      onChange={(e) => onAiConfigChange({ ...aiConfig, model: e.target.value })}
                    />
                    {aiConfig.provider === 'ollama' ? (
                      <input
                        className="select"
                        placeholder="http://127.0.0.1:11434"
                        value={aiConfig.baseUrl || ''}
                        onChange={(e) => onAiConfigChange({ ...aiConfig, baseUrl: e.target.value })}
                      />
                    ) : (
                      <input
                        className="select"
                        type="password"
                        placeholder="API Key (sent per request only)"
                        value={aiConfig.apiKey || ''}
                        onChange={(e) => onAiConfigChange({ ...aiConfig, apiKey: e.target.value })}
                      />
                    )}
                  </>
                )}
              </div>
            )}

            {aiResponse ? (
              <div
                style={{
                  padding: 10,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ fontWeight: 600, color: 'var(--accent)' }}>{aiResponse.summary}</div>
                {aiResponse.details.map((d, i) => (
                  <div key={i} style={{ color: 'var(--text-primary)' }}>
                    • {d}
                  </div>
                ))}
                {aiResponse.guidingQuestions && aiResponse.guidingQuestions.length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>Guiding Questions</div>
                    {aiResponse.guidingQuestions.map((q, i) => (
                      <div key={i} style={{ color: 'var(--text-secondary)' }}>
                        ? {q}
                      </div>
                    ))}
                  </div>
                )}
                {aiResponse.suggestions && aiResponse.suggestions.length > 0 && (
                  <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>Suggestions</div>
                    {aiResponse.suggestions.map((s, i) => (
                      <div
                        key={i}
                        style={{
                          padding: '6px 8px',
                          background: 'var(--bg-panel)',
                          border: '1px solid var(--border)',
                          borderRadius: 4,
                        }}
                      >
                        <strong>{s.title}</strong>: {s.description}
                      </div>
                    ))}
                  </div>
                )}
                {aiResponse.complexity && (
                  <div style={{ marginTop: 4, fontSize: 12, color: 'var(--text-secondary)' }}>
                    <strong>Estimated Complexity (Heuristic):</strong> Time{' '}
                    <span className="mono">{aiResponse.complexity.estimatedTime}</span>, Space{' '}
                    <span className="mono">{aiResponse.complexity.estimatedSpace}</span> — {aiResponse.complexity.note}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ color: 'var(--text-muted)' }}>
                Click <strong>Analyze Step</strong> for grounded hints, suggestions, or walkthroughs based on the active
                execution trace. Works offline without an API key or with your chosen local/cloud AI provider.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
