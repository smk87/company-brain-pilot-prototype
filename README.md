# Company Brain Pilot Prototype

Prototype for Company Brain Pilot of **Cedarline Property Management** built with **React 19** (`apps/web`), **Fastify v5** + **LangGraph** + **Groq AI** (`@langchain/groq`) + **Google Drive API v3** (`googleapis`) (`apps/api`), and shared TypeScript contracts (`packages/shared`) using Yarn workspaces.

## Features

- **Dynamic Google Drive Ingestion (`googleapis`)**: Syncs `users.csv`, `manifest.csv`, and `documents/*.md` (plus Google Sheets/Docs exports) on startup, automatically on `DRIVE_SYNC_TTL_MS` expiration, and manually via `POST /api/sync`.
- **Live Access Control (`users.csv`)**: Re-reads `users.csv` directly before `/api/ask`, `/api/users`, `/api/documents`, and `/api/feedback` so permission changes take effect immediately before retrieval or AI synthesis.
- **Trust-Prioritized Q&A (`StateGraph` + `ChatGroq`)**: Ranks `Approved` documents ahead of `Reference`, `Draft`, `Outdated`, and unindexed/`Unknown` files, attaches citations with direct Google Drive links (`drive_url`), and returns explicit `"I don't know"` refusals with zero citations when restricted or unsupported.
- **Wrong-Answer Feedback Logging**: Users can flag responses in the UI (`Report wrong answer`) via `POST /api/feedback`, stored in an append-only local JSONL file (`FEEDBACK_LOG_PATH`).

## Setup

Requires **Node.js `>= 22.16.0`** and **Yarn**.

1. Install dependencies:

```bash
yarn install
```

2. Configure environment variables by copying `.env.example` to `.env`:

```bash
cp .env.example .env
```

- `GOOGLE_DRIVE_FOLDER_ID`: Google Drive folder ID (or full `https://drive.google.com/drive/folders/...` URL) of the shared `data` folder containing `users.csv`, `manifest.csv`, and a `documents/` subfolder. Share the folder as **Anyone with the link (Viewer)**.
- `GOOGLE_DRIVE_API_KEY`: Google Cloud API key with the **Google Drive API** enabled.
- `DRIVE_SYNC_TTL_MS`: Automatic full-corpus cache refresh interval in milliseconds (defaults to `60000`; set `0` to disable TTL auto-refresh). `users.csv` access permissions are also refreshed directly from Drive before `/api/ask`, `/api/users`, `/api/documents`, and `/api/feedback` requests so Drive permission edits apply immediately.
- `GROQ_API_KEY`: Groq API key for LLM synthesis (`ChatGroq` via `@langchain/groq`). Required when answering matched questions (`POST /api/ask` returns `503` if unset).
- `GROQ_MODEL`: Groq model name (defaults to `openai/gpt-oss-120b`).
- `FEEDBACK_LOG_PATH`: Local append-only JSONL file path where wrong-answer feedback reports are stored (defaults to `apps/api/data/feedback.jsonl`; missing parent directories are created automatically).
- `PORT` / `HOST`: Fastify server bind settings (defaults to `3001` and `127.0.0.1`).
- `VITE_API_BASE_URL`: Optional frontend API base URL override for `apps/web` (by default Vite proxies `/api` requests to `http://127.0.0.1:3001`).

3. Start the API and web dev servers:

```bash
yarn dev
```

- Web UI: `http://localhost:5173`
- API Server: `http://127.0.0.1:3001`

## Google Drive Folder Structure

Inside the configured Google Drive `data` folder:

- `users.csv` (or Google Sheet named `users` / `users.csv`)
- `manifest.csv` (or Google Sheet named `manifest` / `manifest.csv`)
- `documents/` subfolder containing `*.md` Markdown files (or Google Docs)

## API Endpoints

- `GET /api/health` — Service health check
- `GET /api/sync` — Latest Google Drive sync status, record counts, and warnings
- `POST /api/sync` — Force an immediate full refresh from Google Drive
- `GET /api/users` — List users, roles (`Admin` | `Member`), and live `access_groups`
- `GET /api/documents?userId=<id>` — List authorized documents for a user (pre-filtered by `access_groups`)
- `POST /api/ask` — Execute trusted Q&A pipeline (`{ userId, question }`)
- `POST /api/feedback` — Submit a wrong-answer feedback report (`{ userId, question, answer, mode, refused, citations, reason, comment? }`, returns `201`) appended to `FEEDBACK_LOG_PATH`

## Scripts

```bash
yarn dev          # Start API (3001) + Web (5173) dev servers concurrently
yarn dev:api      # Start only Fastify API server
yarn dev:web      # Start only Vite web UI
yarn build        # Build shared, api, and web packages
yarn typecheck    # Run TypeScript type checking across all workspaces
yarn lint         # Run ESLint across all workspaces
yarn lint:fix     # Format and auto-fix lint issues across all workspaces
yarn format       # Format all files with Prettier
yarn format:check # Verify Prettier formatting across all workspaces
yarn test         # Run API Vitest suite
```
