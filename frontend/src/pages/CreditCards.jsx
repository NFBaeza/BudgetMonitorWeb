import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import MonthPicker from '../components/MonthPicker'
import TransactionEditor from '../components/TransactionEditor'
import CategoryPie from '../components/CategoryPie'
import { fetchCreditAccounts, fetchCreditCardDetail, formatMoney } from '../lib/reports'
import { useI18n } from '../i18n/LanguageProvider'

export default function CreditCards() {
  const { t, tCat } = useI18n()
  const [cards, setCards] = useState([])
  const [idx, setIdx] = useState(0)
  const [date, setDate] = useState(() => new Date())
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // row being edited, or null
  // Bumped after a save/delete to re-run the detail effect: an edit can change
  // the amount, date or category, so the usage bar, the payments table and the
  // pie all have to be recomputed, not just the row in the list.
  const [reloadKey, setReloadKey] = useState(0)

  // Card list is month-independent — load once.
  useEffect(() => {
    let alive = true
    fetchCreditAccounts()
      .then((cs) => { if (alive) setCards(cs) })
      .catch((e) => alive && setError(e.message))
    return () => { alive = false }
  }, [])

  const i = Math.min(idx, Math.max(0, cards.length - 1))
  const card = cards[i]

  // Detail (outstanding/future fixed; pie+list follow the month) per card+month.
  useEffect(() => {
    if (!card) { setLoading(false); return }
    let alive = true
    setLoading(true)
    setError('')
    fetchCreditCardDetail(card.id, date)
      .then((d) => { if (alive) setDetail(d) })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [card?.id, date, reloadKey])

  async function remove(row) {
    if (!confirm(t('transactions.confirmDelete'))) return
    const { error: delError } = await supabase.from('money_transactions').delete().eq('id', row.id)
    if (delError) return setError(delError.message)
    setReloadKey((k) => k + 1)
  }

  return (
    <div>
      <div className="page-head">
        <h2>{t('nav.cards')}</h2>
        <MonthPicker date={date} onChange={setDate} />
      </div>

      {error && <div className="alert error">{error}</div>}

      {cards.length === 0 ? (
        <div className="card"><p className="muted">{t('cards.noAccounts')}</p></div>
      ) : (
        <>
          <div className="tabs card-tabs">
            {cards.length > 1 && (
              <button className="tab-arrow" title={t('cards.previousCard')}
                onClick={() => setIdx((i - 1 + cards.length) % cards.length)}>◀</button>
            )}
            {cards.map((c, n) => (
              <button key={c.id} className={`tab ${n === i ? 'active' : ''}`} onClick={() => setIdx(n)}>
                {c.name} <span className="muted small">· {c.currency}</span>
              </button>
            ))}
            {cards.length > 1 && (
              <button className="tab-arrow" title={t('cards.nextCard')}
                onClick={() => setIdx((i + 1) % cards.length)}>▶</button>
            )}
          </div>

          <Usage card={card} outstanding={detail?.outstanding ?? 0} />

          <div className="grid-2">
            <div className="card">
              <h3>{t('cards.next6Payments')}</h3>
              <p className="muted small">{t('cards.next6PaymentsHint')}</p>
              <table className="table">
                <thead><tr><th>{t('cards.month')}</th><th className="right">{t('cards.amount')}</th></tr></thead>
                <tbody>
                  {(detail?.futurePayments ?? []).map((p) => (
                    <tr key={p.key}><td>{p.label}</td><td className="right">{formatMoney(p.amount, card.currency)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card">
              <h3>{t('cards.spendByCategory')}</h3>
              {loading ? (
                <p className="muted">{t('common.loading')}</p>
              ) : (detail?.monthPie?.length ?? 0) === 0 ? (
                <p className="muted">{t('cards.noSpend')}</p>
              ) : (
                <CategoryPie data={detail.monthPie} currency={card.currency} height={320} radius={115} />
              )}
            </div>
          </div>

          <div className="card">
            <h3>{t('cards.transactionsThisMonth')}</h3>
            {loading ? (
              <p className="muted">{t('common.loading')}</p>
            ) : (detail?.monthTransactions?.length ?? 0) === 0 ? (
              <p className="muted">{t('cards.noTransactions')}</p>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>{t('cards.date')}</th><th>{t('cards.description')}</th><th>{t('cards.category')}</th><th className="right">{t('cards.amount')}</th><th></th></tr>
                </thead>
                <tbody>
                  {detail.monthTransactions.map((r) => (
                    <tr key={r.id}>
                      <td>{r.date?.slice(0, 10)}</td>
                      <td>{r.description}</td>
                      <td>{tCat(r.categories?.name) ?? '—'}</td>
                      <td className={`right ${r.categories?.type === 'income' ? 'pos' : ''}`}>
                        {formatMoney(r.amount, card.currency)}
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
        </>
      )}

      {editing && (
        <TransactionEditor
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setReloadKey((k) => k + 1) }}
        />
      )}
    </div>
  )
}

// Fixed limit/usage bar — outstanding balance owed vs the card's limit.
function Usage({ card, outstanding }) {
  const { t } = useI18n()
  const cur = card.currency
  const pct = card.limit > 0 ? Math.min(100, Math.round((outstanding / card.limit) * 100)) : 0
  const available = card.limit - outstanding
  return (
    <div className="card">
      <div className="credit-row">
        <strong>{card.name} <span className="muted small">· {cur}</span></strong>
        <span className="muted">{t('cards.outstanding', { used: formatMoney(outstanding, cur), limit: formatMoney(card.limit, cur) })}</span>
      </div>
      <div className="bar"><div className="bar-fill" style={{ width: `${pct}%`, background: pct > 80 ? '#ef4444' : '#4f8cff' }} /></div>
      <div className="muted small">{t('cards.available', { amount: formatMoney(available, cur), pct })}</div>
    </div>
  )
}
