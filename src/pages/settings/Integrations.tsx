import { useEffect, useState } from 'react';
import { CalendarDays, Copy, Send, Upload } from 'lucide-react';
import { Card, Empty, Switch, confirmDialog, showForm, toast } from '../../components/ui';
import { api, apiBase, ApiError } from '../../lib/api';
import { relTime, today } from '../../lib/dates';
import { isNative } from '../../lib/platform';
import { useRoute, navigate } from '../../lib/router';
import { useSettings } from '../../lib/settings';
import { all, putMany } from '../../lib/store';
import { syncNow } from '../../lib/sync';
import { useVault } from '../../lib/vault';
import { Row } from './Security';

const origin = () => (isNative ? apiBase() : location.origin);
const copy = async (text: string) => { await navigator.clipboard.writeText(text); toast('Copied'); };
const msg = (e: unknown) => (e as ApiError).body?.message ?? (e as Error).message;

function Secret({ label, value }: { label: string; value: string }) {
  return (
    <div className="col" style={{ gap: 6, marginTop: 10 }}>
      <span className="small" style={{ fontWeight: 500 }}>{label}: copy it now; it won’t be shown again.</span>
      <div className="secret"><code>{value}</code><button className="icon-btn sm" aria-label="Copy" onClick={() => copy(value)}><Copy size={14} /></button></div>
    </div>
  );
}

// ─── Google Calendar ─────────────────────────────────────────────────────────

function Google() {
  const { query } = useRoute();
  const [g, setG] = useState<any>(null);
  const [cals, setCals] = useState<{ id: string; summary: string; primary?: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const load = () => api('/integrations/google').then((r) => { setG(r); if (r.connected) api('/integrations/google/calendars').then(setCals).catch(() => {}); }).catch(() => setG({ configured: false }));
  useEffect(() => {
    load();
    const result = query.get('google');
    if (result) {
      toast({ connected: 'Google Calendar connected', denied: 'Google access was declined', expired: 'That link expired, try again', error: 'Couldn’t connect Google Calendar' }[result] ?? result);
      navigate('settings?tab=integrations');
      if (result === 'connected') syncNow();
    }
  }, []);
  if (!g) return null;
  const connect = async () => {
    const ok = await confirmDialog('Connect Google Calendar?', {
      detail: 'Cairn will read and write events on the calendar you pick, so both stay in sync. Google data is used only for this sync, never for ads, and is deleted when you disconnect. See the Privacy notice, section 6.',
      confirmLabel: 'Continue to Google',
    });
    if (!ok) return;
    try {
      const { url } = await api('/integrations/google/start', { body: {} });
      if (isNative) window.open(url, '_system'); else location.href = url;
    } catch (e) { toast(msg(e)); }
  };
  const sync = async () => { setBusy(true); try { const r = await api('/integrations/google/sync', { body: {} }); toast(r.status); await syncNow(); load(); } finally { setBusy(false); } };
  return (
    <Card title={<span className="row" style={{ gap: 8 }}><CalendarDays size={15} /> Google Calendar</span>} meta={g.connected ? 'two-way' : undefined}>
      {!g.configured ? (
        <p className="small muted">Not set up on this server. The owner adds <code className="mono">GOOGLE_CLIENT_ID</code> and <code className="mono">GOOGLE_CLIENT_SECRET</code> (see docs/DEPLOYMENT.md). Meanwhile you can import any calendar by its iCal link below.</p>
      ) : !g.connected ? (
        <Row title="Connect your Google account" desc="Events appear in Cairn, and what you add or change in Cairn goes back to Google.">
          <button className="btn sm primary" onClick={connect}>Connect</button>
        </Row>
      ) : (
        <>
          <Row title={g.email} desc={`${g.lastStatus ?? 'Waiting for first sync'}${g.lastSyncAt ? ` · ${relTime(Number(g.lastSyncAt))}` : ''}`}>
            <button className="btn sm" disabled={busy} onClick={sync}>{busy ? 'Syncing…' : 'Sync now'}</button>
          </Row>
          <Row title="Calendar" desc="Which Google calendar to keep in step.">
            <select className="select" value={g.calendarId ?? 'primary'} onChange={async (e) => { await api('/integrations/google', { method: 'PATCH', body: { calendarId: e.target.value } }); toast('Calendar changed'); syncNow(); load(); }}>
              {!cals.length && <option value={g.calendarId ?? 'primary'}>{g.calendarId ?? 'primary'}</option>}
              {cals.map((c) => <option key={c.id} value={c.primary ? 'primary' : c.id}>{c.summary}{c.primary ? ' (main)' : ''}</option>)}
            </select>
          </Row>
          <Row title="Send Cairn events to Google" desc="Off = Google → Cairn only.">
            <Switch checked={g.pushLocal} onChange={async (v) => { await api('/integrations/google', { method: 'PATCH', body: { pushLocal: v } }); load(); }} label="Send Cairn events to Google" />
          </Row>
          <Row title="Disconnect" desc="Revokes Cairn’s access to your Google account.">
            <button className="btn sm ghost danger" onClick={async () => {
              const keep = await confirmDialog('Disconnect Google Calendar?', { detail: 'Choose “Disconnect” to keep the copied events in Cairn. Use the “Remove events” button to delete them too.', confirmLabel: 'Disconnect' });
              if (!keep) return;
              await api('/integrations/google', { method: 'DELETE' }); toast('Disconnected'); load();
            }}>Disconnect</button>
            <button className="btn sm ghost danger" onClick={async () => {
              if (!(await confirmDialog('Disconnect and remove Google events from Cairn?', { confirmLabel: 'Remove', danger: true }))) return;
              await api('/integrations/google?removeEvents=1', { method: 'DELETE' }); await syncNow(); toast('Disconnected'); load();
            }}>Remove events</button>
          </Row>
        </>
      )}
    </Card>
  );
}

// ─── Telegram bot ────────────────────────────────────────────────────────────

function TelegramBot() {
  const [t, setT] = useState<any>(null);
  const [link, setLink] = useState<{ code: string; url: string | null; bot: string | null } | null>(null);
  const load = () => api('/integrations/telegram').then(setT).catch(() => setT({ configured: false }));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!link) return;
    const i = setInterval(() => api('/integrations/telegram').then((r) => { if (r.linked) { setT(r); setLink(null); toast('Telegram linked'); } }), 3000);
    return () => clearInterval(i);
  }, [link]);
  if (!t?.configured) return null;
  return (
    <Card title={<span className="row" style={{ gap: 8 }}><Send size={15} /> Telegram bot</span>} meta={t.bot ? `@${t.bot}` : undefined}>
      {t.linked ? (
        <>
          <Row title={`Linked${t.linked.username ? ` to @${t.linked.username}` : ''}`} desc={`Since ${new Date(Number(t.linked.linkedAt)).toLocaleDateString()}. Message the bot to add things; reminders arrive there too.`}>
            <button className="btn sm ghost danger" onClick={async () => { await api('/integrations/telegram', { method: 'DELETE' }); load(); }}>Unlink</button>
          </Row>
          <div className="small muted" style={{ lineHeight: '21px' }}>
            Try: <code className="mono">buy milk</code> · <code className="mono">r call mum 6pm</code> · <code className="mono">e 250 lunch</code> · <code className="mono">g eggs</code> · <code className="mono">j felt good today</code> · <code className="mono">w 2</code> · <code className="mono">/today</code>
          </div>
        </>
      ) : link ? (
        <Row title="Open Telegram and press Start" desc={link.url ? 'This link works for 15 minutes.' : `Send /start ${link.code} to the bot.`}>
          {link.url ? <a className="btn sm primary" href={link.url} target="_blank" rel="noreferrer">Open Telegram</a> : <button className="btn sm" onClick={() => copy(`/start ${link.code}`)}>Copy command</button>}
        </Row>
      ) : (
        <Row title="Add things by chatting" desc="Send a message to add a task, expense, grocery, journal line and more. Get your reminders there too.">
          <button className="btn sm primary" onClick={async () => { try { setLink(await api('/integrations/telegram/link', { body: {} })); } catch (e) { toast(msg(e)); } }}>Link Telegram</button>
        </Row>
      )}
    </Card>
  );
}

// ─── Imports ─────────────────────────────────────────────────────────────────

/** RFC 4180-ish CSV parser: quotes, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const toObjects = (rows: string[][]) => {
  const [head, ...rest] = rows;
  const keys = (head ?? []).map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
};
const pick = (o: Record<string, string>, ...names: string[]) => { for (const n of names) if (o[n]) return o[n]; return ''; };
/** Accepts ISO dates and common Notion/Todoist forms ("March 4, 2026", "2026-03-04 10:00"). */
function toDate(s: string): { date: string | null; time: string | null } {
  if (!s) return { date: null, time: null };
  const iso = s.match(/(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/);
  if (iso) return { date: iso[1], time: iso[2] ?? null };
  const d = new Date(s.replace(/ → .*$/, '').replace(/\(.*\)/, ''));
  if (Number.isNaN(d.getTime())) return { date: null, time: null };
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = /\d{1,2}:\d{2}/.test(s) ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : null;
  return { date, time };
}

const pickFile = (accept: string, multiple = false) => new Promise<File[]>((resolve) => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => resolve([...(input.files ?? [])]);
  input.click();
});

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Tiny Markdown → HTML for imported notes: headings, lists, checkboxes, bold/italic, links, paragraphs. */
export function mdToHtml(md: string): string {
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\W)\*(.+?)\*(?=\W|$)/g, '$1<i>$2</i>').replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) { close(); continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)/))) { close(); out.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`); continue; }
    if ((m = line.match(/^\s*[-*]\s+\[( |x)\]\s+(.*)/i))) { close(); out.push(`<p>${m[1].trim() ? '☑' : '☐'} ${inline(m[2])}</p>`); continue; }
    if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = line.match(/^>\s?(.*)/))) { close(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    close();
    out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join('');
}

function Imports() {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    try { const r = await fn(); if (r) toast(r); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };

  const todoist = () => run(async () => {
    const [f] = await pickFile('.csv,text/csv');
    if (!f) return;
    const rows = toObjects(parseCsv(await f.text()));
    const prio: Record<string, string> = { '1': 'high', '2': 'medium', '3': 'low', '4': 'none' };
    const tasks = rows.filter((r) => (r.type ?? 'task') === 'task' && r.content).map((r) => {
      const { date, time } = toDate(pick(r, 'date', 'due date', 'deadline'));
      const rec = /every|daily|weekly|monthly/i.test(r.date ?? '') ? (/day|daily/i.test(r.date) ? 'daily' : /month/i.test(r.date) ? 'monthly' : 'weekly') : null;
      return { title: r.content.replace(/\s*@\w+/g, '').trim(), notes: r.description || undefined, date, time, priority: prio[r.priority] ?? 'none', repeat: rec, project: f.name.replace(/\.csv$/i, '').slice(0, 40), done: false };
    });
    if (!tasks.length) throw new Error('No tasks found. Export a project from Todoist as CSV (… → Export as a template → CSV).');
    if (!(await confirmDialog(`Import ${tasks.length} tasks from Todoist?`, { confirmLabel: 'Import' }))) return;
    putMany('tasks', tasks);
    return `Imported ${tasks.length} tasks`;
  });

  const notionCsv = () => run(async () => {
    const [f] = await pickFile('.csv,text/csv');
    if (!f) return;
    const rows = toObjects(parseCsv(await f.text()));
    const tasks = rows.map((r) => {
      const title = pick(r, 'name', 'title', 'task', 'task name', 'content');
      const status = pick(r, 'status', 'done', 'complete', 'completed', 'checkbox').toLowerCase();
      const { date, time } = toDate(pick(r, 'date', 'due', 'due date', 'deadline', 'when'));
      return title ? { title, date, time, done: /^(yes|true|done|complete|completed|✓|x)$/.test(status), notes: pick(r, 'notes', 'description') || undefined, project: pick(r, 'project', 'tags', 'tag') || undefined, priority: /high|urgent/i.test(pick(r, 'priority')) ? 'high' : /med/i.test(pick(r, 'priority')) ? 'medium' : /low/i.test(pick(r, 'priority')) ? 'low' : 'none' } : null;
    }).filter(Boolean) as Record<string, unknown>[];
    if (!tasks.length) throw new Error('No rows with a Name/Title column found.');
    if (!(await confirmDialog(`Import ${tasks.length} tasks?`, { detail: 'From a Notion database (or any CSV with Name, Date, Status columns).', confirmLabel: 'Import' }))) return;
    putMany('tasks', tasks);
    return `Imported ${tasks.length} tasks`;
  });

  const notes = () => run(async () => {
    const files = await pickFile('.md,.markdown,.txt,text/markdown,text/plain', true);
    if (!files.length) return;
    const pages = await Promise.all(files.map(async (f) => {
      const text = await f.text();
      const h = text.match(/^#\s+(.+)$/m)?.[1];
      const title = (h ?? f.name.replace(/\.(md|markdown|txt)$/i, '').replace(/\s[0-9a-f]{32}$/i, '')).slice(0, 80);
      return { title, html: mdToHtml(h ? text.replace(/^#\s+.+$/m, '') : text) };
    }));
    putMany('pages', pages);
    return `Imported ${pages.length} note${pages.length === 1 ? '' : 's'} into Notebook`;
  });

  const expenses = () => run(async () => {
    const [f] = await pickFile('.csv,text/csv');
    if (!f) return;
    const rows = toObjects(parseCsv(await f.text()));
    const cats = all('moneyCategories');
    const other = cats.find((c) => /other/i.test(c.name))?.id ?? cats[0]?.id ?? null;
    const list = rows.map((r) => {
      const amount = Math.abs(Number(pick(r, 'amount', 'debit', 'value', 'withdrawal', 'cost').replace(/[^0-9.-]/g, '')));
      const { date } = toDate(pick(r, 'date', 'transaction date', 'posted', 'value date'));
      const note = pick(r, 'note', 'description', 'narration', 'details', 'merchant', 'payee', 'name');
      const catName = pick(r, 'category');
      const category = cats.find((c) => c.name.toLowerCase() === catName.toLowerCase())?.id ?? other;
      return amount > 0 ? { amount, date: date ?? today(), note, category } : null;
    }).filter(Boolean) as Record<string, unknown>[];
    if (!list.length) throw new Error('Need columns like Date, Amount and Description.');
    if (!(await confirmDialog(`Import ${list.length} expenses?`, { detail: 'Bank or app exports work if they have Date, Amount and Description columns.', confirmLabel: 'Import' }))) return;
    putMany('expenses', list);
    return `Imported ${list.length} expenses`;
  });

  return (
    <Card title={<span className="row" style={{ gap: 8 }}><Upload size={15} /> Import from other apps</span>}>
      <Row title="Todoist" desc="A project exported as CSV. Priorities, due dates and simple repeats carry over."><button className="btn sm" disabled={busy} onClick={todoist}>Choose CSV</button></Row>
      <Row title="Notion database / any task CSV" desc="Columns named Name, Date, Status (or Done), Priority, Tags."><button className="btn sm" disabled={busy} onClick={notionCsv}>Choose CSV</button></Row>
      <Row title="Notes (Notion, Obsidian, Markdown)" desc="Pick one or more .md files. They become Notebook pages."><button className="btn sm" disabled={busy} onClick={notes}>Choose files</button></Row>
      <Row title="Expenses from a bank or app" desc="A CSV with Date, Amount and Description."><button className="btn sm" disabled={busy} onClick={expenses}>Choose CSV</button></Row>
    </Card>
  );
}

// ─── Recipes for automation tools ────────────────────────────────────────────

function Recipes() {
  const base = origin();
  const [open, setOpen] = useState<string | null>(null);
  const list = [
    { id: 'shortcuts', name: 'Apple Shortcuts', body: `1. New shortcut → “Ask for Input” (Text).\n2. “Get Contents of URL”: ${base}/api/v1/capture\n   Method POST · Header Authorization: Bearer ck_… · JSON body { "text": Provided Input }\n3. Add it to the Home Screen or the Action button.\nAnything you type uses quick-add: “e 120 coffee”, “r call mum 6pm”.` },
    { id: 'android', name: 'Android (Tasker, HTTP Shortcuts)', body: `HTTP Shortcuts app → new shortcut → POST ${base}/api/v1/capture\nHeader Authorization: Bearer ck_…, body {"text":"{prompt}"}.\nOr simply share text to the Cairn app from any app.` },
    { id: 'zapier', name: 'Zapier / Make / IFTTT', body: `Trigger: anything (a new starred email, a form response, a calendar invite…).\nAction: Webhooks → POST ${base}/api/v1/capture with header Authorization: Bearer ck_… and JSON {"type":"task","text":"{{subject}}","date":"{{date}}"}.\nTo react to changes in Cairn, add a Cairn webhook (below) pointing at a “Catch hook” URL.` },
    { id: 'n8n', name: 'n8n / Home Assistant', body: `HTTP Request node → POST ${base}/api/v1/capture (Bearer token).\nHome Assistant: rest_command with the same URL; e.g. log water from an NFC tag:\n{"text":"w 1"}.` },
    { id: 'email', name: 'Slack / Discord notifications', body: `Create an incoming webhook in Slack/Discord, then add it as a Cairn webhook below with collections “tasks, reminders”. Each change is POSTed as JSON (signed with X-Cairn-Signature).` },
  ];
  return (
    <Card title="Recipes" meta="connect other apps">
      {list.map((r) => (
        <div key={r.id} className="recipe-line">
          <button className="row between" style={{ width: '100%', padding: '10px 0' }} aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}><b>{r.name}</b><span className="muted">{open === r.id ? '-' : '+'}</span></button>
          {open === r.id && <pre className="code" style={{ whiteSpace: 'pre-wrap' }}>{r.body}</pre>}
        </div>
      ))}
    </Card>
  );
}

// ─── Feeds, tokens, webhooks ─────────────────────────────────────────────────

export function ServerChannels() {
  const [n, save] = useSettings('notifications');
  const [list, setList] = useState<any[] | null>(null);
  const vault = useVault();
  const load = () => api('/integrations/channels').then(setList).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  const ntfy = list?.find((c) => c.type === 'ntfy');
  const tg = list?.find((c) => c.type === 'telegram');
  if (vault.serverEnabled) return <Card title="Push from the server"><p className="small muted">Paused: with end-to-end encryption on, the server can’t read your reminders. Device notifications still work.</p></Card>;
  const setupNtfy = async () => {
    const v = await showForm({
      title: 'Connect ntfy', description: 'Install the free ntfy app, subscribe to a long random topic, and enter it here. Anyone who knows the topic can read it, so make it unguessable, or use your own server and a token.',
      fields: [{ name: 'server', label: 'Server', type: 'url' }, { name: 'topic', label: 'Topic', type: 'text', required: true }, { name: 'token', label: 'Access token', type: 'password', hint: 'optional' }],
      initial: { server: 'https://ntfy.sh', topic: `cairn-${crypto.randomUUID().slice(0, 13)}` },
    });
    if (!v) return;
    try { await api('/integrations/channels/ntfy', { method: 'PUT', body: v }); save({ channels: { ...n.channels, ntfy: true } }); toast('ntfy connected'); load(); } catch (e) { toast(msg(e)); }
  };
  const setupTg = async () => {
    const v = await showForm({
      title: 'Use your own Telegram bot', description: 'Create a bot with @BotFather, send it any message, then get your chat id (e.g. from @userinfobot). If this server has the shared Cairn bot, linking it under Integrations is simpler.',
      fields: [{ name: 'botToken', label: 'Bot token', type: 'password', required: true }, { name: 'chatId', label: 'Chat id', type: 'text', required: true }],
    });
    if (!v) return;
    try { await api('/integrations/channels/telegram', { method: 'PUT', body: v }); save({ channels: { ...n.channels, telegram: true } }); toast('Telegram connected'); load(); } catch (e) { toast(msg(e)); }
  };
  const test = async (type: string) => { try { await api(`/integrations/channels/${type}/test`, { body: {} }); toast('Test sent'); } catch (e) { toast(msg(e)); } };
  return (
    <Card title="Push to your phone from the server" meta="needs the cron, see docs">
      <p className="small muted" style={{ marginTop: -4 }}>The server checks every few minutes and pushes what’s due, even if no device has Cairn open.</p>
      <Row title="ntfy" desc={ntfy ? `Topic ${ntfy.config.topic} on ${ntfy.config.server}` : 'Free, open-source push notifications.'}>
        <div className="row">
          {ntfy && <Switch checked={n.channels.ntfy} onChange={(v) => save({ channels: { ...n.channels, ntfy: v } })} label="Use ntfy" />}
          {ntfy && <button className="btn sm" onClick={() => test('ntfy')}>Test</button>}
          <button className="btn sm" onClick={setupNtfy}>{ntfy ? 'Change' : 'Connect'}</button>
        </div>
      </Row>
      <Row title="Telegram" desc={tg ? (tg.config.shared ? 'Via the Cairn bot' : `Your bot · chat ${tg.config.chatId}`) : 'Reminders as Telegram messages.'}>
        <div className="row">
          {tg && <Switch checked={n.channels.telegram} onChange={(v) => save({ channels: { ...n.channels, telegram: v } })} label="Use Telegram" />}
          {tg && <button className="btn sm" onClick={() => test('telegram')}>Test</button>}
          <button className="btn sm" onClick={setupTg}>{tg ? 'Change' : 'Own bot'}</button>
        </div>
      </Row>
      <Row title="Run a check now" desc="Sends anything due in the last 20 minutes.">
        <button className="btn sm" onClick={async () => { try { const r = await api('/integrations/notify-now', { body: {} }); toast(r.reason ?? `Sent ${r.sent} notifications`); } catch (e) { toast(msg(e)); } }}>Check now</button>
      </Row>
    </Card>
  );
}

function Developer() {
  const vault = useVault();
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
  const guard = <T,>(fn: () => Promise<T>) => fn().catch((e) => { toast(msg(e)); return undefined; });

  const newToken = async (preset?: 'calendar') => {
    const v = preset ? { name: 'Calendar subscription', read: false, write: false, calendar: true } : await showForm({
      title: 'New API token', description: 'For Shortcuts, Tasker, Zapier, n8n, Home Assistant or your own scripts. Give each app its own token so you can revoke it alone.',
      fields: [{ name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'iPhone Shortcuts' }, { name: 'read', label: 'Read', type: 'switch' }, { name: 'write', label: 'Write (create, update, delete)', type: 'switch' }, { name: 'calendar', label: 'Calendar feed', type: 'switch' }, { name: 'expiresInDays', label: 'Expires after (days)', type: 'number', min: 0, hint: 'empty = never' }],
      initial: { read: true, write: true, expiresInDays: 365 },
    });
    if (!v) return;
    const scopes = ['read', 'write', 'calendar'].filter((s) => v[s]);
    const r = await guard(() => api('/integrations/tokens', { body: { name: v.name, scopes, expiresInDays: v.expiresInDays || undefined } }));
    if (!r) return;
    setFresh(preset ? { label: 'Calendar URL', value: `${origin()}/api/calendar.ics?token=${r.token}` } : { label: 'Token', value: r.token });
    load();
  };
  const newHook = async () => {
    const v = await showForm({
      title: 'New webhook', description: 'Cairn POSTs JSON to this URL whenever matching data changes. Requests are signed with HMAC-SHA256 (header X-Cairn-Signature).',
      fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'url', label: 'URL', type: 'url', required: true }, { name: 'collections', label: 'Collections', type: 'text', hint: 'comma separated, or * for all. e.g. tasks, expenses' }],
      initial: { collections: '*' },
    });
    if (!v) return;
    const r = await guard(() => api('/integrations/webhooks', { body: { ...v, collections: String(v.collections).split(',').map((s) => s.trim()).filter(Boolean) } }));
    if (r) { setFresh({ label: 'Signing secret', value: r.secret }); load(); }
  };
  const newFeed = async () => {
    const v = await showForm({
      title: 'Import a calendar', description: 'Paste a calendar’s secret iCal address (Outlook, Apple, Proton, or Google’s “Secret address in iCal format”). Read-only; refreshes every few hours.',
      fields: [{ name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Work calendar' }, { name: 'url', label: 'iCal URL', type: 'url', required: true }, { name: 'color', label: 'Colour', type: 'chips', options: ['#257de0', '#f47230', '#00b894', '#6a4ce2', '#ec4647'].map((c) => ({ value: c, label: ' ', color: c })) }],
      initial: { color: '#257de0' },
    });
    if (!v) return;
    const r = await guard(() => api('/integrations/feeds', { body: v }));
    if (r) { toast(`Imported: ${r.status}`); load(); syncNow(); }
  };

  if (vault.serverEnabled) {
    return <Card title="API, webhooks & calendar feeds"><p className="small muted">Paused while end-to-end encryption is on: these run on the server, which can’t read your data. Existing tokens and webhooks are kept and resume if you turn encryption off.</p></Card>;
  }
  return (
    <>
      {fresh && <Card><Secret label={fresh.label} value={fresh.value} /><div className="row" style={{ marginTop: 10 }}><button className="btn sm" onClick={() => setFresh(null)}>I’ve saved it</button></div></Card>}

      <Card title="Calendar feeds" action={<button className="btn sm" onClick={newFeed}>Import by link</button>}>
        <Row title="Show Cairn in your calendar app" desc="Events, dated tasks and bills as a read-only subscription (Apple, Outlook, Google).">
          <button className="btn sm" onClick={() => newToken('calendar')}>Create subscription link</button>
        </Row>
        {feeds.map((f) => (
          <Row key={f.id} title={f.name} desc={`${f.last_status ?? 'not synced'}${f.last_synced_at ? ` · ${relTime(Number(f.last_synced_at))}` : ''}`}>
            <div className="row">
              <button className="btn sm" onClick={async () => { const r = await guard(() => api(`/integrations/feeds/${f.id}/refresh`, { body: {} })); if (r) { toast(r.status); load(); syncNow(); } }}>Refresh</button>
              <button className="btn sm ghost danger" onClick={async () => { if (await confirmDialog(`Remove ${f.name}?`, { detail: 'Its imported events are removed from Cairn.', confirmLabel: 'Remove' })) { await api(`/integrations/feeds/${f.id}`, { method: 'DELETE' }); load(); syncNow(); } }}>Remove</button>
            </div>
          </Row>
        ))}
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
        <div className="small muted" style={{ marginBottom: 6 }}>Quick capture from anything that can send HTTP:</div>
        <code className="code">{`curl -X POST ${origin()}/api/v1/capture \\
  -H "Authorization: Bearer ck_…" -H "Content-Type: application/json" \\
  -d '{"text":"r call the bank tomorrow 3pm"}'`}</code>
        <p className="small muted">The text uses the same quick-add grammar as <kbd>Ctrl/⌘ K</kbd>. Full reference in docs/API.md.</p>
      </Card>

      <Card title="Webhooks" action={<button className="btn sm" onClick={newHook}>New webhook</button>}>
        {hooks.length ? hooks.map((h) => (
          <Row key={h.id} title={h.name} desc={<>{h.url}<br />{h.collections} · last: {h.last_status ?? 'never sent'}</>}>
            <div className="row">
              <Switch checked={Boolean(h.active)} onChange={async (v) => { await api(`/integrations/webhooks/${h.id}`, { method: 'PATCH', body: { active: v } }); load(); }} label="Active" />
              <button className="btn sm" onClick={async () => { const r = await guard(() => api(`/integrations/webhooks/${h.id}/test`, { body: {} })); if (r) { toast(`Ping → ${r.status}`); load(); } }}>Test</button>
              <button className="btn sm ghost danger" onClick={async () => { await api(`/integrations/webhooks/${h.id}`, { method: 'DELETE' }); load(); }}>Delete</button>
            </div>
          </Row>
        )) : <Empty>Send changes to Zapier, Make, n8n, Slack, Discord or your own service.</Empty>}
      </Card>
    </>
  );
}

export default function Integrations() {
  const vault = useVault();
  return (
    <>
      {vault.serverEnabled && <Card><p className="small" style={{ margin: 0 }}>🔒 End-to-end encryption is on. Integrations that need the server to read your data (Google Calendar, the Telegram bot, API, webhooks, feeds) are paused. Imports below still work: they run on this device.</p></Card>}
      {!vault.serverEnabled && <Google />}
      {!vault.serverEnabled && <TelegramBot />}
      <Imports />
      <Recipes />
      <Developer />
    </>
  );
}
