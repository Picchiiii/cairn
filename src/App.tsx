import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { App as CapApp } from '@capacitor/app';
import {
  BarChart3, BookHeart, Briefcase, Calendar, CalendarHeart, Command, Dumbbell, HeartPulse, LayoutGrid, Lock, Moon, NotebookPen,
  Plus, ScrollText, Settings as SettingsIcon, ShoppingBasket, Sparkles, Sun, Sunrise, Timer, Wallet,
} from 'lucide-react';
import { api, ApiError, hasNativeToken, onUnauthorized, setToken } from './lib/api';
import { relTime } from './lib/dates';
import * as idb from './lib/idb';
import { isEncryptedAtRest, lockIfIdle, lockNow, onBeforeLock, startLockWatch, useLockEnabled, useLocked } from './lib/lock';
import { startNative, takePendingShare } from './lib/native';
import { startNotifications } from './lib/notifications';
import { isNative } from './lib/platform';
import { ROUTES, isPublic, navigate, useRoute, type RoutePath } from './lib/router';
import { markOnboarded, seedEssentials, seedExample } from './lib/seed';
import { useSettings } from './lib/settings';
import { flushed, get, loadFromDisk, totalRecords, wipeLocal } from './lib/store';
import { resetCursor, startSync, syncNow, useSync } from './lib/sync';
import { isDark, toggleDark, useAppearance } from './lib/theme';
import { loadVaultKey, setServerVault, useVault } from './lib/vault';
import { ForgotScreen, LockScreen, LoginScreen, Logo, ResetScreen, SignupScreen, VaultUnlock, VerifyScreen } from './components/Auth';
import { applyQuick, CommandPalette } from './components/CommandPalette';
import { parseQuickAdd } from '../shared/quickadd';
import { today } from './lib/dates';
import { put } from './lib/store';
import { Overlay, UIHost, openCustom } from './components/ui';
import { HEALTH_PATHS, HealthConsent, ShortcutsHelp, StorageNotice, TermsGate, setTermsPending, useHealthConsent, useTermsPending } from './components/Consent';

const LEGAL_PATHS = ['privacy', 'terms', 'cookies'] as const;
const lastPage = () => {
  const p = localStorage.getItem('cairn.lastPage');
  return p && (p === 'settings' || ROUTES.some((r) => r.path === p)) ? p : 'today';
};

const pages: Record<RoutePath, React.LazyExoticComponent<() => React.ReactElement>> = {
  today: lazy(() => import('./pages/Today')),
  work: lazy(() => import('./pages/Work')),
  calendar: lazy(() => import('./pages/Calendar')),
  focus: lazy(() => import('./pages/Focus')),
  health: lazy(() => import('./pages/Health')),
  groceries: lazy(() => import('./pages/Groceries')),
  selfcare: lazy(() => import('./pages/SelfCare')),
  fitness: lazy(() => import('./pages/Fitness')),
  journal: lazy(() => import('./pages/Journal')),
  notebook: lazy(() => import('./pages/Notebook')),
  money: lazy(() => import('./pages/Money')),
  life: lazy(() => import('./pages/Life')),
  rules: lazy(() => import('./pages/Rules')),
  insights: lazy(() => import('./pages/Insights')),
  settings: lazy(() => import('./pages/Settings')),
};
const Landing = lazy(() => import('./pages/public/Landing'));
const DownloadPage = lazy(() => import('./pages/public/Download'));
const Legal = lazy(() => import('./pages/public/Legal'));

export const ICONS: Record<string, ReactNode> = {
  today: <Sunrise size={17} />, work: <Briefcase size={17} />, calendar: <Calendar size={17} />, focus: <Timer size={17} />,
  health: <HeartPulse size={17} />, fitness: <Dumbbell size={17} />, selfcare: <Sparkles size={17} />, groceries: <ShoppingBasket size={17} />,
  journal: <BookHeart size={17} />, notebook: <NotebookPen size={17} />, rules: <ScrollText size={17} />, money: <Wallet size={17} />,
  life: <CalendarHeart size={17} />, insights: <BarChart3 size={17} />, settings: <SettingsIcon size={17} />,
};

export type Phase = 'boot' | 'public' | 'devlocked' | 'ready';

/** Keeps one account's data from ever mixing with another's on a shared device. */
async function adoptAccount() {
  const s = await api<{ userId: string; vault: boolean; termsVersion?: string | null; legalVersion?: string }>('/auth/session');
  setTermsPending(Boolean(s.legalVersion) && s.termsVersion !== s.legalVersion);
  const prev = await idb.getMeta<string>('userId');
  if ((prev && prev !== s.userId) || (!prev && s.userId !== 'owner' && totalRecords() > 0)) {
    const keep = await idb.getMeta('verifier');
    await wipeLocal();
    if (keep) await idb.setMeta('verifier', keep);
    await resetCursor();
  }
  await idb.setMeta('userId', s.userId);
  await setServerVault(s.vault);
}

export default function App({ initialPhase }: { initialPhase: Phase }) {
  const [phase, setPhase] = useState<Phase>(initialPhase);
  const [reason, setReason] = useState<string>();
  const locked = useLocked();
  const vault = useVault();
  const [profile] = useSettings('profile');
  const termsPending = useTermsPending();
  const { path } = useRoute();

  useEffect(() => onUnauthorized(() => { setReason('Your session ended. Sign in again; nothing on this device was lost.'); setPhase('public'); navigate('login'); }), []);
  useEffect(() => {
    const h = async () => {
      if (phase === 'devlocked') {
        await loadFromDisk();
        await loadVaultKey();
        setPhase((await resolveStartPhase(true)) === 'public' ? 'public' : 'ready');
      }
    };
    window.addEventListener('cairn:unlocked', h);
    const u = () => import('./lib/lock').then((m) => m.unlock());
    window.addEventListener('cairn:unlocked', u);
    return () => { window.removeEventListener('cairn:unlocked', h); window.removeEventListener('cairn:unlocked', u); };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'ready') return;
    onBeforeLock(async () => { await flushed(); });
    startSync();
    startLockWatch();
    startNotifications();
    startNative();
    syncNow().finally(() => {
      if (!get('settings', 'onboarding') && totalRecords() === 0) openCustom((close) => <Onboarding close={close} />);
      else seedEssentials();
    });
  }, [phase]);

  const signedIn = async () => {
    setReason(undefined);
    await adoptAccount().catch(() => {});
    setPhase('ready');
    navigate(lastPage());
  };
  const reset = () => { setReason('Too many wrong passcodes: this device was erased. Sign in to download your data again.'); setPhase('public'); navigate('login'); };

  if (phase === 'boot') return null;
  if (phase === 'devlocked') return <LockScreen onReset={reset} />;
  if (phase === 'public') return <PublicRoutes reason={reason} onSignedIn={signedIn} />;
  if (locked) return <LockScreen name={profile.name} onReset={reset} />;
  if ((LEGAL_PATHS as readonly string[]).includes(path)) return <Suspense fallback={null}><Legal kind={path as 'privacy'} /></Suspense>;
  if (termsPending) return <TermsGate />;
  if (vault.serverEnabled && !vault.unlocked) {
    return <VaultUnlock onDone={() => syncNow()} onSignOut={async () => { await api('/auth/logout', { body: {} }).catch(() => {}); await setToken(null); location.reload(); }} />;
  }
  return <Shell />;
}

function PublicRoutes({ reason, onSignedIn }: { reason?: string; onSignedIn: () => void }) {
  const { path, query } = useRoute();
  const p = isPublic(path) ? path : isNative ? 'login' : 'welcome';
  useEffect(() => { if (!isPublic(path)) navigate(p); }, [path]);
  return (
    <Suspense fallback={null}>
      {p === 'welcome' && (isNative ? <LoginScreen onDone={onSignedIn} reason={reason} /> : <Landing />)}
      {p === 'login' && <LoginScreen onDone={onSignedIn} reason={reason} />}
      {p === 'signup' && <SignupScreen onDone={onSignedIn} />}
      {p === 'forgot' && <ForgotScreen />}
      {p === 'reset' && <ResetScreen token={query.get('token') ?? ''} />}
      {p === 'verify' && <VerifyScreen token={query.get('token') ?? ''} />}
      {p === 'download' && <DownloadPage />}
      {(p === 'privacy' || p === 'terms' || p === 'cookies') && <Legal kind={p} />}
      {!['login', 'signup'].includes(p) && <StorageNotice />}
      <UIHost />
    </Suspense>
  );
}

function Onboarding({ close }: { close: () => void }) {
  const [, saveProfile] = useSettings('profile');
  const [nav, saveNav] = useSettings('nav');
  const [name, setName] = useState('');
  const [hidden, setHidden] = useState<string[]>(nav.hidden);
  const go = (choice: 'example' | 'empty') => {
    if (choice === 'example') seedExample();
    else seedEssentials();
    if (name.trim()) saveProfile({ name: name.trim() });
    saveNav({ hidden });
    markOnboarded(choice);
    close();
  };
  return (
    <Overlay onClose={() => go('empty')} className="wide">
      <Logo size={40} />
      <h2 style={{ marginTop: 14 }}>Welcome to Cairn</h2>
      <p className="desc">A calm place for your days. Everything saves on this device first and syncs in the background.</p>
      <label className="field">What should we call you?
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoFocus />
      </label>
      <div className="field" style={{ marginTop: 14 }}>
        <span>Which sections do you want? <span className="hint">· change any time in Settings</span></span>
        <div className="row wrap">
          {ROUTES.filter((r) => r.path !== 'today').map((r) => (
            <button key={r.path} type="button" className="chip" aria-pressed={!hidden.includes(r.path)} onClick={() => setHidden(hidden.includes(r.path) ? hidden.filter((x) => x !== r.path) : [...hidden, r.path])}>
              {ICONS[r.path]} {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="col" style={{ marginTop: 18 }}>
        <button className="btn primary lg block" onClick={() => go('example')}>Start with an example routine</button>
        <button className="btn lg block" onClick={() => go('empty')}>Start empty</button>
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>You can edit or delete every example item later.</p>
    </Overlay>
  );
}

function SyncIndicator({ compact }: { compact?: boolean }) {
  const s = useSync();
  const label =
    s.status === 'syncing' ? 'Syncing' : s.status === 'offline' ? (s.pending ? `Offline · ${s.pending} to sync` : 'Offline') :
    s.status === 'vault-locked' ? 'Vault locked' : s.status === 'error' ? 'Sync issue' : s.pending ? `${s.pending} pending` : 'Synced';
  return (
    <button className="sync-pill" onClick={() => syncNow()} title={s.error ?? (s.lastSyncAt ? `Last synced ${relTime(s.lastSyncAt)}` : 'Not synced yet')}>
      <i className={`dot ${s.status === 'syncing' ? 'syncing' : s.status === 'offline' ? 'offline' : s.status === 'error' || s.status === 'vault-locked' ? 'error' : ''}`} />
      {!compact && <span>{label}</span>}
    </button>
  );
}

export function useVisibleRoutes() {
  const [nav] = useSettings('nav');
  return ROUTES.filter((r) => r.path === 'today' || !nav.hidden.includes(r.path));
}

function Shell() {
  const { path } = useRoute();
  const [palette, setPalette] = useState<string | false>(false);
  const [profile] = useSettings('profile');
  const [nav] = useSettings('nav');
  const [appearance] = useAppearance();
  const lockOn = useLockEnabled();
  const visible = useVisibleRoutes();
  const Page = pages[path as RoutePath] ?? pages.today;
  const dark = isDark(appearance);
  const healthOk = useHealthConsent();
  const needsConsent = HEALTH_PATHS.includes(path) && !healthOk;

  // Reopen where you left off.
  useEffect(() => {
    if (!location.hash || location.hash === '#/' || location.hash === '#') navigate(lastPage());
  }, []);
  useEffect(() => { if (pages[path as RoutePath]) localStorage.setItem('cairn.lastPage', path); }, [path]);

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => (p === false ? '' : false)); }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); lockNow(); }
      if (typing(e.target) || e.metaKey || e.ctrlKey || document.querySelector('.overlay, [role=dialog]')) return;
      if (e.key === '/') { e.preventDefault(); setPalette(''); }
      if (e.key === '?') { e.preventDefault(); openCustom((close) => <ShortcutsHelp close={close} />); }
      if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
        const r = document.querySelectorAll<HTMLAnchorElement>('.side-nav a')[Number(e.code.slice(5)) - 1];
        if (r) { e.preventDefault(); r.click(); }
      }
    };
    const open = (e: Event) => setPalette(typeof (e as CustomEvent).detail === 'string' ? (e as CustomEvent).detail : '');
    const share = () => { const t = takePendingShare(); if (t) openCustom((close) => <ShareSheet text={t} close={close} />); };
    window.addEventListener('cairn:share', share);
    share();
    window.addEventListener('keydown', k);
    window.addEventListener('cairn:palette', open);
    return () => { window.removeEventListener('keydown', k); window.removeEventListener('cairn:palette', open); window.removeEventListener('cairn:share', share); };
  }, []);

  useEffect(() => {
    if (!isNative) return;
    const h = CapApp.addListener('backButton', ({ canGoBack }) => {
      if (path !== 'today') navigate('today');
      else if (!canGoBack) CapApp.minimizeApp();
    });
    return () => { h.then((x) => x.remove()); };
  }, [path]);

  const mobile = (nav.mobile.length ? nav.mobile : ['today', 'work', 'calendar', 'money']).filter((p) => visible.some((r) => r.path === p)).slice(0, 4);
  const groups = ['Plan', 'Body', 'Mind', 'Life'] as const;

  return (
    <div className="shell2">
      <aside className="sidebar" aria-label="Sections">
        <div className="side-top">
          <a href="#/today" className="row brand-link"><Logo size={26} /><b>Cairn</b></a>
        </div>
        <button className="side-search" onClick={() => setPalette('')}><Plus size={15} /> Quick add or search <kbd>⌘K</kbd></button>
        <nav className="side-nav">
          {groups.map((g) => {
            const items = visible.filter((r) => r.group === g);
            if (!items.length) return null;
            return (
              <div key={g} className="side-group">
                <span className="side-label">{g}</span>
                {items.map((r) => (
                  <a key={r.path} href={`#/${r.path}`} aria-current={path === r.path ? 'page' : undefined}>{ICONS[r.path]}{r.label}</a>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="side-foot">
          <a href="#/settings" aria-current={path === 'settings' ? 'page' : undefined} className="side-me">
            <span className="avatar sm">{(profile.name || 'C').slice(0, 1).toUpperCase()}</span>
            <span className="grow ellipsis">{profile.name || 'Settings'}</span>
            <SettingsIcon size={15} className="faint" />
          </a>
          <div className="row" style={{ gap: 2 }}>
            <SyncIndicator />
            <span className="grow" />
            <button className="icon-btn" onClick={toggleDark} aria-label="Toggle light or dark" title="Light / dark">{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
            {lockOn && <button className="icon-btn" onClick={lockNow} aria-label="Lock now" title="Lock (Ctrl/⌘ Shift L)"><Lock size={16} /></button>}
          </div>
        </div>
      </aside>

      <header className="topbar mobile-only">
        <a href="#/settings" className="avatar" aria-label="Settings and profile">{(profile.name || 'C').slice(0, 1).toUpperCase()}</a>
        <span className="brand">{visible.find((r) => r.path === path)?.label ?? (path === 'settings' ? 'Settings' : 'Cairn')}</span>
        <div className="top-actions">
          <SyncIndicator compact />
          <button className="icon-btn" onClick={() => setPalette('')} aria-label="Search and quick add"><Command size={16} /></button>
          <button className="icon-btn" onClick={toggleDark} aria-label="Toggle light or dark">{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
          {lockOn && <button className="icon-btn" onClick={lockNow} aria-label="Lock now"><Lock size={16} /></button>}
        </div>
      </header>

      <main className="page">
        <Suspense fallback={<div className="page-loading" />}>
          {needsConsent ? <HealthConsent /> : <Page />}
        </Suspense>
      </main>

      <nav className="bottom-nav" aria-label="Sections">
        {mobile.map((p) => {
          const r = ROUTES.find((x) => x.path === p)!;
          return <a key={p} href={`#/${p}`} aria-current={path === p ? 'page' : undefined}>{ICONS[p]}{r.label.split(' ')[0]}</a>;
        })}
        <button onClick={() => openCustom((close) => <MoreSheet close={close} />)} aria-current={mobile.includes(path) ? undefined : 'page'}>
          <LayoutGrid size={19} />More
        </button>
      </nav>
      {palette !== false && <CommandPalette initial={palette} onClose={() => setPalette(false)} />}
      <UIHost />
    </div>
  );
}

/** "Share → Cairn" from another Android app: choose what the shared text becomes. */
function ShareSheet({ text, close }: { text: string; close: () => void }) {
  const [value, setValue] = useState(text);
  const url = value.match(/https?:\/\/\S+/)?.[0];
  const save = (kind: string) => {
    const t = value.trim();
    if (!t) return close();
    const d = today();
    if (kind === 'note') { const id = put('pages', { title: t.split('\n')[0].slice(0, 60), html: t.split('\n').map((l) => `<p>${l.replace(/[<>&]/g, '')}</p>`).join('') }); navigate(`notebook?page=${id}`); }
    else if (kind === 'journal') { navigate(`journal?date=${d}`); const j = get('journal', d); put('journal', { id: d, date: d, text: `${j?.text ? `${j.text}\n\n` : ''}${t}` }); }
    else if (kind === 'media') { put('media', { title: t.replace(url ?? '', '').trim().slice(0, 120) || url, notes: url, kind: 'other', status: 'want' }); navigate('life'); }
    else if (kind === 'grocery') { for (const line of t.split(/\n|,/).map((x) => x.trim()).filter(Boolean)) { const q = parseQuickAdd(`g ${line}`, d); if (q) applyQuick(q); } }
    else { const q = parseQuickAdd(`${kind === 'reminder' ? 'r' : 't'} ${t.split('\n')[0]}`, d); if (q) applyQuick(q); }
    close();
  };
  return (
    <Overlay onClose={close}>
      <h2>Save to Cairn</h2>
      <textarea className="input textarea" rows={4} value={value} onChange={(e) => setValue(e.target.value)} aria-label="Shared text" />
      <div className="more-grid" style={{ marginTop: 14 }}>
        {[['task', 'Task', ICONS.work], ['reminder', 'Reminder', ICONS.today], ['note', 'Note', ICONS.notebook], ['grocery', 'Groceries', ICONS.groceries], ['journal', 'Journal', ICONS.journal], ['media', 'Read / watch later', ICONS.life]].map(([k, label, icon]) => (
          <button key={k as string} className="more-tile" onClick={() => save(k as string)}>{icon}<span>{label}</span></button>
        ))}
      </div>
    </Overlay>
  );
}

function MoreSheet({ close }: { close: () => void }) {
  const visible = useVisibleRoutes();
  const go = (p: string) => { close(); navigate(p); };
  return (
    <Overlay onClose={close}>
      <h2>Everything</h2>
      {(['Plan', 'Body', 'Mind', 'Life'] as const).map((g) => {
        const items = visible.filter((r) => r.group === g);
        if (!items.length) return null;
        return (
          <div key={g} style={{ marginTop: 14 }}>
            <div className="side-label" style={{ padding: '0 2px 6px' }}>{g}</div>
            <div className="more-grid">
              {items.map((r) => <button key={r.path} className="more-tile" onClick={() => go(r.path)}>{ICONS[r.path]}<span>{r.label}</span></button>)}
            </div>
          </div>
        );
      })}
      <div className="more-grid" style={{ marginTop: 14 }}>
        <button className="more-tile" onClick={() => go('settings')}>{ICONS.settings}<span>Settings</span></button>
      </div>
    </Overlay>
  );
}

/** Decide where to start before the first paint: works offline. */
export async function resolveStartPhase(afterUnlock = false): Promise<Phase> {
  if (!afterUnlock && (await isEncryptedAtRest())) return 'devlocked';
  if (isNative && !hasNativeToken()) return 'public';
  const hasLocal = Boolean(await idb.getMeta<string>('userId')) || totalRecords() > 0;
  const passcode = Boolean(await idb.getMeta('verifier'));
  try {
    await adoptAccount();
    if (passcode && !afterUnlock) lockIfIdle();
    return 'ready';
  } catch (e) {
    const err = e as ApiError;
    // Offline but this device has an account's data: run local-first.
    if (err.status === 0 && hasLocal) {
      if (passcode && !afterUnlock) lockIfIdle();
      return 'ready';
    }
    return 'public';
  }
}
