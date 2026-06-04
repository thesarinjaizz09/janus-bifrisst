// janus/frontend/src/components/topology/TopologyDiagram.jsx
// Interactive Single-Line Diagram (SLD) for CESC Salkia 33/11kV substation
// Elements are colour-coded by status and clickable for deep-dive inspection.

import { useState, useEffect, useCallback, useRef } from 'react'
import { useGridStore } from '../../store/gridStore'

// ── Colour palette (matches CSS variables) ────────────────────────────────────
const C = {
  ok: '#00c9a7',
  warn: '#f5a623',
  crit: '#e74c3c',
  high: '#9b59b6',
  dim: '#334155',
  bus33: '#3a86ff',
  bus11: '#00c9a7',
  bus415: '#f5a623',
  bg: '#0f172a',
  panel: '#1e293b',
  border: '#334155',
  text: '#94a3b8',
  textLt: '#cbd5e1',
  switch: '#475569',
  closed: '#00c9a7',
  open: '#f5a623',
}

// ── Fixed SLD positions (1400 × 820 canvas) ──────────────────────────────────
const NODE_POS = {
  // 33kV level
  grid_source: { x: 700, y: 35, type: 'source' },
  incomer_line: { x: 700, y: 85, type: 'line33' },
  busbar_33kV: { x: 700, y: 128, type: 'bus33' },
  // Transformers
  T1: { x: 330, y: 185, type: 'trafo' },
  T2: { x: 1070, y: 185, type: 'trafo' },
  // 11kV busbars
  bus11_T1: { x: 330, y: 250, type: 'bus11' },
  bus11_T2: { x: 1070, y: 250, type: 'bus11' },
  bus_coupler: { x: 700, y: 250, type: 'switch' },
  // Feeder heads (T1 side: F1, F2, F4, F7 | T2 side: F3, F5, F6, F8)
  'CB_F1_SalkiaMain': { x: 95, y: 300, type: 'cb' },
  'CB_F2_RKP': { x: 215, y: 300, type: 'cb' },
  'CB_F4_Market': { x: 335, y: 300, type: 'cb' },
  'CB_F7_StationRd': { x: 455, y: 300, type: 'cb' },
  'CB_F3_Ghusuri': { x: 815, y: 300, type: 'cb' },
  'CB_F5_Belilious': { x: 945, y: 300, type: 'cb' },
  'CB_F6_HariharSeth': { x: 1065, y: 300, type: 'cb' },
  'CB_F8_Nischinda': { x: 1185, y: 300, type: 'cb' },
}

// ── Feeder segment layout ─────────────────────────────────────────────────────
const FEEDERS_LAYOUT = [
  { id: 'F1_SalkiaMain', x: 95, label: 'F1 Main', segs: 7, bus: 'T1' },
  { id: 'F2_RKP', x: 215, label: 'F2 RKP', segs: 6, bus: 'T1' },
  { id: 'F4_Market', x: 335, label: 'F4 Market', segs: 5, bus: 'T1' },
  { id: 'F7_StationRd', x: 455, label: 'F7 Station', segs: 5, bus: 'T1' },
  { id: 'F3_Ghusuri', x: 815, label: 'F3 Ghusuri', segs: 6, bus: 'T2' },
  { id: 'F5_Belilious', x: 945, label: 'F5 Belilious', segs: 7, bus: 'T2' },
  { id: 'F6_HariharSeth', x: 1065, label: 'F6 Harihar', segs: 6, bus: 'T2' },
  { id: 'F8_Nischinda', x: 1185, label: 'F8 Nisc.', segs: 6, bus: 'T2' },
]

const SEG_STEP = 62      // pixels per segment
const SEG_START_Y = 340  // first segment start

// ── Status colour ─────────────────────────────────────────────────────────────
function statusCol(status, fallback = C.ok) {
  switch (status) {
    case 'critical': return C.crit
    case 'warning': return C.warn
    case 'overload': return C.crit
    case 'isolated': return C.dim
    case 'high': return C.high
    default: return fallback
  }
}

// ── Transformer symbol ────────────────────────────────────────────────────────
function TrafoSymbol({ cx, cy, loading, status, name, onClick }) {
  const col = statusCol(status, C.bus11)
  const r = 20
  return (
    <g onClick={onClick} style={{ cursor: 'pointer' }} role="button" aria-label={name}>
      {/* Drop-shadow glow */}
      <circle cx={cx} cy={cy - r} r={r + 1} fill="none" stroke={col} strokeWidth="1" opacity="0.25" />
      <circle cx={cx} cy={cy + r} r={r + 1} fill="none" stroke={col} strokeWidth="1" opacity="0.25" />
      {/* Main circles */}
      <circle cx={cx} cy={cy - r} r={r} fill={C.panel} stroke={col} strokeWidth="1.8" />
      <circle cx={cx} cy={cy + r} r={r} fill={C.panel} stroke={col} strokeWidth="1.8" />
      {/* Label */}
      <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle"
        fontSize="8" fill={col} fontFamily="monospace" fontWeight="600">
        {name.replace('_20MVA_33_11kV', '')}
      </text>
      {/* Loading bar */}
      <rect x={cx - 16} y={cy + r + 3} width={32} height={4} rx={2} fill={C.dim} />
      <rect x={cx - 16} y={cy + r + 3}
        width={Math.min(32, 32 * (loading ?? 0) / 100)} height={4} rx={2} fill={col} />
      <text x={cx} y={cy + r + 14} textAnchor="middle" fontSize="7.5"
        fill={col} fontFamily="monospace">{(loading ?? 0).toFixed(1)}%</text>
    </g>
  )
}

// ── Bus symbol ────────────────────────────────────────────────────────────────
function BusBar({ x1, y, x2, vm_pu, label, kv, onClick }) {
  const col = vm_pu < 0.94 ? C.crit : vm_pu > 1.06 ? C.high : kv === 33 ? C.bus33 : C.bus11
  return (
    <g onClick={onClick} style={{ cursor: 'pointer' }}>
      <rect x={x1} y={y - 3} width={x2 - x1} height={6} rx={3}
        fill={col} opacity="0.85" />
      {label && (
        <text x={(x1 + x2) / 2} y={y - 8} textAnchor="middle"
          fontSize="8.5" fill={col} fontFamily="monospace">{label}</text>
      )}
      {vm_pu != null && (
        <text x={(x1 + x2) / 2} y={y + 14} textAnchor="middle"
          fontSize="8" fill={col} fontFamily="monospace">
          {vm_pu.toFixed(4)} pu
        </text>
      )}
    </g>
  )
}

// ── Circuit breaker symbol ────────────────────────────────────────────────────
function CB({ cx, cy, closed, label, onClick }) {
  const col = closed ? C.closed : C.open
  return (
    <g onClick={onClick} style={{ cursor: 'pointer' }} aria-label={`CB ${label}`}>
      <rect x={cx - 7} y={cy - 7} width={14} height={14} rx={2}
        fill={C.panel} stroke={col} strokeWidth="1.5" />
      {closed
        ? <line x1={cx} y1={cy - 4} x2={cx} y2={cy + 4} stroke={col} strokeWidth="2" />
        : <line x1={cx - 4} y1={cy - 4} x2={cx + 4} y2={cy + 2} stroke={col} strokeWidth="2" />
      }
      {label && (
        <text x={cx} y={cy + 16} textAnchor="middle" fontSize="7"
          fill={col} fontFamily="monospace">{label}</text>
      )}
    </g>
  )
}

// ── DTR symbol ────────────────────────────────────────────────────────────────
function DTR({ cx, cy, vm_lv, loading, onClick }) {
  const col = vm_lv < 0.94 ? C.crit : loading > 90 ? C.warn : C.bus415
  const r = 7
  return (
    <g onClick={onClick} style={{ cursor: 'pointer' }}>
      <rect x={cx - r} y={cy - r} width={r * 2} height={r * 2} rx={2}
        fill={C.panel} stroke={col} strokeWidth="1.4" />
      <text x={cx} y={cy + 1} textAnchor="middle" dominantBaseline="middle"
        fontSize="6" fill={col} fontFamily="monospace">T</text>
    </g>
  )
}

// ── Source (grid) symbol ──────────────────────────────────────────────────────
function GridSource({ cx, cy, onClick }) {
  return (
    <g onClick={onClick} style={{ cursor: 'pointer' }}>
      <circle cx={cx} cy={cy} r={18} fill={C.panel} stroke={C.bus33} strokeWidth="1.8" />
      <text x={cx} y={cy - 3} textAnchor="middle" fontSize="9" fill={C.bus33} fontFamily="monospace" fontWeight="700">~</text>
      <text x={cx} y={cy + 8} textAnchor="middle" fontSize="6.5" fill={C.bus33} fontFamily="monospace">33kV</text>
    </g>
  )
}

// ── Inspector Panel ───────────────────────────────────────────────────────────
function InspectorPanel({ selected, onClose }) {
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!selected) { setDetail(null); return }
    setLoading(true)
    const { type, name } = selected
    fetch(`/api/v1/inspect/${type}/${encodeURIComponent(name)}`)
      .then(r => r.json())
      .then(d => { setDetail(d); setLoading(false) })
      .catch(() => setLoading(false))
  }, [selected?.name, selected?.type])

  if (!selected) return null

  const rows = detail && !loading
    ? Object.entries(detail).filter(([k]) => k !== 'type' && k !== 'name' && k !== 'error')
    : []

  const fmtVal = (v) => {
    if (typeof v === 'boolean') return v ? 'YES' : 'NO'
    if (Array.isArray(v)) return v.join(', ')
    if (typeof v === 'number') return v.toFixed(4)
    return String(v)
  }

  return (
    <div style={{
      position: 'absolute', right: 12, top: 12, width: 260,
      background: C.panel, border: `1px solid ${C.border}`,
      borderRadius: 8, padding: 14, zIndex: 20,
      boxShadow: '0 4px 24px rgba(0,0,0,0.5)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div>
          <div style={{ fontSize: 11, color: C.text, fontFamily: 'monospace', textTransform: 'uppercase' }}>
            {selected.type}
          </div>
          <div style={{ fontSize: 13, color: C.textLt, fontWeight: 700, fontFamily: 'monospace', wordBreak: 'break-all' }}>
            {selected.name}
          </div>
        </div>
        <button onClick={onClose} style={{
          background: 'none', border: 'none', color: C.text,
          fontSize: 18, cursor: 'pointer', padding: 2,
        }}>✕</button>
      </div>
      {loading && <div style={{ color: C.text, fontSize: 11, fontFamily: 'monospace' }}>Loading…</div>}
      {rows.map(([k, v]) => (
        <div key={k} style={{
          display: 'flex', justifyContent: 'space-between',
          padding: '3px 0', borderBottom: `1px solid ${C.dim}`,
        }}>
          <span style={{ fontSize: 10, color: C.text, fontFamily: 'monospace' }}>{k}</span>
          <span style={{
            fontSize: 10, color: C.textLt, fontFamily: 'monospace',
            maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'right',
          }}>{fmtVal(v)}</span>
        </div>
      ))}
    </div>
  )
}

// ── Legend ────────────────────────────────────────────────────────────────────
function Legend() {
  const items = [
    { col: C.ok, label: 'Normal' },
    { col: C.warn, label: 'Warning' },
    { col: C.crit, label: 'Critical' },
    { col: C.high, label: 'Overvoltage' },
    { col: C.dim, label: 'Isolated/Open' },
  ]
  return (
    <div style={{
      display: 'flex', gap: 12, padding: '6px 14px', background: C.panel,
      borderBottom: `1px solid ${C.border}`, alignItems: 'center'
    }}>
      <span style={{ fontSize: 9, color: C.text, fontFamily: 'monospace', textTransform: 'uppercase' }}>Legend</span>
      {items.map(i => (
        <div key={i.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <div style={{ width: 10, height: 10, borderRadius: 2, background: i.col }} />
          <span style={{ fontSize: 9, color: C.text, fontFamily: 'monospace' }}>{i.label}</span>
        </div>
      ))}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════════
// Main Topology Diagram Component
// ═══════════════════════════════════════════════════════════════════════════════

export function TopologyDiagram() {
  const [topoData, setTopoData] = useState(null)
  const [selected, setSelected] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStart = useRef(null)
  const svgRef = useRef(null)

  const snap = useGridStore(s => s.snapshot)
  const feeders = useGridStore(s => s.getFeeders ? s.getFeeders() : (snap?.feeders ?? []))
  const trafos = useGridStore(s => s.getTrafos ? s.getTrafos() : (snap?.trafos ?? []))
  const buses = useGridStore(s => snap?.buses ?? [])
  const lines = useGridStore(s => snap?.lines ?? [])

  useEffect(() => {
    const fdata = feederMap ? feeders.map(f => ({ ...f, ...feederMap[f.name] })) : feeders
    console.log(fdata[2])
  }, [feeders])

  // Poll topology API
  useEffect(() => {
    const fetchTopo = () => {
      fetch('/api/v1/topology')
        .then(r => r.json())
        .then(setTopoData)
        .catch(() => { })
    }
    fetchTopo()
    const id = setInterval(fetchTopo, 4000)
    return () => clearInterval(id)
  }, [])

  // Build voltage lookup
  const busVm = {}
  buses.forEach(b => { busVm[b.name.toLowerCase()] = b.vm_pu })

  const getVm = (name) => busVm[name.toLowerCase()] ?? 1.0

  // Feeder state lookup
  const feederMap = {}
  feeders.forEach(f => { feederMap[f.name] = f })

  // Trafo lookup
  const trafoMap = {}
  trafos.forEach(t => { trafoMap[t.name] = t })

  const mainT1 = trafos.find(t => t.name?.includes('T1')) ?? {}
  const mainT2 = trafos.find(t => t.name?.includes('T2')) ?? {}

  // CB states
  const cbStates = topoData?.cb_states ?? {}
  const tapStates = topoData?.tap_states ?? {}

  const sel = useCallback((type, name) => {
    setSelected(prev => (prev?.name === name ? null : { type, name }))
  }, [])

  // Pan/zoom handlers
  const onMouseDown = (e) => {
    if (e.button !== 0) return
    dragStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y }
    setDragging(true)
  }
  const onMouseMove = (e) => {
    if (!dragging || !dragStart.current) return
    setPan({ x: e.clientX - dragStart.current.x, y: e.clientY - dragStart.current.y })
  }
  const onMouseUp = () => { setDragging(false); dragStart.current = null }
  const onWheel = (e) => {
    e.preventDefault()
    setZoom(z => Math.min(3, Math.max(0.4, z - e.deltaY * 0.001)))
  }

  const vm33 = getVm('salkia_33kv_busbar')
  const vm11T1 = getVm('salkia_11kv_t1')
  const vm11T2 = getVm('salkia_11kv_t2')

  const T1col = statusCol(mainT1.loading_pct > 100 ? 'critical' : mainT1.loading_pct > 85 ? 'warning' : 'ok', C.bus11)
  const T2col = statusCol(mainT2.loading_pct > 100 ? 'critical' : mainT2.loading_pct > 85 ? 'warning' : 'ok', C.bus11)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: C.bg, borderRadius: 8, overflow: 'hidden', position: 'relative' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 14px', background: C.panel, borderBottom: `1px solid ${C.border}` }}>
        <div>
          <span style={{ fontSize: 12, color: C.textLt, fontWeight: 700, fontFamily: 'monospace' }}>
            SLD — CESC Salkia 33/11kV
          </span>
          <span style={{ fontSize: 10, color: C.text, marginLeft: 12, fontFamily: 'monospace' }}>
            Click any element to inspect · Scroll to zoom · Drag to pan
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setZoom(z => Math.min(3, z + 0.2))}
            style={{ background: C.dim, border: 'none', color: C.textLt, borderRadius: 4, padding: '3px 8px', cursor: 'pointer', fontSize: 12 }}>+</button>
          <button onClick={() => setZoom(1)}
            style={{ background: C.dim, border: 'none', color: C.textLt, borderRadius: 4, padding: '3px 8px', cursor: 'pointer', fontSize: 10 }}>Reset</button>
          <button onClick={() => setZoom(z => Math.max(0.4, z - 0.2))}
            style={{ background: C.dim, border: 'none', color: C.textLt, borderRadius: 4, padding: '3px 8px', cursor: 'pointer', fontSize: 12 }}>−</button>
        </div>
      </div>

      <Legend />

      {/* SVG Canvas */}
      <div style={{ flex: 1, overflow: 'hidden', position: 'relative', cursor: dragging ? 'grabbing' : 'grab' }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onWheel={onWheel}
      >
        <svg ref={svgRef} width="100%" height="100%" style={{ display: 'block' }}>
          <defs>
            <filter id="glow">
              <feGaussianBlur stdDeviation="2" result="coloredBlur" />
              <feMerge><feMergeNode in="coloredBlur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>

          <g transform={`translate(${pan.x},${pan.y}) scale(${zoom})`}>
            {/* ── Background grid ── */}
            <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1e293b" strokeWidth="0.5" />
            </pattern>
            <rect width="1400" height="860" fill="url(#grid)" />

            {/* ── 33kV Grid Source ── */}
            <GridSource cx={700} cy={40} onClick={() => sel('bus', 'WBSETCL_33kV_Infeed')} />

            {/* ── Incomer line: source → 33kV bus ── */}
            <line x1={700} y1={60} x2={700} y2={124} stroke={C.bus33} strokeWidth="2.5" />
            <text x={715} y={95} fontSize="8" fill={C.bus33} fontFamily="monospace">4.5 km ACSR Dog</text>

            {/* ── 33kV Busbar ── */}
            <BusBar x1={200} y={128} x2={1200} vm_pu={vm33}
              label="33 kV Busbar — Salkia" kv={33}
              onClick={() => sel('bus', 'salkia_33kv_busbar')} />

            {/* ── 33kV → T1 connection ── */}
            <line x1={330} y1={128} x2={330} y2={165} stroke={C.bus33} strokeWidth="2" />
            {/* ── 33kV → T2 connection ── */}
            <line x1={1070} y1={128} x2={1070} y2={165} stroke={C.bus33} strokeWidth="2" />

            {/* ── Transformers ── */}
            <TrafoSymbol cx={330} cy={200}
              loading={mainT1.loading_pct ?? 0}
              status={mainT1.loading_pct > 100 ? 'critical' : mainT1.loading_pct > 85 ? 'warning' : 'ok'}
              name={mainT1.name ?? 'T1'}
              onClick={() => sel('transformer', mainT1.name ?? 'T1_20MVA_33_11kV')} />
            <text x={330} y={248} textAnchor="middle" fontSize="7.5" fill={C.text} fontFamily="monospace">
              Tap {(tapStates['T1_20MVA_33_11kV'] ?? 0) >= 0 ? '+' : ''}{tapStates['T1_20MVA_33_11kV'] ?? 0}
            </text>

            <TrafoSymbol cx={1070} cy={200}
              loading={mainT2.loading_pct ?? 0}
              status={mainT2.loading_pct > 100 ? 'critical' : mainT2.loading_pct > 85 ? 'warning' : 'ok'}
              name={mainT2.name ?? 'T2'}
              onClick={() => sel('transformer', mainT2.name ?? 'T2_20MVA_33_11kV')} />
            <text x={1070} y={248} textAnchor="middle" fontSize="7.5" fill={C.text} fontFamily="monospace">
              Tap {(tapStates['T2_20MVA_33_11kV'] ?? 0) >= 0 ? '+' : ''}{tapStates['T2_20MVA_33_11kV'] ?? 0}
            </text>

            {/* ── 11kV Busbars ── */}
            {/* T1 side: x 60 → 570 */}
            <BusBar x1={60} y={258} x2={560} vm_pu={vm11T1}
              label="11 kV Bus — T1" kv={11}
              onClick={() => sel('bus', 'salkia_11kv_t1')} />
            {/* T2 side: x 840 → 1340 */}
            <BusBar x1={840} y={258} x2={1340} vm_pu={vm11T2}
              label="11 kV Bus — T2" kv={11}
              onClick={() => sel('bus', 'salkia_11kv_t2')} />

            {/* ── Bus coupler (NOP) ── */}
            <line x1={560} y1={258} x2={630} y2={258} stroke={cbStates['BC_11kV_NOP'] ? C.ok : C.open} strokeWidth="1.5" strokeDasharray={cbStates['BC_11kV_NOP'] ? '' : '4 3'} />
            <CB cx={700} cy={258} closed={!!cbStates['BC_11kV_NOP']}
              label="NOP" onClick={() => sel('line', 'BC_11kV_NOP')} />
            <line x1={770} y1={258} x2={840} y2={258} stroke={cbStates['BC_11kV_NOP'] ? C.ok : C.open} strokeWidth="1.5" strokeDasharray={cbStates['BC_11kV_NOP'] ? '' : '4 3'} />
            <text x={700} y={278} textAnchor="middle" fontSize="7.5" fill={C.open} fontFamily="monospace">Bus Coupler NOP</text>

            {/* ── 8 Feeders ── */}
            {FEEDERS_LAYOUT.map((feeder) => {
              const fdata = feederMap[feeder.id] ?? {}
              const cbClosed = cbStates[`CB_${feeder.id}`] !== false
              const fCol = statusCol(fdata.status, C.ok)
              const lineCol = cbClosed ? fCol : C.dim

              return (
                <g key={feeder.id}>
                  {/* Drop from 11kV bus to CB */}
                  <line x1={feeder.x} y1={258} x2={feeder.x} y2={292}
                    stroke={lineCol} strokeWidth="1.8" />

                  {/* Feeder CB */}
                  <CB cx={feeder.x} cy={305}
                    closed={cbClosed}
                    label={feeder.label}
                    onClick={() => sel('line', `CB_${feeder.id}`)} />

                  {/* Feeder line from CB down */}
                  <line x1={feeder.x} y1={318} x2={feeder.x} y2={SEG_START_Y}
                    stroke={lineCol} strokeWidth="1.8"
                    strokeDasharray={cbClosed ? '' : '5 4'} />

                  {/* Segment dots with DTRs */}
                  {Array.from({ length: feeder.segs }, (_, i) => {
                    const sy = SEG_START_Y + i * SEG_STEP
                    const ey = sy + SEG_STEP - 8
                    const dtrY = sy + (SEG_STEP - 8) / 2
                    const segVm = 1.0 - (i * 0.008) * (fdata.load_factor ?? 0.8)
                    const segCol = segVm < 0.94 ? C.crit : segVm < 0.97 ? C.warn : lineCol
                    return (
                      <g key={i}>
                        {/* Segment line */}
                        <line x1={feeder.x} y1={sy} x2={feeder.x} y2={ey}
                          stroke={segCol} strokeWidth="1.5"
                          strokeDasharray={cbClosed ? '' : '5 4'} />
                        {/* Bus dot */}
                        <circle cx={feeder.x} cy={sy} r={3.5}
                          fill={segCol} opacity="0.9" />
                        {/* DTR hanging off */}
                        <line x1={feeder.x} y1={dtrY} x2={feeder.x + 16} y2={dtrY}
                          stroke={segCol} strokeWidth="1" />
                        <DTR cx={feeder.x + 24} cy={dtrY}
                          vm_lv={segVm} loading={(fdata.loading_pct ?? 0) * 0.85}
                          onClick={() => sel('transformer', `${feeder.id}_S${i + 1}_DTR`)} />
                        {/* kV label on last segment */}
                        {i === feeder.segs - 1 && (
                          <text x={feeder.x - 5} y={ey + 14} textAnchor="end"
                            fontSize="7" fill={segCol} fontFamily="monospace">
                            {segVm.toFixed(3)} pu
                          </text>
                        )}
                      </g>
                    )
                  })}

                  {/* Feeder label at bottom */}
                  <text x={feeder.x} y={SEG_START_Y + feeder.segs * SEG_STEP + 6}
                    textAnchor="middle" fontSize="8" fill={fCol}
                    fontFamily="monospace" fontWeight="600">
                    {(fdata.p_mw ?? 0).toFixed(2)} MW
                  </text>
                  <text x={feeder.x} y={SEG_START_Y + feeder.segs * SEG_STEP + 17}
                    textAnchor="middle" fontSize="7" fill={C.text} fontFamily="monospace">
                    {(fdata.loading_pct ?? 0).toFixed(1)}%
                  </text>
                </g>
              )
            })}

            {/* ── Capacitor banks ── */}
            {topoData?.cap_states?.['CAP_F3_Ghusuri'] !== undefined && (
              <g onClick={() => sel('capacitor', 'CAP_F3_Ghusuri')} style={{ cursor: 'pointer' }}>
                <rect x={830} y={390} width={22} height={16} rx={3}
                  fill={C.panel} stroke={topoData.cap_states['CAP_F3_Ghusuri'] ? C.ok : C.dim} strokeWidth="1.5" />
                <text x={841} y={401} textAnchor="middle" fontSize="7"
                  fill={topoData.cap_states['CAP_F3_Ghusuri'] ? C.ok : C.dim} fontFamily="monospace">C</text>
                <text x={841} y={414} textAnchor="middle" fontSize="7" fill={C.text} fontFamily="monospace">500kVAr</text>
              </g>
            )}
          </g>
        </svg>

        {/* Inspector overlay */}
        <InspectorPanel selected={selected} onClose={() => setSelected(null)} />
      </div>

      {/* Status bar */}
      <div style={{
        display: 'flex', gap: 20, padding: '5px 14px', background: C.panel,
        borderTop: `1px solid ${C.border}`, fontSize: 9, color: C.text, fontFamily: 'monospace'
      }}>
        <span>T1: {mainT1.loading_pct?.toFixed(1) ?? '--'}%</span>
        <span>T2: {mainT2.loading_pct?.toFixed(1) ?? '--'}%</span>
        <span>11kV T1: {vm11T1.toFixed(4)} pu</span>
        <span>11kV T2: {vm11T2.toFixed(4)} pu</span>
        <span style={{ marginLeft: 'auto' }}>Zoom {(zoom * 100).toFixed(0)}%</span>
      </div>
    </div>
  )
}
