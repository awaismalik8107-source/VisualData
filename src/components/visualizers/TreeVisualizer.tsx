import React from 'react';
import type { HeapBlockSnapshot, TraceStep } from '../../../shared/types';

interface Props {
  step: TraceStep;
}

interface TreeNodeInfo {
  id: string;
  label: string;
  sublabel?: string;
  left: string | null;
  right: string | null;
  pointers: string[];
}

interface PlacedNode {
  id: string;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  pointers: string[];
  left?: string | null;
  right?: string | null;
}

function getValField(fields: Record<string, { value?: unknown }>): string {
  for (const k of ['val', 'key', 'data', 'value']) {
    if (fields[k] && fields[k].value !== undefined) return String(fields[k].value);
  }
  return '?';
}

export const TreeVisualizer: React.FC<Props> = ({ step }) => {
  const topFrame = step.callStack[step.callStack.length - 1];

  // Map heap addresses to stack pointer names
  const ptrMap = new Map<string, string[]>();
  let rootAddr: string | null = null;
  for (const frame of step.callStack) {
    for (const v of frame.variables) {
      if (v.value.kind === 'pointer' && v.value.pointsTo) {
        const list = ptrMap.get(v.value.pointsTo) || [];
        const label = frame === topFrame ? v.name : `${frame.functionName}.${v.name}`;
        if (!list.includes(label)) list.push(label);
        ptrMap.set(v.value.pointsTo, list);
        if (!rootAddr && /^root$/i.test(v.name)) rootAddr = v.value.pointsTo;
      }
    }
  }

  // Extract pointer-based tree nodes from heap
  const nodeMap = new Map<string, TreeNodeInfo>();
  const childAddrs = new Set<string>();
  for (const h of step.heap as HeapBlockSnapshot[]) {
    if (!h.freed && h.value?.kind === 'struct' && h.value.fields && 'left' in h.value.fields && 'right' in h.value.fields) {
      const f = h.value.fields;
      const left = f.left?.pointsTo ?? null;
      const right = f.right?.pointsTo ?? null;
      if (left) childAddrs.add(left);
      if (right) childAddrs.add(right);
      const heightStr = f.height && f.height.value !== undefined ? `h=${f.height.value}` : undefined;
      nodeMap.set(h.address, {
        id: h.address,
        label: getValField(f),
        sublabel: heightStr,
        left,
        right,
        pointers: ptrMap.get(h.address) || [],
      });
    }
  }

  // Fallback: Binary Heap from 1D array if no heap tree nodes exist
  if (nodeMap.size === 0) {
    const heapArr = (topFrame?.variables || []).find(
      (v) => v.value.kind === 'array' && (v.value.elements?.length || 0) > 0
    );
    if (heapArr && heapArr.value.elements) {
      const els = heapArr.value.elements;
      els.forEach((el, idx) => {
        const leftIdx = 2 * idx + 1;
        const rightIdx = 2 * idx + 2;
        nodeMap.set(String(idx), {
          id: String(idx),
          label: String(el.value ?? '?'),
          sublabel: `[${idx}]`,
          left: leftIdx < els.length ? String(leftIdx) : null,
          right: rightIdx < els.length ? String(rightIdx) : null,
          pointers: [],
        });
      });
      rootAddr = '0';
    }
  }

  if (nodeMap.size === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Tree / Heap</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No tree or heap structure active at this step.
        </div>
      </div>
    );
  }

  if (!rootAddr || !nodeMap.has(rootAddr)) {
    for (const id of nodeMap.keys()) {
      if (!childAddrs.has(id)) {
        rootAddr = id;
        break;
      }
    }
    if (!rootAddr) rootAddr = Array.from(nodeMap.keys())[0];
  }

  // Assign in-order x positions and depth y positions cleanly
  const placed = new Map<string, PlacedNode>();
  const visited = new Set<string>();
  let xCursor = 0;
  let maxDepth = 0;

  const layout = (id: string | null, depth: number) => {
    if (!id || !nodeMap.has(id) || visited.has(id) || depth > 12) return;
    visited.add(id);
    if (depth > maxDepth) maxDepth = depth;
    const node = nodeMap.get(id)!;
    layout(node.left, depth + 1);
    const x = 44 + xCursor * 64;
    const y = 42 + depth * 72;
    xCursor++;
    placed.set(id, {
      id,
      label: node.label,
      sublabel: node.sublabel,
      x,
      y,
      pointers: node.pointers,
      left: node.left,
      right: node.right,
    });
    layout(node.right, depth + 1);
  };

  layout(rootAddr, 0);

  const nodes = Array.from(placed.values());
  const svgW = Math.max(360, 88 + xCursor * 64);
  const svgH = Math.max(160, 96 + maxDepth * 72);

  return (
    <div className="viz-section">
      <div className="viz-section-title">
        <span>Binary Tree / BST / AVL / Heap</span>
        <span className="mono" style={{ opacity: 0.7 }}>
          {nodes.length} node(s)
        </span>
      </div>
      <div className="viz-section-body">
        <svg width={svgW} height={svgH} style={{ display: 'block', margin: '0 auto' }}>
          {/* Edges */}
          {nodes.map((n) => {
            const edges: React.ReactNode[] = [];
            if (n.left && placed.has(n.left)) {
              const c = placed.get(n.left)!;
              edges.push(
                <line key={`${n.id}-L`} x1={n.x} y1={n.y} x2={c.x} y2={c.y} stroke="var(--border-strong)" strokeWidth={1.8} />
              );
            }
            if (n.right && placed.has(n.right)) {
              const c = placed.get(n.right)!;
              edges.push(
                <line key={`${n.id}-R`} x1={n.x} y1={n.y} x2={c.x} y2={c.y} stroke="var(--border-strong)" strokeWidth={1.8} />
              );
            }
            return edges;
          })}

          {/* Nodes */}
          {nodes.map((n) => {
            const isActive = n.pointers.length > 0;
            return (
              <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
                {n.pointers.length > 0 && (
                  <text
                    x={0}
                    y={-26}
                    textAnchor="middle"
                    fill="var(--accent)"
                    fontSize="10"
                    fontWeight="600"
                    fontFamily="var(--font-mono)"
                  >
                    {n.pointers.slice(0, 2).join(', ')}
                  </text>
                )}
                <circle
                  r={20}
                  fill={isActive ? 'var(--state-active-bg)' : 'var(--bg-panel)'}
                  stroke={isActive ? 'var(--accent)' : 'var(--border-strong)'}
                  strokeWidth={isActive ? 2 : 1.5}
                />
                <text
                  y={5}
                  textAnchor="middle"
                  fill="var(--text-primary)"
                  fontSize="13"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  {n.label}
                </text>
                {n.sublabel && (
                  <text y={32} textAnchor="middle" fill="var(--text-muted)" fontSize="10" fontFamily="var(--font-mono)">
                    {n.sublabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
