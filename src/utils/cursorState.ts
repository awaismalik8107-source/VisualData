import type { TraceStep } from '../../shared/types';

export interface CursorStateSelection {
  step: TraceStep | null;
  stepIndex: number;
  prevStep: TraceStep | null;
  status: 'exact' | 'nearest' | 'unexecuted' | 'latest' | 'empty';
  occurrence?: number;
  totalOccurrences?: number;
  occurrenceStepIndices?: number[];
  note?: string;
}

/**
 * Selects the most relevant recorded runtime step for Live Visualization
 * based on the user's current editor cursor line.
 * When a line executes multiple times (e.g. while/for loop), supports stepping
 * through each iteration via `preferredOccurrence` (1-based).
 */
export function selectCursorAwareStep(
  steps: TraceStep[],
  cursorLine: number,
  sourceCode: string,
  preferredOccurrence?: number | null
): CursorStateSelection {
  if (!steps || steps.length === 0) {
    return { step: null, stepIndex: 0, prevStep: null, status: 'empty' };
  }

  const lines = sourceCode.replace(/\r\n/g, '\n').split('\n');
  const curText = (lines[cursorLine - 1] || '').trim();

  // 1. Exact matches on cursorLine
  const exactIndices: number[] = [];
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].line === cursorLine) {
      exactIndices.push(i);
    }
  }

  if (exactIndices.length > 0) {
    const occ1Based =
      preferredOccurrence && preferredOccurrence >= 1 && preferredOccurrence <= exactIndices.length
        ? preferredOccurrence
        : exactIndices.length;
    const idx = exactIndices[occ1Based - 1];
    return {
      step: steps[idx],
      stepIndex: idx,
      prevStep: idx > 0 ? steps[idx - 1] : null,
      status: 'exact',
      occurrence: occ1Based,
      totalOccurrences: exactIndices.length,
      occurrenceStepIndices: exactIndices,
      note:
        exactIndices.length > 1
          ? `Line ${cursorLine} · iter ${occ1Based} of ${exactIndices.length}`
          : `Line ${cursorLine}`,
    };
  }

  // 2. Find latest step whose line is <= cursorLine (follows program up to cursor without jumping to trailing deletes)
  let bestBeforeIdx = -1;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].line <= cursorLine) {
      bestBeforeIdx = i;
    }
  }

  // Check if cursorLine looks like an executable statement that never ran (e.g. dead branch)
  const looksExecutable =
    curText.length > 0 &&
    !curText.startsWith('//') &&
    !curText.startsWith('/*') &&
    !curText.startsWith('#') &&
    !curText.startsWith('}') &&
    !curText.startsWith('{') &&
    !/^(class|struct|public:|private:|protected:|using\s+namespace|int\s+main)/.test(curText);

  if (bestBeforeIdx >= 0) {
    // Check if there are executed lines after cursorLine (indicating cursorLine was skipped)
    const hasExecutedAfter = steps.some((s) => s.line > cursorLine);
    if (looksExecutable && hasExecutedAfter) {
      return {
        step: steps[bestBeforeIdx],
        stepIndex: bestBeforeIdx,
        prevStep: bestBeforeIdx > 0 ? steps[bestBeforeIdx - 1] : null,
        status: 'unexecuted',
        note: `Line ${cursorLine} did not execute · showing state at line ${steps[bestBeforeIdx].line}`,
      };
    }

    return {
      step: steps[bestBeforeIdx],
      stepIndex: bestBeforeIdx,
      prevStep: bestBeforeIdx > 0 ? steps[bestBeforeIdx - 1] : null,
      status: 'nearest',
      note: `State up to line ${steps[bestBeforeIdx].line}`,
    };
  }

  // 3. Cursor is above main() (e.g. editing class definition or includes):
  // Show the richest state before trailing `free` / `return` cleanup so objects stay visible.
  let bestPreCleanupIdx = steps.length - 1;
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.event.kind !== 'free' && s.event.kind !== 'return') {
      bestPreCleanupIdx = i;
      break;
    }
  }

  return {
    step: steps[bestPreCleanupIdx],
    stepIndex: bestPreCleanupIdx,
    prevStep: bestPreCleanupIdx > 0 ? steps[bestPreCleanupIdx - 1] : null,
    status: 'latest',
    note: `Showing live program state (line ${steps[bestPreCleanupIdx].line})`,
  };
}
