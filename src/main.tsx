import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App, { resolveStartPhase } from './App';
import { initApi } from './lib/api';
import { isEncryptedAtRest } from './lib/lock';
import { isNative } from './lib/platform';
import { loadFromDisk } from './lib/store';
import { applyAppearance, getAppearance } from './lib/theme';
import { loadVaultKey } from './lib/vault';
import './styles.css';

applyAppearance();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => getAppearance().mode === 'system' && applyAppearance());

async function boot() {
  await initApi();
  // An encrypted device can't read its data until the passcode unlocks it.
  if (!(await isEncryptedAtRest())) {
    await loadFromDisk();
    await loadVaultKey();
  }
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
