import React from 'react';
import type { TraceStep, VariableSnapshot } from '../../../shared/types';

interface Props {
  step: TraceStep;
}

export const DpTableVisualizer: React.FC<Props> = ({ step }) => {
  const topFrame = step.callStack[step.callStack.length - 1];
  const matrices: VariableSnapshot[] = [];

  for (const frame of step.callStack) {
    for (const v of frame.variables) {
      if (v.value.kind === 'matrix' && !matrices.some((m) => m.name === v.name)) {
        matrices.push(v);
      }
    }
  }

  // Read live row/col cursors `i`, `j`, `r`, `c`, `w`
  let activeR: number | null = null;
  let activeC: number | null = null;
  for (const v of topFrame?.variables || []) {
    if (v.value.kind === 'primitive' && typeof v.value.value === 'number') {
      if (/^(i|r|row)$/i.test(v.name)) activeR = v.value.value;
      if (/^(j|c|col|w)$/i.test(v.name)) activeC = v.value.value;
    }
  }

  if (matrices.length === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Dynamic Programming Table</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No 2D matrix or DP table active at this step.
        </div>
      </div>
    );
  }

  return (
    <>
      {matrices.map((mat) => {
        const rows = mat.value.elements || [];
        const maxCols = Math.max(0, ...rows.map((r) => r.elements?.length || 0));

        return (
          <div className="viz-section" key={`${mat.name}-${mat.address}`}>
            <div className="viz-section-title">
              <span>
                {mat.name}{' '}
                <span className="mono" style={{ opacity: 0.7 }}>
                  ({rows.length} × {maxCols})
                </span>
              </span>
              {activeR !== null && activeC !== null && (
                <span className="mono" style={{ color: 'var(--accent)', fontSize: 11 }}>
                  cursor: [{activeR}][{activeC}]
                </span>
              )}
            </div>
            <div className="viz-section-body">
              <table className="data-table" style={{ width: 'auto' }}>
                <thead>
                  <tr>
                    <th style={{ minWidth: 34 }}>r \ c</th>
                    {Array.from({ length: maxCols }, (_, c) => (
                      <th key={c} style={{ textAlign: 'center', minWidth: 38 }}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, r) => (
                    <tr key={r}>
                      <td style={{ color: 'var(--text-muted)', fontWeight: 600 }}>{r}</td>
                      {Array.from({ length: maxCols }, (_, c) => {
                        const cell = row.elements?.[c];
                        const isCursor = activeR === r && activeC === c;
                        const isDep =
                          activeR !== null &&
                          activeC !== null &&
                          ((r === activeR - 1 && c === activeC) ||
                            (r === activeR && c === activeC - 1) ||
                            (r === activeR - 1 && c === activeC - 1));
                        const val = cell?.value !== undefined ? String(cell.value) : '—';

                        return (
                          <td
                            key={c}
                            style={{
                              textAlign: 'center',
                              fontWeight: isCursor ? 700 : 400,
                              background: isCursor
                                ? 'var(--state-active-bg)'
                                : isDep
                                  ? 'var(--state-visited-bg)'
                                  : undefined,
                              color: isCursor ? 'var(--accent)' : undefined,
                              border: '1px solid var(--border)',
                            }}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </>
  );
};
