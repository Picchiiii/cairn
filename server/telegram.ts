import { randomBytes } from 'node:crypto';
import { describeQuick, parseQuickAdd } from '../shared/quickadd.js';
import { isVault } from './auth.js';
import { quickToRecords } from './capture.js';
import { safeEqual } from './crypto.js';
import { db } from './db.js';
import { dispatchWebhooks, zoned } from './integrations.js';
import { getMany, loadLive, writeRecords } from './records.js';

/**
 * One shared Cairn bot (TELEGRAM_BOT_TOKEN) for every account. People link their
 * chat with a one-time code from Settings, then add things by messaging it, and
 * receive reminders there. Updates arrive on /api/telegram/webhook, authenticated
 * by Telegram's secret-token header.
 */

export const telegramConfigured = () => Boolean(process.env.TELEGRAM_BOT_TOKEN);
export const botUsername = () => (process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '');

export async function sendTelegram(chatId: string, text: string, botToken = process.env.TELEGRAM_BOT_TOKEN) {
  if (!botToken) throw new Error('Telegram bot is not configured');
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Telegram HTTP ${res.status}`);
}

export async function createLinkCode(userId: string) {
  const code = randomBytes(9).toString('base64url');
  const now = Date.now();
  await db().batch([
    { sql: `DELETE FROM challenges WHERE (user_id = ? AND kind = 'tg_link') OR expires_at < ?`, args: [userId, now] },
    { sql: `INSERT INTO challenges (id, user_id, kind, data, expires_at) VALUES (?, ?, 'tg_link', '{}', ?)`, args: [`tg_${code}`, userId, now + 15 * 60_000] },
  ], 'write');
  const bot = botUsername();
  return { code, url: bot ? `https://t.me/${bot}?start=${code}` : null, bot };
}

export async function unlink(userId: string) {
  await db().batch([
    { sql: `DELETE FROM telegram_links WHERE user_id = ?`, args: [userId] },
    { sql: `DELETE FROM channels WHERE user_id = ? AND type = 'telegram' AND config LIKE '%"viaBot":true%'`, args: [userId] },
  ], 'write');
}

const HELP = [
  'Send one line to add it to Cairn:',
  't call mum 17:30 - task (add "tomorrow" or "fri" for another day)',
  'r water plants 18:00 - reminder',
  'e 250 lunch - expense',
  'g oat milk - grocery',
  'n idea… - note',
  'j felt calm today - journal',
  'w 2 - water glasses',
  'b Dune - reading/watch list',
  'ev dentist fri 15:00 - event',
  '',
  '/today - your day · /unlink - disconnect this chat',
  'Plain text without a prefix becomes a task.',
].join('\n');

async function summary(userId: string, tz: string) {
  const d = await loadLive(userId, ['tasks', 'events', 'reminders', 'habits', 'checks']);
  const date = zoned(Date.now(), tz).date;
  const tasks = d.tasks.filter((t) => !t.done && t.date && t.date <= date);
  const events = d.events.filter((e) => e.date === date).sort((a, b) => String(a.start ?? '').localeCompare(String(b.start ?? '')));
  const habitsLeft = d.habits.filter((h) => !h.archived && !d.checks.some((c) => c.id === `habit:${h.id}:${date}` && c.done));
  const lines = [`Today · ${date}`];
  if (events.length) lines.push('', 'Events:', ...events.slice(0, 8).map((e) => `• ${e.start ?? 'all day'} ${e.title}`));
  if (tasks.length) lines.push('', 'Tasks:', ...tasks.slice(0, 10).map((t) => `• ${t.time ? t.time + ' ' : ''}${t.title}`));
  const rem = d.reminders.filter((r) => !r.done);
  if (rem.length) lines.push('', `Reminders: ${rem.length} open`);
  if (habitsLeft.length) lines.push('', `Habits left: ${habitsLeft.map((h) => h.name).slice(0, 6).join(', ')}`);
  if (lines.length === 1) lines.push('Nothing planned. Enjoy the space.');
  return lines.join('\n');
}

/** Handles one Telegram update. Returns the reply text (or null). */
export async function handleUpdate(update: any): Promise<{ chatId: string; reply: string } | null> {
  const msg = update?.message;
  if (!msg?.chat?.id || typeof msg.text !== 'string') return null;
  if (msg.chat.type !== 'private') return { chatId: String(msg.chat.id), reply: 'Please message me in a private chat.' };
  const chatId = String(msg.chat.id);
  const text = msg.text.trim().slice(0, 600);
  const link = await db().execute({ sql: `SELECT user_id FROM telegram_links WHERE chat_id = ?`, args: [chatId] });
  const userId = link.rows[0] ? String(link.rows[0].user_id) : null;

  if (text.startsWith('/start')) {
    const code = text.split(/\s+/)[1];
    if (!code) return { chatId, reply: userId ? `You’re connected.\n\n${HELP}` : 'Open Cairn → Settings → Integrations → Telegram and tap “Connect” to link this chat.' };
    const r = await db().execute({ sql: `DELETE FROM challenges WHERE id = ? AND kind = 'tg_link' AND expires_at > ? RETURNING user_id`, args: [`tg_${code.slice(0, 40)}`, Date.now()] });
    if (!r.rows[0]) return { chatId, reply: 'That link expired. Create a new one in Cairn → Settings → Integrations.' };
    const uid = String(r.rows[0].user_id);
    const now = Date.now();
    await db().batch([
      { sql: `DELETE FROM telegram_links WHERE user_id = ? OR chat_id = ?`, args: [uid, chatId] },
      { sql: `INSERT INTO telegram_links (chat_id, user_id, username, linked_at) VALUES (?, ?, ?, ?)`, args: [chatId, uid, msg.from?.username ?? msg.from?.first_name ?? null, now] },
      {
        sql: `INSERT INTO channels (user_id, type, config, active, updated_at) VALUES (?, 'telegram', ?, 1, ?)
              ON CONFLICT (user_id, type) DO UPDATE SET config = excluded.config, active = 1, updated_at = excluded.updated_at`,
        args: [uid, JSON.stringify({ chatId, viaBot: true }), now],
      },
    ], 'write');
    return { chatId, reply: `Connected to Cairn. Reminders will arrive here too.\n\n${HELP}` };
  }
  if (!userId) return { chatId, reply: 'This chat isn’t linked yet. Open Cairn → Settings → Integrations → Telegram and tap “Connect”.' };
  if (text === '/unlink') {
    await unlink(userId);
    return { chatId, reply: 'Disconnected. Your data in Cairn is unchanged.' };
  }
  if (text === '/help') return { chatId, reply: HELP };
  if (await isVault(userId)) return { chatId, reply: 'Your account uses end-to-end encryption, so the bot can’t read or add data. Turn the vault off in Cairn to use the bot.' };
  const settings = await getMany(userId, [['settings', 'profile']]);
  const tz = (settings[0]?.data?.timezone as string) || 'UTC';
  if (text === '/today') return { chatId, reply: await summary(userId, tz) };
  const today = zoned(Date.now(), tz).date;
  const q = parseQuickAdd(text, today) ?? parseQuickAdd(`t ${text}`, today)!;
  if (q.error) return { chatId, reply: q.error };
  const recs = await quickToRecords(userId, q, tz, 'telegram');
  await writeRecords(userId, recs, 'telegram');
  await dispatchWebhooks(userId, recs);
  return { chatId, reply: `Added: ${describeQuick(q)} ✓` };
}

export function webhookAuthorized(header: string | undefined) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  return Boolean(secret && header && safeEqual(header, secret));
}
