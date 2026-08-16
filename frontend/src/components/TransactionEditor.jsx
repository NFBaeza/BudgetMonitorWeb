// Add/edit form for one money_transaction. Shared by the Transactions page and
// the Credit-cards page so both edit a row through exactly the same rules —
// notably the original_description handling below, which a second hand-rolled
// copy of this form would be easy to get wrong.
import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import Modal from './Modal'
import { useI18n } from '../i18n/LanguageProvider'

const emptyForm = { date: '', amount: '', category_id: '', account_id: '', description: '' }

// `row` is {} for a new transaction, or the row being edited.
function formFor(row) {
  if (!row?.id) return { ...emptyForm, date: new Date().toISOString().slice(0, 10) }
  return {
    date: row.date?.slice(0, 10) ?? '',
    amount: String(row.amount ?? ''),
    category_id: row.category_id ?? '',
    account_id: row.account_id ?? '',
    description: row.description ?? '',
  }
}

export default function TransactionEditor({ row, onClose, onSaved }) {
  const { user } = useAuth()
  const { t } = useI18n()
  const [form, setForm] = useState(() => formFor(row))
  const [categories, setCategories] = useState([])
  const [accounts, setAccounts] = useState([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => { setForm(formFor(row)) }, [row])

  useEffect(() => {
    let alive = true
    Promise.all([
      supabase.from('categories').select('id, name, type').order('name'),
      supabase.from('accounts').select('id, name, type').order('name'),
    ]).then(([cat, acc]) => {
      if (!alive) return
      const failed = cat.error || acc.error
      if (failed) return setError(failed.message)
      setCategories(cat.data ?? [])
      setAccounts(acc.data ?? [])
    })
    return () => { alive = false }
  }, [])

  async function save(e) {
    e.preventDefault()
    if (saving) return // a second submit would INSERT a duplicate, not re-save
    setError('')
    setSaving(true)
    const payload = {
      user_id: user.id, // required by RLS WITH CHECK (user_id = auth.uid())
      date: form.date,
      amount: parseInt(form.amount, 10),
      category_id: form.category_id || null,
      account_id: form.account_id || null,
      description: form.description,
    }
    try {
      if (row?.id) {
        // original_description is deliberately absent from the payload: the
        // importer froze it at import time as the dedup anchor (date + amount +
        // account + original_description). Leaving it untouched is what lets a
        // re-import collapse onto this row after an edit — writing the edited
        // description into it would make the next import insert a second copy.
        const { error } = await supabase.from('money_transactions').update(payload).eq('id', row.id)
        if (error) throw error
      } else {
        const { error } = await supabase
          .from('money_transactions')
          .insert({ ...payload, original_description: form.description })
        if (error) throw error
      }
      onSaved()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <Modal title={row?.id ? t('transactions.editTitle') : t('transactions.addTitle')} onClose={onClose}>
      <form onSubmit={save} className="form">
        {error && <div className="alert error">{error}</div>}

        <label>{t('transactions.date')}</label>
        <input type="date" value={form.date} required onChange={(e) => setForm({ ...form, date: e.target.value })} />

        <label>{t('transactions.amount')}</label>
        <input type="number" value={form.amount} required onChange={(e) => setForm({ ...form, amount: e.target.value })} />

        <label>{t('transactions.category')}</label>
        <select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
          <option value="">—</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
        </select>

        <label>{t('transactions.account')}</label>
        <select value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })}>
          <option value="">—</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>

        <label>{t('transactions.description')}</label>
        <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />

        <div className="row gap end">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? t('common.loading') : t('common.save')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
