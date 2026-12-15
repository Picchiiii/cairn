import { useEffect, useState } from 'react';
import { Bell, Copy, Database, Info, Palette, Plug, Shield, User } from 'lucide-react';
import { Card, Empty, Switch, confirmDialog, showForm, toast } from '../components/ui';
import { api, apiBase, setToken } from '../lib/api';
import { relTime, WEEKDAY_LONG, orderedWeekdays } from '../lib/dates';
import * as idb from '../lib/idb';
import { getLockAfter, getLockOnBackground, LOCK_OPTIONS, lockNow, setLockAfter, setLockOnBackground } from '../lib/lock';
import { permissionState, requestPermission, reschedule, testNotification } from '../lib/notifications';
import { deviceId, isNative, platform } from '../lib/platform';
import { navigate, useRoute } from '../lib/router';
import { applyTheme, getTheme, useSettings, type Theme } from '../lib/settings';
import { put, snapshot, totalRecords, wipeLocal } from '../lib/store';
import { resetCursor, syncNow, useSync } from '../lib/sync';
import { COLLECTIONS, type CollectionName } from '../../shared/collections';

const TABS = [
  { key: 'profile', label: 'Profile', icon: <User size={15} /> },
  { key: 'appearance', label: 'Appearance', icon: <Palette size={15} /> },
  { key: 'security', label: 'Security', icon: <Shield size={15} /> },
  { key: 'notifications', label: 'Notifications', icon: <Bell size={15} /> },
  { key: 'integrations', label: 'Integrations', icon: <Plug size={15} /> },
  { key: 'data', label: 'Data & sync', icon: <Database size={15} /> },
  { key: 'about', label: 'About', icon: <Info size={15} /> },
] as const;

const Row = ({ title, desc, children }: { title: string; desc?: React.ReactNode; children: React.ReactNode }) => (
  <div className="setting"><div className="label"><b>{title}</b>{desc && <span>{desc}</span>}</div>{children}</div>
);

const origin = () => (isNative ? apiBase() : location.origin);
const copy = async (text: string) => { await navigator.clipboard.writeText(text); toast('Copied'); };

export default function Settings() {
  const { query } = useRoute();
  const tab = query.get('tab') ?? 'profile';
  return (
    <div className="fade-in">
      <div className="page-head"><h1>Settings</h1></div>
      <div className="settings">
        <nav aria-label="Settings sections">
          {TABS.map((t) => <button key={t.key} aria-current={tab === t.key} onClick={() => navigate(`settings?tab=${t.key}`)}>{t.icon}{t.label}</button>)}
        </nav>
        <div className="stack">
          {tab === 'profile' && <Profile />}
          {tab === 'appearance' && <Appearance />}
          {tab === 'security' && <Security />}
          {tab === 'notifications' && <Notifications />}
          {tab === 'integrations' && <Integrations />}
          {tab === 'data' && <DataSync />}
          {tab === 'about' && <About />}
        </div>
      </div>
    </div>
  );
}

// ─── Profile ────────────────────────────────────────────────────────────────

function Profile() {
  const [p, save] = useSettings('profile');
  const zones = (Intl as any).supportedValuesOf?.('timeZone') as string[] | undefined;
  return (
    <>
      <Card title="You">
        <Row title="Name" desc="Used in the greeting."><input className="input" defaultValue={p.name} onBlur={(e) => save({ name: e.target.value.trim() })} /></Row>
        <Row title="Time zone" desc="Used for server-side notifications and calendar feeds.">
          {zones ? <select className="select" value={p.timezone} onChange={(e) => save({ timezone: e.target.value })}>{zones.map((z) => <option key={z}>{z}</option>)}</select> : <input className="input" defaultValue={p.timezone} onBlur={(e) => save({ timezone: e.target.value })} />}
        </Row>
        <Row title="Currency" desc="ISO code, e.g. INR, USD, EUR.">
          <input className="input" defaultValue={p.currency} maxLength={3} onBlur={(e) => { const c = e.target.value.toUpperCase(); try { new Intl.NumberFormat(undefined, { style: 'currency', currency: c }); save({ currency: c }); } catch { toast('Unknown currency code'); } }} />
        </Row>
        <Row title="Week starts on">
          <select className="select" value={p.weekStart} onChange={(e) => save({ weekStart: Number(e.target.value) })}>{[1, 0, 6].map((d) => <option key={d} value={d}>{WEEKDAY_LONG[d]}</option>)}</select>
        </Row>
        <Row title="24-hour clock"><Switch checked={p.h24} onChange={(v) => save({ h24: v })} label="24-hour clock" /></Row>
        <Row title="Daily water goal" desc="Glasses per day."><input className="input" type="number" min={1} max={20} defaultValue={p.waterTarget} onBlur={(e) => save({ waterTarget: Math.max(1, Number(e.target.value) || 8) })} /></Row>
        <Row title="Meal slots" desc="Comma separated, shown in the meal planner."><input className="input" defaultValue={p.mealSlots.join(', ')} onBlur={(e) => save({ mealSlots: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} /></Row>
      </Card>
      <Card title="Day labels" meta="shown under the greeting">
        {orderedWeekdays(p.weekStart).map((d) => (
          <Row key={d} title={WEEKDAY_LONG[d]}><input className="input" defaultValue={p.dayLabels?.[d] ?? ''} onBlur={(e) => save({ dayLabels: { ...p.dayLabels, [d]: e.target.value } })} placeholder="e.g. Office day" /></Row>
        ))}
      </Card>
    </>
  );
}

function Appearance() {
  const [theme, setTheme] = useState<Theme>(getTheme());
  return (
    <Card title="Appearance" meta="this device">
      <Row title="Theme" desc="System follows your device’s light/dark setting.">
        <div className="segmented">
          {(['light', 'dark', 'system'] as Theme[]).map((t) => <button key={t} aria-pressed={theme === t} onClick={() => { applyTheme(t); setTheme(t); }}>{t[0].toUpperCase() + t.slice(1)}</button>)}
        </div>
      </Row>
    </Card>
  );
}

// ─── Security ───────────────────────────────────────────────────────────────

function Security() {
  const [lockAfter, setLA] = useState(getLockAfter());
  const [bg, setBg] = useState(getLockOnBackground());
  const [sessions, setSessions] = useState<any[] | null>(null);
  const [audit, setAudit] = useState<any[] | null>(null);
  const load = () => {
    api('/auth/sessions').then(setSessions).catch(() => setSessions([]));
    api('/auth/audit').then(setAudit).catch(() => setAudit([]));
  };
  useEffect(load, []);
  const signOut = async (erase: boolean) => {
    if (!(await confirmDialog(erase ? 'Sign out and erase this device?' : 'Sign out?', { detail: erase ? 'Local data on this device is deleted. Anything not yet synced is lost.' : 'Your data stays on this device; you’ll need the password to get back in.', confirmLabel: erase ? 'Erase & sign out' : 'Sign out' }))) return;
    await syncNow().catch(() => {});
    await api('/auth/logout', { body: {} }).catch(() => {});
    await setToken(null);
    if (erase) { await wipeLocal(); localStorage.clear(); }
    location.reload();
  };
  return (
    <>
      <Card title="App lock" meta="this device">
        <Row title="Lock after inactivity" desc="Unlocking works offline with your password.">
          <select className="select" value={lockAfter} onChange={(e) => { setLockAfter(Number(e.target.value)); setLA(Number(e.target.value)); }}>
            {LOCK_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Row>
        {isNative && <Row title="Lock when the app goes to background"><Switch checked={bg} onChange={(v) => { setLockOnBackground(v); setBg(v); }} label="Lock on background" /></Row>}
        <Row title="Lock now" desc="Shortcut: Ctrl/⌘ Shift L"><button className="btn" onClick={lockNow}>Lock</button></Row>
        <Row title="Password" desc={<>Stored only as an environment variable on the server. To change it, run <code className="mono">npm run hash-password</code>, update <code className="mono">APP_PASSWORD_HASH</code> in Vercel and redeploy. Then sign out other devices.</>}><span /></Row>
      </Card>
      <Card title="Signed-in devices" action={<button className="btn sm" onClick={async () => { const r = await api('/auth/sessions/revoke-others', { body: {} }); toast(`Signed out ${r.revoked} other devices`); load(); }}>Sign out all others</button>}>
        {sessions === null ? <Empty>Loading…</Empty> : sessions.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Device</th><th>Last active</th><th>IP</th><th /></tr></thead>
            <tbody>{sessions.map((s) => (
              <tr key={s.id}>
                <td>{s.deviceName} {s.current && <span className="badge done">This device</span>}<div className="small muted ellipsis" style={{ maxWidth: 260 }}>{s.userAgent}</div></td>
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
            <tbody>{audit.map((a, i) => (
              <tr key={i}><td>{new Date(Number(a.at)).toLocaleString()}</td><td><span className={`badge ${String(a.event).includes('fail') || String(a.event).includes('block') ? 'danger' : ''}`}>{a.event}</span></td><td className="mono">{a.ip}</td></tr>
            ))}</tbody>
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

// ─── Notifications ──────────────────────────────────────────────────────────

function Notifications() {
  const [n, save] = useSettings('notifications');
  const [perm, setPerm] = useState<string>('…');
  useEffect(() => { permissionState().then(setPerm); }, []);
  const types: [keyof typeof n.types, string, string][] = [
    ['reminders', 'Reminders', 'At the time you set on a reminder'],
    ['events', 'Calendar events', 'Before events with a start time'],
    ['tasks', 'Timed tasks', 'Before tasks with a time'],
    ['schedule', 'Schedule items', 'Before each item of your daily schedule'],
    ['bills', 'Bills', 'The morning before a bill is due'],
    ['habits', 'Evening check-in', 'If habits are left for the day'],
    ['brief', 'Morning brief', 'A summary of your day'],
  ];
  return (
    <>
      <Card title="Notifications">
        <Row title="Enable notifications" desc="Master switch for every channel."><Switch checked={n.enabled} onChange={(v) => { save({ enabled: v }); setTimeout(reschedule, 300); }} label="Enable notifications" /></Row>
        {types.map(([k, title, desc]) => (
          <Row key={k} title={title} desc={desc}><Switch checked={Boolean(n.types[k])} onChange={(v) => save({ types: { ...n.types, [k]: v } })} label={title} /></Row>
        ))}
        <Row title="Heads-up time" desc="Minutes before events, tasks and schedule items."><input className="input" type="number" min={0} max={240} defaultValue={n.leadMinutes} onBlur={(e) => save({ leadMinutes: Math.max(0, Number(e.target.value) || 0) })} /></Row>
        <Row title="Morning brief at"><input className="input" type="time" defaultValue={n.briefTime} onBlur={(e) => save({ briefTime: e.target.value || '07:30' })} /></Row>
        <Row title="Evening check-in at"><input className="input" type="time" defaultValue={n.eveningTime} onBlur={(e) => save({ eveningTime: e.target.value || '21:00' })} /></Row>
        <Row title="Quiet hours" desc="Nothing is sent in this window (the morning brief still is).">
          <div className="row"><input className="input" type="time" defaultValue={n.quietStart} onBlur={(e) => save({ quietStart: e.target.value })} aria-label="Quiet from" /><span className="muted">to</span><input className="input" type="time" defaultValue={n.quietEnd} onBlur={(e) => save({ quietEnd: e.target.value })} aria-label="Quiet until" /></div>
        </Row>
      </Card>
      <Card title="On this device" meta={isNative ? 'Android, works offline' : 'Browser, while Cairn is open'}>
        <Row title="Device notifications" desc={isNative ? 'Scheduled with Android, so they arrive even when the app is closed.' : 'Browsers only deliver while a Cairn tab is open. For reliable phone pushes use the Android app, ntfy or Telegram below.'}>
          <Switch checked={n.channels.device} onChange={(v) => save({ channels: { ...n.channels, device: v } })} label="Device notifications" />
        </Row>
        <Row title="Permission" desc={`Current: ${perm}`}>
          <div className="row">
            {perm !== 'granted' && <button className="btn" onClick={async () => { await requestPermission(); setPerm(await permissionState()); reschedule(); }}>Allow</button>}
            <button className="btn" disabled={perm !== 'granted'} onClick={testNotification}>Send test</button>
          </div>
        </Row>
      </Card>
      <ServerChannels />
    </>
  );
}

function ServerChannels() {
  const [n, save] = useSettings('notifications');
  const [list, setList] = useState<any[] | null>(null);
  const load = () => api('/integrations/channels').then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const ntfy = list?.find((c) => c.type === 'ntfy');
  const tg = list?.find((c) => c.type === 'telegram');
  const setupNtfy = async () => {
    const v = await showForm({
      title: 'Connect ntfy', description: 'Install the free ntfy app, subscribe to a long random topic, and enter it here. Anyone who knows the topic can read it, so make it unguessable, or use your own server and a token.',
      fields: [{ name: 'server', label: 'Server', type: 'url' }, { name: 'topic', label: 'Topic', type: 'text', required: true }, { name: 'token', label: 'Access token', type: 'password', hint: 'optional' }],
      initial: { server: 'https://ntfy.sh', topic: `cairn-${crypto.randomUUID().slice(0, 13)}` },
    });
    if (!v) return;
    try { await api('/integrations/channels/ntfy', { method: 'PUT', body: v }); save({ channels: { ...n.channels, ntfy: true } }); toast('ntfy connected'); load(); } catch (e) { toast((e as Error).message); }
  };
  const setupTg = async () => {
    const v = await showForm({
      title: 'Connect Telegram', description: 'Create a bot with @BotFather, send it any message, then get your chat id (e.g. from @userinfobot).',
      fields: [{ name: 'botToken', label: 'Bot token', type: 'password', required: true }, { name: 'chatId', label: 'Chat id', type: 'text', required: true }],
    });
    if (!v) return;
    try { await api('/integrations/channels/telegram', { method: 'PUT', body: v }); save({ channels: { ...n.channels, telegram: true } }); toast('Telegram connected'); load(); } catch (e) { toast((e as Error).message); }
  };
  const test = async (type: string) => { try { await api(`/integrations/channels/${type}/test`, { body: {} }); toast('Test sent'); } catch (e) { toast((e as Error).message); } };
  return (
    <Card title="Push to your phone from the server" meta="needs the cron, see docs">
      <p className="small muted" style={{ marginTop: -4 }}>The server checks every few minutes (via a scheduled job) and pushes what’s due, even if no device has Cairn open.</p>
      <Row title="ntfy" desc={ntfy ? `Topic ${ntfy.config.topic} on ${ntfy.config.server}` : 'Free, open-source push notifications.'}>
        <div className="row">
          {ntfy && <Switch checked={n.channels.ntfy} onChange={(v) => save({ channels: { ...n.channels, ntfy: v } })} label="Use ntfy" />}
          {ntfy && <button className="btn sm" onClick={() => test('ntfy')}>Test</button>}
          <button className="btn sm" onClick={setupNtfy}>{ntfy ? 'Change' : 'Connect'}</button>
        </div>
      </Row>
      <Row title="Telegram" desc={tg ? `Chat ${tg.config.chatId}` : 'Messages from your own bot.'}>
        <div className="row">
          {tg && <Switch checked={n.channels.telegram} onChange={(v) => save({ channels: { ...n.channels, telegram: v } })} label="Use Telegram" />}
          {tg && <button className="btn sm" onClick={() => test('telegram')}>Test</button>}
          <button className="btn sm" onClick={setupTg}>{tg ? 'Change' : 'Connect'}</button>
        </div>
      </Row>
      <Row title="Run a check now" desc="Sends anything due in the last 20 minutes.">
        <button className="btn sm" onClick={async () => { const r = await api('/integrations/notify-now', { body: {} }); toast(r.reason ?? `Sent ${r.sent} notifications`); }}>Check now</button>
      </Row>
    </Card>
  );
}

// ─── Integrations ───────────────────────────────────────────────────────────

function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div className="col" style={{ gap: 6, marginTop: 10 }}>
      <span className="small" style={{ fontWeight: 500 }}>{label}: copy it now; it won’t be shown again.</span>
      <div className="secret"><code>{value}</code><button className="icon-btn sm" aria-label="Copy" onClick={() => copy(value)}><Copy size={14} /></button></div>
    </div>
  );
}

function Integrations() {
  const [tokens, setTokens] = useState<any[]>([]);
  const [hooks, setHooks] = useState<any[]>([]);
  const [feeds, setFeeds] = useState<any[]>([]);
  const [fresh, setFresh] = useState<{ label: string; value: string } | null>(null);
  const load = () => {
    api('/integrations/tokens').then(setTokens).catch(() => {});
    api('/integrations/webhooks').then(setHooks).catch(() => {});
    api('/integrations/feeds').then(setFeeds).catch(() => {});
  };
  useEffect(load, []);

  const newToken = async (preset?: 'calendar') => {
    const v = preset ? { name: 'Calendar subscription', read: false, write: false, calendar: true } : await showForm({
      title: 'New API token', description: 'For Shortcuts, Tasker, Zapier, n8n, Home Assistant or your own scripts. Give each app its own token so you can revoke it alone.',
      fields: [{ name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'iPhone Shortcuts' }, { name: 'read', label: 'Read', type: 'switch' }, { name: 'write', label: 'Write (create, update, delete)', type: 'switch' }, { name: 'calendar', label: 'Calendar feed', type: 'switch' }, { name: 'expiresInDays', label: 'Expires after (days)', type: 'number', min: 0, hint: 'empty = never' }],
      initial: { read: true, write: true },
    });
    if (!v) return;
    const scopes = ['read', 'write', 'calendar'].filter((s) => v[s]);
    const r = await api('/integrations/tokens', { body: { name: v.name, scopes, expiresInDays: v.expiresInDays || undefined } });
    setFresh(preset ? { label: 'Calendar URL', value: `${origin()}/api/calendar.ics?token=${r.token}` } : { label: 'Token', value: r.token });
    load();
  };
  const newHook = async () => {
    const v = await showForm({
      title: 'New webhook', description: 'Cairn POSTs JSON to this URL whenever matching data changes. Requests are signed with HMAC-SHA256 (header X-Cairn-Signature).',
      fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'url', label: 'URL', type: 'url', required: true }, { name: 'collections', label: 'Collections', type: 'text', hint: `comma separated, or * for all. e.g. tasks, expenses` }],
      initial: { collections: '*' },
    });
    if (!v) return;
    try {
      const r = await api('/integrations/webhooks', { body: { ...v, collections: String(v.collections).split(',').map((s) => s.trim()).filter(Boolean) } });
      setFresh({ label: 'Signing secret', value: r.secret });
      load();
    } catch (e) { toast((e as Error).message); }
  };
  const newFeed = async () => {
    const v = await showForm({
      title: 'Import a calendar', description: 'Paste a calendar’s secret iCal address. Google Calendar: Settings → your calendar → “Secret address in iCal format”. Outlook and Apple Calendar have similar links.',
      fields: [{ name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Work calendar' }, { name: 'url', label: 'iCal URL', type: 'url', required: true }, { name: 'color', label: 'Colour', type: 'chips', options: ['#257de0', '#f47230', '#00b894', '#6a4ce2', '#ec4647'].map((c) => ({ value: c, label: ' ', color: c })) }],
      initial: { color: '#257de0' },
    });
    if (!v) return;
    try { const r = await api('/integrations/feeds', { body: v }); toast(`Imported: ${r.status}`); load(); syncNow(); } catch (e) { toast((e as Error).message); }
  };

  return (
    <>
      {fresh && <Card><Secret label={fresh.label} value={fresh.value} /><div className="row" style={{ marginTop: 10 }}><button className="btn sm" onClick={() => setFresh(null)}>I’ve saved it</button></div></Card>}

      <Card title="Calendars" action={<button className="btn sm" onClick={newFeed}>Import calendar</button>}>
        <Row title="Show Cairn in your calendar app" desc="Events, dated tasks and bill due dates as a read-only subscription (Google, Apple, Outlook).">
          <button className="btn sm" onClick={() => newToken('calendar')}>Create subscription link</button>
        </Row>
        {feeds.map((f) => (
          <Row key={f.id} title={f.name} desc={`${f.last_status ?? 'not synced'}${f.last_synced_at ? ` · ${relTime(Number(f.last_synced_at))}` : ''}`}>
            <div className="row">
              <button className="btn sm" onClick={async () => { const r = await api(`/integrations/feeds/${f.id}/refresh`, { body: {} }); toast(r.status); load(); syncNow(); }}>Refresh</button>
              <button className="btn sm ghost danger" onClick={async () => { if (await confirmDialog(`Remove ${f.name}?`, { detail: 'Its imported events are removed from Cairn.', confirmLabel: 'Remove' })) { await api(`/integrations/feeds/${f.id}`, { method: 'DELETE' }); load(); syncNow(); } }}>Remove</button>
            </div>
          </Row>
        ))}
        {!feeds.length && <p className="small muted">Imported calendars refresh every few hours when the cron runs, or on demand.</p>}
      </Card>

      <Card title="API tokens" action={<button className="btn sm" onClick={() => newToken()}>New token</button>}>
        {tokens.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Name</th><th>Scopes</th><th>Last used</th><th /></tr></thead>
            <tbody>{tokens.map((t) => (
              <tr key={t.id}><td>{t.name}<div className="small mono muted">{t.prefix}…</div></td><td>{String(t.scopes).split(',').map((s) => <span key={s} className="badge" style={{ marginRight: 4 }}>{s}</span>)}</td><td>{t.last_used_at ? relTime(Number(t.last_used_at)) : 'never'}</td>
                <td><button className="btn sm ghost danger" onClick={async () => { if (await confirmDialog(`Revoke “${t.name}”?`, { detail: 'Apps using it stop working immediately.', confirmLabel: 'Revoke' })) { await api(`/integrations/tokens/${t.id}`, { method: 'DELETE' }); load(); } }}>Revoke</button></td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty>No tokens yet.</Empty>}
        <hr className="soft" />
        <div className="small muted" style={{ marginBottom: 6 }}>Quick capture from anything that can send HTTP (Shortcuts, Tasker, Zapier):</div>
        <code className="code">{`curl -X POST ${origin()}/api/v1/capture \\
  -H "Authorization: Bearer ck_…" -H "Content-Type: application/json" \\
  -d '{"type":"task","text":"Call the bank","time":"15:00"}'`}</code>
        <p className="small muted">Types: task, reminder, expense, grocery, note, event. Full reference in <b>docs/API.md</b>.</p>
      </Card>

      <Card title="Webhooks" action={<button className="btn sm" onClick={newHook}>New webhook</button>}>
        {hooks.length ? hooks.map((h) => (
          <Row key={h.id} title={h.name} desc={<>{h.url}<br />{h.collections} · last: {h.last_status ?? 'never sent'}</>}>
            <div className="row">
              <Switch checked={Boolean(h.active)} onChange={async (v) => { await api(`/integrations/webhooks/${h.id}`, { method: 'PATCH', body: { active: v } }); load(); }} label="Active" />
              <button className="btn sm" onClick={async () => { const r = await api(`/integrations/webhooks/${h.id}/test`, { body: {} }); toast(`Ping → ${r.status}`); load(); }}>Test</button>
              <button className="btn sm ghost danger" onClick={async () => { await api(`/integrations/webhooks/${h.id}`, { method: 'DELETE' }); load(); }}>Delete</button>
            </div>
          </Row>
        )) : <Empty>Send changes to Zapier, Make, n8n, Slack, Discord or your own service.</Empty>}
      </Card>
    </>
  );
}

// ─── Data & sync ────────────────────────────────────────────────────────────

function DataSync() {
  const s = useSync();
  const [cursor, setCursor] = useState<number>();
  useEffect(() => { idb.getMeta<number>('cursor').then(setCursor); }, [s.lastSyncAt]);
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ app: 'cairn', version: 1, exportedAt: new Date().toISOString(), data: snapshot() }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cairn-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  const importJson = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const json = JSON.parse(await f.text());
        if (json.app !== 'cairn' || !json.data) throw new Error('Not a Cairn backup');
        if (!(await confirmDialog('Import this backup?', { detail: 'Records are merged by id; imported versions replace matching ones.', confirmLabel: 'Import' }))) return;
        let n = 0;
        for (const [col, recs] of Object.entries(json.data as Record<string, any[]>)) {
          if (!(COLLECTIONS as readonly string[]).includes(col)) continue;
          for (const r of recs) { const { updatedAt: _u, ...rest } = r; put(col as CollectionName, rest); n++; }
        }
        toast(`Imported ${n} records`);
      } catch (e) { toast((e as Error).message); }
    };
    input.click();
  };
  return (
    <>
      <Card title="Sync">
        <Row title="Status" desc={s.error ?? (s.lastSyncAt ? `Last synced ${relTime(s.lastSyncAt)}` : 'Not synced yet')}><span className="badge">{s.status}{s.pending ? ` · ${s.pending} pending` : ''}</span></Row>
        <Row title="Sync now"><button className="btn" onClick={() => syncNow().then(() => toast('Synced'))}>Sync</button></Row>
        <Row title="Server" desc={isNative ? 'Change it by signing out.' : 'This website.'}><span className="mono small">{origin()}</span></Row>
        <Row title="This device" desc={`${platform} · id ${deviceId()} · ${totalRecords()} records · cursor ${cursor ?? 0}`}><span /></Row>
        <Row title="Rebuild local copy" desc="Re-downloads everything from the server. Use if this device looks out of date.">
          <button className="btn" onClick={async () => {
            if (s.pending && !(await confirmDialog(`${s.pending} changes haven’t synced yet`, { detail: 'They will be lost. Sync first if you can.', confirmLabel: 'Rebuild anyway', danger: true }))) return;
            const verifier = await idb.getMeta('verifier');
            await wipeLocal();
            if (verifier) await idb.setMeta('verifier', verifier);
            await resetCursor();
            await syncNow();
            toast('Local copy rebuilt');
          }}>Rebuild</button>
        </Row>
      </Card>
      <Card title="Backup">
        <Row title="Export everything" desc="A JSON file with all your data."><button className="btn" onClick={exportJson}>Export JSON</button></Row>
        <Row title="Import a backup" desc="Merges a Cairn JSON export into your data."><button className="btn" onClick={importJson}>Import JSON</button></Row>
      </Card>
    </>
  );
}

function About() {
  return (
    <Card title="Cairn">
      <p>A calm, local-first planner. Your data is stored on each device first and synced through your own Turso database.</p>
      <ul className="small muted" style={{ lineHeight: '22px' }}>
        <li><b>User guide:</b> docs/USER_GUIDE.md</li>
        <li><b>Deploy & configure:</b> docs/DEPLOYMENT.md</li>
        <li><b>Android app:</b> docs/ANDROID.md</li>
        <li><b>API, webhooks & recipes:</b> docs/API.md</li>
        <li><b>Security model:</b> docs/SECURITY.md</li>
      </ul>
      <p className="small muted">Keyboard: <kbd>Ctrl/⌘ K</kbd> search & quick add · <kbd>Ctrl/⌘ Shift L</kbd> lock.</p>
    </Card>
  );
}
