/**
 * Browser smoke test: starts a throwaway API (temp SQLite, in-memory email) and
 * a Vite dev server on spare ports, then drives the real UI with Playwright
 * (tests/ui_smoke.py). Screenshots go to tests/.shots (git-ignored).
 *   npm run test:ui        (needs: pip install playwright && playwright install chromium)
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API_PORT = 8798, WEB_PORT = 5198;
const dir = mkdtempSync(join(tmpdir(), 'cairn-ui-'));
const env = { ...process.env, TURSO_DATABASE_URL: `file:${join(dir, 'ui.db').replace(/\\/g, '/')}`, API_PORT: String(API_PORT), SIGNUPS_PER_IP_PER_HOUR: '100', APP_URL: `http://localhost:${WEB_PORT}`, CAIRN_API_PROXY: `http://localhost:${API_PORT}` };
for (const k of ['TURSO_AUTH_TOKEN', 'RESEND_API_KEY', 'VERCEL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TELEGRAM_BOT_TOKEN', 'OWNER_EMAIL', 'RP_ID']) delete env[k];
const procs = [
  spawn(process.execPath, ['--import', 'tsx', 'server/dev.ts'], { env, stdio: 'ignore' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(WEB_PORT), '--strictPort', '--bypass-lock'], { env, stdio: 'ignore' }),
];
const stop = () => { procs.forEach((p) => p.kill()); try { rmSync(dir, { recursive: true, force: true }); } catch {} };
process.on('exit', stop);
const up = async (url) => { for (let i = 0; i < 300; i++) { try { if ((await fetch(url)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 200)); } throw new Error(`${url} did not start`); };
await up(`http://localhost:${API_PORT}/api/health`);
await up(`http://localhost:${WEB_PORT}/`);
const shots = join('tests', '.shots');
mkdirSync(shots, { recursive: true });
const py = spawn(process.platform === 'win32' ? 'python' : 'python3', ['tests/ui_smoke.py'], {
  stdio: 'inherit', env: { ...process.env, CAIRN_BASE: `http://localhost:${WEB_PORT}`, CAIRN_API: `http://localhost:${API_PORT}/api`, CAIRN_SHOTS: shots, PYTHONIOENCODING: 'utf-8' },
});
py.on('exit', (code) => { stop(); process.exit(code ?? 1); });
