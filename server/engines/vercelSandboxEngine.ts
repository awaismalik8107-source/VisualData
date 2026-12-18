import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Sandbox } from '@vercel/sandbox';
import type {
  CompilerDiagnostic,
  ExecuteRequest,
  FunctionFocusConfig,
  MemoryLeakWarning,
  RuntimeErrorInfo,
  TraceResponse,
  TraceStep,
} from '../../shared/types.js';
import { instrumentCpp } from './cppInstrumenter.js';
import { normalizeAndEnrichTrace } from './traceAnalyzer.js';
import { buildFunctionFocusHarness } from './functionHarness.js';

let baseReadyPromise: Promise<string> | null = null;
let cachedRuntimeHeader: string | null = null;
let cachedHeaderHash: string | null = null;

// Ephemeral fallback secret if CODETRACE_SESSION_SECRET is not explicitly configured
const SESSION_HMAC_SECRET =
  process.env.CODETRACE_SESSION_SECRET ||
  process.env.VERCEL_DEPLOYMENT_ID ||
  'codetrace-sandbox-session-hmac';

interface SignedSessionPayload {
  sandboxName: string;
  waitingSeen: number;
  issuedAt: number;
}

function signSessionToken(payload: SignedSessionPayload): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_HMAC_SECRET).update(b64).digest('hex').slice(0, 32);
  return `${b64}.${sig}`;
}

function verifySessionToken(token: string): SignedSessionPayload | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', SESSION_HMAC_SECRET).update(b64).digest('hex').slice(0, 32);
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    return JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as SignedSessionPayload;
  } catch {
    return null;
  }
}

async function loadRuntimeHeader(): Promise<{ content: string; hash: string }> {
  if (cachedRuntimeHeader && cachedHeaderHash) {
    return { content: cachedRuntimeHeader, hash: cachedHeaderHash };
  }
  const candidates = [
    path.resolve(process.cwd(), 'server/runtime/codetrace_runtime.hpp'),
    path.resolve(process.cwd(), '../server/runtime/codetrace_runtime.hpp'),
  ];
  for (const p of candidates) {
    try {
      const content = await fs.readFile(p, 'utf8');
      const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);
      cachedRuntimeHeader = content;
      cachedHeaderHash = hash;
      return { content, hash };
    } catch {
      // try next candidate
    }
  }
  throw new Error('Could not locate codetrace_runtime.hpp in deployment bundle.');
}

function parseGppDiagnostics(output: string): CompilerDiagnostic[] {
  const diags: CompilerDiagnostic[] = [];
  const seen = new Set<string>();
  const perLine = new Map<number, number>();
  for (const raw of output.split(/\r?\n/)) {
    const m = raw.match(/user\.cpp:(\d+):(\d+):\s*(error|warning|note):\s*(.+)$/i);
    if (m) {
      const line = Number(m[1]);
      const column = Number(m[2]);
      const severity = m[3].toLowerCase() as 'error' | 'warning' | 'note';
      const message = m[4].trim();
      const key = `${line}:${severity}:${message}`;
      if (seen.has(key)) continue;
      const cnt = perLine.get(line) || 0;
      if (cnt >= 2) continue;
      seen.add(key);
      perLine.set(line, cnt + 1);
      diags.push({ line, column, severity, message });
      if (diags.length >= 8) break;
    }
  }
  return diags;
}

/**
 * Ensures a versioned persistent base sandbox with `g++` (C++20) AND a precompiled
 * header `/opt/codetrace/codetrace_runtime.hpp.gch` exists once.
 * Automatically invalidates when `codetrace_runtime.hpp` changes (via 8-char content hash).
 */
async function ensureCppBaseSandbox(): Promise<string> {
  const { content, hash } = await loadRuntimeHeader();
  const baseName = process.env.VERCEL_SANDBOX_BASE_NAME || `codetrace-cpp20-pch-${hash}`;

  if (!baseReadyPromise) {
    baseReadyPromise = (async () => {
      const base = await Sandbox.getOrCreate({
        name: baseName,
        persistent: true,
        timeout: 120_000,
        resources: { vcpus: 1 },
        onCreate: async (sbx) => {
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
          // Bake codetrace_runtime.hpp + precompiled header (.gch) with -std=c++20 -O0
          await sbx.runCommand({ cmd: 'mkdir', args: ['-p', '/opt/codetrace'], sudo: true });
          await sbx.writeFiles([
            { path: '/tmp/codetrace_runtime.hpp', content: Buffer.from(content, 'utf8') },
          ]);
          await sbx.runCommand({
            cmd: 'sh',
            args: [
              '-c',
              'cp /tmp/codetrace_runtime.hpp /opt/codetrace/codetrace_runtime.hpp && g++ -std=c++20 -O0 -x c++-header /opt/codetrace/codetrace_runtime.hpp -o /opt/codetrace/codetrace_runtime.hpp.gch',
            ],
            sudo: true,
          });
        },
      });
      await base.stop().catch(() => {});
      return baseName;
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

function parseNdjsonTrace(text: string): {
  rawSteps: TraceStep[];
  waitingCount: number;
  waitingPrompt: string;
  runtimeError?: RuntimeErrorInfo;
  memoryLeaks: MemoryLeakWarning[];
  stdout: string;
  truncated: boolean;
} {
  const rawSteps: TraceStep[] = [];
  let waitingCount = 0;
  let waitingPrompt = '';
  let runtimeError: RuntimeErrorInfo | undefined;
  let memoryLeaks: MemoryLeakWarning[] = [];
  let stdout = '';
  let truncated = false;

  for (const line of text.split(/\r?\n/)) {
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
        if (rec.stdout) stdout = rec.stdout;
      } else if (rec.record === 'waiting_input') {
        waitingCount++;
        waitingPrompt = rec.stdout ?? stdout;
        stdout = waitingPrompt;
      } else if (rec.record === 'runtime_error') {
        if (rec.type === 'infinite_loop' || rec.type === 'trace_limit_reached') truncated = true;
        runtimeError = {
          type: rec.type || 'runtime_error',
          message: rec.message || 'Runtime error occurred',
          line: rec.line || 1,
          functionName: rec.functionName,
          explanation: `${rec.message} (line ${rec.line || 1}).`,
        };
      } else if (rec.record === 'summary') {
        memoryLeaks = rec.leaks || [];
        if (rec.stdout) stdout = rec.stdout;
      }
    } catch {
      // ignore partial line
    }
  }

  return { rawSteps, waitingCount, waitingPrompt, runtimeError, memoryLeaks, stdout, truncated };
}

async function compileInsideSandbox(
  job: Sandbox,
  req: ExecuteRequest
): Promise<
  | { ok: true; compileTimeMs: number; instrumentMs: number; platformWarnings: string[] }
  | { ok: false; errorResponse: TraceResponse }
> {
  let effectiveCode = req.code;
  if (req.functionFocus) {
    const harness = buildFunctionFocusHarness(req.code, req.functionFocus);
    if (harness.error) {
      return {
        ok: false,
        errorResponse: {
          ok: false,
          language: 'cpp',
          compiler: 'Vercel Sandbox (g++ C++20 PCH)',
          status: 'failed',
          errorCategory: 'unsupported',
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
        },
      };
    }
    effectiveCode = harness.code;
  }

  const instStart = Date.now();
  const instrumented = instrumentCpp(effectiveCode);
  const instrumentMs = Date.now() - instStart;

  const compileStart = Date.now();
  await job.runCommand('mkdir', ['-p', '/tmp/ct']);
  await job.writeFiles([
    { path: '/tmp/ct/instrumented.cpp', content: Buffer.from(instrumented.code, 'utf8') },
    { path: '/tmp/ct/user.cpp', content: Buffer.from(req.code, 'utf8') },
    { path: '/tmp/ct/stdin.txt', content: Buffer.from(req.stdin || '', 'utf8') },
  ]);

  // Compile with -O0 and precompiled /opt/codetrace/codetrace_runtime.hpp.gch!
  const compileRes = await job.runCommand(
    'g++',
    ['-std=c++20', '-O0', '-I/opt/codetrace', '-o', '/tmp/ct/program', '/tmp/ct/instrumented.cpp'],
    { timeoutMs: 15_000 }
  );
  const compileTimeMs = Date.now() - compileStart;

  if (compileRes.exitCode !== 0) {
    const checkRes = await job.runCommand(
      'g++',
      ['-std=c++20', '-fsyntax-only', '/tmp/ct/user.cpp'],
      { timeoutMs: 10_000 }
    );
    const userDiagText = await checkRes.stderr();
    const userDiags = parseGppDiagnostics(userDiagText);

    if (userDiags.length === 0) {
      return {
        ok: false,
        errorResponse: {
          ok: false,
          language: 'cpp',
          compiler: 'Vercel Sandbox (g++ C++20 PCH)',
          status: 'failed',
          errorCategory: 'instrumentation',
          platformWarnings: instrumented.platformWarnings,
          compileTimeMs,
          executionTimeMs: 0,
          diagnostics: [
            {
              line: 0,
              column: 1,
              severity: 'warning',
              message:
                'Internal CodeTrace instrumentation issue: your original C++ code compiled cleanly, but tracing hooks failed on this construct.',
            },
          ],
          memoryLeaks: [],
          danglingWarnings: [],
          stdout: '',
          steps: [],
          truncated: false,
          detectedStructures: [],
          limitations: [(await compileRes.stderr()).trim().slice(0, 400)],
        },
      };
    }

    return {
      ok: false,
      errorResponse: {
        ok: false,
        language: 'cpp',
        compiler: 'Vercel Sandbox (g++ C++20 PCH)',
        status: 'failed',
        errorCategory: 'user_compile',
        platformWarnings: instrumented.platformWarnings,
        compileTimeMs,
        executionTimeMs: 0,
        diagnostics: userDiags,
        memoryLeaks: [],
        danglingWarnings: [],
        stdout: '',
        steps: [],
        truncated: false,
        detectedStructures: [],
        limitations: [],
      },
    };
  }

  return {
    ok: true,
    compileTimeMs,
    instrumentMs,
    platformWarnings: instrumented.platformWarnings,
  };
}

/**
 * Standard batch execution inside an isolated Firecracker microVM (with PCH + -O0).
 */
export async function executeCppInVercelSandbox(req: ExecuteRequest): Promise<TraceResponse> {
  const maxSteps = Math.min(Math.max(req.maxSteps ?? 1500, 50), 6000);
  const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 5000, 500), 10_000);
  const baseName = await ensureCppBaseSandbox();

  const job = await Sandbox.fork({
    sourceSandbox: baseName,
    persistent: false,
    networkPolicy: 'deny-all',
    timeout: 45_000,
    resources: { vcpus: 1 },
  });

  try {
    const compiled = await compileInsideSandbox(job, req);
    if (!compiled.ok) return compiled.errorResponse;

    const execStart = Date.now();
    let timedOut = false;
    let exitCode: number | null = 0;
    let runStdout = '';
    try {
      const runRes = await job.runCommand({
        cmd: 'sh',
        args: ['-c', 'ulimit -v 262144; ulimit -f 4096; ulimit -u 64; /tmp/ct/program < /tmp/ct/stdin.txt'],
        env: {
          CODETRACE_TRACE_FILE: '/tmp/ct/trace.ndjson',
          CODETRACE_MAX_STEPS: String(maxSteps),
        },
        timeoutMs,
      });
      exitCode = runRes.exitCode;
      runStdout = await runRes.stdout();
    } catch {
      timedOut = true;
      exitCode = null;
    }
    const executionTimeMs = Date.now() - execStart;

    const traceBuf = await job.readFileToBuffer({ path: '/tmp/ct/trace.ndjson' }).catch(() => null);
    const parsed = parseNdjsonTrace(traceBuf ? traceBuf.toString('utf8') : '');
    let runtimeError = parsed.runtimeError;
    let truncated = parsed.truncated;

    if (timedOut && !runtimeError) {
      truncated = true;
      runtimeError = {
        type: 'timeout',
        message: `Execution timed out after ${timeoutMs}ms.`,
        line: parsed.rawSteps[parsed.rawSteps.length - 1]?.line || 1,
        explanation: 'Program exceeded configured execution timeout inside sandbox.',
      };
    }

    const traceProcStart = Date.now();
    const sourceLines = req.code.replace(/\r\n/g, '\n').split('\n');
    const enriched = normalizeAndEnrichTrace(parsed.rawSteps, sourceLines, req.functionFocus);
    const traceProcessMs = Date.now() - traceProcStart;

    return {
      ok: true,
      language: 'cpp',
      compiler: 'Vercel Sandbox (g++ C++20 PCH)',
      status: runtimeError ? 'failed' : 'completed',
      exitCode,
      platformWarnings: compiled.platformWarnings,
      timings: {
        instrumentMs: compiled.instrumentMs,
        compileMs: compiled.compileTimeMs,
        executeMs: executionTimeMs,
        traceProcessMs,
        cacheHit: 'none',
      },
      compileTimeMs: compiled.compileTimeMs,
      executionTimeMs,
      diagnostics: [],
      runtimeError,
      memoryLeaks: parsed.memoryLeaks,
      danglingWarnings: enriched.danglingWarnings,
      stdout: parsed.stdout || runStdout,
      steps: enriched.steps,
      truncated,
      detectedStructures: enriched.detectedStructures,
      limitations: [],
    };
  } finally {
    await job.stop().catch(() => {});
  }
}

async function pollLiveSandboxSession(
  job: Sandbox,
  sandboxName: string,
  prevWaitingCount: number,
  sourceLines: string[],
  functionFocus: FunctionFocusConfig | null | undefined,
  compileTimeMs: number,
  instrumentMs: number,
  platformWarnings: string[],
  burstTimeoutMs: number
): Promise<TraceResponse> {
  const start = Date.now();
  const deadline = start + burstTimeoutMs;

  while (Date.now() < deadline) {
    const traceBuf = await job.readFileToBuffer({ path: '/tmp/ct/trace.ndjson' }).catch(() => null);
    const exitBuf = await job.readFileToBuffer({ path: '/tmp/ct/exitcode' }).catch(() => null);
    const parsed = parseNdjsonTrace(traceBuf ? traceBuf.toString('utf8') : '');

    if (exitBuf) {
      const exitCode = Number(exitBuf.toString('utf8').trim());
      const enriched = normalizeAndEnrichTrace(parsed.rawSteps, sourceLines, functionFocus);
      await job.stop().catch(() => {});
      return {
        ok: true,
        language: 'cpp',
        compiler: 'Vercel Sandbox (g++ C++20 PCH)',
        status: parsed.runtimeError ? 'failed' : 'completed',
        exitCode: Number.isNaN(exitCode) ? 0 : exitCode,
        platformWarnings,
        timings: {
          instrumentMs,
          compileMs: compileTimeMs,
          executeMs: Date.now() - start,
          traceProcessMs: 0,
          cacheHit: 'none',
        },
        compileTimeMs,
        executionTimeMs: Date.now() - start,
        diagnostics: [],
        runtimeError: parsed.runtimeError,
        memoryLeaks: parsed.memoryLeaks,
        danglingWarnings: enriched.danglingWarnings,
        stdout: parsed.stdout,
        steps: enriched.steps,
        truncated: parsed.truncated,
        detectedStructures: enriched.detectedStructures,
        limitations: [],
      };
    }

    if (parsed.waitingCount > prevWaitingCount) {
      const enriched = normalizeAndEnrichTrace(parsed.rawSteps, sourceLines, functionFocus);
      const token = signSessionToken({
        sandboxName,
        waitingSeen: parsed.waitingCount,
        issuedAt: Date.now(),
      });
      return {
        ok: true,
        language: 'cpp',
        compiler: 'Vercel Sandbox (g++ C++20 PCH)',
        status: 'waiting_input',
        sessionId: token,
        waitingPrompt: parsed.waitingPrompt,
        platformWarnings,
        timings: {
          instrumentMs,
          compileMs: compileTimeMs,
          executeMs: Date.now() - start,
          traceProcessMs: 0,
          cacheHit: 'none',
        },
        compileTimeMs,
        executionTimeMs: Date.now() - start,
        diagnostics: [],
        runtimeError: parsed.runtimeError,
        memoryLeaks: [],
        danglingWarnings: enriched.danglingWarnings,
        stdout: parsed.stdout,
        steps: enriched.steps,
        truncated: parsed.truncated,
        detectedStructures: enriched.detectedStructures,
        limitations: [],
      };
    }

    await new Promise((r) => setTimeout(r, 80));
  }

  await job.stop().catch(() => {});
  return {
    ok: false,
    language: 'cpp',
    compiler: 'Vercel Sandbox (g++ C++20 PCH)',
    status: 'failed',
    errorCategory: 'backend',
    compileTimeMs,
    executionTimeMs: Date.now() - start,
    diagnostics: [
      {
        line: 1,
        column: 1,
        severity: 'error',
        message: `Execution timed out after ${burstTimeoutMs}ms without completing or requesting input.`,
      },
    ],
    memoryLeaks: [],
    danglingWarnings: [],
    stdout: '',
    steps: [],
    truncated: true,
    detectedStructures: [],
    limitations: [],
  };
}

/**
 * Compile-once persistent interactive execution session on Vercel Sandbox!
 * Keeps the Firecracker microVM & compiled C++ binary alive across user inputs via FIFO pipe.
 */
export async function startVercelInteractiveSession(req: ExecuteRequest): Promise<TraceResponse> {
  const maxSteps = Math.min(Math.max(req.maxSteps ?? 1500, 50), 6000);
  const burstTimeoutMs = Math.min(Math.max(req.timeoutMs ?? 6000, 1000), 12_000);
  const baseName = await ensureCppBaseSandbox();
  const sandboxName = `ct-sess-${crypto.randomUUID().slice(0, 12)}`;

  const job = await Sandbox.fork({
    sourceSandbox: baseName,
    name: sandboxName,
    persistent: false,
    networkPolicy: 'deny-all',
    timeout: 120_000, // 2 min idle session limit
    resources: { vcpus: 1 },
  });

  const compiled = await compileInsideSandbox(job, req);
  if (!compiled.ok) {
    await job.stop().catch(() => {});
    return compiled.errorResponse;
  }

  // Create FIFO pipe and launch compiled program detached so it stays alive between HTTP requests
  await job.runCommand('sh', ['-c', 'mkfifo /tmp/ct/in.fifo']);
  await job.runCommand({
    cmd: 'sh',
    args: [
      '-c',
      'exec 3<>/tmp/ct/in.fifo; ulimit -v 262144; ulimit -f 4096; /tmp/ct/program <&3 > /tmp/ct/stdout.txt 2>&1; echo $? > /tmp/ct/exitcode',
    ],
    env: {
      CODETRACE_TRACE_FILE: '/tmp/ct/trace.ndjson',
      CODETRACE_MAX_STEPS: String(maxSteps),
      CODETRACE_INTERACTIVE: '1',
    },
    detached: true,
    timeoutMs: 115_000,
  });

  // If initial stdin was provided (e.g. Delete Previous replay), feed it into the live FIFO immediately
  const preSuppliedCount = req.stdin
    ? req.stdin.replace(/\r\n/g, '\n').split('\n').filter((l) => l.length > 0).length
    : 0;
  if (req.stdin && req.stdin.length > 0) {
    await job.runCommand('sh', ['-c', 'cat /tmp/ct/stdin.txt > /tmp/ct/in.fifo']);
  }

  return pollLiveSandboxSession(
    job,
    sandboxName,
    preSuppliedCount,
    req.code.replace(/\r\n/g, '\n').split('\n'),
    req.functionFocus,
    compiled.compileTimeMs,
    compiled.instrumentMs,
    compiled.platformWarnings,
    burstTimeoutMs
  );
}

/**
 * Feeds new stdin directly into the ALREADY-RUNNING compiled C++ process inside the Vercel Sandbox.
 * Zero recompilation, zero replay, HMAC-authenticated session ownership.
 */
export async function sendVercelInteractiveInput(
  sessionId: string,
  input: string,
  code: string,
  functionFocus?: FunctionFocusConfig | null
): Promise<TraceResponse> {
  const verified = verifySessionToken(sessionId);
  if (!verified) {
    return {
      ok: false,
      language: 'cpp',
      status: 'failed',
      errorCategory: 'backend',
      compileTimeMs: 0,
      executionTimeMs: 0,
      diagnostics: [{ line: 1, column: 1, severity: 'error', message: 'Invalid or expired interactive session token.' }],
      memoryLeaks: [],
      danglingWarnings: [],
      stdout: '',
      steps: [],
      truncated: false,
      detectedStructures: [],
      limitations: [],
    };
  }

  let job: Sandbox;
  try {
    job = await Sandbox.get({ name: verified.sandboxName });
  } catch {
    return {
      ok: false,
      language: 'cpp',
      status: 'failed',
      errorCategory: 'backend',
      compileTimeMs: 0,
      executionTimeMs: 0,
      diagnostics: [{ line: 1, column: 1, severity: 'error', message: 'Interactive session expired. Please run again.' }],
      memoryLeaks: [],
      danglingWarnings: [],
      stdout: '',
      steps: [],
      truncated: false,
      detectedStructures: [],
      limitations: [],
    };
  }

  // Write input directly to the live FIFO (no shell injection: pass via positional arg $1)
  await job.runCommand('sh', ['-c', 'printf "%s\\n" "$1" > /tmp/ct/in.fifo', '_', input], { timeoutMs: 3000 });

  return pollLiveSandboxSession(
    job,
    verified.sandboxName,
    verified.waitingSeen,
    code.replace(/\r\n/g, '\n').split('\n'),
    functionFocus,
    0, // 0ms compile — compiled ONCE!
    0,
    [],
    8000
  );
}

export async function stopVercelInteractiveSession(sessionId: string): Promise<void> {
  const verified = verifySessionToken(sessionId);
  if (!verified) return;
  try {
    const job = await Sandbox.get({ name: verified.sandboxName });
    await job.stop();
  } catch {
    // already stopped
  }
}
