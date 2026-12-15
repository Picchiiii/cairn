import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Calendar, Command, LayoutGrid, Lock, Moon, Sun, Sunrise, Wallet, Briefcase } from 'lucide-react';
import { api, ApiError, hasNativeToken, onUnauthorized } from './lib/api';
import { relTime } from './lib/dates';
import { hasVerifier, lockNow, startLockWatch, useLocked } from './lib/lock';
import { startNotifications } from './lib/notifications';
import { isNative } from './lib/platform';
import { ROUTES, navigate, useRoute, type RoutePath } from './lib/router';
import { markOnboarded, seedEssentials, seedExample } from './lib/seed';
import { applyTheme, useSettings } from './lib/settings';
import { get, totalRecords } from './lib/store';
import { startSync, syncNow, useSync } from './lib/sync';
import { LockScreen, LoginScreen, Logo } from './components/Auth';
import { CommandPalette } from './components/CommandPalette';
import { Overlay, UIHost, openCustom } from './components/ui';

const pages: Record<RoutePath, React.LazyExoticComponent<() => React.ReactElement>> = {
  today: lazy(() => import('./pages/Today')),
  work: lazy(() => import('./pages/Work')),
  calendar: lazy(() => import('./pages/Calendar')),
  groceries: lazy(() => import('./pages/Groceries')),
  selfcare: lazy(() => import('./pages/SelfCare')),
  fitness: lazy(() => import('./pages/Fitness')),
  notebook: lazy(() => import('./pages/Notebook')),
  money: lazy(() => import('./pages/Money')),
  rules: lazy(() => import('./pages/Rules')),
  insights: lazy(() => import('./pages/Insights')),
  settings: lazy(() => import('./pages/Settings')),
};

type Phase = 'boot' | 'login' | 'ready';

export default function App({ initialPhase }: { initialPhase: Phase }) {
  const [phase, setPhase] = useState<Phase>(initialPhase);
  const [reason, setReason] = useState<string>();
  const locked = useLocked();

  useEffect(() => onUnauthorized(() => { setReason('Your session ended. Sign in again; nothing on this device was lost.'); setPhase('login'); }), []);

  useEffect(() => {
    if (phase !== 'ready') return;
    startSync();
    startLockWatch();
    startNotifications();
    syncNow().finally(() => {
      if (!get('settings', 'onboarding') && totalRecords() === 0) openCustom((close) => <Onboarding close={close} />);
      else seedEssentials();
    });
  }, [phase]);

  if (phase === 'boot') return null;
  if (phase === 'login') return <LoginScreen reason={reason} onDone={() => { setReason(undefined); setPhase('ready'); }} />;
  if (locked) return <LockScreen onNeedLogin={() => { setReason('Too many attempts. Sign in with the server to continue.'); setPhase('login'); }} />;
  return <Shell />;
}

function Onboarding({ close }: { close: () => void }) {
  const [, saveProfile] = useSettings('profile');
  const [name, setName] = useState('');
  const go = (choice: 'example' | 'empty') => {
    if (choice === 'example') seedExample();
    else seedEssentials();
    if (name.trim()) saveProfile({ name: name.trim() });
    markOnboarded(choice);
    close();
  };
  return (
    <Overlay onClose={() => go('empty')}>
      <Logo size={40} />
      <h2 style={{ marginTop: 14 }}>Welcome to Cairn</h2>
      <p className="desc">A calm place for your days: routine, work, food, self-care, money and notes. Everything saves on this device first and syncs in the background.</p>
      <label className="field">What should we call you?
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoFocus />
      </label>
      <div className="col" style={{ marginTop: 18 }}>
        <button className="btn primary lg block" onClick={() => go('example')}>Start with an example routine</button>
        <button className="btn lg block" onClick={() => go('empty')}>Start empty</button>
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>You can edit or delete every example item later.</p>
    </Overlay>
  );
}

function SyncIndicator() {
  const s = useSync();
  const label =
    s.status === 'syncing' ? 'Syncing' : s.status === 'offline' ? (s.pending ? `Offline · ${s.pending} to sync` : 'Offline') :
    s.status === 'error' ? 'Sync issue' : s.pending ? `${s.pending} pending` : 'Synced';
  return (
    <button className="sync-pill" onClick={() => syncNow()} title={s.error ?? (s.lastSyncAt ? `Last synced ${relTime(s.lastSyncAt)}` : 'Not synced yet')}>
      <i className={`dot ${s.status === 'syncing' ? 'syncing' : s.status === 'offline' ? 'offline' : s.status === 'error' ? 'error' : ''}`} />
      <span className="hide-sm">{label}</span>
    </button>
  );
}

function Shell() {
  const { path } = useRoute();
  const [palette, setPalette] = useState(false);
  const [profile] = useSettings('profile');
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark');
  const Page = pages[path] ?? pages.today;

  const toggleTheme = useCallback(() => {
    applyTheme(dark ? 'light' : 'dark');
    setDark(!dark);
  }, [dark]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); lockNow(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  useEffect(() => {
    if (!isNative) return;
    const h = CapApp.addListener('backButton', ({ canGoBack }) => {
      if (path !== 'today') navigate('today');
      else if (!canGoBack) CapApp.minimizeApp();
    });
    return () => { h.then((x) => x.remove()); };
  }, [path]);

  const mobileTabs = [
    { path: 'today', label: 'Today', icon: <Sunrise size={19} /> },
    { path: 'work', label: 'Work', icon: <Briefcase size={19} /> },
    { path: 'calendar', label: 'Calendar', icon: <Calendar size={19} /> },
    { path: 'money', label: 'Money', icon: <Wallet size={19} /> },
  ];

  return (
    <div className="shell">
      <header className="topbar">
        <button className="avatar" onClick={() => navigate('settings')} aria-label="Settings and profile" title="Settings">
          {(profile.name || 'C').slice(0, 1).toUpperCase()}
        </button>
        <span className="brand">Cairn</span>
        <nav className="nav" aria-label="Sections">
          {ROUTES.map((r) => (
            <a key={r.path} href={`#/${r.path}`} aria-current={path === r.path ? 'page' : undefined}>{r.label}</a>
          ))}
        </nav>
        <div className="top-actions">
          <SyncIndicator />
          <button className="icon-btn" onClick={() => setPalette(true)} aria-label="Search and quick add (Ctrl K)" title="Search & quick add (Ctrl/⌘ K)"><Command size={16} /></button>
          <button className="icon-btn" onClick={toggleTheme} aria-label="Toggle theme" title="Light / dark">{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
          <button className="icon-btn" onClick={lockNow} aria-label="Lock now" title="Lock (Ctrl/⌘ Shift L)"><Lock size={16} /></button>
        </div>
      </header>
      <main className="page">
        <Suspense fallback={null}>
          <Page />
        </Suspense>
      </main>
      <nav className="bottom-nav" aria-label="Sections">
        {mobileTabs.map((t) => (
          <a key={t.path} href={`#/${t.path}`} aria-current={path === t.path ? 'page' : undefined}>{t.icon}{t.label}</a>
        ))}
        <button onClick={() => openCustom((close) => <MoreSheet close={close} />)} aria-current={mobileTabs.some((t) => t.path === path) ? undefined : 'page'}>
          <LayoutGrid size={19} />More
        </button>
      </nav>
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
      <UIHost />
    </div>
  );
}

function MoreSheet({ close }: { close: () => void }) {
  const go = (p: string) => { close(); navigate(p); };
  return (
    <Overlay onClose={close}>
      <h2>Everything</h2>
      <div className="grid grid-2" style={{ marginTop: 14 }}>
        {[...ROUTES, { path: 'settings', label: 'Settings' }].map((r) => (
          <button key={r.path} className="btn lg" onClick={() => go(r.path)}>{r.label}</button>
        ))}
      </div>
    </Overlay>
  );
}

/** Decide where to start before the first paint: works offline. */
export async function resolveStartPhase(): Promise<Phase> {
  const verifier = await hasVerifier();
  if (isNative && !hasNativeToken()) return 'login';
  try {
    await api('/auth/session');
    return 'ready';
  } catch (e) {
    const err = e as ApiError;
    // Offline but this device has been unlocked before: run local-first; the lock screen guards it.
    if (err.status === 0 && verifier) {
      lockNow();
      return 'ready';
    }
    return 'login';
  }
}
