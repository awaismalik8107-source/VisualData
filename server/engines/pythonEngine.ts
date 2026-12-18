import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  CompilerDiagnostic,
  ExecuteRequest,
  RuntimeErrorInfo,
  TraceResponse,
  TraceStep,
} from '../../shared/types.js';
import { enrichTraceSteps } from './traceAnalyzer.js';

const PYTHON_TRACER_HARNESS = `
import sys, io, json, os, traceback

MAX_STEPS = int(os.environ.get("CODETRACE_MAX_STEPS", "1500"))
TRACE_FILE = os.environ.get("CODETRACE_TRACE_FILE", "")
USER_FILE = os.environ.get("CODETRACE_USER_FILE", "")

trace_fp = open(TRACE_FILE, "w", encoding="utf-8")
stdout_buf = io.StringIO()
orig_stdout = sys.stdout

class TeeStdout:
    def write(self, s):
        stdout_buf.write(s)
        orig_stdout.write(s)
    def flush(self):
        orig_stdout.flush()

sys.stdout = TeeStdout()

steps = 0
func_calls = 0
max_depth = 0
stack_frames = []
frame_id_counter = 0

def serialize_val(v, depth=0):
    if depth > 3:
        return {"kind": "unknown", "type": type(v).__name__, "value": repr(v)[:40]}
    if v is None:
        return {"kind": "pointer", "type": "NoneType", "pointsTo": None, "value": None}
    if isinstance(v, bool):
        return {"kind": "primitive", "type": "bool", "value": v}
    if isinstance(v, (int, float)):
        return {"kind": "primitive", "type": type(v).__name__, "value": v}
    if isinstance(v, str):
        return {"kind": "string", "type": "str", "value": v[:200]}
    if isinstance(v, (list, tuple)):
        if len(v) > 0 and all(isinstance(r, (list, tuple)) for r in v[:8]):
            return {
                "kind": "matrix",
                "type": "list[list]",
                "elements": [serialize_val(r, depth + 1) for r in v[:24]]
            }
        return {
            "kind": "array",
            "type": type(v).__name__,
            "containerKind": "vector",
            "elements": [serialize_val(x, depth + 1) for x in v[:48]]
        }
    if isinstance(v, dict):
        return {
            "kind": "container",
            "type": "dict",
            "containerKind": "map",
            "elements": [
                {"kind": "struct", "type": "pair", "containerKind": "pair",
                 "fields": {"first": serialize_val(k, depth + 1), "second": serialize_val(val, depth + 1)}}
                for k, val in list(v.items())[:32]
            ]
        }
    if isinstance(v, set):
        return {
            "kind": "container",
            "type": "set",
            "containerKind": "set",
            "elements": [serialize_val(x, depth + 1) for x in list(v)[:32]]
        }
    if hasattr(v, "__dict__"):
        fields = {}
        for k, val in list(v.__dict__.items())[:10]:
            if not k.startswith("__"):
                fields[k] = serialize_val(val, depth + 1)
        return {"kind": "struct", "type": type(v).__name__, "address": hex(id(v)), "fields": fields}
    return {"kind": "unknown", "type": type(v).__name__, "value": repr(v)[:60]}

def snapshot_frames():
    out = []
    for idx, (fid, frame) in enumerate(stack_frames):
        vars_list = []
        for k, v in frame.f_locals.items():
            if k.startswith("__") or callable(v) or isinstance(v, type):
                continue
            vars_list.append({
                "name": k,
                "type": type(v).__name__,
                "address": hex(id(v)),
                "isParam": False,
                "value": serialize_val(v)
            })
        out.append({
            "id": fid,
            "functionName": frame.f_code.co_name if frame.f_code.co_name != "<module>" else "main",
            "callLine": frame.f_code.co_firstlineno,
            "activeLine": frame.f_lineno,
            "depth": idx + 1,
            "variables": vars_list
        })
    return out

def tracer(frame, event, arg):
    global steps, func_calls, max_depth, frame_id_counter
    if os.path.abspath(frame.f_code.co_filename) != os.path.abspath(USER_FILE):
        return tracer
    if steps >= MAX_STEPS:
        trace_fp.write(json.dumps({
            "record": "runtime_error",
            "type": "infinite_loop",
            "message": f"Reached max trace step limit ({MAX_STEPS}).",
            "line": frame.f_lineno,
            "functionName": frame.f_code.co_name
        }) + "\\n")
        trace_fp.flush()
        os._exit(0)

    if event == "call":
        frame_id_counter += 1
        func_calls += 1
        stack_frames.append((frame_id_counter, frame))
        if len(stack_frames) > max_depth:
            max_depth = len(stack_frames)
    elif event == "return":
        pass

    if event in ("line", "call", "return"):
        steps += 1
        snap = {
            "record": "step",
            "index": steps - 1,
            "line": frame.f_lineno,
            "functionName": frame.f_code.co_name if frame.f_code.co_name != "<module>" else "main",
            "event": {"kind": "call" if event == "call" else ("return" if event == "return" else "step"), "detail": ""},
            "stdout": stdout_buf.getvalue(),
            "callStack": snapshot_frames(),
            "globals": [],
            "heap": [],
            "stats": {
                "steps": steps, "comparisons": 0, "assignments": 0, "swaps": 0,
                "functionCalls": func_calls, "currentDepth": len(stack_frames), "maxDepth": max_depth,
                "heapAllocations": 0, "heapFrees": 0, "liveHeapBytes": 0, "peakHeapBytes": 0
            }
        }
        if event == "return" and snap["callStack"]:
            snap["callStack"][-1]["returnValue"] = serialize_val(arg)
        trace_fp.write(json.dumps(snap) + "\\n")
        trace_fp.flush()

    if event == "return" and stack_frames:
        stack_frames.pop()
    return tracer

with open(USER_FILE, "r", encoding="utf-8") as f:
    src = f.read()

try:
    code_obj = compile(src, USER_FILE, "exec")
except SyntaxError as e:
    trace_fp.write(json.dumps({
        "record": "syntax_error",
        "line": e.lineno or 1,
        "column": e.offset or 1,
        "message": str(e.msg)
    }) + "\\n")
    trace_fp.close()
    sys.exit(2)

sys.settrace(tracer)
try:
    exec(code_obj, {"__name__": "__main__"})
except Exception as e:
    sys.settrace(None)
    tb = traceback.extract_tb(e.__traceback__)
    err_line = tb[-1].lineno if tb else 1
    err_type = "division_by_zero" if isinstance(e, ZeroDivisionError) else (
        "out_of_bounds" if isinstance(e, IndexError) else (
        "stack_overflow" if isinstance(e, RecursionError) else "runtime_error"))
    trace_fp.write(json.dumps({
        "record": "runtime_error",
        "type": err_type,
        "message": f"{type(e).__name__}: {e}",
        "line": err_line,
        "functionName": tb[-1].name if tb else "main"
    }) + "\\n")
finally:
    sys.settrace(None)
    trace_fp.write(json.dumps({"record": "summary", "leaks": [], "stdout": stdout_buf.getvalue()}) + "\\n")
    trace_fp.close()
`;

export async function executePython(req: ExecuteRequest): Promise<TraceResponse> {
  const maxSteps = Math.min(Math.max(req.maxSteps ?? 1500, 50), 8000);
  const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 5000, 500), 15000);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codetrace-py-'));

  const start = Date.now();
  try {
    const userFile = path.join(tempDir, 'user.py');
    const runnerFile = path.join(tempDir, 'runner.py');
    const traceFile = path.join(tempDir, 'trace.ndjson');

    await fs.writeFile(userFile, req.code, 'utf8');
    await fs.writeFile(runnerFile, PYTHON_TRACER_HARNESS, 'utf8');

    const runResult = await new Promise<{ stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
      const isolatedEnv: NodeJS.ProcessEnv = {
        PATH: process.env.PATH,
        CODETRACE_TRACE_FILE: traceFile,
        CODETRACE_USER_FILE: userFile,
        CODETRACE_MAX_STEPS: String(maxSteps),
      };
      if (process.platform === 'win32') {
        isolatedEnv.SYSTEMROOT = process.env.SYSTEMROOT;
        isolatedEnv.TEMP = tempDir;
        isolatedEnv.TMP = tempDir;
      }

      const child = spawn('python', [runnerFile], {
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

      child.stdout.on('data', (d) => (stdout += d.toString()));
      child.stderr.on('data', (d) => (stderr += d.toString()));
      if (req.stdin) child.stdin.write(req.stdin);
      child.stdin.end();

      child.on('close', () => {
        clearTimeout(timer);
        resolve({ stdout, stderr, timedOut });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ stdout, stderr: err.message, timedOut });
      });
    });

    const executionTimeMs = Date.now() - start;
    const rawSteps: TraceStep[] = [];
    const diagnostics: CompilerDiagnostic[] = [];
    let runtimeError: RuntimeErrorInfo | undefined;
    let traceStdout = runResult.stdout;
    let truncated = false;

    try {
      const ndjson = await fs.readFile(traceFile, 'utf8');
      for (const line of ndjson.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const rec = JSON.parse(line);
        if (rec.record === 'syntax_error') {
          diagnostics.push({
            line: rec.line || 1,
            column: rec.column || 1,
            severity: 'error',
            message: rec.message || 'SyntaxError',
          });
        } else if (rec.record === 'step') {
          rawSteps.push({
            index: rec.index,
            line: rec.line,
            functionName: rec.functionName,
            event: rec.event || { kind: 'step' },
            explanation: '',
            stdout: rec.stdout || '',
            callStack: rec.callStack || [],
            globals: [],
            heap: [],
            changedVariables: [],
            stats: rec.stats,
          });
        } else if (rec.record === 'runtime_error') {
          if (rec.type === 'infinite_loop') truncated = true;
          runtimeError = {
            type: rec.type || 'runtime_error',
            message: rec.message,
            line: rec.line || 1,
            functionName: rec.functionName,
            explanation: `${rec.message} (line ${rec.line || 1}).`,
          };
        } else if (rec.record === 'summary' && rec.stdout) {
          traceStdout = rec.stdout;
        }
      }
    } catch {
      // ignore missing file
    }

    if (diagnostics.length > 0) {
      return {
        ok: false,
        language: 'python',
        compiler: 'Python 3 (sys.settrace)',
        compileTimeMs: 0,
        executionTimeMs,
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

    if (runResult.timedOut && !runtimeError) {
      truncated = true;
      runtimeError = {
        type: 'timeout',
        message: `Execution timed out after ${timeoutMs}ms.`,
        line: rawSteps[rawSteps.length - 1]?.line || 1,
        explanation: 'Program exceeded configured timeout.',
      };
    }

    const enriched = enrichTraceSteps(rawSteps, req.code.replace(/\r\n/g, '\n').split('\n'));

    return {
      ok: true,
      language: 'python',
      compiler: 'Python 3 (sys.settrace)',
      compileTimeMs: 0,
      executionTimeMs,
      diagnostics: [],
      runtimeError,
      memoryLeaks: [],
      danglingWarnings: [],
      stdout: traceStdout,
      steps: enriched.steps,
      truncated,
      detectedStructures: enriched.detectedStructures,
      limitations: ['Python uses garbage-collected object IDs rather than manual stack/heap pointers.'],
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
