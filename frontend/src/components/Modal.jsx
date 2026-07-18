// Minimal modal used by the add/edit forms (the web equivalent of the Qt dialogs).
import { useI18n } from '../i18n/LanguageProvider'

export default function Modal({ title, onClose, children }) {
  const { t } = useI18n()
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal card" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="link" aria-label={t('common.close')} onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}
