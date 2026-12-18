import type {
  DetectedStructure,
  FunctionFocusConfig,
  HeapBlockSnapshot,
  TraceStep,
  TracedValue,
  VariableSnapshot,
} from '../../shared/types.js';

function valueSignature(v: TracedValue | undefined): string {
  if (!v) return 'undefined';
  try {
    return JSON.stringify(v);
  } catch {
    return String(v.value);
  }
}

function getActiveVarsMap(step: TraceStep): Map<string, VariableSnapshot> {
  const map = new Map<string, VariableSnapshot>();
  const top = step.callStack[step.callStack.length - 1];
  if (top) {
    for (const v of top.variables) {
      map.set(v.name, v);
    }
  }
  for (const g of step.globals) {
    if (!map.has(g.name)) map.set(g.name, g);
  }
  return map;
}

function findChangedArrayIndices(prev?: TracedValue, curr?: TracedValue): number[] {
  if (!prev || !curr || prev.kind !== 'array' || curr.kind !== 'array') return [];
  const pe = prev.elements || [];
  const ce = curr.elements || [];
  const len = Math.max(pe.length, ce.length);
  const changed: number[] = [];
  for (let i = 0; i < len; i++) {
    if (valueSignature(pe[i]) !== valueSignature(ce[i])) {
      changed.push(i);
    }
  }
  return changed;
}

/**
 * Shared trace normalization used by local, Docker runner, and Vercel Sandbox engines:
 * - Filters out synthetic harness frames/variables (`main` wrapper, `_ct_*` vars) in Function Focus Mode.
 * - Assigns accurate 1-based `callNumber` for repeated function calls across ALL backends.
 * - Enriches steps with variable diffs, symbolic origin labels, dangling warnings, and structure detection.
 */
export function normalizeAndEnrichTrace(
  rawSteps: TraceStep[],
  sourceLines: string[],
  functionFocus?: FunctionFocusConfig | null
): {
  steps: TraceStep[];
  danglingWarnings: Array<{ step: number; line: number; variable: string; address: string }>;
  detectedStructures: DetectedStructure[];
} {
  let steps = rawSteps;

  if (functionFocus && rawSteps.some((s) => s.line <= sourceLines.length)) {
    const targetFullName = functionFocus.className
      ? `${functionFocus.className}::${functionFocus.functionName}`
      : functionFocus.functionName;
    let callCounter = 0;

    steps = rawSteps
      .filter((s) => s.line <= sourceLines.length)
      .map((s, idx) => {
        // Strip synthetic harness `main` frame and internal `_ct_*` variables from user-facing stack
        const cleanedStack = s.callStack
          .filter((f) => !(f.functionName === 'main' && f.callLine > sourceLines.length))
          .map((f, fIdx) => ({
            ...f,
            depth: fIdx + 1,
            variables: f.variables.filter((v) => !v.name.startsWith('_ct_')),
          }));

        if (
          s.event.kind === 'call' &&
          s.functionName === targetFullName &&
          cleanedStack.length <= 1
        ) {
          callCounter++;
        }

        return {
          ...s,
          index: idx,
          callNumber: callCounter || 1,
          callStack: cleanedStack.length > 0 ? cleanedStack : s.callStack,
        };
      });
  }

  return enrichTraceSteps(steps, sourceLines);
}

/**
 * Enriches raw trace steps with variable diffs, swapped/active array indices,
 * dangling pointer warnings, and readable explanations.
 */
export function enrichTraceSteps(
  steps: TraceStep[],
  sourceLines: string[]
): {
  steps: TraceStep[];
  danglingWarnings: Array<{ step: number; line: number; variable: string; address: string }>;
  detectedStructures: DetectedStructure[];
} {
  const danglingWarnings: Array<{ step: number; line: number; variable: string; address: string }> = [];
  const seenDangling = new Set<string>();
  const heapOriginLabels = new Map<string, string>();

  // Pre-extract symbolic constructor argument labels from source lines (e.g. `new Node(val)` -> `"val"`)
  const lineOriginMap = new Map<number, string>();
  sourceLines.forEach((raw, idx) => {
    const m = raw.match(/\bnew\s+[A-Za-z_][A-Za-z0-9_]*\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:,|\))/);
    if (m && !/^(true|false|nullptr|NULL)$/.test(m[1])) {
      lineOriginMap.set(idx + 1, m[1]);
    }
  });

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    // Attach symbolic origin label to heap blocks allocated with a variable argument
    for (const h of step.heap) {
      if (!heapOriginLabels.has(h.address)) {
        const lbl = lineOriginMap.get(h.allocatedAtLine);
        if (lbl) heapOriginLabels.set(h.address, lbl);
      }
      const origin = heapOriginLabels.get(h.address);
      if (origin) h.originLabel = origin;
    }
    const prev = i > 0 ? steps[i - 1] : null;
    const prevVars = prev ? getActiveVarsMap(prev) : new Map<string, VariableSnapshot>();
    const currVars = getActiveVarsMap(step);
    const changedNames: string[] = [];

    // Mark changed variables on top stack frame
    const top = step.callStack[step.callStack.length - 1];
    if (top) {
      for (const v of top.variables) {
        const pv = prevVars.get(v.name);
        const changed = !pv || valueSignature(pv.value) !== valueSignature(v.value);
        v.changed = changed;
        if (changed) changedNames.push(v.name);

        if (v.value.kind === 'pointer' && v.value.dangling && v.value.pointsTo) {
          const key = `${step.line}:${v.name}:${v.value.pointsTo}`;
          if (!seenDangling.has(key)) {
            seenDangling.add(key);
            danglingWarnings.push({
              step: step.index,
              line: step.line,
              variable: v.name,
              address: v.value.pointsTo,
            });
          }
        }

        // Detect array element mutations / swaps
        if (pv && v.value.kind === 'array') {
          const diffIdx = findChangedArrayIndices(pv.value, v.value);
          if (diffIdx.length === 2) {
            const p0 = pv.value.elements?.[diffIdx[0]];
            const p1 = pv.value.elements?.[diffIdx[1]];
            const c0 = v.value.elements?.[diffIdx[0]];
            const c1 = v.value.elements?.[diffIdx[1]];
            if (valueSignature(p0) === valueSignature(c1) && valueSignature(p1) === valueSignature(c0)) {
              step.event.swappedIndices = diffIdx;
              step.event.targetVariable = v.name;
            } else {
              step.event.activeIndices = diffIdx;
              step.event.targetVariable = v.name;
            }
          } else if (diffIdx.length > 0) {
            step.event.activeIndices = diffIdx;
            step.event.targetVariable = v.name;
          }
        }
      }
    }

    step.changedVariables = changedNames;

    // Build clear educational explanation grounded in the real line & changed state
    const srcLine = (sourceLines[step.line - 1] || '').trim();
    if (!step.explanation) {
      if (step.event.kind === 'call') {
        step.explanation = `Called ${step.functionName}() at line ${step.line} (stack depth ${step.callStack.length}).`;
      } else if (step.event.kind === 'return') {
        const retVal = top?.returnValue;
        const retStr = retVal ? formatCompactValue(retVal) : 'void';
        step.explanation = `${step.functionName}() returns ${retStr} at line ${step.line}.`;
      } else if (step.event.kind === 'alloc') {
        step.explanation = `${step.event.detail || 'Allocated heap memory'} (line ${step.line}).`;
      } else if (step.event.kind === 'free') {
        step.explanation = `${step.event.detail || 'Freed heap memory'} (line ${step.line}).`;
      } else if (step.event.swappedIndices && step.event.swappedIndices.length === 2) {
        step.explanation = `Swapped ${step.event.targetVariable}[${step.event.swappedIndices[0]}] and ${step.event.targetVariable}[${step.event.swappedIndices[1]}].`;
      } else if (changedNames.length > 0) {
        const updates = changedNames
          .slice(0, 3)
          .map((n) => {
            const v = currVars.get(n);
            return v ? `${n} = ${formatCompactValue(v.value)}` : n;
          })
          .join(', ');
        step.explanation = `Line ${step.line}: ${srcLine ? `\`${srcLine}\` → ` : ''}Updated ${updates}.`;
      } else if (srcLine) {
        step.explanation = `Line ${step.line}: Executed \`${srcLine}\`.`;
      } else {
        step.explanation = step.event.detail || `Executed step ${step.index + 1} at line ${step.line}.`;
      }
    }
  }

  const detectedStructures = detectDataStructures(steps, sourceLines.join('\n'));
  return { steps, danglingWarnings, detectedStructures };
}

export function formatCompactValue(v: TracedValue): string {
  if (!v) return 'null';
  if (v.kind === 'primitive') return String(v.value);
  if (v.kind === 'string') return `"${String(v.value)}"`;
  if (v.kind === 'pointer') {
    if (!v.pointsTo) return 'nullptr';
    return v.dangling ? `${v.pointsTo} (dangling!)` : v.pointsTo;
  }
  if (v.kind === 'array' || v.kind === 'container') {
    const els = v.elements || [];
    const preview = els.slice(0, 6).map(formatCompactValue).join(', ');
    return `[${preview}${els.length > 6 ? `, …(${els.length})` : ''}]`;
  }
  if (v.kind === 'matrix') {
    const rows = v.elements?.length || 0;
    const cols = v.elements?.[0]?.elements?.length || 0;
    return `${rows}×${cols} matrix`;
  }
  if (v.kind === 'struct') {
    const entries = Object.entries(v.fields || {})
      .slice(0, 4)
      .map(([k, fv]) => `${k}: ${formatCompactValue(fv)}`);
    return `{ ${entries.join(', ')} }`;
  }
  return String(v.value ?? '<object>');
}

/**
 * Inspects actual runtime trace snapshots (heap structs, containers, matrices, call stack)
 * to automatically select the best visualization(s).
 */
export function detectDataStructures(steps: TraceStep[], sourceCode: string): DetectedStructure[] {
  const detected: DetectedStructure[] = [];
  if (steps.length === 0) return detected;

  // Sample across trace (mid + end + max heap/depth frames) to catch structures created mid-run
  let maxDepth = 0;
  let recursiveFunc: string | null = null;
  let hasHeap = false;
  let heapNodes: HeapBlockSnapshot[] = [];
  let hasMatrixVar: string | null = null;
  let matrixLooksGraph = false;
  let primaryArrayVar: string | null = null;
  let containerVars: Array<{ name: string; kind: string }> = [];

  const lowerSrc = sourceCode.toLowerCase();
  const graphKeywords = /\b(adj|graph|dijkstra|bfs|dfs|prim|kruskal|edge|dist|visited|mst|parent)\b/.test(lowerSrc);
  const heapKeywords = /\b(heapify|maxheap|minheap|buildheap|heapsort|siftup|siftdown)\b/.test(lowerSrc);

  for (const step of steps) {
    if (step.callStack.length > maxDepth) {
      maxDepth = step.callStack.length;
    }
    // Check if any function appears twice in the same callStack (true recursion!)
    const seenFns = new Set<string>();
    for (const frame of step.callStack) {
      if (seenFns.has(frame.functionName)) {
        recursiveFunc = frame.functionName;
      }
      seenFns.add(frame.functionName);

      for (const v of frame.variables) {
        if (v.value.kind === 'matrix' && (v.value.elements?.length || 0) > 0) {
          if (!hasMatrixVar) hasMatrixVar = v.name;
          // Check if adjacency list of pairs or square matrix with graph keywords
          const firstRow = v.value.elements?.[0]?.elements || [];
          const hasPairs = firstRow.some((el) => el.containerKind === 'pair' || el.kind === 'struct');
          if (hasPairs || (graphKeywords && /adj|graph|cost|weight/.test(v.name.toLowerCase()))) {
            matrixLooksGraph = true;
          }
        } else if (v.value.kind === 'array' && (v.value.elements?.length || 0) > 0) {
          const el0 = v.value.elements?.[0];
          if (el0 && el0.kind === 'primitive') {
            if (!primaryArrayVar || /arr|nums|vec|data|heap|a$/.test(v.name.toLowerCase())) {
              primaryArrayVar = v.name;
            }
          }
        } else if (v.value.kind === 'container') {
          const ck = v.value.containerKind || '';
          if (['stack', 'queue', 'priority_queue', 'list'].includes(ck)) {
            if (!containerVars.some((c) => c.name === v.name)) {
              containerVars.push({ name: v.name, kind: ck });
            }
          }
        }
      }
    }

    if (step.heap.length > heapNodes.length) {
      heapNodes = step.heap;
      hasHeap = true;
    }
  }

  // Analyze heap struct shapes for Linked List vs Tree
  let hasNextPtr = false;
  let hasPrevPtr = false;
  let hasLeftRightPtr = false;
  for (const block of heapNodes) {
    if (block.value?.kind === 'struct' && block.value.fields) {
      const keys = Object.keys(block.value.fields).map((k) => k.toLowerCase());
      if (keys.includes('left') && keys.includes('right')) hasLeftRightPtr = true;
      if (keys.includes('next')) hasNextPtr = true;
      if (keys.includes('prev')) hasPrevPtr = true;
    }
  }

  if (hasLeftRightPtr) {
    detected.push({
      kind: 'tree',
      confidence: 0.96,
      label: 'Binary Tree / BST / AVL',
      details: 'Detected heap-allocated nodes with left/right child pointers.',
    });
  } else if (heapKeywords && primaryArrayVar) {
    detected.push({
      kind: 'tree',
      confidence: 0.9,
      primaryVariable: primaryArrayVar,
      label: 'Binary Heap',
      details: `Detected heap operations on array \`${primaryArrayVar}\`.`,
    });
  }

  if (hasNextPtr) {
    detected.push({
      kind: 'linked-list',
      confidence: 0.95,
      label: hasPrevPtr ? 'Doubly Linked List' : 'Linked List',
      details: 'Detected heap-allocated nodes connected by next pointers.',
    });
  }

  if (matrixLooksGraph || (graphKeywords && (hasMatrixVar || /struct\s+edge/i.test(sourceCode)))) {
    detected.push({
      kind: 'graph',
      confidence: 0.92,
      primaryVariable: hasMatrixVar || undefined,
      label: 'Graph',
      details: 'Detected adjacency structure / graph traversal variables.',
    });
  }

  if (hasMatrixVar && !matrixLooksGraph) {
    detected.push({
      kind: 'dp-table',
      confidence: 0.91,
      primaryVariable: hasMatrixVar,
      label: 'Dynamic Programming Table / Matrix',
      details: `Detected 2D table \`${hasMatrixVar}\`.`,
    });
  }

  if (containerVars.length > 0) {
    detected.push({
      kind: 'stack-queue',
      confidence: 0.89,
      primaryVariable: containerVars[0].name,
      label: 'Stack / Queue / Priority Queue',
      details: `Detected STL containers: ${containerVars.map((c) => `${c.name} (${c.kind})`).join(', ')}.`,
    });
  }

  if (primaryArrayVar) {
    detected.push({
      kind: 'array',
      confidence: hasLeftRightPtr || hasNextPtr || matrixLooksGraph ? 0.65 : 0.88,
      primaryVariable: primaryArrayVar,
      label: 'Array / Vector',
      details: `Detected 1D array \`${primaryArrayVar}\`.`,
    });
  }

  if (recursiveFunc || maxDepth >= 3) {
    detected.push({
      kind: 'recursion',
      confidence: recursiveFunc ? 0.86 : 0.6,
      label: 'Recursion & Call Stack',
      details: recursiveFunc
        ? `Detected recursive calls to \`${recursiveFunc}()\` (max depth ${maxDepth}).`
        : `Call stack reached depth ${maxDepth}.`,
    });
  }

  if (hasHeap || detected.length === 0) {
    detected.push({
      kind: 'memory',
      confidence: hasHeap ? 0.72 : 0.5,
      label: 'Stack & Heap Memory',
      details: hasHeap
        ? `Tracked ${heapNodes.length} dynamic heap allocation(s).`
        : 'Displays live stack frames, variables, and memory addresses.',
    });
  }

  detected.sort((a, b) => b.confidence - a.confidence);
  return detected;
}
