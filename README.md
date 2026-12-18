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

This repository includes `vercel.json` and `api/index.ts` for one-click Vercel deployment:

1. Import this repository in [Vercel](https://vercel.com/new).
2. Framework Preset: **Vite** (auto-detected via `vercel.json`).
3. Build Command: `npm run build` · Output Directory: `dist`.
4. **C++ Execution on Vercel**:
   - Vercel serverless functions do not bundle a native `g++`/`cl.exe` compiler by default.
   - To enable live C++ compilation on your Vercel site, deploy the included `Dockerfile` on any container host (Render, Railway, Fly.io, or a VPS) and set `CODETRACE_RUNNER_URL` (in Vercel Project Environment Variables) to that server's URL (e.g. `https://your-runner.onrender.com`). Vercel's `/api/*` serverless routes will automatically proxy execution requests to it.
   - The UI, CodeMirror editor, AI Assistant, and local mode work immediately on Vercel even before attaching a C++ runner.
