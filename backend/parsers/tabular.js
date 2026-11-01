// CSV / XLSX / XLS parsing via SheetJS — the Node equivalent of the desktop
// XLSXReader lib (NFBaeza/XLSXReader). Each Chilean bank exports a different,
// position-based layout, so we dispatch per bank to a faithful port of that
// bank's reader. Unknown banks fall back to the generic header-detecting
// parser at the bottom.
//
// All parsers normalize to the { date, amount, category, description, account }
// shape the importer expects: date = "YYYY-MM-DD", amount = positive integer
// CLP, category from classifier.js (the XLSXReader classifier).
import xlsx from 'xlsx'
import { classify } from './classifier.js'

// --- cell / value helpers ---------------------------------------------------

// Read the first worksheet as a 0-indexed array-of-arrays grid. Empty cells
// become '' so blank-cell checks behave like the desktop's isNull() tests.
function gridFromBuffer(buffer) {
  const wb = xlsx.read(buffer, { type: 'buffer', cellDates: true })
  const sheet = wb.Sheets[wb.SheetNames[0]]
  return xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: true })
}

const g = (grid, r, c) => (grid[r] && grid[r][c] !== undefined ? grid[r][c] : '')
const isBlank = (v) => v === '' || v === null || v === undefined
const pad = (n) => String(n).padStart(2, '0')

// Qt QString::simplified(): trim + collapse every internal whitespace run to a
// single space. Mirrors statement_extract.py's simplified() so text cleaned here
// matches the PDF parser byte-for-byte (see parseBice's dedup note).
const simplified = (s) => String(s ?? '').trim().replace(/\s+/g, ' ')

// Canonical dedup key: a case/accent/punctuation-insensitive form of the
// display description, stored in original_description so re-imports dedup on
// date+amount+account+original_description regardless of casing/punctuation
// noise. Used by the Wise CSV parser below, and by the BICE credit parser to
// match header labels regardless of accents/symbols ("Categoría", "Monto $").
function canonicalKey(display) {
  return String(display || '')
    .toUpperCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip accents (combining marks)
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const SP_MONTHS = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, oct: 10, nov: 11, dic: 12 }
const EN_MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const monthNum = (name) => {
  const k = String(name).slice(0, 3).toLowerCase()
  return SP_MONTHS[k] || EN_MONTHS[k] || 0
}

// CLP integer from a number or a string like "$ 12.300" / "-4.500" / "12345".
function clpToInt(v) {
  if (isBlank(v)) return 0
  if (typeof v === 'number') return Math.round(Math.abs(v))
  let s = String(v)
  if (s.includes('$')) s = s.split('$').pop()
  s = s.replace(/[^\d-]/g, '') // strip thousands dots, $, spaces
  const n = parseInt(s, 10)
  return Number.isFinite(n) ? Math.abs(n) : 0
}

// True when a Monto cell reads as money OUT-of-sign (negative): a real negative
// number, a leading "-", or an accounting "(1.234)" parenthesized value. Used by
// the BICE credit parser to tell an abono (shown negative, like the summary's
// "Total Abonos -111.799") from a cargo, since clpToInt() has already dropped the
// sign by taking the absolute value.
function isNegativeAmount(v) {
  if (typeof v === 'number') return v < 0
  const s = String(v ?? '')
  return s.includes('-') || /^\s*\(.*\)\s*$/.test(s)
}

// Normalize a date cell/string to "YYYY-MM-DD". Handles Date objects, ISO,
// dd/mm/yyyy, and "dd <mon> yyyy" / "dd/MMM/yyyy" (Spanish or English month).
function isoDate(v) {
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
  const s = String(v || '').trim()
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`
  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${pad(m[2])}-${pad(m[1])}` }
  m = s.match(/(\d{1,2})[/\s]+([A-Za-zñÑáéíóú]{3,})\.?[/\s]+(\d{4})/)
  if (m) { const mon = monthNum(m[2]); if (mon) return `${m[3]}-${pad(mon)}-${pad(m[1])}` }
  return ''
}

// QDate::addMonths semantics: advance whole months, clamp day to month length.
function addMonthsIso(year, month, day, n) {
  const total = (month - 1) + n
  const ny = year + Math.floor(total / 12)
  const nm = ((total % 12) + 12) % 12 + 1
  const dim = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  return `${ny}-${pad(nm)}-${pad(Math.min(day, dim))}`
}

function unsupported(bank, accountType) {
  const err = new Error(`No ${bank} ${accountType} tabular parser. Implemented: BICE debit+credit (national), Estado/Santander/Wise debit, Chile debit+credit. Use a supported export or import the PDF.`)
  err.status = 422
  return err
}

// --- BICE debit (xlsx/csv cartola, official or provisional) ------------------
// Both exports open with a metadata preamble (account no., period, Resumen
// totals), then a header row and movement rows until the first blank row. The
// provisional one (recent movements not yet on the official cartola) has
// "Fecha | Categoría | Descripción | Monto"; the official one adds "Nº operación"
// before Descripción, so columns are found by header label, never by position.
// Monto is always shown positive; the description carries the date/time/RUT/
// "Monto ..." noise we strip for display.
//
// Categoría holds the literal word "Cargos" = money out / "Abonos" = money in,
// but the official cartola prints "Cargos" on every row, money in included, so a
// description opening with "Abono" means incoming whatever the column says.
//
// We mirror the BICE PDF parser (parse_bice_debit in statement_extract.py): that
// direction, not the description wording alone, decides the category — so a
// received transfer books as income ('deposit') and a sent one as 'bank
// transfer', instead of trusting the classifier (whose deposit rule misses
// "TRANSFERENCIA DESDE ..."). The display description is cleaned with the SAME
// regexes as the PDF, and `original` is its spacing-free key (biceDedupKey), so a
// movement present in more than one file dedups to one row.

// Categories that mean money coming IN. On an "Abonos" row anything the
// description-only classifier read as an expense-type is a misread → 'deposit';
// 'refund' (devolución) is income too, so an incoming refund stays 'refund'.
const BICE_INCOME_CATEGORIES = new Set(['deposit', 'paycheck', 'investment', 'refund'])

function biceDirectionCategory(rawDesc, incoming) {
  const category = classify(rawDesc)
  if (incoming) return BICE_INCOME_CATEGORIES.has(category) ? category : 'deposit'
  // A transfer's text names the receiving bank, so merchant rules fire on noise
  // ("Cuenta Vista de Mercado Pago" -> retail). Only Fintual changes what it is.
  if (_BICE_TRANSFER_RX.test(rawDesc)) return category === 'investment' ? category : 'bank transfer'
  // Outgoing (Cargos): a classifier income read is a misread — never let a
  // money-out row count as income.
  if (category === 'deposit' || category === 'paycheck' || category === 'refund') return 'bank transfer'
  return category
}

// clean_description port (statement_extract.py), applied in the same order so
// the display text matches the PDF exactly and keeps PDF<->XLSX dedup working.
// Global flags: .replace() ignores lastIndex, so reusing these constants is safe.
const _BICE_TIME_RX = /\ba\s*las\s*\d{1,2}:\d{2}(?::\d{2})?\s*hrs?\.?/gi
const _BICE_DATE_RX = /\bel\s*(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/gi
const _BICE_BARE_TIME_RX = /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*hrs?\.?)?/gi
const _BICE_BARE_DATE_RX = /\b(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/g
const _BICE_RUT_RX = /\b(?:Rut\s+)?\d{1,2}\.\d{3}\.\d{3}-[\dkK]\b/gi
const _BICE_OPNR_RX = /\b(?:Nro\.?\s*Oper\.?|boleta\s*N\.?)\s*\d+/gi
const _BICE_LONGID_RX = /\b\d{10,}\b/g
const _BICE_MONTO_RX = /,?\s*monto\s*\$?\s*[\d.,]*\.?/gi
const _BICE_CONNECTOR_RX = /,?\s*\b(?:a\s*las|el|hrs?\.?|via\s+internet)\b/gi
const _BICE_DOUBLE_COMMA_RX = /\s*,\s*,+\s*/g
const _BICE_TRAIL_RX = /[\s,.;:]+$/
// Ports of the same-named regexes in statement_extract.py, which explain them.
const _BICE_ABONO_RX = /^abono\b/i
const _BICE_TRANSFER_RX = /^Transferencia\s+de\b.*?desde\s*Banco\s*BICE\s*a\s+(?<recipient>.+?)\s*Rut\s+\d/i
const _BICE_CHANNEL_RX = /,?\s*a\s+trav[eé]s\s+del\s+canal\s*digital\b.*$/i
const _BICE_ORIGINATOR_RX = /\boriginador\s+Rut:?\s*[\d.]+-[\dkK]\s+Nombre:\s*/i
const _BICE_NREF_RX = /\(N\.?\s*Ref:?\s*\d*\)\.?/i

function cleanBiceDescription(desc) {
  let d = simplified(desc)
  const transfer = d.match(_BICE_TRANSFER_RX)
  if (transfer) return `Transferencia a ${transfer.groups.recipient}`
  for (const rx of [_BICE_CHANNEL_RX, _BICE_ORIGINATOR_RX, _BICE_NREF_RX,
    _BICE_TIME_RX, _BICE_DATE_RX, _BICE_BARE_TIME_RX, _BICE_BARE_DATE_RX,
    _BICE_RUT_RX, _BICE_OPNR_RX, _BICE_LONGID_RX, _BICE_MONTO_RX, _BICE_CONNECTOR_RX]) {
    d = d.replace(rx, '')
  }
  return d.replace(_BICE_DOUBLE_COMMA_RX, ', ').replace(/\s+/g, ' ').replace(_BICE_TRAIL_RX, '').trim()
}

// The same movement reads "Karen Dembowski" in the provisional export and
// "KarenDembowski" in the official one, so spacing can't be part of the key.
const biceDedupKey = (display) => canonicalKey(display).replace(/ /g, '')

// Header labels, canonicalKey-normalized.
const BICE_DEBIT_LABELS = { date: 'FECHA', dir: 'CATEGORIA', desc: 'DESCRIPCION', amount: 'MONTO' }
// A movement row's Categoría cell is exactly "Cargos" or "Abonos". The summary
// labels ("Total abonos") don't match (anchored, and they sit in another column),
// so this cleanly marks the movements block and its end (first non-matching row).
const biceIsDir = (v) => /^\s*(cargos|abonos)\s*$/i.test(String(v))

function parseBice(grid, accountType, accountName) {
  if (accountType === 'credit') return parseBiceCredit(grid, accountName)
  const found = findBiceHeader(grid, BICE_DEBIT_LABELS)
  if (!found || found.col.dir === -1) {
    const err = new Error('No BICE movements found (expected a "Fecha | Categoría | Descripción | Monto" header). Is this a BICE cartola/últimos-movimientos export?')
    err.status = 422
    throw err
  }
  const { header, col } = found

  const out = []
  for (let row = header + 1; row < grid.length; row++) {
    const dirCell = g(grid, row, col.dir)
    if (!biceIsDir(dirCell)) break // blank row / footer ends the movements table
    const rawDesc = simplified(g(grid, row, col.desc))
    const incoming = /abono/i.test(String(dirCell)) || _BICE_ABONO_RX.test(rawDesc)
    const description = cleanBiceDescription(rawDesc)
    out.push({
      date: isoDate(g(grid, row, col.date)),
      amount: clpToInt(g(grid, row, col.amount)),
      category: biceDirectionCategory(rawDesc, incoming),
      description,
      original: biceDedupKey(description),
      account: accountName,
    })
  }
  return out
}

// --- BICE credit — national card ("Movimientos Nacionales de Tarjeta de
// Crédito") --------------------------------------------------------------------
// A different export from the debit cartola: BANCO BICE header, then a Resumen
// with "Total Abonos" (negative) / "Total Cargos", then a movements table with
// header row "Fecha | Categoría | Detalle | … | Cuotas | Monto $" and rows until
// a blank row or the "* Movimientos sujetos a confirmación …" footer.
//
// Columns are resolved from the header row's own labels rather than fixed
// offsets, because this export can't be addressed by Excel column letter: its
// sheet range starts at B3, and sheet_to_json() lays each row out relative to
// that origin, so grid index 0 is column B, not A. (The debit cartola ranges
// from A1, which is why BICE_COL above can hardcode offsets.) Label lookup is
// accent/punctuation-insensitive via canonicalKey since the file ships
// "Categoria" unaccented and the amount header as "Monto $"; it also absorbs
// the empty spacer columns BICE leaves between Detalle and Cuotas.
//
// Direction: unlike debit there is no per-row Cargos/Abonos column. A charge
// (cargo) is a positive Monto; a payment/refund/reversal (abono) is shown
// negative, matching the summary's negative "Total Abonos". Per the user's
// budgeting model a credit-card abono is NEVER income — that money isn't yours,
// it's paying the card down — so every abono books as 'card payment', which
// importer.js types as a *transfer* (excluded from both income and expense).
// Only debit distinguishes deposit/refund vs expense. (If a real export ever
// shows abonos as positive, add a Detalle-keyword fallback here.)
//
// Category: BICE ships a Spanish "Categoría" column, but the whole app keys
// income/expense math on the shared classifier's English category names, and
// every other parser classifies from the description. We do the same (classify
// the raw Detalle) so the taxonomy and reports stay consistent instead of
// spawning parallel Spanish categories all typed as generic 'expense'.
//
// Cuotas: an installment purchase ("0 de 6") is projected into one row per
// remaining installment, each a month apart from the Fecha. BICE's Monto on
// such a row is the purchase TOTAL, so each projected row bills Monto/total —
// unlike the Banco de Chile credit export, which already states the per-cuota
// amount and is therefore repeated as-is by that parser. Each projected row is
// tagged "(n/total)" in its description so an installment is identifiable
// wherever it surfaces.
//
// The Cuotas COLUMN decides that plan wherever it states one. It doesn't
// always: a pending ("*") row was seen carrying a "00-06 CUOTA" tag in its
// Detalle while its Cuotas cell still read "1 de 1", BICE apparently not having
// confirmed the plan yet. So when the column says "1 de 1" the Detalle's own tag
// is consulted as the fallback — it is the only plan BICE gives for those rows.
// The column always wins where it says anything real; the tag only fills a gap.

// Header labels, canonicalKey-normalized. Categoría is deliberately absent — we
// classify from Detalle (see above), so it's never read.
const BICE_CREDIT_LABELS = { date: 'FECHA', desc: 'DETALLE', cuotas: 'CUOTAS', amount: 'MONTO' }

// Locate a movements header row and map each label to its column index. Anchors
// on an exact "Fecha" cell: the Resumen block above carries an "Inicio periodo"
// date but no such header, so this can't latch onto it. Returns null when no row
// carries a Fecha plus the description/amount pair every parser needs; any other
// label may be missing (-1), which for credit's Cuotas just disables installment
// expansion.
function findBiceHeader(grid, labels) {
  for (let r = 0; r < grid.length; r++) {
    const cells = (grid[r] || []).map(canonicalKey)
    if (!cells.includes(labels.date)) continue
    const col = {}
    for (const [name, label] of Object.entries(labels)) col[name] = cells.indexOf(label)
    if (col.desc !== -1 && col.amount !== -1) return { header: r, col }
  }
  return null
}

// "X de Y" -> {current, total}; null when the cell isn't an installment marker.
const _BICE_CUOTA_RX = /(\d+)\s*de\s*(\d+)/i
function parseBiceCuotas(v) {
  const m = String(v ?? '').match(_BICE_CUOTA_RX)
  return m ? { current: parseInt(m[1], 10), total: parseInt(m[2], 10) } : null
}

// The installment plan for a movement. The Cuotas column wins whenever it names
// a real plan; a bare "1 de 1" is treated as "BICE hasn't said", so the Detalle's
// own "NN-NN CUOTA" tag (same current-total ordering) fills in. Falls back to the
// column's own value so a row with neither still bills once.
function biceCuotaPlan(cuotasCell, rawDesc) {
  const fromColumn = parseBiceCuotas(cuotasCell)
  if (fromColumn && fromColumn.total > 1) return fromColumn
  const m = String(rawDesc ?? '').match(_BICE_CREDIT_CUOTA_TAG_RX)
  return m ? { current: parseInt(m[1], 10), total: parseInt(m[2], 10) } : fromColumn
}

// Display cleaners for the credit Detalle: drop the leading "*" pending marker,
// the "NN-NN CUOTA" installment tag, and the near-universal trailing "COMPRAS".
// The tag goes because it describes the SOURCE row, not the installment each
// projected row stands for, and it drifts month to month; parseBiceCredit puts
// back a normalized "(n/total)" per projected cuota instead.
// We classify the RAW Detalle (before this), where merchant rules
// outrank the generic /compra/ rule, so the "COMPRAS" suffix never shadows a
// real category and only unmatched rows fall through to 'purchase'.
const _BICE_CREDIT_PENDING_RX = /^\*+\s*/
// Captures current/total so biceCuotaPlan() can read the plan off the same tag
// this strips for display.
const _BICE_CREDIT_CUOTA_TAG_RX = /\s*\b(\d{2})-(\d{2})\s*cuota\b/i
const _BICE_CREDIT_COMPRAS_RX = /\s*\bcompras\b\.?\s*$/i
function cleanBiceCreditDescription(desc) {
  let d = simplified(desc)
    .replace(_BICE_CREDIT_PENDING_RX, '')
    .replace(_BICE_CREDIT_CUOTA_TAG_RX, '')
    .replace(_BICE_CREDIT_COMPRAS_RX, '')
  return d.replace(/\s+/g, ' ').replace(_BICE_TRAIL_RX, '').trim()
}

function parseBiceCredit(grid, accountName) {
  const found = findBiceHeader(grid, BICE_CREDIT_LABELS)
  if (!found) {
    const err = new Error('No BICE credit movements found (expected a "Fecha | Categoría | Detalle | Cuotas | Monto" header). Is this a BICE "Movimientos Nacionales de Tarjeta de Crédito" export?')
    err.status = 422
    throw err
  }
  const { header, col } = found

  const out = []
  for (let row = header + 1; row < grid.length; row++) {
    const date = isoDate(g(grid, row, col.date))
    if (!date) break // blank row or the "* Movimientos sujetos …" footer ends the table
    const rawMonto = g(grid, row, col.amount)
    const amount = clpToInt(rawMonto)
    const rawDesc = simplified(g(grid, row, col.desc))
    const description = cleanBiceCreditDescription(rawDesc)

    if (isNegativeAmount(rawMonto)) {
      // Abono (payment/refund/reversal) -> transfer, never income. Never expanded.
      out.push({ date, amount, category: 'card payment', description, account: accountName })
      continue
    }

    // Cargo (charge) -> expense. Expand installment plans into future months.
    const category = classify(rawDesc)
    const plan = biceCuotaPlan(g(grid, row, col.cuotas), rawDesc)
    if (plan && plan.total > 1 && plan.current < plan.total) {
      const [by, bm, bd] = date.split('-').map(Number)
      // Monto on an installment row is the purchase TOTAL, not the monthly
      // cuota, so each installment bills amount/total. The integer-CLP remainder
      // rides on the earliest cuotas, and the split is keyed to each cuota's
      // ABSOLUTE index in the plan (not its position in this projection), so a
      // given installment carries the same value no matter which statement
      // projected it — the importer dedups on amount, and a drifting split
      // would re-insert the same cuota instead of collapsing it.
      const each = Math.floor(amount / plan.total)
      const extra = amount - each * plan.total
      for (let n = plan.current; n < plan.total; n++) {
        out.push({
          date: addMonthsIso(by, bm, bd, n - plan.current),
          amount: each + (n < extra ? 1 : 0),
          category,
          // Each projected row says which installment it is, so a bare
          // "MP MERCADO LIBRE 3.489" in a future month is readable on its own.
          // Numbered 1-based off the ABSOLUTE index for the same reason the
          // amount split is: cuota 4 reads "(4/6)" whichever statement projected
          // it, so it dedups against itself rather than doubling up.
          description: `${description} (${n + 1}/${plan.total})`,
          account: accountName,
        })
      }
    } else {
      // Single charge — also the fallback for a nonsensical plan (current >=
      // total), where projecting nothing would silently drop a real movement.
      out.push({ date, amount, category, description, account: accountName })
    }
  }
  return out
}

// --- Chile (xls) ------------------------------------------------------------
// Port of XLSXReader chileBank.cpp. Debit: year on row 13 (0-indexed),
// movements from row 26 until "SALDO FINAL". Credit: from row 18, with cuota
// (installment) expansion.
function parseChile(grid, accountType, accountName) {
  const out = []
  if (accountType === 'credit') {
    for (let row = 18; row < grid.length; row++) {
      const dateCell = g(grid, row, 2)
      if (isBlank(dateCell) || String(dateCell).trim() === '') break
      const description = String(g(grid, row, 3)).trim()
      const amount = clpToInt(g(grid, row, 7))
      const base = { date: isoDate(dateCell), amount, category: classify(description), description, account: accountName }

      const cuota = String(g(grid, row, 6)).trim()
      if (cuota && cuota !== '01/01' && cuota.includes('/')) {
        const [curS, totS] = cuota.split('/')
        const tot = parseInt(totS, 10)
        let cur = parseInt(curS, 10)
        if (cur === 0) continue // desktop skips the whole row in this case
        const [by, bm, bd] = base.date.split('-').map(Number)
        cur++
        for (; cur <= tot; cur++) {
          out.push({ ...base, date: by ? addMonthsIso(by, bm, bd, cur - 1) : base.date })
        }
      }
      out.push(base)
    }
    return out
  }

  // debit
  let year = ''
  for (let row = 13; row < grid.length; row++) {
    if (row === 13) { year = String(g(grid, row, 4)).split('/')[2]; year = (year || '').trim() }
    if (row <= 25) continue
    const c2 = String(g(grid, row, 2)).trim()
    if (c2 === 'SALDO FINAL') break
    if (isBlank(g(grid, row, 1)) && !c2) continue

    const description = c2
    const isTransferTo = /TRASPASO A:/i.test(description)
    const isTransferFrom = /TRASPASO DE:/i.test(description)
    const date = isoDate(`${String(g(grid, row, 1)).trim()}/${year}`)

    let amount, category
    if (isBlank(g(grid, row, 4))) {          // cargo col empty -> abono (incoming)
      amount = clpToInt(g(grid, row, 5))
      category = isTransferFrom ? 'deposit' : classify(description)
    } else {                                 // cargo (outgoing)
      amount = clpToInt(g(grid, row, 4))
      category = isTransferTo ? 'bank transfer' : classify(description)
    }
    out.push({ date, amount, category, description, account: accountName })
  }
  return out
}

// --- BancoEstado (xlsx) -----------------------------------------------------
// Port of XLSXReader estadoBank.cpp. Year on row 6, movements from row 20.
function parseEstado(grid, accountType, accountName) {
  if (accountType === 'credit') throw unsupported('Estado', 'credit')
  const year = String(g(grid, 5, 3)).split('/')[2]?.split(' ')[0]?.trim() || '' // read(6,4)
  const out = []
  for (let row = 20; ; row++) {
    const r0 = row - 1
    if (r0 >= grid.length) break
    const monthCell = String(g(grid, r0, 0)).trim() // read(row,1)
    if (monthCell === '') break

    const description = String(g(grid, r0, 2)).trim() // read(row,3)
    const date = isoDate(`${monthCell}/${year}`)      // "dd/MMM/yyyy"
    const isTef = /TEF/.test(description)

    let amount, category
    if (isBlank(g(grid, r0, 3))) {            // read(row,4) empty -> read(row,5)
      amount = clpToInt(g(grid, r0, 4))
      category = isTef ? 'bank transfer' : classify(description)
    } else {
      amount = clpToInt(g(grid, r0, 3))
      category = isTef ? 'deposit' : classify(description)
    }
    out.push({ date, amount, category, description, account: accountName })
  }
  return out
}

// --- Santander (xlsx) -------------------------------------------------------
// Port of XLSXReader santanderBank.cpp. Two layouts: "Banco Santander" cartola
// (data from row 22) vs provisional export (data from row 4).
function parseSantander(grid, accountType, accountName) {
  if (accountType === 'credit') throw unsupported('Santander', 'credit')
  const cartola = String(g(grid, 0, 0)) === 'Banco Santander' // read(1,1)
  let year = ''
  let startRow
  if (cartola) {
    const ym = String(g(grid, 0, 4)).match(/(\d{1,4})/) // read(1,5)
    year = ym ? ym[1] : ''
    startRow = 22
  } else {
    year = String(g(grid, 3, 0)).split('-')[2] || '' // read(4,1)
    startRow = 4
  }

  const out = []
  for (let row = startRow; ; row++) {
    const r0 = row - 1
    if (r0 >= grid.length) break
    if (String(g(grid, r0, 0)).trim() === '') break // read(row,1) empty

    let date, description, amount
    if (cartola) {
      date = isoDate(`${String(g(grid, r0, 0))}/${year}`) // read(row,1)
      description = String(g(grid, r0, 2))                // read(row,3)
      amount = clpToInt(isBlank(g(grid, r0, 4)) ? g(grid, r0, 5) : g(grid, r0, 4)) // read(row,5|6)
    } else {
      date = isoDate(g(grid, r0, 0))       // read(row,1)
      description = String(g(grid, r0, 1)) // read(row,2)
      amount = clpToInt(isBlank(g(grid, r0, 2)) ? g(grid, r0, 3) : g(grid, r0, 2)) // read(row,3|4)
    }
    const category = classify(description)
    description = description.replace(/\d{10}|\d{9}[Kk]/g, '').trim() // strip RUT-like ids
    out.push({ date, amount, category, description, account: accountName })
  }
  return out
}

// --- Wise (csv) -------------------------------------------------------------
// Port of XLSXReader wiseBank.cpp, extended for the multi-currency Wise export.
// Wise holds several balances (EUR/USD/CLP…); we keep only rows whose *target*
// currency is CLP, which captures every Chilean-merchant spend regardless of the
// balance that funded it (Wise books the merchant amount in CLP).
//
// INCOME vs EXPENSE comes straight from Wise's Direction column: IN = money in,
// OUT = money out (NEUTRAL rows are internal balance/jar conversions — neither).
// Direction is authoritative here; the Category "title" only names the row.
//
// Reports derive income/expense from the *category's TYPE*, and categoryType()
// (importer.js) only maps 'deposit'/'paycheck' to income — a name like "money
// added" or "trips" stays an expense-typed category. So an incoming row MUST be
// booked as 'deposit' to actually count as income; an outgoing row keeps our
// classifier (falling back to Wise's own title so it's never "others").
// The header row drops naturally — its currency column isn't CLP.
const WISE = { direction: 2, date: 3, sourceName: 9, targetName: 12, amount: 13, currency: 14, category: 19 }

function parseWise(grid, accountType, accountName) {
  if (accountType === 'credit') throw unsupported('Wise', 'credit')
  const out = []
  for (let row = 0; row < grid.length; row++) {
    if (String(g(grid, row, WISE.currency)).trim() !== 'CLP') continue
    const direction = String(g(grid, row, WISE.direction)).trim().toUpperCase()
    if (direction !== 'IN' && direction !== 'OUT') continue // NEUTRAL = internal conversion
    const amount = clpToInt(g(grid, row, WISE.amount))
    if (amount === 0) continue                              // authorisation checks carry no amount
    const incoming = direction === 'IN'
    // Counterparty: merchant is in the target for a spend, in the source for
    // money coming in (a payer or the refunding merchant).
    const description = String(g(grid, row, incoming ? WISE.sourceName : WISE.targetName)).replace(/"/g, '').trim()
    const title = String(g(grid, row, WISE.category)).trim().toLowerCase()
    const category = incoming ? 'deposit' : wiseExpenseCategory(description, title)
    out.push({ date: isoDate(g(grid, row, WISE.date)), amount, category, description, original: canonicalKey(description), account: accountName })
  }
  return out
}

// Outgoing (expense) category: our classifier first, fall back to Wise's own
// title when unsure so it's never "others", and never let it read as income.
function wiseExpenseCategory(description, title) {
  let category = classify(description)
  if (category === 'others' && title) category = title
  if (category === 'deposit' || category === 'paycheck') category = 'bank transfer'
  return category
}

const BANK_PARSERS = {
  bice: parseBice,
  chile: parseChile,
  estado: parseEstado,
  santander: parseSantander,
  wise: parseWise,
}

export function parseTabular(buffer, { bank, accountType, accountName }) {
  const key = String(bank || '').toLowerCase()
  // accountType is debit | credit_national | credit_international | investment;
  // the per-bank parsers only branch on credit vs debit, so collapse the
  // credit_* variants to 'credit'.
  const raw = String(accountType || 'debit').toLowerCase()
  const type = raw.startsWith('credit') ? 'credit' : raw
  const parser = BANK_PARSERS[key]
  if (parser) {
    const grid = gridFromBuffer(buffer)
    return parser(grid, type, accountName)
  }
  // Unknown bank: fall back to generic header detection.
  return parseGeneric(buffer, accountName)
}

// --- Generic fallback (original header-detecting parser) --------------------
const COLS = {
  date: ['date', 'fecha', 'fecha transaccion', 'fecha movimiento'],
  amount: ['amount', 'monto', 'valor', 'cargo', 'importe', 'monto (clp)'],
  description: ['description', 'descripcion', 'descripción', 'glosa', 'detalle', 'comercio'],
  category: ['category', 'categoria', 'categoría', 'rubro', 'tipo'],
}

function findKey(headerRow, candidates) {
  const lower = headerRow.map((h) => String(h).trim().toLowerCase())
  for (const c of candidates) {
    const i = lower.indexOf(c)
    if (i !== -1) return i
  }
  return -1
}

function parseAmount(raw) {
  if (typeof raw === 'number') return Math.round(raw)
  const s = String(raw).replace(/[^\d-]/g, '')
  return s ? parseInt(s, 10) : 0
}

function parseDate(raw) {
  if (raw instanceof Date) return raw.toISOString().slice(0, 10)
  const s = String(raw).trim()
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (dmy) {
    const [, d, m, y] = dmy
    const year = y.length === 2 ? `20${y}` : y
    return `${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  return s.slice(0, 10)
}

function parseGeneric(buffer, accountName) {
  const wb = xlsx.read(buffer, { type: 'buffer', cellDates: true })
  const sheet = wb.Sheets[wb.SheetNames[0]]
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' })

  let headerIdx = -1
  let idx = {}
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const di = findKey(rows[i], COLS.date)
    if (di !== -1) {
      headerIdx = i
      idx = {
        date: di,
        amount: findKey(rows[i], COLS.amount),
        description: findKey(rows[i], COLS.description),
        category: findKey(rows[i], COLS.category),
      }
      break
    }
  }
  if (headerIdx === -1) {
    throw new Error('Could not find a header row with a date column. Check the file or extend COLS in parsers/tabular.js.')
  }

  const out = []
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((c) => c === '' || c == null)) continue
    const date = parseDate(r[idx.date])
    if (!date || idx.amount === -1) continue
    const amount = parseAmount(r[idx.amount])
    if (!amount) continue
    out.push({
      date,
      amount,
      category: idx.category !== -1 ? String(r[idx.category]).trim() || 'uncategorized' : 'uncategorized',
      description: idx.description !== -1 ? String(r[idx.description]).trim() : '',
      account: accountName,
    })
  }
  return out
}
