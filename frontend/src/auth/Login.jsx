import { useState } from 'react'
import { supabase } from '../supabaseClient'

// Combined login / signup screen, mirroring the desktop app's login + signup.
export default function Login() {
  const [mode, setMode] = useState('login') // 'login' | 'signup'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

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
          setInfo('Account created. Check your email to confirm, then log in.')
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
        <p className="muted">{mode === 'login' ? 'Sign in to your account' : 'Create an account'}</p>

        <label>Email</label>
        <input type="email" value={email} required autoComplete="email"
          onChange={(e) => setEmail(e.target.value)} />

        <label>Password</label>
        <input type="password" value={password} required minLength={6} autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)} />

        {error && <div className="alert error">{error}</div>}
        {info && <div className="alert info">{info}</div>}

        <button className="btn primary" disabled={busy} type="submit">
          {busy ? '…' : mode === 'login' ? 'Log in' : 'Sign up'}
        </button>

        <button type="button" className="link"
          onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); setInfo('') }}>
          {mode === 'login' ? "No account? Sign up" : 'Have an account? Log in'}
        </button>
      </form>
    </div>
  )
}
