// Port of DatabaseWorker::bulkImportTransactions (src/database/databaseworker.cpp).
// Resolves category/account names to ids (creating them if missing), inserts each
// transaction, and skips duplicates via the unique_transaction constraint.
//
// All DB access goes through a per-request supabase client scoped to the user's
// access token, so RLS enforces user ownership automatically.

// Map a classifier category name to its accounting TYPE, which drives the
// income/expense/investment math in the reports. Anything not listed is an
// expense (the safe default). All category names are English (see the
// classifiers); incoming money is 'deposit' / 'paycheck' / 'refund' (a refund
// is money coming back to you — e.g. a devolución).
//
// Only a credit-card payment is a 'transfer' (money moving between your own
// products — debit pays off the card), so it stays out of the expense totals.
// A 'bank transfer' (money sent to someone) and 'withdraw cash' are real
// expenses.
const INCOME_CATEGORIES = new Set(['paycheck', 'deposit', 'refund'])
const INVESTMENT_CATEGORIES = new Set(['investment'])
const TRANSFER_CATEGORIES = new Set(['card payment'])

function categoryType(name) {
  const n = name.trim().toLowerCase()
  if (INCOME_CATEGORIES.has(n)) return 'income'
  if (INVESTMENT_CATEGORIES.has(n)) return 'investment'
  if (TRANSFER_CATEGORIES.has(n)) return 'transfer'
  return 'expense'
}

export async function bulkImport(supabase, userId, transactions) {
  if (!transactions.length) {
    const err = new Error('No transactions to import')
    err.status = 400
    throw err
  }

  const categoryCache = new Map()
  const accountCache = new Map()

  async function resolveCategory(name) {
    if (categoryCache.has(name)) return categoryCache.get(name)
    const wantType = categoryType(name)
    const { data: found } = await supabase
      .from('categories').select('id, type').eq('name', name).maybeSingle()
    let id = found?.id
    if (!id) {
      const { data, error } = await supabase
        .from('categories').insert({ user_id: userId, name, type: wantType }).select('id').single()
      if (error) throw error
      id = data.id
    } else if (wantType !== 'expense' && found.type !== wantType) {
      // A canonical income/investment/transfer category whose stored type drifted
      // (e.g. an old import created 'deposit' as an expense) — correct it, so the
      // reports count it right. Only ever *upgrade* away from 'expense'; never
      // downgrade, so a user's own income-typed category is left untouched.
      const { error } = await supabase.from('categories').update({ type: wantType }).eq('id', id)
      if (error) throw error
    }
    categoryCache.set(name, id)
    return id
  }

  async function resolveAccount(name) {
    if (accountCache.has(name)) return accountCache.get(name)
    const { data: found } = await supabase
      .from('accounts').select('id').eq('name', name).maybeSingle()
    let id = found?.id
    if (!id) {
      // Desktop inserts a bare account (defaults to debit per schema default path).
      const { data, error } = await supabase
        .from('accounts').insert({ user_id: userId, name, type: 'debit' }).select('id').single()
      if (error) throw error
      id = data.id
    }
    accountCache.set(name, id)
    return id
  }

  let inserted = 0
  let skipped = 0
  for (const t of transactions) {
    const categoryId = await resolveCategory(t.category)
    const accountId = await resolveAccount(t.account)
    // `description` is the purified display text (the raw line after the regex
    // cleaners) and is what the user edits. `original_description` is that same
    // purified text, captured once here as a frozen dedup anchor: it does NOT
    // change when the user later edits `description`. Most parsers (BICE
    // included) emit no separate `t.original`, so it defaults to the purified
    // `description`; BancoEstado/Wise instead supply a canonicalized
    // `t.original` to dedup across their own statement layouts.
    const originalDescription = t.original ?? t.description

    // Dedup guard: date + amount + account + original_description — values that
    // virtually never change for a given movement. Because original_description
    // is frozen at import and independent of the editable `description`,
    // re-importing the same statement collapses to one row even after the
    // display text was edited. category is deliberately NOT part of the key, so
    // the user can recategorize a row without a re-import duplicating it. (The
    // DB unique constraint remains a backstop for the 23505 path below.)
    const { data: existing } = await supabase
      .from('money_transactions')
      .select('id')
      .eq('date', t.date)
      .eq('amount', t.amount)
      .eq('account_id', accountId)
      .eq('original_description', originalDescription)
      .limit(1)
    if (existing && existing.length) { skipped++; continue }

    const row = {
      user_id: userId,
      date: t.date,
      amount: t.amount,
      category_id: categoryId,
      account_id: accountId,
      description: t.description,
      original_description: originalDescription,
    }
    const { error } = await supabase.from('money_transactions').insert(row)
    if (error) {
      // 23505 = unique_violation -> duplicate, skip (matches desktop behavior).
      if (error.code === '23505') { skipped++; continue }
      throw error
    }
    inserted++
  }
  return { inserted, skipped }
}
