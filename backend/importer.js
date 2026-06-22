// Port of DatabaseWorker::bulkImportTransactions (src/database/databaseworker.cpp).
// Resolves category/account names to ids (creating them if missing), inserts each
// transaction, and skips duplicates via the unique_transaction constraint.
//
// All DB access goes through a per-request supabase client scoped to the user's
// access token, so RLS enforces user ownership automatically.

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
    const { data: found } = await supabase
      .from('categories').select('id').eq('name', name).maybeSingle()
    let id = found?.id
    if (!id) {
      // Same default as the desktop: 'abonos' => income, else expense.
      const type = name.toLowerCase() === 'abonos' ? 'income' : 'expense'
      const { data, error } = await supabase
        .from('categories').insert({ user_id: userId, name, type }).select('id').single()
      if (error) throw error
      id = data.id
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
    const row = {
      user_id: userId,
      date: t.date,
      amount: t.amount,
      category_id: categoryId,
      account_id: accountId,
      description: t.description,
      original_description: t.description,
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
