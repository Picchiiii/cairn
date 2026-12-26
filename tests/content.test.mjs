/**
 * Content checks (no server needed):
 * - every shareable page has a title, a description and a 1200x630 PNG preview image
 * - no em or en dashes in user-facing text, code or docs (use "-")
 *   npm run test:content
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fail++; console.log('FAIL', m); } };

const { site, pages } = JSON.parse(readFileSync('scripts/share-meta.json', 'utf8'));
ok(site.startsWith('https://'), 'share site is https');
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
for (const p of pages) {
  const name = '/' + p.path;
  ok(p.title && p.title.length <= 70, `${name}: title present, <= 70 chars`);
  ok(p.description && p.description.length >= 50 && p.description.length <= 200, `${name}: description 50-200 chars`);
  const png = readFileSync(`public/og/${p.image}.png`);
  ok(png.toString('ascii', 1, 4) === 'PNG' && png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, `${name}: og image is a 1200x630 PNG`);
  if (p.path) ok(vercel.rewrites.some((r) => r.source === name && r.destination === `${name}.html`), `${name}: vercel rewrite to its share page`);
}

const DASH = /[\u2013\u2014]/;
const roots = ['src', 'server', 'shared', 'docs', 'scripts', 'tests', 'public', '.github', 'README.md', 'index.html', '.env.example', 'CLAUDE.md'];
const exts = /\.(tsx?|mjs|js|json|md|html|css|py|txt|ya?ml|webmanifest|example)$/;
const offenders = [];
const walk = (p) => {
  const st = statSync(p);
  if (st.isDirectory()) { for (const f of readdirSync(p)) if (f !== '.shots') walk(join(p, f)); return; }
  if (!exts.test(p) && !p.endsWith('.env.example')) return;
  readFileSync(p, 'utf8').split('\n').forEach((line, i) => { if (DASH.test(line)) offenders.push(`${p}:${i + 1}`); });
};
for (const r of roots) { try { walk(r); } catch {} }
ok(offenders.length === 0, `no em/en dashes${offenders.length ? ': ' + offenders.slice(0, 10).join(', ') : ''}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
