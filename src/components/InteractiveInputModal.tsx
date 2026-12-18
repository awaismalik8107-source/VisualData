import React, { useEffect, useRef, useState } from 'react';
import { Terminal, CornerDownLeft, Square, Minimize2 } from 'lucide-react';

interface Props {
  outputText: string;
  sending: boolean;
  onSubmitInput: (value: string) => void;
  onMinimize: () => void;
  onStopSession: () => void;
}

/**
 * Real-time interactive terminal popup shown when the running C++ program
 * pauses at cin / getline / cin.get / scanf awaiting user input.
 */
export const InteractiveInputModal: React.FC<Props> = ({
  outputText,
  sending,
  onSubmitInput,
  onMinimize,
  onStopSession,
}) => {
  const [val, setVal] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [outputText]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    onSubmitInput(val);
    setVal('');
  };

  return (
    <div className="modal-backdrop">
      <div className="modal" style={{ width: 'min(560px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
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
              maxHeight: 260,
              overflow: 'auto',
              margin: 0,
              fontSize: 12.5,
              lineHeight: 1.55,
            }}
          >
            {outputText || '(Program is waiting for input on stdin)'}
          </pre>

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
    </div>
  );
};
