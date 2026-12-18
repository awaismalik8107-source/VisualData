import React, { useCallback, useRef, useState } from 'react';
import { Hand, MousePointer2, RotateCcw, Lock, Unlock } from 'lucide-react';

export type CanvasTool = 'pan' | 'select';

interface Props {
  contentWidth?: number;
  contentHeight?: number;
  tool?: CanvasTool;
  onToolChange?: (tool: CanvasTool) => void;
  positionsLocked?: boolean;
  onToggleLock?: () => void;
  onResetLayout?: () => void;
  hasCustomOffsets?: boolean;
  onMarqueeSelect?: (rect: { x: number; y: number; w: number; h: number }) => void;
  children: (zoom: number, pan: { x: number; y: number }) => React.ReactNode;
}

/**
 * Full-height interactive pan, zoom, marquee-select, and fit-to-screen canvas.
 * Renders SVG with overflow:visible so moved elements are never clipped out of bounds.
 */
export const InteractiveCanvas: React.FC<Props> = ({
  contentWidth = 760,
  contentHeight = 360,
  tool = 'pan',
  onToolChange,
  positionsLocked = false,
  onToggleLock,
  onResetLayout,
  hasCustomOffsets = false,
  onMarqueeSelect,
  children,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panningRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const marqueeRef = useRef<{ startX: number; startY: number; curX: number; curY: number } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const fitToScreen = useCallback(() => {
    const el = viewportRef.current;
    if (!el) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const rect = el.getBoundingClientRect();
    const pad = 40;
    const scaleX = (rect.width - pad) / Math.max(contentWidth, 260);
    const scaleY = (rect.height - pad) / Math.max(contentHeight, 220);
    const nextZoom = Math.min(1.25, Math.max(0.4, Number(Math.min(scaleX, scaleY).toFixed(2))));
    const offsetX = Math.max(16, Math.round((rect.width - contentWidth * nextZoom) / 2));
    const offsetY = Math.max(16, Math.round((rect.height - contentHeight * nextZoom) / 2));
    setZoom(nextZoom);
    setPan({ x: offsetX, y: offsetY });
  }, [contentWidth, contentHeight]);

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (
      target.closest('[data-draggable="true"]') ||
      target.closest('.canvas-controls') ||
      target.closest('.inspector-popover')
    ) {
      return;
    }

    const useMarquee = (tool === 'select' || e.shiftKey) && Boolean(onMarqueeSelect);
    if (useMarquee && viewportRef.current) {
      const rect = viewportRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      marqueeRef.current = { startX: sx, startY: sy, curX: sx, curY: sy };
      setMarqueeBox({ x: sx, y: sy, w: 0, h: 0 });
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
    if (marqueeRef.current && viewportRef.current) {
      const rect = viewportRef.current.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      marqueeRef.current.curX = cx;
      marqueeRef.current.curY = cy;
      const x = Math.min(marqueeRef.current.startX, cx);
      const y = Math.min(marqueeRef.current.startY, cy);
      const w = Math.abs(cx - marqueeRef.current.startX);
      const h = Math.abs(cy - marqueeRef.current.startY);
      setMarqueeBox({ x, y, w, h });
      return;
    }

    if (!panningRef.current) return;
    const dx = e.clientX - panningRef.current.startX;
    const dy = e.clientY - panningRef.current.startY;
    setPan({ x: panningRef.current.origX + dx, y: panningRef.current.origY + dy });
  };

  const onMouseUp = () => {
    if (marqueeRef.current && onMarqueeSelect) {
      const m = marqueeRef.current;
      const x = (Math.min(m.startX, m.curX) - pan.x) / zoom;
      const y = (Math.min(m.startY, m.curY) - pan.y) / zoom;
      const w = Math.abs(m.curX - m.startX) / zoom;
      const h = Math.abs(m.curY - m.startY) / zoom;
      if (w > 6 || h > 6) {
        onMarqueeSelect({ x, y, w, h });
      }
      marqueeRef.current = null;
      setMarqueeBox(null);
    }
    panningRef.current = null;
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    setZoom((z) => Math.min(2.2, Math.max(0.35, Number((z + delta).toFixed(2)))));
  };

  return (
    <div
      ref={viewportRef}
      className="canvas-viewport"
      style={{
        height: 'calc(100vh - 195px)',
        minHeight: 520,
        cursor: tool === 'select' ? 'crosshair' : undefined,
      }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      onWheel={onWheel}
    >
      <div className="canvas-controls">
        {onToolChange && (
          <>
            <button
              className={`btn btn-ghost ${tool === 'pan' ? 'btn-active' : ''}`}
              style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
              onClick={() => onToolChange('pan')}
              title="Pan canvas (drag background)"
            >
              <Hand size={13} strokeWidth={1.75} />
              Pan
            </button>
            <button
              className={`btn btn-ghost ${tool === 'select' ? 'btn-active' : ''}`}
              style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
              onClick={() => onToolChange('select')}
              title="Box-select multiple elements (or hold Shift + drag)"
            >
              <MousePointer2 size={13} strokeWidth={1.75} />
              Select
            </button>
            <span style={{ width: 1, height: 16, background: 'var(--border)', margin: '0 2px' }} />
          </>
        )}

        <button
          className="btn btn-ghost"
          style={{ height: 26, padding: '0 6px', fontSize: 12 }}
          onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}
          title="Zoom out"
        >
          −
        </button>
        <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)', minWidth: 36, textAlign: 'center' }}>
          {Math.round(zoom * 100)}%
        </span>
        <button
          className="btn btn-ghost"
          style={{ height: 26, padding: '0 6px', fontSize: 12 }}
          onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
          title="Zoom in"
        >
          +
        </button>
        <button
          className="btn btn-ghost"
          style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
          onClick={fitToScreen}
          title="Fit diagram to screen"
        >
          Fit
        </button>

        {onToggleLock && (
          <button
            className={`btn ${positionsLocked ? 'btn-primary' : 'btn-ghost'}`}
            style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
            onClick={onToggleLock}
            title={
              positionsLocked
                ? 'Positions fixed: objects cannot move, only values & pointers update (click to unlock)'
                : 'Fix all current object positions in place'
            }
          >
            {positionsLocked ? <Lock size={12} strokeWidth={1.75} /> : <Unlock size={12} strokeWidth={1.75} />}
            {positionsLocked ? 'Fixed' : 'Fix'}
          </button>
        )}

        {hasCustomOffsets && onResetLayout && (
          <button
            className="btn btn-ghost"
            style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
            onClick={onResetLayout}
            title="Reset moved nodes to default positions"
          >
            <RotateCcw size={12} strokeWidth={1.75} />
            Reset
          </button>
        )}
      </div>

      {/* Marquee Selection Rectangle */}
      {marqueeBox && (
        <div
          style={{
            position: 'absolute',
            left: marqueeBox.x,
            top: marqueeBox.y,
            width: marqueeBox.w,
            height: marqueeBox.h,
            border: '1px dashed var(--state-active)',
            background: 'var(--state-active-bg)',
            pointerEvents: 'none',
            zIndex: 8,
          }}
        />
      )}

      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          width: '100%',
          height: '100%',
          overflow: 'visible',
          transition: panningRef.current ? 'none' : 'transform 0.12s ease-out',
        }}
      >
        {children(zoom, pan)}
      </div>
    </div>
  );
};
