// Recharts styling wired to the app's CSS theme variables so charts stay
// legible in both light and dark mode. Recharts accepts inline styles, and
// `var(--x)` resolves at paint time, so these follow the active theme.

// Spread onto <Tooltip {...chartTooltip} /> — panel background, themed border
// and text (Recharts' defaults are dark-on-white, unreadable on a dark panel).
export const chartTooltip = {
  contentStyle: {
    background: 'var(--panel)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    color: 'var(--text)',
    boxShadow: '0 6px 20px rgba(0, 0, 0, 0.25)',
  },
  labelStyle: { color: 'var(--muted)', marginBottom: 4 },
  itemStyle: { color: 'var(--text)' },
}

// Axis line/label and grid colors for cartesian charts.
export const AXIS_STROKE = 'var(--muted)'
export const GRID_STROKE = 'var(--border)'
