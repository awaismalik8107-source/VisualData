import React, { useState } from 'react';
import { SlidersHorizontal, CornerUpLeft, Repeat, ChevronLeft, ChevronRight } from 'lucide-react';
import type {
  DetectedStructure,
  FunctionFocusConfig,
  LabelDisplayMode,
  MemoryLeakWarning,
  RepeatMode,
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
  labelMode: LabelDisplayMode;
  onSelectLabelMode: (mode: LabelDisplayMode) => void;
  functionFocus: FunctionFocusConfig | null;
  onUpdateFunctionRepeat: (count: number, mode: RepeatMode) => void;
  onEditInputs: () => void;
  onExitFunctionFocus: () => void;
  step: TraceStep | null;
  prevStep: TraceStep | null;
  staticAnalysis: StaticAnalysisResult;
  selectedView: VisualizationKind;
  detectedStructures: DetectedStructure[];
  memoryLeaks: MemoryLeakWarning[];
  platformWarnings?: string[];
  limitations: string[];
  cursorNote?: string;
  loopIteration?: { current: number; total: number } | null;
  onStepLoopIteration?: (delta: -1 | 1) => void;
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
  labelMode,
  onSelectLabelMode,
  functionFocus,
  onUpdateFunctionRepeat,
  onEditInputs,
  onExitFunctionFocus,
  step,
  prevStep,
  staticAnalysis,
  selectedView,
  detectedStructures,
  memoryLeaks,
  platformWarnings = [],
  limitations,
  cursorNote,
  loopIteration = null,
  onStepLoopIteration,
  onSelectView,
}) => {
  const [pinnedPositions, setPinnedPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [positionsLocked, setPositionsLocked] = useState<boolean>(false);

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

          <select
            className="select"
            aria-label="Label display mode"
            value={labelMode}
            onChange={(e) => onSelectLabelMode(e.target.value as LabelDisplayMode)}
            title="Choose how values and variable names are displayed"
          >
            <option value="combined">Combined (val = 25)</option>
            <option value="value">Values (25)</option>
            <option value="variable">Variables (val)</option>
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

              {/* Repeat Calls Control */}
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  height: 30,
                  padding: '0 6px',
                  borderRadius: 6,
                  background: 'var(--bg-panel)',
                  border: '1px solid var(--border)',
                  fontSize: 12,
                }}
                title="Number of times to execute this function"
              >
                <Repeat size={12} strokeWidth={1.75} />
                <span style={{ color: 'var(--text-secondary)' }}>Repeat:</span>
                <button
                  className="btn btn-ghost"
                  style={{ height: 22, padding: '0 5px' }}
                  disabled={(functionFocus.repeatCount ?? 1) <= 1}
                  onClick={() =>
                    onUpdateFunctionRepeat(
                      Math.max(1, (functionFocus.repeatCount ?? 1) - 1),
                      functionFocus.repeatMode ?? 'persistent'
                    )
                  }
                >
                  −
                </button>
                <span className="mono" style={{ minWidth: 16, textAlign: 'center', fontWeight: 600 }}>
                  {functionFocus.repeatCount ?? 1}
                </span>
                <button
                  className="btn btn-ghost"
                  style={{ height: 22, padding: '0 5px' }}
                  disabled={(functionFocus.repeatCount ?? 1) >= 10}
                  onClick={() =>
                    onUpdateFunctionRepeat(
                      Math.min(10, (functionFocus.repeatCount ?? 1) + 1),
                      functionFocus.repeatMode ?? 'persistent'
                    )
                  }
                >
                  +
                </button>
              </div>

              {(functionFocus.repeatCount ?? 1) > 1 && (
                <select
                  className="select"
                  aria-label="Repeat state mode"
                  value={functionFocus.repeatMode ?? 'persistent'}
                  onChange={(e) =>
                    onUpdateFunctionRepeat(functionFocus.repeatCount ?? 1, e.target.value as RepeatMode)
                  }
                >
                  <option value="persistent">Persistent State</option>
                  <option value="independent">Independent Runs</option>
                </select>
              )}

              <button className="btn" onClick={onEditInputs}>
                <SlidersHorizontal size={13} strokeWidth={1.75} />
                Edit Inputs
              </button>

              <button className="btn btn-ghost" onClick={onExitFunctionFocus}>
                <CornerUpLeft size={13} strokeWidth={1.75} />
                Exit Function Focus
              </button>
            </>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {loopIteration && loopIteration.total > 1 && onStepLoopIteration && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                height: 30,
                padding: '0 6px',
                borderRadius: 6,
                background: 'var(--bg-panel)',
                border: '1px solid var(--border)',
                fontSize: 12,
              }}
              title="Step through loop iterations at this line"
            >
              <span style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>Iteration</span>
              <button
                className="btn btn-ghost"
                style={{ height: 22, padding: '0 4px' }}
                disabled={loopIteration.current <= 1}
                onClick={() => onStepLoopIteration(-1)}
                title="Previous iteration"
              >
                <ChevronLeft size={13} strokeWidth={1.75} />
              </button>
              <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, minWidth: 38, textAlign: 'center' }}>
                {loopIteration.current} / {loopIteration.total}
              </span>
              <button
                className="btn btn-ghost"
                style={{ height: 22, padding: '0 4px' }}
                disabled={loopIteration.current >= loopIteration.total}
                onClick={() => onStepLoopIteration(1)}
                title="Next iteration"
              >
                <ChevronRight size={13} strokeWidth={1.75} />
              </button>
            </div>
          )}

          {cursorNote && vizMode === 'live' && (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {cursorNote}
            </span>
          )}
        </div>
      </div>

      {/* Clearly Labeled Generated Test Inputs & Current Call Strip in Function Focus Mode */}
      {functionFocus && (functionFocus.args.length > 0 || (functionFocus.repeatCount ?? 1) > 1) && (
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
          {(functionFocus.repeatCount ?? 1) > 1 && (
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 5,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              Call {step?.callNumber ?? 1} of {functionFocus.repeatCount}
            </span>
          )}
          {functionFocus.args.length > 0 && (() => {
            const curCallIdx = Math.max(0, (step?.callNumber ?? 1) - 1);
            const activeArgs =
              functionFocus.perCallArgs && functionFocus.perCallArgs[curCallIdx]
                ? functionFocus.perCallArgs[curCallIdx]
                : curCallIdx === 0
                  ? functionFocus.args
                  : functionFocus.args.map((arg) => {
                      if (arg.kind === 'primitive' && /^-?\d+$/.test(arg.value.trim())) {
                        const baseNum = Number(arg.value.trim());
                        const stepVal = baseNum === 0 ? 10 : Math.max(5, Math.abs(baseNum));
                        return { ...arg, value: String(baseNum + curCallIdx * stepVal) };
                      }
                      return arg;
                    });
            return (
              <>
                <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Test Inputs:</span>
                {activeArgs.map((a, i) => (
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
              </>
            );
          })()}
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
          {effectiveView === 'objects' && (
            <ObjectPointerVisualizer
              step={step}
              prevStep={prevStep}
              labelMode={labelMode}
              pinnedPositions={pinnedPositions}
              onPinnedPositionsChange={setPinnedPositions}
              positionsLocked={positionsLocked}
              onPositionsLockedChange={setPositionsLocked}
            />
          )}
          {effectiveView === 'linked-list' && (
            <>
              <ObjectPointerVisualizer
                step={step}
                prevStep={prevStep}
                labelMode={labelMode}
                pinnedPositions={pinnedPositions}
                onPinnedPositionsChange={setPinnedPositions}
                positionsLocked={positionsLocked}
                onPositionsLockedChange={setPositionsLocked}
              />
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

          {platformWarnings.length > 0 && (
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', padding: '6px 10px', background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 6 }}>
              Platform note: {platformWarnings.join(' ')}
            </div>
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
