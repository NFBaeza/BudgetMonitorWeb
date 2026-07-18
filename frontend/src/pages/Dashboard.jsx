import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import MonthPicker from '../components/MonthPicker'
import { useI18n } from '../i18n/LanguageProvider'
import {
  fetchMonthTransactions,
  computeTotals,
  expensesByCategory,
  creditSummaries,
  accountCurrency,
  formatMoney,
} from '../lib/reports'
import { chartTooltip } from '../lib/chartStyles'

const COLORS = [
  '#4f8cff', '#34d399', '#f59e0b', '#ef4444', '#a78bfa', '#ec4899', '#14b8a6', '#f97316',
  '#facc15', '#38bdf8', '#a3e635', '#fb7185', '#818cf8', '#e879f9', '#2dd4bf', '#f472b6',
]

export default function Dashboard() {
  const { t, tCat } = useI18n()
  const [date, setDate] = useState(() => new Date())
  const [totals, setTotals] = useState({ incomes: 0, expenses: 0, investment: 0, savings: 0 })
  const [pie, setPie] = useState([])
  const [credit, setCredit] = useState([])
  const [txs, setTxs] = useState([])
  const [recent, setRecent] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    Promise.all([fetchMonthTransactions(date), creditSummaries(date)])
      .then(([monthTxs, cards]) => {
        if (!alive) return
        setTotals(computeTotals(monthTxs))
        setPie(expensesByCategory(monthTxs))
        setCredit(cards)
        setTxs(monthTxs)
        // "Recent" = the latest rows within the selected month (already ordered
        // date desc by fetchMonthTransactions), not the all-time latest.
        setRecent(monthTxs.slice(0, 10))
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [date])

  return (
    <div>
      <div className="page-head">
        <h2>{t('nav.dashboard')}</h2>
        <MonthPicker date={date} onChange={setDate} />
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="cards-row">
        <Stat label={t('dashboard.income')} value={totals.incomes} tone="pos" />
        <Stat label={t('dashboard.expenses')} value={totals.expenses} tone="neg" />
        <Stat label={t('dashboard.investment')} value={totals.investment} />
        <Stat label={t('dashboard.savings')} value={totals.savings} tone={totals.savings >= 0 ? 'pos' : 'neg'} />
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>{t('dashboard.expensesByCategory')}</h3>
          {loading ? (
            <p className="muted">{t('common.loading')}</p>
          ) : pie.length === 0 ? (
            <p className="muted">{t('dashboard.noExpensesThisMonth')}</p>
          ) : (
            <CategoryPie data={pie} />
          )}
        </div>

        {credit.length === 0 ? (
          <div className="card">
            <h3>{t('nav.cards')}</h3>
            <p className="muted">{t('dashboard.noCreditAccounts')}</p>
          </div>
        ) : (
          <CreditCardPanel cards={credit} txs={txs} loading={loading} />
        )}
      </div>

      <div className="card">
        <h3>{t('dashboard.recentTransactions')}</h3>
        {loading ? (
          <p className="muted">{t('common.loading')}</p>
        ) : recent.length === 0 ? (
          <p className="muted">{t('dashboard.noTransactionsYet')}</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>{t('dashboard.date')}</th><th>{t('dashboard.description')}</th><th>{t('dashboard.category')}</th><th>{t('dashboard.account')}</th><th className="right">{t('dashboard.amount')}</th></tr>
            </thead>
            <tbody>
              {recent.map((r) => (
                <tr key={r.id}>
                  <td>{r.date?.slice(0, 10)}</td>
                  <td>{r.description}</td>
                  <td>{tCat(r.categories?.name) ?? '—'}</td>
                  <td>{r.accounts?.name ?? '—'}</td>
                  <td className={`right ${r.categories?.type === 'income' ? 'pos' : ''}`}>
                    {formatMoney(r.amount, accountCurrency(r.accounts?.type))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

// Shared pie renderer. `currency` controls tooltip formatting (CLP vs USD).
// Category names are translated for display (legend/label/tooltip); the slice
// colors are index-based, so translating the name doesn't shuffle them.
function CategoryPie({ data, currency = 'CLP', height = 420, radius = 150 }) {
  const { tCat } = useI18n()
  const tdata = data.map((d) => ({ ...d, name: tCat(d.name) }))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <PieChart>
        <Pie data={tdata} dataKey="value" nameKey="name" outerRadius={radius} label>
          {tdata.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
        </Pie>
        <Tooltip formatter={(v) => formatMoney(v, currency)} {...chartTooltip} />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  )
}

// Per-credit-card panel (isolated from the general pie): switch cards with tabs
// or the ◀ ▶ arrows and see that card's spend pie + this month's estimated
// payment, in the card's own currency. Full detail lives in the /cards window.
function CreditCardPanel({ cards, txs, loading }) {
  const { t } = useI18n()
  const [idx, setIdx] = useState(0)
  const i = Math.min(idx, cards.length - 1)
  const card = cards[i]
  const cur = card.currency
  const cardTxs = txs.filter((t) => t.account_id === card.id)
  const cardPie = expensesByCategory(cardTxs, { includeCredit: true })

  return (
    <div className="card">
      <div className="panel-head">
        <h3>{t('dashboard.creditCardSpend')}</h3>
        <div className="tabs">
          {cards.length > 1 && (
            <button className="tab-arrow" title={t('dashboard.previousCard')}
              onClick={() => setIdx((i - 1 + cards.length) % cards.length)}>◀</button>
          )}
          {cards.map((c, n) => (
            <button key={c.id} className={`tab ${n === i ? 'active' : ''}`} onClick={() => setIdx(n)}>{c.bankName}</button>
          ))}
          {cards.length > 1 && (
            <button className="tab-arrow" title={t('dashboard.nextCard')}
              onClick={() => setIdx((i + 1) % cards.length)}>▶</button>
          )}
        </div>
      </div>

      <div className="credit-row">
        <strong>{card.bankName} <span className="muted small">· {cur}</span></strong>
        <span className="muted">{t('dashboard.estMonthlyPayment')}: <strong>{formatMoney(card.used, cur)}</strong></span>
      </div>

      {loading ? (
        <p className="muted">{t('common.loading')}</p>
      ) : cardPie.length === 0 ? (
        <p className="muted">{t('dashboard.noSpendThisCard')}</p>
      ) : (
        <CategoryPie data={cardPie} currency={cur} height={300} radius={110} />
      )}

      <div className="muted small"><Link to="/cards">{t('dashboard.viewCardDetails')} →</Link></div>
    </div>
  )
}

function Stat({ label, value, tone }) {
  return (
    <div className="card stat">
      <div className="muted small">{label}</div>
      <div className={`stat-value ${tone || ''}`}>{formatMoney(value)}</div>
    </div>
  )
}
