import cors from 'cors';
import express from 'express';
import type { AIAssistRequest, ExecuteRequest } from '../shared/types.js';
import { checkCppSyntax, executeCpp, getCppToolchainStatus } from '../server/engines/cppEngine.js';
import { executePython } from '../server/engines/pythonEngine.js';
import { runAIAssistant } from '../server/services/aiAssistant.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const REMOTE_RUNNER = (process.env.CODETRACE_RUNNER_URL || '').replace(/\/$/, '');

async function proxyToRunner(path: string, body?: unknown) {
  const res = await fetch(`${REMOTE_RUNNER}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

app.get('/api/health', async (_req, res) => {
  if (REMOTE_RUNNER) {
    try {
      const data = await proxyToRunner('/api/health');
      res.json({ ...data, proxied: true });
      return;
    } catch {
      // fall through to local check
    }
  }
  const cpp = await getCppToolchainStatus();
  res.json({
    ok: true,
    platform: 'vercel',
    engines: {
      cpp,
      python: { available: false, label: 'Requires container runner on Vercel' },
      javascript: { available: false, label: 'Planned adapter' },
    },
  });
});

app.post('/api/check', async (req, res) => {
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
  } catch (err) {
    res.json({
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message: err instanceof Error ? err.message : 'Compiler unavailable in serverless runtime',
        },
      ],
    });
  }
});

app.post('/api/execute', async (req, res) => {
  if (REMOTE_RUNNER) {
    try {
      res.json(await proxyToRunner('/api/execute', req.body));
      return;
    } catch (err) {
      res.status(502).json({
        ok: false,
        language: 'cpp',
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

  try {
    const body = req.body as ExecuteRequest;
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
      language: 'cpp',
      compileTimeMs: 0,
      executionTimeMs: 0,
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message:
            (err instanceof Error ? err.message : 'No C++ compiler in Vercel serverless runtime.') +
            ' Set CODETRACE_RUNNER_URL in Vercel env vars to a Docker runner (see README.md).',
        },
      ],
      memoryLeaks: [],
      danglingWarnings: [],
      stdout: '',
      steps: [],
      truncated: false,
      detectedStructures: [],
      limitations: ['Vercel serverless runtime does not include g++ natively; attach CODETRACE_RUNNER_URL for cloud C++ execution.'],
    });
  }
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
