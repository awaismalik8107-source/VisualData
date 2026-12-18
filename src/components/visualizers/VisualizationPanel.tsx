import React from 'react';
import type {
  DetectedStructure,
  MemoryLeakWarning,
  TraceStep,
  VisualizationKind,
} from '../../../shared/types';
import { ArrayVisualizer } from './ArrayVisualizer';
import { LinkedListVisualizer } from './LinkedListVisualizer';
import { TreeVisualizer } from './TreeVisualizer';
import { GraphVisualizer } from './GraphVisualizer';
import { StackQueueVisualizer } from './StackQueueVisualizer';
import { DpTableVisualizer } from './DpTableVisualizer';
import { RecursionMemoryVisualizer } from './RecursionMemoryVisualizer';

interface Props {
  step: TraceStep | null;
  selectedView: VisualizationKind;
  detectedStructures: DetectedStructure[];
  memoryLeaks: MemoryLeakWarning[];
  limitations: string[];
  onSelectView: (view: VisualizationKind) => void;
}

const VIEW_LABELS: Array<{ id: VisualizationKind; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'array', label: 'Array' },
  { id: 'linked-list', label: 'Linked List' },
  { id: 'tree', label: 'Tree / Heap' },
  { id: 'graph', label: 'Graph' },
  { id: 'stack-queue', label: 'Stack / Queue' },
  { id: 'dp-table', label: 'DP Table' },
  { id: 'recursion', label: 'Recursion' },
  { id: 'memory', label: 'Memory' },
];

export const VisualizationPanel: React.FC<Props> = ({
  step,
  selectedView,
  detectedStructures,
  memoryLeaks,
  limitations,
  onSelectView,
}) => {
  const effectiveView: Exclude<VisualizationKind, 'auto'> =
    selectedView === 'auto'
      ? detectedStructures[0]?.kind || 'memory'
      : selectedView;

  return (
    <div className="viz-stage">
      {/* View Switcher + Legend */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          {VIEW_LABELS.map((v) => {
            const isDetected = detectedStructures.some((d) => d.kind === v.id);
            const active = selectedView === v.id;
            return (
              <button
                key={v.id}
                className={`btn btn-ghost ${active ? 'btn-active' : ''}`}
                style={{ padding: '3px 8px', fontSize: 11 }}
                onClick={() => onSelectView(v.id)}
              >
                {v.label}
                {v.id === 'auto' && detectedStructures[0] ? ` (${detectedStructures[0].kind})` : ''}
                {v.id !== 'auto' && isDetected ? ' •' : ''}
              </button>
            );
          })}
        </div>

        <div className="legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-active)' }} />
            Active
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-modified)' }} />
            Modified
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-visited)' }} />
            Visited
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-error)' }} />
            Error
          </span>
        </div>
      </div>

      {!step ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-muted)',
            gap: 8,
            padding: 32,
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 14, color: 'var(--text-secondary)', fontWeight: 500 }}>
            Run &amp; Trace your code to inspect live execution
          </div>
          <div style={{ fontSize: 12, maxWidth: 420 }}>
            CodeTrace compiles and executes your C++ program, captures every step, and automatically visualizes arrays,
            linked lists, trees, graphs, stacks, queues, DP tables, recursion stacks, and heap memory.
          </div>
        </div>
      ) : (
        <>
          {effectiveView === 'array' && <ArrayVisualizer step={step} />}
          {effectiveView === 'linked-list' && <LinkedListVisualizer step={step} />}
          {effectiveView === 'tree' && <TreeVisualizer step={step} />}
          {effectiveView === 'graph' && <GraphVisualizer step={step} />}
          {effectiveView === 'stack-queue' && <StackQueueVisualizer step={step} />}
          {effectiveView === 'dp-table' && <DpTableVisualizer step={step} />}
          {(effectiveView === 'recursion' || effectiveView === 'memory') && (
            <RecursionMemoryVisualizer step={step} mode={effectiveView} memoryLeaks={memoryLeaks} />
          )}

          {/* Always show compact Call Stack & Heap below primary structure view for full transparency */}
          {effectiveView !== 'recursion' && effectiveView !== 'memory' && (
            <RecursionMemoryVisualizer step={step} mode="recursion" memoryLeaks={memoryLeaks} />
          )}

          {limitations.length > 0 && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '4px 2px' }}>
              Note: {limitations.join(' ')}
            </div>
          )}
        </>
      )}
    </div>
  );
};
