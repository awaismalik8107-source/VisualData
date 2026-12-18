import React from 'react';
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
  step: TraceStep | null;
  prevStep: TraceStep | null;
  staticAnalysis: StaticAnalysisResult;
  selectedView: VisualizationKind;
  detectedStructures: DetectedStructure[];
  memoryLeaks: MemoryLeakWarning[];
  limitations: string[];
  onSelectView: (view: VisualizationKind) => void;
}

const VIEW_LABELS: Array<{ id: VisualizationKind; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'objects', label: 'Objects & Pointers' },
  { id: 'linked-list', label: 'Linked List' },
  { id: 'array', label: 'Array' },
  { id: 'tree', label: 'Tree / Heap' },
  { id: 'graph', label: 'Graph' },
  { id: 'stack-queue', label: 'Stack / Queue' },
  { id: 'dp-table', label: 'DP Table' },
  { id: 'recursion', label: 'Call Stack' },
  { id: 'memory', label: 'Memory' },
  { id: 'classes', label: 'Classes' },
];

export const VisualizationPanel: React.FC<Props> = ({
  step,
  prevStep,
  staticAnalysis,
  selectedView,
  detectedStructures,
  memoryLeaks,
  limitations,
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
      {/* View Switcher + Monochrome Legend */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
          {VIEW_LABELS.map((v) => {
            const isDetected = detectedStructures.some((d) => d.kind === v.id);
            const active = selectedView === v.id;
            return (
              <button
                key={v.id}
                className={`btn btn-ghost ${active ? 'btn-active' : ''}`}
                style={{ padding: '3px 7px', fontSize: 11 }}
                onClick={() => onSelectView(v.id)}
              >
                {v.label}
                {v.id === 'auto' && effectiveView ? ` (${effectiveView})` : ''}
                {v.id !== 'auto' && isDetected ? ' ·' : ''}
              </button>
            );
          })}
        </div>

        <div className="legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--text-primary)' }} />
            Active
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-modified-bg)', borderStyle: 'dashed' }} />
            Modified
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-visited-bg)' }} />
            Visited
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-error)' }} />
            Error
          </span>
        </div>
      </div>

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
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>
            Ready to compile and trace
          </div>
          <div style={{ fontSize: 12, maxWidth: 420 }}>
            Edit C++ code on the left or click <strong>Run &amp; Trace</strong>. Runtime objects appear only when
            instantiated during execution.
          </div>
          {staticAnalysis.classes.length > 0 && (
            <div style={{ marginTop: 12, width: '100%', maxWidth: 520, textAlign: 'left' }}>
              <ClassDiagramView analysis={staticAnalysis} />
            </div>
          )}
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
