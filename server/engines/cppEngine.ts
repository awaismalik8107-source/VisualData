import { exec, execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
import {
  getCachedBinary,
  getCachedTrace,
  hashKey,
  setCachedBinary,
  setCachedTrace,
} from './executionCache.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = path.resolve(process.cwd(), 'server/runtime');

type CompilerKind = 'msvc' | 'g++' | 'clang++';

interface CompilerToolchain {
  kind: CompilerKind;
  command: string;
  label: string;
  env: NodeJS.ProcessEnv;
}

let cachedToolchain: CompilerToolchain | null = null;

const VCVARS_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\Auxiliary\\Build\\vcvars64.bat',
];

function execAsync(
  file: string,
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; cwd?: string; timeout?: number } = {}
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        env: opts.env,
        cwd: opts.cwd,
        timeout: opts.timeout ?? 15000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        const code = err && typeof (err as NodeJS.ErrnoException & { code?: number }).code === 'number'
          ? (err as unknown as { code: number }).code
          : err
            ? 1
            : 0;
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code });
      }
    );
  });
}

async function detectToolchain(): Promise<CompilerToolchain> {
  if (cachedToolchain) return cachedToolchain;

  // 1. Prefer g++ or clang++ if directly on PATH
  for (const bin of ['g++', 'clang++'] as const) {
    const check = await execAsync(bin, ['--version']);
    if (check.code === 0) {
      cachedToolchain = {
        kind: bin,
        command: bin,
        label: check.stdout.split('\n')[0]?.trim() || bin,
        env: { ...process.env },
      };
      return cachedToolchain;
    }
  }

  // 2. On Windows, load MSVC vcvars64.bat environment once and cache it
  if (process.platform === 'win32') {
    for (const vcvars of VCVARS_CANDIDATES) {
      try {
        await fs.access(vcvars);
        const res = await new Promise<{ stdout: string; code: number }>((resolve) => {
          exec(
            `call "${vcvars}" >nul 2>&1 && set`,
            { timeout: 20000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
            (err, stdout) => {
              resolve({ stdout: String(stdout ?? ''), code: err ? 1 : 0 });
            }
          );
        });
        if (res.code === 0 && /INCLUDE=/i.test(res.stdout)) {
          const env: NodeJS.ProcessEnv = { ...process.env };
          for (const line of res.stdout.split(/\r?\n/)) {
            const idx = line.indexOf('=');
            if (idx > 0) {
              const k = line.slice(0, idx);
              const v = line.slice(idx + 1);
              env[k] = v;
            }
          }
          cachedToolchain = {
            kind: 'msvc',
            command: 'cl.exe',
            label: 'MSVC C++20 (cl.exe x64)',
            env,
          };
          return cachedToolchain;
        }
      } catch {
        // continue checking candidates
      }
    }
  }

  throw new Error('No C++ compiler found. Install MSVC Build Tools, g++, or clang++.');
}

function suggestFixForDiagnostic(message: string): string | undefined {
  const m = message.toLowerCase();
  if (m.includes("expected ';'") || m.includes("missing ';'")) {
    return 'Add a missing semicolon (;) at the end of the statement or previous line.';
  }
  if (m.includes('undeclared identifier') || m.includes('was not declared in this scope')) {
    return 'Check variable spelling, declaration scope, or missing `#include` / `using namespace std;`.';
  }
  if (m.includes('no matching function') || m.includes('no overloaded function')) {
    return 'Verify the number and types of arguments passed to the function.';
  }
  if (m.includes('cannot convert')) {
    return 'Check for type mismatch between pointer/value or int/string types.';
  }
  if (m.includes("expected '}'") || m.includes('end-of-file found')) {
    return 'Check for an unclosed `{` brace or missing closing parenthesis `)`.';
  }
  return undefined;
}

function parseCompilerDiagnostics(output: string, kind: CompilerKind): CompilerDiagnostic[] {
  const diags: CompilerDiagnostic[] = [];
  const lines = output.split(/\r?\n/);

  for (const raw of lines) {
    if (kind === 'msvc') {
      // Example: user.cpp(12,5): error C2146: syntax error: missing ';' before identifier 'x'
      // Or: user.cpp(12): error C2065: 'x': undeclared identifier
      const m = raw.match(/user\.cpp\((\d+)(?:,(\d+))?\)\s*:\s*(error|warning|note)\s+[A-Z0-9]+:\s*(.+)$/i);
      if (m) {
        const msg = m[4].trim();
        diags.push({
          line: Number(m[1]),
          column: m[2] ? Number(m[2]) : 1,
          severity: m[3].toLowerCase() as 'error' | 'warning' | 'note',
          message: msg,
          suggestion: suggestFixForDiagnostic(msg),
        });
      }
    } else {
      // GCC/Clang: user.cpp:12:5: error: expected ';' before 'return'
      const m = raw.match(/user\.cpp:(\d+):(\d+):\s*(error|warning|note):\s*(.+)$/i);
      if (m) {
        const msg = m[4].trim();
        diags.push({
          line: Number(m[1]),
          column: Number(m[2]),
          severity: m[3].toLowerCase() as 'error' | 'warning' | 'note',
          message: msg,
          suggestion: suggestFixForDiagnostic(msg),
        });
      }
    }
  }
  return diags;
}

async function compileRawCheck(
  tc: CompilerToolchain,
  tempDir: string,
  userSource: string
): Promise<CompilerDiagnostic[]> {
  // Replace <bits/stdc++.h> for MSVC syntax checking as well
  const compatSource = userSource.replace(
    /^(\s*)#\s*include\s*<bits\/stdc\+\+\.h>/gm,
    '$1#include <iostream>\n#include <vector>\n#include <algorithm>\n#include <queue>\n#include <stack>\n#include <map>\n#include <set>\n#include <unordered_map>\n#include <unordered_set>\n#include <string>\n#include <cmath>\n#include <limits>\n#include <numeric>'
  );
  const rawFile = path.join(tempDir, 'user.cpp');
  await fs.writeFile(rawFile, compatSource, 'utf8');

  if (tc.kind === 'msvc') {
    const res = await execAsync(
      tc.command,
      ['/nologo', '/std:c++20', '/EHsc', '/Zs', rawFile],
      { env: tc.env, cwd: tempDir, timeout: 15000 }
    );
    return parseCompilerDiagnostics(res.stdout + '\n' + res.stderr, tc.kind);
  } else {
    const res = await execAsync(
      tc.command,
      ['-std=c++20', '-fsyntax-only', rawFile],
      { env: tc.env, cwd: tempDir, timeout: 15000 }
    );
    return parseCompilerDiagnostics(res.stdout + '\n' + res.stderr, tc.kind);
  }
}

export async function checkCppSyntax(code: string): Promise<CompilerDiagnostic[]> {
  const tc = await detectToolchain();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codetrace-check-'));
  try {
    return await compileRawCheck(tc, tempDir, code);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function deduplicateDiagnostics(diags: CompilerDiagnostic[]): CompilerDiagnostic[] {
  const seen = new Set<string>();
  const perLineCount = new Map<number, number>();
  const out: CompilerDiagnostic[] = [];

  // Prioritize errors before warnings/notes
  const sorted = [...diags].sort((a, b) => {
    const rank = (s: string) => (s === 'error' ? 0 : s === 'warning' ? 1 : 2);
    return rank(a.severity) - rank(b.severity) || a.line - b.line;
  });

  for (const d of sorted) {
    const key = `${d.line}:${d.severity}:${d.message}`;
    if (seen.has(key)) continue;
    const count = perLineCount.get(d.line) || 0;
    // Suppress cascading follow-on errors on the same line
    if (count >= 2) continue;
    seen.add(key);
    perLineCount.set(d.line, count + 1);
    out.push(d);
    if (out.length >= 8) break;
  }
  return out;
}

export type CompileBinaryResult =
  | {
      ok: true;
      exePath: string;
      compilerLabel: string;
      compileTimeMs: number;
      instrumentMs: number;
      platformWarnings: string[];
      binaryCacheHit: boolean;
    }
  | {
      ok: false;
      errorResponse: TraceResponse;
    };

export async function compileCppToBinary(req: ExecuteRequest): Promise<CompileBinaryResult> {
  let tc: CompilerToolchain;
  try {
    tc = await detectToolchain();
  } catch (err) {
    return {
      ok: false,
      errorResponse: {
        ok: false,
        language: 'cpp',
        status: 'failed',
        errorCategory: 'missing_compiler',
        compileTimeMs: 0,
        executionTimeMs: 0,
        diagnostics: [
          {
            line: 1,
            column: 1,
            severity: 'error',
            message: err instanceof Error ? err.message : 'No C++ compiler found.',
          },
        ],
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

  let effectiveCode = req.code;
  if (req.functionFocus) {
    const harness = buildFunctionFocusHarness(req.code, req.functionFocus);
    if (harness.error) {
      return {
        ok: false,
        errorResponse: {
          ok: false,
          language: 'cpp',
          compiler: tc.label,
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

  const codeHash = hashKey([tc.kind, instrumented.code]);
  const cachedBin = await getCachedBinary(codeHash);
  if (cachedBin) {
    return {
      ok: true,
      exePath: cachedBin.exePath,
      compilerLabel: cachedBin.compilerLabel,
      compileTimeMs: 0,
      instrumentMs,
      platformWarnings: instrumented.platformWarnings,
      binaryCacheHit: true,
    };
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codetrace-bin-'));
  const srcFile = path.join(tempDir, 'instrumented.cpp');
  const exeFile = path.join(tempDir, process.platform === 'win32' ? 'program.exe' : 'program');
  await fs.writeFile(srcFile, instrumented.code, 'utf8');

  const compileStart = Date.now();
  let compileRes: { stdout: string; stderr: string; code: number };
  if (tc.kind === 'msvc') {
    compileRes = await execAsync(
      tc.command,
      [
        '/nologo',
        '/std:c++20',
        '/EHsc',
        '/Od',
        '/W0',
        `/I${RUNTIME_DIR}`,
        `/Fe:${exeFile}`,
        srcFile,
      ],
      { env: tc.env, cwd: tempDir, timeout: 25000 }
    );
  } else {
    compileRes = await execAsync(
      tc.command,
      ['-std=c++20', '-O0', `-I${RUNTIME_DIR}`, '-o', exeFile, srcFile],
      { env: tc.env, cwd: tempDir, timeout: 25000 }
    );
  }
  const compileTimeMs = Date.now() - compileStart;

  if (compileRes.code !== 0) {
    const rawUserDiags = deduplicateDiagnostics(await compileRawCheck(tc, tempDir, req.code));
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});

    if (rawUserDiags.length === 0) {
      // Original user C++ code compiled cleanly -> internal CodeTrace instrumentation issue!
      return {
        ok: false,
        errorResponse: {
          ok: false,
          language: 'cpp',
          compiler: tc.label,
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
                'Internal CodeTrace instrumentation issue: your original C++ code compiled cleanly, but tracing hooks could not compile on this construct.',
            },
          ],
          memoryLeaks: [],
          danglingWarnings: [],
          stdout: '',
          steps: [],
          truncated: false,
          detectedStructures: [],
          limitations: [(compileRes.stdout + '\n' + compileRes.stderr).trim().slice(0, 400)],
        },
      };
    }

    return {
      ok: false,
      errorResponse: {
        ok: false,
        language: 'cpp',
        compiler: tc.label,
        status: 'failed',
        errorCategory: 'user_compile',
        platformWarnings: instrumented.platformWarnings,
        compileTimeMs,
        executionTimeMs: 0,
        diagnostics: rawUserDiags,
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

  setCachedBinary(codeHash, {
    exePath: exeFile,
    tempDir,
    compilerLabel: tc.label,
  });

  return {
    ok: true,
    exePath: exeFile,
    compilerLabel: tc.label,
    compileTimeMs,
    instrumentMs,
    platformWarnings: instrumented.platformWarnings,
    binaryCacheHit: false,
  };
}

export async function executeCpp(req: ExecuteRequest): Promise<TraceResponse> {
  const maxSteps = Math.min(Math.max(req.maxSteps ?? 1500, 50), 8000);
  const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 5000, 500), 15000);

  const traceCacheKey = hashKey(['cpp', req.code, req.stdin || '', maxSteps, req.functionFocus || null]);
  const cachedTrace = getCachedTrace(traceCacheKey);
  if (cachedTrace) return cachedTrace;

  const compiled = await compileCppToBinary(req);
  if (!compiled.ok) return compiled.errorResponse;

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codetrace-run-'));
  const traceFile = path.join(tempDir, 'trace.ndjson');
  const exeFile = compiled.exePath;
  const compileTimeMs = compiled.compileTimeMs;

  try {

    // 3. Execute compiled binary with timeout & stdin
    const execStart = Date.now();
    const runResult = await new Promise<{
      stdout: string;
      stderr: string;
      timedOut: boolean;
      exitCode: number | null;
    }>((resolve) => {
      // Strip server secrets from user binary environment (isolation)
      const isolatedEnv: NodeJS.ProcessEnv = {
        CODETRACE_TRACE_FILE: traceFile,
        CODETRACE_MAX_STEPS: String(maxSteps),
      };
      if (process.platform === 'win32') {
        isolatedEnv.SYSTEMROOT = process.env.SYSTEMROOT;
        isolatedEnv.TEMP = tempDir;
        isolatedEnv.TMP = tempDir;
      }

      const child = spawn(exeFile, [], {
        cwd: tempDir,
        windowsHide: true,
        env: isolatedEnv,
      });

      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);

      child.stdout.on('data', (chunk) => {
        if (stdout.length < 100_000) stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 100_000) stderr += chunk.toString();
      });

      if (req.stdin) {
        child.stdin.write(req.stdin);
      }
      child.stdin.end();

      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ stdout, stderr, timedOut, exitCode: code });
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        stderr += err.message;
        resolve({ stdout, stderr, timedOut, exitCode: 1 });
      });
    });

    const executionTimeMs = Date.now() - execStart;

    // 4. Parse NDJSON trace file
    const rawSteps: TraceStep[] = [];
    let runtimeError: RuntimeErrorInfo | undefined;
    let memoryLeaks: MemoryLeakWarning[] = [];
    let traceStdout = runResult.stdout;
    let truncated = false;

    try {
      const ndjson = await fs.readFile(traceFile, 'utf8');
      for (const line of ndjson.split(/\r?\n/)) {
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
          } else if (rec.record === 'runtime_error') {
            if (rec.type === 'infinite_loop') truncated = true;
            runtimeError = {
              type: rec.type || 'runtime_error',
              message: rec.message || 'Runtime error occurred',
              line: rec.line || 1,
              functionName: rec.functionName,
              explanation: explainRuntimeError(rec.type, rec.message, rec.line),
            };
          } else if (rec.record === 'summary') {
            memoryLeaks = rec.leaks || [];
            if (rec.stdout) traceStdout = rec.stdout;
          }
        } catch {
          // Skip malformed partial line if process crashed mid-write
        }
      }
    } catch {
      // No trace file produced
    }

    if (runResult.timedOut && !runtimeError) {
      truncated = true;
      const lastLine = rawSteps.length > 0 ? rawSteps[rawSteps.length - 1].line : 1;
      runtimeError = {
        type: 'timeout',
        message: `Execution timed out after ${timeoutMs}ms.`,
        line: lastLine,
        explanation:
          'Your program exceeded the configured execution timeout. Check for an infinite loop, missing base case, or waiting for additional stdin input.',
      };
    }

    const traceProcStart = Date.now();
    const sourceLines = req.code.replace(/\r\n/g, '\n').split('\n');
    const targetFullName = req.functionFocus
      ? req.functionFocus.className
        ? `${req.functionFocus.className}::${req.functionFocus.functionName}`
        : req.functionFocus.functionName
      : null;

    let callCounter = 0;
    const filteredSteps =
      req.functionFocus && rawSteps.some((s) => s.line <= sourceLines.length)
        ? rawSteps
            .filter((s) => s.line <= sourceLines.length)
            .map((s, idx) => {
              if (s.event.kind === 'call' && s.functionName === targetFullName && s.callStack.length <= 2) {
                callCounter++;
              }
              return { ...s, index: idx, callNumber: callCounter || 1 };
            })
        : rawSteps;
    const enriched = enrichTraceSteps(filteredSteps, sourceLines);
    const traceProcessMs = Date.now() - traceProcStart;

    const response: TraceResponse = {
      ok: true,
      language: 'cpp',
      compiler: compiled.compilerLabel,
      status: runtimeError ? 'failed' : 'completed',
      platformWarnings: compiled.platformWarnings,
      timings: {
        instrumentMs: compiled.instrumentMs,
        compileMs: compileTimeMs,
        executeMs: executionTimeMs,
        traceProcessMs,
        cacheHit: compiled.binaryCacheHit ? 'binary' : 'none',
      },
      compileTimeMs,
      executionTimeMs,
      diagnostics: [],
      runtimeError,
      memoryLeaks,
      danglingWarnings: enriched.danglingWarnings,
      stdout: traceStdout,
      steps: enriched.steps,
      truncated,
      detectedStructures: enriched.detectedStructures,
      limitations: [],
    };
    setCachedTrace(traceCacheKey, response);
    return response;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function explainRuntimeError(type: string, message: string, line: number): string {
  switch (type) {
    case 'null_dereference':
      return `At line ${line}, the program attempted to read or write through a null or invalid pointer. Check that pointers are initialized and checked against nullptr before dereferencing (-> or *).`;
    case 'division_by_zero':
      return `At line ${line}, the program attempted to divide or take modulo by zero. Guard denominators before dividing.`;
    case 'stack_overflow':
      return `At line ${line}, the call stack grew beyond safe limits. Verify your recursive function has a reachable base case and progresses toward it.`;
    case 'infinite_loop':
      return `Execution reached the trace step limit at line ${line}. Check your loop termination condition or increase the trace limit in settings.`;
    default:
      return `${message} (line ${line}).`;
  }
}

export async function getCppToolchainStatus(): Promise<{ available: boolean; label: string }> {
  try {
    const tc = await detectToolchain();
    return { available: true, label: tc.label };
  } catch (err) {
    return { available: false, label: err instanceof Error ? err.message : 'Unavailable' };
  }
}
