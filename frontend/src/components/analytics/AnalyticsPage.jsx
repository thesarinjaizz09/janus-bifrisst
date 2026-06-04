// janus/frontend/src/components/analytics/AnalyticsPage.jsx
// Comprehensive analytics dashboard — CESC Salkia 33/11kV Digital Twin
// Tabs: Overview | Transformers | Buses & Lines | Feeders | Power Quality
import { useState, useEffect } from 'react'
import { useGridStore } from '../../store/gridStore'
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine,
  RadarChart, Radar, PolarGrid, PolarAngleAxis,
  ComposedChart,
  CartesianGrid, Legend,
} from 'recharts'

// ─────────────────────────────────────────────────────────────────────────────
// Design tokens
// ─────────────────────────────────────────────────────────────────────────────
const TEAL   = '#00c9a7'
const AMBER  = '#f5a623'
const RED    = '#e74c3c'
const BLUE   = '#3a86ff'
const PURPLE = '#9b59b6'
const PINK   = '#ff6b9d'

// ─────────────────────────────────────────────────────────────────────────────
// Shared micro-components
// ─────────────────────────────────────────────────────────────────────────────

/** Generic tooltip used across all Recharts */
const TT = ({ active, payload, unit = '' }) => {
  if (!active || !payload?.length) return null
  return (
    <div style={{
      background: 'var(--bg-3)', border: '1px solid var(--border-1)',
      borderRadius: 6, padding: '6px 10px',
      fontFamily: 'var(--font-mono)', fontSize: 11,
    }}>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color || 'var(--text-0)' }}>
          {p.name}: {typeof p.value === 'number' ? p.value.toFixed(3) : p.value}{unit}
        </div>
      ))}
    </div>
  )
}

/** Thin chart card wrapper */
const ChartCard = ({ title, sub, children, height = 140, style = {} }) => (
  <div className="chart-card" style={{ flexShrink: 0, ...style }}>
    <div className="chart-hd">
      <span className="chart-title">{title}</span>
      <span className="chart-sub">{sub}</span>
    </div>
    <div className="chart-body" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  </div>
)

/** Generic section heading with optional badge */
const SectionHd = ({ title, badge, badgeClass = '' }) => (
  <div className="section-hd">
    <span className="section-title">{title}</span>
    {badge != null && <span className={`section-badge ${badgeClass}`}>{badge}</span>}
  </div>
)

/** Loading bar */
function LBar({ pct }) {
  const cls = pct > 100 ? 'crit' : pct > 85 ? 'warn' : pct > 70 ? 'warn' : 'ok'
  return (
    <div className="lbar" style={{ flex: 1 }}>
      <div className={`lbar-fill ${cls}`} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
    </div>
  )
}

/** Status pill */
const Pill = ({ v, mapping }) => {
  const cls = mapping?.[v] ?? (
    v === 'ok' || v === 'closed' || v === 'on' ? 'ok'
    : v === 'warning' || v === 'warn' ? 'warn'
    : v === 'critical' || v === 'overload' || v === 'off' || v === 'open' ? 'crit'
    : 'info'
  )
  return <span className={`pill ${cls}`}>{String(v ?? '').toUpperCase()}</span>
}

// Status colour helper
function sc(status) {
  if (!status) return 'ok'
  if (status === 'critical' || status === 'overload') return 'crit'
  if (status === 'warning' || status === 'warn') return 'warn'
  if (status === 'isolated') return 'info'
  return 'ok'
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab navigation
// ─────────────────────────────────────────────────────────────────────────────
const TABS = [
  { id: 'overview',     label: '⚡ Overview'         },
  { id: 'transformers', label: '🔧 Transformers'     },
  { id: 'buses_lines',  label: '🔌 Buses & Lines'    },
  { id: 'feeders',      label: '🗂 Feeders'           },
  { id: 'power_quality',label: '📈 Power Quality'    },
]

function TabBar({ active, onChange }) {
  return (
    <div style={{
      display: 'flex', gap: 2, padding: '0 16px 0',
      borderBottom: '1px solid var(--border-1)',
      background: 'var(--bg-2)', flexShrink: 0,
    }}>
      {TABS.map(t => (
        <button key={t.id} onClick={() => onChange(t.id)} style={{
          padding: '10px 16px', border: 'none', background: 'none',
          cursor: 'pointer', fontSize: 12, fontWeight: 500,
          color: active === t.id ? 'var(--teal)' : 'var(--text-1)',
          borderBottom: active === t.id ? '2px solid var(--teal)' : '2px solid transparent',
          marginBottom: -1, transition: 'all .15s',
        }}>{t.label}</button>
      ))}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// KPI strip  (shared across tabs)
// ─────────────────────────────────────────────────────────────────────────────
function KpiStrip({ grid, buses, lines, trafos, alerts }) {
  const freqOk  = Math.abs((grid.frequency_hz ?? 50) - 50) <= 0.2
  const lossOk  = (grid.loss_pct ?? 0) <= 12
  const vmMinOk = (grid.vm_min_pu ?? 1) >= 0.94
  const pfOk    = (grid.power_factor ?? 0) >= 0.88
  const lineOk  = (grid.max_line_loading_pct ?? 0) <= 85
  const trafoOk = (grid.max_trafo_loading_pct ?? 0) <= 85
  const convOk  = grid.converged !== false
  const alertCrit = alerts.filter(a => a.severity === 'critical').length

  const kpis = [
    { lbl: 'Total load',   val: `${(grid.total_load_mw ?? 0).toFixed(2)}`, unit: 'MW',  trend: 'Peak 13.5 MW rated', ok: true },
    { lbl: 'Frequency',    val: `${(grid.frequency_hz ?? 50).toFixed(3)}`, unit: 'Hz',  trend: `ROCOF ${((grid.rocof_hz_per_s ?? 0)*1000).toFixed(1)} mHz/s`, ok: freqOk },
    { lbl: 'T&D Loss',     val: `${(grid.loss_pct ?? 0).toFixed(2)}`,      unit: '%',   trend: 'WBERC target 9%',   ok: lossOk },
    { lbl: 'Power Factor', val: `${(grid.power_factor ?? 0).toFixed(3)}`,  unit: '',    trend: 'Target ≥ 0.90',      ok: pfOk },
    { lbl: 'Min voltage',  val: `${(grid.vm_min_pu ?? 1).toFixed(4)}`,     unit: 'pu',  trend: 'Limit 0.94 pu',     ok: vmMinOk },
    { lbl: 'Max voltage',  val: `${(grid.vm_max_pu ?? 1).toFixed(4)}`,     unit: 'pu',  trend: 'Limit 1.06 pu',     ok: (grid.vm_max_pu ?? 1) <= 1.06 },
    { lbl: 'Max line',     val: `${(grid.max_line_loading_pct ?? 0).toFixed(1)}`, unit: '%', trend: 'Thermal 100%',  ok: lineOk },
    { lbl: 'Max trafo',    val: `${(grid.max_trafo_loading_pct ?? 0).toFixed(1)}`, unit: '%', trend: '2×20 MVA inst', ok: trafoOk },
    { lbl: 'Solver',       val: convOk ? 'Conv.' : 'Non-conv', unit: '', trend: 'Newton-Raphson', ok: convOk },
    { lbl: 'Crit alerts',  val: String(alertCrit), unit: '', trend: `${alerts.length} total`, ok: alertCrit === 0 },
  ]

  return (
    <div style={{
      display: 'flex', gap: 8, padding: '10px 16px',
      overflowX: 'auto', flexShrink: 0, background: 'var(--bg-2)',
      borderBottom: '1px solid var(--border-1)',
    }}>
      {kpis.map(k => (
        <div key={k.lbl} className="stat-card" style={{ minWidth: 110, flex: '0 0 auto' }}>
          <div className="stat-lbl">{k.lbl}</div>
          <div className={`stat-val ${k.ok ? 'ok' : 'warn'}`}>
            {k.val}<span>{k.unit}</span>
          </div>
          <div className={`stat-trend ${k.ok ? '' : 'warn'}`}>{k.trend}</div>
        </div>
      ))}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ── TAB 1: OVERVIEW ──────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
function OverviewTab({ grid, buses, lines, trafos, feeders, alerts }) {
  const loadHist = useGridStore(s => s.getLoadHistory())
  const freqHist = useGridStore(s => s.getFreqHistory())

  // Voltage profile (11kV buses)
  const voltData = buses
    .filter(b => Math.abs(b.vn_kv - 11.0) < 0.5)
    .map((b, i) => ({
      name: b.name.replace('_11kV','').replace('_head','').substring(0, 12),
      vm: parseFloat((b.vm_pu ?? 1).toFixed(4)),
    }))

  // Loss trend from history
  const lossData = loadHist.map((d, i) => ({ t: i, loss: d.loss }))

  // Line loading distribution
  const buckets = [0, 0, 0, 0, 0, 0]
  lines.forEach(l => {
    const v = l.loading_pct ?? 0
    if (v < 50) buckets[0]++
    else if (v < 65) buckets[1]++
    else if (v < 75) buckets[2]++
    else if (v < 85) buckets[3]++
    else if (v < 95) buckets[4]++
    else buckets[5]++
  })
  const lineDistData = [
    { name: '<50%',  count: buckets[0], fill: TEAL },
    { name: '50-65', count: buckets[1], fill: TEAL },
    { name: '65-75', count: buckets[2], fill: TEAL },
    { name: '75-85', count: buckets[3], fill: AMBER },
    { name: '85-95', count: buckets[4], fill: AMBER },
    { name: '>95%',  count: buckets[5], fill: RED },
  ]

  // Power flow summary (Sankey-style bar)
  const totalGen  = grid.total_gen_mw  ?? 0
  const totalLoad = grid.total_load_mw ?? 0
  const totalLoss = grid.total_loss_mw ?? 0
  const denomMw = Math.max(totalGen, totalLoad + totalLoss, 0.001)
  const loadPct = Math.max(0, Math.min(100, (totalLoad / denomMw) * 100))
  const lossPct = Math.max(0, Math.min(100 - loadPct, (totalLoss / denomMw) * 100))

  // T1 vs T2 loading history (estimate from snapshots)
  const history = useGridStore(s => s.history)
  const trafoHist = history.map((snap, i) => {
    const ts = snap.trafos ?? []
    const t1 = ts.find(t => t.name?.includes('T1'))
    const t2 = ts.find(t => t.name?.includes('T2'))
    return { t: i, t1: t1?.loading_pct ?? 0, t2: t2?.loading_pct ?? 0 }
  })

  return (
    <div style={{ display: 'flex', flex: 1, overflow: 'hidden', gap: 0 }}>
      {/* Main charts column */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>

        {/* Power flow summary bar */}
        <div className="card" style={{ padding: '12px 16px', minHeight: 200, flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
          <div className="card-hd" style={{ marginBottom: 10, flexShrink: 0 }}>
            <span className="card-title">Power flow summary</span>
            <span className="card-meta">live</span>
          </div>
          <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap', alignContent: 'center', flex: 1 }}>
            {[
              { lbl: 'Generation',  val: totalGen,  col: BLUE,   unit: 'MW', icon: '⚡' },
              { lbl: 'Load served', val: totalLoad, col: TEAL,   unit: 'MW', icon: '🏘️' },
              { lbl: 'T&D Losses',  val: totalLoss, col: AMBER,  unit: 'MW', icon: '🔥' },
            ].map(item => (
              <div key={item.lbl} style={{ textAlign: 'center', minWidth: 120 }}>
                <div style={{ fontSize: 20, marginBottom: 2 }}>{item.icon}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: item.col, fontFamily: 'var(--font-mono)' }}>
                  {item.val.toFixed(3)}<span style={{ fontSize: 12, color: 'var(--text-1)', marginLeft: 2 }}>{item.unit}</span>
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-2)', marginTop: 2 }}>{item.lbl}</div>
              </div>
            ))}
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ height: 20, background: 'var(--bg-3)', borderRadius: 4, overflow: 'hidden', display: 'flex' }}>
                <div style={{ width: `${loadPct}%`, background: TEAL, transition: 'width .5s' }} />
                <div style={{ width: `${lossPct}%`, background: AMBER, transition: 'width .5s' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9, color: 'var(--text-2)', marginTop: 3 }}>
                <span style={{ color: TEAL }}>■ Load {loadPct.toFixed(1)}%</span>
                <span style={{ color: AMBER }}>■ Loss {lossPct.toFixed(1)}%</span>
              </div>
            </div>
          </div>
        </div>

        {/* Load + Frequency row */}
        <div className="chart-grid-2">
          <ChartCard title="Total load — MW" sub="live · 6 min rolling" height={150}>
            <AreaChart data={loadHist} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
              <defs>
                <linearGradient id="lgLoad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={TEAL} stopOpacity={0.20}/>
                  <stop offset="95%" stopColor={TEAL} stopOpacity={0}/>
                </linearGradient>
              </defs>
              <XAxis dataKey="t" hide />
              <YAxis domain={['auto', 'auto']} tick={{ fontSize: 9 }} />
              <Tooltip content={<TT unit=" MW" />} />
              <Area type="monotone" dataKey="load" name="Load"
                stroke={TEAL} fill="url(#lgLoad)" strokeWidth={1.5} dot={false} />
            </AreaChart>
          </ChartCard>

          <ChartCard title="Frequency — Hz" sub="live · 50 Hz nominal" height={150}>
            <LineChart data={freqHist} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
              <XAxis dataKey="t" hide />
              <YAxis domain={[49.8, 50.2]} tick={{ fontSize: 9 }} />
              <Tooltip content={<TT unit=" Hz" />} />
              <ReferenceLine y={50.2} stroke={RED}   strokeDasharray="3 2" strokeWidth={0.8} />
              <ReferenceLine y={49.8} stroke={RED}   strokeDasharray="3 2" strokeWidth={0.8} />
              <ReferenceLine y={50}   stroke="var(--border-1)" strokeDasharray="4 2" strokeWidth={0.8} />
              <Line type="monotone" dataKey="freq" name="Freq"
                stroke={BLUE} strokeWidth={1.5} dot={false} />
            </LineChart>
          </ChartCard>
        </div>

        {/* T1 vs T2 loading history */}
        <ChartCard title="T1 vs T2 transformer loading — %" sub="6 min rolling" height={150}>
          <LineChart data={trafoHist} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
            <XAxis dataKey="t" hide />
            <YAxis domain={[0, 120]} tick={{ fontSize: 9 }} />
            <Tooltip content={<TT unit="%" />} />
            <ReferenceLine y={100} stroke={RED}   strokeDasharray="3 2" strokeWidth={1} label={{ value: '100%', position: 'right', fill: RED, fontSize: 8 }} />
            <ReferenceLine y={85}  stroke={AMBER} strokeDasharray="3 2" strokeWidth={1} label={{ value: '85%', position: 'right', fill: AMBER, fontSize: 8 }} />
            <Line type="monotone" dataKey="t1" name="T1" stroke={TEAL}  strokeWidth={1.5} dot={false} />
            <Line type="monotone" dataKey="t2" name="T2" stroke={BLUE}  strokeWidth={1.5} dot={false} />
            <Legend wrapperStyle={{ fontSize: 10 }} />
          </LineChart>
        </ChartCard>

        {/* Voltage profile */}
        <ChartCard title="Voltage profile — 11kV buses (pu)" sub="current snapshot" height={160}>
          <BarChart data={voltData} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
            <XAxis dataKey="name" tick={{ fontSize: 7 }} interval={0} angle={-35} textAnchor="end" height={40} />
            <YAxis domain={[0.90, 1.06]} tick={{ fontSize: 9 }} />
            <Tooltip content={<TT unit=" pu" />} />
            <ReferenceLine y={0.94} stroke={RED}   strokeDasharray="3 2" strokeWidth={1}
              label={{ value: '0.94', position: 'right', fill: RED, fontSize: 8 }} />
            <ReferenceLine y={1.06} stroke={AMBER} strokeDasharray="3 2" strokeWidth={1}
              label={{ value: '1.06', position: 'right', fill: AMBER, fontSize: 8 }} />
            <Bar dataKey="vm" name="Voltage" radius={[2, 2, 0, 0]}
              shape={(props) => {
                const col = (props.vm < 0.92) ? RED : (props.vm < 0.94) ? AMBER : (props.vm > 1.06) ? PURPLE : TEAL
                return <rect {...props} fill={col} rx={2} />
              }}
            />
          </BarChart>
        </ChartCard>

        {/* Loss trend + line distribution */}
        <div className="chart-grid-2">
          <ChartCard title="T&D loss % — trend" sub="WBERC target: 9%" height={150}>
            <AreaChart data={lossData} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
              <defs>
                <linearGradient id="lgLoss" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={AMBER} stopOpacity={0.18}/>
                  <stop offset="95%" stopColor={AMBER} stopOpacity={0}/>
                </linearGradient>
              </defs>
              <XAxis dataKey="t" hide />
              <YAxis domain={[0, 20]} tick={{ fontSize: 9 }} />
              <Tooltip content={<TT unit="%" />} />
              <ReferenceLine y={9} stroke={TEAL} strokeDasharray="3 2" strokeWidth={1}
                label={{ value: 'Target 9%', position: 'right', fill: TEAL, fontSize: 8 }} />
              <Area type="monotone" dataKey="loss" name="Loss"
                stroke={AMBER} fill="url(#lgLoss)" strokeWidth={1.5} dot={false} />
            </AreaChart>
          </ChartCard>

          <ChartCard title="Line loading distribution" sub="count of lines per band" height={150}>
            <BarChart data={lineDistData} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
              <XAxis dataKey="name" tick={{ fontSize: 9 }} />
              <YAxis tick={{ fontSize: 9 }} allowDecimals={false} />
              <Tooltip content={<TT unit=" lines" />} />
              <Bar dataKey="count" name="Lines" radius={[2, 2, 0, 0]}
                shape={(props) => <rect {...props} fill={props.fill} rx={2} />}
              />
            </BarChart>
          </ChartCard>
        </div>

        {/* Top 8 bus table */}
        <div className="card" style={{ flexShrink: 0 }}>
          <div className="card-hd">
            <span className="card-title">11 kV Bus state — live</span>
            <span className="card-meta">{buses.filter(b => Math.abs(b.vn_kv - 11.0) < 0.5).length} buses</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th><th>Bus name</th><th>V (pu)</th>
                  <th>θ (°)</th><th>Vn (kV)</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {buses
                  .filter(b => Math.abs(b.vn_kv - 11.0) < 0.5)
                  .slice(0, 12)
                  .map(b => {
                    const ok = (b.vm_pu ?? 1) >= 0.94 && (b.vm_pu ?? 1) <= 1.06
                    const lo = (b.vm_pu ?? 1) < 0.94
                    return (
                      <tr key={b.id}>
                        <td style={{ color: 'var(--text-2)' }}>{b.id}</td>
                        <td style={{ fontSize: 10, maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {b.name?.replace('_11kV', '')}
                        </td>
                        <td style={{ color: ok ? TEAL : lo ? RED : PURPLE, fontFamily: 'var(--font-mono)' }}>
                          {(b.vm_pu ?? 1).toFixed(4)}
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-1)' }}>
                          {(b.va_degree ?? 0).toFixed(2)}°
                        </td>
                        <td style={{ color: 'var(--text-2)' }}>{(b.vn_kv ?? 0).toFixed(1)}</td>
                        <td>
                          <span className={`pill ${ok ? 'ok' : 'crit'}`}>{ok ? 'OK' : lo ? 'UNDER V' : 'OVER V'}</span>
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ── Right sidebar ────────────────────────────────────────────────── */}
      <RightSidebar trafos={trafos} feeders={feeders} alerts={alerts} grid={grid} />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ── TAB 2: TRANSFORMERS ───────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
function TransformersTab({ trafos, buses }) {
  const history = useGridStore(s => s.history)

  // Build per-trafo history
  const trafoNames = trafos.map(t => t.name)
  const trafoHist  = history.map((snap, i) => {
    const ts = snap.trafos ?? []
    const row = { t: i }
    trafoNames.forEach(n => {
      const t = ts.find(x => x.name === n)
      row[n + '_load']  = t?.loading_pct ?? 0
      row[n + '_temp']  = t?.temp_c ?? 35
      row[n + '_loss']  = (t?.pl_mw ?? 0) * 1000
    })
    return row
  })

  // Main trafos only (20MVA)
  const mainTrafos = trafos.filter(t => t.name?.includes('20MVA'))

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>

      {/* Big trafo cards */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {mainTrafos.map((t, idx) => {
          const sc = t.loading_pct > 100 ? 'crit' : t.loading_pct > 85 ? 'warn' : 'ok'
          const col = t.loading_pct > 100 ? RED : t.loading_pct > 85 ? AMBER : TEAL
          const hiBus  = buses.find(b => b.name?.toLowerCase().includes(idx === 0 ? 't1' : 't2') && Math.abs(b.vn_kv - 11) < 0.5)
          return (
            <div key={t.name} className="card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ fontWeight: 700, color: 'var(--text-0)', fontSize: 14 }}>
                  {t.name?.replace('_20MVA_33_11kV', '')} — 20 MVA
                </span>
                <Pill v={sc} />
              </div>

              {/* Gauge arc (CSS-drawn) */}
              <div style={{ display: 'flex', gap: 20, alignItems: 'center', marginBottom: 12 }}>
                <div style={{ position: 'relative', width: 80, height: 80 }}>
                  <svg viewBox="0 0 80 80" width="80" height="80">
                    <circle cx="40" cy="40" r="32" fill="none" stroke="var(--bg-3)" strokeWidth="8" />
                    <circle cx="40" cy="40" r="32" fill="none"
                      stroke={col} strokeWidth="8"
                      strokeDasharray={`${(Math.min(100, t.loading_pct) / 100) * 201} 201`}
                      strokeLinecap="round"
                      transform="rotate(-90 40 40)"
                    />
                    <text x="40" y="42" textAnchor="middle" fill={col} fontSize="12" fontWeight="700">
                      {(t.loading_pct ?? 0).toFixed(0)}%
                    </text>
                    <text x="40" y="54" textAnchor="middle" fill="var(--text-2)" fontSize="7">LOAD</text>
                  </svg>
                </div>

                <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {[
                    { lbl: 'P (MW)',    val: (t.p_pri_mw ?? 0).toFixed(3) },
                    { lbl: 'Q (MVAr)', val: (t.q_pri_mvar ?? 0).toFixed(3) },
                    { lbl: 'Loss',     val: `${((t.pl_mw ?? 0)*1000).toFixed(1)} kW` },
                    { lbl: 'LV bus V', val: `${(t.vm_lv_pu ?? 1).toFixed(4)} pu` },
                    { lbl: 'Tap',      val: `${(t.tap ?? 1).toFixed(4)}` },
                    { lbl: 'Temp',     val: `${(t.temp_c ?? 35).toFixed(1)} °C` },
                  ].map(m => (
                    <div key={m.lbl} style={{ background: 'var(--bg-3)', borderRadius: 6, padding: '5px 8px' }}>
                      <div style={{ fontSize: 9, color: 'var(--text-2)' }}>{m.lbl}</div>
                      <div style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--text-0)', fontWeight: 600 }}>{m.val}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Temperature bar */}
              <div style={{ marginBottom: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2, fontSize: 9 }}>
                  <span style={{ color: 'var(--text-2)' }}>Top-oil temperature</span>
                  <span style={{
                    color: (t.temp_c ?? 35) > 90 ? RED : (t.temp_c ?? 35) > 75 ? AMBER : TEAL,
                    fontFamily: 'var(--font-mono)',
                  }}>{(t.temp_c ?? 35).toFixed(1)} °C</span>
                </div>
                <div style={{ height: 6, background: 'var(--bg-3)', borderRadius: 3, overflow: 'hidden' }}>
                  <div style={{
                    width: `${Math.min(100, ((t.temp_c ?? 35) - 35) / (105 - 35) * 100)}%`,
                    height: '100%',
                    background: (t.temp_c ?? 35) > 90 ? RED : (t.temp_c ?? 35) > 75 ? AMBER : TEAL,
                    transition: 'width .5s',
                    borderRadius: 3,
                  }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 8, color: 'var(--text-2)', marginTop: 1 }}>
                  <span>35°C (ambient)</span>
                  <span>75° warn</span>
                  <span>90° crit</span>
                </div>
              </div>

              {/* Rated info */}
              <div style={{ fontSize: 9, color: 'var(--text-2)', borderTop: '1px solid var(--border-1)', paddingTop: 6, marginTop: 4 }}>
                33/11 kV · Dyn11 · Zk=8.5% · OLTC ±5% (17 taps) · IS 2026
              </div>
            </div>
          )
        })}
      </div>

      {/* Loading comparison history */}
      <ChartCard title="Transformer loading — T1 vs T2 (%)" sub="6-min rolling history" height={180}>
        <ComposedChart data={trafoHist} margin={{ top: 5, right: 8, bottom: 0, left: -15 }}>
          <XAxis dataKey="t" hide />
          <YAxis domain={[0, 120]} tick={{ fontSize: 9 }} />
          <Tooltip content={<TT unit="%" />} />
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border-1)" opacity={0.3} />
          <ReferenceLine y={100} stroke={RED}   strokeDasharray="3 2" strokeWidth={1} />
          <ReferenceLine y={85}  stroke={AMBER} strokeDasharray="3 2" strokeWidth={1} />
          <Line type="monotone" dataKey={`${trafoNames[0]}_load`} name="T1 loading"
            stroke={TEAL} strokeWidth={1.5} dot={false} />
          <Line type="monotone" dataKey={`${trafoNames[1]}_load`} name="T2 loading"
            stroke={BLUE} strokeWidth={1.5} dot={false} />
          <Legend wrapperStyle={{ fontSize: 10 }} />
        </ComposedChart>
      </ChartCard>

      {/* Temperature history */}
      <ChartCard title="Top-oil temperature — T1 vs T2 (°C)" sub="IS 2026 — rated 105°C" height={160}>
        <LineChart data={trafoHist} margin={{ top: 5, right: 8, bottom: 0, left: -15 }}>
          <XAxis dataKey="t" hide />
          <YAxis domain={[30, 100]} tick={{ fontSize: 9 }} />
          <Tooltip content={<TT unit=" °C" />} />
          <ReferenceLine y={90} stroke={RED}   strokeDasharray="3 2" strokeWidth={1}
            label={{ value: '90°C', position: 'right', fill: RED, fontSize: 8 }} />
          <ReferenceLine y={75} stroke={AMBER} strokeDasharray="3 2" strokeWidth={1}
            label={{ value: '75°C', position: 'right', fill: AMBER, fontSize: 8 }} />
          <Line type="monotone" dataKey={`${trafoNames[0]}_temp`} name="T1 temp"
            stroke={TEAL} strokeWidth={1.5} dot={false} />
          <Line type="monotone" dataKey={`${trafoNames[1]}_temp`} name="T2 temp"
            stroke={BLUE} strokeWidth={1.5} dot={false} />
          <Legend wrapperStyle={{ fontSize: 10 }} />
        </LineChart>
      </ChartCard>

      {/* Iron + copper losses */}
      <ChartCard title="Transformer losses — kW (iron + copper)" sub="rolling trend" height={140}>
        <AreaChart data={trafoHist} margin={{ top: 5, right: 8, bottom: 0, left: -15 }}>
          <defs>
            <linearGradient id="lgT1" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={TEAL} stopOpacity={0.15}/>
              <stop offset="95%" stopColor={TEAL} stopOpacity={0}/>
            </linearGradient>
            <linearGradient id="lgT2" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={BLUE} stopOpacity={0.15}/>
              <stop offset="95%" stopColor={BLUE} stopOpacity={0}/>
            </linearGradient>
          </defs>
          <XAxis dataKey="t" hide />
          <YAxis tick={{ fontSize: 9 }} />
          <Tooltip content={<TT unit=" kW" />} />
          <Area type="monotone" dataKey={`${trafoNames[0]}_loss`} name="T1 loss"
            stroke={TEAL} fill="url(#lgT1)" strokeWidth={1.5} dot={false} />
          <Area type="monotone" dataKey={`${trafoNames[1]}_loss`} name="T2 loss"
            stroke={BLUE} fill="url(#lgT2)" strokeWidth={1.5} dot={false} />
          <Legend wrapperStyle={{ fontSize: 10 }} />
        </AreaChart>
      </ChartCard>

      {/* Full trafo table */}
      <div className="card">
        <div className="card-hd">
          <span className="card-title">All transformers — live state</span>
          <span className="card-meta">{trafos.length} total</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th><th>Rating</th><th>Loading</th>
                <th>P (MW)</th><th>Q (MVAr)</th><th>Loss (kW)</th>
                <th>LV (pu)</th><th>Tap</th><th>Temp (°C)</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {trafos.map(t => {
                const cls = t.loading_pct > 100 ? 'crit' : t.loading_pct > 85 ? 'warn' : 'ok'
                return (
                  <tr key={t.id}>
                    <td style={{ fontSize: 10 }}>{t.name?.replace('_33_11kV','').replace('_20MVA','·20M')}</td>
                    <td style={{ color: 'var(--text-2)' }}>{t.sn_mva} MVA</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <LBar pct={t.loading_pct ?? 0} />
                        <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)', color: cls === 'crit' ? RED : cls === 'warn' ? AMBER : TEAL }}>
                          {(t.loading_pct ?? 0).toFixed(1)}%
                        </span>
                      </div>
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(t.p_pri_mw ?? 0).toFixed(3)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(t.q_pri_mvar ?? 0).toFixed(3)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{((t.pl_mw ?? 0)*1000).toFixed(1)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: (t.vm_lv_pu ?? 1) < 0.94 ? RED : TEAL }}>
                      {(t.vm_lv_pu ?? 1).toFixed(4)}
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(t.tap ?? 1).toFixed(4)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: (t.temp_c ?? 35) > 90 ? RED : (t.temp_c ?? 35) > 75 ? AMBER : 'var(--text-1)' }}>
                      {(t.temp_c ?? 35).toFixed(1)}
                    </td>
                    <td><span className={`pill ${cls}`}>{cls.toUpperCase()}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ── TAB 3: BUSES & LINES ─────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
function BusesLinesTab({ buses, lines }) {
  const [busFilter, setBusFilter] = useState('all')   // 'all' | '33' | '11' | '415'
  const [lineSort, setLineSort]   = useState('loading') // 'loading' | 'name' | 'length'
  const [busSearch, setBusSearch] = useState('')

  const kvGroups = ['all', '33', '11', '0.415']

  const filteredBuses = buses.filter(b => {
    if (busFilter !== 'all' && !`${b.vn_kv}`.startsWith(busFilter.replace('0.', '0.'))) {
      const kv = parseFloat(busFilter)
      if (Math.abs(b.vn_kv - kv) > (kv < 1 ? 0.05 : 1)) return false
    }
    if (busSearch && !b.name?.toLowerCase().includes(busSearch.toLowerCase())) return false
    return true
  })

  const sortedLines = [...lines].sort((a, b) => {
    if (lineSort === 'loading') return (b.loading_pct ?? 0) - (a.loading_pct ?? 0)
    if (lineSort === 'length')  return (b.length_km ?? 0) - (a.length_km ?? 0)
    return a.name?.localeCompare(b.name ?? '') ?? 0
  })

  const realLines   = lines.filter(l => !l.is_switch && (l.length_km ?? 0) > 0.01)
  const switchLines = lines.filter(l => l.is_switch)
  const overloaded  = realLines.filter(l => (l.loading_pct ?? 0) > 90)
  const violated    = buses.filter(b => (b.vm_pu ?? 1) < 0.94 || (b.vm_pu ?? 1) > 1.06)

  // Voltage deviation chart data (sorted by deviation from 1.0)
  const devData = filteredBuses
    .filter(b => (b.vm_pu ?? 1) > 0.1)
    .map(b => ({
      name: b.name?.replace('_11kV','').replace('_415V','').substring(0, 14),
      dev: parseFloat(((b.vm_pu ?? 1) - 1.0).toFixed(4)),
      pu:  b.vm_pu ?? 1,
    }))
    .sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev))
    .slice(0, 20)

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>

      {/* Summary badges */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {[
          { lbl: 'Total buses', val: buses.length, col: TEAL },
          { lbl: 'Voltage violators', val: violated.length, col: violated.length > 0 ? RED : TEAL },
          { lbl: 'Real lines', val: realLines.length, col: TEAL },
          { lbl: 'Switches/CBs', val: switchLines.length, col: AMBER },
          { lbl: 'Overloaded lines', val: overloaded.length, col: overloaded.length > 0 ? RED : TEAL },
        ].map(b => (
          <div key={b.lbl} style={{
            background: 'var(--bg-3)', border: '1px solid var(--border-1)',
            borderRadius: 8, padding: '8px 14px', display: 'flex', flexDirection: 'column',
          }}>
            <span style={{ fontSize: 20, fontWeight: 700, color: b.col, fontFamily: 'var(--font-mono)' }}>{b.val}</span>
            <span style={{ fontSize: 10, color: 'var(--text-2)' }}>{b.lbl}</span>
          </div>
        ))}
      </div>

      {/* Voltage deviation chart */}
      <ChartCard title="Voltage deviation from nominal — top 20 buses" sub="sorted by |Δv|" height={180}>
        <BarChart data={devData} layout="vertical" margin={{ top: 5, right: 20, bottom: 0, left: 90 }}>
          <XAxis type="number" domain={[-0.06, 0.06]} tick={{ fontSize: 9 }}
            tickFormatter={v => `${(v*100).toFixed(0)}%`} />
          <YAxis type="category" dataKey="name" tick={{ fontSize: 8 }} width={90} />
          <Tooltip
            formatter={(val) => [`${(val*100).toFixed(2)}%`, 'Deviation']}
            contentStyle={{ background: 'var(--bg-3)', border: '1px solid var(--border-1)', fontSize: 11 }}
          />
          <ReferenceLine x={0.06}  stroke={AMBER} strokeDasharray="3 2" strokeWidth={1} />
          <ReferenceLine x={-0.06} stroke={RED}   strokeDasharray="3 2" strokeWidth={1} />
          <ReferenceLine x={0}     stroke="var(--border-1)" strokeWidth={0.8} />
          <Bar dataKey="dev" name="ΔV" radius={[0, 2, 2, 0]}
            shape={(props) => {
              const col = Math.abs(props.dev) > 0.06 ? RED : Math.abs(props.dev) > 0.03 ? AMBER : TEAL
              return <rect {...props} fill={col} />
            }}
          />
        </BarChart>
      </ChartCard>

      {/* ── Bus table ────────────────────────────────────────────────────── */}
      <div className="card">
        <div className="card-hd">
          <span className="card-title">All buses</span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              placeholder="search…"
              value={busSearch}
              onChange={e => setBusSearch(e.target.value)}
              style={{
                background: 'var(--bg-3)', border: '1px solid var(--border-1)',
                borderRadius: 4, padding: '3px 8px', fontSize: 11, color: 'var(--text-0)',
                width: 120,
              }}
            />
            {kvGroups.map(g => (
              <button key={g} onClick={() => setBusFilter(g)} style={{
                padding: '2px 8px', fontSize: 10, borderRadius: 4, cursor: 'pointer',
                background: busFilter === g ? 'var(--teal-d)' : 'var(--bg-3)',
                border: `1px solid ${busFilter === g ? 'var(--teal)' : 'var(--border-1)'}`,
                color: busFilter === g ? 'var(--teal)' : 'var(--text-1)',
              }}>
                {g === 'all' ? 'All' : `${g} kV`}
              </button>
            ))}
            <span className="card-meta">{filteredBuses.length} shown</span>
          </div>
        </div>
        <div style={{ overflowX: 'auto', maxHeight: 360, overflowY: 'auto' }}>
          <table className="data-table">
            <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-2)' }}>
              <tr>
                <th>#</th><th>Name</th><th>Vn (kV)</th>
                <th>V (pu)</th><th>θ (°)</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredBuses.map(b => {
                const under = (b.vm_pu ?? 1) < 0.94
                const over  = (b.vm_pu ?? 1) > 1.06
                const ok    = !under && !over && (b.vm_pu ?? 1) > 0.05
                const col   = under ? RED : over ? PURPLE : TEAL
                return (
                  <tr key={b.id}>
                    <td style={{ color: 'var(--text-2)', fontSize: 10 }}>{b.id}</td>
                    <td style={{ fontSize: 10, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.name}
                    </td>
                    <td style={{ color: 'var(--text-2)' }}>{(b.vn_kv ?? 0).toFixed(3)}</td>
                    <td style={{ color: (b.vm_pu ?? 1) < 0.1 ? 'var(--text-2)' : col, fontFamily: 'var(--font-mono)' }}>
                      {(b.vm_pu ?? 1).toFixed(4)}
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-1)' }}>
                      {(b.va_degree ?? 0).toFixed(2)}°
                    </td>
                    <td>
                      {(b.vm_pu ?? 1) < 0.05
                        ? <span className="pill info">ZERO</span>
                        : <span className={`pill ${ok ? 'ok' : 'crit'}`}>{ok ? 'OK' : under ? 'LOW V' : 'HIGH V'}</span>
                      }
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Line table ────────────────────────────────────────────────────── */}
      <div className="card">
        <div className="card-hd">
          <span className="card-title">Lines &amp; switches</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {['loading','name','length'].map(s => (
              <button key={s} onClick={() => setLineSort(s)} style={{
                padding: '2px 8px', fontSize: 10, borderRadius: 4, cursor: 'pointer',
                background: lineSort === s ? 'var(--teal-d)' : 'var(--bg-3)',
                border: `1px solid ${lineSort === s ? 'var(--teal)' : 'var(--border-1)'}`,
                color: lineSort === s ? 'var(--teal)' : 'var(--text-1)',
              }}>Sort: {s}</button>
            ))}
            <span className="card-meta">{sortedLines.length} total</span>
          </div>
        </div>
        <div style={{ overflowX: 'auto', maxHeight: 400, overflowY: 'auto' }}>
          <table className="data-table">
            <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-2)' }}>
              <tr>
                <th>Name</th><th>From</th><th>To</th>
                <th>Len (km)</th><th>I (kA)</th><th>P (MW)</th>
                <th>Loss (kW)</th><th>Loading</th><th>Type</th>
              </tr>
            </thead>
            <tbody>
              {sortedLines.map(l => {
                const cls = l.loading_pct > 100 ? 'crit' : l.loading_pct > 85 ? 'warn' : 'ok'
                return (
                  <tr key={l.id} style={{ opacity: !l.enabled ? 0.45 : 1 }}>
                    <td style={{ fontSize: 10, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {l.name}
                    </td>
                    <td style={{ fontSize: 9, color: 'var(--text-2)' }}>{l.from_bus?.replace('_11kV','')?.substring(0,16)}</td>
                    <td style={{ fontSize: 9, color: 'var(--text-2)' }}>{l.to_bus?.replace('_11kV','')?.substring(0,16)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(l.length_km ?? 0).toFixed(3)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(l.i_ka ?? 0).toFixed(5)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(l.p_from_mw ?? 0).toFixed(4)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: (l.pl_mw ?? 0) > 0.01 ? AMBER : 'var(--text-1)' }}>
                      {((l.pl_mw ?? 0) * 1000).toFixed(2)}
                    </td>
                    <td>
                      {l.is_switch ? (
                        <span className={`pill ${l.enabled ? 'ok' : 'warn'}`}>{l.enabled ? 'CLOSED' : 'OPEN'}</span>
                      ) : (
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                          <LBar pct={l.loading_pct ?? 0} />
                          <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)',
                            color: cls === 'crit' ? RED : cls === 'warn' ? AMBER : TEAL, minWidth: 38 }}>
                            {(l.loading_pct ?? 0).toFixed(1)}%
                          </span>
                        </div>
                      )}
                    </td>
                    <td>
                      {l.is_switch
                        ? <span className="pill info">SWITCH</span>
                        : <span className="pill ok">LINE</span>
                      }
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ── TAB 4: FEEDERS ───────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
function FeedersTab({ feeders, lines, buses }) {
  const history = useGridStore(s => s.history)

  // Feeder load history (last 60 steps)
  const feederHist = history.slice(-60).map((snap, i) => {
    const fs = snap.feeders ?? []
    const row = { t: i }
    fs.forEach(f => { row[f.name] = f.p_mw ?? 0 })
    return row
  })

  // Feeder comparison data
  const feederBar = feeders.map(f => ({
    name: f.name?.replace('_SalkiaMain', '_Main').replace('_HariharSeth', '_HH').replace('_StationRd', '_Stn').replace('_Nischinda', '_Nisc').replace('_Belilious', '_Bel').replace('_Market', '_Mkt').replace('_Ghusuri', '_Ghu'),
    load: f.p_mw ?? 0,
    peak: f.peak_mw ?? 0,
    pct:  f.loading_pct ?? 0,
    id:   f.name,
    status: f.status,
  }))

  // Feeder loss per feeder (from lines)
  const feederLoss = feeders.map(f => {
    const prefix = f.name.toLowerCase().replace('_', '')
    const flines = lines.filter(l => !l.is_switch && l.name?.toLowerCase().replace('_', '').includes(prefix.substring(0, 6)))
    const loss = flines.reduce((sum, l) => sum + (l.pl_mw ?? 0), 0)
    return { name: f.name?.replace('F1_','F1·').replace('F2_','F2·').replace('F3_','F3·').replace('F4_','F4·').replace('F5_','F5·').replace('F6_','F6·').replace('F7_','F7·').replace('F8_','F8·').substring(0, 14), loss_kw: loss * 1000 }
  })

  const FEEDER_COLORS = [TEAL, BLUE, AMBER, PINK, PURPLE, '#22c55e', '#f43f5e', '#06b6d4']

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>

      {/* Feeder comparison bar chart */}
      <ChartCard title="Feeder load vs peak capacity — MW" sub="all 8 feeders · live" height={200}>
        <BarChart data={feederBar} margin={{ top: 5, right: 20, bottom: 40, left: -5 }}>
          <XAxis dataKey="name" tick={{ fontSize: 9 }} angle={-25} textAnchor="end" />
          <YAxis tick={{ fontSize: 9 }} />
          <Tooltip
            contentStyle={{ background: 'var(--bg-3)', border: '1px solid var(--border-1)', fontSize: 11 }}
            formatter={(val, name) => [`${val.toFixed(3)} MW`, name === 'load' ? 'Current load' : 'Peak rated']}
          />
          <Bar dataKey="peak" name="Peak rated" fill="var(--bg-3)" stroke="var(--border-1)" radius={[2,2,0,0]} />
          <Bar dataKey="load" name="Current load" radius={[2,2,0,0]}
            shape={(props) => {
              const col = props.status === 'critical' || props.status === 'overload' ? RED
                : props.status === 'warning' ? AMBER : TEAL
              return <rect {...props} fill={col} rx={2} />
            }}
          />
          <Legend wrapperStyle={{ fontSize: 10 }} />
        </BarChart>
      </ChartCard>

      {/* Feeder loading % horizontal bars */}
      <ChartCard title="Feeder loading (% thermal rating)" sub="all feeders" height={200}>
        <BarChart data={feederBar} layout="vertical" margin={{ top: 5, right: 20, bottom: 5, left: 80 }}>
          <XAxis type="number" domain={[0, 120]} tick={{ fontSize: 9 }}
            tickFormatter={v => `${v}%`} />
          <YAxis type="category" dataKey="name" tick={{ fontSize: 9 }} width={80} />
          <Tooltip contentStyle={{ background: 'var(--bg-3)', border: '1px solid var(--border-1)', fontSize: 11 }}
            formatter={(val) => [`${val.toFixed(1)}%`, 'Loading']} />
          <ReferenceLine x={100} stroke={RED}   strokeDasharray="3 2" strokeWidth={1} />
          <ReferenceLine x={85}  stroke={AMBER} strokeDasharray="3 2" strokeWidth={1} />
          <Bar dataKey="pct" name="Loading" radius={[0, 2, 2, 0]}
            shape={(props) => {
              const col = props.pct > 100 ? RED : props.pct > 85 ? AMBER : TEAL
              return <rect {...props} fill={col} />
            }}
          />
        </BarChart>
      </ChartCard>

      {/* Feeder load history (multi-line) */}
      <ChartCard title="Feeder load trend — last 60 steps (MW)" sub="live rolling" height={200}>
        <LineChart data={feederHist} margin={{ top: 5, right: 8, bottom: 0, left: -15 }}>
          <XAxis dataKey="t" hide />
          <YAxis tick={{ fontSize: 9 }} />
          <Tooltip contentStyle={{ background: 'var(--bg-3)', border: '1px solid var(--border-1)', fontSize: 10 }}
            formatter={(val) => [`${val.toFixed(3)} MW`]} />
          {feeders.map((f, i) => (
            <Line key={f.name} type="monotone" dataKey={f.name} name={f.name}
              stroke={FEEDER_COLORS[i % FEEDER_COLORS.length]} strokeWidth={1.2} dot={false} />
          ))}
        </LineChart>
      </ChartCard>

      {/* Feeder loss distribution */}
      <ChartCard title="Estimated feeder losses — kW" sub="sum of segment line losses" height={160}>
        <BarChart data={feederLoss} margin={{ top: 5, right: 20, bottom: 30, left: -5 }}>
          <XAxis dataKey="name" tick={{ fontSize: 9 }} angle={-25} textAnchor="end" />
          <YAxis tick={{ fontSize: 9 }} />
          <Tooltip contentStyle={{ background: 'var(--bg-3)', border: '1px solid var(--border-1)', fontSize: 11 }}
            formatter={(val) => [`${val.toFixed(2)} kW`, 'Losses']} />
          <Bar dataKey="loss_kw" name="Losses (kW)" fill={AMBER} radius={[2,2,0,0]} />
        </BarChart>
      </ChartCard>

      {/* Feeder detail table */}
      <div className="card">
        <div className="card-hd">
          <span className="card-title">Feeder register — live</span>
          <span className="card-meta">{feeders.length} feeders</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Feeder</th><th>Type</th><th>Bus</th>
                <th>Load (MW)</th><th>Q (MVAr)</th><th>Peak (MW)</th>
                <th>Load factor</th><th>Loading %</th><th>CB</th><th>Scale</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {feeders.map(f => {
                const cls = f.status === 'critical' || f.status === 'overload' ? 'crit'
                  : f.status === 'warning' ? 'warn' : f.status === 'isolated' ? 'info' : 'ok'
                return (
                  <tr key={f.name}>
                    <td style={{ fontSize: 10, fontWeight: 600 }}>{f.name}</td>
                    <td style={{ fontSize: 9, color: 'var(--text-2)' }}>{f.feeder_type}</td>
                    <td style={{ fontSize: 9, color: 'var(--text-2)' }}>
                      {f.name?.startsWith('F1_') || f.name?.startsWith('F2_') ||
                       f.name?.startsWith('F4_') || f.name?.startsWith('F7_') ? 'T1' : 'T2'}
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(f.p_mw ?? 0).toFixed(3)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{(f.q_mvar ?? 0).toFixed(3)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-2)' }}>{f.peak_mw}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{((f.load_factor ?? 0)*100).toFixed(0)}%</td>
                    <td>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        <LBar pct={f.loading_pct ?? 0} />
                        <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)',
                          color: cls === 'crit' ? RED : cls === 'warn' ? AMBER : TEAL, minWidth: 38 }}>
                          {(f.loading_pct ?? 0).toFixed(1)}%
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={`pill ${f.cb_closed ? 'ok' : 'warn'}`}>
                        {f.cb_closed ? 'CLOSED' : 'OPEN'}
                      </span>
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: (f.load_scale ?? 1) !== 1 ? AMBER : 'var(--text-1)' }}>
                      ×{(f.load_scale ?? 1).toFixed(2)}
                    </td>
                    <td><span className={`pill ${cls}`}>{(f.status ?? 'ok').toUpperCase()}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ── TAB 5: POWER QUALITY ─────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
function PowerQualityTab({ grid, buses, lines }) {
  const history  = useGridStore(s => s.history)
  const loadHist = useGridStore(s => s.getLoadHistory())

  // PF trend
  const pfHist = history.map((snap, i) => ({
    t: i,
    pf:  snap.grid?.power_factor ?? 1,
    pf_target: 0.90,
  }))

  // ROCOF trend
  const rocofHist = history.map((snap, i) => ({
    t: i,
    rocof: (snap.grid?.rocof_hz_per_s ?? 0) * 1000,  // mHz/s
  }))

  // Frequency histogram
  const freqHist2 = history.map((snap) => snap.grid?.frequency_hz ?? 50)
  const freqBins = []
  const edges = [49.70, 49.80, 49.90, 49.95, 50.00, 50.05, 50.10, 50.20, 50.30]
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i], hi = edges[i+1]
    freqBins.push({
      name: `${lo.toFixed(2)}`,
      count: freqHist2.filter(f => f >= lo && f < hi).length,
    })
  }

  // Voltage spread
  const vmHist = history.map((snap, i) => ({
    t: i,
    min: snap.grid?.vm_min_pu ?? 1,
    max: snap.grid?.vm_max_pu ?? 1,
    spread: (snap.grid?.vm_max_pu ?? 1) - (snap.grid?.vm_min_pu ?? 1),
  }))

  // End-of-feeder buses (lowest voltage)
  const sortedByV = [...buses]
    .filter(b => (b.vm_pu ?? 1) > 0.05)
    .sort((a, b) => (a.vm_pu ?? 1) - (b.vm_pu ?? 1))

  const pfOk    = (grid.power_factor ?? 1) >= 0.90
  const freqOk  = Math.abs((grid.frequency_hz ?? 50) - 50) <= 0.2
  const vmSpread = (grid.vm_max_pu ?? 1) - (grid.vm_min_pu ?? 1)

  // Radar for system health
  const radarData = [
    { subject: 'Frequency',   A: Math.max(0, 100 - Math.abs((grid.frequency_hz??50)-50)*500) },
    { subject: 'Power Factor', A: (grid.power_factor ?? 0) * 100 },
    { subject: 'Voltage Min',  A: Math.max(0, ((grid.vm_min_pu??0.94) - 0.90) / (1.06-0.90) * 100) },
    { subject: 'Line Loading', A: Math.max(0, 100 - (grid.max_line_loading_pct??0)) },
    { subject: 'Trafo Load',   A: Math.max(0, 100 - (grid.max_trafo_loading_pct??0)) },
    { subject: 'Losses',       A: Math.max(0, 100 - (grid.loss_pct??0) * 5) },
  ]

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        {/* System health radar */}
        <div className="chart-card">
          <div className="chart-hd">
            <span className="chart-title">System health radar</span>
            <span className="chart-sub">0 = worst · 100 = ideal</span>
          </div>
          <div style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData} margin={{ top: 10, right: 30, bottom: 10, left: 30 }}>
                <PolarGrid stroke="var(--border-1)" />
                <PolarAngleAxis dataKey="subject" tick={{ fontSize: 9, fill: 'var(--text-1)' }} />
                <Radar name="Score" dataKey="A" stroke={TEAL} fill={TEAL} fillOpacity={0.2} strokeWidth={1.5} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* KPI summary */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[
            { lbl: 'Power factor', val: `${(grid.power_factor??0).toFixed(3)}`, ok: pfOk, limit: '≥ 0.90', icon: '⚡' },
            { lbl: 'Frequency', val: `${(grid.frequency_hz??50).toFixed(4)} Hz`, ok: freqOk, limit: '50 ± 0.2 Hz', icon: '〜' },
            { lbl: 'ROCOF', val: `${((grid.rocof_hz_per_s??0)*1000).toFixed(2)} mHz/s`, ok: Math.abs(grid.rocof_hz_per_s??0)<0.01, limit: '< 10 mHz/s', icon: '📉' },
            { lbl: 'Voltage spread', val: `${(vmSpread*100).toFixed(2)}%`, ok: vmSpread < 0.12, limit: 'Vm_max − Vm_min', icon: '🔋' },
            { lbl: 'Min bus voltage', val: `${(grid.vm_min_pu??1).toFixed(4)} pu`, ok: (grid.vm_min_pu??1) >= 0.94, limit: 'CESC limit 0.94', icon: '📊' },
            { lbl: 'Max bus voltage', val: `${(grid.vm_max_pu??1).toFixed(4)} pu`, ok: (grid.vm_max_pu??1) <= 1.06, limit: 'CESC limit 1.06', icon: '📈' },
          ].map(item => (
            <div key={item.lbl} style={{
              display: 'flex', alignItems: 'center', gap: 10,
              background: 'var(--bg-3)', borderRadius: 8,
              padding: '8px 12px',
              borderLeft: `3px solid ${item.ok ? TEAL : RED}`,
            }}>
              <span style={{ fontSize: 16 }}>{item.icon}</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 9, color: 'var(--text-2)' }}>{item.lbl} · {item.limit}</div>
                <div style={{ fontSize: 13, fontFamily: 'var(--font-mono)', color: item.ok ? TEAL : RED, fontWeight: 700 }}>
                  {item.val}
                </div>
              </div>
              <span style={{ fontSize: 14 }}>{item.ok ? '✅' : '⚠️'}</span>
            </div>
          ))}
        </div>
      </div>

      {/* PF trend */}
      <ChartCard title="Power factor — trend" sub="target ≥ 0.90" height={150}>
        <LineChart data={pfHist} margin={{ top: 5, right: 8, bottom: 0, left: -15 }}>
          <XAxis dataKey="t" hide />
          <YAxis domain={[0.75, 1.0]} tick={{ fontSize: 9 }} />
          <Tooltip content={<TT unit="" />} />
          <ReferenceLine y={0.90} stroke={TEAL} strokeDasharray="3 2" strokeWidth={1}
            label={{ value: '0.90 target', position: 'right', fill: TEAL, fontSize: 8 }} />
          <ReferenceLine y={0.85} stroke={RED} strokeDasharray="3 2" strokeWidth={1}
            label={{ value: '0.85 penalty', position: 'right', fill: RED, fontSize: 8 }} />
          <Line type="monotone" dataKey="pf" name="Power factor"
            stroke={BLUE} strokeWidth={1.5} dot={false} />
        </LineChart>
      </ChartCard>

      {/* Voltage spread over time */}
      <ChartCard title="Voltage spread (Vmax − Vmin) pu" sub="narrower is better" height={150}>
        <AreaChart data={vmHist} margin={{ top: 5, right: 8, bottom: 0, left: -15 }}>
          <defs>
            <linearGradient id="lgSpread" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={PURPLE} stopOpacity={0.20}/>
              <stop offset="95%" stopColor={PURPLE} stopOpacity={0}/>
            </linearGradient>
          </defs>
          <XAxis dataKey="t" hide />
          <YAxis tick={{ fontSize: 9 }} />
          <Tooltip content={<TT unit=" pu" />} />
          <Area type="monotone" dataKey="spread" name="V spread"
            stroke={PURPLE} fill="url(#lgSpread)" strokeWidth={1.5} dot={false} />
        </AreaChart>
      </ChartCard>

      {/* ROCOF trend */}
      <ChartCard title="ROCOF — Rate of change of frequency (mHz/s)" sub="Eastern Region · POSOCO" height={140}>
        <AreaChart data={rocofHist} margin={{ top: 5, right: 8, bottom: 0, left: -15 }}>
          <defs>
            <linearGradient id="lgRocof" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={PINK} stopOpacity={0.20}/>
              <stop offset="95%" stopColor={PINK} stopOpacity={0}/>
            </linearGradient>
          </defs>
          <XAxis dataKey="t" hide />
          <YAxis tick={{ fontSize: 9 }} />
          <Tooltip content={<TT unit=" mHz/s" />} />
          <ReferenceLine y={10}  stroke={AMBER} strokeDasharray="3 2" strokeWidth={1} />
          <ReferenceLine y={-10} stroke={AMBER} strokeDasharray="3 2" strokeWidth={1} />
          <Area type="monotone" dataKey="rocof" name="ROCOF"
            stroke={PINK} fill="url(#lgRocof)" strokeWidth={1.5} dot={false} />
        </AreaChart>
      </ChartCard>

      {/* Frequency distribution histogram */}
      <ChartCard title="Frequency distribution histogram" sub="current session" height={150}>
        <BarChart data={freqBins} margin={{ top: 5, right: 10, bottom: 20, left: -15 }}>
          <XAxis dataKey="name" tick={{ fontSize: 8 }} angle={-30} textAnchor="end" />
          <YAxis tick={{ fontSize: 9 }} allowDecimals={false} />
          <Tooltip contentStyle={{ background: 'var(--bg-3)', border: '1px solid var(--border-1)', fontSize: 11 }}
            formatter={(val) => [`${val} samples`, 'Count']} />
          <ReferenceLine x="49.95" stroke={AMBER} strokeDasharray="3 2" />
          <ReferenceLine x="50.05" stroke={AMBER} strokeDasharray="3 2" />
          <Bar dataKey="count" name="Samples" radius={[2, 2, 0, 0]}
            shape={(props) => {
              const freq = parseFloat(props.name ?? '50')
              const col = Math.abs(freq - 50) > 0.2 ? RED : Math.abs(freq - 50) > 0.1 ? AMBER : TEAL
              return <rect {...props} fill={col} rx={2} />
            }}
          />
        </BarChart>
      </ChartCard>

      {/* Worst voltage buses */}
      <div className="card">
        <div className="card-hd">
          <span className="card-title">Worst voltage buses — lowest Vm (pu)</span>
          <span className="card-meta">end-of-feeder risk</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Rank</th><th>Bus name</th><th>Vn (kV)</th>
                <th>V (pu)</th><th>θ (°)</th><th>Δ from 0.94</th><th>Risk</th>
              </tr>
            </thead>
            <tbody>
              {sortedByV.slice(0, 15).map((b, i) => {
                const delta = (b.vm_pu ?? 1) - 0.94
                const risk  = delta < -0.04 ? 'CRITICAL' : delta < 0 ? 'WARNING' : 'OK'
                const rcls  = delta < -0.04 ? 'crit' : delta < 0 ? 'warn' : 'ok'
                return (
                  <tr key={b.id}>
                    <td style={{ color: 'var(--text-2)' }}>#{i+1}</td>
                    <td style={{ fontSize: 10 }}>{b.name?.replace('_11kV','').replace('_415V','')}</td>
                    <td style={{ color: 'var(--text-2)' }}>{(b.vn_kv ?? 0).toFixed(1)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: rcls === 'crit' ? RED : rcls === 'warn' ? AMBER : TEAL }}>
                      {(b.vm_pu ?? 1).toFixed(4)}
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-1)' }}>
                      {(b.va_degree ?? 0).toFixed(2)}°
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: delta < 0 ? RED : TEAL }}>
                      {delta >= 0 ? '+' : ''}{(delta).toFixed(4)}
                    </td>
                    <td><span className={`pill ${rcls}`}>{risk}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Shared right sidebar ──────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
function RightSidebar({ trafos, feeders, alerts, grid }) {
  // Fetch capacitor state from backend once
  const [capState, setCapState] = useState(null)

  useEffect(() => {
    fetch('/api/v1/control/state')
      .then(r => r.json())
      .then(d => setCapState(d))
      .catch(() => {})
  }, [])

  const fault = useGridStore(s => s.getFault())

  return (
    <div className="ana-right">

      {/* Transformers */}
      <SectionHd title="Transformers" badge="live" badgeClass="live" />
      <div className="trafo-grid">
        {trafos.filter(t => t.name?.includes('20MVA')).slice(0, 2).map(t => {
          const cls = t.loading_pct > 100 ? 'crit' : t.loading_pct > 85 ? 'warn' : 'ok'
          return (
            <div className="trafo-card" key={t.id}>
              <div className="trafo-name">{t.name?.replace('_20MVA_33_11kV','')}</div>
              <div className="trafo-metrics">
                <div className="trafo-row">
                  <span className="trafo-row-lbl">Loading</span>
                  <span className={`trafo-row-val ${cls}`}>{(t.loading_pct ?? 0).toFixed(1)}%</span>
                </div>
                <div className="lbar" style={{ marginTop: 3 }}>
                  <div className={`lbar-fill ${cls}`} style={{ width: `${Math.min(100, t.loading_pct ?? 0)}%` }} />
                </div>
                <div className="trafo-row" style={{ marginTop: 4 }}>
                  <span className="trafo-row-lbl">LV voltage</span>
                  <span className={`trafo-row-val ${(t.vm_lv_pu??1) < 0.94 ? 'crit' : 'ok'}`}>
                    {(t.vm_lv_pu ?? 1).toFixed(4)} pu
                  </span>
                </div>
                <div className="trafo-row">
                  <span className="trafo-row-lbl">Loss</span>
                  <span className="trafo-row-val">{((t.pl_mw ?? 0)*1000).toFixed(1)} kW</span>
                </div>
                <div className="trafo-row">
                  <span className="trafo-row-lbl">Temp</span>
                  <span className={`trafo-row-val ${(t.temp_c??35) > 90 ? 'crit' : (t.temp_c??35) > 75 ? 'warn' : 'ok'}`}>
                    {(t.temp_c ?? 35).toFixed(1)} °C
                  </span>
                </div>
                <div className="trafo-row">
                  <span className="trafo-row-lbl">Tap</span>
                  <span className="trafo-row-val">{(t.tap ?? 1).toFixed(4)}</span>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Capacitor banks */}
      <SectionHd title="Capacitor banks" badge="reactive comp." />
      <div style={{ padding: '6px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {capState?.cap_states ? Object.entries(capState.cap_states).map(([name, on]) => (
          <div key={name} style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            background: 'var(--bg-3)', borderRadius: 6, padding: '5px 8px',
            borderLeft: `3px solid ${on ? TEAL : AMBER}`,
          }}>
            <div>
              <div style={{ fontSize: 10, color: 'var(--text-0)' }}>{name.replace('CAP_', '')}</div>
              <div style={{ fontSize: 9, color: 'var(--text-2)' }}>
                {name.includes('F3') ? '500 kVAr · F3 Ghusuri' : '250 kVAr · F5 Belilious'}
              </div>
            </div>
            <span className={`pill ${on ? 'ok' : 'warn'}`}>{on ? 'ON' : 'OFF'}</span>
          </div>
        )) : (
          <div className="empty">Loading…</div>
        )}
      </div>

      {/* Active fault */}
      {fault && (
        <>
          <SectionHd title="Active fault" badge={fault.severity?.toUpperCase()} badgeClass={fault.severity === 'critical' ? 'crit' : 'warn'} />
          <div style={{ padding: '8px 12px' }}>
            <div className={`fault-banner ${fault.severity}`}>
              <span className="fault-loc">{fault.location}</span>
              <span className="fault-desc">{fault.description}</span>
              <span className="fault-val">{fault.value}</span>
            </div>
          </div>
        </>
      )}

      {/* Feeders */}
      <SectionHd title="8 feeders — Salkia" badge={`${feeders.length} active`} />
      <div className="scroll-area" style={{ padding: '8px 12px' }}>
        <div className="feeder-list">
          {feeders.map(f => {
            const cls = sc(f.status)
            return (
              <div className={`feeder-card ${f.status}`} key={f.name}>
                <div className="feeder-top">
                  <div>
                    <div className="feeder-name">{f.name}</div>
                    <div className="feeder-type">{f.feeder_type} · LF {((f.load_factor ?? 0)*100).toFixed(0)}%</div>
                  </div>
                  <span className={`pill ${cls}`}>{(f.status ?? 'ok').toUpperCase()}</span>
                </div>
                <div className="lbar">
                  <div className={`lbar-fill ${cls}`} style={{ width: `${Math.min(100, f.loading_pct ?? 0)}%` }} />
                </div>
                <div className="feeder-metrics">
                  <span className="feeder-metric">Load <span>{(f.p_mw ?? 0).toFixed(2)} MW</span></span>
                  <span className="feeder-metric">Loading <span>{(f.loading_pct ?? 0).toFixed(1)}%</span></span>
                  <span className="feeder-metric">CB <span>{f.cb_closed ? 'CLOSED' : 'OPEN'}</span></span>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Alerts */}
      <SectionHd title="Recent alerts" badge={alerts.length} />
      <div className="scroll-area" style={{ padding: '8px 12px', maxHeight: 220 }}>
        {alerts.length === 0 ? (
          <div className="empty">No alerts — system nominal</div>
        ) : alerts.slice(0, 8).map((a, i) => (
          <div className={`alert-item ${a.severity}`} key={i}>
            <div className="alert-row1">
              <span className={`alert-badge ${a.severity}`}>{a.severity?.toUpperCase()}</span>
              <span className="alert-ts">{a.sim_time}</span>
            </div>
            <div className="alert-type">{a.type?.toUpperCase()}</div>
            <div className="alert-desc">{a.description}</div>
            <div className="alert-loc">{a.location}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Main AnalyticsPage ────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
export function AnalyticsPage() {
  const [tab, setTab] = useState('overview')
  const [summary, setSummary] = useState(null)

  const grid    = useGridStore(s => s.getGrid())
  const buses   = useGridStore(s => s.getBuses())
  const lines   = useGridStore(s => s.getLines())
  const trafos  = useGridStore(s => s.getTrafos())
  const feeders = useGridStore(s => s.getFeeders())
  const alerts  = useGridStore(s => s.alerts)

  // Fetch analytics summary periodically
  useEffect(() => {
    const load = () =>
      fetch('/api/v1/summary')
        .then(r => r.json())
        .then(setSummary)
        .catch(() => {})
    load()
    const id = setInterval(load, 10_000)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="ana-page" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>

      {/* Tab navigation */}
      <TabBar active={tab} onChange={setTab} />

      {/* Session summary banner (always visible) */}
      {summary && (
        <div style={{
          display: 'flex', gap: 16, padding: '6px 16px',
          background: 'var(--bg-1)', borderBottom: '1px solid var(--border-1)',
          fontSize: 10, color: 'var(--text-2)', flexShrink: 0, alignItems: 'center',
        }}>
          <span style={{ color: 'var(--text-1)', fontWeight: 600 }}>Session ({summary.period_minutes} min):</span>
          <span>Avg load <b style={{ color: TEAL }}>{summary.avg_load_mw} MW</b></span>
          <span>Peak <b style={{ color: AMBER }}>{summary.peak_load_mw} MW</b></span>
          <span>Avg loss <b style={{ color: AMBER }}>{summary.avg_loss_pct}%</b></span>
          <span>Avg freq <b style={{ color: TEAL }}>{summary.avg_frequency_hz} Hz</b></span>
          <span>Avg PF <b style={{ color: TEAL }}>{summary.avg_power_factor}</b></span>
          <span>Fault events <b style={{ color: summary.fault_events > 0 ? RED : TEAL }}>{summary.fault_events}</b></span>
          <span>Alerts <b style={{ color: summary.alert_count > 0 ? AMBER : TEAL }}>{summary.alert_count}</b></span>
        </div>
      )}

      {/* KPI strip */}
      <KpiStrip grid={grid} buses={buses} lines={lines} trafos={trafos} alerts={alerts} />

      {/* Tab content */}
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex' }}>
        {tab === 'overview'      && <OverviewTab     grid={grid} buses={buses} lines={lines} trafos={trafos} feeders={feeders} alerts={alerts} />}
        {tab === 'transformers'  && <TransformersTab trafos={trafos} buses={buses} />}
        {tab === 'buses_lines'   && <BusesLinesTab   buses={buses} lines={lines} />}
        {tab === 'feeders'       && <FeedersTab       feeders={feeders} lines={lines} buses={buses} />}
        {tab === 'power_quality' && <PowerQualityTab  grid={grid} buses={buses} lines={lines} />}
      </div>
    </div>
  )
}
