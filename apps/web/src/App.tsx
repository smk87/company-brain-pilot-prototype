import { useEffect, useState } from 'react';
import type { HealthResponse } from '@company-brain/shared';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

const App = () => {
  const [status, setStatus] = useState<'loading' | 'ok' | 'offline'>('loading');

  useEffect(() => {
    let cancelled = false;

    const checkHealth = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/health`);
        if (!res.ok) throw new Error('Health check failed');
        const data = (await res.json()) as HealthResponse;
        if (!cancelled) {
          setStatus(data.status === 'ok' ? 'ok' : 'offline');
        }
      } catch {
        if (!cancelled) {
          setStatus('offline');
        }
      }
    };

    void checkHealth();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="container">
      <h1>Company Brain Pilot</h1>
      <p>API status: {status}</p>
    </main>
  );
};

export default App;
