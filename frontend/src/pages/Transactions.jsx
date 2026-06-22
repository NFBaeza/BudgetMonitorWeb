import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import MonthPicker from '../components/MonthPicker'
import Modal from '../components/Modal'
import { fetchMonthTransactions, formatMoney } from '../lib/reports'

const emptyForm = { date: '', amount: '', category_id: '', account_id: '', description: '' }

export default function Transactions() {
  const { user } = useAuth()
  const [date, setDate] = useState(() => new Date())
  const [rows, setRows] = useState([])
  const [categories, setCategories] = useState([])
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // null | {} (new) | row (edit)
  const [form, setForm] = useState(emptyForm)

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
    if (!confirm('Delete this transaction?')) return
    const { error } = await supabase.from('money_transactions').delete().eq('id', row.id)
    if (error) return setError(error.message)
    await load()
  }

  return (
    <div>
      <div className="page-head">
        <h2>Transactions</h2>
        <div className="row gap">
          <MonthPicker date={date} onChange={setDate} />
          <button className="btn primary" onClick={openNew}>+ Add</button>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="card">
        {loading ? (
          <p className="muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="muted">No transactions this month.</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Date</th><th>Description</th><th>Category</th><th>Account</th><th className="right">Amount</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.date?.slice(0, 10)}</td>
                  <td>{r.description}</td>
                  <td>{r.categories?.name ?? '—'}</td>
                  <td>{r.accounts?.name ?? '—'}</td>
                  <td className={`right ${r.categories?.type === 'income' ? 'pos' : ''}`}>{formatMoney(r.amount)}</td>
                  <td className="right nowrap">
                    <button className="link" onClick={() => openEdit(r)}>Edit</button>
                    <button className="link danger" onClick={() => remove(r)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <Modal title={editing.id ? 'Edit transaction' : 'Add transaction'} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="form">
            <label>Date</label>
            <input type="date" value={form.date} required onChange={(e) => setForm({ ...form, date: e.target.value })} />

            <label>Amount</label>
            <input type="number" value={form.amount} required onChange={(e) => setForm({ ...form, amount: e.target.value })} />

            <label>Category</label>
            <select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">—</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
            </select>

            <label>Account</label>
            <select value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })}>
              <option value="">—</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>

            <label>Description</label>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />

            <div className="row gap end">
              <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn primary">Save</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
