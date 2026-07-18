import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import Modal from '../components/Modal'
import BankSelect from '../components/BankSelect'
import { formatMoney, isCreditType, accountCurrency } from '../lib/reports'
import { bankLabel, pdfSupported, pdfWarning } from '../lib/banks'
import { useI18n } from '../i18n/LanguageProvider'

const TYPES = ['debit', 'credit_national', 'credit_international', 'investment']
// Stored type codes we can render a translated label for (includes the legacy
// 'credit' code from before the national/international split). Codes are DB
// values and never change — only the displayed label is translated.
const TYPE_CODES = [...TYPES, 'credit']
const emptyForm = { name: '', type: 'debit', limit: '', bank: '' }

export default function Accounts() {
  const { t } = useI18n()
  const { user } = useAuth()
  // Translate the displayed type label only; unknown codes render as-is.
  const typeLabel = (type) => (TYPE_CODES.includes(type) ? t(`accounts.types.${type}`) : type)
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyForm)

  async function load() {
    const { data, error } = await supabase.from('accounts').select('*').order('name')
    if (error) return setError(error.message)
    setRows(data ?? [])
  }
  useEffect(() => { load() }, [])

  function openNew() { setForm(emptyForm); setEditing({}) }
  function openEdit(r) {
    setForm({ name: r.name, type: r.type, limit: r.limit != null ? String(r.limit) : '', bank: (r.bank ?? '').toUpperCase() })
    setEditing(r)
  }

  async function save(e) {
    e.preventDefault()
    setError('')
    // Schema CHECK: credit accounts require a limit.
    if (isCreditType(form.type) && form.limit === '') {
      return setError(t('accounts.creditLimitRequired'))
    }
    const payload = {
      user_id: user.id,
      name: form.name,
      type: form.type,
      bank: form.bank.trim().toUpperCase() || null,
      limit: isCreditType(form.type) ? parseInt(form.limit, 10) : (form.limit === '' ? null : parseInt(form.limit, 10)),
    }
    try {
      if (editing.id) {
        const { error } = await supabase.from('accounts').update(payload).eq('id', editing.id)
        if (error) throw error
      } else {
        const { error } = await supabase.from('accounts').insert(payload)
        if (error) throw error
      }
      setEditing(null)
      await load()
    } catch (e) { setError(e.message) }
  }

  async function remove(r) {
    if (!confirm(t('accounts.deleteConfirm', { name: r.name }))) return
    const { error } = await supabase.from('accounts').delete().eq('id', r.id)
    if (error) return setError(error.message)
    await load()
  }

  return (
    <div>
      <div className="page-head">
        <h2>{t('nav.accounts')}</h2>
        <button className="btn primary" onClick={openNew}>+ {t('common.add')}</button>
      </div>
      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <table className="table">
          <thead><tr><th>{t('accounts.name')}</th><th>{t('accounts.bank')}</th><th>{t('accounts.type')}</th><th className="right">{t('accounts.limit')}</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td>
                  {r.bank ? (
                    <span className="row gap">
                      {bankLabel(r.bank)}
                      {!pdfSupported(r.bank) && (
                        <span className="bank-warn" title={pdfWarning(r.bank)} role="img" aria-label={pdfWarning(r.bank)}>▲</span>
                      )}
                    </span>
                  ) : '—'}
                </td>
                <td>{typeLabel(r.type)}</td>
                <td className="right">{isCreditType(r.type) ? formatMoney(r.limit, accountCurrency(r.type)) : '—'}</td>
                <td className="right nowrap">
                  <button className="link" onClick={() => openEdit(r)}>{t('common.edit')}</button>
                  <button className="link danger" onClick={() => remove(r)}>{t('common.delete')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <Modal title={editing.id ? t('accounts.editTitle') : t('accounts.addTitle')} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="form">
            <label>{t('accounts.name')}</label>
            <input value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} />

            <label>{t('accounts.type')}</label>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {TYPES.map((code) => <option key={code} value={code}>{typeLabel(code)}</option>)}
            </select>

            <label>{t('accounts.bankImportLabel')}</label>
            <BankSelect
              value={form.bank}
              usedValues={rows.map((r) => r.bank)}
              onChange={(bank) => setForm({ ...form, bank })}
            />

            <label>{t('accounts.limit')} {isCreditType(form.type) ? t('accounts.limitRequired', { currency: accountCurrency(form.type) }) : t('accounts.limitOptional')}</label>
            <input type="number" value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} />

            <div className="row gap end">
              <button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn primary">{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
