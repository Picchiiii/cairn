import { useEffect, useState } from 'react';
import { ArrowRight, Bell, BookHeart, CalendarDays, Download, HeartPulse, KeyRound, Palette, Plug, ShieldCheck, Sparkles, Timer, WifiOff, Wallet } from 'lucide-react';
import { Logo } from '../../components/Auth';
import { api } from '../../lib/api';
import { PALETTES, applyAppearance, useAppearance } from '../../lib/theme';

export function PublicNav() {
  return (
    <header className="pub-nav">
      <a href="#/welcome" className="row brand-link"><Logo size={28} /><b>Cairn</b></a>
      <nav className="row">
        <a className="link hide-sm" href="#/welcome" onClick={() => setTimeout(() => document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' }), 50)}>Features</a>
        <a className="link hide-sm" href="#/download">Android app</a>
        <a className="btn sm ghost" href="#/login">Sign in</a>
        <a className="btn sm primary" href="#/signup">Get started</a>
      </nav>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="pub-foot">
      <div className="row"><Logo size={22} /><b>Cairn</b><span className="faint">· a calm, private planner · © {new Date().getFullYear()}</span></div>
      <nav className="row wrap">
        <a className="link" href="#/download">Download</a>
        <a className="link" href="#/privacy">Privacy</a>
        <a className="link" href="#/terms">Terms</a>
        <a className="link" href="#/cookies">Cookies</a>
        <a className="link" href="https://github.com/Picchiiii/cairn" target="_blank" rel="noreferrer">Source</a>
      </nav>
    </footer>
  );
}

const FEATURES = [
  { icon: <Sparkles size={18} />, title: 'Today, at a glance', text: 'Your routine, tasks, habits and trackers stack into one cairn that fills as the day goes.' },
  { icon: <Timer size={18} />, title: 'Focus & goals', text: 'A focus timer linked to tasks, recurring to-dos, goals with milestones and a weekly review.' },
  { icon: <HeartPulse size={18} />, title: 'Health & body', text: 'Water, sleep, mood and energy, cycle tracking, workouts and a self-care routine.' },
  { icon: <BookHeart size={18} />, title: 'Journal & life', text: 'Daily prompts and photos, gratitude, reading and watch lists, countdowns and birthdays.' },
  { icon: <Wallet size={18} />, title: 'Money', text: 'Spending by category, budgets, income and bills with due-date reminders.' },
  { icon: <CalendarDays size={18} />, title: 'Calendar, connected', text: 'Two-way Google Calendar sync, any iCal feed in, and a subscription link out.' },
  { icon: <WifiOff size={18} />, title: 'Works offline', text: 'Everything saves on your device first and syncs in the background when you’re back online.' },
  { icon: <Bell size={18} />, title: 'Reminders that arrive', text: 'Phone notifications that fire even when the app is closed, plus Telegram and ntfy.' },
  { icon: <Plug size={18} />, title: 'Plays well with others', text: 'Telegram bot, API, webhooks for Zapier, n8n and IFTTT, Todoist & Notion import.' },
];

export default function Landing() {
  const [a] = useAppearance();
  const [release, setRelease] = useState<{ version?: string } | null>(null);
  useEffect(() => { api('/release').then((r) => setRelease(r.release)).catch(() => {}); }, []);
  return (
    <div className="pub">
      <PublicNav />
      <section className="pub-hero">
        <div className="pub-hero-text fade-in">
          <span className="badge">Free · private · local-first</span>
          <h1>A calm place for your whole day.</h1>
          <p>Cairn brings your routine, tasks, health, journal, food and money into one quiet planner. It works offline, syncs across your phone and laptop, and can encrypt everything so only you can read it.</p>
          <div className="row wrap" style={{ gap: 10 }}>
            <a className="btn primary lg" href="#/signup">Create your account <ArrowRight size={16} /></a>
            <a className="btn lg" href="#/download"><Download size={16} /> Get the Android app{release?.version ? ` · ${release.version}` : ''}</a>
          </div>
        </div>
        <div className="pub-mock" aria-hidden>
          <div className="mock-card">
            <div className="row between"><b>Good morning</b><span className="badge done">68%</span></div>
            <div className="mock-stones">
              {['var(--stone-5)', 'var(--stone-3)', 'var(--stone-2)', 'var(--stone-1)', 'var(--stone-4)'].map((c, i) => (
                <i key={i} style={{ width: 46 + i * 22, background: c }} />
              ))}
            </div>
            {['06:10 · Yoga by the lamp', '09:30 · Plan the sprint', '13:00 · Lunch walk', '21:00 · Phone away'].map((t, i) => (
              <div key={t} className="mock-row"><i className={i < 2 ? 'on' : ''} />{t}</div>
            ))}
          </div>
          <div className="mock-chip mock-chip-1"><Timer size={14} /> 25:00 focus</div>
          <div className="mock-chip mock-chip-2"><ShieldCheck size={14} /> End-to-end encrypted</div>
        </div>
      </section>

      <section className="pub-section" id="features">
        <h2>Everything a day needs, nothing it doesn’t.</h2>
        <div className="pub-grid">
          {FEATURES.map((f) => (
            <div className="pub-feature" key={f.title}>
              <span className="pub-icon">{f.icon}</span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="pub-section pub-split">
        <div>
          <span className="pub-icon"><KeyRound size={18} /></span>
          <h2>Private by design.</h2>
          <ul className="pub-list">
            <li>Passkeys and two-step verification for your account.</li>
            <li>An optional <b>vault</b>: end-to-end encryption with a passphrase only you know. The server stores ciphertext.</li>
            <li>An optional device passcode that also encrypts the data stored on your phone or laptop.</li>
            <li>Alerts by email when your account signs in somewhere new.</li>
            <li>Export everything, or delete your account and data, any time.</li>
          </ul>
        </div>
        <div>
          <span className="pub-icon"><Palette size={18} /></span>
          <h2>Make it yours.</h2>
          <p className="muted">Fifteen themes in light and dark, a time-of-day mode, an accent colour, text size and density. Hide the sections you don’t need.</p>
          <div className="row wrap" style={{ gap: 8, marginTop: 14 }}>
            {PALETTES.map((p) => (
              <button key={p.id} className="theme-dot" aria-pressed={a.palette === p.id} title={p.name} onClick={() => applyAppearance({ palette: p.id })}
                style={{ background: `linear-gradient(135deg, ${p.light[0]} 0 45%, ${p.light[3]} 45% 55%, ${p.dark[1]} 55% 100%)` }}><span className="sr-only">{p.name}</span></button>
            ))}
          </div>
        </div>
      </section>

      <section className="pub-section pub-cta">
        <h2>Start with one small stone.</h2>
        <p className="muted">Create an account on the web, then install the Android app. Your data follows you.</p>
        <div className="row wrap" style={{ gap: 10, justifyContent: 'center' }}>
          <a className="btn primary lg" href="#/signup">Get started free</a>
          <a className="btn lg" href="#/download"><Download size={16} /> Android app</a>
        </div>
      </section>
      <PublicFooter />
    </div>
  );
}
