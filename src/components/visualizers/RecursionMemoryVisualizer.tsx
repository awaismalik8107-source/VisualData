import React from 'react';
import type { MemoryLeakWarning, TraceStep, TracedValue } from '../../../shared/types';

interface Props {
  step: TraceStep;
  mode: 'recursion' | 'memory';
  memoryLeaks?: MemoryLeakWarning[];
}

function fmtVal(v: TracedValue): string {
  if (v.kind === 'primitive') return String(v.value);
  if (v.kind === 'string') return `"${String(v.value)}"`;
  if (v.kind === 'pointer') {
    if (!v.pointsTo) return 'nullptr';
    return v.dangling ? `${v.pointsTo} [DANGLING]` : `→ ${v.pointsTo}`;
  }
  if (v.kind === 'array' || v.kind === 'container') {
    const els = v.elements || [];
    return `[${els.slice(0, 6).map(fmtVal).join(', ')}${els.length > 6 ? ', …' : ''}]`;
  }
  if (v.kind === 'matrix') {
    return `${v.elements?.length || 0}×${v.elements?.[0]?.elements?.length || 0} matrix`;
  }
  if (v.kind === 'struct' && v.fields) {
    return `{ ${Object.entries(v.fields)
      .slice(0, 4)
      .map(([k, fv]) => `${k}: ${fmtVal(fv)}`)
      .join(', ')} }`;
  }
  return String(v.value ?? '<object>');
}

export const RecursionMemoryVisualizer: React.FC<Props> = ({ step, mode, memoryLeaks = [] }) => {
  const liveHeap = step.heap.filter((h) => !h.freed);
  const freedHeap = step.heap.filter((h) => h.freed);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Call Stack Frames */}
      <div className="viz-section">
        <div className="viz-section-title">
          <span>{mode === 'recursion' ? 'Call Stack & Recursion Frames' : 'Stack Memory'}</span>
          <span className="mono" style={{ opacity: 0.7 }}>
            depth = {step.callStack.length} (max {step.stats?.maxDepth ?? step.callStack.length})
          </span>
        </div>
        <div className="viz-section-body" style={{ display: 'flex', flexDirection: 'column-reverse', gap: 8 }}>
          {step.callStack.map((frame, idx) => {
            const isTop = idx === step.callStack.length - 1;
            return (
              <div
                key={frame.id}
                style={{
                  border: `1px solid ${isTop ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 5,
                  background: isTop ? 'var(--state-active-bg)' : 'var(--bg-panel)',
                  padding: '8px 10px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span className="mono" style={{ fontWeight: 600, color: isTop ? 'var(--accent)' : 'var(--text-primary)' }}>
                    #{frame.depth} {frame.functionName}()
                  </span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    line {frame.activeLine}
                    {frame.returnValue ? ` · returns ${fmtVal(frame.returnValue)}` : ''}
                  </span>
                </div>

                {frame.variables.length === 0 ? (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>No local variables</div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 6 }}>
                    {frame.variables.map((v) => {
                      const isDangling = v.value.kind === 'pointer' && v.value.dangling;
                      return (
                        <div
                          key={`${frame.id}-${v.name}`}
                          style={{
                            padding: '5px 7px',
                            borderRadius: 4,
                            background: isDangling
                              ? 'var(--state-error-bg)'
                              : v.changed
                                ? 'var(--state-modified-bg)'
                                : 'var(--bg-surface)',
                            border: `1px solid ${isDangling ? 'var(--state-error)' : v.changed ? 'var(--state-modified)' : 'var(--border)'}`,
                            fontFamily: 'var(--font-mono)',
                            fontSize: 11,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                            <span style={{ fontWeight: 600 }}>
                              {v.name}
                              {v.isParam ? <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}> (param)</span> : null}
                            </span>
                            <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>{v.address.slice(-6)}</span>
                          </div>
                          <div style={{ color: isDangling ? 'var(--state-error)' : 'var(--text-secondary)', marginTop: 2, wordBreak: 'break-all' }}>
                            {fmtVal(v.value)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Heap Memory Section */}
      {(mode === 'memory' || step.heap.length > 0) && (
        <div className="viz-section">
          <div className="viz-section-title">
            <span>Heap Memory</span>
            <span className="mono" style={{ opacity: 0.7 }}>
              {liveHeap.length} live · {freedHeap.length} freed · {step.stats?.liveHeapBytes ?? 0} B
            </span>
          </div>
          <div className="viz-section-body">
            {step.heap.length === 0 ? (
              <span style={{ color: 'var(--text-muted)' }}>No dynamic heap allocations (`new`) yet.</span>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                {step.heap.map((h) => (
                  <div
                    key={h.address}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 5,
                      border: `1px solid ${h.freed ? 'var(--border)' : 'var(--accent-border)'}`,
                      background: h.freed ? 'var(--bg-app)' : 'var(--bg-panel)',
                      opacity: h.freed ? 0.58 : 1,
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <span style={{ fontWeight: 600, color: h.freed ? 'var(--text-muted)' : 'var(--accent)' }}>
                        {h.address}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        {h.type} ({h.size}B)
                      </span>
                    </div>
                    {h.freed ? (
                      <div style={{ color: 'var(--state-error)' }}>FREED at line {h.freedAtLine}</div>
                    ) : (
                      <div style={{ color: 'var(--text-primary)', wordBreak: 'break-word' }}>
                        {h.value ? fmtVal(h.value) : '<allocated>'}
                      </div>
                    )}
                    <div style={{ color: 'var(--text-muted)', fontSize: 10, marginTop: 3 }}>
                      allocated line {h.allocatedAtLine}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {memoryLeaks.length > 0 && (
              <div
                style={{
                  marginTop: 10,
                  padding: '8px 10px',
                  borderRadius: 4,
                  background: 'var(--state-error-bg)',
                  border: '1px solid var(--state-error)',
                  color: 'var(--state-error)',
                  fontSize: 12,
                }}
              >
                <strong>Memory Leak Detected:</strong> {memoryLeaks.length} heap block(s) were never freed before exit (
                {memoryLeaks.map((l) => `${l.type} @ ${l.address} line ${l.allocatedAtLine}`).join(', ')}).
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
