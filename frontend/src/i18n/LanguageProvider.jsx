import { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react'
import { translations } from './translations'

// Mirrors ThemeProvider: a small context + localStorage, no external i18n lib.
// The stored preference is 'es' | 'en'. When unset we detect from the browser
// (navigator.language) so a Spanish browser opens in Spanish, an English one in
// English — the language equivalent of the theme's 'system' default.
const LanguageContext = createContext(null)
const STORAGE_KEY = 'lang'
const SUPPORTED = ['es', 'en']
const DEFAULT_LANG = 'en'

function detectBrowserLang() {
  try {
    const nav = (navigator.language || navigator.languages?.[0] || '').toLowerCase()
    if (nav.startsWith('es')) return 'es'
    if (nav.startsWith('en')) return 'en'
  } catch {
    /* navigator unavailable */
  }
  return DEFAULT_LANG
}

function getStoredLang() {
  try {
    const l = localStorage.getItem(STORAGE_KEY)
    if (SUPPORTED.includes(l)) return l
  } catch {
    /* localStorage unavailable (private mode / blocked) */
  }
  return detectBrowserLang()
}

// Resolve a dot-path ('dashboard.title') against a dictionary object.
function lookup(dict, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), dict)
}

// Build the translator for a language: t('a.b', { name }) → string, with
// English fallback, then the key itself, so a missing string is visible (as the
// key) rather than blank. Interpolates {var} placeholders.
export function makeT(lang) {
  const active = translations[lang] || translations[DEFAULT_LANG]
  const fallback = translations[DEFAULT_LANG]
  return (key, vars) => {
    let val = lookup(active, key)
    if (val == null) val = lookup(fallback, key)
    if (val == null) return key
    if (typeof val !== 'string') return val
    if (!vars) return val
    return val.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m))
  }
}

// Category names are stored in English in the DB (the classifier/importer use
// them as keys), so we translate them for DISPLAY only. Known names map to the
// active language; unknown/custom names render as-is. The stored value never
// changes.
export function makeCat(lang) {
  const active = translations[lang]?.categoryNames || {}
  const fallback = translations[DEFAULT_LANG]?.categoryNames || {}
  return (name) => {
    if (name == null) return name
    const key = String(name).trim().toLowerCase()
    return active[key] ?? fallback[key] ?? name
  }
}

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(getStoredLang)

  // Reflect the choice on <html lang> for accessibility / correct hyphenation.
  useEffect(() => {
    document.documentElement.setAttribute('lang', lang)
  }, [lang])

  const setLang = useCallback((next) => {
    if (!SUPPORTED.includes(next)) return
    setLangState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* ignore persistence failures */
    }
  }, [])

  const t = useMemo(() => makeT(lang), [lang])
  const tCat = useMemo(() => makeCat(lang), [lang])

  const value = useMemo(() => ({ lang, setLang, t, tCat, supported: SUPPORTED }), [lang, setLang, t, tCat])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useI18n() {
  const ctx = useContext(LanguageContext)
  if (!ctx) throw new Error('useI18n must be used within a LanguageProvider')
  return ctx
}
