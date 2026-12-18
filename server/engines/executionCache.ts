import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { TraceResponse } from '../../shared/types.js';

interface CachedBinary {
  exePath: string;
  tempDir: string;
  compilerLabel: string;
  lastUsed: number;
}

const MAX_TRACE_CACHE = 40;
const MAX_BINARY_CACHE = 16;

const traceCache = new Map<string, TraceResponse>();
const binaryCache = new Map<string, CachedBinary>();

export function hashKey(parts: unknown[]): string {
  const h = crypto.createHash('sha256');
  for (const p of parts) {
    h.update(typeof p === 'string' ? p : JSON.stringify(p ?? null));
    h.update('\0');
  }
  return h.digest('hex');
}

export function getCachedTrace(key: string): TraceResponse | null {
  const hit = traceCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  traceCache.delete(key);
  traceCache.set(key, hit);
  return {
    ...hit,
    timings: hit.timings ? { ...hit.timings, cacheHit: 'trace' } : undefined,
  };
}

export function setCachedTrace(key: string, res: TraceResponse): void {
  if (!res.ok || res.status === 'waiting_input') return;
  if (traceCache.size >= MAX_TRACE_CACHE) {
    const oldest = traceCache.keys().next().value;
    if (oldest) traceCache.delete(oldest);
  }
  traceCache.set(key, res);
}

export async function getCachedBinary(codeHash: string): Promise<CachedBinary | null> {
  const hit = binaryCache.get(codeHash);
  if (!hit) return null;
  try {
    await fs.access(hit.exePath);
    hit.lastUsed = Date.now();
    binaryCache.delete(codeHash);
    binaryCache.set(codeHash, hit);
    return hit;
  } catch {
    binaryCache.delete(codeHash);
    return null;
  }
}

export function setCachedBinary(codeHash: string, entry: Omit<CachedBinary, 'lastUsed'>): void {
  if (binaryCache.size >= MAX_BINARY_CACHE) {
    const oldestKey = binaryCache.keys().next().value;
    if (oldestKey) {
      const oldest = binaryCache.get(oldestKey);
      binaryCache.delete(oldestKey);
      if (oldest) {
        fs.rm(oldest.tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
  binaryCache.set(codeHash, { ...entry, lastUsed: Date.now() });
}
