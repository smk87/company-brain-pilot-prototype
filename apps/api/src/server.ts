import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { buildApp } from './app.js';
import { getRepoRoot } from './config.js';

const loadRootEnv = (): void => {
  const envPath = path.join(getRepoRoot(), '.env');
  if (!existsSync(envPath)) {
    return;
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
    if (key && !process.env[key]?.trim()) {
      process.env[key] = value;
    }
  }
};

const start = async () => {
  loadRootEnv();
  const { app, config, dataStore } = await buildApp({}, { deferInitialSync: true });

  try {
    await app.listen({ port: config.port, host: config.host });
    // Sync Google Drive in the background after binding the port so requests never hit ECONNREFUSED.
    void dataStore
      .ensureFresh()
      .then(() => {
        for (const warning of dataStore.getWarnings()) {
          app.log.warn(warning);
        }
      })
      .catch((err: unknown) => {
        app.log.error(err);
      });
  } catch (err) {
    app.log.error(err);
    process.exitCode = 1;
  }
};

void start();
