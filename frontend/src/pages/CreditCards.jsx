import { useEffect, useState } from 'react'
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import MonthPicker from '../components/MonthPicker'
import { fetchCreditAccounts, fetchCreditCardDetail, formatMoney } from '../lib/reports'
import { chartTooltip } from '../lib/chartStyles'
import { useI18n } from '../i18n/LanguageProvider'

const COLORS = [
  '#4f8cff', '#34d399', '#f59e0b', '#ef4444', '#a78bfa', '#ec4899', '#14b8a6', '#f97316',
  '#facc15', '#38bdf8', '#a3e635', '#fb7185', '#818cf8', '#e879f9', '#2dd4bf', '#f472b6',
]

export default function CreditCards() {
  const { t, tCat } = useI18n()
  const [cards, setCards] = useState([])
  const [idx, setIdx] = useState(0)
  const [date, setDate] = useState(() => new Date())
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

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
  }, [card?.id, date])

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
                <ResponsiveContainer width="100%" height={320}>
                  <PieChart>
                    <Pie data={detail.monthPie.map((d) => ({ ...d, name: tCat(d.name) }))} dataKey="value" nameKey="name" outerRadius={115} label>
                      {detail.monthPie.map((_, n) => <Cell key={n} fill={COLORS[n % COLORS.length]} />)}
                    </Pie>
                    <Tooltip formatter={(v) => formatMoney(v, card.currency)} {...chartTooltip} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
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
                  <tr><th>{t('cards.date')}</th><th>{t('cards.description')}</th><th>{t('cards.category')}</th><th className="right">{t('cards.amount')}</th></tr>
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
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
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
