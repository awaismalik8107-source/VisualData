import React from 'react';
import type { TraceStep, TracedValue, VariableSnapshot } from '../../../shared/types';

interface Props {
  step: TraceStep;
}

function fmt(v: TracedValue): string {
  if (v.kind === 'primitive' || v.kind === 'string') return String(v.value);
  if (v.kind === 'struct' && v.fields) {
    const f = v.fields.first?.value;
    const s = v.fields.second?.value;
    if (f !== undefined && s !== undefined) return `(${f}, ${s})`;
  }
  return String(v.value ?? '…');
}

export const StackQueueVisualizer: React.FC<Props> = ({ step }) => {
  const topFrame = step.callStack[step.callStack.length - 1];
  const containers: VariableSnapshot[] = (topFrame?.variables || []).filter(
    (v) => v.value.kind === 'container'
  );

  if (containers.length === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Stacks &amp; Queues</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No active stack, queue, priority queue, or set/map containers at this step.
        </div>
      </div>
    );
  }

  return (
    <>
      {containers.map((c) => {
        const els = c.value.elements || [];
        const kind = c.value.containerKind || 'queue';
        const isStack = kind === 'stack';
        const isPQ = kind === 'priority_queue';

        return (
          <div className="viz-section" key={`${c.name}-${c.address}`}>
            <div className="viz-section-title">
              <span>
                {c.name} <span className="mono" style={{ opacity: 0.7 }}>({c.type}, size={els.length})</span>
              </span>
              <span className="mono" style={{ fontSize: 10, color: 'var(--accent)' }}>
                {isStack ? 'LIFO' : isPQ ? 'PRIORITY' : kind === 'queue' ? 'FIFO' : kind.toUpperCase()}
              </span>
            </div>
            <div className="viz-section-body">
              {els.length === 0 ? (
                <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>empty</span>
              ) : isStack ? (
                <div style={{ display: 'flex', flexDirection: 'column-reverse', gap: 4, maxWidth: 180 }}>
                  {els.map((el, idx) => {
                    const isTop = idx === els.length - 1;
                    return (
                      <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div className={`array-cell ${isTop ? 'active' : ''}`} style={{ flex: 1, height: 34 }}>
                          {fmt(el)}
                        </div>
                        {isTop && <span className="pointer-tag">TOP</span>}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="array-row">
                  {els.map((el, idx) => {
                    const isFront = idx === 0;
                    const isRear = idx === els.length - 1;
                    return (
                      <div className="array-cell-wrap" key={idx}>
                        <div className={`array-cell ${isFront ? 'active' : isRear ? 'visited' : ''}`}>
                          {fmt(el)}
                        </div>
                        <div style={{ display: 'flex', gap: 2 }}>
                          {isFront && <span className="pointer-tag">{isPQ ? 'TOP' : 'FRONT'}</span>}
                          {!isPQ && isRear && <span className="pointer-tag">REAR</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
};
