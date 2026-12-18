import React, { useState } from 'react';
import { PRACTICE_EXERCISES, type PracticeExercise } from '../data/examples';
import type { TraceResponse } from '../../shared/types';

interface Props {
  currentCode: string;
  completedIds: string[];
  onLoadExercise: (ex: PracticeExercise) => void;
  onMarkCompleted: (id: string) => void;
  onClose: () => void;
}

export const PracticeModal: React.FC<Props> = ({
  currentCode,
  completedIds,
  onLoadExercise,
  onMarkCompleted,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState(PRACTICE_EXERCISES[0].id);
  const [testing, setTesting] = useState(false);
  const [results, setResults] = useState<Array<{ label: string; pass: boolean; actual: string; expected: string }>>([]);

  const selected = PRACTICE_EXERCISES.find((e) => e.id === selectedId) || PRACTICE_EXERCISES[0];

  const runTests = async () => {
    setTesting(true);
    const out: Array<{ label: string; pass: boolean; actual: string; expected: string }> = [];
    try {
      for (const tc of selected.testCases) {
        const res = (await fetch('/api/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: currentCode,
            language: 'cpp',
            stdin: tc.input,
            maxSteps: 2000,
            timeoutMs: 6000,
          }),
        }).then((r) => r.json())) as TraceResponse;

        const actual = (res.stdout || '').trim();
        const pass = res.ok && !res.runtimeError && actual === tc.expectedOutput.trim();
        out.push({ label: tc.label, pass, actual: actual || res.diagnostics[0]?.message || '(no output)', expected: tc.expectedOutput });
      }
      setResults(out);
      if (out.length > 0 && out.every((r) => r.pass)) {
        onMarkCompleted(selected.id);
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>
            Practice Exercises ({completedIds.length}/{PRACTICE_EXERCISES.length} completed)
          </span>
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {PRACTICE_EXERCISES.map((ex) => {
              const done = completedIds.includes(ex.id);
              return (
                <button
                  key={ex.id}
                  className={`btn ${selectedId === ex.id ? 'btn-active' : ''}`}
                  onClick={() => {
                    setSelectedId(ex.id);
                    setResults([]);
                  }}
                >
                  {done ? '✓ ' : ''}
                  {ex.title} ({ex.difficulty})
                </button>
              );
            })}
          </div>

          <div style={{ padding: 10, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 5 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>{selected.title}</div>
            <div style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{selected.prompt}</div>
            <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
              <button
                className="btn"
                onClick={() => {
                  onLoadExercise(selected);
                  onClose();
                }}
              >
                Load Starter Code into Editor
              </button>
              <button className="btn btn-primary" disabled={testing} onClick={runTests}>
                {testing ? 'Running Test Cases…' : 'Test Current Editor Code'}
              </button>
            </div>
          </div>

          {results.length > 0 && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Test Case</th>
                  <th>Status</th>
                  <th>Expected</th>
                  <th>Actual</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r, idx) => (
                  <tr key={idx}>
                    <td>{r.label}</td>
                    <td style={{ color: r.pass ? 'var(--state-visited)' : 'var(--state-error)', fontWeight: 600 }}>
                      {r.pass ? 'PASS' : 'FAIL'}
                    </td>
                    <td>{r.expected}</td>
                    <td>{r.actual}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
