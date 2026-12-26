import { useEffect, useState, useSyncExternalStore } from 'react';
import { FileCheck2, HeartPulse, Keyboard, ShieldCheck } from 'lucide-react';
import { api, setToken } from '../lib/api';
import { isNative } from '../lib/platform';
import { navigate } from '../lib/router';
import { get, put, useRecord } from '../lib/store';
import { LEGAL_UPDATED, LEGAL_VERSION } from '../../shared/legal';
import { AuthLayout, LegalChecks } from './Auth';
import { Overlay } from './ui';

// ─── Terms acceptance (asked once per version of the legal documents) ───────

let pending = false;
const subs = new Set<() => void>();
/** Called with /auth/session: true when this account hasn't accepted the current terms. */
export function setTermsPending(v: boolean) {
  pending = v;
  subs.forEach((f) => f());
}
export const useTermsPending = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => pending);

export function TermsGate() {
  const [terms, setTerms] = useState(false);
  const [age, setAge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const accept = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await api('/auth/accept-terms', { body: { version: LEGAL_VERSION, confirmAge: true } });
      setTermsPending(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const signOut = async () => {
    await api('/auth/logout', { body: {} }).catch(() => {});
    await setToken(null);
    location.hash = '/welcome';
    location.reload();
  };
  return (
    <AuthLayout>
      <div className="avatar big"><FileCheck2 size={22} /></div>
      <h1>Our terms have been updated</h1>
      <p>Please review the Terms of service, Privacy notice and Cookie notice (updated {LEGAL_UPDATED}) before you continue. Your data is untouched.</p>
      <form onSubmit={accept}>
        <div className="legal-links">
          <a className="btn sm" href="#/terms" target="_blank" rel="noreferrer">Terms</a>
          <a className="btn sm" href="#/privacy" target="_blank" rel="noreferrer">Privacy</a>
          <a className="btn sm" href="#/cookies" target="_blank" rel="noreferrer">Cookies</a>
        </div>
        <LegalChecks terms={terms} setTerms={setTerms} age={age} setAge={setAge} />
        <button className="btn primary lg block" disabled={busy || !terms || !age}>{busy ? 'Saving…' : 'Accept and continue'}</button>
        <div className="auth-err" role="alert">{err}</div>
        <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>
          Don’t agree? <button type="button" className="link" onClick={signOut}>Sign out</button>. You can delete your account from Settings at any time.
        </p>
      </form>
    </AuthLayout>
  );
}

// ─── Explicit consent before recording health information ──────────────────

export const HEALTH_PATHS = ['health', 'fitness', 'selfcare'];

export function useHealthConsent() {
  const rec = useRecord('settings', 'consents');
  return Boolean(rec?.health);
}

export function HealthConsent() {
  const [ok, setOk] = useState(false);
  const agree = () => put('settings', { ...(get('settings', 'consents') ?? {}), id: 'consents', health: new Date().toISOString(), healthVersion: LEGAL_VERSION });
  return (
    <div className="consent-page fade-in">
      <div className="card consent-card">
        <div className="avatar big"><HeartPulse size={22} /></div>
        <h1>Before you track your health</h1>
        <p className="muted">Health, fitness and self-care entries (sleep, mood, symptoms, cycle and body data) are sensitive information.</p>
        <ul>
          <li>Cairn stores them only to show them to you and sync your devices. They’re never shared or used for ads.</li>
          <li>Turn on the <a className="link" href="#/settings?tab=security">vault</a> to end-to-end encrypt them so even the server can’t read them.</li>
          <li>You can delete them, or withdraw this consent, at any time.</li>
          <li>Cairn is not a medical device: it doesn’t give medical advice and must not be used for contraception or medical decisions.</li>
        </ul>
        <label className="legal-checks"><span className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
          <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
          <span>I consent to Cairn processing my health information as described in the <a className="link" href="#/privacy">Privacy notice</a>.</span>
        </span></label>
        <div className="row" style={{ marginTop: 16, gap: 8 }}>
          <button className="btn primary" disabled={!ok} onClick={agree}><ShieldCheck size={15} /> I agree</button>
          <button className="btn ghost" onClick={() => navigate('today')}>Not now</button>
        </div>
      </div>
    </div>
  );
}

// ─── Essential-storage notice on the public website ────────────────────────

export function StorageNotice() {
  const [seen, setSeen] = useState(() => isNative || localStorage.getItem('cairn.notice') === '1');
  if (seen) return null;
  return (
    <div className="storage-notice" role="region" aria-label="Cookie notice">
      <span>Cairn uses only essential storage: one sign-in cookie and on-device data so it works offline. No tracking, no ads. <a className="link" href="#/cookies">Learn more</a></span>
      <button className="btn sm primary" onClick={() => { localStorage.setItem('cairn.notice', '1'); setSeen(true); }}>Got it</button>
    </div>
  );
}

// ─── Keyboard shortcuts ─────────────────────────────────────────────────────

const SHORTCUTS: [string[], string][] = [
  [['Ctrl/⌘', 'K'], 'Search everything or quick-add'],
  [['/'], 'Open search'],
  [['?'], 'Show these shortcuts'],
  [['Ctrl/⌘', 'Shift', 'L'], 'Lock Cairn'],
  [['Alt', '1–9'], 'Jump to a section in the sidebar'],
  [['Esc'], 'Close a dialog'],
];

export function ShortcutsHelp({ close }: { close: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === '?' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return (
    <Overlay onClose={close}>
      <h2 className="row" style={{ gap: 8 }}><Keyboard size={18} /> Keyboard shortcuts</h2>
      <div className="shortcuts">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={what} className="row between"><span>{what}</span><span className="row" style={{ gap: 4 }}>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span></div>
        ))}
      </div>
      <p className="small muted">In search, start with <kbd>t</kbd> task, <kbd>r</kbd> reminder, <kbd>ev</kbd> event, <kbd>e</kbd> expense, <kbd>g</kbd> grocery, <kbd>n</kbd> note, <kbd>j</kbd> journal to quick-add.</p>
    </Overlay>
  );
}
