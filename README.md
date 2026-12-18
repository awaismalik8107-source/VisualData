# VisualData (CodeTrace)

Interactive step-by-step code execution and data structure visualizer for C++20 and Python 3.

## Local Development

```bash
npm install
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend API: `http://127.0.0.1:3001`

### Production Build

```bash
npm run build
npm start
```

## Deploying on Vercel

This repository is preconfigured with `vercel.json`, `api/index.ts`, and `@vercel/sandbox`:

### Option 1 — Vercel Sandbox (Default on Vercel, Zero External Servers)
- Automatically activates on Vercel using Vercel OIDC authentication.
- Creates a reusable base image (`codetrace-cpp20-base`) with `g++` (C++20) and forks a fresh, isolated Firecracker Linux microVM per execution job with `networkPolicy: "deny-all"`, zero server secrets, and `ulimit` memory/process/file caps.
- `vercel.json` bundles `server/runtime/**` (`codetrace_runtime.hpp`) and sets `maxDuration: 60` for `api/index.ts`.

### Option 2 — Dedicated Docker Runner (`CODETRACE_RUNNER_URL`)
If you prefer a persistent container runner (e.g. Render via `render.yaml`, Railway, Fly.io, or a VPS):
1. Deploy the included `Dockerfile` (binds `0.0.0.0:3001`, runs as non-root user `codetrace`, includes per-IP rate limiting and secret isolation).
2. In Vercel Project Environment Variables, set:
   - `CODETRACE_RUNNER_URL=https://your-runner-host`
   - Optional: `CODETRACE_RUNNER_SECRET=<shared-secret>` (set the same value on both Vercel and the container host).
