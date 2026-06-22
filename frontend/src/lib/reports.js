// Port of the desktop MonthlyReportService (src/reportservices/monthlyreportservice.cpp).
//
// The desktop service runs many small SQL aggregations. On the web we fetch the
// month's transactions once (with their category + account joined) and compute the
// same numbers in memory. Amounts are stored as positive integers; the category
// TYPE (income/expense/investment/transfer) decides the sign — exactly as the
// desktop's getComputeTotals() does.

import { supabase } from '../supabaseClient'

// First/last day of the month for a given Date, as 'YYYY-MM-DD' strings.
export function monthRange(date) {
  const y = date.getFullYear()
  const m = date.getMonth() // 0-based
  const first = new Date(y, m, 1)
  const last = new Date(y, m + 1, 0)
  const fmt = (d) => d.toISOString().slice(0, 10)
  return { start: fmt(first), end: fmt(last) }
}

// Fetch all transactions for the month with embedded category + account.
// RLS guarantees we only get the current user's rows.
export async function fetchMonthTransactions(date) {
  const { start, end } = monthRange(date)
  const { data, error } = await supabase
    .from('money_transactions')
    .select(
      'id, date, amount, description, original_description, category_id, account_id,' +
        ' categories ( name, type ), accounts ( name, type, limit )'
    )
    .gte('date', start)
    .lte('date', `${end}T23:59:59`)
    .order('date', { ascending: false })
  if (error) throw error
  return data ?? []
}

// Totals across the month: { incomes, expenses, investment, savings }.
// Mirrors getComputeTotals(): savings = incomes - expenses.
export function computeTotals(transactions) {
  const t = { incomes: 0, expenses: 0, investment: 0, savings: 0 }
  for (const row of transactions) {
    const type = row.categories?.type ?? 'transfer'
    if (type === 'expense') t.expenses += row.amount
    else if (type === 'income') t.incomes += row.amount
    else if (type === 'investment') t.investment += row.amount
  }
  t.savings = t.incomes - t.expenses
  return t
}

// Sum amount grouped by category name (for the expense pie chart).
// getAmountByCategory() in the desktop app, filtered to expenses here.
export function expensesByCategory(transactions) {
  const map = new Map()
  for (const row of transactions) {
    if (row.categories?.type !== 'expense') continue
    const name = (row.categories?.name ?? 'uncategorized').toLowerCase()
    map.set(name, (map.get(name) ?? 0) + row.amount)
  }
  return Array.from(map, ([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
}

// Credit-card summaries: limit, used (this month), available.
// Port of getAllCreditSummaries(): per credit account, sum the month's spend.
export async function creditSummaries(date) {
  const { start, end } = monthRange(date)
  const { data: accounts, error: accErr } = await supabase
    .from('accounts')
    .select('id, name, limit')
    .eq('type', 'credit')
  if (accErr) throw accErr

  const transactions = await fetchMonthTransactions(date)
  const usedByAccount = new Map()
  for (const row of transactions) {
    usedByAccount.set(row.account_id, (usedByAccount.get(row.account_id) ?? 0) + row.amount)
  }

  return (accounts ?? []).map((a) => {
    const used = usedByAccount.get(a.id) ?? 0
    const limit = a.limit ?? 0
    return { bankName: a.name, limit, used, available: limit - used }
  })
}

// Chilean-peso style formatting (integer amounts, no decimals) to match the desktop.
export function formatMoney(n) {
  return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n || 0)
}

// Savings history — web port of the desktop SavingView (widgets/savingwidget.cpp).
// Fetches the last `monthsBack` months in ONE query and buckets transactions by
// month, computing per-month savings = incomes - expenses (same as computeTotals).
// Returns buckets ordered OLDEST -> NEWEST, with empty months filled as zero.
export async function fetchSavingsHistory(monthsBack = 12) {
  const now = new Date()
  const startDate = new Date(now.getFullYear(), now.getMonth() - (monthsBack - 1), 1)
  const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  const fmt = (d) => d.toISOString().slice(0, 10)

  const { data, error } = await supabase
    .from('money_transactions')
    .select('date, amount, categories ( type )')
    .gte('date', fmt(startDate))
    .lte('date', `${fmt(endDate)}T23:59:59`)
  if (error) throw error

  // Pre-create one bucket per month so gaps show as zero.
  const buckets = []
  const byKey = new Map()
  for (let k = monthsBack - 1; k >= 0; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const b = {
      month: d,
      key,
      label: `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getFullYear()).slice(2)}`,
      incomes: 0,
      expenses: 0,
      investment: 0,
      savings: 0,
    }
    buckets.push(b)
    byKey.set(key, b)
  }

  for (const row of data ?? []) {
    const key = String(row.date).slice(0, 7) // 'YYYY-MM' — string slice avoids TZ drift
    const b = byKey.get(key)
    if (!b) continue
    const type = row.categories?.type ?? 'transfer'
    if (type === 'income') b.incomes += row.amount
    else if (type === 'expense') b.expenses += row.amount
    else if (type === 'investment') b.investment += row.amount
  }
  for (const b of buckets) b.savings = b.incomes - b.expenses
  return buckets
}

// Window stats over a set of month buckets (3/6/9/12). Mirrors SavingView::updateSummary:
//  - max  : highest monthly savings (clamped to 0 if all negative)
//  - min  : lowest monthly savings AMONG months with savings >= 0 (0 if none)
//  - average / total / savings ratio over the window
export function savingsStats(buckets) {
  if (!buckets.length) return { total: 0, average: 0, max: 0, min: 0, investment: 0, ratio: 0 }
  const savings = buckets.map((b) => b.savings) // each = income - expense (investment excluded)
  // Sum of every month's (income - expense); shown as 0 when negative.
  const rawTotal = savings.reduce((a, b) => a + b, 0) // real sum, used for average/ratio
  const total = Math.max(0, rawTotal)
  const incomes = buckets.reduce((a, b) => a + b.incomes, 0)
  const investment = buckets.reduce((a, b) => a + b.investment, 0)
  const max = Math.max(0, ...savings)
  const nonNeg = savings.filter((s) => s >= 0)
  const min = nonNeg.length ? Math.min(...nonNeg) : 0
  const ratio = incomes !== 0 ? (rawTotal / Math.abs(incomes)) * 100 : 0
  return { total, average: rawTotal / buckets.length, max, min, investment, ratio }
}

// Window stats over the investment series of a set of month buckets (3/6/9/12).
// Investment amounts are sums of positive transaction amounts, so there is no
// non-negative filtering as in savingsStats.
//  - total        : sum invested across the window
//  - average      : total / months in the window
//  - max          : highest single-month investment
//  - activeMonths : count of months with any investment
export function investmentStats(buckets) {
  if (!buckets.length) return { total: 0, average: 0, max: 0, activeMonths: 0 }
  const inv = buckets.map((b) => b.investment)
  const total = inv.reduce((a, b) => a + b, 0)
  const max = Math.max(0, ...inv)
  const activeMonths = inv.filter((v) => v > 0).length
  return { total, average: total / buckets.length, max, activeMonths }
}
