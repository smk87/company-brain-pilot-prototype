import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const POLL_INTERVAL_MS = 150;
const TIMEOUT_MS = 30_000;

const getRepoRoot = () => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '..');
};

const readRootEnv = () => {
  const envPath = path.join(getRepoRoot(), '.env');
  const parsed = {};
  if (!existsSync(envPath)) {
    return parsed;
  }

  const raw = readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const separatorIdx = trimmed.indexOf('=');
    if (separatorIdx <= 0) {
      continue;
    }
    const key = trimmed.slice(0, separatorIdx).trim();
    let value = trimmed.slice(separatorIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) {
      parsed[key] = value;
    }
  }
  return parsed;
};

const resolveHealthUrl = () => {
  const fileEnv = readRootEnv();
  const rawHost = (process.env.HOST ?? fileEnv.HOST ?? '127.0.0.1').trim();
  const host =
    !rawHost || rawHost === '0.0.0.0' || rawHost === '::' ? '127.0.0.1' : rawHost;
  const rawPort = Number((process.env.PORT ?? fileEnv.PORT ?? '3001').trim());
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 3001;
  return `http://${host}:${String(port)}/api/health`;
};

const healthUrl = resolveHealthUrl();
let stopping = false;

const handleSignal = () => {
  stopping = true;
  process.exit(130);
};

process.on('SIGINT', handleSignal);
process.on('SIGTERM', handleSignal);

const waitForApi = async () => {
  const deadline = Date.now() + TIMEOUT_MS;
  let loggedWaiting = false;

  while (!stopping) {
    try {
      const response = await fetch(healthUrl, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) {
        return;
      }
    } catch {
      // API server is still starting up.
    }

    if (Date.now() >= deadline) {
      console.error(
        `Timed out after ${String(TIMEOUT_MS / 1000)}s waiting for API at ${healthUrl}`,
      );
      process.exit(1);
    }

    if (!loggedWaiting) {
      console.log(`Waiting for API server at ${healthUrl}...`);
      loggedWaiting = true;
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
};

void waitForApi();
