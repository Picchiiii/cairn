import { useEffect, useState } from 'react';
import { Copy, KeyRound, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { PasswordInput, StrengthMeter, strength } from '../../components/Auth';
import { Card, Empty, Overlay, Switch, confirmDialog, openCustom, showForm, toast } from '../../components/ui';
import { api, ApiError, setToken } from '../../lib/api';
import { relTime } from '../../lib/dates';
import {
  disableDeviceEncryption, enableDeviceEncryption, getLockAfter, getLockOnBackground, isEncryptedAtRest, LOCK_OPTIONS, lockNow,
  refreshLockEnabled, removePasscode, setLockAfter, setLockOnBackground, setPasscode, useLockEnabled,
} from '../../lib/lock';
import { isNative } from '../../lib/platform';
import { wipeLocal } from '../../lib/store';
import { syncNow } from '../../lib/sync';
import { changePassphrase, disableVault, enableVault, useVault } from '../../lib/vault';

export const Row = ({ title, desc, children }: { title: string; desc?: React.ReactNode; children: React.ReactNode }) => (
  <div className="setting"><div className="label"><b>{title}</b>{desc && <span>{desc}</span>}</div>{children}</div>
);
const msg = (e: unknown) => (e as ApiError).body?.message ?? (e as Error).message;
const copy = async (t: string) => { await navigator.clipboard.writeText(t); toast('Copied'); };

export type Me = {
  id: string; email: string; name: string | null; emailVerified: boolean; createdAt: number; totp: boolean; recoveryCodesLeft: number; passkeys: number;
  vault: { enabledAt?: number } | null; google: { email: string } | null; telegram: { username: string } | null;
  features: { email: boolean; google: boolean; telegram: boolean };
};
export function useMe(): [Me | null, () => void] {
  const [me, setMe] = useState<Me | null>(null);
  const load = () => { api<Me>('/auth/me').then(setMe).catch(() => {}); };
  useEffect(load, []);
  return [me, load];
}

function CodesSheet({ codes, close, title = 'Save your recovery codes' }: { codes: string[]; close: () => void; title?: string }) {
  const text = codes.join('\n');
  return (
    <Overlay onClose={() => {}}>
      <h2>{title}</h2>
      <p className="desc">Each code signs you in once if you lose your phone. Store them somewhere safe, like a password manager. They won’t be shown again.</p>
      <div className="codes">{codes.map((c) => <code key={c}>{c}</code>)}</div>
      <div className="actions">
        <button className="btn" onClick={() => copy(text)}><Copy size={14} /> Copy</button>
        <button className="btn" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`Cairn recovery codes\n\n${text}\n`], { type: 'text/plain' })); a.download = 'cairn-recovery-codes.txt'; a.click(); }}>Download</button>
        <button className="btn primary" onClick={close}>I’ve saved them</button>
      </div>
    </Overlay>
  );
}

function TotpSetup({ close, done }: { close: () => void; done: (codes: string[]) => void }) {
  const [setup, setSetup] = useState<{ ticket: string; secret: string; otpauth: string } | null>(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    api('/auth/2fa/setup', { body: {} }).then(async (s) => {
      setSetup(s);
      const q = await import('qrcode');
      setQr(await q.toString(s.otpauth, { type: 'svg', margin: 1, color: { dark: '#171717', light: '#ffffff' } }));
    }).catch((e) => setErr(msg(e)));
  }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api('/auth/2fa/enable', { body: { ticket: setup!.ticket, code, password } });
      close();
      done(r.recoveryCodes);
    } catch (e) { setErr(msg(e)); }
  };
  return (
    <Overlay onClose={close}>
      <h2>Turn on two-step verification</h2>
      <p className="desc">Scan this with an authenticator app (Google Authenticator, 1Password, Authy, Aegis…), then enter the 6-digit code it shows.</p>
      {setup && (
        <div className="totp">
          <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} aria-label="QR code for your authenticator app" />
          <div className="col" style={{ gap: 6, minWidth: 0 }}>
            <span className="small muted">Can’t scan? Enter this key:</span>
            <div className="secret"><code>{setup.secret.match(/.{1,4}/g)?.join(' ')}</code><button className="icon-btn sm" aria-label="Copy key" onClick={() => copy(setup.secret)}><Copy size={14} /></button></div>
          </div>
        </div>
      )}
      <form onSubmit={submit}>
        <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123 456" aria-label="Code from your app" maxLength={7} />
        <PasswordInput value={password} onChange={setPassword} placeholder="Your account password" />
        <div className="auth-err" role="alert">{err}</div>
        <div className="actions" style={{ marginTop: 0 }}>
          <button type="button" className="btn ghost" onClick={close}>Cancel</button>
          <button className="btn primary" disabled={!setup || code.replace(/\D/g, '').length !== 6 || !password}>Turn on</button>
        </div>
      </form>
    </Overlay>
  );
}

function VaultSetup({ close, done }: { close: () => void; done: (recoveryKey: string) => void }) {
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ok = pass.length >= 12 && strength(pass).score >= 3 && pass === confirm && ack && password;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await enableVault(pass, password);
      close();
      done(r.recoveryKey);
      syncNow();
    } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  return (
    <Overlay onClose={close} className="wide">
      <h2>Turn on end-to-end encryption</h2>
      <p className="desc">Your data is encrypted on this device with a key protected by a passphrase only you know. The server only ever stores ciphertext.</p>
      <ul className="small muted" style={{ lineHeight: '21px', marginTop: 0 }}>
        <li>Each of your devices asks for the passphrase once.</li>
        <li>Server features that need to read your data pause: Google Calendar sync, server reminders (ntfy/Telegram), the Telegram bot, API and webhooks, calendar feeds. Phone and browser notifications keep working.</li>
        <li><b>If you lose both the passphrase and the recovery key, nobody can recover your data.</b> Your account password can’t unlock it.</li>
      </ul>
      <form onSubmit={submit}>
        <PasswordInput value={pass} onChange={setPass} placeholder="Vault passphrase (12+ characters, e.g. four random words)" autoComplete="new-password" />
        <StrengthMeter value={pass} />
        <PasswordInput value={confirm} onChange={setConfirm} placeholder="Repeat the passphrase" autoComplete="new-password" />
        <PasswordInput value={password} onChange={setPassword} placeholder="Your account password (to confirm it’s you)" />
        <label className="row small" style={{ gap: 10, cursor: 'pointer' }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand that a lost passphrase and recovery key means lost data.</label>
        <div className="auth-err" role="alert">{err || (confirm && pass !== confirm ? 'The passphrases don’t match.' : '')}</div>
        <div className="actions" style={{ marginTop: 0 }}>
          <button type="button" className="btn ghost" onClick={close}>Cancel</button>
          <button className="btn primary" disabled={!ok || busy}>{busy ? 'Encrypting…' : 'Encrypt my data'}</button>
        </div>
      </form>
    </Overlay>
  );
}

function RecoveryKeySheet({ k, close }: { k: string; close: () => void }) {
  return (
    <Overlay onClose={() => {}}>
      <h2>Your vault recovery key</h2>
      <p className="desc">If you forget the passphrase, this key unlocks your vault. Keep it offline or in a password manager. It won’t be shown again.</p>
      <div className="secret" style={{ fontSize: 15 }}><code style={{ fontSize: 14, letterSpacing: '.04em' }}>{k}</code><button className="icon-btn sm" aria-label="Copy" onClick={() => copy(k)}><Copy size={14} /></button></div>
      <div className="actions"><button className="btn primary" onClick={close}>I’ve saved it</button></div>
    </Overlay>
  );
}

async function askPassword(title: string, extra: { code?: boolean } = {}) {
  return showForm({
    title,
    fields: [
      { name: 'password', label: 'Account password', type: 'password', required: true },
      ...(extra.code ? [{ name: 'code', label: 'Authenticator or recovery code', type: 'text' as const, required: true }] : []),
    ],
    submitLabel: 'Confirm',
  });
}

function AppLock() {
  const enabled = useLockEnabled();
  const [lockAfter, setLA] = useState(getLockAfter());
  const [bg, setBg] = useState(getLockOnBackground());
  const [enc, setEnc] = useState(false);
  useEffect(() => { isEncryptedAtRest().then(setEnc); }, []);
  const choose = async (current?: string) => {
    const v = await showForm({
      title: enabled ? 'Change passcode' : 'Set a passcode for this device',
      description: 'A PIN or phrase that unlocks Cairn on this device, even offline. It isn’t your account password and never leaves the device.',
      fields: [
        ...(enabled ? [{ name: 'current', label: 'Current passcode', type: 'password' as const, required: true }] : []),
        { name: 'code', label: 'New passcode', type: 'password', required: true, hint: 'at least 4 characters' },
        { name: 'again', label: 'Repeat it', type: 'password', required: true },
      ],
    });
    if (!v) return;
    if (String(v.code).length < 4) return toast('Use at least 4 characters');
    if (v.code !== v.again) return toast('The passcodes don’t match');
    try { await setPasscode(v.code, v.current ?? current); await refreshLockEnabled(); toast(enabled ? 'Passcode changed' : 'App lock is on'); } catch (e) { toast(msg(e)); }
  };
  const turnOff = async () => {
    const v = await showForm({ title: 'Turn off app lock', fields: [{ name: 'current', label: 'Passcode', type: 'password', required: true }] });
    if (!v) return;
    try { await removePasscode(v.current); await refreshLockEnabled(); toast('App lock is off'); } catch (e) { toast(msg(e)); }
  };
  const toggleEnc = async (on: boolean) => {
    const v = await showForm({
      title: on ? 'Encrypt data on this device' : 'Stop encrypting this device',
      description: on ? 'Everything Cairn stores on this device is encrypted with a key unlocked by your passcode. Cairn will ask for the passcode every time it opens. After 8 wrong tries the device copy is erased (your data stays safe on the server).' : 'Data on this device will be stored unencrypted again.',
      fields: [{ name: 'code', label: 'Passcode', type: 'password', required: true }],
    });
    if (!v) return;
    try {
      if (on) await enableDeviceEncryption(v.code); else await disableDeviceEncryption(v.code);
      setEnc(on);
      toast(on ? 'This device is now encrypted' : 'Device encryption is off');
    } catch (e) { toast(msg(e)); }
  };
  return (
    <Card title="App lock" meta="this device">
      <Row title="Passcode" desc={enabled ? 'Cairn locks itself and opens with your passcode.' : 'Off. Anyone with this unlocked device can open Cairn.'}>
        <div className="row">
          {enabled && <button className="btn sm ghost" onClick={turnOff}>Turn off</button>}
          <button className="btn sm" onClick={() => choose()}>{enabled ? 'Change' : 'Set passcode'}</button>
        </div>
      </Row>
      {enabled && (
        <>
          <Row title="Lock after inactivity">
            <select className="select" value={lockAfter} onChange={(e) => { setLockAfter(Number(e.target.value)); setLA(Number(e.target.value)); }}>
              {LOCK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Row>
          {isNative && <Row title="Lock when the app goes to the background"><Switch checked={bg} onChange={(v) => { setLockOnBackground(v); setBg(v); }} label="Lock on background" /></Row>}
          <Row title="Encrypt data on this device" desc="Protects the local copy if the device is lost or copied. Asks for the passcode on every start."><Switch checked={enc} onChange={toggleEnc} label="Encrypt data on this device" /></Row>
          <Row title="Lock now" desc="Shortcut: Ctrl/⌘ Shift L"><button className="btn sm" onClick={lockNow}>Lock</button></Row>
        </>
      )}
    </Card>
  );
}

export default function Security() {
  const [me, reload] = useMe();
  const vault = useVault();
  const [passkeys, setPasskeys] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[] | null>(null);
  const [audit, setAudit] = useState<any[] | null>(null);
  const load = () => {
    reload();
    api('/auth/passkeys').then(setPasskeys).catch(() => {});
    api('/auth/sessions').then(setSessions).catch(() => setSessions([]));
    api('/auth/audit').then(setAudit).catch(() => setAudit([]));
  };
  useEffect(load, []);

  const addPasskey = async () => {
    try {
      const { startRegistration } = await import('@simplewebauthn/browser');
      const { options, ticket } = await api('/auth/passkey/register/options', { body: {} });
      const response = await startRegistration({ optionsJSON: options });
      const name = /iPhone|iPad|Mac/.test(navigator.userAgent) ? 'Apple device' : /Android/.test(navigator.userAgent) ? 'Android device' : /Windows/.test(navigator.userAgent) ? 'Windows Hello' : 'Passkey';
      await api('/auth/passkey/register/verify', { body: { ticket, response, name } });
      toast('Passkey added. Next time, sign in with one tap.');
      load();
    } catch (e) {
      if ((e as Error).name !== 'NotAllowedError') toast(msg(e));
    }
  };

  const changePassword = async () => {
    const v = await showForm({ title: 'Change password', description: 'Other devices are signed out afterwards.', fields: [{ name: 'current', label: 'Current password', type: 'password', required: true }, { name: 'next', label: 'New password', type: 'password', required: true, hint: '10+ characters' }] });
    if (!v) return;
    try { await api('/auth/password/change', { body: v }); toast('Password changed'); load(); } catch (e) { toast(msg(e)); }
  };

  const signOut = async (erase: boolean) => {
    if (!(await confirmDialog(erase ? 'Sign out and erase this device?' : 'Sign out?', { detail: erase ? 'The copy of your data on this device is deleted. Anything not yet synced is lost.' : 'Your data stays on this device until another account signs in here.', confirmLabel: erase ? 'Erase & sign out' : 'Sign out' }))) return;
    await syncNow().catch(() => {});
    await api('/auth/logout', { body: {} }).catch(() => {});
    await setToken(null);
    if (erase) { await wipeLocal(); localStorage.clear(); }
    location.hash = '/login';
    location.reload();
  };

  return (
    <>
      <Card title="Sign-in" meta={me?.email}>
        <Row title="Password" desc="Used with your email to sign in."><button className="btn sm" onClick={changePassword}>Change</button></Row>
        <Row title="Passkeys" desc={isNative ? 'Add passkeys on the website. In the app, sign in with password + code.' : passkeys.length ? `${passkeys.length} saved: sign in with your fingerprint, face or device PIN.` : 'Sign in with your fingerprint, face or screen lock. Phishing-proof.'}>
          {!isNative && <button className="btn sm" onClick={addPasskey}><KeyRound size={14} /> Add passkey</button>}
        </Row>
        {passkeys.map((p) => (
          <div className="setting" key={p.id} style={{ paddingLeft: 12 }}>
            <div className="label"><b>{p.name}</b><span>Added {relTime(Number(p.createdAt))}{p.lastUsedAt ? ` · used ${relTime(Number(p.lastUsedAt))}` : ''}{p.synced ? ' · synced' : ''}</span></div>
            <div className="row">
              <button className="btn sm ghost" onClick={async () => { const v = await showForm({ title: 'Rename passkey', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }], initial: p }); if (v) { await api(`/auth/passkeys/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: v }); load(); } }}>Rename</button>
              <button className="icon-btn sm" aria-label="Remove passkey" onClick={async () => { if (await confirmDialog(`Remove “${p.name}”?`, { confirmLabel: 'Remove' })) { await api(`/auth/passkeys/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); load(); } }}><Trash2 size={14} /></button>
            </div>
          </div>
        ))}
        <Row title="Two-step verification" desc={me?.totp ? `On · ${me.recoveryCodesLeft} recovery codes left` : 'Ask for a code from an authenticator app after your password.'}>
          {me?.totp ? (
            <div className="row">
              <button className="btn sm ghost" onClick={async () => { const v = await askPassword('New recovery codes'); if (!v) return; try { const r = await api('/auth/2fa/recovery-codes', { body: v }); openCustom((close) => <CodesSheet codes={r.recoveryCodes} close={() => { close(); load(); }} />); } catch (e) { toast(msg(e)); } }}>New codes</button>
              <button className="btn sm ghost danger" onClick={async () => { const v = await askPassword('Turn off two-step verification', { code: true }); if (!v) return; try { await api('/auth/2fa/disable', { body: v }); toast('Two-step verification is off'); load(); } catch (e) { toast(msg(e)); } }}>Turn off</button>
            </div>
          ) : <button className="btn sm" onClick={() => openCustom((close) => <TotpSetup close={close} done={(codes) => { openCustom((c) => <CodesSheet codes={codes} close={() => { c(); load(); }} />); }} />)}><ShieldCheck size={14} /> Turn on</button>}
        </Row>
      </Card>

      <Card title="End-to-end encryption" meta={vault.serverEnabled ? 'on' : 'off'}>
        <Row title="Vault" desc={vault.serverEnabled ? 'Your data is encrypted before it leaves your devices. The server can’t read it.' : 'Encrypt everything with a passphrase only you know. Some server features pause while it’s on.'}>
          {vault.serverEnabled ? (
            <div className="row">
              <button className="btn sm ghost" onClick={async () => {
                const v = await showForm({ title: 'Change vault passphrase', description: 'Your data stays encrypted with the same key; only the passphrase (and recovery key) change.', fields: [{ name: 'current', label: 'Current passphrase', type: 'password', required: true }, { name: 'next', label: 'New passphrase', type: 'password', required: true, hint: '12+ characters' }, { name: 'password', label: 'Account password', type: 'password', required: true }] });
                if (!v) return;
                if (String(v.next).length < 12) return toast('Use at least 12 characters');
                try { const r = await changePassphrase({ passphrase: v.current }, v.next, v.password); openCustom((close) => <RecoveryKeySheet k={r.recoveryKey} close={close} />); } catch (e) { toast(msg(e)); }
              }}>Change passphrase</button>
              <button className="btn sm ghost danger" onClick={async () => {
                if (!(await confirmDialog('Turn off end-to-end encryption?', { detail: 'Your data is re-uploaded unencrypted, so the server can read it again. Server features resume.', confirmLabel: 'Turn off' }))) return;
                const v = await askPassword('Confirm with your password');
                if (!v) return;
                try { await disableVault(v.password); syncNow(); toast('End-to-end encryption is off'); } catch (e) { toast(msg(e)); }
              }}>Turn off</button>
            </div>
          ) : <button className="btn sm" onClick={() => openCustom((close) => <VaultSetup close={close} done={(k) => openCustom((c) => <RecoveryKeySheet k={k} close={c} />)} />)}>Turn on</button>}
        </Row>
      </Card>

      <AppLock />

      <Card title="Signed-in devices" action={<button className="btn sm" onClick={async () => { const r = await api('/auth/sessions/revoke-others', { body: {} }); toast(`Signed out ${r.revoked} other devices`); load(); }}>Sign out all others</button>}>
        {sessions === null ? <Empty>Loading…</Empty> : sessions.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Device</th><th>Last active</th><th>IP</th><th /></tr></thead>
            <tbody>{sessions.map((s) => (
              <tr key={s.id}>
                <td><span className="row" style={{ gap: 6 }}>{s.kind === 'native' && <Smartphone size={13} />}{s.deviceName}{s.current && <span className="badge done">This device</span>}</span><div className="small muted ellipsis" style={{ maxWidth: 260 }}>{s.userAgent}</div></td>
                <td>{relTime(Number(s.lastSeenAt))}</td>
                <td className="mono">{s.ip}</td>
                <td>{!s.current && <button className="btn sm ghost danger" onClick={async () => { await api(`/auth/sessions/${s.id}`, { method: 'DELETE' }); load(); }}>Sign out</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>Can’t load sessions while offline.</Empty>}
      </Card>

      <Card title="Recent security activity" meta="last 100">
        {audit?.length ? (
          <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}><table className="table">
            <tbody>{audit.map((a, i) => {
              const bad = /fail|block/.test(String(a.event));
              let method = '';
              try { method = JSON.parse(String(a.detail ?? '{}')).method ?? ''; } catch { /* */ }
              return <tr key={i}><td>{new Date(Number(a.at)).toLocaleString()}</td><td><span className={`badge ${bad ? 'danger' : ''}`}>{String(a.event).replace(/[._]/g, ' ')}</span> {method && <span className="small muted">{method}</span>}</td><td className="mono">{a.ip}</td></tr>;
            })}</tbody>
          </table></div>
        ) : <Empty>No activity yet.</Empty>}
      </Card>

      <Card title="Sign out">
        <div className="row wrap">
          <button className="btn" onClick={() => signOut(false)}>Sign out</button>
          <button className="btn danger" onClick={() => signOut(true)}>Sign out & erase this device</button>
        </div>
      </Card>
    </>
  );
}
