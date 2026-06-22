import { useEffect, useMemo, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { fetchSavingsHistory, investmentStats, formatMoney } from '../lib/reports'

const WINDOWS = [12, 9, 6, 3]
const MAX_MONTHS = 12
const BAR_COLOR = '#818cf8'

export default function Investment() {
  const [window, setWindow] = useState(12)
  const [history, setHistory] = useState([]) // 12 buckets, oldest -> newest
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // fetchSavingsHistory returns full monthly buckets (incomes/expenses/investment),
  // so we reuse it here and read the investment series. Windowing is in-memory.
  useEffect(() => {
    let alive = true
    setLoading(true)
    fetchSavingsHistory(MAX_MONTHS)
      .then((h) => alive && setHistory(h))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [])

  // The window is the most recent N months.
  const windowed = useMemo(() => history.slice(Math.max(0, history.length - window)), [history, window])
  const stats = useMemo(() => investmentStats(windowed), [windowed])

  return (
    <div>
      <div className="page-head">
        <h2>Investment history</h2>
        <div className="seg">
          {WINDOWS.map((w) => (
            <button key={w} className={`seg-btn ${window === w ? 'active' : ''}`} onClick={() => setWindow(w)}>
              {w} mo
            </button>
          ))}
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="cards-row">
        <Stat label={`Total invested (${window} mo)`} value={stats.total} tone="pos" />
        <Stat label="Average / month" value={stats.average} tone="pos" />
        <Stat label="Best month" value={stats.max} tone="pos" />
        <Stat label="Active months" value={`${stats.activeMonths} / ${windowed.length}`} raw />
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3>Monthly investment</h3>
          <span className="muted small">{stats.activeMonths} of {windowed.length} months with investment</span>
        </div>
        {loading ? (
          <p className="muted">Loading…</p>
        ) : (
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={windowed} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2c3744" vertical={false} />
              <XAxis dataKey="label" stroke="#8b98a5" fontSize={12} />
              <YAxis stroke="#8b98a5" fontSize={12} tickFormatter={(v) => new Intl.NumberFormat('es-CL', { notation: 'compact' }).format(v)} />
              <Tooltip
                formatter={(v) => [formatMoney(v), 'Investment']}
                contentStyle={{ background: '#1a212b', border: '1px solid #2c3744', borderRadius: 8 }}
              />
              <Bar dataKey="investment" radius={[4, 4, 0, 0]} fill={BAR_COLOR} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}

function Stat({ label, value, tone, raw }) {
  return (
    <div className="card stat">
      <div className="muted small">{label}</div>
      <div className={`stat-value ${tone || ''}`}>{raw ? value : formatMoney(value)}</div>
    </div>
  )
}
