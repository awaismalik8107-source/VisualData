import cors from 'cors';
import express from 'express';
import type { AIAssistRequest, ExecuteRequest } from '../shared/types.js';
import { checkCppSyntax, executeCpp, getCppToolchainStatus } from '../server/engines/cppEngine.js';
import { executePython } from '../server/engines/pythonEngine.js';
import {
  executeCppInVercelSandbox,
  isVercelSandboxAvailable,
  sendVercelInteractiveInput,
  startVercelInteractiveSession,
  stopVercelInteractiveSession,
} from '../server/engines/vercelSandboxEngine.js';
import { runAIAssistant } from '../server/services/aiAssistant.js';
import { executionGuard } from '../server/middleware/rateLimit.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

const REMOTE_RUNNER = (process.env.CODETRACE_RUNNER_URL || '').replace(/\/$/, '');
const RUNNER_SECRET = process.env.CODETRACE_RUNNER_SECRET || '';

async function proxyToRunner(endpointPath: string, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (RUNNER_SECRET) headers['x-codetrace-secret'] = RUNNER_SECRET;

  const res = await fetch(`${REMOTE_RUNNER}${endpointPath}`, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

app.get('/api/health', async (_req, res) => {
  if (REMOTE_RUNNER) {
    try {
      const data = await proxyToRunner('/api/health');
      res.json({ ...data, proxied: true, executionBackend: 'remote-docker-runner' });
      return;
    } catch {
      // fall through
    }
  }
  if (isVercelSandboxAvailable()) {
    res.json({
      ok: true,
      platform: 'vercel',
      executionBackend: 'vercel-sandbox',
      engines: {
        cpp: { available: true, label: 'Vercel Sandbox (g++ C++20 microVM)' },
        python: { available: false, label: 'Requires container runner on Vercel' },
        javascript: { available: false, label: 'Planned adapter' },
      },
    });
    return;
  }
  const cpp = await getCppToolchainStatus();
  res.json({
    ok: true,
    platform: 'local',
    executionBackend: 'local',
    engines: {
      cpp,
      python: { available: true, label: 'Python 3 (sys.settrace)' },
      javascript: { available: false, label: 'Planned adapter' },
    },
  });
});

app.post('/api/check', executionGuard, async (req, res) => {
  if (REMOTE_RUNNER) {
    try {
      res.json(await proxyToRunner('/api/check', req.body));
      return;
    } catch (err) {
      res.status(502).json({
        diagnostics: [{ line: 1, column: 1, severity: 'error', message: `Runner unreachable: ${String(err)}` }],
      });
      return;
    }
  }
  try {
    const { code, language } = req.body as { code?: string; language?: string };
    if (!code || language !== 'cpp') {
      res.json({ diagnostics: [] });
      return;
    }
    res.json({ diagnostics: await checkCppSyntax(code) });
  } catch {
    res.json({ diagnostics: [] });
  }
});

app.post('/api/execute', executionGuard, async (req, res) => {
  const body = req.body as ExecuteRequest;
  if (!body || typeof body.code !== 'string') {
    res.status(400).json({ ok: false, diagnostics: [{ line: 1, column: 1, severity: 'error', message: 'Missing code payload' }] });
    return;
  }

  // 1. Remote Docker runner if explicitly configured via CODETRACE_RUNNER_URL
  if (REMOTE_RUNNER) {
    try {
      res.json(await proxyToRunner('/api/execute', body));
      return;
    } catch (err) {
      res.status(502).json({
        ok: false,
        language: body.language || 'cpp',
        compileTimeMs: 0,
        executionTimeMs: 0,
        diagnostics: [
          {
            line: 1,
            column: 1,
            severity: 'error',
            message: `Configured CODETRACE_RUNNER_URL failed: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
        memoryLeaks: [],
        danglingWarnings: [],
        stdout: '',
        steps: [],
        truncated: false,
        detectedStructures: [],
        limitations: [],
      });
      return;
    }
  }

  // 2. Vercel Sandbox (isolated Firecracker Linux microVM with real g++ C++20)
  if (body.language === 'cpp' && isVercelSandboxAvailable()) {
    try {
      res.json(await executeCppInVercelSandbox(body));
      return;
    } catch (err) {
      res.status(500).json({
        ok: false,
        language: 'cpp',
        compiler: 'Vercel Sandbox (g++ C++20)',
        compileTimeMs: 0,
        executionTimeMs: 0,
        diagnostics: [
          {
            line: 1,
            column: 1,
            severity: 'error',
            message:
              `Vercel Sandbox execution failed: ${err instanceof Error ? err.message : String(err)}. ` +
              'Ensure Vercel Sandbox is enabled on your Vercel project or configure CODETRACE_RUNNER_URL.',
          },
        ],
        memoryLeaks: [],
        danglingWarnings: [],
        stdout: '',
        steps: [],
        truncated: false,
        detectedStructures: [],
        limitations: [],
      });
      return;
    }
  }

  // 3. Local native compiler fallback (local dev / container host)
  try {
    if (body.language === 'cpp') {
      res.json(await executeCpp(body));
      return;
    }
    if (body.language === 'python') {
      res.json(await executePython(body));
      return;
    }
    res.status(400).json({ ok: false, diagnostics: [{ line: 1, column: 1, severity: 'error', message: 'Unsupported language' }] });
  } catch (err) {
    res.status(500).json({
      ok: false,
      language: body.language || 'cpp',
      compileTimeMs: 0,
      executionTimeMs: 0,
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message: err instanceof Error ? err.message : 'Execution failed',
        },
      ],
      memoryLeaks: [],
      danglingWarnings: [],
      stdout: '',
      steps: [],
      truncated: false,
      detectedStructures: [],
      limitations: [],
    });
  }
});

app.post('/api/session/start', executionGuard, async (req, res) => {
  if (REMOTE_RUNNER) {
    try {
      res.json(await proxyToRunner('/api/session/start', req.body));
      return;
    } catch (err) {
      res.status(502).json({
        ok: false,
        status: 'failed',
        errorCategory: 'backend',
        diagnostics: [{ line: 1, column: 1, severity: 'error', message: `Runner unreachable: ${String(err)}` }],
      });
      return;
    }
  }
  // On Vercel Sandbox, start a compile-once persistent Firecracker microVM session!
  const body = req.body as ExecuteRequest;
  if (body.language === 'cpp' && isVercelSandboxAvailable()) {
    try {
      res.json(await startVercelInteractiveSession(body));
      return;
    } catch (err) {
      res.status(500).json({
        ok: false,
        status: 'failed',
        errorCategory: 'backend',
        diagnostics: [{ line: 1, column: 1, severity: 'error', message: String(err) }],
      });
      return;
    }
  }
  res.json(await executeCpp(body));
});

app.post('/api/session/input', executionGuard, async (req, res) => {
  if (REMOTE_RUNNER) {
    res.json(await proxyToRunner('/api/session/input', req.body));
    return;
  }
  const { sessionId, input, code, language, functionFocus } = req.body as {
    sessionId?: string;
    input?: string;
    code?: string;
    language?: ExecuteRequest['language'];
    functionFocus?: ExecuteRequest['functionFocus'];
  };
  if (sessionId && typeof input === 'string' && code && language === 'cpp' && isVercelSandboxAvailable()) {
    try {
      res.json(await sendVercelInteractiveInput(sessionId, input, code, functionFocus));
      return;
    } catch (err) {
      res.status(500).json({
        ok: false,
        status: 'failed',
        errorCategory: 'backend',
        diagnostics: [{ line: 1, column: 1, severity: 'error', message: String(err) }],
      });
      return;
    }
  }
  res.status(400).json({
    ok: false,
    status: 'failed',
    errorCategory: 'unsupported',
    diagnostics: [{ line: 1, column: 1, severity: 'error', message: 'Interactive input requires Vercel Sandbox or a persistent runner.' }],
  });
});

app.post('/api/session/stop', async (req, res) => {
  const { sessionId } = req.body as { sessionId?: string };
  if (REMOTE_RUNNER) {
    await proxyToRunner('/api/session/stop', req.body).catch(() => {});
  } else if (sessionId && isVercelSandboxAvailable()) {
    await stopVercelInteractiveSession(sessionId).catch(() => {});
  }
  res.json({ ok: true });
});

app.post('/api/ai/assist', async (req, res) => {
  try {
    res.json(await runAIAssistant(req.body as AIAssistRequest));
  } catch (err) {
    res.status(500).json({
      ok: false,
      source: 'local-heuristic',
      mode: 'learning',
      summary: 'Assistant failed',
      details: [err instanceof Error ? err.message : 'Unknown error'],
    });
  }
});

export default app;
