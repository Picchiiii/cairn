/**
 * Latest Android release from GitHub Releases, for the public download page.
 * Cached in memory for 10 minutes so visitors never hit GitHub's rate limit.
 */

type Release = {
  version: string; name: string; publishedAt: string; notes: string; url: string;
  apk: { name: string; size: number; url: string; sha256: string | null } | null;
};

let cache: { at: number; value: Release | null; error?: string } | null = null;

export const releaseRepo = () => process.env.GITHUB_REPO || 'Picchiiii/cairn';

export async function latestRelease(): Promise<{ release: Release | null; error?: string }> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return { release: cache.value, error: cache.error };
  try {
    const headers: Record<string, string> = { accept: 'application/vnd.github+json', 'user-agent': 'cairn-download-page' };
    if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const res = await fetch(`https://api.github.com/repos/${releaseRepo()}/releases/latest`, { headers, signal: AbortSignal.timeout(8000) });
    if (res.status === 404) {
      cache = { at: Date.now(), value: null, error: 'No release has been published yet.' };
      return { release: null, error: cache.error };
    }
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
    const r = await res.json();
    const asset = (r.assets ?? []).find((a: any) => String(a.name).endsWith('.apk'));
    let sha256: string | null = asset?.digest?.startsWith('sha256:') ? asset.digest.slice(7) : null;
    const shaAsset = (r.assets ?? []).find((a: any) => String(a.name).endsWith('.sha256'));
    if (!sha256 && shaAsset) {
      const t = await fetch(shaAsset.browser_download_url, { signal: AbortSignal.timeout(5000) }).then((x) => (x.ok ? x.text() : '')).catch(() => '');
      sha256 = t.match(/[a-f0-9]{64}/i)?.[0] ?? null;
    }
    const value: Release = {
      version: String(r.tag_name ?? ''), name: String(r.name || r.tag_name || ''), publishedAt: String(r.published_at ?? ''),
      notes: String(r.body ?? '').slice(0, 6000), url: String(r.html_url ?? ''),
      apk: asset ? { name: asset.name, size: Number(asset.size), url: asset.browser_download_url, sha256 } : null,
    };
    cache = { at: Date.now(), value };
    return { release: value };
  } catch (e) {
    const error = (e as Error).message;
    cache = { at: Date.now() - 8 * 60_000, value: cache?.value ?? null, error };
    return { release: cache.value, error };
  }
}
