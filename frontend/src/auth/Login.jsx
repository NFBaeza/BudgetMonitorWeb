import { useState } from 'react'
import { supabase } from '../supabaseClient'
import { useI18n } from '../i18n/LanguageProvider'

// Combined login / signup screen, mirroring the desktop app's login + signup.
export default function Login() {
  const [mode, setMode] = useState('login') // 'login' | 'signup'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const { t } = useI18n()

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    setInfo('')
    setBusy(true)
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password })
        if (error) throw error
        if (!data.session) {
          setInfo(t('login.accountCreated'))
          setMode('login')
        }
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={handleSubmit}>
        <h1>Budget Monitor</h1>
        <p className="muted">{mode === 'login' ? t('login.signInSubtitle') : t('login.createAccountSubtitle')}</p>

        <label>{t('login.email')}</label>
        <input type="email" value={email} required autoComplete="email"
          onChange={(e) => setEmail(e.target.value)} />

        <label>{t('login.password')}</label>
        <input type="password" value={password} required minLength={6} autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)} />

        {error && <div className="alert error">{error}</div>}
        {info && <div className="alert info">{info}</div>}

        <button className="btn primary" disabled={busy} type="submit">
          {busy ? '…' : mode === 'login' ? t('login.logIn') : t('login.signUp')}
        </button>

        <button type="button" className="link"
          onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); setInfo('') }}>
          {mode === 'login' ? t('login.noAccount') : t('login.haveAccount')}
        </button>
      </form>
    </div>
  )
}
