// Month navigation (◀ June 2026 ▶), the web equivalent of monthselectordialog.
export default function MonthPicker({ date, onChange }) {
  const label = date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const shift = (delta) => onChange(new Date(date.getFullYear(), date.getMonth() + delta, 1))
  return (
    <div className="month-picker">
      <button className="btn small" onClick={() => shift(-1)}>◀</button>
      <span className="month-label">{label}</span>
      <button className="btn small" onClick={() => shift(1)}>▶</button>
    </div>
  )
}
