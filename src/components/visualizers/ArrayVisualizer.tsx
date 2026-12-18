import React, { useState } from 'react';
import type { TraceStep, VariableSnapshot } from '../../../shared/types';

interface Props {
  step: TraceStep;
}

const INDEX_VAR_REGEX = /^(i|j|k|l|r|lo|hi|low|high|left|right|mid|pivot|min_?idx|max_?idx|pos|idx|start|end|p|q)$/i;

export const ArrayVisualizer: React.FC<Props> = ({ step }) => {
  const [barMode, setBarMode] = useState(false);

  const topFrame = step.callStack[step.callStack.length - 1];
  const allVars: VariableSnapshot[] = [
    ...(topFrame?.variables || []),
    ...step.globals.filter((g) => !(topFrame?.variables || []).some((v) => v.name === g.name)),
  ];

  const arrays = allVars.filter(
    (v) => v.value.kind === 'array' && (v.value.elements?.length || 0) > 0
  );

  // Collect integer index pointers from current frame
  const indexPointers = new Map<number, string[]>();
  for (const v of topFrame?.variables || []) {
    if (
      v.value.kind === 'primitive' &&
      typeof v.value.value === 'number' &&
      Number.isInteger(v.value.value) &&
      INDEX_VAR_REGEX.test(v.name)
    ) {
      const idx = v.value.value;
      const list = indexPointers.get(idx) || [];
      list.push(v.name);
      indexPointers.set(idx, list);
    }
  }

  if (arrays.length === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Arrays</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No active 1D arrays or vectors in the current stack frame yet.
        </div>
      </div>
    );
  }

  const swapped = new Set(step.event.swappedIndices || []);
  const active = new Set(step.event.activeIndices || []);

  return (
    <>
      {arrays.map((arrVar) => {
        const els = arrVar.value.elements || [];
        const numericVals = els.map((e) => (typeof e.value === 'number' ? e.value : 0));
        const maxVal = Math.max(1, ...numericVals.map((n) => Math.abs(n)));
        const allNumeric = els.every((e) => e.kind === 'primitive' && typeof e.value === 'number');
        const isTarget = !step.event.targetVariable || step.event.targetVariable === arrVar.name;

        return (
          <div className="viz-section" key={`${arrVar.name}-${arrVar.address}`}>
            <div className="viz-section-title">
              <span>
                {arrVar.name} <span className="mono" style={{ opacity: 0.7 }}>({arrVar.type}, len={els.length})</span>
              </span>
              {allNumeric && (
                <button
                  className={`btn btn-ghost ${barMode ? 'btn-active' : ''}`}
                  style={{ padding: '2px 7px', fontSize: 11 }}
                  onClick={() => setBarMode((b) => !b)}
                >
                  {barMode ? 'Cells View' : 'Bar Chart'}
                </button>
              )}
            </div>

            <div className="viz-section-body">
              {barMode && allNumeric ? (
                <div className="bar-row">
                  {els.map((el, i) => {
                    const num = Number(el.value);
                    const pct = Math.max(8, Math.round((Math.abs(num) / maxVal) * 100));
                    const ptrs = indexPointers.get(i) || [];
                    const cls =
                      isTarget && swapped.has(i)
                        ? 'modified'
                        : isTarget && active.has(i)
                          ? 'modified'
                          : ptrs.length > 0
                            ? 'active'
                            : '';
                    return (
                      <div className="bar-col" key={i}>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          {num}
                        </span>
                        <div className={`bar-rect ${cls}`} style={{ height: `${pct}%` }} />
                        <span className="array-idx">[{i}]</span>
                        <div style={{ minHeight: 16, display: 'flex', gap: 2, flexWrap: 'wrap', justifyContent: 'center' }}>
                          {ptrs.map((p) => (
                            <span key={p} className="pointer-tag">
                              {p}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="array-row">
                  {els.map((el, i) => {
                    const ptrs = indexPointers.get(i) || [];
                    const cls =
                      isTarget && (swapped.has(i) || active.has(i))
                        ? 'modified'
                        : ptrs.length > 0
                          ? 'active'
                          : '';
                    const display =
                      el.kind === 'primitive' || el.kind === 'string'
                        ? String(el.value)
                        : el.kind === 'pointer'
                          ? el.pointsTo || 'null'
                          : '…';

                    return (
                      <div className="array-cell-wrap" key={i}>
                        <div className={`array-cell ${cls}`} title={`${arrVar.name}[${i}] = ${display}`}>
                          {display}
                        </div>
                        <span className="array-idx">[{i}]</span>
                        <div style={{ minHeight: 18, display: 'flex', gap: 2, flexWrap: 'wrap', justifyContent: 'center' }}>
                          {ptrs.map((p) => (
                            <span key={p} className="pointer-tag">
                              {p}
                            </span>
                          ))}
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
