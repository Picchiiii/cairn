import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../server/auth.js';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const pw = process.argv[2] ?? (await rl.question('Password to hash (min 10 chars): '));
rl.close();
if (pw.length < 10) {
  console.error('Use at least 10 characters.');
  process.exit(1);
}
const hash = await hashPassword(pw);
console.log('\nAdd this to .env and to your Vercel project settings:\n');
console.log(`APP_PASSWORD_HASH='${hash}'`);
console.log('\n(Keep the single quotes: the hash contains $ characters.)');
