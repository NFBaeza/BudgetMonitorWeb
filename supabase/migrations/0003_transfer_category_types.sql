-- Correct the accounting type of transfer-like categories.
--
-- Only a credit-card payment is a transfer (debit pays off the card — money
-- moving between your own products), so it must stay out of the expense totals
-- and pies. "bank transfer" (money sent to someone) and "withdraw cash" are
-- real expenses. New imports already use these types (backend/importer.js
-- categoryType()); this fixes rows created before the change.
--
-- Idempotent — safe to run once in the Supabase SQL editor.

update categories set type = 'transfer' where lower(name) = 'card payment';
update categories set type = 'expense'  where lower(name) in ('bank transfer', 'withdraw cash');
