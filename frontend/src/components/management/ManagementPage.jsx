// janus/frontend/src/components/management/ManagementPage.jsx
// Full grid management dashboard with:
//   - Equipment register (live)
//   - OLTC tap control (T1, T2)
//   - Feeder CB open/close
//   - Per-feeder load scaling
//   - Capacitor bank toggle
//   - Alarm threshold editor
//   - Demo scenario injector
//   - Alert log + operations log + grid health

import { useState, useEffect, useCallback } from 'react'
import { useGridStore } from '../../store/gridStore'

// ── Static equipment register ─────────────────────────────────────────────────
const EQUIPMENT = [
  { id: 'T1',         type: '33/11 kV · 20 MVA',   location: 'HV Bus',       trafoIdx: 0, baseTemp: 62, lastSvc: '2024-11-15' },
  { id: 'T2',         type: '33/11 kV · 20 MVA',   location: 'HV Bus',       trafoIdx: 1, baseTemp: 65, lastSvc: '2024-11-15' },
  { id: 'CB-33kV-1',  type: '33 kV SF6 CB',         location: 'Incomer 1',    status: 'closed',  lastSvc: '2025-01-10' },
  { id: 'CB-33kV-2',  type: '33 kV SF6 CB',         location: 'Incomer 2',    status: 'open',    lastSvc: '2025-01-10' },
  { id: 'CB-F1',      type: '11 kV VCB',            location: 'F1 Feeder',    status: 'closed',  lastSvc: '2025-02-05' },
  { id: 'CB-F2',      type: '11 kV VCB',            location: 'F2 Feeder',    status: 'closed',  lastSvc: '2025-02-05' },
  { id: 'CB-F3',      type: '11 kV VCB',            location: 'F3 Feeder',    status: 'closed',  lastSvc: '2025-02-05' },
  { id: 'CB-F4',      type: '11 kV VCB',            location: 'F4 Feeder',    status: 'closed',  lastSvc: '2025-02-05' },
  { id: 'CB-F5',      type: '11 kV VCB',            location: 'F5 Feeder',    status: 'closed',  lastSvc: '2025-03-01' },
  { id: 'CB-F6',      type: '11 kV VCB',            location: 'F6 Feeder',    status: 'closed',  lastSvc: '2025-03-01' },
  { id: 'CB-F7',      type: '11 kV VCB',            location: 'F7 Feeder',    status: 'closed',  lastSvc: '2025-03-01' },
  { id: 'CB-F8',      type: '11 kV VCB',            location: 'F8 Feeder',    status: 'closed',  lastSvc: '2025-03-01' },
  { id: 'CAP-F3',     type: 'Capacitor 500 kVAr',  location: 'F3 Ghusuri',   status: 'on',      lastSvc: '2025-01-20' },
  { id: 'CAP-F5',     type: 'Capacitor 250 kVAr',  location: 'F5 Hospital',  status: 'off',     lastSvc: '2025-01-20' },
  { id: 'Relay-OC1',  type: 'SIPROTEC OC/EF',      location: 'Incomer',      status: 'armed',   lastSvc: '2025-01-20' },
  { id: 'Relay-OC2',  type: 'SIPROTEC OC/EF',      location: 'Bus Coupler',  status: 'armed',   lastSvc: '2025-01-20' },
  { id: 'RTU-01',     type: 'SCADA RTU DNP3',       location: '33kV Panel',   status: 'online',  lastSvc: '2025-03-15' },
  { id: 'RTU-02',     type: 'SCADA RTU Modbus',     location: '11kV Panel',   status: 'online',  lastSvc: '2025-03-15' },
  { id: 'OLTC-T1',    type: 'On-Load Tap Changer',  location: 'T1',           status: 'tap 0',   lastSvc: '2024-10-20' },
  { id: 'OLTC-T2',    type: 'On-Load Tap Changer',  location: 'T2',           status: 'tap 0',   lastSvc: '2024-10-20' },
]

const FEEDERS_DEF = [
  { id: 'F1_SalkiaMain',  label: 'F1 Salkia Main Rd',  bus: 'T1' },
  { id: 'F2_RKP',         label: 'F2 Ramkrishnapur',   bus: 'T1' },
  { id: 'F3_Ghusuri',     label: 'F3 Ghusuri',         bus: 'T2' },
  { id: 'F4_Market',      label: 'F4 Salkia Market',   bus: 'T1' },
  { id: 'F5_Belilious',   label: 'F5 Belilious Rd',    bus: 'T2' },
  { id: 'F6_HariharSeth', label: 'F6 Harihar Seth Ln', bus: 'T2' },
  { id: 'F7_StationRd',   label: 'F7 Station Road',    bus: 'T1' },
  { id: 'F8_Nischinda',   label: 'F8 Nischinda',       bus: 'T2' },
]

const SCENARIOS = [
  { val: null,                label: 'Normal operation' },
  { val: 'overload_f3',       label: 'Overload — F3 Ghusuri' },
  { val: 'low_voltage_f8',    label: 'Low voltage — F8 Nischinda' },
  { val: 'transformer_stress',label: 'Transformer stress (system)' },
  { val: 'power_quality',     label: 'Power quality — F4 Market' },
]

// ── Helpers ───────────────────────────────────────────────────────────────────
const pill = (s) => {
  const cls = ['armed','online','closed','ok','on'].includes(s) ? 'ok'
    : ['open','off'].includes(s) ? 'warn' : 'info'
  return <span className={`pill ${cls}`}>{String(s).toUpperCase()}</span>
}

function LoadBar({ pct }) {
  const cls = pct > 100 ? 'crit' : pct > 85 ? 'warn' : 'ok'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div className="lbar" style={{ width: 64 }}>
        <div className={`lbar-fill ${cls}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10,
        color: cls === 'crit' ? 'var(--red)' : cls === 'warn' ? 'var(--amber)' : 'var(--text-1)' }}>
        {pct.toFixed(1)}%
      </span>
    </div>
  )
}

function post(url, body) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(r => r.json())
}

// ── OLTC Control ──────────────────────────────────────────────────────────────
function OLTCControl({ trafo, label, onRefresh }) {
  const [tap, setTap] = useState(0)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const apply = async () => {
    setBusy(true)
    try {
      await post('/api/v1/control/oltc', { trafo, tap_step: tap })
      setMsg(`Tap set to ${tap >= 0 ? '+' : ''}${tap}`)
      onRefresh?.()
    } catch { setMsg('Error') }
    setBusy(false)
    setTimeout(() => setMsg(''), 3000)
  }

  return (
    <div style={{ padding: '10px 0', borderBottom: '1px solid var(--border-0)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 11, color: 'var(--text-1)', fontFamily: 'var(--font-mono)', width: 90 }}>{label}</span>
        <span style={{ fontSize: 9, color: 'var(--text-2)' }}>OLTC ±2 steps (±5%)</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {[-2,-1,0,1,2].map(t => (
          <button key={t} onClick={() => setTap(t)}
            style={{
              width: 32, height: 26, borderRadius: 4, cursor: 'pointer', fontSize: 10,
              fontFamily: 'var(--font-mono)', fontWeight: tap === t ? 700 : 400,
              background: tap === t ? 'var(--teal-d)' : 'var(--bg-2)',
              border: tap === t ? '1px solid var(--teal)' : '1px solid var(--border-0)',
              color: tap === t ? 'var(--teal)' : 'var(--text-1)',
            }}>{t >= 0 ? `+${t}` : t}</button>
        ))}
        <button onClick={apply} disabled={busy}
          style={{ padding: '4px 12px', borderRadius: 4, cursor: busy ? 'not-allowed' : 'pointer',
            background: 'var(--teal-d)', border: '1px solid var(--teal)',
            color: 'var(--teal)', fontSize: 10, fontFamily: 'var(--font-mono)' }}>
          {busy ? '…' : 'Apply'}
        </button>
        {msg && <span style={{ fontSize: 10, color: 'var(--teal)', fontFamily: 'var(--font-mono)' }}>{msg}</span>}
      </div>
    </div>
  )
}

// ── Feeder CB + Scale Control ─────────────────────────────────────────────────
function FeederControl({ feeder, liveData, onRefresh }) {
  const [scale, setScale] = useState(100)
  const [cbOpen, setCbOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const p = liveData?.p_mw ?? 0
  const lp = liveData?.loading_pct ?? 0
  const closed = !cbOpen
  const cls = lp > 95 ? 'crit' : lp > 75 ? 'warn' : 'ok'

  const toggleCB = async () => {
    setBusy(true)
    const action = cbOpen ? 'close' : 'open'
    await post('/api/v1/control/breaker', { feeder: feeder.id, action })
    setCbOpen(!cbOpen)
    setBusy(false)
    onRefresh?.()
  }

  const applyScale = async () => {
    setBusy(true)
    await post('/api/v1/control/load_scale', { feeder: feeder.id, scale: scale / 100 })
    setBusy(false)
    onRefresh?.()
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0',
      borderBottom: '1px solid var(--border-0)' }}>
      {/* CB toggle */}
      <button onClick={toggleCB} disabled={busy}
        style={{
          width: 36, height: 22, borderRadius: 4, cursor: 'pointer', fontSize: 9,
          background: closed ? 'var(--teal-d)' : 'var(--amber-d)',
          border: closed ? '1px solid var(--teal)' : '1px solid var(--amber)',
          color: closed ? 'var(--teal)' : 'var(--amber)',
          fontFamily: 'var(--font-mono)',
        }}>{closed ? 'CL' : 'OP'}</button>

      {/* Name + load bar */}
      <span style={{ width: 130, fontSize: 10, color: closed ? 'var(--text-0)' : 'var(--text-2)',
        fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {feeder.label}
      </span>
      <div className="lbar" style={{ width: 60, opacity: closed ? 1 : 0.3 }}>
        <div className={`lbar-fill ${cls}`} style={{ width: `${Math.min(100, lp)}%` }} />
      </div>
      <span style={{ width: 40, fontSize: 10, fontFamily: 'var(--font-mono)',
        color: closed ? (cls === 'crit' ? 'var(--red)' : cls === 'warn' ? 'var(--amber)' : 'var(--text-1)') : 'var(--text-2)' }}>
        {p.toFixed(2)} MW
      </span>

      {/* Load scale */}
      <input type="range" min={0} max={200} step={10} value={scale}
        onChange={e => setScale(Number(e.target.value))}
        style={{ width: 70, accentColor: 'var(--teal)' }} />
      <span style={{ width: 34, fontSize: 10, fontFamily: 'var(--font-mono)', color: 'var(--text-1)' }}>
        {scale}%
      </span>
      <button onClick={applyScale} disabled={busy || !closed}
        style={{ padding: '2px 8px', borderRadius: 4, fontSize: 9, cursor: busy ? 'not-allowed' : 'pointer',
          background: 'var(--bg-2)', border: '1px solid var(--border-1)', color: 'var(--text-1)',
          fontFamily: 'var(--font-mono)' }}>Set</button>
    </div>
  )
}

// ── Capacitor Control ─────────────────────────────────────────────────────────
function CapControl({ cap_name, label, kvar, initialOn, onRefresh }) {
  const [on, setOn] = useState(initialOn)
  const [busy, setBusy] = useState(false)

  const toggle = async () => {
    setBusy(true)
    const action = on ? 'off' : 'on'
    await post('/api/v1/control/capacitor', { cap_name, action })
    setOn(!on)
    setBusy(false)
    onRefresh?.()
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0',
      borderBottom: '1px solid var(--border-0)' }}>
      <button onClick={toggle} disabled={busy}
        style={{
          width: 42, height: 22, borderRadius: 4, cursor: 'pointer', fontSize: 9,
          background: on ? 'var(--teal-d)' : 'var(--bg-2)',
          border: on ? '1px solid var(--teal)' : '1px solid var(--border-1)',
          color: on ? 'var(--teal)' : 'var(--text-2)',
          fontFamily: 'var(--font-mono)', fontWeight: 700,
        }}>{on ? 'ON' : 'OFF'}</button>
      <span style={{ fontSize: 10, color: on ? 'var(--text-0)' : 'var(--text-2)', fontFamily: 'var(--font-mono)' }}>
        {label}
      </span>
      <span style={{ fontSize: 9, color: 'var(--text-2)', marginLeft: 'auto', fontFamily: 'var(--font-mono)' }}>
        {kvar} kVAr
      </span>
    </div>
  )
}

// ── Alarm Threshold Editor ────────────────────────────────────────────────────
function LimitsPanel({ onRefresh }) {
  const [vmMin, setVmMin]     = useState(0.94)
  const [vmMax, setVmMax]     = useState(1.06)
  const [lineOl, setLineOl]   = useState(90)
  const [trafoOl, setTrafoOl] = useState(85)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg]   = useState('')

  const apply = async () => {
    setBusy(true)
    await post('/api/v1/control/limits', {
      vm_min: vmMin, vm_max: vmMax,
      overload_pct: lineOl, trafo_pct: trafoOl,
    })
    setMsg('Limits applied')
    setBusy(false)
    onRefresh?.()
    setTimeout(() => setMsg(''), 3000)
  }

  const inp = (label, val, setter, min, max, step) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
      <span style={{ width: 130, fontSize: 10, color: 'var(--text-1)', fontFamily: 'var(--font-mono)' }}>{label}</span>
      <input type="number" value={val} step={step} min={min} max={max}
        onChange={e => setter(Number(e.target.value))}
        style={{ width: 70, background: 'var(--bg-2)', border: '1px solid var(--border-1)',
          borderRadius: 4, padding: '2px 6px', color: 'var(--text-0)',
          fontFamily: 'var(--font-mono)', fontSize: 10 }} />
    </div>
  )

  return (
    <div>
      {inp('Voltage min (pu)', vmMin, setVmMin, 0.80, 0.98, 0.01)}
      {inp('Voltage max (pu)', vmMax, setVmMax, 1.02, 1.15, 0.01)}
      {inp('Line overload (%)', lineOl, setLineOl, 50, 120, 5)}
      {inp('Trafo overload (%)', trafoOl, setTrafoOl, 50, 120, 5)}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
        <button onClick={apply} disabled={busy}
          style={{ padding: '4px 14px', borderRadius: 4, cursor: 'pointer', fontSize: 10,
            background: 'var(--teal-d)', border: '1px solid var(--teal)', color: 'var(--teal)',
            fontFamily: 'var(--font-mono)' }}>Apply</button>
        {msg && <span style={{ fontSize: 10, color: 'var(--teal)', fontFamily: 'var(--font-mono)' }}>{msg}</span>}
      </div>
    </div>
  )
}

// ── Scenario Injector ─────────────────────────────────────────────────────────
function ScenarioPanel() {
  const [active, setActive] = useState(null)
  const [busy, setBusy] = useState(false)

  const apply = async (val) => {
    setBusy(true)
    await post('/api/v1/scenario', { scenario: val })
    setActive(val)
    setBusy(false)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {SCENARIOS.map(s => (
        <button key={String(s.val)} onClick={() => apply(s.val)} disabled={busy}
          style={{
            padding: '5px 10px', borderRadius: 4, cursor: 'pointer',
            textAlign: 'left', fontSize: 10, fontFamily: 'var(--font-mono)',
            background: active === s.val ? 'var(--teal-d)' : 'var(--bg-2)',
            border: active === s.val ? '1px solid var(--teal)' : '1px solid var(--border-1)',
            color: active === s.val ? 'var(--teal)' : 'var(--text-1)',
          }}>
          {active === s.val ? '▶ ' : ''}{s.label}
        </button>
      ))}
      <button onClick={async () => { await fetch('/api/v1/control/reset', { method: 'POST' }); setActive(null) }}
        style={{ padding: '5px 10px', borderRadius: 4, cursor: 'pointer', marginTop: 4,
          fontSize: 10, fontFamily: 'var(--font-mono)', background: 'var(--bg-2)',
          border: '1px solid var(--red)', color: 'var(--red)' }}>
        ↺ Reset All Controls
      </button>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════════
// Main ManagementPage
// ═══════════════════════════════════════════════════════════════════════════════

const LOG_ENTRIES = [
  { icon: 'ok', ts: '09:22', action: 'Daily energy report generated', detail: 'Total input: 84.2 MWh | Billed: 76.1 MWh | Loss: 9.6%' },
  { icon: 'ok', ts: '06:30', action: 'OLTC voltage regulation', detail: 'T1 OLTC adjusted tap -1 → 0. 11kV bus restored to 1.012 pu.' },
  { icon: 'warn', ts: '05:45', action: 'F3 Ghusuri — demand surge', detail: 'Industrial load surge 180% rated. Returned to normal in 4 min.' },
  { icon: 'ok', ts: '03:00', action: 'CB-F5 test switch', detail: 'Belilious Road feeder isolated for CB test. Restored in 3 min.' },
  { icon: 'info', ts: '00:01', action: 'Demand forecast updated', detail: 'JANUS load model retrained. Peak forecast: 11.2 MW at 20:00 IST.' },
]

export function ManagementPage() {
  const trafos  = useGridStore(s => s.getTrafos())
  const feeders = useGridStore(s => s.getFeeders())
  const fault   = useGridStore(s => s.getFault())
  const alerts  = useGridStore(s => s.alerts)
  const grid    = useGridStore(s => s.getGrid())
  const snap    = useGridStore(s => s.snapshot)

  const [logEntries, setLogEntries] = useState(LOG_ENTRIES)
  const [clockStr, setClockStr]     = useState('')
  const [activeTab, setActiveTab]   = useState('equipment')
  const [ticker, setTicker]         = useState(0)

  useEffect(() => {
    const t = setInterval(() => setClockStr(new Date().toLocaleTimeString('en-IN', { hour12: false })), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (fault) {
      setLogEntries(prev => {
        if (prev[0]?.action?.includes(fault.location)) return prev
        return [{
          icon: fault.severity === 'critical' ? 'crit' : 'warn',
          ts: snap?.sim_time ?? '--',
          action: `${fault.type?.toUpperCase()} — ${fault.location}`,
          detail: fault.description,
        }, ...prev].slice(0, 25)
      })
    }
  }, [fault?.location, fault?.type])

  const onRefresh = useCallback(() => setTicker(t => t + 1), [])

  // Build equipment rows with live trafo data
  const eqRows = EQUIPMENT.map(eq => {
    if (eq.trafoIdx !== undefined) {
      const t = trafos[eq.trafoIdx]
      const lp = t?.loading_pct ?? 0
      const temp = eq.baseTemp + Math.round((lp / 100) * 20)
      return { ...eq, loading: lp, status: lp > 100 ? 'overload' : lp > 85 ? 'loaded' : 'ok', temp }
    }
    return eq
  })

  // Pending actions
  const actions = []
  if (fault?.severity === 'critical')
    actions.push({ sev: 'crit', title: `Critical — ${fault.location}`, desc: fault.description })
  if ((grid.loss_pct ?? 0) > 12)
    actions.push({ sev: 'warn', title: 'T&D loss above WBERC target', desc: `Loss ${(grid.loss_pct ?? 0).toFixed(1)}% exceeds 9% target.` })
  if ((grid.power_factor ?? 1) < 0.88)
    actions.push({ sev: 'warn', title: 'Power factor below target', desc: `PF ${(grid.power_factor ?? 0).toFixed(3)} — consider enabling capacitor bank.` })
  if ((grid.max_line_loading_pct ?? 0) > 85)
    actions.push({ sev: 'warn', title: 'Line overload approaching', desc: `Max line loading ${(grid.max_line_loading_pct ?? 0).toFixed(1)}% — consider load transfer.` })
  actions.push({ sev: 'info', title: 'Monthly energy audit due', desc: 'Submit feeder-wise energy audit to WBERC by month-end.' })

  const feederMap = {}
  feeders.forEach(f => { feederMap[f.name] = f })

  const tabs = [
    { id: 'equipment', label: 'Equipment' },
    { id: 'control',   label: 'Control Panel' },
    { id: 'dispatch',  label: 'Load Dispatch' },
    { id: 'scenarios', label: 'Scenarios' },
  ]

  return (
    <div className="mgmt-page" style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: 12, height: '100%', overflow: 'hidden' }}>

      {/* ── LEFT ── */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflow: 'auto' }}>

        {/* Tab navigation */}
        <div style={{ display: 'flex', gap: 4, background: 'var(--bg-2)',
          borderRadius: 6, padding: 3, width: 'fit-content' }}>
          {tabs.map(t => (
            <button key={t.id} onClick={() => setActiveTab(t.id)}
              style={{
                padding: '4px 14px', borderRadius: 4, cursor: 'pointer', fontSize: 10,
                fontFamily: 'var(--font-mono)', border: 'none',
                background: activeTab === t.id ? 'var(--bg-3)' : 'transparent',
                color: activeTab === t.id ? 'var(--text-0)' : 'var(--text-2)',
                fontWeight: activeTab === t.id ? 700 : 400,
              }}>{t.label}</button>
          ))}
        </div>

        {/* Equipment Register */}
        {activeTab === 'equipment' && (
          <div className="card">
            <div className="card-hd">
              <span className="card-title">Equipment Register — Salkia 33/11kV</span>
              <span className="card-meta">live · {clockStr}</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Device ID</th><th>Type</th><th>Location</th>
                    <th>Loading</th><th>Temp (°C)</th><th>Last Service</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {eqRows.map(eq => (
                    <tr key={eq.id}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--teal)' }}>{eq.id}</td>
                      <td style={{ fontSize: 10, color: 'var(--text-1)' }}>{eq.type}</td>
                      <td style={{ fontSize: 10, color: 'var(--text-1)' }}>{eq.location}</td>
                      <td>{eq.loading != null ? <LoadBar pct={eq.loading} /> : <span style={{ color: 'var(--text-2)', fontSize: 10 }}>—</span>}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                        {eq.temp != null
                          ? <span style={{ color: eq.temp > 80 ? 'var(--red)' : eq.temp > 70 ? 'var(--amber)' : 'var(--text-1)' }}>{eq.temp}°C</span>
                          : '—'}
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-2)' }}>{eq.lastSvc}</td>
                      <td>{pill(eq.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Control Panel */}
        {activeTab === 'control' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* OLTC */}
            <div className="card">
              <div className="card-hd">
                <span className="card-title">OLTC Tap Control</span>
                <span className="card-meta">33/11kV Transformers</span>
              </div>
              <div className="card-body">
                <OLTCControl trafo="T1" label="T1 (20 MVA)" onRefresh={onRefresh} />
                <OLTCControl trafo="T2" label="T2 (20 MVA)" onRefresh={onRefresh} />
              </div>
            </div>

            {/* Capacitor banks */}
            <div className="card">
              <div className="card-hd">
                <span className="card-title">Capacitor Banks</span>
                <span className="card-meta">Reactive compensation</span>
              </div>
              <div className="card-body">
                <CapControl cap_name="CAP_F3_Ghusuri"   label="F3 Ghusuri (Industrial)" kvar={500} initialOn={true}  onRefresh={onRefresh} />
                <CapControl cap_name="CAP_F5_Belilious" label="F5 Belilious (Hospital)"  kvar={250} initialOn={false} onRefresh={onRefresh} />
              </div>
            </div>

            {/* Alarm thresholds */}
            <div className="card">
              <div className="card-hd">
                <span className="card-title">Alarm Thresholds</span>
                <span className="card-meta">Voltage · Overload limits</span>
              </div>
              <div className="card-body">
                <LimitsPanel onRefresh={onRefresh} />
              </div>
            </div>
          </div>
        )}

        {/* Load Dispatch */}
        {activeTab === 'dispatch' && (
          <div className="card">
            <div className="card-hd">
              <span className="card-title">Feeder CB & Load Scale Control</span>
              <span className="card-meta">live</span>
            </div>
            <div className="card-body">
              <div style={{ display: 'flex', gap: 6, fontSize: 9, color: 'var(--text-2)',
                fontFamily: 'var(--font-mono)', marginBottom: 6, paddingBottom: 4,
                borderBottom: '1px solid var(--border-0)' }}>
                <span style={{ width: 36 }}>CB</span>
                <span style={{ width: 130 }}>Feeder</span>
                <span style={{ width: 60 }}>Load bar</span>
                <span style={{ width: 40 }}>MW</span>
                <span style={{ width: 70 }}>Scale</span>
                <span style={{ width: 34 }}>%</span>
              </div>
              {FEEDERS_DEF.map(f => (
                <FeederControl key={f.id} feeder={f}
                  liveData={feederMap[f.id]} onRefresh={onRefresh} />
              ))}
              {feeders.some(f => (f.loading_pct ?? 0) > 85) && (
                <div className="rec-box" style={{ marginTop: 10 }}>
                  ⚠ Recommendation: {feeders.find(f => (f.loading_pct ?? 0) > 85)?.name} above 85%.
                  Consider sectionalising or load transfer via NOP tie switch.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Scenarios */}
        {activeTab === 'scenarios' && (
          <div className="card">
            <div className="card-hd">
              <span className="card-title">Demo Scenarios — Fault Injection</span>
              <span className="card-meta">training / commissioning</span>
            </div>
            <div className="card-body">
              <p style={{ fontSize: 10, color: 'var(--text-2)', marginBottom: 10, lineHeight: 1.5 }}>
                Inject controlled fault scenarios for operator training.
                Scenarios apply load modifications and trigger alerts.
              </p>
              <ScenarioPanel />
            </div>
          </div>
        )}
      </div>

      {/* ── RIGHT sidebar ── */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflow: 'auto' }}>

        {/* Pending actions */}
        <div className="card">
          <div className="card-hd">
            <span className="card-title">Pending Actions</span>
            <span className="card-meta">{actions.length} open</span>
          </div>
          <div className="card-body">
            {actions.map((a, i) => (
              <div className={`action-card ${a.sev}`} key={i}>
                <div className={`action-title ${a.sev}`}>{a.title}</div>
                <div className="action-desc">{a.desc}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Alert log */}
        <div className="card">
          <div className="card-hd">
            <span className="card-title">Alert Log</span>
            <span className="card-meta">{alerts.length} total</span>
          </div>
          <div style={{ padding: '8px 12px', maxHeight: 180, overflowY: 'auto' }}>
            {alerts.length === 0
              ? <div className="empty">No alerts — system nominal</div>
              : alerts.slice(0, 6).map((a, i) => (
                <div className={`alert-item ${a.severity}`} key={i}>
                  <div className="alert-row1">
                    <span className={`alert-badge ${a.severity}`}>{a.severity?.toUpperCase()}</span>
                    <span className="alert-ts">{a.sim_time}</span>
                  </div>
                  <div className="alert-type">{a.type?.toUpperCase().replace('_',' ')}</div>
                  <div className="alert-desc">{a.description}</div>
                </div>
              ))}
          </div>
        </div>

        {/* Grid health */}
        <div className="card">
          <div className="card-hd">
            <span className="card-title">Grid Health</span>
            <span className="card-meta">live · Salkia</span>
          </div>
          <div className="card-body">
            {[
              { label: 'Voltage band', val: (grid.vm_min_pu ?? 1) >= 0.94 ? `✓ ${(grid.vm_min_pu ?? 1).toFixed(4)} pu` : `✗ ${(grid.vm_min_pu ?? 0).toFixed(4)} pu`, ok: (grid.vm_min_pu ?? 1) >= 0.94 },
              { label: 'Frequency',    val: `${Math.abs((grid.frequency_hz ?? 50) - 50) <= 0.2 ? '✓' : '✗'} ${(grid.frequency_hz ?? 50).toFixed(3)} Hz`, ok: Math.abs((grid.frequency_hz ?? 50) - 50) <= 0.2 },
              { label: 'T&D Loss',     val: `${(grid.loss_pct ?? 0).toFixed(1)}% (tgt 9%)`, ok: (grid.loss_pct ?? 0) <= 12 },
              { label: 'T1 / T2',     val: `${(snap?.trafos?.[0]?.loading_pct ?? 0).toFixed(0)}% / ${(snap?.trafos?.[1]?.loading_pct ?? 0).toFixed(0)}%`, ok: (grid.max_trafo_loading_pct ?? 0) <= 85 },
              { label: 'Power factor', val: `${(grid.power_factor ?? 0).toFixed(3)} (≥0.90)`, ok: (grid.power_factor ?? 0) >= 0.88 },
              { label: 'Max line',     val: `${(grid.max_line_loading_pct ?? 0).toFixed(1)}% thermal`, ok: (grid.max_line_loading_pct ?? 0) <= 85 },
            ].map((row, i) => (
              <div className="signal-row" key={i}>
                <span className="signal-name" style={{ width: 100 }}>{row.label}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: row.ok ? 'var(--teal)' : 'var(--amber)' }}>{row.val}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Operations log */}
        <div className="card" style={{ flex: 1 }}>
          <div className="card-hd">
            <span className="card-title">Operations Log</span>
            <span className="card-meta">today · IST</span>
          </div>
          <div className="card-body scroll-area" style={{ maxHeight: 240 }}>
            {logEntries.map((e, i) => (
              <div className="log-item" key={i}>
                <div className={`log-icon ${e.icon}`}>
                  {e.icon === 'ok' ? '✓' : e.icon === 'warn' ? '!' : e.icon === 'crit' ? '✕' : 'i'}
                </div>
                <div className="log-body">
                  <div className="log-ts">{e.ts}</div>
                  <div className="log-action">{e.action}</div>
                  <div className="log-detail">{e.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
