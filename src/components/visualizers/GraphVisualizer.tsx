import React from 'react';
import type { TraceStep, VariableSnapshot } from '../../../shared/types';

interface Props {
  step: TraceStep;
}

interface GraphEdge {
  u: number;
  v: number;
  w?: number;
}

export const GraphVisualizer: React.FC<Props> = ({ step }) => {
  // Gather variables across call stack so helper DFS/BFS frames still see `adj` from main()
  const varMap = new Map<string, VariableSnapshot>();
  for (const frame of step.callStack) {
    for (const v of frame.variables) {
      varMap.set(v.name, v);
    }
  }
  for (const g of step.globals) {
    if (!varMap.has(g.name)) varMap.set(g.name, g);
  }

  const allVars = Array.from(varMap.values());
  const edges: GraphEdge[] = [];
  let vertexCount = 0;
  let weighted = false;

  // 1. Try adjacency list (`vector<vector<int>>` or `vector<vector<pair<int,int>>>`)
  const adjVar = allVars.find(
    (v) => v.value.kind === 'matrix' && /adj|graph|g$/i.test(v.name)
  ) || allVars.find((v) => v.value.kind === 'matrix');

  if (adjVar && adjVar.value.elements) {
    const rows = adjVar.value.elements;
    vertexCount = rows.length;
    const isSquareDense =
      vertexCount > 1 &&
      rows.every((r) => (r.elements?.length || 0) === vertexCount) &&
      rows.every((r) => (r.elements || []).every((c) => c.kind === 'primitive'));

    rows.forEach((row, u) => {
      const cols = row.elements || [];
      if (isSquareDense && /mat|cost|weight|graph/i.test(adjVar.name)) {
        cols.forEach((cell, v) => {
          const w = Number(cell.value);
          if (w > 0 && w < 1e8 && u !== v) {
            weighted = true;
            edges.push({ u, v, w });
          }
        });
      } else {
        cols.forEach((item) => {
          if (item.kind === 'primitive' && typeof item.value === 'number') {
            edges.push({ u, v: item.value });
            if (item.value + 1 > vertexCount) vertexCount = item.value + 1;
          } else if (item.kind === 'struct' && item.fields) {
            const first = item.fields.first?.value ?? item.fields.to?.value ?? item.fields.v?.value;
            const second = item.fields.second?.value ?? item.fields.w?.value ?? item.fields.weight?.value;
            if (typeof first === 'number') {
              weighted = second !== undefined;
              edges.push({ u, v: first, w: typeof second === 'number' ? second : undefined });
              if (first + 1 > vertexCount) vertexCount = first + 1;
            }
          }
        });
      }
    });
  }

  // 2. Fallback: edge list `vector<Edge>`
  if (vertexCount === 0) {
    const edgeListVar = allVars.find(
      (v) => v.value.kind === 'array' && (v.value.elements?.[0]?.kind === 'struct')
    );
    if (edgeListVar?.value.elements) {
      for (const el of edgeListVar.value.elements) {
        const f = el.fields || {};
        const u = Number(f.u?.value ?? f.from?.value);
        const v = Number(f.v?.value ?? f.to?.value);
        const w = f.w?.value ?? f.weight?.value;
        if (!Number.isNaN(u) && !Number.isNaN(v)) {
          edges.push({ u, v, w: typeof w === 'number' ? w : undefined });
          if (w !== undefined) weighted = true;
          vertexCount = Math.max(vertexCount, u + 1, v + 1);
        }
      }
    }
  }

  if (vertexCount === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Graph</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No adjacency list, adjacency matrix, or edge list active at this step.
        </div>
      </div>
    );
  }

  // Read live visited / dist / inMST / active vertex state
  const visitedSet = new Set<number>();
  const visVar = allVars.find((v) => /^(visited|vis|inmst|used)$/i.test(v.name) && v.value.kind === 'array');
  if (visVar?.value.elements) {
    visVar.value.elements.forEach((el, idx) => {
      if (el.value === true || el.value === 1) visitedSet.add(idx);
    });
  }

  const distMap = new Map<number, string>();
  const distVar = allVars.find((v) => /^(dist|d|key)$/i.test(v.name) && v.value.kind === 'array');
  if (distVar?.value.elements) {
    distVar.value.elements.forEach((el, idx) => {
      const n = Number(el.value);
      if (!Number.isNaN(n)) {
        distMap.set(idx, n >= 1e8 ? '∞' : String(n));
      }
    });
  }

  const topFrame = step.callStack[step.callStack.length - 1];
  const activeVertices = new Set<number>();
  for (const v of topFrame?.variables || []) {
    if (/^(u|curr|node|cur|v|src)$/i.test(v.name) && typeof v.value.value === 'number') {
      activeVertices.add(v.value.value);
    }
  }

  const size = 340;
  const cx = size / 2;
  const cy = size / 2;
  const radius = Math.min(126, 60 + vertexCount * 12);

  const coords = Array.from({ length: vertexCount }, (_, i) => {
    const angle = (2 * Math.PI * i) / vertexCount - Math.PI / 2;
    return {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    };
  });

  // Deduplicate undirected pairs for cleaner rendering
  const seenUndirected = new Set<string>();
  const renderedEdges: Array<GraphEdge & { bidirectional: boolean }> = [];
  const edgeSet = new Set(edges.map((e) => `${e.u}->${e.v}`));

  for (const e of edges) {
    const rev = `${e.v}->${e.u}`;
    const key = e.u < e.v ? `${e.u}-${e.v}` : `${e.v}-${e.u}`;
    if (edgeSet.has(rev)) {
      if (seenUndirected.has(key)) continue;
      seenUndirected.add(key);
      renderedEdges.push({ ...e, bidirectional: true });
    } else {
      renderedEdges.push({ ...e, bidirectional: false });
    }
  }

  return (
    <div className="viz-section">
      <div className="viz-section-title">
        <span>Graph ({weighted ? 'Weighted' : 'Unweighted'})</span>
        <span className="mono" style={{ opacity: 0.7 }}>
          |V|={vertexCount}, |E|={renderedEdges.length}
        </span>
      </div>
      <div className="viz-section-body">
        <svg width={size} height={size} style={{ display: 'block', margin: '0 auto' }}>
          <defs>
            <marker id="g-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text-muted)" />
            </marker>
          </defs>

          {renderedEdges.map((e, idx) => {
            const p1 = coords[e.u];
            const p2 = coords[e.v];
            if (!p1 || !p2) return null;
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const len = Math.hypot(dx, dy) || 1;
            const r = 20;
            const x1 = p1.x + (dx / len) * r;
            const y1 = p1.y + (dy / len) * r;
            const x2 = p2.x - (dx / len) * (r + (e.bidirectional ? 0 : 4));
            const y2 = p2.y - (dy / len) * (r + (e.bidirectional ? 0 : 4));
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            const isHighlighted = activeVertices.has(e.u) || activeVertices.has(e.v);

            return (
              <g key={idx}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={isHighlighted ? 'var(--accent)' : 'var(--border-strong)'}
                  strokeWidth={isHighlighted ? 2 : 1.4}
                  markerEnd={e.bidirectional ? undefined : 'url(#g-arrow)'}
                />
                {e.w !== undefined && (
                  <g transform={`translate(${mx}, ${my})`}>
                    <rect x={-11} y={-8} width={22} height={16} rx={3} fill="var(--bg-panel)" stroke="var(--border)" />
                    <text y={4} textAnchor="middle" fontSize="10" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
                      {e.w}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {coords.map((c, i) => {
            const isActive = activeVertices.has(i);
            const isVisited = visitedSet.has(i);
            const fill = isActive
              ? 'var(--state-active-bg)'
              : isVisited
                ? 'var(--state-visited-bg)'
                : 'var(--bg-panel)';
            const stroke = isActive
              ? 'var(--state-active)'
              : isVisited
                ? 'var(--state-visited)'
                : 'var(--border-strong)';

            return (
              <g key={i} transform={`translate(${c.x}, ${c.y})`}>
                <circle r={19} fill={fill} stroke={stroke} strokeWidth={isActive ? 2.2 : 1.6} />
                <text y={5} textAnchor="middle" fill="var(--text-primary)" fontSize="13" fontWeight="600" fontFamily="var(--font-mono)">
                  {i}
                </text>
                {distMap.has(i) && (
                  <text y={31} textAnchor="middle" fill="var(--accent)" fontSize="10" fontFamily="var(--font-mono)">
                    d={distMap.get(i)}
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
