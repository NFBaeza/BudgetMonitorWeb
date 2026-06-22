// CSV / XLSX / XLS parsing via SheetJS — the Node equivalent of the desktop
// XLSXReader lib. Reads rows into objects and normalizes the columns into the
// { date, amount, category, description } shape that the importer expects.
//
// Bank exports vary; this detects common Spanish/English column names. If a
// specific bank's layout differs, add its header names to the maps below.
import xlsx from 'xlsx'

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

// "1.234.567" / "$ 12.300" / "-4.500" -> integer. CLP has no decimals.
function parseAmount(raw) {
  if (typeof raw === 'number') return Math.round(raw)
  const s = String(raw).replace(/[^\d-]/g, '')
  return s ? parseInt(s, 10) : 0
}

// Normalize a date cell to YYYY-MM-DD. Handles Date objects, ISO, and dd/mm/yyyy.
function parseDate(raw) {
  if (raw instanceof Date) return raw.toISOString().slice(0, 10)
  const s = String(raw).trim()
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (dmy) {
    const [, d, m, y] = dmy
    const year = y.length === 2 ? `20${y}` : y
    return `${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  return s.slice(0, 10) // assume already ISO-ish
}

export function parseTabular(buffer, accountName) {
  const wb = xlsx.read(buffer, { type: 'buffer', cellDates: true })
  const sheet = wb.Sheets[wb.SheetNames[0]]
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' })

  // Find the header row (first row that contains a recognizable date column).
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
