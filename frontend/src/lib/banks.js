// Mini reference "database" of Chilean banks offered in the Accounts dialog's
// bank picker.
//
//  - `id`   is the lowercase key the statement parsers are keyed on (backend
//           parsers/tabular.js BANK_PARSERS + parsers/statement_extract.py
//           PARSERS). It is what gets stored on account.bank (uppercased), so
//           Import.jsx can lowercase it back to the parser key. DO NOT rename an
//           id without also renaming its parser key, or import breaks.
//  - `name` is the human label shown in the UI.
//  - `pdf` / `xlsx` flag which statement formats have a dedicated parser today,
//           so the picker can warn when a bank's PDF import isn't supported yet.
//
// The four fully-supported banks come first; the rest are common Chilean banks
// with no built-in parser yet (they still import via the generic CSV/XLSX
// header-detecting fallback, but never from PDF).
export const CHILEAN_BANKS = [
  { id: 'chile',         name: 'Banco de Chile',      pdf: true,  xlsx: true },
  { id: 'santander',     name: 'Banco Santander',     pdf: true,  xlsx: true },
  { id: 'estado',        name: 'BancoEstado',         pdf: true,  xlsx: true },
  { id: 'bice',          name: 'Banco BICE',          pdf: true,  xlsx: true },
  { id: 'wise',          name: 'Wise',                pdf: false, xlsx: true },
  { id: 'bci',           name: 'Banco BCI',           pdf: false, xlsx: false },
  { id: 'scotiabank',    name: 'Scotiabank Chile',    pdf: false, xlsx: false },
  { id: 'itau',          name: 'Itaú Chile',          pdf: false, xlsx: false },
  { id: 'falabella',     name: 'Banco Falabella',     pdf: false, xlsx: false },
  { id: 'ripley',        name: 'Banco Ripley',        pdf: false, xlsx: false },
  { id: 'security',      name: 'Banco Security',       pdf: false, xlsx: false },
  { id: 'consorcio',     name: 'Banco Consorcio',     pdf: false, xlsx: false },
  { id: 'internacional', name: 'Banco Internacional', pdf: false, xlsx: false },
  { id: 'btg',           name: 'Banco BTG Pactual',   pdf: false, xlsx: false },
  { id: 'hsbc',          name: 'HSBC Bank Chile',     pdf: false, xlsx: false },
  { id: 'coopeuch',      name: 'Coopeuch',            pdf: false, xlsx: false },
]

// Custom banks the user adds from the picker persist here so they reappear on
// this browser without needing a server table. (A bank set on any account also
// resurfaces via the `usedValues` union in bankOptions, covering other devices.)
const STORAGE_KEY = 'bm.customBanks'

const BY_VALUE = new Map(CHILEAN_BANKS.map((b) => [b.id.toUpperCase(), b]))

// The value stored on account.bank for a bank id/name: uppercased, since the
// parsers key on the lowercase form and Import.jsx lowercases it back.
export function bankValue(idOrName) {
  return String(idOrName || '').trim().toUpperCase()
}

// Curated bank metadata for a stored account.bank value, or null if custom.
export function bankMeta(value) {
  return BY_VALUE.get(bankValue(value)) || null
}

export function getCustomBanks() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(arr) ? arr.filter((b) => b && b.value) : []
  } catch {
    return []
  }
}

// Persist a user-typed bank name and return its stored value. No-op (still
// returns the value) if it duplicates a curated or already-saved bank.
export function addCustomBank(name) {
  const clean = String(name || '').trim()
  if (!clean) return ''
  const value = clean.toUpperCase()
  const knownCurated = CHILEAN_BANKS.some(
    (b) => b.id.toUpperCase() === value || b.name.toUpperCase() === value
  )
  const custom = getCustomBanks()
  if (!knownCurated && !custom.some((b) => b.value === value)) {
    custom.push({ value, name: clean })
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(custom)) } catch { /* ignore quota */ }
  }
  return value
}

// Human label for a stored account.bank value: curated banks show their pretty
// name; custom banks show the saved name; anything else shows the raw value.
export function bankLabel(value) {
  if (!value) return ''
  const meta = bankMeta(value)
  if (meta) return meta.name
  const custom = getCustomBanks().find((b) => b.value === bankValue(value))
  return custom ? custom.name : String(value)
}

// True if the bank has a built-in PDF parser. Custom/unknown banks -> false.
export function pdfSupported(value) {
  const meta = bankMeta(value)
  return meta ? meta.pdf : false
}

// Warning shown for a bank whose PDF import isn't supported (null if it is).
export function pdfWarningFor(pdf, xlsx) {
  if (pdf) return null
  return xlsx
    ? "Importing from PDF isn't supported for this bank — import its CSV/XLSX export instead."
    : "Importing from PDF isn't supported for this bank yet. A CSV/XLSX export may still work via generic detection."
}

export function pdfWarning(value) {
  const meta = bankMeta(value)
  return pdfWarningFor(meta ? meta.pdf : false, meta ? meta.xlsx : false)
}

// Options for the picker: curated banks first, then any custom or
// already-in-use bank not already covered. `usedValues` are account.bank
// strings currently on the user's accounts, so a bank set on any account shows
// up even on a fresh browser with an empty localStorage.
export function bankOptions(usedValues = []) {
  const opts = CHILEAN_BANKS.map((b) => ({
    value: b.id.toUpperCase(), name: b.name, pdf: b.pdf, xlsx: b.xlsx,
  }))
  const seen = new Set(opts.map((o) => o.value))
  const extra = [
    ...getCustomBanks(),
    ...usedValues.map((v) => ({ value: bankValue(v), name: bankLabel(v) })),
  ]
  for (const e of extra) {
    if (!e.value || seen.has(e.value)) continue
    seen.add(e.value)
    opts.push({ value: e.value, name: e.name, pdf: false, xlsx: false })
  }
  return opts
}
