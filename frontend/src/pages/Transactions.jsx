import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import MonthPicker from '../components/MonthPicker'
import Modal from '../components/Modal'
import { fetchMonthTransactions, formatMoney, accountCurrency } from '../lib/reports'
import { useI18n } from '../i18n/LanguageProvider'

const emptyForm = { date: '', amount: '', category_id: '', account_id: '', description: '' }

// Per-row comparable value for a sort column. Text is lowercased for
// case-insensitive ordering; amount/date compare naturally.
function sortValue(r, key, tCat) {
  switch (key) {
    case 'date': return r.date ?? ''
    case 'description': return (r.description ?? '').toLowerCase()
    // Sort by the DISPLAYED (translated) category name so ordering matches what
    // the user sees, not the underlying English key.
    case 'category': return tCat(r.categories?.name ?? '').toLowerCase()
    case 'account': return (r.accounts?.name ?? '').toLowerCase()
    case 'amount': return r.amount ?? 0
    default: return ''
  }
}

// Clickable, sort-aware table header cell.
function SortTh({ label, sortKey, sort, onSort, align }) {
  const active = sort.key === sortKey
  return (
    <th
      className={align === 'right' ? 'right' : undefined}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button type="button" className={`th-sort ${active ? 'active' : ''}`} onClick={() => onSort(sortKey)}>
        {label}
        <span className="sort-ind">{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  )
}

export default function Transactions() {
  const { user } = useAuth()
  const { t, tCat } = useI18n()
  const [date, setDate] = useState(() => new Date())
  const [rows, setRows] = useState([])
  const [categories, setCategories] = useState([])
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // null | {} (new) | row (edit)
  const [form, setForm] = useState(emptyForm)
  const [sort, setSort] = useState({ key: 'date', dir: 'desc' })

  // Same column → flip direction; new column → sensible default (newest/largest
  // first for date & amount, A→Z for text).
  function toggleSort(key) {
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'date' || key === 'amount' ? 'desc' : 'asc' }
    )
  }

  const sortedRows = useMemo(() => {
    return [...rows].sort((a, b) => {
      const va = sortValue(a, sort.key, tCat)
      const vb = sortValue(b, sort.key, tCat)
      const cmp = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb))
      return sort.dir === 'asc' ? cmp : -cmp
    })
  }, [rows, sort, tCat])

  async function load() {
    setLoading(true)
    setError('')
    try {
      const [txs, cat, acc] = await Promise.all([
        fetchMonthTransactions(date),
        supabase.from('categories').select('id, name, type').order('name'),
        supabase.from('accounts').select('id, name, type').order('name'),
      ])
      if (cat.error) throw cat.error
      if (acc.error) throw acc.error
      setRows(txs)
      setCategories(cat.data ?? [])
      setAccounts(acc.data ?? [])
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [date]) // eslint-disable-line react-hooks/exhaustive-deps

  function openNew() {
    setForm({ ...emptyForm, date: new Date().toISOString().slice(0, 10) })
    setEditing({})
  }
  function openEdit(row) {
    setForm({
      date: row.date?.slice(0, 10) ?? '',
      amount: String(row.amount ?? ''),
      category_id: row.category_id ?? '',
      account_id: row.account_id ?? '',
      description: row.description ?? '',
    })
    setEditing(row)
  }

  async function save(e) {
    e.preventDefault()
    setError('')
    const payload = {
      user_id: user.id, // required by RLS WITH CHECK (user_id = auth.uid())
      date: form.date,
      amount: parseInt(form.amount, 10),
      category_id: form.category_id || null,
      account_id: form.account_id || null,
      description: form.description,
    }
    try {
      if (editing.id) {
        const { error } = await supabase.from('money_transactions').update(payload).eq('id', editing.id)
        if (error) throw error
      } else {
        const { error } = await supabase
          .from('money_transactions')
          .insert({ ...payload, original_description: form.description })
        if (error) throw error
      }
      setEditing(null)
      await load()
    } catch (e) {
      setError(e.message)
    }
  }

  async function remove(row) {
    if (!confirm(t('transactions.confirmDelete'))) return
    const { error } = await supabase.from('money_transactions').delete().eq('id', row.id)
    if (error) return setError(error.message)
    await load()
  }

  return (
    <div>
      <div className="page-head">
        <h2>{t('nav.transactions')}</h2>
        <div className="row gap">
          <MonthPicker date={date} onChange={setDate} />
          <button className="btn primary" onClick={openNew}>+ {t('common.add')}</button>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="card">
        {loading ? (
          <p className="muted">{t('common.loading')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('transactions.empty')}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <SortTh label={t('transactions.date')} sortKey="date" sort={sort} onSort={toggleSort} />
                <SortTh label={t('transactions.description')} sortKey="description" sort={sort} onSort={toggleSort} />
                <SortTh label={t('transactions.category')} sortKey="category" sort={sort} onSort={toggleSort} />
                <SortTh label={t('transactions.account')} sortKey="account" sort={sort} onSort={toggleSort} />
                <SortTh label={t('transactions.amount')} sortKey="amount" sort={sort} onSort={toggleSort} align="right" />
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((r) => (
                <tr key={r.id}>
                  <td>{r.date?.slice(0, 10)}</td>
                  <td>{r.description}</td>
                  <td>{tCat(r.categories?.name) ?? '—'}</td>
                  <td>{r.accounts?.name ?? '—'}</td>
                  <td className={`right ${r.categories?.type === 'income' ? 'pos' : ''}`}>
                    {formatMoney(r.amount, accountCurrency(r.accounts?.type))}
                  </td>
                  <td className="right nowrap">
                    <button className="link" onClick={() => openEdit(r)}>{t('common.edit')}</button>
                    <button className="link danger" onClick={() => remove(r)}>{t('common.delete')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <Modal title={editing.id ? t('transactions.editTitle') : t('transactions.addTitle')} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="form">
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
              <button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn primary">{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
