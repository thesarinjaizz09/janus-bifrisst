// janus/frontend/src/store/gridStore.js
import { create } from 'zustand'

export const useGridStore = create((set, get) => ({
  // Connection
  connected: false,
  setConnected: (v) => set({ connected: v }),

  // Live data
  snapshot: null,
  history: [],   // last 180 snapshots = 6 min at 2s interval
  alerts: [],

  setSnapshot: (snap) => set((s) => {
    const history = [...s.history, snap].slice(-180)
    return { snapshot: snap, history }
  }),

  addAlert: (alert) => set((s) => ({
    alerts: [alert, ...s.alerts].slice(0, 100)
  })),

  // Demo scenario
  activeScenario: null,
  setScenario: async (scenario) => {
    await fetch('/api/v1/scenario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario }),
    })
    set({ activeScenario: scenario })
  },

  // Derived selectors (call as functions)
  getGrid: () => get().snapshot?.grid ?? {},
  getBuses: () => get().snapshot?.buses ?? [],
  getFeeders: () => get().snapshot?.feeders ?? [],
  getTrafos: () => get().snapshot?.trafos ?? [],
  getLines: () => get().snapshot?.lines ?? [],
  getFault: () => get().snapshot?.fault ?? null,
  getSimTime: () => get().snapshot?.sim_time ?? '--:--',

  // History for charts
  getLoadHistory: () =>
    get().history.map((s, i) => ({
      t: i,
      load: s.grid?.total_load_mw ?? 0,
      loss: s.grid?.loss_pct ?? 0,
    })),
  getFreqHistory: () =>
    get().history.map((s, i) => ({
      t: i,
      freq: s.grid?.frequency_hz ?? 50,
    })),
  getVoltageHistory: (busId) =>
    get().history.map((s, i) => ({
      t: i,
      vm: s.buses?.find(b => b.id === busId)?.vm_pu ?? 1,
    })),
}))
