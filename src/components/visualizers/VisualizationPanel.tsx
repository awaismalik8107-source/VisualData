import React from 'react';
import { Play, Radio } from 'lucide-react';
import type {
  DetectedStructure,
  MemoryLeakWarning,
  TraceStep,
  VisualizationKind,
} from '../../../shared/types';
import type { StaticAnalysisResult } from '../../utils/staticAnalyzer';
import { ArrayVisualizer } from './ArrayVisualizer';
import { LinkedListVisualizer } from './LinkedListVisualizer';
import { TreeVisualizer } from './TreeVisualizer';
import { GraphVisualizer } from './GraphVisualizer';
import { StackQueueVisualizer } from './StackQueueVisualizer';
import { DpTableVisualizer } from './DpTableVisualizer';
import { RecursionMemoryVisualizer } from './RecursionMemoryVisualizer';
import { ObjectPointerVisualizer } from './ObjectPointerVisualizer';
import { ClassDiagramView } from './ClassDiagramView';

interface Props {
  vizMode: 'live' | 'play';
  onToggleVizMode: (mode: 'live' | 'play') => void;
  step: TraceStep | null;
  prevStep: TraceStep | null;
  staticAnalysis: StaticAnalysisResult;
  selectedView: VisualizationKind;
  detectedStructures: DetectedStructure[];
  memoryLeaks: MemoryLeakWarning[];
  limitations: string[];
  cursorNote?: string;
  onSelectView: (view: VisualizationKind) => void;
}

const COMPACT_VIEWS: Array<{ id: VisualizationKind; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'objects', label: 'Objects & Pointers' },
  { id: 'array', label: 'Array' },
  { id: 'tree', label: 'Tree' },
  { id: 'graph', label: 'Graph' },
  { id: 'stack-queue', label: 'Stack / Queue' },
  { id: 'dp-table', label: 'DP Table' },
  { id: 'recursion', label: 'Call Stack' },
  { id: 'classes', label: 'Classes' },
];

export const VisualizationPanel: React.FC<Props> = ({
  vizMode,
  onToggleVizMode,
  step,
  prevStep,
  staticAnalysis,
  selectedView,
  detectedStructures,
  memoryLeaks,
  limitations,
  cursorNote,
  onSelectView,
}) => {
  const hasHeapObjects = Boolean(step && step.heap.length > 0);
  const autoKind = detectedStructures[0]?.kind;
  const effectiveView: Exclude<VisualizationKind, 'auto'> =
    selectedView === 'auto'
      ? autoKind === 'linked-list' || (autoKind === 'memory' && hasHeapObjects)
        ? 'objects'
        : autoKind || (hasHeapObjects ? 'objects' : 'memory')
      : selectedView;

  return (
    <div className="viz-stage">
      {/* Clean Top Selector Row: Visualization Type + Play Visualizer Mode Switch */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <select
            className="select"
            aria-label="Visualization type"
            value={selectedView}
            onChange={(e) => onSelectView(e.target.value as VisualizationKind)}
          >
            {COMPACT_VIEWS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id === 'auto' ? `Auto (${effectiveView})` : v.label}
              </option>
            ))}
          </select>

          {vizMode === 'live' ? (
            <button
              className="btn btn-primary"
              onClick={() => onToggleVizMode('play')}
              title="Open dedicated step-by-step Play Visualizer"
            >
              <Play size={12} />
              Play Visualizer
            </button>
          ) : (
            <button
              className="btn btn-active"
              onClick={() => onToggleVizMode('live')}
              title="Return to automatic Live Visualization"
            >
              <Radio size={12} />
              Back to Live
            </button>
          )}
        </div>

        {cursorNote && vizMode === 'live' && (
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {cursorNote}
          </span>
        )}
      </div>

      {/* Primary Diagram Area */}
      {selectedView === 'classes' ? (
        <ClassDiagramView analysis={staticAnalysis} />
      ) : !step ? (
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
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 500 }}>
            Start typing C++ code to see live objects and data structures
          </div>
          <div style={{ fontSize: 12, maxWidth: 380 }}>
            Objects appear automatically when created during execution. Hover any element to inspect memory details.
          </div>
        </div>
      ) : (
        <>
          {effectiveView === 'objects' && <ObjectPointerVisualizer step={step} prevStep={prevStep} />}
          {effectiveView === 'linked-list' && (
            <>
              <ObjectPointerVisualizer step={step} prevStep={prevStep} />
              <LinkedListVisualizer step={step} />
            </>
          )}
          {effectiveView === 'array' && <ArrayVisualizer step={step} />}
          {effectiveView === 'tree' && <TreeVisualizer step={step} />}
          {effectiveView === 'graph' && <GraphVisualizer step={step} />}
          {effectiveView === 'stack-queue' && <StackQueueVisualizer step={step} />}
          {effectiveView === 'dp-table' && <DpTableVisualizer step={step} />}
          {(effectiveView === 'recursion' || effectiveView === 'memory') && (
            <RecursionMemoryVisualizer step={step} mode={effectiveView} memoryLeaks={memoryLeaks} />
          )}

          {/* Only show detailed Call Stack below diagram in Play mode (keeps Live mode uncluttered) */}
          {vizMode === 'play' && effectiveView !== 'recursion' && effectiveView !== 'memory' && (
            <RecursionMemoryVisualizer step={step} mode="recursion" memoryLeaks={memoryLeaks} />
          )}

          {limitations.length > 0 && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '2px 2px' }}>
              Note: {limitations.join(' ')}
            </div>
          )}
        </>
      )}
    </div>
  );
};
