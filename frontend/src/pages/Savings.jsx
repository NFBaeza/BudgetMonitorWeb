import { useEffect, useMemo, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, CartesianGrid } from 'recharts'
import { fetchSavingsHistory, savingsStats, formatMoney } from '../lib/reports'

const WINDOWS = [12, 9, 6, 3]
const MAX_MONTHS = 12

export default function Savings() {
  const [window, setWindow] = useState(12)
  const [history, setHistory] = useState([]) // 12 buckets, oldest -> newest
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Fetch the full 12 months once; windowing is done in memory (no refetch).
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
  const stats = useMemo(() => savingsStats(windowed), [windowed])

  return (
    <div>
      <div className="page-head">
        <h2>Savings history</h2>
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
        <Stat label="Max savings" value={stats.max} tone="pos" />
        <Stat label="Min savings (≥ 0)" value={stats.min} />
        <Stat label="Average / month" value={stats.average} tone={stats.average >= 0 ? 'pos' : 'neg'} />
        <Stat label={`Total saved (${window} mo)`} value={stats.total} tone="pos" />
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3>Monthly savings</h3>
          <span className="muted small">Savings ratio: {stats.ratio.toFixed(1)}%</span>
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
                formatter={(v) => [formatMoney(v), 'Savings']}
                contentStyle={{ background: '#1a212b', border: '1px solid #2c3744', borderRadius: 8 }}
              />
              <Bar dataKey="savings" radius={[4, 4, 0, 0]}>
                {windowed.map((b, i) => (
                  <Cell key={i} fill={b.savings >= 0 ? '#34d399' : '#ef4444'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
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
