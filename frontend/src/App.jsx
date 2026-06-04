// janus/frontend/src/App.jsx
import { useState, useEffect } from 'react'
import { useWebSocket } from './hooks/useWebSocket'
import { useGridStore } from './store/gridStore'
import { AnalyticsPage } from './components/analytics/AnalyticsPage'
import { ManagementPage } from './components/management/ManagementPage'
import { TopologyDiagram } from './components/topology/TopologyDiagram'
import './index.css'

export default function App() {
  const [page, setPage] = useState('analytics')
  const [clock, setClock] = useState('')
  useWebSocket()
  const { connected, snapshot, activeScenario, setScenario } = useGridStore()
  const grid = snapshot?.grid ?? {}
  const fault = snapshot?.fault ?? null
  const simTime = snapshot?.sim_time ?? '--:-- IST'

  useEffect(() => {
    const t = setInterval(() => {
      setClock(new Date().toLocaleTimeString('en-IN', { hour12: false }))
    }, 1000)
    return () => clearInterval(t)
  }, [])

  const threatLevel = !grid.total_load_mw ? 'nominal'
    : fault?.severity === 'critical' ? 'critical'
    : fault?.severity === 'warning' ? 'elevated'
    : 'nominal'

  const scenarios = [
    { id: null,                label: 'Normal operation' },
    { id: 'overload_f3',       label: 'Overload — F3 Ghusuri' },
    { id: 'low_voltage_f8',    label: 'Low voltage — F8 Nischinda' },
    { id: 'transformer_stress',label: 'Transformer stress — peak load' },
    { id: 'power_quality',     label: 'Power quality — Market feeder' },
  ]

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
            </svg>
          </div>
          <div>
            <div className="brand-name">JANUS <span>by Nyther</span></div>
            <div className="brand-sub">CESC Salkia 33/11kV · Howrah, WB</div>
          </div>
        </div>

        <div className={`threat-pill threat-${threatLevel}`}>
          <div className={`tdot tdot-${threatLevel}`} />
          <span className="threat-lbl">System</span>
          <span className="threat-val">{threatLevel.toUpperCase()}</span>
        </div>

        <nav className="nav">
          {['analytics', 'management', 'topology'].map(p => (
            <button key={p} className={`nav-btn ${page === p ? 'active' : ''}`}
              onClick={() => setPage(p)}>
              {p.charAt(0).toUpperCase() + p.slice(1)}
            </button>
          ))}
        </nav>

        <div className="topbar-right">
          <div className="top-kpi">
            <div className={`kpi-val ${Math.abs((grid.frequency_hz ?? 50) - 50) > 0.2 ? 'warn' : 'ok'}`}>
              {(grid.frequency_hz ?? 50).toFixed(3)} Hz
            </div>
            <div className="kpi-lbl">frequency</div>
          </div>
          <div className="top-kpi">
            <div className="kpi-val">{(grid.total_load_mw ?? 0).toFixed(2)} MW</div>
            <div className="kpi-lbl">feeder load</div>
          </div>
          <div className="top-kpi">
            <div className={`kpi-val ${(grid.loss_pct ?? 0) > 12 ? 'warn' : 'ok'}`}>
              {(grid.loss_pct ?? 0).toFixed(1)}%
            </div>
            <div className="kpi-lbl">T&D loss</div>
          </div>
          <div className="divider" />
          <div className="top-kpi">
            <div className="kpi-val mono">{simTime}</div>
            <div className="kpi-lbl">sim time (IST)</div>
          </div>

          {/* <select className="scenario-select"
            value={activeScenario ?? ''}
            onChange={e => setScenario(e.target.value || null)}>
            {scenarios.map(s => (
              <option key={s.id ?? 'null'} value={s.id ?? ''}>
                {s.label}
              </option>
            ))}
          </select> */}

          <div className={`ws-badge ${connected ? 'ok' : 'err'}`}>
            {connected ? 'LIVE' : 'RECONNECTING...'}
          </div>
          <div className="clock mono">{clock}</div>
        </div>
      </header>

      <main className="main-content">
        {page === 'analytics'  && <AnalyticsPage />}
        {page === 'management' && <ManagementPage />}
        {page === 'topology'   && <TopologyDiagram />}
      </main>
    </div>
  )
}
