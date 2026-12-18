import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ExecuteRequest,
  MemoryLeakWarning,
  RuntimeErrorInfo,
  TraceResponse,
  TraceStep,
} from '../../shared/types.js';
import { compileCppToBinary } from './cppEngine.js';
import { enrichTraceSteps } from './traceAnalyzer.js';

interface LiveSession {
  id: string;
  child: ChildProcess;
  traceFile: string;
  runDir: string;
  sourceLines: string[];
  functionFocus: ExecuteRequest['functionFocus'];
  compilerLabel: string;
  compileTimeMs: number;
  platformWarnings: string[];
  readOffset: number;
  partialLine: string;
  rawSteps: TraceStep[];
  stdout: string;
  runtimeError?: RuntimeErrorInfo;
  memoryLeaks: MemoryLeakWarning[];
  truncated: boolean;
  exited: boolean;
  idleTimer: NodeJS.Timeout | null;
}

const sessions = new Map<string, LiveSession>();
const IDLE_TIMEOUT_MS = Number(process.env.CODETRACE_IDLE_TIMEOUT_MS || 120_000);

function cleanupSession(id: string): void {
  const s = sessions.get(id);
  if (!s) return;
  if (s.idleTimer) clearTimeout(s.idleTimer);
  sessions.delete(id);
  try {
    if (!s.exited) s.child.kill('SIGKILL');
  } catch {
    // ignore
  }
  fs.rm(s.runDir, { recursive: true, force: true }).catch(() => {});
}

function resetIdleTimer(s: LiveSession): void {
  if (s.idleTimer) clearTimeout(s.idleTimer);
  s.idleTimer = setTimeout(() => {
    cleanupSession(s.id);
  }, IDLE_TIMEOUT_MS);
}

/**
 * Reads any newly appended NDJSON records from `s.traceFile`.
 * Returns true if a `waiting_input` record was encountered in this read batch.
 */
async function drainTraceFile(s: LiveSession): Promise<{ sawWaitingInput: boolean; promptStdout: string }> {
  let sawWaitingInput = false;
  let promptStdout = s.stdout;

  try {
    const stat = await fs.stat(s.traceFile);
    if (stat.size <= s.readOffset) return { sawWaitingInput, promptStdout };
    const fh = await fs.open(s.traceFile, 'r');
    try {
      const len = stat.size - s.readOffset;
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, s.readOffset);
      s.readOffset = stat.size;

      const chunk = s.partialLine + buf.toString('utf8');
      const lines = chunk.split(/\r?\n/);
      s.partialLine = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const rec = JSON.parse(line);
          if (rec.record === 'step') {
            s.rawSteps.push({
              index: rec.index,
              line: rec.line,
              functionName: rec.functionName,
              event: rec.event || { kind: 'step' },
              explanation: '',
              stdout: rec.stdout || '',
              callStack: rec.callStack || [],
              globals: rec.globals || [],
              heap: rec.heap || [],
              changedVariables: [],
              stats: rec.stats,
            });
            if (rec.stdout) s.stdout = rec.stdout;
          } else if (rec.record === 'waiting_input') {
            sawWaitingInput = true;
            if (rec.stdout !== undefined) {
              s.stdout = rec.stdout;
              promptStdout = rec.stdout;
            }
          } else if (rec.record === 'runtime_error') {
            if (rec.type === 'infinite_loop') s.truncated = true;
            s.runtimeError = {
              type: rec.type || 'runtime_error',
              message: rec.message || 'Runtime error occurred',
              line: rec.line || 1,
              functionName: rec.functionName,
              explanation: `${rec.message} (line ${rec.line || 1}).`,
            };
          } else if (rec.record === 'summary') {
            s.memoryLeaks = rec.leaks || [];
            if (rec.stdout) s.stdout = rec.stdout;
          }
        } catch {
          // ignore partial line
        }
      }
    } finally {
      await fh.close();
    }
  } catch {
    // trace file not created yet
  }

  return { sawWaitingInput, promptStdout };
}

function buildResponse(
  s: LiveSession,
  status: 'waiting_input' | 'completed' | 'failed',
  execMs: number,
  waitingPrompt?: string
): TraceResponse {
  const filteredSteps =
    s.functionFocus && s.rawSteps.some((st) => st.line <= s.sourceLines.length)
      ? s.rawSteps.filter((st) => st.line <= s.sourceLines.length).map((st, idx) => ({ ...st, index: idx }))
      : s.rawSteps;

  const enriched = enrichTraceSteps(filteredSteps, s.sourceLines);

  return {
    ok: true,
    language: 'cpp',
    compiler: s.compilerLabel,
    status,
    sessionId: status === 'waiting_input' ? s.id : undefined,
    waitingPrompt: status === 'waiting_input' ? waitingPrompt : undefined,
    platformWarnings: s.platformWarnings,
    compileTimeMs: s.compileTimeMs,
    executionTimeMs: execMs,
    diagnostics: [],
    runtimeError: s.runtimeError,
    memoryLeaks: status === 'completed' ? s.memoryLeaks : [],
    danglingWarnings: enriched.danglingWarnings,
    stdout: s.stdout,
    steps: enriched.steps,
    truncated: s.truncated,
    detectedStructures: enriched.detectedStructures,
    limitations: [],
  };
}

async function waitForNextPauseOrExit(s: LiveSession, burstTimeoutMs: number): Promise<TraceResponse> {
  const start = Date.now();
  const deadline = start + burstTimeoutMs;

  while (Date.now() < deadline) {
    const { sawWaitingInput, promptStdout } = await drainTraceFile(s);
    if (sawWaitingInput && !s.exited) {
      resetIdleTimer(s);
      return buildResponse(s, 'waiting_input', Date.now() - start, promptStdout);
    }
    if (s.exited) {
      await drainTraceFile(s);
      const res = buildResponse(s, s.runtimeError ? 'failed' : 'completed', Date.now() - start);
      cleanupSession(s.id);
      return res;
    }
    await new Promise((r) => setTimeout(r, 25));
  }

  // Burst timeout exceeded without waiting_input or exit
  s.truncated = true;
  s.runtimeError = {
    type: 'timeout',
    message: `Execution timed out after ${burstTimeoutMs}ms.`,
    line: s.rawSteps[s.rawSteps.length - 1]?.line || 1,
    explanation: 'Program exceeded active execution limit without completing or requesting input.',
  };
  const res = buildResponse(s, 'failed', Date.now() - start);
  cleanupSession(s.id);
  return res;
}

export async function startInteractiveCppSession(req: ExecuteRequest): Promise<TraceResponse> {
  const maxSteps = Math.min(Math.max(req.maxSteps ?? 1500, 50), 8000);
  const burstTimeoutMs = Math.min(Math.max(req.timeoutMs ?? 6000, 500), 15000);

  const compiled = await compileCppToBinary(req);
  if (!compiled.ok) {
    return compiled.errorResponse;
  }

  const runDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codetrace-sess-'));
  const traceFile = path.join(runDir, 'trace.ndjson');
  const id = crypto.randomUUID();

  const isolatedEnv: NodeJS.ProcessEnv = {
    CODETRACE_TRACE_FILE: traceFile,
    CODETRACE_MAX_STEPS: String(maxSteps),
    CODETRACE_INTERACTIVE: '1',
  };
  if (process.platform === 'win32') {
    isolatedEnv.SYSTEMROOT = process.env.SYSTEMROOT;
    isolatedEnv.TEMP = runDir;
    isolatedEnv.TMP = runDir;
  }

  const child = spawn(compiled.exePath, [], {
    cwd: runDir,
    windowsHide: true,
    env: isolatedEnv,
  });

  const session: LiveSession = {
    id,
    child,
    traceFile,
    runDir,
    sourceLines: req.code.replace(/\r\n/g, '\n').split('\n'),
    functionFocus: req.functionFocus,
    compilerLabel: compiled.compilerLabel,
    compileTimeMs: compiled.compileTimeMs,
    platformWarnings: compiled.platformWarnings,
    readOffset: 0,
    partialLine: '',
    rawSteps: [],
    stdout: '',
    memoryLeaks: [],
    truncated: false,
    exited: false,
    idleTimer: null,
  };

  child.on('close', () => {
    session.exited = true;
  });
  child.on('error', () => {
    session.exited = true;
  });

  sessions.set(id, session);
  resetIdleTimer(session);

  // If user pre-filled stdin, feed it immediately
  if (req.stdin && req.stdin.length > 0) {
    child.stdin.write(req.stdin.endsWith('\n') ? req.stdin : req.stdin + '\n');
  }

  return waitForNextPauseOrExit(session, burstTimeoutMs);
}

export async function sendInteractiveCppInput(sessionId: string, input: string): Promise<TraceResponse> {
  const s = sessions.get(sessionId);
  if (!s || s.exited) {
    return {
      ok: false,
      language: 'cpp',
      status: 'failed',
      errorCategory: 'backend',
      compileTimeMs: 0,
      executionTimeMs: 0,
      diagnostics: [{ line: 1, column: 1, severity: 'error', message: 'Interactive session has ended or timed out.' }],
      memoryLeaks: [],
      danglingWarnings: [],
      stdout: '',
      steps: [],
      truncated: false,
      detectedStructures: [],
      limitations: [],
    };
  }

  resetIdleTimer(s);
  const payload = input.endsWith('\n') ? input : `${input}\n`;
  s.child.stdin?.write(payload);
  return waitForNextPauseOrExit(s, 6000);
}

export function stopInteractiveCppSession(sessionId: string): void {
  cleanupSession(sessionId);
}
