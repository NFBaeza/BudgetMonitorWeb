import { useEffect, useMemo, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, CartesianGrid } from 'recharts'
import { fetchSavingsHistory, savingsStats, formatMoney } from '../lib/reports'
import { chartTooltip, AXIS_STROKE, GRID_STROKE } from '../lib/chartStyles'
import { useI18n } from '../i18n/LanguageProvider'

const WINDOWS = [12, 9, 6, 3]
const MAX_MONTHS = 12

export default function Savings() {
  const { t } = useI18n()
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
        <h2>{t('savings.title')}</h2>
        <div className="seg">
          {WINDOWS.map((w) => (
            <button key={w} className={`seg-btn ${window === w ? 'active' : ''}`} onClick={() => setWindow(w)}>
              {t('savings.monthsAbbr', { count: w })}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="cards-row">
        <Stat label={t('savings.maxSavings')} value={stats.max} tone="pos" />
        <Stat label={t('savings.minSavings')} value={stats.min} />
        <Stat label={t('savings.avgPerMonth')} value={stats.average} tone={stats.average >= 0 ? 'pos' : 'neg'} />
        <Stat label={t('savings.totalSaved', { count: window })} value={stats.total} tone="pos" />
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3>{t('savings.monthlySavings')}</h3>
          <span className="muted small">{t('savings.savingsRatio', { ratio: stats.ratio.toFixed(1) })}</span>
        </div>
        {loading ? (
          <p className="muted">{t('common.loading')}</p>
        ) : (
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={windowed} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
              <XAxis dataKey="label" stroke={AXIS_STROKE} fontSize={12} />
              <YAxis stroke={AXIS_STROKE} fontSize={12} tickFormatter={(v) => new Intl.NumberFormat('es-CL', { notation: 'compact' }).format(v)} />
              <Tooltip
                formatter={(v) => [formatMoney(v), t('savings.tooltipLabel')]}
                {...chartTooltip}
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
