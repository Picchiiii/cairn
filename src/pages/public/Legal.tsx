import { PublicFooter, PublicNav } from './Landing';

const PRIVACY = [
  ['What we store', 'Your account email, name, a salted hash of your password, and the data you put into Cairn (tasks, notes, logs and so on), so it can sync between your devices. Sign-in records (time, device, IP address) are kept for security.'],
  ['End-to-end encryption', 'If you turn on the vault, your data is encrypted on your device before it is sent. The server stores only ciphertext and cannot read it. Record types, ids and timestamps stay visible so sync can work.'],
  ['On your devices', 'Cairn keeps a full copy of your data on each device so it works offline. With a device passcode and “encrypt data on this device”, that copy is encrypted too.'],
  ['Integrations', 'Google Calendar, Telegram, webhooks and calendar feeds only run when you connect them, and only exchange the data needed for that feature. You can disconnect any of them in Settings.'],
  ['Email', 'We email you to confirm your address, reset your password, and alert you about new sign-ins or security changes. No marketing email.'],
  ['No tracking', 'No ads, no analytics trackers, no selling or sharing of your data.'],
  ['Your control', 'Export everything as JSON any time. Deleting your account permanently removes your data from the server.'],
];

const TERMS = [
  ['The service', 'Cairn is provided as is, without warranties. We work hard to keep your data safe and available, but keep your own backups (Settings → Data → Export) of anything important.'],
  ['Your account', 'Keep your password, passkeys and recovery codes safe. If you use the vault and lose both the passphrase and the recovery key, your encrypted data cannot be recovered by anyone.'],
  ['Fair use', 'Don’t use Cairn to break the law, attack the service or other people, or store content you have no right to store. Accounts that do may be disabled.'],
  ['Changes', 'Features may change over time. If these terms change in a way that matters, you’ll be told in the app.'],
];

export default function Legal({ kind }: { kind: 'privacy' | 'terms' }) {
  const items = kind === 'privacy' ? PRIVACY : TERMS;
  return (
    <div className="pub">
      <PublicNav />
      <section className="pub-section" style={{ maxWidth: 760 }}>
        <h1>{kind === 'privacy' ? 'Privacy notice' : 'Terms of use'}</h1>
        <p className="muted">Plain language, kept short.</p>
        {items.map(([h, t]) => (
          <div key={h} style={{ marginTop: 22 }}>
            <h3 style={{ margin: '0 0 6px' }}>{h}</h3>
            <p className="muted" style={{ margin: 0, lineHeight: '22px' }}>{t}</p>
          </div>
        ))}
      </section>
      <PublicFooter />
    </div>
  );
}
