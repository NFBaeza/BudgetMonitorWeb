import { useEffect, useState } from 'react'
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import MonthPicker from '../components/MonthPicker'
import {
  fetchMonthTransactions,
  computeTotals,
  expensesByCategory,
  creditSummaries,
  formatMoney,
} from '../lib/reports'

const COLORS = [
  '#4f8cff', '#34d399', '#f59e0b', '#ef4444', '#a78bfa', '#ec4899', '#14b8a6', '#f97316',
  '#facc15', '#38bdf8', '#a3e635', '#fb7185', '#818cf8', '#e879f9', '#2dd4bf', '#f472b6',
]

export default function Dashboard() {
  const [date, setDate] = useState(() => new Date())
  const [totals, setTotals] = useState({ incomes: 0, expenses: 0, investment: 0, savings: 0 })
  const [pie, setPie] = useState([])
  const [credit, setCredit] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    Promise.all([fetchMonthTransactions(date), creditSummaries(date)])
      .then(([txs, cards]) => {
        if (!alive) return
        setTotals(computeTotals(txs))
        setPie(expensesByCategory(txs))
        setCredit(cards)
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [date])

  return (
    <div>
      <div className="page-head">
        <h2>Dashboard</h2>
        <MonthPicker date={date} onChange={setDate} />
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="cards-row">
        <Stat label="Income" value={totals.incomes} tone="pos" />
        <Stat label="Expenses" value={totals.expenses} tone="neg" />
        <Stat label="Investment" value={totals.investment} />
        <Stat label="Savings" value={totals.savings} tone={totals.savings >= 0 ? 'pos' : 'neg'} />
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Expenses by category</h3>
          {loading ? (
            <p className="muted">Loading…</p>
          ) : pie.length === 0 ? (
            <p className="muted">No expenses this month.</p>
          ) : (
            <ResponsiveContainer width="100%" height={420}>
              <PieChart>
                <Pie data={pie} dataKey="value" nameKey="name" outerRadius={150} label>
                  {pie.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v) => formatMoney(v)} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="card">
          <h3>Credit cards</h3>
          {credit.length === 0 ? (
            <p className="muted">No credit accounts.</p>
          ) : (
            <div className="credit-list">
              {credit.map((c) => {
                const pct = c.limit > 0 ? Math.min(100, Math.round((c.used / c.limit) * 100)) : 0
                return (
                  <div key={c.bankName} className="credit-item">
                    <div className="credit-row">
                      <strong>{c.bankName}</strong>
                      <span className="muted">{formatMoney(c.used)} / {formatMoney(c.limit)}</span>
                    </div>
                    <div className="bar"><div className="bar-fill" style={{ width: `${pct}%`, background: pct > 80 ? '#ef4444' : '#4f8cff' }} /></div>
                    <div className="muted small">Available: {formatMoney(c.available)}</div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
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
