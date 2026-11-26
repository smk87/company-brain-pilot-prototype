export interface AppConfig {
  port: number;
  host: string;
}

export const loadConfig = (overrides: Partial<AppConfig> = {}): AppConfig => {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '127.0.0.1';

  return {
    port: Number.isFinite(port) ? port : 3001,
    host,
    ...overrides,
  };
};
