import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import Modal from '../components/Modal'
import { formatMoney } from '../lib/reports'

const TYPES = ['debit', 'credit', 'investment']
// Banks that ship with a built-in statement parser — offered as autocomplete
// suggestions only. The bank field is free text, so any bank name can be added.
const BANKS = ['santander', 'chile', 'estado', 'bice']
const emptyForm = { name: '', type: 'debit', limit: '', bank: '' }

export default function Accounts() {
  const { user } = useAuth()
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
    if (form.type === 'credit' && form.limit === '') {
      return setError('Credit accounts require a limit.')
    }
    const payload = {
      user_id: user.id,
      name: form.name,
      type: form.type,
      bank: form.bank.trim().toUpperCase() || null,
      limit: form.type === 'credit' ? parseInt(form.limit, 10) : (form.limit === '' ? null : parseInt(form.limit, 10)),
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
    if (!confirm(`Delete account "${r.name}"?`)) return
    const { error } = await supabase.from('accounts').delete().eq('id', r.id)
    if (error) return setError(error.message)
    await load()
  }

  return (
    <div>
      <div className="page-head">
        <h2>Accounts</h2>
        <button className="btn primary" onClick={openNew}>+ Add</button>
      </div>
      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <table className="table">
          <thead><tr><th>Name</th><th>Bank</th><th>Type</th><th className="right">Limit</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td>{r.bank ?? '—'}</td>
                <td>{r.type}</td>
                <td className="right">{r.type === 'credit' ? formatMoney(r.limit) : '—'}</td>
                <td className="right nowrap">
                  <button className="link" onClick={() => openEdit(r)}>Edit</button>
                  <button className="link danger" onClick={() => remove(r)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <Modal title={editing.id ? 'Edit account' : 'Add account'} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="form">
            <label>Name</label>
            <input value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} />

            <label>Type</label>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>

            <label>Bank (for statement import)</label>
            <input
              list="bank-list"
              value={form.bank}
              placeholder="e.g. SANTANDER"
              onChange={(e) => setForm({ ...form, bank: e.target.value.toUpperCase() })}
            />
            <datalist id="bank-list">
              {BANKS.map((b) => <option key={b} value={b.toUpperCase()} />)}
            </datalist>

            <label>Limit {form.type === 'credit' ? '(required)' : '(optional)'}</label>
            <input type="number" value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} />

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
