import { randomBytes } from 'node:crypto';

// Prints fresh random values for the secrets Cairn needs. Paste them into .env / Vercel.
const v = () => randomBytes(32).toString('base64url');
console.log(`APP_SECRET=${v()}`);
console.log(`CRON_SECRET=${v()}`);
console.log(`TELEGRAM_WEBHOOK_SECRET=${v()}`);
