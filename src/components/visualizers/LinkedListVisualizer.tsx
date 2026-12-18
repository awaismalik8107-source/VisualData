import React from 'react';
import type { HeapBlockSnapshot, TraceStep } from '../../../shared/types';

interface Props {
  step: TraceStep;
}

interface ListNodeData {
  address: string;
  val: string;
  next: string | null;
  prev: string | null;
  freed: boolean;
  pointers: string[];
}

function extractVal(fields: Record<string, { value?: unknown }>): string {
  for (const key of ['val', 'data', 'key', 'value', 'item']) {
    if (fields[key] && fields[key].value !== undefined) return String(fields[key].value);
  }
  const firstPrim = Object.entries(fields).find(([k]) => !/next|prev|left|right/i.test(k));
  return firstPrim ? String(firstPrim[1]?.value ?? '?') : '?';
}

export const LinkedListVisualizer: React.FC<Props> = ({ step }) => {
  const topFrame = step.callStack[step.callStack.length - 1];

  // Collect all stack pointers pointing to heap nodes
  const ptrMap = new Map<string, string[]>();
  const allPtrVars: Array<{ name: string; pointsTo: string | null; dangling?: boolean }> = [];
  for (const frame of step.callStack) {
    for (const v of frame.variables) {
      if (v.value.kind === 'pointer') {
        allPtrVars.push({ name: v.name, pointsTo: v.value.pointsTo ?? null, dangling: v.value.dangling });
        if (v.value.pointsTo) {
          const list = ptrMap.get(v.value.pointsTo) || [];
          const label = frame === topFrame ? v.name : `${frame.functionName}.${v.name}`;
          if (!list.includes(label)) list.push(label);
          ptrMap.set(v.value.pointsTo, list);
        }
      }
    }
  }

  // Extract live heap nodes that have a `next` field
  const nodeByAddr = new Map<string, ListNodeData>();
  let isDoubly = false;
  for (const h of step.heap as HeapBlockSnapshot[]) {
    if (h.value?.kind === 'struct' && h.value.fields && 'next' in h.value.fields) {
      const fields = h.value.fields;
      if ('prev' in fields) isDoubly = true;
      nodeByAddr.set(h.address, {
        address: h.address,
        val: extractVal(fields),
        next: fields.next?.pointsTo ?? null,
        prev: fields.prev?.pointsTo ?? null,
        freed: h.freed,
        pointers: ptrMap.get(h.address) || [],
      });
    }
  }

  if (nodeByAddr.size === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Linked List</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No heap-allocated linked list nodes active at this step.
        </div>
      </div>
    );
  }

  // Order nodes starting from `head` (or first in-degree 0 node) following `next` pointers
  const ordered: ListNodeData[] = [];
  const visited = new Set<string>();
  const headPtr = allPtrVars.find((p) => /^head$/i.test(p.name) && p.pointsTo)?.pointsTo;

  const walkFrom = (startAddr: string | null) => {
    let cur = startAddr;
    while (cur && nodeByAddr.has(cur) && !visited.has(cur)) {
      visited.add(cur);
      const node = nodeByAddr.get(cur)!;
      ordered.push(node);
      cur = node.next;
    }
  };

  if (headPtr) walkFrom(headPtr);
  for (const addr of nodeByAddr.keys()) {
    if (!visited.has(addr)) walkFrom(addr);
  }

  const nodeW = 112;
  const nodeH = 54;
  const gap = 54;
  const padX = 28;
  const topY = 48;
  const svgW = Math.max(360, padX * 2 + ordered.length * (nodeW + gap) + 56);
  const svgH = isDoubly ? 156 : 142;

  const posByAddr = new Map<string, { x: number; y: number; idx: number }>();
  ordered.forEach((n, idx) => {
    posByAddr.set(n.address, { x: padX + idx * (nodeW + gap), y: topY, idx });
  });

  const changedSet = new Set(step.changedVariables);

  return (
    <div className="viz-section">
      <div className="viz-section-title">
        <span>{isDoubly ? 'Doubly Linked List' : 'Singly Linked List'}</span>
        <span className="mono" style={{ opacity: 0.7 }}>
          {ordered.length} node(s)
        </span>
      </div>
      <div className="viz-section-body">
        <svg width={svgW} height={svgH} style={{ display: 'block' }}>
          <defs>
            <marker id="ll-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--accent)" />
            </marker>
            <marker id="ll-arrow-prev" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--state-visited)" />
            </marker>
          </defs>

          {/* Edges */}
          {ordered.map((node) => {
            const from = posByAddr.get(node.address)!;
            const elems: React.ReactNode[] = [];

            if (node.next && posByAddr.has(node.next)) {
              const to = posByAddr.get(node.next)!;
              if (to.idx === from.idx + 1) {
                elems.push(
                  <line
                    key={`n-${node.address}`}
                    x1={from.x + nodeW}
                    y1={from.y + nodeH * 0.4}
                    x2={to.x - 4}
                    y2={to.y + nodeH * 0.4}
                    stroke="var(--accent)"
                    strokeWidth={1.8}
                    markerEnd="url(#ll-arrow)"
                  />
                );
              } else {
                // Circular or jump back edge
                const midY = from.y + nodeH + 34;
                elems.push(
                  <path
                    key={`nc-${node.address}`}
                    d={`M ${from.x + nodeW / 2} ${from.y + nodeH} Q ${(from.x + to.x) / 2} ${midY} ${to.x + nodeW / 2} ${to.y + nodeH + 3}`}
                    fill="none"
                    stroke="var(--state-modified)"
                    strokeWidth={1.8}
                    strokeDasharray="4 3"
                    markerEnd="url(#ll-arrow)"
                  />
                );
              }
            } else if (!node.next) {
              // nullptr indicator
              const nx = from.x + nodeW + 18;
              const ny = from.y + nodeH * 0.4;
              elems.push(
                <g key={`null-${node.address}`}>
                  <line x1={from.x + nodeW} y1={ny} x2={nx} y2={ny} stroke="var(--text-muted)" strokeWidth={1.5} />
                  <text x={nx + 4} y={ny + 4} fill="var(--text-muted)" fontSize="11" fontFamily="var(--font-mono)">
                    ∅
                  </text>
                </g>
              );
            }

            if (isDoubly && node.prev && posByAddr.has(node.prev)) {
              const to = posByAddr.get(node.prev)!;
              if (to.idx === from.idx - 1) {
                elems.push(
                  <line
                    key={`p-${node.address}`}
                    x1={from.x}
                    y1={from.y + nodeH * 0.72}
                    x2={to.x + nodeW + 4}
                    y2={to.y + nodeH * 0.72}
                    stroke="var(--state-visited)"
                    strokeWidth={1.5}
                    markerEnd="url(#ll-arrow-prev)"
                  />
                );
              }
            }
            return elems;
          })}

          {/* Nodes */}
          {ordered.map((node) => {
            const pos = posByAddr.get(node.address)!;
            const isPointedByChanged = node.pointers.some((p) => changedSet.has(p));
            const isHighlighted = node.pointers.length > 0;
            const stroke = isPointedByChanged
              ? 'var(--state-modified)'
              : isHighlighted
                ? 'var(--accent)'
                : 'var(--border-strong)';
            const fill = isPointedByChanged
              ? 'var(--state-modified-bg)'
              : isHighlighted
                ? 'var(--state-active-bg)'
                : 'var(--bg-panel)';

            return (
              <g key={node.address} transform={`translate(${pos.x}, ${pos.y})`}>
                {/* Pointer labels above node */}
                {node.pointers.length > 0 && (
                  <text
                    x={nodeW / 2}
                    y={-12}
                    textAnchor="middle"
                    fill="var(--accent)"
                    fontSize="11"
                    fontWeight="600"
                    fontFamily="var(--font-mono)"
                  >
                    {node.pointers.join(', ')}
                  </text>
                )}

                <rect x={0} y={0} width={nodeW} height={nodeH} rx={6} fill={fill} stroke={stroke} strokeWidth={1.6} />
                <line x1={nodeW * 0.65} y1={0} x2={nodeW * 0.65} y2={nodeH} stroke="var(--border)" />
                <text
                  x={nodeW * 0.325}
                  y={nodeH / 2 + 5}
                  textAnchor="middle"
                  fill="var(--text-primary)"
                  fontSize="14"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  {node.val}
                </text>
                <text
                  x={nodeW * 0.825}
                  y={nodeH / 2 + 4}
                  textAnchor="middle"
                  fill="var(--text-muted)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {node.next ? '→' : 'null'}
                </text>

                {/* Memory address under node */}
                <text
                  x={nodeW / 2}
                  y={nodeH + 15}
                  textAnchor="middle"
                  fill="var(--text-muted)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {node.address.slice(-6)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
