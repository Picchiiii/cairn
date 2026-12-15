import { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, Server } from 'lucide-react';
import { api, apiBase, ApiError, setServer, setToken } from '../lib/api';
import { saveVerifier, unlock, verifyLocal } from '../lib/lock';
import { isNative } from '../lib/platform';
import { getSettings } from '../lib/settings';

export function Logo({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <rect width="48" height="48" rx="14" fill="var(--accent)" />
      <ellipse cx="24" cy="35" rx="12" ry="4.6" fill="var(--on-accent)" />
      <ellipse cx="24" cy="26.5" rx="9" ry="3.8" fill="var(--on-accent)" opacity=".75" />
      <ellipse cx="24" cy="19" rx="6.4" ry="3.1" fill="var(--on-accent)" opacity=".5" />
      <ellipse cx="24" cy="12.6" rx="4" ry="2.4" fill="var(--on-accent)" opacity=".3" />
    </svg>
  );
}

function PasswordInput({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <input
        className="input" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder="Password" autoComplete="current-password" autoFocus={autoFocus} aria-label="Password" style={{ paddingRight: 46 }}
      />
      <button type="button" className="icon-btn" style={{ position: 'absolute', right: 7, top: 7 }} onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function useCountdown(until: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  if (!until || until <= now) return null;
  const s = Math.ceil((until - now) / 1000);
  return s > 90 ? `${Math.ceil(s / 60)} min` : `${s}s`;
}

export function LoginScreen({ onDone, reason }: { onDone: () => void; reason?: string }) {
  const [password, setPassword] = useState('');
  const [server, setServerUrl] = useState(apiBase());
  const [showServer, setShowServer] = useState(isNative && !apiBase());
  const [err, setErr] = useState(reason ?? '');
  const [busy, setBusy] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const wait = useCountdown(lockedUntil);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password || busy || wait) return;
    setBusy(true);
    setErr('');
    try {
      if (isNative) await setServer(server);
      const res = await api<{ token?: string }>('/auth/login', {
        body: { password, kind: isNative ? 'native' : 'web', deviceName: isNative ? 'Android app' : navigator.userAgent.includes('Mobile') ? 'Mobile browser' : 'Browser' },
      });
      if (res.token) await setToken(res.token);
      await saveVerifier(password);
      setPassword('');
      unlock();
      onDone();
    } catch (e) {
      const ae = e as ApiError;
      if (ae.status === 429) {
        setLockedUntil(ae.body?.retryAt ?? Date.now() + 300_000);
        setErr('Too many attempts. Sign-in is paused for a while.');
      } else if (ae.status === 401) {
        if (ae.body?.retryAt) setLockedUntil(ae.body.retryAt);
        setErr('That password didn’t match.');
      } else if (ae.status === 503) setErr('The server has no password configured yet. See docs/DEPLOYMENT.md.');
      else if (ae.status === 0) setErr(isNative ? 'Can’t reach the server. Check the address and your connection.' : 'You’re offline. Sign in once online to unlock this device.');
      else setErr(ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-card fade-in">
        <Logo />
        <h1>Welcome back</h1>
        <p>Enter your password to open Cairn.</p>
        <form onSubmit={submit}>
          {showServer && (
            <label className="field">
              Server address
              <input className="input" type="url" value={server} onChange={(e) => setServerUrl(e.target.value)} placeholder="https://your-app.vercel.app" required />
            </label>
          )}
          <PasswordInput value={password} onChange={setPassword} autoFocus />
          <button className="btn primary lg block" disabled={busy || !password || Boolean(wait)}>
            {wait ? `Try again in ${wait}` : busy ? 'Checking…' : 'Sign in'}
          </button>
          <div className="auth-err" role="alert">{err}</div>
          {isNative && !showServer && (
            <button type="button" className="link row" style={{ justifyContent: 'center' }} onClick={() => setShowServer(true)}>
              <Server size={13} /> {apiBase() || 'Set server address'}
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

export function LockScreen({ onNeedLogin }: { onNeedLogin: () => void }) {
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const name = getSettings('profile').name;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    const r = await verifyLocal(password);
    setBusy(false);
    setPassword('');
    if (r === 'ok') unlock();
    else if (r === 'reset') onNeedLogin();
    else setErr('That password didn’t match.');
  }
  return (
    <div className="auth">
      <div className="auth-card fade-in">
        <div className="avatar" style={{ width: 56, height: 56, margin: '0 auto', fontSize: 20 }}><Lock size={20} /></div>
        <h1>{name ? `Locked, ${name}` : 'Cairn is locked'}</h1>
        <p>Locked after inactivity. Your data stays on this device.</p>
        <form onSubmit={submit}>
          <PasswordInput value={password} onChange={setPassword} autoFocus />
          <button className="btn primary lg block" disabled={busy || !password}>{busy ? 'Unlocking…' : 'Unlock'}</button>
          <div className="auth-err" role="alert">{err}</div>
        </form>
      </div>
    </div>
  );
}
