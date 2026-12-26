import { App as CapApp } from '@capacitor/app';
import { apiBase, defaultServer } from './api';
import { isNative } from './platform';

/**
 * In-app updates for the Android app (the website always serves the latest build).
 * Each release publishes /api/release/app.json (also /app.json). When Cairn opens or
 * comes back to the front, and "Automatic updates" is on, it checks that file and
 * offers newer versions; the download is verified natively before Android's installer
 * opens. Settings → About has "Check for updates" and the switch.
 */
export type UpdateInfo = {
  app: string; versionName: string; versionCode: number; size: number; sha256: string | null;
  url: string; notes: string[]; publishedAt: string; page: string;
};
export type CheckResult =
  | { status: 'available'; info: UpdateInfo; installed: { name: string; code: number } }
  | { status: 'latest'; installed: { name: string; code: number } }
  | { status: 'error'; message: string };

const AUTO = 'cairn.autoUpdate';
const DISMISSED = 'cairn.updateDismissed';
const LAST = 'cairn.updateCheckedAt';

export const autoUpdatesOn = () => localStorage.getItem(AUTO) !== '0';
export const setAutoUpdates = (on: boolean) => localStorage.setItem(AUTO, on ? '1' : '0');

export async function installedVersion() {
  const info = await CapApp.getInfo();
  return { name: info.version, code: Number(info.build) || 0 };
}

export async function checkForUpdate(): Promise<CheckResult> {
  try {
    const base = apiBase() || defaultServer();
    const installed = await installedVersion();
    const res = await fetch(`${base}/api/release/app.json`, { cache: 'no-store' });
    if (!res.ok) return { status: 'error', message: res.status === 404 ? 'No release has been published yet.' : `The server answered ${res.status}.` };
    const info = (await res.json()) as UpdateInfo;
    localStorage.setItem(LAST, String(Date.now()));
    return info.versionCode > installed.code ? { status: 'available', info, installed } : { status: 'latest', installed };
  } catch {
    return { status: 'error', message: 'Couldn’t check for updates. Check your connection.' };
  }
}

/** Shows the update prompt. */
export async function showUpdate(info: UpdateInfo) {
  const [{ createElement }, { openCustom }, { UpdatePrompt }] = await Promise.all([import('react'), import('../components/ui'), import('../components/Update')]);
  openCustom((close) => createElement(UpdatePrompt, { info, close, onLater: () => rememberLater(info.versionCode) }));
}

let started = false;
/** Automatic check on open and on resume (at most every 6 hours), when the switch is on. */
export function startUpdateChecks() {
  if (!isNative || started) return;
  started = true;
  const run = async (force = false) => {
    if (!autoUpdatesOn()) return;
    if (!force && Date.now() - Number(localStorage.getItem(LAST) ?? 0) < 6 * 3_600_000) return;
    const r = await checkForUpdate();
    if (r.status !== 'available') return;
    // "Later" hides this version for 3 days; a newer version shows straight away.
    const dismissed = Number(localStorage.getItem(DISMISSED) ?? 0);
    const quiet = dismissed === r.info.versionCode && Date.now() - Number(localStorage.getItem(`${DISMISSED}.at`) ?? 0) < 3 * 86_400_000;
    if (quiet) return;
    console.info(`[cairn] update available: ${r.info.versionName}`);
    showUpdate(r.info);
  };
  setTimeout(() => run(true), 4000);
  CapApp.addListener('resume', () => run());
}

export const rememberLater = (code: number) => {
  localStorage.setItem(DISMISSED, String(code));
  localStorage.setItem(`${DISMISSED}.at`, String(Date.now()));
};
