import type { ReactNode } from 'react';
import { LEGAL_UPDATED, LEGAL_VERSION, MIN_AGE, RETENTION } from '../../../shared/legal';
import { PublicFooter, PublicNav } from './Landing';

export type LegalKind = 'privacy' | 'terms' | 'cookies';

const REPO = 'https://github.com/Picchiiii/cairn';
export const CONTACT_URL = `${REPO}/issues/new`;
const SECURITY_URL = `${REPO}/security/advisories/new`;

type Section = { id: string; h: string; body: ReactNode };
const A = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="link" href={href} {...(href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}>{children}</a>
);

const PRIVACY: Section[] = [
  { id: 'summary', h: 'The short version', body: (
    <ul>
      <li>We collect only what Cairn needs to work: your account and the things you write in it.</li>
      <li>No ads, no analytics or tracking, no selling or sharing of your data. Ever.</li>
      <li>Turn on the vault and your data is end-to-end encrypted: the server can’t read it.</li>
      <li>You can export or permanently delete everything yourself, any time, from Settings.</li>
    </ul>
  ) },
  { id: 'who', h: '1. Who runs Cairn', body: (
    <p>Cairn is an independent, open-source project run by its maintainer (<A href={REPO}>github.com/Picchiiii</A>), who is the data controller for the hosted service at this website and its Android app. If you run your own copy of Cairn, you are the controller for that copy and this notice doesn’t cover it.</p>
  ) },
  { id: 'collect', h: '2. What we collect', body: (
    <>
      <p><b>Account details.</b> Your email address, the name you choose, a salted scrypt hash of your password (never the password itself), and, if you set them up, your passkey public keys, an encrypted two-step verification secret and hashed recovery codes.</p>
      <p><b>Your content.</b> What you put into Cairn: tasks, events, notes, journal entries and photos, routines, habits, health and body logs, money records, lists and settings. It is stored so it can sync between your devices. With the vault on, this is stored only as ciphertext; record types, ids and timestamps stay readable so sync can work.</p>
      <p><b>Security records.</b> For each sign-in and security change: the time, device type, IP address and browser user agent. We use these to show you your sessions, alert you to new sign-ins and stop attacks.</p>
      <p><b>Integration data.</b> Only if you connect them: Google Calendar tokens and events, your Telegram chat id and username, webhook and notification addresses you add.</p>
      <p><b>What we don’t collect.</b> No location tracking, no contacts, no advertising ids, no analytics, no fingerprinting. Fonts and scripts are served from our own domain, so third parties don’t see your visits.</p>
    </>
  ) },
  { id: 'health', h: '3. Health information', body: (
    <p>The Health, Fitness and Self-care sections can hold sensitive information such as sleep, mood, symptoms and menstrual cycle data. We process it only to show it back to you and sync it, on the basis of your explicit consent, which Cairn asks for before you first use those sections. You can withdraw consent at any time by deleting that data or your account. We strongly recommend turning on the vault if you record health information. Cairn is not a medical device and doesn’t give medical advice.</p>
  ) },
  { id: 'use', h: '4. How we use it and why (legal bases)', body: (
    <ul>
      <li><b>To provide Cairn</b> (store, sync and show your data; send notifications you set up): performance of our contract with you.</li>
      <li><b>To keep accounts safe</b> (sign-in records, rate limits, new-device alerts): our legitimate interest in security, and yours.</li>
      <li><b>To email you</b> confirmation, password-reset and security alerts: performance of the contract. We send no marketing email.</li>
      <li><b>Health data and integrations</b>: your consent, which you can withdraw at any time.</li>
      <li><b>To meet legal obligations</b>, if a valid legal request requires it.</li>
    </ul>
  ) },
  { id: 'share', h: '5. Who processes it for us', body: (
    <>
      <p>We use a small number of service providers, only to run Cairn, under their data-processing terms:</p>
      <ul>
        <li><b>Vercel</b>: hosts the website and API.</li>
        <li><b>Turso</b>: hosts the database.</li>
        <li><b>Google (Gmail)</b>: sends account and security emails (your email address and the message). Google keeps a copy in Cairn's sending account.</li>
        <li><b>GitHub</b>: hosts the source code and the Android app download. Downloading the app sends your request to GitHub.</li>
        <li><b>Google</b>, <b>Telegram</b>, <b>ntfy</b> and webhook targets: only when you connect them, and only the data that feature needs.</li>
      </ul>
      <p>We don’t sell, rent or share your personal information for advertising, and we don’t allow these providers to use it for their own purposes. These providers may process data outside your country (for example in the United States); where required, transfers rely on standard contractual clauses or equivalent safeguards.</p>
    </>
  ) },
  { id: 'google', h: '6. Google user data', body: (
    <p>If you connect Google Calendar, Cairn reads and writes events on the calendar you choose, so the two stay in sync. Cairn’s use and transfer of information received from Google APIs adheres to the <A href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</A>, including the Limited Use requirements. Google data is used only for that sync, is never used for ads or AI training, and is never shared with or read by people except where you ask us to, for security, or where the law requires. Disconnecting in Settings revokes access and deletes the stored tokens.</p>
  ) },
  { id: 'retention', h: '7. How long we keep it', body: (
    <ul>
      <li><b>Your account and content</b>: until you delete them. Deleting your account removes it from our database immediately; provider backups expire within 30 days.</li>
      <li><b>Security logs</b>: {RETENTION.auditDays} days, then deleted automatically (also deleted with your account).</li>
      <li><b>Ended or expired sessions</b>: {RETENTION.endedSessionDays} days.</li>
      <li><b>Email links and sign-in challenges</b>: deleted within a day of expiring.</li>
      <li><b>On your devices</b>: until you sign out, erase the device data, or uninstall.</li>
    </ul>
  ) },
  { id: 'security', h: '8. Security', body: (
    <p>Passwords are hashed with scrypt; connections use HTTPS; secrets are encrypted at rest; sign-in is rate-limited; and you can add passkeys, two-step verification, a device passcode, on-device encryption and an end-to-end encrypted vault. No system is perfectly secure. If we learn of a breach affecting your data we will tell you, and the authorities where required, without undue delay. Report vulnerabilities privately at <A href={SECURITY_URL}>GitHub security advisories</A>.</p>
  ) },
  { id: 'rights', h: '9. Your rights and choices', body: (
    <>
      <p>Depending on where you live (for example under the GDPR or UK GDPR, India’s Digital Personal Data Protection Act, or California law) you have the right to access, correct, export, and delete your personal data, to object to or restrict processing, to withdraw consent, and to complain to your data-protection authority. Most of this is self-service:</p>
      <ul>
        <li><b>Access and export</b>: Settings → Data → Export (a complete JSON copy).</li>
        <li><b>Correct</b>: edit anything in the app; your name and email in Settings → Profile.</li>
        <li><b>Delete</b>: delete any item, or Settings → Profile → Delete account for everything.</li>
        <li><b>Withdraw consent</b>: disconnect integrations or delete health data at any time.</li>
      </ul>
      <p>For anything else, or to raise a grievance, <A href={CONTACT_URL}>contact us</A>; we aim to reply within 30 days. We don’t sell or “share” personal information as California law defines it, and we don’t make automated decisions about you.</p>
    </>
  ) },
  { id: 'children', h: '10. Age limit', body: (
    <p>Cairn is for people aged {MIN_AGE} and over. We don’t knowingly collect data from anyone younger. If you believe a child has made an account, <A href={CONTACT_URL}>tell us</A> and we will delete it.</p>
  ) },
  { id: 'storage', h: '11. Cookies and storage on your device', body: (
    <p>Cairn uses one essential sign-in cookie and stores your data in your browser or app so it works offline. Nothing is used for tracking or advertising. Details are in the <A href="#/cookies">cookie and storage notice</A>.</p>
  ) },
  { id: 'changes', h: '12. Changes to this notice', body: (
    <p>If we change this notice in a way that matters, we update the date below and ask you to review it in the app before you continue. Earlier versions are kept in the public <A href={`${REPO}/commits/main/src/pages/public/Legal.tsx`}>source history</A>.</p>
  ) },
];

const TERMS: Section[] = [
  { id: 'agree', h: '1. Agreeing to these terms', body: (
    <p>These terms are an agreement between you and the maintainer of Cairn (“we”) for using the hosted Cairn service: this website, its API and the Android app. By creating an account or using Cairn you agree to them and to the <A href="#/privacy">privacy notice</A>. If you don’t agree, don’t use Cairn.</p>
  ) },
  { id: 'eligibility', h: '2. Who can use Cairn', body: (
    <p>You must be at least {MIN_AGE} years old and able to make a binding agreement. You may hold one personal account; it’s for you and not to be shared, sold or transferred.</p>
  ) },
  { id: 'account', h: '3. Your account and security', body: (
    <ul>
      <li>Give a real email address you control and keep your password, passkeys and recovery codes safe. You’re responsible for activity on your account.</li>
      <li>Tell us promptly if you think someone else has access.</li>
      <li><b>Vault:</b> if you turn on end-to-end encryption and lose both your passphrase and your recovery key, nobody, including us, can recover that data.</li>
      <li>Keep your own backups (Settings → Data → Export) of anything important.</li>
    </ul>
  ) },
  { id: 'content', h: '4. Your content', body: (
    <p>You own what you put into Cairn. You give us only the limited permission needed to store, sync, back up and display it to you and to services you connect, for as long as it’s in your account. We don’t claim ownership, don’t use your content to train AI, and don’t look at it except where you ask us to, for security, or where the law requires. You’re responsible for having the right to store what you upload.</p>
  ) },
  { id: 'use', h: '5. Acceptable use', body: (
    <>
      <p>Don’t use Cairn to:</p>
      <ul>
        <li>break any law, or store or send illegal content (including content that exploits children);</li>
        <li>harass, threaten or harm anyone, or infringe anyone’s rights, including their privacy and intellectual property;</li>
        <li>send spam, malware or phishing, including through webhooks, feeds or the Telegram bot;</li>
        <li>probe, overload, scrape or attack the service or other accounts, or get around rate limits and security;</li>
        <li>create accounts automatically or in bulk, or resell the service.</li>
      </ul>
      <p>Security research done in good faith and reported privately to us is welcome.</p>
    </>
  ) },
  { id: 'health', h: '6. Not medical, financial or emergency advice', body: (
    <>
      <p><b>Health.</b> Cairn’s health, cycle, sleep, fitness and self-care features are for personal tracking only. They are not a medical device, don’t diagnose or treat anything, and must not be used for contraception or to make medical decisions. Talk to a qualified professional about your health.</p>
      <p><b>Money.</b> Budgets, bills and spending views are organising tools, not financial, tax or legal advice.</p>
      <p><b>Reminders.</b> Notifications can be delayed or missed (for example when your phone saves battery or is offline). Don’t rely on Cairn alone for anything critical, such as medication, safety or legal deadlines. In an emergency, contact your local emergency services.</p>
    </>
  ) },
  { id: 'third', h: '7. Other services', body: (
    <p>If you connect Google, Telegram, ntfy, calendar feeds or webhooks, your use of those services is governed by their own terms, and we aren’t responsible for them. You can disconnect them at any time.</p>
  ) },
  { id: 'service', h: '8. The service', body: (
    <p>Cairn is currently provided free of charge. We may change, add or remove features, set reasonable usage limits, or pause the service for maintenance. If we ever plan to shut the hosted service down, we will give you at least 30 days’ notice so you can export your data. The source code is available under the MIT License; that license covers the code, and these terms cover the hosted service.</p>
  ) },
  { id: 'end', h: '9. Ending your use', body: (
    <p>You can stop using Cairn and delete your account at any time from Settings. We may suspend or close an account that seriously or repeatedly breaks these terms, or where the law requires it; where reasonable we will tell you first and give you a chance to export your data.</p>
  ) },
  { id: 'warranty', h: '10. No warranty', body: (
    <p>Cairn is provided “as is” and “as available”. To the fullest extent the law allows, we make no warranties of any kind, express or implied, including fitness for a particular purpose, accuracy, availability or that it will be error-free or that data will never be lost.</p>
  ) },
  { id: 'liability', h: '11. Limitation of liability', body: (
    <p>To the fullest extent the law allows, we aren’t liable for indirect, incidental, special or consequential losses, or for lost data, profits or opportunities, arising from your use of Cairn. Because the service is free, our total liability for any claim is limited to INR 1,000 (or the equivalent in your currency). Nothing in these terms limits liability that cannot be limited by law, or your statutory rights as a consumer.</p>
  ) },
  { id: 'indemnity', h: '12. Responsibility for misuse', body: (
    <p>If you misuse Cairn or break these terms and that leads to a claim against us, you agree to cover the reasonable costs of that claim, to the extent the law allows.</p>
  ) },
  { id: 'changes', h: '13. Changes to these terms', body: (
    <p>We may update these terms. If a change matters, we update the date below and ask you to review and accept the new version in the app before you continue. If you don’t accept, you can export your data and delete your account.</p>
  ) },
  { id: 'law', h: '14. Law and disputes', body: (
    <p>These terms are governed by the laws of India. Before going to court, please <A href={CONTACT_URL}>contact us</A> so we can try to resolve it informally. Disputes go to the courts of India, unless the law of the country you live in gives you the right to bring a claim there. If any part of these terms is unenforceable, the rest still applies. These terms and the privacy notice are the whole agreement about the hosted service.</p>
  ) },
];

const COOKIES: Section[] = [
  { id: 'summary', h: 'In short', body: (
    <p>Cairn uses one essential cookie to keep you signed in, and your browser’s or app’s own storage to keep your data on your device so it works offline. There are no analytics, advertising or third-party cookies, so there’s nothing to opt out of. Because all of this is strictly necessary for the service you asked for, it doesn’t need a consent banner.</p>
  ) },
  { id: 'cookie', h: 'The cookie', body: (
    <table className="legal-table">
      <thead><tr><th>Name</th><th>Purpose</th><th>Lasts</th></tr></thead>
      <tbody>
        <tr><td><code>__Host-cairn_session</code></td><td>Keeps you signed in on the website. HttpOnly, Secure, SameSite=Strict, first-party only.</td><td>Until you close the browser, or up to 30 days with “Keep me signed in”</td></tr>
      </tbody>
    </table>
  ) },
  { id: 'storage', h: 'Storage on your device', body: (
    <table className="legal-table">
      <thead><tr><th>What</th><th>Purpose</th><th>Lasts</th></tr></thead>
      <tbody>
        <tr><td>IndexedDB database</td><td>Your data and changes waiting to sync, so Cairn works offline. Can be encrypted with a device passcode.</td><td>Until you sign out or erase it</td></tr>
        <tr><td><code>cairn.appearance</code></td><td>Theme, text size and motion settings for this device.</td><td>Until cleared</td></tr>
        <tr><td><code>cairn.lastEmail</code>, <code>cairn.remember</code></td><td>Prefill your email and your “Keep me signed in” choice on the sign-in screen.</td><td>Until cleared</td></tr>
        <tr><td><code>cairn.deviceId</code></td><td>A random id so sync and new-device alerts can tell your devices apart. Not shared with anyone else.</td><td>Until cleared</td></tr>
        <tr><td><code>cairn.lock*</code>, <code>cairn.lastActive</code></td><td>Device passcode lock settings and timing.</td><td>Until cleared</td></tr>
        <tr><td><code>cairn.lastPage</code>, <code>cairn.focusTimer</code>, <code>cairn.notice</code></td><td>Reopen where you left off, keep a running focus timer, remember that you’ve seen this notice.</td><td>Until cleared</td></tr>
        <tr><td>Android secure preferences</td><td>The app’s sign-in token and server address.</td><td>Until you sign out or uninstall</td></tr>
      </tbody>
    </table>
  ) },
  { id: 'control', h: 'Your control', body: (
    <p>Signing out removes the cookie. Settings → Data lets you erase the data stored on a device. You can also clear site data in your browser settings or uninstall the app; if you do, anything not yet synced on that device is lost.</p>
  ) },
];

const DOCS: Record<LegalKind, { title: string; sub: string; sections: Section[] }> = {
  privacy: { title: 'Privacy notice', sub: 'What we collect, why, and the control you have over it.', sections: PRIVACY },
  terms: { title: 'Terms of service', sub: 'The rules for using Cairn, in plain language.', sections: TERMS },
  cookies: { title: 'Cookies & storage', sub: 'Everything Cairn keeps in your browser or app.', sections: COOKIES },
};

export default function Legal({ kind }: { kind: LegalKind }) {
  const doc = DOCS[kind];
  return (
    <div className="pub">
      <PublicNav />
      <article className="pub-section legal">
        <nav className="legal-tabs" aria-label="Legal documents">
          {(Object.keys(DOCS) as LegalKind[]).map((k) => <a key={k} href={`#/${k}`} aria-current={k === kind ? 'page' : undefined}>{DOCS[k].title}</a>)}
        </nav>
        <h1>{doc.title}</h1>
        <p className="muted">{doc.sub}</p>
        <p className="small faint">Last updated {LEGAL_UPDATED} · version {LEGAL_VERSION}</p>
        {doc.sections.length > 5 && (
          <ul className="legal-toc">
            {doc.sections.map((s) => <li key={s.id}><a className="link" href={`#/${kind}`} onClick={(e) => { e.preventDefault(); document.getElementById(`l-${s.id}`)?.scrollIntoView({ behavior: 'smooth' }); }}>{s.h}</a></li>)}
          </ul>
        )}
        {doc.sections.map((s) => (
          <section key={s.id} id={`l-${s.id}`}>
            <h2>{s.h}</h2>
            {s.body}
          </section>
        ))}
        <p className="small muted legal-contact">Questions or requests? <A href={CONTACT_URL}>Contact us</A>. Security issues: <A href={SECURITY_URL}>report privately</A>.</p>
      </article>
      <PublicFooter />
    </div>
  );
}
