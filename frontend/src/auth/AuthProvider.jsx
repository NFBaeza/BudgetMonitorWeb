import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

const AuthContext = createContext({ session: null, user: null, loading: true })

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    // Restore an existing session (auto-login), then subscribe to changes.
    // getSession() rejects when the stored refresh token is expired or revoked;
    // clearing `loading` only on success would leave the app spinning forever,
    // so drop the bad session and fall through to the login screen instead.
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (error) throw error
        if (active) setSession(data.session)
      })
      .catch(async (err) => {
        console.error('[auth] getSession failed; clearing stored session', err)
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
        if (active) setSession(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
    })
    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [])

  const value = {
    session,
    user: session?.user ?? null,
    loading,
    signOut: () => supabase.auth.signOut(),
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
