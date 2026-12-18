import React, { useMemo, useRef, useState } from 'react';
import type { HeapBlockSnapshot, LabelDisplayMode, TraceStep, TracedValue } from '../../../shared/types';
import { InteractiveCanvas, type CanvasTool } from './InteractiveCanvas';

interface Props {
  step: TraceStep;
  prevStep: TraceStep | null;
  labelMode?: LabelDisplayMode;
  pinnedPositions: Record<string, { x: number; y: number }>;
  onPinnedPositionsChange: React.Dispatch<React.SetStateAction<Record<string, { x: number; y: number }>>>;
  positionsLocked: boolean;
  onPositionsLockedChange: (locked: boolean) => void;
}

interface PointerRef {
  name: string;
  type: string;
  stackAddr: string;
  pointsTo: string | null;
  dangling: boolean;
  changed: boolean;
}

interface DiagramObject {
  address: string;
  stableKey: string;
  className: string;
  freed: boolean;
  allocatedAtLine: number;
  freedAtLine?: number;
  isLinkedNode: boolean;
  isDoubly: boolean;
  dataVal: string;
  originLabel?: string;
  nextAddr: string | null;
  prevAddr: string | null;
  extraFields: Array<{ name: string; value: TracedValue; isPointer: boolean; pointsTo: string | null }>;
  allFields: Array<{ name: string; value: TracedValue; isPointer: boolean; pointsTo: string | null }>;
  pointers: PointerRef[];
  isNew: boolean;
}

function fmtCompact(v: TracedValue): string {
  if (v.kind === 'primitive') return String(v.value);
  if (v.kind === 'string') return `"${String(v.value)}"`;
  if (v.kind === 'pointer') return v.pointsTo ? '•' : 'NULL';
  if (v.kind === 'array') return `[${(v.elements || []).map((e) => String(e.value ?? '')).join(', ')}]`;
  return String(v.value ?? '…');
}

function fmtDetailed(v: TracedValue): string {
  if (v.kind === 'pointer') return v.pointsTo ? v.pointsTo : 'nullptr';
  return fmtCompact(v);
}

/**
 * Clean Textbook Linked List & General Object Visualizer.
 * - Linked list nodes render with clean separated compartments ([ data | next ]) and NULL terminator.
 * - Multiple pointers targeting the same object point to that single object (zero duplicates).
 * - Technical metadata (hex addresses, allocation line, raw fields) appears cleanly on hover/click.
 * - Ordinary deleted nodes appear calmly as silver dashed outlines, never as red errors.
 */
export const ObjectPointerVisualizer: React.FC<Props> = ({
  step,
  prevStep,
  labelMode = 'combined',
  pinnedPositions,
  onPinnedPositionsChange,
  positionsLocked,
  onPositionsLockedChange,
}) => {
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [canvasTool, setCanvasTool] = useState<CanvasTool>('pan');
  const [inspectedAddr, setInspectedAddr] = useState<string | null>(null);
  const dragRef = useRef<{
    keys: string[];
    startX: number;
    startY: number;
    origCoords: Record<string, { x: number; y: number }>;
    zoom: number;
  } | null>(null);

  const prevHeapAddrs = useMemo(() => new Set((prevStep?.heap || []).map((h) => h.address)), [prevStep]);

  const prevEdges = useMemo(() => {
    const set = new Set<string>();
    if (!prevStep) return set;
    for (const h of prevStep.heap) {
      if (h.value?.kind === 'struct' && h.value.fields) {
        for (const [k, fv] of Object.entries(h.value.fields)) {
          if (fv.kind === 'pointer' && fv.pointsTo) {
            set.add(`${h.address}:${k}->${fv.pointsTo}`);
          }
        }
      }
    }
    return set;
  }, [prevStep]);

  const topFrame = step.callStack[step.callStack.length - 1];

  // Collect stack pointer variables (active frame prioritized)
  const allPointers: PointerRef[] = [];
  const ptrsByTarget = new Map<string, PointerRef[]>();
  const nullPointers: PointerRef[] = [];

  for (const frame of step.callStack) {
    for (const v of frame.variables) {
      if (v.value.kind === 'pointer') {
        const label = frame === topFrame ? v.name : `${frame.functionName}.${v.name}`;
        const ref: PointerRef = {
          name: label,
          type: v.type,
          stackAddr: v.address,
          pointsTo: v.value.pointsTo ?? null,
          dangling: Boolean(v.value.dangling),
          changed: Boolean(v.changed),
        };
        allPointers.push(ref);
        if (ref.pointsTo) {
          const list = ptrsByTarget.get(ref.pointsTo) || [];
          list.push(ref);
          ptrsByTarget.set(ref.pointsTo, list);
        } else {
          nullPointers.push(ref);
        }
      }
    }
  }

  // Build unique runtime objects with stable creation-order keys (preserved across steps & re-runs)
  const classCounters = new Map<string, number>();
  const rawObjects: DiagramObject[] = (step.heap as HeapBlockSnapshot[]).map((h) => {
    const seq = classCounters.get(h.type) || 0;
    classCounters.set(h.type, seq + 1);
    const stableKey = `${h.type}#${seq}`;

    const allFields: DiagramObject['allFields'] = [];
    if (h.value?.kind === 'struct' && h.value.fields) {
      for (const [k, fv] of Object.entries(h.value.fields)) {
        allFields.push({
          name: k,
          value: fv,
          isPointer: fv.kind === 'pointer',
          pointsTo: fv.kind === 'pointer' ? (fv.pointsTo ?? null) : null,
        });
      }
    } else if (h.value) {
      allFields.push({
        name: 'value',
        value: h.value,
        isPointer: h.value.kind === 'pointer',
        pointsTo: h.value.kind === 'pointer' ? (h.value.pointsTo ?? null) : null,
      });
    }

    const nextField = allFields.find((f) => f.name.toLowerCase() === 'next' && f.isPointer);
    const prevField = allFields.find((f) => f.name.toLowerCase() === 'prev' && f.isPointer);
    const dataField =
      allFields.find((f) => /^(data|val|value|key|item)$/i.test(f.name)) ||
      allFields.find((f) => !f.isPointer);

    const isLinkedNode = Boolean(nextField);
    const extraFields = allFields.filter(
      (f) => f !== nextField && f !== prevField && f !== dataField
    );

    return {
      address: h.address,
      stableKey,
      className: h.type,
      freed: h.freed,
      allocatedAtLine: h.allocatedAtLine,
      freedAtLine: h.freedAtLine,
      isLinkedNode,
      isDoubly: Boolean(prevField),
      dataVal: dataField ? fmtCompact(dataField.value) : '—',
      originLabel: h.originLabel,
      nextAddr: nextField?.pointsTo ?? null,
      prevAddr: prevField?.pointsTo ?? null,
      extraFields,
      allFields,
      pointers: ptrsByTarget.get(h.address) || [],
      isNew: !prevHeapAddrs.has(h.address),
    };
  });

  // Order linked list chains naturally starting from `head`, then remaining objects
  const byAddr = new Map(rawObjects.map((o) => [o.address, o]));
  const ordered: DiagramObject[] = [];
  const visited = new Set<string>();
  const headPtr = allPointers.find((p) => /^head$/i.test(p.name) && p.pointsTo)?.pointsTo;

  const walk = (addr: string | null) => {
    let cur = addr;
    while (cur && byAddr.has(cur) && !visited.has(cur)) {
      visited.add(cur);
      const obj = byAddr.get(cur)!;
      ordered.push(obj);
      cur = obj.nextAddr;
    }
  };

  if (headPtr) walk(headPtr);
  for (const obj of rawObjects) {
    if (!visited.has(obj.address)) walk(obj.address);
  }

  if (ordered.length === 0 && nullPointers.length === 0) {
    return (
      <div
        style={{
          height: 360,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-muted)',
          gap: 6,
          border: '1px solid var(--border)',
          borderRadius: 3,
          background: 'var(--bg-panel)',
        }}
      >
        <div style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 500 }}>
          No runtime objects yet at this line
        </div>
        <div style={{ fontSize: 12 }}>
          Allocate an object (e.g. <span className="mono">Node* head = new Node(10);</span>) to see it appear here.
        </div>
      </div>
    );
  }

  // Compute clean textbook layout coordinates
  const nodeW = 128;
  const nodeH = 54;
  const gapX = 76;
  const padX = 48;
  const baseY = 104;

  const posMap = new Map<string, { x: number; y: number; w: number; h: number }>();
  ordered.forEach((obj, idx) => {
    const w = obj.isLinkedNode ? (obj.isDoubly ? 152 : nodeW) : 164;
    const h = obj.isLinkedNode
      ? nodeH + obj.extraFields.length * 22
      : 28 + Math.max(1, obj.allFields.length) * 24 + 6;
    const pinned = pinnedPositions[obj.stableKey];
    posMap.set(obj.address, {
      x: pinned ? pinned.x : padX + idx * (w + gapX),
      y: pinned ? pinned.y : baseY,
      w,
      h,
    });
  });

  const contentW = Math.max(960, padX * 2 + ordered.length * (nodeW + gapX) + 180);
  const contentH = Math.max(520, baseY + 260 + (nullPointers.length > 0 ? 60 : 0));

  const handleMarqueeSelect = (rect: { x: number; y: number; w: number; h: number }) => {
    const next = new Set<string>();
    let firstAddr: string | null = null;
    for (const obj of ordered) {
      const pos = posMap.get(obj.address)!;
      const overlaps =
        pos.x < rect.x + rect.w &&
        pos.x + pos.w > rect.x &&
        pos.y < rect.y + rect.h &&
        pos.y + pos.h > rect.y;
      if (overlaps) {
        next.add(obj.stableKey);
        if (!firstAddr) firstAddr = obj.address;
      }
    }
    setSelectedKeys(next);
    if (next.size === 1 && firstAddr) {
      setInspectedAddr(firstAddr);
    }
  };

  const handleToggleLock = () => {
    if (!positionsLocked) {
      // Snapshot ALL currently visible objects' exact (x, y) coordinates so nothing can move them!
      const snapshot: Record<string, { x: number; y: number }> = { ...pinnedPositions };
      for (const obj of ordered) {
        const pos = posMap.get(obj.address);
        if (pos) {
          snapshot[obj.stableKey] = { x: Math.round(pos.x), y: Math.round(pos.y) };
        }
      }
      onPinnedPositionsChange(snapshot);
      onPositionsLockedChange(true);
    } else {
      onPositionsLockedChange(false);
    }
  };

  const startDrag = (e: React.MouseEvent, obj: DiagramObject, zoom: number) => {
    e.stopPropagation();
    // When Fixed/Locked, objects cannot be moved — only inspected and updated by code execution!
    if (positionsLocked) return;
    const key = obj.stableKey;

    let activeKeys: string[];
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const next = new Set(selectedKeys);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setSelectedKeys(next);
      activeKeys = Array.from(next);
      if (activeKeys.length === 0) return;
    } else if (selectedKeys.has(key) && selectedKeys.size > 1) {
      activeKeys = Array.from(selectedKeys);
    } else {
      setSelectedKeys(new Set([key]));
      activeKeys = [key];
    }

    const origCoords: Record<string, { x: number; y: number }> = {};
    for (const k of activeKeys) {
      const targetObj = ordered.find((o) => o.stableKey === k);
      const curPos = targetObj ? posMap.get(targetObj.address) : undefined;
      origCoords[k] = pinnedPositions[k]
        ? { ...pinnedPositions[k] }
        : { x: curPos?.x ?? padX, y: curPos?.y ?? baseY };
    }

    dragRef.current = {
      keys: activeKeys,
      startX: e.clientX,
      startY: e.clientY,
      origCoords,
      zoom,
    };

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = (ev.clientX - dragRef.current.startX) / dragRef.current.zoom;
      const dy = (ev.clientY - dragRef.current.startY) / dragRef.current.zoom;
      const { keys, origCoords: orig } = dragRef.current;
      onPinnedPositionsChange((prev) => {
        const next = { ...prev };
        for (const k of keys) {
          next[k] = { x: Math.round(orig[k].x + dx), y: Math.round(orig[k].y + dy) };
        }
        return next;
      });
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const inspectedObj = inspectedAddr ? byAddr.get(inspectedAddr) || null : null;

  return (
    <div style={{ position: 'relative' }}>
      <InteractiveCanvas
        contentWidth={contentW}
        contentHeight={contentH}
        tool={canvasTool}
        onToolChange={setCanvasTool}
        positionsLocked={positionsLocked}
        onToggleLock={handleToggleLock}
        onMarqueeSelect={handleMarqueeSelect}
        hasCustomOffsets={Object.keys(pinnedPositions).length > 0 || positionsLocked}
        onResetLayout={() => {
          onPositionsLockedChange(false);
          onPinnedPositionsChange({});
          setSelectedKeys(new Set());
        }}
      >
        {(zoom) => (
          <svg width={contentW} height={contentH} style={{ display: 'block', overflow: 'visible' }}>
            <defs>
              <marker id="tb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text-primary)" />
              </marker>
              <marker id="tb-arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text-muted)" />
              </marker>
            </defs>

            {/* Object-to-Object Directional Pointer Arrows */}
            {ordered.map((obj) => {
              const from = posMap.get(obj.address)!;
              const edges: React.ReactNode[] = [];

              if (obj.isLinkedNode) {
                if (obj.nextAddr && posMap.has(obj.nextAddr)) {
                  const to = posMap.get(obj.nextAddr)!;
                  const edgeKey = `${obj.address}:next->${obj.nextAddr}`;
                  const isNewEdge = !prevEdges.has(edgeKey);
                  const sx = from.x + from.w - 16;
                  const sy = from.y + nodeH / 2;
                  const ex = to.x - 4;
                  const ey = to.y + nodeH / 2;
                  const isBackEdge = ex < sx - 10;

                  const d = isBackEdge
                    ? `M ${sx} ${sy + 10} C ${sx + 36} ${sy + 72}, ${ex - 36} ${ey + 72}, ${ex} ${ey + 10}`
                    : `M ${sx} ${sy} C ${sx + 28} ${sy}, ${ex - 28} ${ey}, ${ex} ${ey}`;

                  edges.push(
                    <path
                      key={edgeKey}
                      className={isNewEdge ? 'ct-edge-new' : undefined}
                      d={d}
                      fill="none"
                      stroke="var(--text-primary)"
                      strokeWidth={1.6}
                      markerEnd="url(#tb-arrow)"
                    />
                  );
                } else if (!obj.freed) {
                  // Textbook NULL terminator
                  const sx = from.x + from.w - 14;
                  const sy = from.y + nodeH / 2;
                  edges.push(
                    <g key={`null-${obj.address}`}>
                      <line x1={sx} y1={sy} x2={sx + 30} y2={sy} stroke="var(--text-muted)" strokeWidth={1.4} markerEnd="url(#tb-arrow-muted)" />
                      <text x={sx + 38} y={sy + 4} fill="var(--text-muted)" fontSize="11" fontWeight="600" fontFamily="var(--font-mono)">
                        NULL
                      </text>
                    </g>
                  );
                }

                if (obj.isDoubly && obj.prevAddr && posMap.has(obj.prevAddr)) {
                  const to = posMap.get(obj.prevAddr)!;
                  const sx = from.x + 14;
                  const sy = from.y + nodeH - 12;
                  const ex = to.x + to.w + 4;
                  const ey = to.y + nodeH - 12;
                  edges.push(
                    <path
                      key={`${obj.address}:prev->${obj.prevAddr}`}
                      d={`M ${sx} ${sy} C ${sx - 24} ${sy + 18}, ${ex + 24} ${ey + 18}, ${ex} ${ey}`}
                      fill="none"
                      stroke="var(--text-muted)"
                      strokeWidth={1.3}
                      markerEnd="url(#tb-arrow-muted)"
                    />
                  );
                }
              } else {
                // General class pointer fields
                obj.allFields.forEach((f, fIdx) => {
                  if (!f.isPointer || !f.pointsTo || !posMap.has(f.pointsTo)) return;
                  const to = posMap.get(f.pointsTo)!;
                  const sx = from.x + from.w;
                  const sy = from.y + 28 + fIdx * 24 + 12;
                  const ex = to.x - 4;
                  const ey = to.y + 18;
                  edges.push(
                    <path
                      key={`${obj.address}:${f.name}->${f.pointsTo}`}
                      d={`M ${sx} ${sy} C ${sx + 30} ${sy}, ${ex - 30} ${ey}, ${ex} ${ey}`}
                      fill="none"
                      stroke="var(--text-primary)"
                      strokeWidth={1.5}
                      markerEnd="url(#tb-arrow)"
                    />
                  );
                });
              }

              return edges;
            })}

            {/* Textbook Nodes & Pointer Labels Above */}
            {ordered.map((obj) => {
              const pos = posMap.get(obj.address)!;
              const isSelected = selectedKeys.has(obj.stableKey) || inspectedAddr === obj.address;
              const isMultiSelected = selectedKeys.has(obj.stableKey);

              return (
                <g
                  key={obj.stableKey}
                  data-draggable="true"
                  className={obj.isNew ? 'ct-node-new' : undefined}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  style={{ cursor: positionsLocked ? 'pointer' : 'move', opacity: obj.freed ? 0.45 : 1 }}
                  onMouseDown={(e) => startDrag(e, obj, zoom)}
                  onMouseEnter={() => setInspectedAddr(obj.address)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setInspectedAddr((cur) => (cur === obj.address ? null : obj.address));
                  }}
                >
                  {/* Stack Pointer Labels pointing cleanly down to this single object */}
                  {obj.pointers.map((ptr, pIdx) => {
                    const spread = (pIdx - (obj.pointers.length - 1) / 2) * 58;
                    const px = pos.w / 2 + spread;
                    return (
                      <g key={ptr.name}>
                        <text
                          x={px}
                          y={-34}
                          textAnchor="middle"
                          fill={ptr.dangling ? 'var(--state-error)' : 'var(--text-primary)'}
                          fontSize="12"
                          fontWeight="600"
                          fontFamily="var(--font-mono)"
                        >
                          {ptr.name}
                        </text>
                        <line
                          x1={px}
                          y1={-28}
                          x2={pos.w / 2 + spread * 0.35}
                          y2={-4}
                          stroke={ptr.dangling ? 'var(--state-error)' : 'var(--text-primary)'}
                          strokeWidth={1.5}
                          strokeDasharray={ptr.dangling ? '3 2' : undefined}
                          markerEnd="url(#tb-arrow)"
                        />
                      </g>
                    );
                  })}

                  {obj.isLinkedNode ? (
                    <>
                      {/* Textbook Linked List Node: [ data | next ] */}
                      <rect
                        width={pos.w}
                        height={pos.h}
                        rx={3}
                        fill={isMultiSelected ? 'var(--state-active-bg)' : 'var(--bg-surface)'}
                        stroke={isMultiSelected ? 'var(--state-active)' : isSelected ? 'var(--text-primary)' : 'var(--border-strong)'}
                        strokeWidth={isMultiSelected || isSelected ? 2 : 1.4}
                        strokeDasharray={obj.freed ? '4 3' : undefined}
                      />

                      {obj.isDoubly && (
                        <>
                          <line x1={32} y1={0} x2={32} y2={nodeH} stroke="var(--border-strong)" />
                          <circle cx={16} cy={nodeH / 2} r={3} fill={obj.prevAddr ? 'var(--text-primary)' : 'none'} stroke="var(--text-muted)" />
                        </>
                      )}

                      {/* Data / Next divider */}
                      <line x1={pos.w - 36} y1={0} x2={pos.w - 36} y2={nodeH} stroke="var(--border-strong)" />

                      {/* Prominent Data Value (respects Value / Variable / Combined mode) */}
                      <text
                        x={obj.isDoubly ? (32 + (pos.w - 36)) / 2 : (pos.w - 36) / 2}
                        y={nodeH / 2 + 5}
                        textAnchor="middle"
                        fill="var(--text-primary)"
                        fontSize={obj.originLabel && labelMode === 'combined' ? '13' : '17'}
                        fontWeight="600"
                        fontFamily="var(--font-mono)"
                      >
                        {labelMode === 'variable'
                          ? obj.originLabel || 'data'
                          : labelMode === 'combined' && obj.originLabel
                            ? `${obj.originLabel} = ${obj.dataVal}`
                            : obj.dataVal}
                      </text>

                      {/* Next Pointer Compartment Dot */}
                      {obj.nextAddr ? (
                        <circle cx={pos.w - 18} cy={nodeH / 2} r={3.5} fill="var(--text-primary)" />
                      ) : (
                        <line x1={pos.w - 26} y1={nodeH - 14} x2={pos.w - 10} y2={14} stroke="var(--text-muted)" strokeWidth={1.2} />
                      )}

                      {/* Extra class attributes if defined */}
                      {obj.extraFields.map((ef, eIdx) => {
                        const y = nodeH + eIdx * 22;
                        return (
                          <g key={ef.name}>
                            <line x1={0} y1={y} x2={pos.w} y2={y} stroke="var(--border)" />
                            <text x={8} y={y + 15} fill="var(--text-muted)" fontSize="10" fontFamily="var(--font-mono)">
                              {ef.name}: {fmtCompact(ef.value)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Subtle class caption below */}
                      <text x={pos.w / 2} y={pos.h + 15} textAnchor="middle" fill="var(--text-muted)" fontSize="10" fontFamily="var(--font-mono)">
                        {obj.freed ? `${obj.className} (deleted)` : obj.className}
                      </text>
                    </>
                  ) : (
                    <>
                      {/* General Textbook Class Instance */}
                      <rect
                        width={pos.w}
                        height={pos.h}
                        rx={3}
                        fill="var(--bg-surface)"
                        stroke={isSelected ? 'var(--text-primary)' : 'var(--border-strong)'}
                        strokeWidth={isSelected ? 2 : 1.4}
                        strokeDasharray={obj.freed ? '4 3' : undefined}
                      />
                      <rect width={pos.w} height={26} rx={2} fill="var(--bg-elevated)" />
                      <line x1={0} y1={26} x2={pos.w} y2={26} stroke="var(--border-strong)" />
                      <text x={pos.w / 2} y={17} textAnchor="middle" fill="var(--text-primary)" fontSize="11" fontWeight="600" fontFamily="var(--font-mono)">
                        {obj.freed ? `${obj.className} (deleted)` : obj.className}
                      </text>
                      {obj.allFields.map((f, fIdx) => {
                        const y = 26 + fIdx * 24;
                        return (
                          <g key={f.name}>
                            {fIdx > 0 && <line x1={0} y1={y} x2={pos.w} y2={y} stroke="var(--border)" />}
                            <text x={8} y={y + 16} fill="var(--text-secondary)" fontSize="11" fontFamily="var(--font-mono)">
                              {f.name}
                            </text>
                            <text x={pos.w - 8} y={y + 16} textAnchor="end" fill="var(--text-primary)" fontSize="11" fontWeight="600" fontFamily="var(--font-mono)">
                              {fmtCompact(f.value)}
                            </text>
                          </g>
                        );
                      })}
                    </>
                  )}
                </g>
              );
            })}

            {/* Null Pointers Row (e.g. `Node* head = nullptr;`) */}
            {nullPointers.length > 0 && (
              <g transform={`translate(${padX}, ${baseY + 106})`}>
                {nullPointers.map((np, idx) => (
                  <g key={np.name} transform={`translate(${idx * 140}, 0)`}>
                    <text x={0} y={14} fill="var(--text-primary)" fontSize="12" fontWeight="600" fontFamily="var(--font-mono)">
                      {np.name}
                    </text>
                    <line x1={np.name.length * 8 + 8} y1={10} x2={np.name.length * 8 + 34} y2={10} stroke="var(--text-muted)" strokeWidth={1.3} markerEnd="url(#tb-arrow-muted)" />
                    <text x={np.name.length * 8 + 42} y={14} fill="var(--text-muted)" fontSize="11" fontFamily="var(--font-mono)">
                      NULL
                    </text>
                  </g>
                ))}
              </g>
            )}
          </svg>
        )}
      </InteractiveCanvas>

      {/* Enhanced Unobtrusive Object Inspector (shown on hover/click) */}
      {inspectedObj && (
        <div
          className="inspector-popover"
          style={{
            position: 'absolute',
            bottom: 12,
            left: 12,
            background: 'var(--bg-panel)',
            border: '1px solid var(--border-strong)',
            borderRadius: 8,
            padding: '10px 12px',
            fontSize: 12,
            minWidth: 240,
            maxWidth: 310,
            boxShadow: 'var(--shadow-popover)',
            zIndex: 6,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 10 }}>
            <span style={{ fontWeight: 600 }}>{inspectedObj.className}</span>
            <span
              style={{
                fontSize: 10.5,
                padding: '1px 6px',
                borderRadius: 4,
                background: 'var(--bg-elevated)',
                color: 'var(--text-secondary)',
              }}
            >
              Heap
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginBottom: 6 }}>
            {inspectedObj.allFields.map((f) => (
              <div
                key={f.name}
                className="mono"
                style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 11.5 }}
              >
                <span style={{ color: 'var(--text-secondary)' }}>
                  {f.name} <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>({f.value.type})</span>
                </span>
                <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{fmtDetailed(f.value)}</span>
              </div>
            ))}
          </div>

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: 'var(--text-muted)' }}>
            <div className="mono">
              Address: {inspectedObj.address.startsWith('0x') ? inspectedObj.address : `sym:${inspectedObj.address}`}
            </div>
            <div>
              {inspectedObj.freed
                ? `Allocated line ${inspectedObj.allocatedAtLine} · Deleted line ${inspectedObj.freedAtLine}`
                : `Allocated at line ${inspectedObj.allocatedAtLine}`}
            </div>
            <div>
              Incoming refs: {inspectedObj.pointers.length > 0 ? inspectedObj.pointers.map((p) => p.name).join(', ') : 'none'}
            </div>
            <div>
              Outgoing refs:{' '}
              {inspectedObj.allFields
                .filter((f) => f.isPointer && f.pointsTo)
                .map((f) => `${f.name}→${f.pointsTo!.slice(-6)}`)
                .join(', ') || 'none'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
