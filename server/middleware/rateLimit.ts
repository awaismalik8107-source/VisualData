import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();
let activeExecutions = 0;

const WINDOW_MS = 60_000;
const MAX_REQ_PER_MIN = Number(process.env.CODETRACE_RATE_LIMIT || 35);
const MAX_CONCURRENT = Number(process.env.CODETRACE_MAX_CONCURRENT || 6);
const MAX_CODE_CHARS = 48_000;

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function executionGuard(req: Request, res: Response, next: NextFunction): void {
  // Optional shared secret when runner is deployed remotely behind CODETRACE_RUNNER_URL
  const requiredSecret = process.env.CODETRACE_RUNNER_SECRET;
  if (requiredSecret) {
    const provided = req.headers['x-codetrace-secret'];
    if (provided !== requiredSecret) {
      res.status(401).json({ ok: false, error: 'Unauthorized runner request.' });
      return;
    }
  }

  // Code size guard
  const code = (req.body as { code?: unknown })?.code;
  if (typeof code === 'string' && code.length > MAX_CODE_CHARS) {
    res.status(413).json({
      ok: false,
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message: `Source code exceeds maximum allowed size (${MAX_CODE_CHARS} characters).`,
        },
      ],
    });
    return;
  }

  // Per-IP sliding window rate limiter
  const ip = getClientIp(req);
  const now = Date.now();
  const bucket = buckets.get(ip) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < WINDOW_MS);
  if (bucket.timestamps.length >= MAX_REQ_PER_MIN) {
    res.status(429).json({
      ok: false,
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message: `Rate limit exceeded (${MAX_REQ_PER_MIN} executions/minute). Please wait a moment.`,
        },
      ],
    });
    return;
  }
  bucket.timestamps.push(now);
  buckets.set(ip, bucket);

  // Concurrency guard
  if (activeExecutions >= MAX_CONCURRENT) {
    res.status(503).json({
      ok: false,
      diagnostics: [
        {
          line: 1,
          column: 1,
          severity: 'error',
          message: 'Execution server busy. Please retry in a few seconds.',
        },
      ],
    });
    return;
  }

  activeExecutions++;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      activeExecutions = Math.max(0, activeExecutions - 1);
    }
  };
  res.on('finish', release);
  res.on('close', release);
  next();
}
