import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import MonthPicker from '../components/MonthPicker'
import TransactionEditor from '../components/TransactionEditor'
import { fetchMonthTransactions, formatMoney, accountCurrency } from '../lib/reports'
import { useI18n } from '../i18n/LanguageProvider'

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
  const { t, tCat } = useI18n()
  const [date, setDate] = useState(() => new Date())
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // null | {} (new) | row (edit)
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
      setRows(await fetchMonthTransactions(date))
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [date]) // eslint-disable-line react-hooks/exhaustive-deps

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
          <button className="btn primary" onClick={() => setEditing({})}>+ {t('common.add')}</button>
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
                    <button className="link" onClick={() => setEditing(r)}>{t('common.edit')}</button>
                    <button className="link danger" onClick={() => remove(r)}>{t('common.delete')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <TransactionEditor
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load() }}
        />
      )}
    </div>
  )
}
