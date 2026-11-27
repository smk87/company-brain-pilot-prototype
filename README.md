# Company Brain Pilot

Monorepo pilot for **Cedarline Property Management** built with **React 19** (`apps/web`), **Fastify v5** + **LangGraph** + **Groq AI** (`apps/api`), and shared TypeScript contracts (`packages/shared`) using Yarn workspaces.

## Setup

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
- `DRIVE_SYNC_TTL_MS`: Automatic full-corpus cache refresh interval in milliseconds (defaults to `60000`; set `0` to disable TTL auto-refresh). Note: `users.csv` access permissions are also refreshed directly from Drive before `/api/ask`, `/api/users`, and `/api/documents` requests so Drive permission edits apply immediately.
- `GROQ_API_KEY`: Groq API key for LLM synthesis (`ChatGroq` via `@langchain/groq`). Required when answering matched questions (`POST /api/ask` returns `503` if unset).
- `GROQ_MODEL`: Groq model name (defaults to `openai/gpt-oss-120b`).
- `FEEDBACK_LOG_PATH`: Local append-only JSONL file path where wrong-answer feedback reports are stored (defaults to `apps/api/data/feedback.jsonl`; missing parent directories are created automatically).
- `PORT` / `HOST`: Fastify server bind settings (defaults to `3001` and `127.0.0.1`).

## Google Drive Folder Structure

Inside the configured Google Drive `data` folder:

- `users.csv` (or Google Sheet named `users` / `users.csv`)
- `manifest.csv` (or Google Sheet named `manifest` / `manifest.csv`)
- `documents/` subfolder containing `*.md` Markdown files (or Google Docs)

## API Endpoints

- `GET /api/health` — Service health check
- `GET /api/sync` — Latest Google Drive sync status, record counts, and warnings
- `POST /api/sync` — Force an immediate refresh from Google Drive
- `GET /api/users` — List users, roles (`Admin` | `Member`), and live `access_groups`
- `GET /api/documents?userId=<id>` — List authorized documents for a user (pre-filtered by `access_groups`)
- `POST /api/ask` — Execute trusted Q&A pipeline (`{ userId, question }`)
- `POST /api/feedback` — Submit a wrong-answer feedback report (`{ userId, question, answer, mode, refused, citations, reason, comment? }`) appended to `FEEDBACK_LOG_PATH`

## Scripts

```bash
yarn dev
yarn typecheck
yarn lint
yarn format:check
yarn build
yarn test
```
