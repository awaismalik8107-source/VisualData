import fs from 'node:fs/promises';
import path from 'node:path';
import { Sandbox } from '@vercel/sandbox';
import type {
  CompilerDiagnostic,
  ExecuteRequest,
  MemoryLeakWarning,
  RuntimeErrorInfo,
  TraceResponse,
  TraceStep,
} from '../../shared/types.js';
import { instrumentCpp } from './cppInstrumenter.js';
import { enrichTraceSteps } from './traceAnalyzer.js';
import { buildFunctionFocusHarness } from './functionHarness.js';

const BASE_SANDBOX_NAME = process.env.VERCEL_SANDBOX_BASE_NAME || 'codetrace-cpp20-base';
let baseReadyPromise: Promise<void> | null = null;
let cachedRuntimeHeader: string | null = null;

async function loadRuntimeHeader(): Promise<string> {
  if (cachedRuntimeHeader) return cachedRuntimeHeader;
  const candidates = [
    path.resolve(process.cwd(), 'server/runtime/codetrace_runtime.hpp'),
    path.resolve(process.cwd(), '../server/runtime/codetrace_runtime.hpp'),
  ];
  for (const p of candidates) {
    try {
      cachedRuntimeHeader = await fs.readFile(p, 'utf8');
      return cachedRuntimeHeader;
    } catch {
      // try next candidate
    }
  }
  throw new Error('Could not locate codetrace_runtime.hpp in deployment bundle.');
}

function parseGppDiagnostics(output: string): CompilerDiagnostic[] {
  const diags: CompilerDiagnostic[] = [];
  const seen = new Set<string>();
  for (const raw of output.split(/\r?\n/)) {
    const m = raw.match(/user\.cpp:(\d+):(\d+):\s*(error|warning|note):\s*(.+)$/i);
    if (m) {
      const line = Number(m[1]);
      const column = Number(m[2]);
      const severity = m[3].toLowerCase() as 'error' | 'warning' | 'note';
      const message = m[4].trim();
      const key = `${line}:${severity}:${message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      diags.push({ line, column, severity, message });
      if (diags.length >= 8) break;
    }
  }
  return diags;
}

/**
 * Ensures a persistent base sandbox with `g++` (C++20) exists once.
 * Every user job then forks an isolated, network-denied Firecracker microVM from this base.
 */
async function ensureCppBaseSandbox(): Promise<void> {
  if (!baseReadyPromise) {
    baseReadyPromise = (async () => {
      const base = await Sandbox.getOrCreate({
        name: BASE_SANDBOX_NAME,
        persistent: true,
        timeout: 120_000,
        resources: { vcpus: 1 },
        onCreate: async (sbx) => {
          // Support both Ubuntu/Debian (apt-get) and Amazon Linux (dnf) base images
          const check = await sbx.runCommand('sh', ['-c', 'command -v g++']);
          if (check.exitCode !== 0) {
            const install = await sbx.runCommand({
              cmd: 'sh',
              args: [
                '-c',
                'if command -v apt-get >/dev/null 2>&1; then apt-get update -qq && apt-get install -y -qq g++; elif command -v dnf >/dev/null 2>&1; then dnf install -y -q gcc-c++; else exit 1; fi',
              ],
              sudo: true,
            });
            if (install.exitCode !== 0) {
              throw new Error(`Failed to install g++ in Vercel Sandbox: ${await install.stderr()}`);
            }
          }
        },
      });
      await base.stop().catch(() => {});
    })().catch((err) => {
      baseReadyPromise = null;
      throw err;
    });
  }
  return baseReadyPromise;
}

export function isVercelSandboxAvailable(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_OIDC_TOKEN ||
      (process.env.VERCEL_TOKEN && process.env.VERCEL_TEAM_ID && process.env.VERCEL_PROJECT_ID)
  );
}

/**
 * Compiles and executes user C++20 code inside an isolated, per-job Firecracker microVM
 * via @vercel/sandbox with network access completely denied (`networkPolicy: 'deny-all'`),
 * zero server secrets injected, and strict CPU/memory/time limits.
 */
export async function executeCppInVercelSandbox(
  req: ExecuteRequest,
  interactiveStopOnEof = false
): Promise<TraceResponse> {
  const maxSteps = Math.min(Math.max(req.maxSteps ?? 1500, 50), 6000);
  const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 5000, 500), 10_000);

  let effectiveCode = req.code;
  if (req.functionFocus) {
    const harness = buildFunctionFocusHarness(req.code, req.functionFocus);
    if (harness.error) {
      return {
        ok: false,
        language: 'cpp',
        compiler: 'Vercel Sandbox (g++ C++20)',
        compileTimeMs: 0,
        executionTimeMs: 0,
        diagnostics: [{ line: 1, column: 1, severity: 'error', message: harness.error }],
        memoryLeaks: [],
        danglingWarnings: [],
        stdout: '',
        steps: [],
        truncated: false,
        detectedStructures: [],
        limitations: [harness.error],
      };
    }
    effectiveCode = harness.code;
  }

  const runtimeHeader = await loadRuntimeHeader();
  const instrumented = instrumentCpp(effectiveCode);

  await ensureCppBaseSandbox();

  const compileStart = Date.now();
  const job = await Sandbox.fork({
    sourceSandbox: BASE_SANDBOX_NAME,
    persistent: false,
    networkPolicy: 'deny-all',
    timeout: 45_000,
    resources: { vcpus: 1 },
  });

  try {
    await job.runCommand('mkdir', ['-p', '/tmp/ct']);
    await job.writeFiles([
      { path: '/tmp/ct/codetrace_runtime.hpp', content: Buffer.from(runtimeHeader, 'utf8') },
      { path: '/tmp/ct/instrumented.cpp', content: Buffer.from(instrumented.code, 'utf8') },
      { path: '/tmp/ct/user.cpp', content: Buffer.from(req.code, 'utf8') },
      { path: '/tmp/ct/stdin.txt', content: Buffer.from(req.stdin || '', 'utf8') },
    ]);

    const compileRes = await job.runCommand(
      'g++',
      ['-std=c++20', '-O1', '-I/tmp/ct', '-o', '/tmp/ct/program', '/tmp/ct/instrumented.cpp'],
      { timeoutMs: 15_000 }
    );
    const compileTimeMs = Date.now() - compileStart;

    if (compileRes.exitCode !== 0) {
      const checkRes = await job.runCommand(
        'g++',
        ['-std=c++20', '-fsyntax-only', '/tmp/ct/user.cpp'],
        { timeoutMs: 10_000 }
      );
      const diagText = (await checkRes.stderr()) + '\n' + (await compileRes.stderr());
      let diagnostics = parseGppDiagnostics(diagText);
      if (diagnostics.length === 0) {
        diagnostics = [
          {
            line: 1,
            column: 1,
            severity: 'error',
            message: diagText.trim().slice(0, 800) || 'Compilation failed.',
          },
        ];
      }
      return {
        ok: false,
        language: 'cpp',
        compiler: 'Vercel Sandbox (g++ C++20)',
        compileTimeMs,
        executionTimeMs: 0,
        diagnostics,
        memoryLeaks: [],
        danglingWarnings: [],
        stdout: '',
        steps: [],
        truncated: false,
        detectedStructures: [],
        limitations: [],
      };
    }

    const execStart = Date.now();
    let timedOut = false;
    let runStdout = '';
    try {
      const runEnv: Record<string, string> = {
        CODETRACE_TRACE_FILE: '/tmp/ct/trace.ndjson',
        CODETRACE_MAX_STEPS: String(maxSteps),
      };
      if (interactiveStopOnEof) {
        runEnv.CODETRACE_INTERACTIVE_STOP_ON_EOF = '1';
      }
      const runRes = await job.runCommand({
        cmd: 'sh',
        args: ['-c', 'ulimit -v 262144; ulimit -f 4096; ulimit -u 64; /tmp/ct/program < /tmp/ct/stdin.txt'],
        env: runEnv,
        timeoutMs,
      });
      runStdout = await runRes.stdout();
    } catch {
      timedOut = true;
    }
    const executionTimeMs = Date.now() - execStart;

    const rawSteps: TraceStep[] = [];
    let runtimeError: RuntimeErrorInfo | undefined;
    let memoryLeaks: MemoryLeakWarning[] = [];
    let traceStdout = runStdout;
    let waitingForInput = false;
    let waitingPrompt = '';
    let truncated = false;

    const traceBuf = await job.readFileToBuffer({ path: '/tmp/ct/trace.ndjson' }).catch(() => null);
    if (traceBuf) {
      for (const line of traceBuf.toString('utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const rec = JSON.parse(line);
          if (rec.record === 'step') {
            rawSteps.push({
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
          } else if (rec.record === 'waiting_input') {
            waitingForInput = true;
            waitingPrompt = rec.stdout ?? traceStdout;
            traceStdout = waitingPrompt;
          } else if (rec.record === 'runtime_error') {
            if (rec.type === 'infinite_loop') truncated = true;
            runtimeError = {
              type: rec.type || 'runtime_error',
              message: rec.message || 'Runtime error occurred',
              line: rec.line || 1,
              functionName: rec.functionName,
              explanation: `${rec.message} (line ${rec.line || 1}).`,
            };
          } else if (rec.record === 'summary') {
            memoryLeaks = rec.leaks || [];
            if (rec.stdout) traceStdout = rec.stdout;
          }
        } catch {
          // ignore partial NDJSON line
        }
      }
    }

    if (timedOut && !runtimeError) {
      truncated = true;
      runtimeError = {
        type: 'timeout',
        message: `Execution timed out after ${timeoutMs}ms.`,
        line: rawSteps[rawSteps.length - 1]?.line || 1,
        explanation: 'Program exceeded configured execution timeout inside sandbox.',
      };
    }

    const sourceLines = req.code.replace(/\r\n/g, '\n').split('\n');
    const filteredSteps =
      req.functionFocus && rawSteps.some((s) => s.line <= sourceLines.length)
        ? rawSteps.filter((s) => s.line <= sourceLines.length).map((s, idx) => ({ ...s, index: idx }))
        : rawSteps;
    const enriched = enrichTraceSteps(filteredSteps, sourceLines);

    return {
      ok: true,
      language: 'cpp',
      compiler: 'Vercel Sandbox (g++ C++20)',
      status: waitingForInput ? 'waiting_input' : runtimeError ? 'failed' : 'completed',
      sessionId: waitingForInput ? 'vercel-stateless' : undefined,
      waitingPrompt: waitingForInput ? waitingPrompt : undefined,
      compileTimeMs,
      executionTimeMs,
      diagnostics: [],
      runtimeError,
      memoryLeaks: waitingForInput ? [] : memoryLeaks,
      danglingWarnings: enriched.danglingWarnings,
      stdout: traceStdout,
      steps: enriched.steps,
      truncated,
      detectedStructures: enriched.detectedStructures,
      limitations: [],
    };
  } finally {
    await job.stop().catch(() => {});
  }
}
