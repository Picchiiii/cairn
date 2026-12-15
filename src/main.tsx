import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App, { resolveStartPhase } from './App';
import { initApi } from './lib/api';
import { isNative } from './lib/platform';
import { applyTheme } from './lib/settings';
import { loadFromDisk } from './lib/store';
import './styles.css';

applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

async function boot() {
  await initApi();
  await loadFromDisk();
  const phase = await resolveStartPhase();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App initialPhase={phase} />
    </StrictMode>,
  );
  if (!isNative && 'serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

boot();
