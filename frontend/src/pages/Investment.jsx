import { useEffect, useMemo, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { fetchSavingsHistory, investmentStats, formatMoney } from '../lib/reports'
import { chartTooltip, AXIS_STROKE, GRID_STROKE } from '../lib/chartStyles'
import { useI18n } from '../i18n/LanguageProvider'

const WINDOWS = [12, 9, 6, 3]
const MAX_MONTHS = 12
const BAR_COLOR = '#818cf8'

export default function Investment() {
  const { t } = useI18n()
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
        <h2>{t('investment.title')}</h2>
        <div className="seg">
          {WINDOWS.map((w) => (
            <button key={w} className={`seg-btn ${window === w ? 'active' : ''}`} onClick={() => setWindow(w)}>
              {t('investment.monthsAbbr', { count: w })}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="cards-row">
        <Stat label={t('investment.totalInvested', { count: window })} value={stats.total} tone="pos" />
        <Stat label={t('investment.avgPerMonth')} value={stats.average} tone="pos" />
        <Stat label={t('investment.bestMonth')} value={stats.max} tone="pos" />
        <Stat label={t('investment.activeMonths')} value={`${stats.activeMonths} / ${windowed.length}`} raw />
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3>{t('investment.monthlyInvestment')}</h3>
          <span className="muted small">{t('investment.monthsWithInvestment', { active: stats.activeMonths, total: windowed.length })}</span>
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
                formatter={(v) => [formatMoney(v), t('investment.tooltipLabel')]}
                {...chartTooltip}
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
