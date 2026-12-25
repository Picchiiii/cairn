export {};
// Registers the Cairn bot's webhook with Telegram. Run once after deploying:
//   npm run telegram:setup
// Needs TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and APP_URL (in .env or the shell).
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const app = (process.env.APP_URL || '').replace(/\/$/, '');
if (!token || !secret || !app.startsWith('https://')) {
  console.error('Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and an https APP_URL first.');
  process.exit(1);
}
const call = async (method: string, body: object) => {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
};
console.log(await call('setWebhook', { url: `${app}/api/telegram/webhook`, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: true }));
console.log(await call('setMyCommands', { commands: [{ command: 'today', description: 'Your day at a glance' }, { command: 'help', description: 'How to add things' }, { command: 'unlink', description: 'Disconnect this chat' }] }));
const me = await call('getMe', {});
console.log(`Bot: @${me.result?.username}. Set TELEGRAM_BOT_USERNAME=${me.result?.username} in Vercel so the Connect button can open it.`);
