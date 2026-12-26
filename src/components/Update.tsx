import { useEffect, useState } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import { Cairn } from '../lib/bridge';
import { isNative } from '../lib/platform';
import type { UpdateInfo } from '../lib/updates';
import { Overlay } from './ui';

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;

/** "Cairn 2.4.0 is out": notes, then Download (verified natively, then Android's installer) or Later. */
export function UpdatePrompt({ info, close, onLater }: { info: UpdateInfo; close: () => void; onLater: () => void }) {
  const [state, setState] = useState<'idle' | 'downloading' | 'installing' | 'error'>('idle');
  const [pct, setPct] = useState(-1);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!isNative) return;
    const sub = Cairn.addListener('updateProgress', (d) => setPct(d.pct));
    return () => { sub.then((s) => s.remove()).catch(() => {}); };
  }, []);
  const download = async () => {
    setState('downloading');
    setErr('');
    setPct(-1);
    try {
      await Cairn.downloadUpdate({ url: info.url, sha256: info.sha256 ?? '', versionCode: info.versionCode });
      setState('installing');
    } catch (e) {
      setErr((e as Error).message || 'The update didn’t download.');
      setState('error');
    }
  };
  const later = () => { onLater(); close(); };
  return (
    <Overlay onClose={state === 'downloading' ? () => {} : later}>
      <div className="avatar big"><Download size={20} /></div>
      <h2 style={{ marginTop: 12 }}>{info.app || 'Cairn'} {info.versionName} is out</h2>
      <p className="desc">{mb(info.size)} · checked with SHA-256 before it installs. Your data stays on the device.</p>
      {info.notes?.length > 0 && (
        <ul className="update-notes">
          {info.notes.map((n, i) => (i === 0 && info.notes.length > 1 ? <li key={i} className="lead">{n}</li> : <li key={i}>{n}</li>))}
        </ul>
      )}
      {state === 'downloading' && (
        <div className="update-progress" role="progressbar" aria-valuenow={pct < 0 ? undefined : pct} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: pct < 0 ? '35%' : `${pct}%` }} className={pct < 0 ? 'indeterminate' : ''} />
        </div>
      )}
      {state === 'installing' && <p className="small muted row" style={{ gap: 6 }}><ShieldCheck size={14} /> Verified. Tap <b>Install</b> in the Android screen that opened.</p>}
      {state === 'error' && <p className="auth-err" role="alert" style={{ textAlign: 'left' }}>{err}</p>}
      <div className="row" style={{ marginTop: 16, gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn ghost" onClick={later} disabled={state === 'downloading'}>{state === 'installing' ? 'Close' : 'Later'}</button>
        <button className="btn primary" onClick={download} disabled={state === 'downloading'}>
          {state === 'downloading' ? (pct >= 0 ? `Downloading ${pct}%` : 'Downloading…') : state === 'error' ? 'Try again' : state === 'installing' ? 'Download again' : 'Download'}
        </button>
      </div>
    </Overlay>
  );
}
