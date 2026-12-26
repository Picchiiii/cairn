import { useEffect, useState } from 'react';
import { Bell, Check as CheckIcon, Database, Info, LayoutGrid, Palette, Plug, Shield, User } from 'lucide-react';
import { Card, Switch, confirmDialog, showForm, toast } from '../components/ui';
import { api, apiBase, ApiError, setToken } from '../lib/api';
import { relTime, WEEKDAY_LONG, orderedWeekdays } from '../lib/dates';
import * as idb from '../lib/idb';
import { permissionState, requestPermission, reschedule, testNotification } from '../lib/notifications';
import { deviceId, isNative, platform } from '../lib/platform';
import { navigate, ROUTES, useRoute } from '../lib/router';
import { useSettings } from '../lib/settings';
import { put, snapshot, totalRecords, touchAll, useRecord, wipeLocal } from '../lib/store';
import { LEGAL_VERSION } from '../../shared/legal';
import { CONTACT_URL } from './public/Legal';
import { autoUpdatesOn, checkForUpdate, installedVersion, setAutoUpdates, showUpdate } from '../lib/updates';
import { resetCursor, syncNow, useSync } from '../lib/sync';
import { ACCENTS, isDark, MODES, PALETTES, useAppearance } from '../lib/theme';
import { useVault } from '../lib/vault';
import { COLLECTIONS, type CollectionName } from '../../shared/collections';
import Security, { Row, useMe } from './settings/Security';
import Integrations, { ServerChannels } from './settings/Integrations';

const TABS = [
  { key: 'profile', label: 'Account', icon: <User size={15} /> },
  { key: 'appearance', label: 'Appearance', icon: <Palette size={15} /> },
  { key: 'sections', label: 'Sections', icon: <LayoutGrid size={15} /> },
  { key: 'security', label: 'Security & privacy', icon: <Shield size={15} /> },
  { key: 'notifications', label: 'Notifications', icon: <Bell size={15} /> },
  { key: 'integrations', label: 'Integrations', icon: <Plug size={15} /> },
  { key: 'data', label: 'Data & sync', icon: <Database size={15} /> },
  { key: 'about', label: 'About', icon: <Info size={15} /> },
] as const;

const msg = (e: unknown) => (e as ApiError).body?.message ?? (e as Error).message;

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
          {tab === 'sections' && <Sections />}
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

// ─── Account ─────────────────────────────────────────────────────────────────

function Profile() {
  const [p, save] = useSettings('profile');
  const [me] = useMe();
  const zones = (Intl as any).supportedValuesOf?.('timeZone') as string[] | undefined;
  const deleteAccount = async () => {
    const v = await showForm({
      title: 'Delete your account',
      description: 'Everything is deleted from the server immediately: all your data, sessions, passkeys and integrations. This can’t be undone. Export a backup first if you might want it.',
      fields: [
        { name: 'password', label: 'Password', type: 'password', required: true },
        ...(me?.totp ? [{ name: 'code', label: 'Authenticator or recovery code', type: 'text' as const, required: true }] : []),
        { name: 'confirm', label: 'Type DELETE to confirm', type: 'text', required: true },
      ],
      submitLabel: 'Delete forever',
    });
    if (!v) return;
    try {
      await api('/auth/account/delete', { body: v });
      await setToken(null);
      await wipeLocal();
      localStorage.clear();
      location.hash = '/welcome';
      location.reload();
    } catch (e) { toast(msg(e)); }
  };
  return (
    <>
      <Card title="You">
        <Row title="Name" desc="Used in the greeting."><input className="input" defaultValue={p.name} onBlur={(e) => { const name = e.target.value.trim(); save({ name }); api('/auth/me', { method: 'PATCH', body: { name } }).catch(() => {}); }} /></Row>
        <Row title="Email" desc={me ? (me.emailVerified ? `Verified · member since ${new Date(me.createdAt).toLocaleDateString()}` : 'Not verified yet') : 'Loading…'}><span className="small mono">{me?.email ?? ''}</span></Row>
        <Row title="Time zone" desc="Used for server reminders and calendar feeds.">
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
      <SectionPrefs />
      <Card title="Delete account">
        <Row title="Delete your account and all data" desc="Removes everything from the server. Devices are signed out.">
          <button className="btn sm danger" onClick={deleteAccount}>Delete account</button>
        </Row>
      </Card>
    </>
  );
}

function SectionPrefs() {
  const [focus, saveFocus] = useSettings('focus');
  const [health, saveHealth] = useSettings('health');
  const [journal, saveJournal] = useSettings('journal');
  const num = (v: string, d: number, lo = 1, hi = 240) => Math.min(hi, Math.max(lo, Number(v) || d));
  return (
    <Card title="Section preferences">
      <div className="sub-h" style={{ marginTop: 0 }}>Focus</div>
      <Row title="Focus / short / long break" desc="Minutes.">
        <div className="row">
          <input className="input" style={{ width: 70 }} type="number" defaultValue={focus.focusMin} onBlur={(e) => saveFocus({ focusMin: num(e.target.value, 25) })} aria-label="Focus minutes" />
          <input className="input" style={{ width: 70 }} type="number" defaultValue={focus.shortMin} onBlur={(e) => saveFocus({ shortMin: num(e.target.value, 5) })} aria-label="Short break minutes" />
          <input className="input" style={{ width: 70 }} type="number" defaultValue={focus.longMin} onBlur={(e) => saveFocus({ longMin: num(e.target.value, 15) })} aria-label="Long break minutes" />
        </div>
      </Row>
      <Row title="Daily focus goal" desc="Sessions per day."><input className="input" type="number" min={1} max={20} defaultValue={focus.dailyGoal} onBlur={(e) => saveFocus({ dailyGoal: num(e.target.value, 4, 1, 20) })} /></Row>
      <Row title="Start breaks automatically"><Switch checked={focus.autoBreak} onChange={(v) => saveFocus({ autoBreak: v })} label="Start breaks automatically" /></Row>
      <Row title="Chime when a session ends"><Switch checked={focus.sound} onChange={(v) => saveFocus({ sound: v })} label="Chime" /></Row>
      <div className="sub-h">Health</div>
      <Row title="Sleep target" desc="Hours per night."><input className="input" type="number" step={0.5} min={4} max={12} defaultValue={health.sleepTarget} onBlur={(e) => saveHealth({ sleepTarget: num(e.target.value, 8, 4, 12) })} /></Row>
      <Row title="Caffeine limit" desc="Cups per day."><input className="input" type="number" min={0} max={12} defaultValue={health.caffeineLimit} onBlur={(e) => saveHealth({ caffeineLimit: num(e.target.value, 3, 0, 12) })} /></Row>
      <Row title="Track menstrual cycle" desc="Shows the Cycle tab with predictions. Stays private to your account."><Switch checked={health.trackCycle} onChange={(v) => saveHealth({ trackCycle: v })} label="Track cycle" /></Row>
      <div className="sub-h">Journal</div>
      <Row title="Daily prompt"><Switch checked={journal.prompts} onChange={(v) => saveJournal({ prompts: v })} label="Daily prompt" /></Row>
      <Row title="Three good things"><Switch checked={journal.gratitude} onChange={(v) => saveJournal({ gratitude: v })} label="Gratitude" /></Row>
    </Card>
  );
}

// ─── Appearance ──────────────────────────────────────────────────────────────

function Appearance() {
  const [a, set] = useAppearance();
  const dark = isDark(a);
  return (
    <>
      <Card title="Theme" meta="this device">
        <div className="mode-grid" role="radiogroup" aria-label="Light or dark">
          {MODES.map((m) => (
            <button key={m.id} role="radio" aria-checked={a.mode === m.id} className="mode-card" onClick={() => set({ mode: m.id })}>
              <b>{m.label}</b>{m.desc && <span className="small muted">{m.desc}</span>}
            </button>
          ))}
        </div>
        <div className="theme-gallery" role="radiogroup" aria-label="Palette">
          {PALETTES.map((p) => {
            const [bg, card, ink, accent] = dark ? p.dark : p.light;
            return (
              <button key={p.id} role="radio" aria-checked={a.palette === p.id} className="theme-card" onClick={() => set({ palette: p.id })}>
                <span className="theme-prev" style={{ background: bg }}>
                  <span style={{ background: card, color: ink }}><i style={{ background: ink }} /><i style={{ background: ink, opacity: 0.35 }} /><i style={{ background: ink, opacity: 0.2 }} /><b style={{ background: accent }} /></span>
                </span>
                <span className="theme-name">{a.palette === p.id && <CheckIcon size={13} />} {p.name}</span>
                <span className="small muted">{p.desc}</span>
              </button>
            );
          })}
        </div>
      </Card>
      <Card title="Accent">
        <div className="accent-row" role="radiogroup" aria-label="Accent colour">
          {ACCENTS.map((c) => (
            <button key={c.id} role="radio" aria-checked={a.accent === c.id} className="accent-dot" title={c.name} aria-label={c.name}
              style={{ background: c.id === 'auto' ? `conic-gradient(${(dark ? PALETTES.find((p) => p.id === a.palette)?.dark : PALETTES.find((p) => p.id === a.palette)?.light)?.[3] ?? 'var(--ink)'} 0 50%, var(--ink) 50% 100%)` : dark ? c.dark : c.light }} onClick={() => set({ accent: c.id })}>
              {a.accent === c.id && <CheckIcon size={14} color={c.id === 'auto' ? 'var(--bg)' : dark ? '#000' : '#fff'} />}
            </button>
          ))}
        </div>
        <p className="small muted">Used for buttons, links, focus rings and highlights. Every accent keeps readable contrast in light and dark.</p>
      </Card>
      <Card title="Comfort">
        <Row title="Text size" desc={`${Math.round(a.scale * 100)}%`}>
          <input type="range" min={0.85} max={1.3} step={0.05} value={a.scale} onChange={(e) => set({ scale: Number(e.target.value) })} aria-label="Text size" style={{ width: 180 }} />
        </Row>
        <Row title="Density" desc="Compact fits more on screen.">
          <div className="segmented">
            {(['comfortable', 'compact'] as const).map((d) => <button key={d} aria-pressed={a.density === d} onClick={() => set({ density: d })}>{d[0].toUpperCase() + d.slice(1)}</button>)}
          </div>
        </Row>
        <Row title="Reduce motion" desc="Turns off animations and transitions."><Switch checked={a.motion === 'reduced'} onChange={(v) => set({ motion: v ? 'reduced' : 'full' })} label="Reduce motion" /></Row>
      </Card>
    </>
  );
}

// ─── Sections ────────────────────────────────────────────────────────────────

function Sections() {
  const [nav, save] = useSettings('nav');
  const toggle = (path: string, show: boolean) => save({ hidden: show ? nav.hidden.filter((p) => p !== path) : [...nav.hidden, path], mobile: show ? nav.mobile : nav.mobile.filter((p) => p !== path) });
  const toggleMobile = (path: string) => {
    const has = nav.mobile.includes(path);
    if (!has && nav.mobile.length >= 4) return toast('The bottom bar holds 4 sections; remove one first');
    save({ mobile: has ? nav.mobile.filter((p) => p !== path) : [...nav.mobile, path] });
  };
  const groups = [...new Set(ROUTES.map((r) => r.group))];
  return (
    <Card title="Sections" meta="synced to all devices">
      <p className="small muted" style={{ marginTop: -4 }}>Show only what you use. Hidden sections keep their data. Pick up to 4 for the phone’s bottom bar; the rest live under “More”.</p>
      {groups.map((g) => (
        <div key={g}>
          <div className="sub-h">{g}</div>
          {ROUTES.filter((r) => r.group === g).map((r) => {
            const shown = r.path === 'today' || !nav.hidden.includes(r.path);
            return (
              <Row key={r.path} title={r.label}>
                <div className="row">
                  <button className="chip" disabled={!shown} aria-pressed={nav.mobile.includes(r.path)} onClick={() => toggleMobile(r.path)} title="Show in the phone’s bottom bar">Bottom bar</button>
                  <Switch checked={shown} onChange={(v) => r.path !== 'today' && toggle(r.path, v)} label={`Show ${r.label}`} />
                </div>
              </Row>
            );
          })}
        </div>
      ))}
    </Card>
  );
}

// ─── Notifications ───────────────────────────────────────────────────────────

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
    ['birthdays', 'Birthdays & countdowns', 'On the morning of the day'],
    ['journal', 'Journal nudge', 'If you haven’t written by the evening'],
  ];
  return (
    <>
      <Card title="Notifications">
        <Row title="Enable notifications" desc="Master switch for every channel."><Switch checked={n.enabled} onChange={(v) => { save({ enabled: v }); setTimeout(reschedule, 300); }} label="Enable notifications" /></Row>
        {types.map(([k, title, desc]) => (
          <Row key={k} title={title} desc={desc}><Switch checked={Boolean(n.types[k])} onChange={(v) => { save({ types: { ...n.types, [k]: v } }); setTimeout(reschedule, 300); }} label={title} /></Row>
        ))}
        <Row title="Heads-up time" desc="Minutes before events, tasks and schedule items."><input className="input" type="number" min={0} max={240} defaultValue={n.leadMinutes} onBlur={(e) => save({ leadMinutes: Math.max(0, Number(e.target.value) || 0) })} /></Row>
        <Row title="Morning brief at"><input className="input" type="time" defaultValue={n.briefTime} onBlur={(e) => save({ briefTime: e.target.value || '07:30' })} /></Row>
        <Row title="Evening check-in at"><input className="input" type="time" defaultValue={n.eveningTime} onBlur={(e) => save({ eveningTime: e.target.value || '21:00' })} /></Row>
        <Row title="Journal nudge at"><input className="input" type="time" defaultValue={n.journalTime} onBlur={(e) => save({ journalTime: e.target.value || '21:30' })} /></Row>
        <Row title="Quiet hours" desc="Nothing is sent in this window (the morning brief still is).">
          <div className="row"><input className="input" type="time" defaultValue={n.quietStart} onBlur={(e) => save({ quietStart: e.target.value })} aria-label="Quiet from" /><span className="muted">to</span><input className="input" type="time" defaultValue={n.quietEnd} onBlur={(e) => save({ quietEnd: e.target.value })} aria-label="Quiet until" /></div>
        </Row>
      </Card>
      <Card title="On this device" meta={isNative ? 'Android, works offline' : 'Browser, while Cairn is open'}>
        <Row title="Device notifications" desc={isNative ? 'Scheduled with Android, so they arrive even when the app is closed.' : 'Browsers only deliver while a Cairn tab is open. For reliable phone pushes use the Android app, ntfy or Telegram.'}>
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

// ─── Data & sync ─────────────────────────────────────────────────────────────

function DataSync() {
  const s = useSync();
  const vault = useVault();
  const [cursor, setCursor] = useState<number>();
  useEffect(() => { idb.getMeta<number>('cursor').then(setCursor); }, [s.lastSyncAt]);
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ app: 'cairn', version: 2, exportedAt: new Date().toISOString(), data: snapshot() }, null, 2)], { type: 'application/json' });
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
        <Row title="Encryption" desc={vault.serverEnabled ? 'End-to-end: only your devices can read your data.' : 'In transit (HTTPS) and at rest on the database. Turn on end-to-end under Security.'}><span className={`badge ${vault.serverEnabled ? 'done' : ''}`}>{vault.serverEnabled ? 'end-to-end' : 'standard'}</span></Row>
        <Row title="Server" desc={isNative ? 'Change it by signing out.' : 'This website.'}><span className="mono small">{isNative ? apiBase() : location.origin}</span></Row>
        <Row title="This device" desc={`${platform} · id ${deviceId()} · ${totalRecords()} records · cursor ${cursor ?? 0}`}><span /></Row>
        <Row title="Upload everything again" desc="Re-sends every record from this device. Use if another device is missing data.">
          <button className="btn" onClick={async () => { await touchAll(); await syncNow(); toast('Re-uploaded'); }}>Re-upload</button>
        </Row>
        <Row title="Rebuild local copy" desc="Re-downloads everything from the server. Use if this device looks out of date.">
          <button className="btn" onClick={async () => {
            if (s.pending && !(await confirmDialog(`${s.pending} changes haven’t synced yet`, { detail: 'They will be lost. Sync first if you can.', confirmLabel: 'Rebuild anyway', danger: true }))) return;
            const keep = await Promise.all(['verifier', 'localEnc', 'vaultKey', 'vaultEnabled', 'userId'].map(async (k) => [k, await idb.getMeta(k)] as const));
            await wipeLocal();
            for (const [k, v] of keep) if (v !== undefined) await idb.setMeta(k, v);
            await resetCursor();
            await syncNow();
            toast('Local copy rebuilt');
          }}>Rebuild</button>
        </Row>
      </Card>
      <Card title="Backup">
        <Row title="Export everything" desc="A JSON file with all your data (unencrypted, so keep it safe)."><button className="btn" onClick={exportJson}>Export JSON</button></Row>
        <Row title="Import a backup" desc="Merges a Cairn JSON export into your data."><button className="btn" onClick={importJson}>Import JSON</button></Row>
        <Row title="Import from other apps" desc="Todoist, Notion, Markdown notes, bank CSVs."><button className="btn" onClick={() => navigate('settings?tab=integrations')}>Open</button></Row>
      </Card>
    </>
  );
}

/** Android: in-app updates (see src/lib/updates.ts). */
function AppUpdates() {
  const [auto, setAuto] = useState(autoUpdatesOn());
  const [installed, setInstalled] = useState<{ name: string; code: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { installedVersion().then(setInstalled).catch(() => {}); }, []);
  const check = async () => {
    setBusy(true);
    setMsg('');
    const r = await checkForUpdate();
    setBusy(false);
    if (r.status === 'available') showUpdate(r.info);
    else setMsg(r.status === 'latest' ? `You have the latest version (${r.installed.name}).` : r.message);
  };
  return (
    <Card title="App updates" meta={installed ? `v${installed.name}` : undefined}>
      <Row title="Automatic updates" desc="Check when Cairn opens and offer new versions. You always confirm the install.">
        <Switch checked={auto} onChange={(v) => { setAuto(v); setAutoUpdates(v); }} label="Automatic updates" />
      </Row>
      <Row title="Check for updates" desc={msg || 'Downloads are verified with SHA-256 and signed with the same key as this app.'}>
        <button className="btn sm" onClick={check} disabled={busy}>{busy ? 'Checking…' : 'Check now'}</button>
      </Row>
    </Card>
  );
}

function About() {
  const [health, setHealth] = useState<any>(null);
  const consents = useRecord('settings', 'consents');
  useEffect(() => { api('/health').then(setHealth).catch(() => {}); }, []);
  return (
    <>
      <Card title="Cairn" meta={`v${__APP_VERSION__}`}>
        <p>A calm, local-first planner. Everything is saved on your device first and syncs across your phone and the web.</p>
        <ul className="small muted" style={{ lineHeight: '22px' }}>
          <li>Your data works offline and syncs when you’re back online.</li>
          <li>Optional end-to-end encryption, passkeys and two-step verification.</li>
          <li>No ads, no trackers, no selling data. See <a className="link" href="#/privacy">Privacy</a> and <a className="link" href="#/terms">Terms</a>.</li>
          {!isNative && <li>Get the Android app on the <a className="link" href="#/download">download page</a>.</li>}
        </ul>
        <p className="small muted">Keyboard: <kbd>Ctrl/⌘ K</kbd> or <kbd>/</kbd> search & quick add · <kbd>?</kbd> all shortcuts · <kbd>Ctrl/⌘ Shift L</kbd> lock.</p>
      </Card>
      {isNative && <AppUpdates />}
      <Card title="Legal & privacy">
        <Row title="Terms of service" desc={`Version ${LEGAL_VERSION}`}><a className="btn sm" href="#/terms">Read</a></Row>
        <Row title="Privacy notice" desc="What we collect and your rights"><a className="btn sm" href="#/privacy">Read</a></Row>
        <Row title="Cookies & storage" desc="Essential only, no tracking"><a className="btn sm" href="#/cookies">Read</a></Row>
        <Row title="Health data consent" desc={consents?.health ? `Given ${new Date(consents.health).toLocaleDateString()}` : 'Not given: asked when you open Health'}>
          {consents?.health && <button className="btn sm" onClick={async () => { if (await confirmDialog('Withdraw health data consent?', { detail: 'Health, Fitness and Self-care will ask again before you use them. To also erase what you recorded, delete those entries or your account.', confirmLabel: 'Withdraw' })) put('settings', { ...consents, id: 'consents', health: null }); }}>Withdraw</button>}
        </Row>
        <Row title="Contact, requests and grievances" desc="Data requests, questions or complaints"><a className="btn sm" href={CONTACT_URL} target="_blank" rel="noreferrer">Contact</a></Row>
        <Row title="Open-source licence" desc="MIT License"><a className="btn sm" href="https://github.com/Picchiiii/cairn/blob/main/LICENSE" target="_blank" rel="noreferrer">View</a></Row>
      </Card>
      {health && (
        <Card title="Server">
          <Row title="Status" desc={`Email ${health.email ? 'on' : 'off'} · Google ${health.google ? 'on' : 'off'} · Telegram bot ${health.telegramBot ? 'on' : 'off'} · Sign-ups ${health.signups ? 'open' : 'closed'}`}><span className="badge done">online</span></Row>
        </Card>
      )}
    </>
  );
}
