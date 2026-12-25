/**
 * Latest Android release from GitHub Releases, for the public download page.
 * Cached in memory for 10 minutes so visitors never hit GitHub's rate limit.
 */

type Release = {
  version: string; name: string; publishedAt: string; notes: string; url: string;
  apk: { name: string; size: number; url: string; sha256: string | null } | null;
};

const ghHeaders = (accept = 'application/vnd.github+json') => {
  const h: Record<string, string> = { accept, 'user-agent': 'cairn-download-page' };
  if (process.env.GITHUB_TOKEN) h.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
};
let assetIds: { apk?: number; apkUrl?: string } = {};

/**
 * A short-lived download URL for the latest APK. Works for private repositories too:
 * the server asks GitHub (with GITHUB_TOKEN) and passes on the signed redirect, never the token.
 */
export async function apkDownloadUrl(): Promise<string | null> {
  const { release } = await latestRelease();
  if (!release?.apk) return null;
  if (!process.env.GITHUB_TOKEN || !assetIds.apk) return assetIds.apkUrl ?? null;
  const res = await fetch(`https://api.github.com/repos/${releaseRepo()}/releases/assets/${assetIds.apk}`, {
    headers: ghHeaders('application/octet-stream'), redirect: 'manual', signal: AbortSignal.timeout(8000),
  });
  return res.headers.get('location') ?? assetIds.apkUrl ?? null;
}

let cache: { at: number; value: Release | null; error?: string } | null = null;

export const releaseRepo = () => process.env.GITHUB_REPO || 'Picchiiii/cairn';

export async function latestRelease(): Promise<{ release: Release | null; error?: string }> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return { release: cache.value, error: cache.error };
  try {
    const res = await fetch(`https://api.github.com/repos/${releaseRepo()}/releases/latest`, { headers: ghHeaders(), signal: AbortSignal.timeout(8000) });
    if (res.status === 404) {
      cache = { at: Date.now(), value: null, error: 'No release has been published yet.' };
      return { release: null, error: cache.error };
    }
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
    const r = await res.json();
    const asset = (r.assets ?? []).find((a: any) => String(a.name).endsWith('.apk'));
    let sha256: string | null = asset?.digest?.startsWith('sha256:') ? asset.digest.slice(7) : null;
    const shaAsset = (r.assets ?? []).find((a: any) => String(a.name).endsWith('.sha256'));
    assetIds = { apk: asset?.id, apkUrl: asset?.browser_download_url };
    if (!sha256 && shaAsset) {
      const t = await fetch(`https://api.github.com/repos/${releaseRepo()}/releases/assets/${shaAsset.id}`, { headers: ghHeaders('application/octet-stream'), signal: AbortSignal.timeout(5000) }).then((x) => (x.ok ? x.text() : '')).catch(() => '');
      sha256 = t.match(/[a-f0-9]{64}/i)?.[0] ?? null;
    }
    const value: Release = {
      version: String(r.tag_name ?? ''), name: String(r.name || r.tag_name || ''), publishedAt: String(r.published_at ?? ''),
      notes: String(r.body ?? '').slice(0, 6000), url: String(r.html_url ?? ''),
      // Visitors download through /api/release/apk, which also works when the repository is private.
      apk: asset ? { name: asset.name, size: Number(asset.size), url: '/api/release/apk', sha256 } : null,
    };
    cache = { at: Date.now(), value };
    return { release: value };
  } catch (e) {
    const error = (e as Error).message;
    cache = { at: Date.now() - 8 * 60_000, value: cache?.value ?? null, error };
    return { release: cache.value, error };
  }
}
