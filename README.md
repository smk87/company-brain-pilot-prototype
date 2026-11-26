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

- `DATA_DIR`: Path to the dataset directory containing `manifest.csv`, `users.csv`, and `documents/*.md`. Leave empty to default to `<repo-root>/data` (see `data/README.md`).
- `MISTRAL_API_KEY`: Optional Mistral API key for LLM synthesis (`ChatMistralAI`). When omitted or empty, the Q&A pipeline runs cleanly in deterministic extractive fallback mode (`mode: "fallback"`).
- `MISTRAL_MODEL`: Mistral model name (defaults to `mistral-small-latest`).
- `PORT` / `HOST`: Fastify server bind settings (defaults to `3001` and `0.0.0.0`).

3. Place the Cedarline dataset inside `data/` (or set `DATA_DIR` to its location):

- `data/manifest.csv`
- `data/users.csv`
- `data/documents/*.md`

## API Endpoints

- `GET /api/health` — Service health check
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
