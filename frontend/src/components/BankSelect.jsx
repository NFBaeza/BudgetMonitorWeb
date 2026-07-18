import { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n/LanguageProvider'
import {
  bankOptions, bankLabel, bankValue, pdfSupported, pdfWarning, pdfWarningFor, addCustomBank,
} from '../lib/banks'

// A red warning triangle with a native tooltip, shown for banks whose PDF import
// isn't supported yet. A native `title` is used (not a CSS bubble) so it never
// clips inside the scrollable menu or the modal.
function WarnTriangle({ tip }) {
  return <span className="bank-warn" title={tip} role="img" aria-label={tip}>▲</span>
}

// Bank picker for the Accounts dialog: a dropdown of known Chilean banks (each
// flagging missing PDF-import support) plus an inline "add a bank" affordance.
// `value` / `onChange` speak the stored account.bank string (uppercase id/name).
export default function BankSelect({ value, usedValues = [], onChange }) {
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const wrapRef = useRef(null)
  const { t } = useI18n()

  const options = useMemo(() => bankOptions(usedValues), [usedValues])

  useEffect(() => {
    if (!open) return
    function onDoc(e) { if (wrapRef.current && !wrapRef.current.contains(e.target)) close() }
    function onKey(e) { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function close() { setOpen(false); setAdding(false); setDraft('') }
  function pick(v) { onChange(v); close() }
  function confirmAdd() {
    const v = addCustomBank(draft)
    if (v) pick(v); else close()
  }

  const selectedLabel = bankLabel(value)
  const warn = !!value && !pdfSupported(value)

  return (
    <div className="bank-select" ref={wrapRef}>
      <button
        type="button"
        className={`bank-trigger ${open ? 'open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={selectedLabel ? '' : 'muted'}>{selectedLabel || t('bankSelect.placeholder')}</span>
        <span className="bank-trigger-right">
          {warn && <WarnTriangle tip={pdfWarning(value)} />}
          <span className="bank-caret">▾</span>
        </span>
      </button>

      {open && (
        <div className="bank-menu" role="listbox">
          <button type="button" className="bank-option" onClick={() => pick('')}>
            <span className="muted">— {t('common.none')} —</span>
          </button>
          {options.map((o) => (
            <button
              type="button"
              key={o.value}
              role="option"
              aria-selected={o.value === bankValue(value)}
              className={`bank-option ${o.value === bankValue(value) ? 'sel' : ''}`}
              onClick={() => pick(o.value)}
            >
              <span>{o.name}</span>
              {!o.pdf && <WarnTriangle tip={pdfWarningFor(o.pdf, o.xlsx)} />}
            </button>
          ))}
          <div className="bank-add">
            {adding ? (
              <div className="row gap">
                <input
                  autoFocus
                  value={draft}
                  placeholder={t('bankSelect.newBankName')}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmAdd() } }}
                />
                <button type="button" className="btn small primary" onClick={confirmAdd}>{t('common.add')}</button>
              </div>
            ) : (
              <button type="button" className="bank-option add" onClick={() => setAdding(true)}>
                ＋ {t('bankSelect.addBank')}
              </button>
            )}
          </div>
        </div>
      )}

      {warn && <p className="bank-warn-text"><span className="bank-warn">▲</span> {pdfWarning(value)}</p>}
    </div>
  )
}
