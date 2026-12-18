import React, { useState } from 'react';
import { X, SlidersHorizontal } from 'lucide-react';
import type { FunctionFocusConfig, GeneratedArgInput, InputPreset } from '../../shared/types';

interface Props {
  focus: FunctionFocusConfig;
  onApply: (next: FunctionFocusConfig) => void;
  onApplyPreset: (preset: InputPreset) => void;
  onClose: () => void;
}

const PRESETS: Array<{ id: InputPreset; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'empty', label: 'Empty' },
  { id: 'single', label: 'Single' },
  { id: 'multiple', label: 'Multiple' },
  { id: 'edge', label: 'Edge Case' },
];

function buildInitialPerCall(focus: FunctionFocusConfig): GeneratedArgInput[][] {
  const count = Math.max(1, focus.repeatCount ?? 1);
  const out: GeneratedArgInput[][] = [];
  for (let c = 0; c < count; c++) {
    if (focus.perCallArgs && focus.perCallArgs[c] && focus.perCallArgs[c].length === focus.args.length) {
      out.push(focus.perCallArgs[c].map((a) => ({ ...a })));
    } else if (c === 0) {
      out.push(focus.args.map((a) => ({ ...a })));
    } else {
      out.push(
        focus.args.map((arg) => {
          if (arg.kind === 'primitive' && /^-?\d+$/.test(arg.value.trim())) {
            const baseNum = Number(arg.value.trim());
            const step = baseNum === 0 ? 10 : Math.max(5, Math.abs(baseNum));
            return { ...arg, value: String(baseNum + c * step) };
          }
          return { ...arg };
        })
      );
    }
  }
  return out;
}

export const EditInputsModal: React.FC<Props> = ({
  focus,
  onApply,
  onApplyPreset,
  onClose,
}) => {
  const repeatCount = Math.max(1, focus.repeatCount ?? 1);
  const [perCallArgs, setPerCallArgs] = useState<GeneratedArgInput[][]>(() => buildInitialPerCall(focus));
  const [activeCall, setActiveCall] = useState<number>(0);

  const currentArgs = perCallArgs[activeCall] || focus.args;

  const updateArgValue = (idx: number, val: string) => {
    setPerCallArgs((prev) =>
      prev.map((callList, cIdx) =>
        cIdx === activeCall
          ? callList.map((a, i) => (i === idx ? { ...a, value: val, label: 'Custom Input' } : a))
          : callList
      )
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <SlidersHorizontal size={15} strokeWidth={1.75} />
            Edit Test Inputs
          </span>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>

        <div className="modal-body">
          <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '6px 10px', background: 'var(--bg-surface)', borderRadius: 6, border: '1px solid var(--border)' }}>
            {focus.signature}
          </div>

          <div>
            <div style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Test Case Presets
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  className={`btn ${focus.preset === p.id ? 'btn-active' : ''}`}
                  onClick={() => {
                    onApplyPreset(p.id);
                    onClose();
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {repeatCount > 1 && (
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Per-Call Arguments ({focus.repeatMode === 'independent' ? 'Independent Runs' : 'Persistent State'})
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {Array.from({ length: repeatCount }, (_, cIdx) => (
                  <button
                    key={cIdx}
                    className={`btn ${activeCall === cIdx ? 'btn-active' : ''}`}
                    style={{ height: 26, fontSize: 12 }}
                    onClick={() => setActiveCall(cIdx)}
                  >
                    Call {cIdx + 1}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {currentArgs.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                This function takes no parameters.
              </div>
            ) : (
              currentArgs.map((arg, idx) => (
                <div key={`${activeCall}-${arg.paramName}-${idx}`} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                      {arg.paramName} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>({arg.paramType})</span>
                    </label>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{arg.label}</span>
                  </div>
                  <input
                    className="select mono"
                    style={{ width: '100%', height: 34 }}
                    value={arg.value}
                    onChange={(e) => updateArgValue(idx, e.target.value)}
                    placeholder={
                      arg.kind === 'linked-list' || arg.kind === 'array' || arg.kind === 'tree'
                        ? 'Comma-separated values, e.g. 10, 20, 30'
                        : 'Enter value'
                    }
                  />
                  {arg.limitation && (
                    <div style={{ fontSize: 11, color: 'var(--state-error)' }}>{arg.limitation}</div>
                  )}
                </div>
              ))
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                onApply({
                  ...focus,
                  preset: 'custom',
                  args: perCallArgs[0] || focus.args,
                  perCallArgs: repeatCount > 1 ? perCallArgs : undefined,
                });
                onClose();
              }}
            >
              Apply &amp; Re-run
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
