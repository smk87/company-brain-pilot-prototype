import { buildApp } from './app.js';

const start = async () => {
  const { app, config } = await buildApp();

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    app.log.error(err);
    process.exitCode = 1;
  }
};

void start();
