import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import Modal from '../components/Modal'

const TYPES = ['income', 'expense', 'transfer', 'investment']
const emptyForm = { name: '', type: 'expense' }

export default function Categories() {
  const { user } = useAuth()
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyForm)

  async function load() {
    const { data, error } = await supabase.from('categories').select('*').order('type').order('name')
    if (error) return setError(error.message)
    setRows(data ?? [])
  }
  useEffect(() => { load() }, [])

  function openNew() { setForm(emptyForm); setEditing({}) }
  function openEdit(r) { setForm({ name: r.name, type: r.type }); setEditing(r) }

  async function save(e) {
    e.preventDefault()
    setError('')
    try {
      if (editing.id) {
        // Desktop only renames; type stays. We allow editing the name here.
        const { error } = await supabase.from('categories').update({ name: form.name }).eq('id', editing.id)
        if (error) throw error
      } else {
        const { error } = await supabase
          .from('categories')
          .insert({ user_id: user.id, name: form.name, type: form.type })
        if (error) throw error
      }
      setEditing(null)
      await load()
    } catch (e) { setError(e.message) }
  }

  async function remove(r) {
    if (!confirm(`Delete category "${r.name}"?`)) return
    const { error } = await supabase.from('categories').delete().eq('id', r.id)
    if (error) return setError(error.message)
    await load()
  }

  return (
    <div>
      <div className="page-head">
        <h2>Categories</h2>
        <button className="btn primary" onClick={openNew}>+ Add</button>
      </div>
      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <table className="table">
          <thead><tr><th>Name</th><th>Type</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td><span className={`tag ${r.type}`}>{r.type}</span></td>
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
        <Modal title={editing.id ? 'Edit category' : 'Add category'} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="form">
            <label>Name</label>
            <input value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} />

            <label>Type</label>
            <select value={form.type} disabled={!!editing.id}
              onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>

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
