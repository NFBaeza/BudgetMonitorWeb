import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { bankLabel } from '../lib/banks'
import { useI18n } from '../i18n/LanguageProvider'

export default function Import() {
  const { t } = useI18n()
  const [accounts, setAccounts] = useState([])
  const [accountId, setAccountId] = useState('')
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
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
  // Wise is CSV-only: its PDF export is watermarked and mangles on parse, while
  // the CSV is complete. Restrict the picker and validate before uploading.
  const isWise = effectiveBank.toLowerCase() === 'wise'

  // Import one file against the selected account. Throws on a real failure so
  // the caller can record it per-file without aborting the whole batch.
  async function importOne(file, token) {
    const fd = new FormData()
    fd.append('file', file)
    // Account stores the bank uppercase; parsers are keyed on lowercase ids.
    fd.append('bankName', effectiveBank.toLowerCase())
    fd.append('accountType', accountType)
    fd.append('accountName', account.name)

    const res = await fetch('/api/import', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    })
    // Read as text first: an empty/non-JSON body means the parser backend
    // isn't reachable, not that the server returned a real error payload.
    const text = await res.text()
    let json
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      throw new Error(t('import.backendNoResponse', { status: res.status }))
    }
    if (!res.ok) throw new Error(json?.error || t('import.importFailed', { status: res.status }))
    return json
  }

  async function submit(e) {
    e.preventDefault()
    setError('')
    setResult(null)
    if (!account) return setError(t('import.chooseAccount'))
    if (!effectiveBank) return setError(t('import.noBank', { name: account.name }))
    if (!files.length) return setError(t('import.chooseFile'))
    if (isWise && files.some((f) => !f.name.toLowerCase().endsWith('.csv'))) return setError(t('import.wiseCsvOnly'))
    setBusy(true)
    try {
      // Send the user's access token so the backend imports under the right user_id.
      const { data: { session } } = await supabase.auth.getSession()
      // Import sequentially so the Pi backend handles one parse at a time, and
      // so one bad file doesn't sink the rest of the batch.
      const perFile = []
      for (let i = 0; i < files.length; i++) {
        const f = files[i]
        setProgress(t('import.progress', { i: i + 1, n: files.length, name: f.name }))
        try {
          const json = await importOne(f, session.access_token)
          perFile.push({ name: f.name, inserted: json.inserted ?? 0, skipped: json.skipped ?? 0 })
        } catch (err) {
          perFile.push({ name: f.name, error: err.message })
        }
      }
      setResult({
        files: perFile,
        inserted: perFile.reduce((a, f) => a + (f.inserted ?? 0), 0),
        skipped: perFile.reduce((a, f) => a + (f.skipped ?? 0), 0),
        failed: perFile.filter((f) => f.error).length,
      })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <div>
      <div className="page-head"><h2>{t('import.title')}</h2></div>
      <p className="muted">{t('import.help')}</p>

      {error && <div className="alert error">{error}</div>}
      {result && (
        <div className={`alert ${result.failed ? 'error' : 'info'}`}>
          <div>
            {result.files.length > 1 ? t('import.resultFilesPrefix', { n: result.files.length }) : ''}
            {t('import.resultImported', { n: result.inserted })}
            {result.skipped ? t('import.resultSkipped', { n: result.skipped }) : ''}
            {result.failed ? t('import.resultFailed', { n: result.failed }) : ''}.
          </div>
          {result.files.length > 1 && (
            <ul className="muted small" style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
              {result.files.map((f, i) => (
                <li key={i}>
                  {f.name}: {f.error ? t('import.perFileFailed', { error: f.error }) : t('import.perFileOk', { inserted: f.inserted, skipped: f.skipped })}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="card">
          <p className="muted">
            {t('import.noAccountsBefore')}<Link to="/accounts">{t('nav.accounts')}</Link>{t('import.noAccountsAfter')}
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="card form" style={{ maxWidth: 480 }}>
          <label>{t('import.accountLabel')}</label>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}{a.bank ? ` · ${bankLabel(a.bank)}` : ''} ({a.type})
              </option>
            ))}
          </select>

          <label>{t('import.statementFiles')}</label>
          <input type="file" multiple accept={isWise ? '.csv' : '.pdf,.xlsx,.xls,.csv'}
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          {isWise && <p className="muted small">{t('import.wiseCsvOnly')}</p>}
          {files.length > 0 && (
            <p className="muted small">{t('import.filesSelected', { n: files.length, name: account?.name })}</p>
          )}

          <div className="row gap end">
            {busy && progress && <span className="muted small">{progress}</span>}
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? t('import.importing') : files.length > 1 ? t('import.importNFiles', { n: files.length }) : t('import.importBtn')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
