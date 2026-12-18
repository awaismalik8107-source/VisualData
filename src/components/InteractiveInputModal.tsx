import React, { useEffect, useRef, useState } from 'react';
import { Terminal, CornerDownLeft, Square, Minimize2, GripHorizontal, Undo2, Trash2 } from 'lucide-react';

interface Props {
  outputText: string;
  sending: boolean;
  inputHistory: string[];
  onSubmitInput: (value: string) => void;
  onDeletePreviousInput: () => void;
  onClearInputs: () => void;
  onMinimize: () => void;
  onStopSession: () => void;
}

/**
 * Floating, freely draggable interactive terminal popup that auto-appears
 * whenever the running C++ program pauses for user input (cin / getline / scanf).
 * Non-blocking so users can move it and inspect code + visualization simultaneously.
 */
export const InteractiveInputModal: React.FC<Props> = ({
  outputText,
  sending,
  inputHistory,
  onSubmitInput,
  onDeletePreviousInput,
  onClearInputs,
  onMinimize,
  onStopSession,
}) => {
  const [val, setVal] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: Math.max(24, Math.round((window.innerWidth - 520) / 2)),
    y: Math.max(64, Math.round(window.innerHeight * 0.16)),
  }));
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [outputText]);

  const startDrag = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const nx = Math.min(window.innerWidth - 160, Math.max(8, dragRef.current.origX + (ev.clientX - dragRef.current.startX)));
      const ny = Math.min(window.innerHeight - 100, Math.max(48, dragRef.current.origY + (ev.clientY - dragRef.current.startY)));
      setPos({ x: nx, y: ny });
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    onSubmitInput(val);
    setVal('');
  };

  return (
    <div
      className="modal"
      style={{
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        width: 'min(520px, 92vw)',
        zIndex: 65,
        boxShadow: '0 16px 40px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.08)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="modal-header"
        onMouseDown={startDrag}
        style={{ cursor: 'move', userSelect: 'none' }}
        title="Drag to move terminal popup"
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <GripHorizontal size={14} strokeWidth={1.75} style={{ color: 'var(--text-muted)' }} />
          <Terminal size={15} strokeWidth={1.75} />
          Program Waiting for Input
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="btn btn-ghost" onClick={onMinimize} title="Minimize to bottom console">
            <Minimize2 size={14} strokeWidth={1.75} />
            Console
          </button>
          <button className="btn btn-ghost" onClick={onStopSession} title="Stop running program">
            <Square size={12} strokeWidth={1.75} />
            Stop
          </button>
        </div>
      </div>

      <div className="modal-body" style={{ gap: 10 }}>
        <pre
          ref={preRef}
          className="console-box"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border)',
            borderRadius: 6,
            maxHeight: 240,
            overflow: 'auto',
            margin: 0,
            fontSize: 12.5,
            lineHeight: 1.55,
          }}
        >
          {outputText || '(Program is waiting for input on stdin)'}
        </pre>

        {inputHistory.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              padding: '6px 8px',
              background: 'var(--bg-surface)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              fontSize: 11.5,
            }}
          >
            <span className="mono" style={{ color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              Inputs ({inputHistory.length}): {inputHistory.join(', ')}
            </span>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 24, fontSize: 11.5, padding: '0 6px' }}
                disabled={sending}
                onClick={onDeletePreviousInput}
                title="Delete the last entered input and step back"
              >
                <Undo2 size={12} strokeWidth={1.75} />
                Delete Previous
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 24, fontSize: 11.5, padding: '0 6px' }}
                disabled={sending}
                onClick={onClearInputs}
                title="Clear all entered inputs and restart from first prompt"
              >
                <Trash2 size={12} strokeWidth={1.75} />
                Clear Inputs
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8 }}>
          <input
            ref={inputRef}
            className="select mono"
            style={{ flex: 1, height: 36 }}
            value={val}
            onChange={(e) => setVal(e.target.value)}
            disabled={sending}
            placeholder="Type input and press Enter..."
          />
          <button type="submit" className="btn btn-primary" style={{ height: 36 }} disabled={sending}>
            <CornerDownLeft size={14} strokeWidth={1.75} />
            {sending ? 'Sending…' : 'Send'}
          </button>
        </form>
      </div>
    </div>
  );
};
