import React from 'react';
import { X, FunctionSquare } from 'lucide-react';
import type { DetectedFunctionInfo } from '../../shared/types';

interface Props {
  functions: DetectedFunctionInfo[];
  activeFunctionId?: string;
  onSelect: (fn: DetectedFunctionInfo) => void;
  onClose: () => void;
}

export const FunctionPickerModal: React.FC<Props> = ({
  functions,
  activeFunctionId,
  onSelect,
  onClose,
}) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <FunctionSquare size={16} strokeWidth={1.75} />
            Visualize Function
          </span>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Select a function or class method to visualize independently with automatically generated test inputs.
          </div>

          {functions.length === 0 ? (
            <div
              style={{
                padding: '24px 16px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                background: 'var(--bg-surface)',
              }}
            >
              No functions (other than <span className="mono">main()</span>) detected yet. Write a function such as{' '}
              <span className="mono">void insert(Node*&amp; head, int value)</span> to visualize it independently.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {functions.map((fn) => {
                const isActive = fn.id === activeFunctionId;
                return (
                  <button
                    key={fn.id}
                    onClick={() => onSelect(fn)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '11px 14px',
                      borderRadius: 8,
                      border: `1px solid ${isActive ? 'var(--text-primary)' : 'var(--border)'}`,
                      background: isActive ? 'var(--bg-elevated)' : 'var(--bg-panel)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>
                          {fn.className ? `${fn.className}::${fn.name}` : fn.name}
                        </span>
                        {fn.className && (
                          <span
                            style={{
                              fontSize: 11,
                              padding: '1px 6px',
                              borderRadius: 4,
                              background: 'var(--bg-surface)',
                              border: '1px solid var(--border)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            class {fn.className}
                          </span>
                        )}
                        {fn.isOverloaded && (
                          <span
                            style={{
                              fontSize: 11,
                              padding: '1px 6px',
                              borderRadius: 4,
                              background: 'var(--bg-surface)',
                              border: '1px solid var(--border)',
                              color: 'var(--text-muted)',
                            }}
                          >
                            overloaded
                          </span>
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                        {fn.returnType} ({fn.params.map((p) => `${p.type} ${p.name}`).join(', ') || 'void'})
                      </div>
                    </div>

                    <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                      Line {fn.line}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
