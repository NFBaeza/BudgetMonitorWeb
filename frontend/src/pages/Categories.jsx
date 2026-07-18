import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import Modal from '../components/Modal'
import { useI18n } from '../i18n/LanguageProvider'

const TYPES = ['income', 'expense', 'transfer', 'investment']
const emptyForm = { name: '', type: 'expense' }

export default function Categories() {
  const { user } = useAuth()
  const { t, tCat } = useI18n()
  // Category `type` codes are DB values; only the displayed label is localized.
  const typeLabel = (type) => (TYPES.includes(type) ? t(`categories.type.${type}`) : type)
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
    if (!confirm(t('categories.deleteConfirm', { name: r.name }))) return
    const { error } = await supabase.from('categories').delete().eq('id', r.id)
    if (error) return setError(error.message)
    await load()
  }

  return (
    <div>
      <div className="page-head">
        <h2>{t('nav.categories')}</h2>
        <button className="btn primary" onClick={openNew}>+ {t('common.add')}</button>
      </div>
      {error && <div className="alert error">{error}</div>}

      <div className="card">
        <table className="table">
          <thead><tr><th>{t('categories.nameLabel')}</th><th>{t('categories.typeLabel')}</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{tCat(r.name)}</td>
                <td><span className={`tag ${r.type}`}>{typeLabel(r.type)}</span></td>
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
        <Modal title={editing.id ? t('categories.editTitle') : t('categories.addTitle')} onClose={() => setEditing(null)}>
          <form onSubmit={save} className="form">
            <label>{t('categories.nameLabel')}</label>
            <input value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} />

            <label>{t('categories.typeLabel')}</label>
            <select value={form.type} disabled={!!editing.id}
              onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {TYPES.map((ty) => <option key={ty} value={ty}>{typeLabel(ty)}</option>)}
            </select>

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
