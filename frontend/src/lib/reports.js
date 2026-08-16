// Port of the desktop MonthlyReportService (src/reportservices/monthlyreportservice.cpp).
//
// The desktop service runs many small SQL aggregations. On the web we fetch the
// month's transactions once (with their category + account joined) and compute the
// same numbers in memory. Amounts are stored as positive integers; the category
// TYPE (income/expense/investment/transfer) decides the sign — exactly as the
// desktop's getComputeTotals() does.

import { supabase } from '../supabaseClient'

// Account-type helpers. Types: debit | credit_national | credit_international |
// investment (plus legacy 'credit', treated as national). Only international
// credit cards are in USD; everything else is CLP.
export function isCreditType(type) {
  return typeof type === 'string' && type.startsWith('credit')
}
export function accountCurrency(type) {
  return type === 'credit_international' ? 'USD' : 'CLP'
}
// True for a transaction row on any credit-card account. Credit-card spend is
// reported separately (its own dashboard pie + the Credit-cards window), so it
// is kept out of the general totals/pies to avoid double counting.
function isCreditRow(row) {
  return isCreditType(row.accounts?.type)
}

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
    if (isCreditRow(row)) continue // credit cards are reported separately.
    const type = row.categories?.type ?? 'transfer'
    if (type === 'expense') t.expenses += row.amount
    else if (type === 'income') t.incomes += row.amount
    else if (type === 'investment') t.investment += row.amount
  }
  t.savings = t.incomes - t.expenses
  return t
}

// Sum expense amount grouped by category name (for the pie charts). Credit-card
// rows are excluded by default (the general pie is debit/cash only); pass
// { includeCredit: true } for a single card's own pie, where `transactions` has
// already been narrowed to that card.
export function expensesByCategory(transactions, { includeCredit = false } = {}) {
  const map = new Map()
  for (const row of transactions) {
    if (!includeCredit && isCreditRow(row)) continue
    if (row.categories?.type !== 'expense') continue
    const name = (row.categories?.name ?? 'uncategorized').toLowerCase()
    map.set(name, (map.get(name) ?? 0) + row.amount)
  }
  return Array.from(map, ([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
}

// Credit-card summaries: limit, used (this month), available.
// Port of getAllCreditSummaries(): per credit account, sum the month's spend.
export async function creditSummaries(date) {
  const { data: accounts, error: accErr } = await supabase
    .from('accounts')
    .select('id, name, type, limit')
    .in('type', ['credit', 'credit_national', 'credit_international'])
    .order('name')
  if (accErr) throw accErr

  const transactions = await fetchMonthTransactions(date)
  const usedByAccount = new Map()
  for (const row of transactions) {
    usedByAccount.set(row.account_id, (usedByAccount.get(row.account_id) ?? 0) + row.amount)
  }

  return (accounts ?? []).map((a) => {
    const used = usedByAccount.get(a.id) ?? 0
    const limit = a.limit ?? 0
    return {
      id: a.id,
      bankName: a.name,
      type: a.type,
      currency: accountCurrency(a.type),
      limit,
      used,
      available: limit - used,
    }
  })
}

// The credit-card accounts (id/name/type/currency/limit), no month math — for
// the Credit-cards window's card switcher.
export async function fetchCreditAccounts() {
  const { data, error } = await supabase
    .from('accounts')
    .select('id, name, type, limit')
    .in('type', ['credit', 'credit_national', 'credit_international'])
    .order('name')
  if (error) throw error
  return (data ?? []).map((a) => ({
    id: a.id, name: a.name, type: a.type, currency: accountCurrency(a.type), limit: a.limit ?? 0,
  }))
}

// Detail for ONE credit card, for the Credit-cards window. The usage bar
// (outstanding) and the next-6-payments table use the REAL current month and
// ignore `monthDate`; the pie + transaction list follow `monthDate`.
//  - outstanding   : the card's used amount = every cuota still to be billed,
//                    i.e. charges from the current month onward (this month +
//                    each expanded future installment).
//  - futurePayments: what falls due each of the next 6 months — only the cuotas
//                    dated in that month, so [0] is what's payable at the end of
//                    the current month.
// Charges (expense) add and refunds (income) subtract, but a 'card payment' is
// excluded from BOTH: it settles an EARLIER statement, whose cuotas are dated
// before this window and so were never counted here. Netting it in subtracted a
// payment against charges it never covered, understating usage and the month's
// bill by the payment's full amount.
export async function fetchCreditCardDetail(accountId, monthDate) {
  const now = new Date()
  const curStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const fmt = (d) => d.toISOString().slice(0, 10)
  const { start: selStart, end: selEnd } = monthRange(monthDate)
  const lower = selStart < fmt(curStart) ? selStart : fmt(curStart)

  const { data, error } = await supabase
    .from('money_transactions')
    // category_id/account_id feed the shared TransactionEditor's selects when a
    // row is edited straight from the Credit-cards table.
    .select('id, date, amount, description, category_id, account_id, categories ( name, type )')
    .eq('account_id', accountId)
    .gte('date', lower)
    .order('date', { ascending: false })
  if (error) throw error
  const rows = data ?? []

  const signed = (r) => {
    const t = r.categories?.type
    return t === 'income' || t === 'transfer' ? -r.amount : r.amount
  }
  const monthKey = (r) => String(r.date).slice(0, 7)
  const sumIn = (pred) => rows.filter(pred).reduce((a, r) => a + signed(r), 0)

  const isSettlement = (r) => r.categories?.type === 'transfer'

  const curKey = fmt(curStart).slice(0, 7)
  const outstanding = sumIn((r) => !isSettlement(r) && monthKey(r) >= curKey)

  const futurePayments = []
  for (let k = 0; k < 6; k++) {
    const d = new Date(now.getFullYear(), now.getMonth() + k, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    futurePayments.push({
      key,
      label: `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getFullYear()).slice(2)}`,
      amount: sumIn((r) => !isSettlement(r) && monthKey(r) === key),
    })
  }

  const monthTransactions = rows.filter((r) => {
    const d = String(r.date).slice(0, 10)
    return d >= selStart && d <= selEnd
  })
  const monthPie = expensesByCategory(monthTransactions, { includeCredit: true })

  return { outstanding, futurePayments, monthTransactions, monthPie }
}

// Money formatting. CLP keeps the desktop's "$1.234" style; USD (international
// cards) renders as "US$1,234" so dollar amounts are unmistakable in reports.
export function formatMoney(n, currency = 'CLP') {
  if (currency === 'USD') {
    return 'US$' + new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n || 0)
  }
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
    .select('date, amount, categories ( type ), accounts ( type )')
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
    if (isCreditRow(row)) continue // credit cards are reported separately.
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
