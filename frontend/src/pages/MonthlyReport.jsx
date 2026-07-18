import { useEffect, useState } from 'react'
import MonthPicker from '../components/MonthPicker'
import { useI18n } from '../i18n/LanguageProvider'
import {
  fetchMonthTransactions,
  computeTotals,
  expensesByCategory,
  formatMoney,
} from '../lib/reports'

// Monthly report — web port of the desktop MonthReport widget
// (src/widgets/monthreportwidget.cpp). Unlike the desktop, which shows each
// category as a % of total EXPENSES, this lists each expense category as a
// % of total INCOME, sorted greatest to lowest.
export default function MonthlyReport() {
  const { t, tCat } = useI18n()
  const [date, setDate] = useState(() => new Date())
  const [totals, setTotals] = useState({ incomes: 0, expenses: 0, savings: 0 })
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchMonthTransactions(date)
      .then((txs) => {
        if (!alive) return
        setTotals(computeTotals(txs))
        setRows(expensesByCategory(txs)) // [{ name, value }] sorted desc by value
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [date])

  const income = totals.incomes
  const pctOfIncome = (v) => (income > 0 ? (v * 100) / income : 0)
  const fmtPct = (p) => `${p.toFixed(1)}%`

  return (
    <div>
      <div className="page-head">
        <h2>{t('nav.report')}</h2>
        <MonthPicker date={date} onChange={setDate} />
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="cards-row">
        <Stat label={t('report.income')} value={totals.incomes} tone="pos" />
        <Stat label={t('report.expenses')} value={totals.expenses} tone="neg" />
        <Stat label={t('report.savings')} value={totals.savings} tone={totals.savings >= 0 ? 'pos' : 'neg'} />
      </div>

      <div className="card">
        <h3>{t('report.expensesPercentOfIncome')}</h3>
        {loading ? (
          <p className="muted">{t('common.loading')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('report.noExpenses')}</p>
        ) : income === 0 ? (
          <p className="muted">{t('report.noIncome')}</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>{t('report.category')}</th><th className="right">{t('report.amount')}</th><th className="right">{t('report.percentOfIncome')}</th><th style={{ width: '30%' }}></th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const pct = pctOfIncome(r.value)
                return (
                  <tr key={r.name}>
                    <td>{tCat(r.name)}</td>
                    <td className="right">{formatMoney(r.value)}</td>
                    <td className="right">{fmtPct(pct)}</td>
                    <td>
                      <div className="bar">
                        <div className="bar-fill" style={{ width: `${Math.min(100, pct)}%`, background: pct > 100 ? '#ef4444' : '#4f8cff' }} />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>{t('report.totalExpenses')}</strong></td>
                <td className="right"><strong>{formatMoney(totals.expenses)}</strong></td>
                <td className="right"><strong>{fmtPct(pctOfIncome(totals.expenses))}</strong></td>
                <td></td>
              </tr>
            </tfoot>
          </table>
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
