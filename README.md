# Company Brain Pilot

Monorepo pilot for **Cedarline Property Management** built with **React 19** (`apps/web`), **Fastify v5** + **LangGraph** + **Mistral AI** (`apps/api`), and shared TypeScript contracts (`packages/shared`) using Yarn workspaces.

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
- `DRIVE_SYNC_TTL_MS`: Automatic cache refresh interval in milliseconds (defaults to `60000`; set `0` to disable TTL auto-refresh).
- `MISTRAL_API_KEY`: Optional Mistral API key for LLM synthesis (`ChatMistralAI`). When omitted or empty, the Q&A pipeline runs cleanly in deterministic extractive fallback mode (`mode: "fallback"`).
- `MISTRAL_MODEL`: Mistral model name (defaults to `mistral-small-latest`).
- `PORT` / `HOST`: Fastify server bind settings (defaults to `3001` and `127.0.0.1`).

## Google Drive Folder Structure

Inside the configured Google Drive `data` folder:

- `users.csv` (or Google Sheet named `users` / `users.csv`)
- `manifest.csv` (or Google Sheet named `manifest` / `manifest.csv`)
- `documents/` subfolder containing `*.md` Markdown files (or Google Docs)

## API Endpoints

- `GET /api/health` — Service health check
- `GET /api/sync` — Latest Google Drive sync status, record counts, and warnings
- `POST /api/sync` — Force an immediate refresh from Google Drive (preserving in-memory Admin role-group edits)
- `GET /api/users` — List users, roles (`Admin` | `Member`), and live `access_groups`
- `GET /api/documents?userId=<id>` — List authorized documents for a user (pre-filtered by `access_groups`)
- `POST /api/ask` — Execute trusted Q&A pipeline (`{ userId, question }`)
- `PATCH /api/users/:userId/access-groups` — Update a user's `access_groups` (`Admin` only; takes effect immediately)

## Scripts

```bash
yarn dev
yarn typecheck
yarn lint
yarn format:check
yarn build
yarn test
```
