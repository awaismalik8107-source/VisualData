import React, { useRef, useState } from 'react';

interface Props {
  height?: number;
  children: (zoom: number) => React.ReactNode;
}

/**
 * Interactive monochrome pan & zoom viewport for data structure diagrams.
 * Supports wheel zoom, background click-drag panning, and toolbar reset.
 */
export const InteractiveCanvas: React.FC<Props> = ({ height = 340, children }) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panningRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    // Only pan when dragging background (not a draggable diagram node)
    const target = e.target as HTMLElement;
    if (target.closest('[data-draggable="true"]') || target.closest('.canvas-controls')) {
      return;
    }
    panningRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const onMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!panningRef.current) return;
    const dx = e.clientX - panningRef.current.startX;
    const dy = e.clientY - panningRef.current.startY;
    setPan({ x: panningRef.current.origX + dx, y: panningRef.current.origY + dy });
  };

  const onMouseUp = () => {
    panningRef.current = null;
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    setZoom((z) => Math.min(2, Math.max(0.45, Number((z + delta).toFixed(2)))));
  };

  return (
    <div
      className="canvas-viewport"
      style={{ height }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      onWheel={onWheel}
    >
      <div className="canvas-controls">
        <button
          className="btn btn-ghost"
          style={{ padding: '2px 6px', fontSize: 11 }}
          onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
          title="Zoom out"
        >
          −
        </button>
        <span className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)', minWidth: 36, textAlign: 'center' }}>
          {Math.round(zoom * 100)}%
        </span>
        <button
          className="btn btn-ghost"
          style={{ padding: '2px 6px', fontSize: 11 }}
          onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
          title="Zoom in"
        >
          +
        </button>
        <button
          className="btn btn-ghost"
          style={{ padding: '2px 6px', fontSize: 10 }}
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          title="Reset pan & zoom"
        >
          Reset
        </button>
      </div>

      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          width: '100%',
          height: '100%',
        }}
      >
        {children(zoom)}
      </div>
    </div>
  );
};
