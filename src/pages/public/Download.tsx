import { useEffect, useState } from 'react';
import { Check, Copy, Download as DownloadIcon, ExternalLink, ShieldCheck, Smartphone } from 'lucide-react';
import { api } from '../../lib/api';
import { PublicFooter, PublicNav } from './Landing';

type Release = { version: string; name: string; publishedAt: string; notes: string; url: string; apk: { name: string; size: number; url: string; sha256: string | null } | null };

function Qr({ text }: { text: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    import('qrcode').then((q) => q.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#171717', light: '#ffffff' } })).then(setSvg).catch(() => {});
  }, [text]);
  return <div className="qr" aria-label="QR code to open this page on your phone" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export default function DownloadPage() {
  const [data, setData] = useState<{ release: Release | null; error?: string; repo: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { api('/release').then(setData).catch((e) => setData({ release: null, error: (e as Error).message, repo: 'Picchiiii/cairn' })); }, []);
  const r = data?.release;
  const isAndroid = /Android/i.test(navigator.userAgent);
  const pageUrl = `${location.origin}/#/download`;
  const notes = r?.notes?.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 14) ?? [];
  return (
    <div className="pub">
      <PublicNav />
      <section className="pub-section dl">
        <div className="dl-main fade-in">
          <span className="pub-icon"><Smartphone size={18} /></span>
          <h1>Cairn for Android</h1>
          <p className="muted">The full app on your phone: works offline, reminders arrive even when it’s closed, a home-screen widget, and “share to Cairn” from any app. Signs in to the same account as the website.</p>
          {!data ? <p className="muted">Checking the latest version…</p> : r?.apk ? (
            <>
              <div className="row wrap" style={{ gap: 10, margin: '18px 0 10px' }}>
                <a className="btn primary lg" href={r.apk.url} rel="noopener"><DownloadIcon size={16} /> Download {r.version}</a>
                <a className="btn lg ghost" href={r.url} target="_blank" rel="noreferrer">Release notes <ExternalLink size={14} /></a>
              </div>
              <p className="small muted">{(r.apk.size / 1_048_576).toFixed(1)} MB · Android 8.0 or newer · published {new Date(r.publishedAt).toLocaleDateString()}</p>
              {r.apk.sha256 && (
                <div className="sha">
                  <ShieldCheck size={14} />
                  <span className="small">SHA-256</span>
                  <code>{r.apk.sha256}</code>
                  <button className="icon-btn sm" aria-label="Copy checksum" onClick={async () => { await navigator.clipboard.writeText(r.apk!.sha256!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check size={14} /> : <Copy size={14} />}</button>
                </div>
              )}
            </>
          ) : (
            <div className="card tint" style={{ marginTop: 18 }}>
              <b>No app build is published yet.</b>
              <p className="small muted" style={{ marginBottom: 0 }}>{data.error ?? 'Check back soon.'} Builds appear on <a className="link" href={`https://github.com/${data.repo}/releases`} target="_blank" rel="noreferrer">GitHub Releases</a>.</p>
            </div>
          )}

          <h2 style={{ marginTop: 36 }}>Install in three steps</h2>
          <ol className="steps">
            <li><b>Download</b> the APK on your phone{isAndroid ? '' : ' (scan the code to open this page there)'}.</li>
            <li><b>Open it.</b> Android asks to allow installs from your browser or Files app the first time: tap <i>Settings</i>, switch on <i>Allow from this source</i>, go back.</li>
            <li><b>Install and sign in</b> with your Cairn account. Updating later works the same way and keeps your data.</li>
          </ol>
          <p className="small muted">The app is signed with the same key for every release, so Android only accepts genuine updates. Compare the SHA-256 above with the one on GitHub if you want to be certain.</p>
          {notes.length > 0 && (
            <>
              <h2 style={{ marginTop: 30 }}>What’s new in {r?.version}</h2>
              <ul className="pub-list">{notes.map((n, i) => <li key={i}>{n.replace(/^[-*]\s*/, '').replace(/^#+\s*/, '')}</li>)}</ul>
            </>
          )}
        </div>
        {!isAndroid && (
          <aside className="dl-side card">
            <Qr text={pageUrl} />
            <p className="small muted" style={{ textAlign: 'center', marginBottom: 0 }}>Scan with your phone’s camera to open this page there.</p>
          </aside>
        )}
      </section>
      <PublicFooter />
    </div>
  );
}
