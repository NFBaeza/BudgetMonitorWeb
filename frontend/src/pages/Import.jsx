import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'

export default function Import() {
  const [accounts, setAccounts] = useState([])
  const [accountId, setAccountId] = useState('')
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    // select('*') (not an explicit column list) so this still works if the
    // optional `bank` column from migration 0002 hasn't been applied yet —
    // bank simply falls back to the override selector below.
    supabase
      .from('accounts')
      .select('*')
      .order('name')
      .then(({ data, error }) => {
        if (error) { setError(error.message); return }
        setAccounts(data ?? [])
        if (data?.[0]) setAccountId(String(data[0].id))
      })
  }, [])

  // Bank + type are derived from the selected account (the DB record), so the
  // form only needs the account and the file.
  const account = useMemo(
    () => accounts.find((a) => String(a.id) === accountId) ?? null,
    [accounts, accountId]
  )
  const effectiveBank = account?.bank ?? ''
  const accountType = account?.type ?? ''

  async function submit(e) {
    e.preventDefault()
    setError('')
    setResult(null)
    if (!account) return setError('Choose an account first.')
    if (!effectiveBank) return setError(`"${account.name}" has no bank set — set its bank on the Accounts tab first.`)
    if (!file) return setError('Choose a file first.')
    setBusy(true)
    try {
      // Send the user's access token so the backend imports under the right user_id.
      const { data: { session } } = await supabase.auth.getSession()
      const fd = new FormData()
      fd.append('file', file)
      // Account stores the bank uppercase; parsers are keyed on lowercase ids.
      fd.append('bankName', effectiveBank.toLowerCase())
      fd.append('accountType', accountType)
      fd.append('accountName', account.name)

      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body: fd,
      })
      // Read as text first: an empty/non-JSON body means the parser backend
      // isn't reachable, not that the server returned a real error payload.
      const text = await res.text()
      let json
      try {
        json = text ? JSON.parse(text) : null
      } catch {
        throw new Error(
          `Import backend returned no valid response (HTTP ${res.status}). ` +
          `Is the parser backend running on :3000? Start it with "npm run dev" in the backend folder.`
        )
      }
      if (!res.ok) throw new Error(json?.error || `Import failed (${res.status})`)
      setResult(json)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="page-head"><h2>Import statement</h2></div>
      <p className="muted">
        Upload a PDF / XLSX / CSV bank statement. Pick the account it belongs to —
        bank and type come from that account's record. The file is parsed by the local
        backend (localhost:3000) and inserted into the shared database; duplicates are
        skipped automatically.
      </p>

      {error && <div className="alert error">{error}</div>}
      {result && (
        <div className="alert info">
          Imported {result.inserted} transaction(s)
          {result.skipped ? `, skipped ${result.skipped} duplicate(s)` : ''}.
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="card">
          <p className="muted">
            No accounts registered yet. Add one in the <Link to="/accounts">Accounts</Link> tab first.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="card form" style={{ maxWidth: 480 }}>
          <label>Account</label>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}{a.bank ? ` · ${a.bank}` : ''} ({a.type})
              </option>
            ))}
          </select>

          <label>Statement file</label>
          <input type="file" accept=".pdf,.xlsx,.xls,.csv"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} />

          <div className="row gap end">
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Importing…' : 'Import'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
