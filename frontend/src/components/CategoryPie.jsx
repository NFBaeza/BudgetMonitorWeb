// Spend-by-category pie, shared by the Dashboard and Credit-cards views (both
// previously carried their own identical copy, and their own COLORS list).
// `currency` controls tooltip formatting (CLP vs USD). Category names are
// translated for display (legend/label/tooltip); the slice colors are
// index-based, so translating the name doesn't shuffle them.
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { formatMoney } from '../lib/reports'
import { chartTooltip } from '../lib/chartStyles'
import { useI18n } from '../i18n/LanguageProvider'

const COLORS = [
  '#4f8cff', '#34d399', '#f59e0b', '#ef4444', '#a78bfa', '#ec4899', '#14b8a6', '#f97316',
  '#facc15', '#38bdf8', '#a3e635', '#fb7185', '#818cf8', '#e879f9', '#2dd4bf', '#f472b6',
]

export default function CategoryPie({ data, currency = 'CLP', height = 420, radius = 150 }) {
  const { tCat } = useI18n()
  const tdata = data.map((d) => ({ ...d, name: tCat(d.name) }))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <PieChart>
        <Pie data={tdata} dataKey="value" nameKey="name" outerRadius={radius} label>
          {tdata.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
        </Pie>
        <Tooltip formatter={(v) => formatMoney(v, currency)} {...chartTooltip} />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  )
}
