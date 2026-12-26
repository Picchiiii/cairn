/**
 * After `vite build`: writes dist/<page>.html for every shareable page, each a copy
 * of dist/index.html with its own title, description, canonical URL and
 * Open Graph / Twitter preview (scripts/share-meta.json). vercel.json rewrites
 * /download, /privacy … to these files, so WhatsApp, LinkedIn, X and others show
 * the right preview. The app itself still loads and routes normally.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const { site, pages } = JSON.parse(readFileSync('scripts/share-meta.json', 'utf8'));
const html = readFileSync('dist/index.html', 'utf8');
const start = html.indexOf('<!-- share:start'), end = html.indexOf('<!-- share:end -->');
if (start < 0 || end < 0) throw new Error('share markers missing in index.html');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const block = (p) => {
  const url = `${site}/${p.path}`;
  const img = `${site}/og/${p.image}.png`;
  if (!existsSync(`public/og/${p.image}.png`)) throw new Error(`missing public/og/${p.image}.png (run: python scripts/og_images.py)`);
  return `<!-- share:start -->
    <title>${esc(p.title)}</title>
    <meta name="description" content="${esc(p.description)}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Cairn" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${esc(p.title)}" />
    <meta property="og:description" content="${esc(p.description)}" />
    <meta property="og:image" content="${img}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${esc(p.title)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(p.title)}" />
    <meta name="twitter:description" content="${esc(p.description)}" />
    <meta name="twitter:image" content="${img}" />
    `;
};

for (const p of pages) {
  const out = html.slice(0, start) + block(p) + html.slice(end);
  writeFileSync(p.path ? `dist/${p.path}.html` : 'dist/index.html', out);
}
console.log(`share pages: ${pages.map((p) => '/' + p.path).join(' ')}`);
