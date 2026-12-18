import React from 'react';
import { SlidersHorizontal, CornerUpLeft } from 'lucide-react';
import type {
  DetectedStructure,
  FunctionFocusConfig,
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
  functionFocus: FunctionFocusConfig | null;
  onEditInputs: () => void;
  onExitFunctionFocus: () => void;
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
  functionFocus,
  onEditInputs,
  onExitFunctionFocus,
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
      {/* Clean Right Panel Controls: Visualization Selector + Function Focus Indicator (no duplicate Play button) */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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

          {functionFocus && (
            <>
              <span
                style={{
                  fontSize: 12,
                  padding: '4px 10px',
                  borderRadius: 6,
                  background: 'var(--bg-panel)',
                  border: '1px solid var(--border)',
                  color: 'var(--text-primary)',
                  fontWeight: 500,
                }}
              >
                Function:{' '}
                <span className="mono">
                  {functionFocus.className
                    ? `${functionFocus.className}::${functionFocus.functionName}()`
                    : `${functionFocus.functionName}()`}
                </span>
              </span>

              <button className="btn" onClick={onEditInputs}>
                <SlidersHorizontal size={13} strokeWidth={1.75} />
                Edit Inputs
              </button>

              <button className="btn btn-ghost" onClick={onExitFunctionFocus}>
                <CornerUpLeft size={13} strokeWidth={1.75} />
                Return to Program
              </button>
            </>
          )}
        </div>

        {cursorNote && vizMode === 'live' && (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {cursorNote}
          </span>
        )}
      </div>

      {/* Clearly Labeled Generated Test Inputs Strip in Function Focus Mode */}
      {functionFocus && functionFocus.args.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            padding: '8px 12px',
            background: 'var(--bg-panel)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            fontSize: 12,
          }}
        >
          <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Test Inputs:</span>
          {functionFocus.args.map((a, i) => (
            <span
              key={`${a.paramName}-${i}`}
              className="mono"
              style={{
                fontSize: 11.5,
                padding: '2px 8px',
                borderRadius: 5,
                background: 'var(--bg-surface)',
                border: '1px solid var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              {a.paramName} = {a.value || 'empty'}
            </span>
          ))}
        </div>
      )}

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
            background: 'var(--bg-panel)',
            border: '1px solid var(--border)',
            borderRadius: 8,
          }}
        >
          <div style={{ fontSize: 13.5, color: 'var(--text-primary)', fontWeight: 500 }}>
            Write C++ code to visualize objects and data structures live
          </div>
          <div style={{ fontSize: 12.5, maxWidth: 400, color: 'var(--text-secondary)' }}>
            Objects appear automatically when created during execution. Use <strong>Visualize Function</strong> to test
            any function independently.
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

          {vizMode === 'play' && effectiveView !== 'recursion' && effectiveView !== 'memory' && (
            <RecursionMemoryVisualizer step={step} mode="recursion" memoryLeaks={memoryLeaks} />
          )}

          {limitations.length > 0 && (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '2px 2px' }}>
              Note: {limitations.join(' ')}
            </div>
          )}
        </>
      )}
    </div>
  );
};
