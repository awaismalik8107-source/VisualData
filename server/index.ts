import cors from 'cors';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AIAssistRequest, ExecuteRequest } from '../shared/types.js';
import { checkCppSyntax, executeCpp, getCppToolchainStatus } from './engines/cppEngine.js';
import {
  sendInteractiveCppInput,
  startInteractiveCppSession,
  stopInteractiveCppSession,
} from './engines/interactiveSession.js';
import { executePython } from './engines/pythonEngine.js';
import { runAIAssistant } from './services/aiAssistant.js';
import { executionGuard } from './middleware/rateLimit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

app.use(cors());
app.use(express.json({ limit: '256kb' }));

app.get('/api/health', async (_req, res) => {
  const cpp = await getCppToolchainStatus();
  res.json({
    ok: true,
    engines: {
      cpp,
      python: { available: true, label: 'Python 3 (sys.settrace)' },
      javascript: { available: false, label: 'Planned adapter' },
    },
  });
});

app.post('/api/check', executionGuard, async (req, res) => {
  try {
    const { code, language } = req.body as { code?: string; language?: string };
    if (!code || language !== 'cpp') {
      res.json({ diagnostics: [] });
      return;
    }
    const diagnostics = await checkCppSyntax(code);
    res.json({ diagnostics });
  } catch (err) {
    res.status(500).json({
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message: err instanceof Error ? err.message : 'Syntax check failed',
        },
      ],
    });
  }
});

app.post('/api/execute', executionGuard, async (req, res) => {
  try {
    const body = req.body as ExecuteRequest;
    if (!body || typeof body.code !== 'string') {
      res.status(400).json({ ok: false, error: 'Missing code payload' });
      return;
    }

    if (body.language === 'cpp') {
      const trace = await executeCpp(body);
      res.json(trace);
      return;
    }

    if (body.language === 'python') {
      const trace = await executePython(body);
      res.json(trace);
      return;
    }

    res.status(400).json({
      ok: false,
      language: body.language,
      compileTimeMs: 0,
      executionTimeMs: 0,
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message: `Language "${body.language}" execution adapter is scheduled next. C++ and Python are active now.`,
        },
      ],
      memoryLeaks: [],
      danglingWarnings: [],
      stdout: '',
      steps: [],
      truncated: false,
      detectedStructures: [],
      limitations: ['JavaScript execution adapter is stubbed in the multi-language architecture.'],
    });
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
          message: err instanceof Error ? err.message : 'Internal execution error',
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
  try {
    const body = req.body as ExecuteRequest;
    if (!body || typeof body.code !== 'string') {
      res.status(400).json({ ok: false, error: 'Missing code payload' });
      return;
    }
    if (body.language === 'cpp') {
      res.json(await startInteractiveCppSession(body));
      return;
    }
    res.json(await executePython(body));
  } catch (err) {
    res.status(500).json({
      ok: false,
      status: 'failed',
      errorCategory: 'backend',
      diagnostics: [{ line: 1, column: 1, severity: 'error', message: err instanceof Error ? err.message : 'Session failed' }],
    });
  }
});

app.post('/api/session/input', async (req, res) => {
  const { sessionId, input } = req.body as { sessionId?: string; input?: string };
  if (!sessionId || typeof input !== 'string') {
    res.status(400).json({ ok: false, error: 'Missing sessionId or input' });
    return;
  }
  res.json(await sendInteractiveCppInput(sessionId, input));
});

app.post('/api/session/stop', (req, res) => {
  const { sessionId } = req.body as { sessionId?: string };
  if (sessionId) stopInteractiveCppSession(sessionId);
  res.json({ ok: true });
});

app.post('/api/ai/assist', async (req, res) => {
  try {
    const body = req.body as AIAssistRequest;
    const response = await runAIAssistant(body);
    res.json(response);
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

// Serve production frontend bundle if built
const distDir = path.resolve(process.cwd(), 'dist');
app.use(express.static(distDir));
app.get('/{*splat}', (_req, res, next) => {
  res.sendFile(path.join(distDir, 'index.html'), (err) => {
    if (err) next();
  });
});

app.listen(PORT, HOST, () => {
  console.log(`[CodeTrace] Backend server listening on http://${HOST}:${PORT}`);
});
