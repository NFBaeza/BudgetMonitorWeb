import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { useTheme } from '../theme/ThemeProvider'
import { useI18n } from '../i18n/LanguageProvider'

const themeOptions = [
  { value: 'light', label: '☀️', title: 'Light' },
  { value: 'dark', label: '🌙', title: 'Dark' },
]

function ThemeSwitch() {
  // Highlight by the *resolved* theme so one button is always active — on first
  // load that follows the OS preference until the user picks explicitly.
  const { resolved, setTheme } = useTheme()
  return (
    <div className="seg theme-seg" role="group" aria-label="Theme">
      {themeOptions.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`seg-btn ${resolved === o.value ? 'active' : ''}`}
          onClick={() => setTheme(o.value)}
          title={`${o.title} theme`}
          aria-label={`${o.title} theme`}
          aria-pressed={resolved === o.value}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// Language switch, mirroring ThemeSwitch: a segmented [ES | EN] control reusing
// the shared .seg / .seg-btn styling. Persists via LanguageProvider.
function LanguageSwitch() {
  const { lang, setLang, t } = useI18n()
  return (
    <div className="seg lang-seg" role="group" aria-label={t('shell.language')}>
      {['es', 'en'].map((code) => (
        <button
          key={code}
          type="button"
          className={`seg-btn ${lang === code ? 'active' : ''}`}
          onClick={() => setLang(code)}
          aria-pressed={lang === code}
        >
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

// Nav entries key into the `nav` translation namespace (label resolved at render
// so it re-translates live when the language flips).
const links = [
  { to: '/', key: 'nav.dashboard', end: true },
  { to: '/report', key: 'nav.report' },
  { to: '/transactions', key: 'nav.transactions' },
  { to: '/cards', key: 'nav.cards' },
  { to: '/savings', key: 'nav.savings' },
  { to: '/investment', key: 'nav.investment' },
  { to: '/accounts', key: 'nav.accounts' },
  { to: '/categories', key: 'nav.categories' },
  { to: '/import', key: 'nav.import' },
]

export default function Layout({ children }) {
  const { user, signOut } = useAuth()
  const { t } = useI18n()
  // Off-canvas state for narrow screens (tablet/phone). On laptop/desktop the
  // sidebar is always visible and this is ignored.
  const [open, setOpen] = useState(false)

  return (
    <div className="app-shell">
      {/* Mobile/tablet top bar with the menu toggle (hidden on desktop). */}
      <header className="topbar">
        <button className="hamburger" aria-label={t('shell.openMenu')} onClick={() => setOpen(true)}>☰</button>
        <div className="brand">Budget Monitor</div>
      </header>

      {open && <div className="sidebar-backdrop" onClick={() => setOpen(false)} />}

      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">Budget Monitor</div>
        <nav>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}
              onClick={() => setOpen(false)}
              className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
              {t(l.key)}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <LanguageSwitch />
          <ThemeSwitch />
          <div className="muted small">{user?.email}</div>
          <button className="btn small" onClick={signOut}>{t('shell.signOut')}</button>
        </div>
      </aside>

      <main className="content">{children}</main>
    </div>
  )
}
