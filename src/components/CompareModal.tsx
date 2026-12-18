import React, { useState } from 'react';
import { EXAMPLE_LIBRARY } from '../data/examples';
import type { TraceResponse } from '../../shared/types';

interface Props {
  onClose: () => void;
}

export const CompareModal: React.FC<Props> = ({ onClose }) => {
  const cppExamples = EXAMPLE_LIBRARY.filter((e) => e.language === 'cpp');
  const [leftId, setLeftId] = useState('bubble-sort');
  const [rightId, setRightId] = useState('quick-sort');
  const [running, setRunning] = useState(false);
  const [leftRes, setLeftRes] = useState<TraceResponse | null>(null);
  const [rightRes, setRightRes] = useState<TraceResponse | null>(null);

  const runComparison = async () => {
    const leftEx = cppExamples.find((e) => e.id === leftId);
    const rightEx = cppExamples.find((e) => e.id === rightId);
    if (!leftEx || !rightEx) return;
    setRunning(true);
    try {
      const [r1, r2] = await Promise.all([
        fetch('/api/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: leftEx.code, language: 'cpp', maxSteps: 2000, timeoutMs: 8000 }),
        }).then((r) => r.json() as Promise<TraceResponse>),
        fetch('/api/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: rightEx.code, language: 'cpp', maxSteps: 2000, timeoutMs: 8000 }),
        }).then((r) => r.json() as Promise<TraceResponse>),
      ]);
      setLeftRes(r1);
      setRightRes(r2);
    } finally {
      setRunning(false);
    }
  };

  const getLastStats = (r: TraceResponse | null) => r?.steps[r.steps.length - 1]?.stats;
  const s1 = getLastStats(leftRes);
  const s2 = getLastStats(rightRes);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Side-by-Side Algorithm Comparison</span>
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="select" style={{ flex: 1 }} value={leftId} onChange={(e) => setLeftId(e.target.value)}>
              {cppExamples.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
            <span style={{ color: 'var(--text-muted)' }}>vs</span>
            <select className="select" style={{ flex: 1 }} value={rightId} onChange={(e) => setRightId(e.target.value)}>
              {cppExamples.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
            <button className="btn btn-primary" disabled={running} onClick={runComparison}>
              {running ? 'Running…' : 'Run Both'}
            </button>
          </div>

          {leftRes && rightRes ? (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Measured Metric</th>
                  <th>{cppExamples.find((e) => e.id === leftId)?.title}</th>
                  <th>{cppExamples.find((e) => e.id === rightId)?.title}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Traced Steps</td>
                  <td>{leftRes.steps.length}</td>
                  <td>{rightRes.steps.length}</td>
                </tr>
                <tr>
                  <td>Comparisons</td>
                  <td>{s1?.comparisons ?? 0}</td>
                  <td>{s2?.comparisons ?? 0}</td>
                </tr>
                <tr>
                  <td>Assignments / Updates</td>
                  <td>{s1?.assignments ?? 0}</td>
                  <td>{s2?.assignments ?? 0}</td>
                </tr>
                <tr>
                  <td>Swaps</td>
                  <td>{s1?.swaps ?? 0}</td>
                  <td>{s2?.swaps ?? 0}</td>
                </tr>
                <tr>
                  <td>Function Calls</td>
                  <td>{s1?.functionCalls ?? 0}</td>
                  <td>{s2?.functionCalls ?? 0}</td>
                </tr>
                <tr>
                  <td>Max Recursion Depth</td>
                  <td>{s1?.maxDepth ?? 0}</td>
                  <td>{s2?.maxDepth ?? 0}</td>
                </tr>
                <tr>
                  <td>Peak Heap Bytes</td>
                  <td>{s1?.peakHeapBytes ?? 0} B</td>
                  <td>{s2?.peakHeapBytes ?? 0} B</td>
                </tr>
                <tr>
                  <td>Execution Time</td>
                  <td>{leftRes.executionTimeMs} ms</td>
                  <td>{rightRes.executionTimeMs} ms</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              Select two algorithms and click <strong>Run Both</strong> to compile and execute them on the real C++ engine
              and compare measured runtime counters side by side.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
