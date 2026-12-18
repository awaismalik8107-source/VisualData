import React, { useCallback, useRef, useState } from 'react';

interface Props {
  height?: number;
  contentWidth?: number;
  contentHeight?: number;
  children: (zoom: number) => React.ReactNode;
}

/**
 * Interactive monochrome pan, zoom, and fit-to-screen viewport.
 * Supports Ctrl+Wheel zoom, drag-to-pan, and one-click Fit-to-Screen.
 */
export const InteractiveCanvas: React.FC<Props> = ({
  height = 420,
  contentWidth = 720,
  contentHeight = 320,
  children,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panningRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const fitToScreen = useCallback(() => {
    const el = viewportRef.current;
    if (!el) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const rect = el.getBoundingClientRect();
    const pad = 28;
    const scaleX = (rect.width - pad) / Math.max(contentWidth, 240);
    const scaleY = (rect.height - pad) / Math.max(contentHeight, 180);
    const nextZoom = Math.min(1.2, Math.max(0.45, Number(Math.min(scaleX, scaleY).toFixed(2))));
    const offsetX = Math.max(12, Math.round((rect.width - contentWidth * nextZoom) / 2));
    const offsetY = Math.max(12, Math.round((rect.height - contentHeight * nextZoom) / 2));
    setZoom(nextZoom);
    setPan({ x: offsetX, y: offsetY });
  }, [contentWidth, contentHeight]);

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-draggable="true"]') || target.closest('.canvas-controls') || target.closest('.inspector-popover')) {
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
      ref={viewportRef}
      className="canvas-viewport"
      style={{ height, minHeight: height }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      onWheel={onWheel}
    >
      <div className="canvas-controls">
        <button
          className="btn btn-ghost"
          style={{ padding: '2px 6px', fontSize: 12 }}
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
          style={{ padding: '2px 6px', fontSize: 12 }}
          onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
          title="Zoom in"
        >
          +
        </button>
        <button
          className="btn btn-ghost"
          style={{ padding: '2px 7px', fontSize: 11 }}
          onClick={fitToScreen}
          title="Fit diagram to screen"
        >
          Fit
        </button>
      </div>

      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          width: '100%',
          height: '100%',
          transition: panningRef.current ? 'none' : 'transform 0.12s ease-out',
        }}
      >
        {children(zoom)}
      </div>
    </div>
  );
};
