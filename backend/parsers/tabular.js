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
// noise. Used by the Wise CSV parser below.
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
  const err = new Error(`No ${bank} ${accountType} tabular parser. Implemented: BICE/Estado/Santander/Wise debit, Chile debit+credit. Use a supported export or import the PDF.`)
  err.status = 422
  return err
}

// --- BICE (xlsx/csv "cartola provisoria" / últimos movimientos) -------------
// BICE's provisional export lists recent movements not yet on the official PDF
// cartola. Layout after a metadata preamble (account no., period, Resumen
// totals): a header row "Fecha | Categoría | Descripción | Monto" then movement
// rows until the first blank row. Columns (0-indexed): B=1 date ("17 jul 2026"),
// C=2 Categoría (the literal word "Cargos" = money out / "Abonos" = money in —
// this is the DIRECTION signal), D=3 description (carries the date/time/RUT/
// "Monto ..." noise we strip for display), E=4 Monto (always shown positive).
//
// We mirror the BICE PDF parser (parse_bice_debit in statement_extract.py): the
// Cargos/Abonos column, not the description wording, decides direction — so a
// received transfer books as income ('deposit') and a sent one as 'bank
// transfer', instead of trusting the classifier (whose deposit rule misses
// "TRANSFERENCIA DESDE ..."). The display description is cleaned with the SAME
// regexes as the PDF, and we emit no separate `original`, so a movement present
// in both files yields an identical original_description and dedups to one row
// (the importer freezes description -> original_description for BICE).

// Categories that mean money coming IN. On an "Abonos" row anything the
// description-only classifier read as an expense-type is a misread → 'deposit';
// 'refund' (devolución) is income too, so an incoming refund stays 'refund'.
const BICE_INCOME_CATEGORIES = new Set(['deposit', 'paycheck', 'investment', 'refund'])

function biceDirectionCategory(rawDesc, incoming) {
  const category = classify(rawDesc)
  if (incoming) return BICE_INCOME_CATEGORIES.has(category) ? category : 'deposit'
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

function cleanBiceDescription(desc) {
  let d = simplified(desc)
  for (const rx of [_BICE_TIME_RX, _BICE_DATE_RX, _BICE_BARE_TIME_RX, _BICE_BARE_DATE_RX,
    _BICE_RUT_RX, _BICE_OPNR_RX, _BICE_LONGID_RX, _BICE_MONTO_RX, _BICE_CONNECTOR_RX]) {
    d = d.replace(rx, '')
  }
  return d.replace(_BICE_DOUBLE_COMMA_RX, ', ').replace(/\s+/g, ' ').replace(_BICE_TRAIL_RX, '').trim()
}

const BICE_COL = { date: 1, dir: 2, desc: 3, amount: 4 }
// A movement row's Categoría cell is exactly "Cargos" or "Abonos". The summary
// labels ("Total abonos") don't match (anchored, and they sit in another column),
// so this cleanly marks the movements block and its end (first non-matching row).
const biceIsDir = (v) => /^\s*(cargos|abonos)\s*$/i.test(String(v))

function parseBice(grid, accountType, accountName) {
  if (accountType === 'credit') throw unsupported('BICE', 'credit')
  // Skip the metadata preamble + header row to the first Categoría=Cargos/Abonos
  // row, robust to however many header rows precede it.
  let row = 0
  while (row < grid.length && !biceIsDir(g(grid, row, BICE_COL.dir))) row++
  if (row >= grid.length) {
    const err = new Error('No BICE movements found (expected a Categoría column of "Cargos"/"Abonos"). Is this a BICE cartola/últimos-movimientos export?')
    err.status = 422
    throw err
  }
  const out = []
  for (; row < grid.length; row++) {
    const dirCell = g(grid, row, BICE_COL.dir)
    if (!biceIsDir(dirCell)) break // blank row / footer ends the movements table
    const incoming = /abono/i.test(String(dirCell))
    const rawDesc = simplified(g(grid, row, BICE_COL.desc))
    out.push({
      date: isoDate(g(grid, row, BICE_COL.date)),
      amount: clpToInt(g(grid, row, BICE_COL.amount)),
      category: biceDirectionCategory(rawDesc, incoming),
      description: cleanBiceDescription(rawDesc),
      account: accountName,
    })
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
