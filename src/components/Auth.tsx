import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, Server, ShieldCheck } from 'lucide-react';
import { api, apiBase, ApiError, defaultServer, deviceName, setServer, setToken } from '../lib/api';
import { attemptsLeft, verifyLocal } from '../lib/lock';
import { deviceId, isNative } from '../lib/platform';
import { navigate } from '../lib/router';
import { unlockVault } from '../lib/vault';
import { LEGAL_VERSION, MIN_AGE } from '../../shared/legal';

export function Logo({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className="logo">
      <rect width="48" height="48" rx="14" fill="var(--accent)" />
      <ellipse cx="24" cy="35" rx="12" ry="4.6" fill="var(--on-accent)" />
      <ellipse cx="24" cy="26.5" rx="9" ry="3.8" fill="var(--on-accent)" opacity=".75" />
      <ellipse cx="24" cy="19" rx="6.4" ry="3.1" fill="var(--on-accent)" opacity=".5" />
      <ellipse cx="24" cy="12.6" rx="4" ry="2.4" fill="var(--on-accent)" opacity=".3" />
    </svg>
  );
}

export function PasswordInput({ value, onChange, autoFocus, placeholder = 'Password', autoComplete = 'current-password', label }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; placeholder?: string; autoComplete?: string; label?: string }) {
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const checkCaps = (e: React.KeyboardEvent | React.MouseEvent) => setCaps(Boolean(e.getModifierState?.('CapsLock')));
  return (
    <div style={{ position: 'relative' }}>
      <input
        className="input" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={checkCaps} onKeyUp={checkCaps} onClick={checkCaps} onBlur={() => setCaps(false)}
        placeholder={placeholder} autoComplete={autoComplete} autoFocus={autoFocus} aria-label={label ?? placeholder} style={{ paddingRight: 46 }}
      />
      {caps && <span className="caps-hint" role="status">Caps Lock is on</span>}
      <button type="button" className="icon-btn" style={{ position: 'absolute', right: 7, top: '50%', transform: 'translateY(-50%)' }} onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

/** 0–4 strength estimate with a short hint; no network, no dictionary download. */
export function strength(pw: string): { score: number; label: string } {
  if (!pw) return { score: 0, label: '' };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 30;
  const bits = pw.length * Math.log2(Math.max(pool, 1)) - (/(.)\1\1/.test(pw) ? 10 : 0);
  const score = bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  return { score: pw.length < 10 ? Math.min(score, 1) : score, label: pw.length < 10 ? 'At least 10 characters' : ['', 'Weak', 'Okay', 'Strong', 'Very strong'][score] };
}

export function StrengthMeter({ value }: { value: string }) {
  const s = strength(value);
  if (!value) return null;
  return (
    <div className="strength" aria-live="polite">
      <div className="bars">{[1, 2, 3, 4].map((i) => <i key={i} className={i <= s.score ? `on s${s.score}` : ''} />)}</div>
      <span>{s.label}</span>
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

const passkeysSupported = () => !isNative && typeof window.PublicKeyCredential === 'function';

/** Split layout: brand panel on wide screens, the form on the right. */
export function AuthLayout({ children, back }: { children: ReactNode; back?: boolean }) {
  return (
    <div className="auth2">
      <aside className="auth-brand">
        <a href="#/welcome" className="row brand-link"><Logo size={30} /><b>Cairn</b></a>
        <div className="auth-quote">
          <svg viewBox="0 0 200 180" width="180" aria-hidden className="auth-stones">
            <ellipse cx="100" cy="160" rx="78" ry="16" fill="var(--stone-4)" />
            <ellipse cx="100" cy="128" rx="60" ry="15" fill="var(--stone-1)" />
            <ellipse cx="100" cy="100" rx="45" ry="13" fill="var(--stone-2)" />
            <ellipse cx="100" cy="76" rx="32" ry="11" fill="var(--stone-3)" />
            <ellipse cx="100" cy="56" rx="20" ry="9" fill="var(--stone-5)" />
          </svg>
          <h2>Small, steady steps. Stacked, they hold.</h2>
          <p>Routine, tasks, health, money and notes in one calm place: private by default, works offline, syncs everywhere.</p>
        </div>
        <span className="small faint">Local-first · Optional end-to-end encryption</span>
      </aside>
      <main className="auth-main">
        {back && !isNative && <a href="#/welcome" className="link row auth-back"><ArrowLeft size={14} /> Back</a>}
        <div className="auth-card fade-in">{children}</div>
      </main>
    </div>
  );
}

function ServerField() {
  const [show, setShow] = useState(isNative && !apiBase() && !defaultServer());
  const [url, setUrl] = useState(apiBase() || defaultServer());
  useEffect(() => { if (isNative && !apiBase() && defaultServer()) setServer(defaultServer()); }, []);
  if (!isNative) return null;
  return show ? (
    <label className="field">
      Server address
      <input className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => setServer(url)} placeholder="https://cairn.example.com" required />
    </label>
  ) : (
    <button type="button" className="link row" style={{ justifyContent: 'center' }} onClick={() => setShow(true)}>
      <Server size={13} /> {apiBase() || defaultServer() || 'Set server address'}
    </button>
  );
}

function explain(e: unknown, fallback = 'Something went wrong.') {
  const ae = e as ApiError;
  if (ae.status === 0) return isNative ? 'Can’t reach the server. Check your connection.' : 'You’re offline.';
  return ae.body?.message || ae.message || fallback;
}

type Session = { token?: string };
async function finish(res: Session, onDone: () => void) {
  if (res.token) await setToken(res.token);
  onDone();
}

export function LoginScreen({ onDone, reason }: { onDone: () => void; reason?: string }) {
  const [email, setEmail] = useState(localStorage.getItem('cairn.lastEmail') ?? '');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState(reason ?? '');
  const [busy, setBusy] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [remember, setRemember] = useState(localStorage.getItem('cairn.remember') !== '0');
  const wait = useCountdown(lockedUntil);
  const common = () => ({ kind: isNative ? 'native' : 'web', deviceName: deviceName(), deviceId: deviceId(), remember: isNative || remember });
  const toggleRemember = (v: boolean) => { setRemember(v); localStorage.setItem('cairn.remember', v ? '1' : '0'); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || wait) return;
    setBusy(true);
    setErr('');
    setUnverified(false);
    try {
      const res = await api<Session & { needs2fa?: boolean; ticket?: string }>('/auth/login', { body: { email, password, ...common() } });
      localStorage.setItem('cairn.lastEmail', email.trim());
      setPassword('');
      if (res.needs2fa) setTicket(res.ticket!);
      else await finish(res, onDone);
    } catch (e) {
      const ae = e as ApiError;
      if (ae.status === 429) setLockedUntil(ae.body?.retryAt ?? Date.now() + 300_000);
      if (ae.body?.error === 'email_unverified') setUnverified(true);
      setErr(explain(e));
    } finally {
      setBusy(false);
    }
  }

  async function passkey() {
    setErr('');
    try {
      const { startAuthentication } = await import('@simplewebauthn/browser');
      const { options, ticket } = await api('/auth/passkey/login/options', { body: {} });
      const response = await startAuthentication({ optionsJSON: options });
      await finish(await api('/auth/passkey/login/verify', { body: { ticket, response, ...common() } }), onDone);
    } catch (e) {
      if ((e as Error).name === 'NotAllowedError') return;
      setErr(explain(e, 'Passkey sign-in didn’t work.'));
    }
  }

  if (ticket) return <TwoFactor ticket={ticket} onDone={onDone} onBack={() => setTicket(null)} />;
  return (
    <AuthLayout back>
      <Logo />
      <h1>Welcome back</h1>
      <p>Sign in to your Cairn account.</p>
      <form onSubmit={submit}>
        <ServerField />
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="username webauthn" aria-label="Email" required autoFocus={!email} />
        <PasswordInput value={password} onChange={setPassword} autoFocus={Boolean(email)} />
        <div className="row between">
          {isNative ? <span /> : (
            <label className="row small remember" title="Off: you’re signed out when the browser closes or after 12 hours. Use on shared computers.">
              <input type="checkbox" checked={remember} onChange={(e) => toggleRemember(e.target.checked)} /> Keep me signed in
            </label>
          )}
          <a className="link" href="#/forgot">Forgot password?</a>
        </div>
        <button className="btn primary lg block" disabled={busy || !password || !email || Boolean(wait)}>
          {wait ? `Try again in ${wait}` : busy ? 'Signing in…' : 'Sign in'}
        </button>
        {passkeysSupported() && (
          <button type="button" className="btn lg block" onClick={passkey}><KeyRound size={16} /> Sign in with a passkey</button>
        )}
        <div className="auth-err" role="alert">{err}</div>
        {unverified && <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>Check your inbox (and spam folder) for the confirmation link.</p>}
        <p className="small muted" style={{ textAlign: 'center', margin: '6px 0 0' }}>New here? <a className="link" href="#/signup">Create an account</a></p>
      </form>
    </AuthLayout>
  );
}

function TwoFactor({ ticket, onDone, onBack }: { ticket: string; onDone: () => void; onBack: () => void }) {
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      await finish(await api('/auth/login/2fa', { body: { ticket, code } }), onDone);
    } catch (e) {
      setErr(explain(e));
      if ((e as ApiError).status === 429 || (e as ApiError).body?.error === 'expired') setTimeout(onBack, 1800);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (!recovery && code.replace(/\D/g, '').length === 6) submit(); }, [code]);
  return (
    <AuthLayout>
      <div className="avatar big"><ShieldCheck size={22} /></div>
      <h1>Two-step verification</h1>
      <p>{recovery ? 'Enter one of your recovery codes. Each works once.' : 'Enter the 6-digit code from your authenticator app.'}</p>
      <form onSubmit={submit}>
        <input
          className="input code-input" value={code} onChange={(e) => setCode(e.target.value)} autoFocus inputMode={recovery ? 'text' : 'numeric'}
          autoComplete="one-time-code" placeholder={recovery ? 'xxxxx-xxxxx' : '123 456'} aria-label="Verification code" maxLength={recovery ? 11 : 7}
        />
        <button className="btn primary lg block" disabled={busy || code.length < 6}>{busy ? 'Checking…' : 'Verify'}</button>
        <div className="auth-err" role="alert">{err}</div>
        <div className="row between">
          <button type="button" className="link" onClick={onBack}>Back</button>
          <button type="button" className="link" onClick={() => { setRecovery(!recovery); setCode(''); }}>{recovery ? 'Use authenticator code' : 'Use a recovery code'}</button>
        </div>
      </form>
    </AuthLayout>
  );
}

export function SignupScreen({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [terms, setTerms] = useState(false);
  const [age, setAge] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const res = await api<Session & { verify?: boolean }>('/auth/signup', { body: { name, email, password, acceptTerms: terms, confirmAge: age, termsVersion: LEGAL_VERSION, kind: isNative ? 'native' : 'web', deviceName: deviceName(), deviceId: deviceId() } });
      localStorage.setItem('cairn.lastEmail', email.trim());
      if (res.verify) setSent(true);
      else await finish(res, onDone);
    } catch (e) {
      setErr(explain(e));
    } finally {
      setBusy(false);
    }
  };
  if (sent) return (
    <AuthLayout>
      <div className="avatar big">✉</div>
      <h1>Check your email</h1>
      <p>We sent a confirmation link to <b>{email}</b>. Open it to finish creating your account, then sign in.</p>
      <div className="col">
        <a className="btn primary lg block" href="#/login">Go to sign in</a>
        <button className="btn ghost" onClick={async () => { await api('/auth/resend-verification', { body: { email } }).catch(() => {}); setErr('Sent again. It can take a minute.'); }}>Resend the email</button>
        <div className="auth-err" role="status" style={{ color: 'var(--ink-3)' }}>{err}</div>
      </div>
    </AuthLayout>
  );
  const s = strength(password);
  return (
    <AuthLayout back>
      <Logo />
      <h1>Create your account</h1>
      <p>Free, private, and yours. Takes a minute.</p>
      <form onSubmit={submit}>
        <ServerField />
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" aria-label="Name" autoFocus />
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="email" aria-label="Email" required />
        <PasswordInput value={password} onChange={setPassword} placeholder="Password (10+ characters)" autoComplete="new-password" />
        <StrengthMeter value={password} />
        <LegalChecks terms={terms} setTerms={setTerms} age={age} setAge={setAge} />
        <button className="btn primary lg block" disabled={busy || !email || s.score < 2 || !terms || !age}>{busy ? 'Creating…' : 'Create account'}</button>
        <div className="auth-err" role="alert">{err}</div>
        <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>Already have an account? <a className="link" href="#/login">Sign in</a></p>
      </form>
    </AuthLayout>
  );
}

/** The two confirmations every account needs: agreement to the terms and privacy notice, and the age limit. */
export function LegalChecks({ terms, setTerms, age, setAge }: { terms: boolean; setTerms: (v: boolean) => void; age: boolean; setAge: (v: boolean) => void }) {
  return (
    <div className="legal-checks">
      <label>
        <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
        <span>I have read and agree to the <a className="link" href="#/terms" target="_blank" rel="noreferrer">Terms of service</a> and the <a className="link" href="#/privacy" target="_blank" rel="noreferrer">Privacy notice</a>, including how health information is handled.</span>
      </label>
      <label>
        <input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)} />
        <span>I am {MIN_AGE} or older.</span>
      </label>
    </div>
  );
}

export function ForgotScreen() {
  const [email, setEmail] = useState(localStorage.getItem('cairn.lastEmail') ?? '');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/auth/password/forgot', { body: { email } });
      setSent(true);
    } catch (e) {
      setErr(explain(e));
    }
  };
  return (
    <AuthLayout back>
      <Logo />
      <h1>Reset your password</h1>
      {sent ? (
        <>
          <p>If an account exists for <b>{email}</b>, a reset link is on its way. It works for one hour.</p>
          <a className="btn primary lg block" href="#/login">Back to sign in</a>
        </>
      ) : (
        <>
          <p>We’ll email you a link to choose a new password.</p>
          <form onSubmit={submit}>
            <ServerField />
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="email" aria-label="Email" required autoFocus />
            <button className="btn primary lg block" disabled={!email}>Send reset link</button>
            <div className="auth-err" role="alert">{err}</div>
            <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>Your vault passphrase (if you use one) is separate and isn’t changed by a reset.</p>
          </form>
        </>
      )}
    </AuthLayout>
  );
}

export function ResetScreen({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/auth/password/reset', { body: { token, password } });
      setDone(true);
    } catch (e) {
      setErr(explain(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout>
      <Logo />
      <h1>{done ? 'Password changed' : 'Choose a new password'}</h1>
      {done ? (
        <>
          <p>All your devices were signed out. Sign in with the new password.</p>
          <a className="btn primary lg block" href="#/login">Sign in</a>
        </>
      ) : (
        <form onSubmit={submit}>
          <PasswordInput value={password} onChange={setPassword} placeholder="New password" autoComplete="new-password" autoFocus />
          <StrengthMeter value={password} />
          <button className="btn primary lg block" disabled={busy || strength(password).score < 2}>{busy ? 'Saving…' : 'Save password'}</button>
          <div className="auth-err" role="alert">{err}</div>
        </form>
      )}
    </AuthLayout>
  );
}

export function VerifyScreen({ token }: { token: string }) {
  const [state, setState] = useState<'busy' | 'ok' | 'bad'>('busy');
  const [err, setErr] = useState('');
  useEffect(() => {
    api('/auth/verify-email', { body: { token } }).then(() => setState('ok')).catch((e) => { setErr(explain(e)); setState('bad'); });
  }, [token]);
  return (
    <AuthLayout>
      <Logo />
      <h1>{state === 'ok' ? 'Email confirmed' : state === 'bad' ? 'Link didn’t work' : 'Confirming…'}</h1>
      <p>{state === 'ok' ? 'Your account is ready. Sign in to start.' : state === 'bad' ? err : 'One moment.'}</p>
      {state !== 'busy' && <a className="btn primary lg block" href="#/login">Sign in</a>}
    </AuthLayout>
  );
}

export function LockScreen({ name, onReset }: { name?: string; onReset: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code || busy) return;
    setBusy(true);
    const r = await verifyLocal(code);
    setBusy(false);
    setCode('');
    if (r === 'ok') onUnlocked();
    else if (r === 'reset') onReset();
    else setErr(`That passcode didn’t match. ${attemptsLeft()} tries left before this device is erased.`);
  };
  const onUnlocked = () => window.dispatchEvent(new Event('cairn:unlocked'));
  return (
    <div className="auth">
      <div className="auth-card fade-in">
        <div className="avatar big"><Lock size={20} /></div>
        <h1>{name ? `Locked, ${name}` : 'Cairn is locked'}</h1>
        <p>Enter this device’s passcode. Your data stays here.</p>
        <form onSubmit={submit}>
          <PasswordInput value={code} onChange={setCode} placeholder="Passcode" autoComplete="current-password" autoFocus label="Passcode" />
          <button className="btn primary lg block" disabled={busy || !code}>{busy ? 'Unlocking…' : 'Unlock'}</button>
          <div className="auth-err" role="alert">{err}</div>
        </form>
      </div>
    </div>
  );
}

export function VaultUnlock({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
  const [secret, setSecret] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await unlockVault(recovery ? { recoveryKey: secret } : { passphrase: secret });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="auth">
      <div className="auth-card fade-in">
        <div className="avatar big"><KeyRound size={20} /></div>
        <h1>Unlock your vault</h1>
        <p>Your account is end-to-end encrypted. Enter your vault passphrase once on this device to read and sync your data.</p>
        <form onSubmit={submit}>
          <PasswordInput value={secret} onChange={setSecret} placeholder={recovery ? 'Recovery key' : 'Vault passphrase'} autoComplete="off" autoFocus />
          <button className="btn primary lg block" disabled={busy || !secret}>{busy ? 'Unlocking… (takes a second)' : 'Unlock vault'}</button>
          <div className="auth-err" role="alert">{err}</div>
          <div className="row between">
            <button type="button" className="link" onClick={onSignOut}>Sign out</button>
            <button type="button" className="link" onClick={() => { setRecovery(!recovery); setSecret(''); }}>{recovery ? 'Use passphrase' : 'Use recovery key'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export const goLogin = () => navigate('login');
