import React, { useMemo, useRef, useState } from 'react';
import type { HeapBlockSnapshot, TraceStep, TracedValue } from '../../../shared/types';
import { InteractiveCanvas } from './InteractiveCanvas';

interface Props {
  step: TraceStep;
  prevStep: TraceStep | null;
}

interface StackPtrItem {
  id: string;
  name: string;
  type: string;
  stackAddr: string;
  pointsTo: string | null;
  dangling: boolean;
  changed: boolean;
}

interface ObjectBox {
  address: string;
  className: string;
  freed: boolean;
  allocatedAtLine: number;
  freedAtLine?: number;
  fields: Array<{ name: string; value: TracedValue; isPointer: boolean; pointsTo: string | null }>;
  isNew: boolean;
}

function fmtField(v: TracedValue): string {
  if (v.kind === 'primitive') return String(v.value);
  if (v.kind === 'string') return `"${String(v.value)}"`;
  if (v.kind === 'pointer') return v.pointsTo ? v.pointsTo.slice(-6) : 'nullptr';
  if (v.kind === 'array') return `[${(v.elements || []).map((e) => String(e.value ?? '')).join(', ')}]`;
  return String(v.value ?? '…');
}

/**
 * General Textbook Object & Pointer Relationship Visualizer.
 * Separates Stack pointer variables from Heap object instances, renders class name,
 * real memory addresses, separated attribute compartments, directional pointer arrows,
 * null symbols, deleted/dangling states, and allows dragging objects freely on the canvas.
 */
export const ObjectPointerVisualizer: React.FC<Props> = ({ step, prevStep }) => {
  const [dragOffsets, setDragOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
    zoom: number;
  } | null>(null);

  const prevHeapAddrs = useMemo(() => new Set((prevStep?.heap || []).map((h) => h.address)), [prevStep]);

  const prevEdges = useMemo(() => {
    const set = new Set<string>();
    if (!prevStep) return set;
    for (const f of prevStep.callStack) {
      for (const v of f.variables) {
        if (v.value.kind === 'pointer' && v.value.pointsTo) {
          set.add(`stack:${f.id}:${v.name}->${v.value.pointsTo}`);
        }
      }
    }
    for (const h of prevStep.heap) {
      if (h.value?.kind === 'struct' && h.value.fields) {
        for (const [k, fv] of Object.entries(h.value.fields)) {
          if (fv.kind === 'pointer' && fv.pointsTo) {
            set.add(`heap:${h.address}:${k}->${fv.pointsTo}`);
          }
        }
      }
    }
    return set;
  }, [prevStep]);

  const topFrame = step.callStack[step.callStack.length - 1];

  // Collect stack pointer variables
  const stackPtrs: StackPtrItem[] = [];
  for (const frame of step.callStack) {
    for (const v of frame.variables) {
      if (v.value.kind === 'pointer') {
        const label = frame === topFrame ? v.name : `${frame.functionName}.${v.name}`;
        stackPtrs.push({
          id: `stack:${frame.id}:${v.name}`,
          name: label,
          type: v.type,
          stackAddr: v.address,
          pointsTo: v.value.pointsTo ?? null,
          dangling: Boolean(v.value.dangling),
          changed: Boolean(v.changed),
        });
      }
    }
  }

  // Build heap object boxes
  const objects: ObjectBox[] = (step.heap as HeapBlockSnapshot[]).map((h) => {
    const fields: ObjectBox['fields'] = [];
    if (h.value?.kind === 'struct' && h.value.fields) {
      for (const [fname, fval] of Object.entries(h.value.fields)) {
        fields.push({
          name: fname,
          value: fval,
          isPointer: fval.kind === 'pointer',
          pointsTo: fval.kind === 'pointer' ? (fval.pointsTo ?? null) : null,
        });
      }
    } else if (h.value) {
      fields.push({
        name: 'value',
        value: h.value,
        isPointer: h.value.kind === 'pointer',
        pointsTo: h.value.kind === 'pointer' ? (h.value.pointsTo ?? null) : null,
      });
    }

    return {
      address: h.address,
      className: h.type,
      freed: h.freed,
      allocatedAtLine: h.allocatedAtLine,
      freedAtLine: h.freedAtLine,
      fields,
      isNew: !prevHeapAddrs.has(h.address),
    };
  });

  if (objects.length === 0 && stackPtrs.length === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Objects &amp; Pointers (Stack → Heap)</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No runtime objects or pointers created yet at this step. Defining a class does not allocate an object until{' '}
          <span className="mono">new</span> or instantiation executes.
        </div>
      </div>
    );
  }

  // Layout positions: Stack column on left, Heap objects arranged cleanly in grid/chain on right
  const stackX = 24;
  const stackBoxW = 152;
  const stackBoxH = 48;
  const objW = 176;
  const headerH = 28;
  const rowH = 26;

  const stackPos = new Map<string, { x: number; y: number }>();
  stackPtrs.forEach((p, idx) => {
    stackPos.set(p.id, { x: stackX, y: 44 + idx * 66 });
  });

  const objPos = new Map<string, { x: number; y: number; h: number }>();
  objects.forEach((obj, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const off = dragOffsets[obj.address] || { dx: 0, dy: 0 };
    const h = headerH + Math.max(1, obj.fields.length) * rowH + 8;
    objPos.set(obj.address, {
      x: 248 + col * (objW + 64) + off.dx,
      y: 44 + row * 150 + off.dy,
      h,
    });
  });

  const svgW = Math.max(760, 248 + Math.min(3, Math.max(1, objects.length)) * (objW + 64) + 80);
  const svgH = Math.max(320, 90 + Math.max(stackPtrs.length * 66, Math.ceil(objects.length / 3) * 150));

  const startNodeDrag = (e: React.MouseEvent, id: string, zoom: number) => {
    e.stopPropagation();
    const cur = dragOffsets[id] || { dx: 0, dy: 0 };
    dragRef.current = {
      id,
      startX: e.clientX,
      startY: e.clientY,
      origDx: cur.dx,
      origDy: cur.dy,
      zoom,
    };

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = (ev.clientX - dragRef.current.startX) / dragRef.current.zoom;
      const dy = (ev.clientY - dragRef.current.startY) / dragRef.current.zoom;
      const targetId = dragRef.current.id;
      const nextDx = dragRef.current.origDx + dx;
      const nextDy = dragRef.current.origDy + dy;
      setDragOffsets((prev) => ({ ...prev, [targetId]: { dx: nextDx, dy: nextDy } }));
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="viz-section">
      <div className="viz-section-title">
        <span>Objects &amp; Pointer Graph (Drag nodes · Ctrl+Wheel zoom · Drag background to pan)</span>
        <span className="mono" style={{ opacity: 0.75 }}>
          {stackPtrs.length} ptr(s) · {objects.filter((o) => !o.freed).length} live object(s)
        </span>
      </div>
      <div style={{ padding: 8 }}>
        <InteractiveCanvas height={Math.min(440, Math.max(300, svgH))}>
          {(zoom) => (
            <svg width={svgW} height={svgH} style={{ display: 'block' }}>
              <defs>
                <marker id="mono-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text-primary)" />
                </marker>
                <marker id="mono-arrow-err" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--state-error)" />
                </marker>
              </defs>

              {/* Column Headers */}
              <text x={stackX} y={24} fill="var(--text-muted)" fontSize="10" fontWeight="600" fontFamily="var(--font-mono)">
                STACK POINTERS
              </text>
              <line x1={212} y1={14} x2={212} y2={svgH - 14} stroke="var(--border)" strokeDasharray="3 3" />
              <text x={248} y={24} fill="var(--text-muted)" fontSize="10" fontWeight="600" fontFamily="var(--font-mono)">
                HEAP OBJECTS (DRAGGABLE)
              </text>

              {/* Stack Pointer Boxes & Arrows to Heap */}
              {stackPtrs.map((ptr) => {
                const pos = stackPos.get(ptr.id)!;
                const target = ptr.pointsTo ? objPos.get(ptr.pointsTo) : undefined;
                const edgeKey = `${ptr.id}->${ptr.pointsTo}`;
                const isNewEdge = Boolean(ptr.pointsTo) && !prevEdges.has(edgeKey);

                return (
                  <g key={ptr.id}>
                    <g transform={`translate(${pos.x}, ${pos.y})`}>
                      <rect
                        width={stackBoxW}
                        height={stackBoxH}
                        rx={3}
                        fill={ptr.dangling ? 'var(--state-error-bg)' : ptr.changed ? 'var(--state-modified-bg)' : 'var(--bg-surface)'}
                        stroke={ptr.dangling ? 'var(--state-error)' : ptr.changed ? 'var(--text-primary)' : 'var(--border-strong)'}
                        strokeWidth={ptr.changed ? 1.8 : 1.2}
                      />
                      <text x={8} y={18} fill="var(--text-primary)" fontSize="12" fontWeight="600" fontFamily="var(--font-mono)">
                        {ptr.name}
                      </text>
                      <text x={stackBoxW - 8} y={18} textAnchor="end" fill="var(--text-muted)" fontSize="9" fontFamily="var(--font-mono)">
                        {ptr.type}
                      </text>
                      <text
                        x={8}
                        y={36}
                        fill={ptr.dangling ? 'var(--state-error)' : 'var(--text-secondary)'}
                        fontSize="10"
                        fontFamily="var(--font-mono)"
                      >
                        {ptr.pointsTo ? `${ptr.pointsTo.slice(-6)}${ptr.dangling ? ' !' : ''}` : 'nullptr ⊥'}
                      </text>
                      <text x={stackBoxW - 8} y={36} textAnchor="end" fill="var(--text-muted)" fontSize="9" fontFamily="var(--font-mono)">
                        @{ptr.stackAddr.slice(-5)}
                      </text>
                    </g>

                    {target && (
                      <path
                        className={isNewEdge ? 'ct-edge-new' : undefined}
                        d={`M ${pos.x + stackBoxW} ${pos.y + stackBoxH / 2} C ${pos.x + stackBoxW + 46} ${pos.y + stackBoxH / 2}, ${target.x - 46} ${target.y + headerH / 2}, ${target.x - 4} ${target.y + headerH / 2}`}
                        fill="none"
                        stroke={ptr.dangling ? 'var(--state-error)' : 'var(--text-primary)'}
                        strokeWidth={1.5}
                        strokeDasharray={ptr.dangling ? '4 3' : undefined}
                        markerEnd={ptr.dangling ? 'url(#mono-arrow-err)' : 'url(#mono-arrow)'}
                      />
                    )}
                  </g>
                );
              })}

              {/* Heap Object-to-Object Pointer Arrows */}
              {objects.map((obj) => {
                const from = objPos.get(obj.address)!;
                return obj.fields.map((field, fIdx) => {
                  if (!field.isPointer || !field.pointsTo) return null;
                  const to = objPos.get(field.pointsTo);
                  if (!to) return null;
                  const edgeKey = `heap:${obj.address}:${field.name}->${field.pointsTo}`;
                  const isNewEdge = !prevEdges.has(edgeKey);
                  const startX = from.x + objW;
                  const startY = from.y + headerH + fIdx * rowH + rowH / 2;
                  const endX = to.x - 4;
                  const endY = to.y + headerH / 2;
                  const selfLoop = obj.address === field.pointsTo;

                  const d = selfLoop
                    ? `M ${startX} ${startY} C ${startX + 45} ${startY - 35}, ${from.x + objW / 2} ${from.y - 42}, ${from.x + objW / 2} ${from.y - 4}`
                    : endX >= startX
                      ? `M ${startX} ${startY} C ${startX + 34} ${startY}, ${endX - 34} ${endY}, ${endX} ${endY}`
                      : `M ${startX} ${startY} C ${startX + 42} ${startY + 56}, ${endX - 42} ${endY + 56}, ${endX} ${endY}`;

                  return (
                    <path
                      key={edgeKey}
                      className={isNewEdge ? 'ct-edge-new' : undefined}
                      d={d}
                      fill="none"
                      stroke="var(--text-primary)"
                      strokeWidth={1.6}
                      markerEnd="url(#mono-arrow)"
                    />
                  );
                });
              })}

              {/* Heap Object Boxes (Textbook Compartments) */}
              {objects.map((obj) => {
                const pos = objPos.get(obj.address)!;
                return (
                  <g
                    key={obj.address}
                    data-draggable="true"
                    className={obj.isNew ? 'ct-node-new' : undefined}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    style={{ cursor: 'move', opacity: obj.freed ? 0.48 : 1 }}
                    onMouseDown={(e) => startNodeDrag(e, obj.address, zoom)}
                  >
                    <rect
                      width={objW}
                      height={pos.h}
                      rx={3}
                      fill="var(--bg-surface)"
                      stroke={obj.freed ? 'var(--state-error)' : 'var(--border-strong)'}
                      strokeWidth={1.4}
                      strokeDasharray={obj.freed ? '4 3' : undefined}
                    />
                    {/* Class Name + Address Header */}
                    <rect width={objW} height={headerH} rx={2} fill="var(--bg-elevated)" />
                    <line x1={0} y1={headerH} x2={objW} y2={headerH} stroke="var(--border-strong)" />
                    <text x={8} y={18} fill="var(--text-primary)" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)">
                      {obj.className}
                    </text>
                    <text x={objW - 8} y={18} textAnchor="end" fill="var(--text-muted)" fontSize="9.5" fontFamily="var(--font-mono)">
                      {obj.freed ? 'FREED' : obj.address.slice(-6)}
                    </text>

                    {/* Attribute Compartments */}
                    {obj.fields.map((field, fIdx) => {
                      const y = headerH + fIdx * rowH;
                      return (
                        <g key={field.name}>
                          {fIdx > 0 && <line x1={0} y1={y} x2={objW} y2={y} stroke="var(--border)" />}
                          <line x1={objW * 0.45} y1={y} x2={objW * 0.45} y2={y + rowH} stroke="var(--border)" />
                          <text x={8} y={y + 17} fill="var(--text-secondary)" fontSize="11" fontFamily="var(--font-mono)">
                            {field.name}
                          </text>
                          <text
                            x={objW * 0.45 + 8}
                            y={y + 17}
                            fill={field.isPointer && !field.pointsTo ? 'var(--text-muted)' : 'var(--text-primary)'}
                            fontSize="11"
                            fontWeight="600"
                            fontFamily="var(--font-mono)"
                          >
                            {field.isPointer && !field.pointsTo ? 'nullptr ⊥' : fmtField(field.value)}
                          </text>
                          {field.isPointer && field.pointsTo && (
                            <circle cx={objW - 7} cy={y + rowH / 2} r={3} fill="var(--text-primary)" />
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </svg>
          )}
        </InteractiveCanvas>
      </div>
    </div>
  );
};
