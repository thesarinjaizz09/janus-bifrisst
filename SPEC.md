# JANUS — Digital Twin MVP
## Nyther Sentinel Sub-System: Power Grid Analytics & Management
### CESC Salkia Substation, Howrah, West Bengal

---

## REAL DATA COMPILED FROM RESEARCH

### CESC Network Facts (Verified Sources)
- Licensed area: 567 sq km (Kolkata + Howrah)
- Consumers: 3.4 million
- Distribution Stations (33/11kV): 115
- LT Substations (11kV/415V): 8,749
- HV lines: 8,762 circuit km
- LV lines: 13,798 circuit km
- T&D loss normative: 14.3% (historical) → 9% FY24, 8.5% FY25, 8% FY26 (WBERC order)
- Source: CESC Annual Report, CARE Ratings Jan 2025, WBERC TP-96

### Salkia Area Data (Verified)
- Area: 5.01 sq km (GeoIQ)
- Population: 87,860 (Census-derived)
- Population density: 17,537 persons/sq km
- Households: ~19,226 (at 4.57 avg household size)
- Load composition: ~75% residential, 15% commercial, 10% small industrial
- Source: GeoIQ, Howrah Municipal Corporation

### Salkia Substation Parameters (Engineering Standards + CESC Practice)
- Voltage levels: 33kV (incoming from WBSETCL) / 11kV (distribution) / 415V (LT)
- Transformers: 2 × 20 MVA, 33/11kV, Dyn11, ONAN (standard CESC configuration)
- Total capacity: 40 MVA
- 11kV feeders: 8 feeders (typical for 40 MVA substation serving dense urban area)
- Source bus: WBSETCL Santragachi 132/33kV substation (~4.5 km from Salkia)
- Peak demand estimate: 87,860 persons × 0.2 kW/person = ~17.6 MW (60% diversity → ~10.5 MW peak)
- Standard conductor: ACSR Rabbit (100 mm²) for 11kV urban, ACSR Weasel (50 mm²) for spurs

### 8 Real Salkia-Area 11kV Feeders (Named after actual localities)
1. F1 - Salkia Main Road (residential/commercial mix, Salkia Ghat Road)
2. F2 - Ramkrishnapur (dense residential)
3. F3 - Ghusuri (residential + small industrial)
4. F4 - Salkia Market (commercial dominant)
5. F5 - Belilious Road (mixed, schools, hospital)
6. F6 - Harihar Seth Lane (residential)
7. F7 - Salkia Station Road (commercial + transit)
8. F8 - Nischinda (peripheral residential)

### Load Profiles (WBERC/CEA Data)
- Summer peak (Apr-Jun): 19:00-22:00 IST, factor 1.30
- Winter peak (Nov-Jan): 18:00-21:00 IST, factor 1.20
- Monsoon trough (Jul-Sep): 09:00-12:00, factor 0.85
- Morning plateau: 07:00-10:00, factor 0.80
- Afternoon AC peak (summer Howrah): 13:00-16:00, factor 1.10

### Conductor Data (IS 1594 / CESC Standard)
- ACSR Rabbit 100mm²: r=0.642 Ω/km, x=0.396 Ω/km, Imax=245A
- ACSR Dog 150mm²: r=0.390 Ω/km, x=0.370 Ω/km, Imax=320A  
- ACSR Weasel 50mm²: r=1.093 Ω/km, x=0.413 Ω/km, Imax=175A

### DTR Parameters (IS 2026)
- 100 kVA: vk=4.0%, vkr=2.0%, no-load loss=0.25%
- 250 kVA: vk=4.5%, vkr=1.6%, no-load loss=0.25%
- 400 kVA: vk=4.75%, vkr=1.35%, no-load loss=0.25%
- 500 kVA: vk=5.0%, vkr=1.25%, no-load loss=0.25%
- Vector group: Dyn11 (standard India)

---

## PROJECT STRUCTURE

```
janus/
├── backend/
│   ├── core/
│   │   ├── simulator/
│   │   │   ├── cesc_salkia.py        ← Digital twin (pandapower network)
│   │   │   ├── simulation_engine.py  ← Real-time simulation loop
│   │   │   ├── load_profiles.py      ← Howrah diurnal + seasonal profiles
│   │   │   └── fault_injector.py     ← Fault scenarios for demo
│   │   ├── api/
│   │   │   ├── main.py               ← FastAPI + WebSocket
│   │   │   ├── routes.py             ← REST endpoints
│   │   │   └── ws_manager.py         ← WebSocket connection manager
│   │   └── models/
│   │       └── schemas.py            ← Pydantic models
│   ├── requirements.txt
│   └── run.py
└── frontend/
    ├── src/
    │   ├── components/
    │   │   ├── analytics/            ← Page 1: Analytics
    │   │   ├── management/           ← Page 2: Management
    │   │   └── shared/               ← Shared components
    │   ├── hooks/
    │   │   └── useWebSocket.js       ← Live data hook
    │   ├── store/
    │   │   └── gridStore.js          ← Zustand state
    │   ├── App.jsx
    │   └── main.jsx
    ├── package.json
    └── vite.config.js
```

---

## WebSocket Stream Format

Every 2 seconds the backend emits:
```json
{
  "ts": 1711234567.89,
  "step": 1234,
  "buses": [
    {"id": 0, "name": "Salkia_33kV", "vm_pu": 1.020, "va_deg": 0.0, "p_mw": 10.42, "q_mvar": 2.31},
    {"id": 1, "name": "F1_Salkia_Main_11kV", "vm_pu": 0.994, "va_deg": -1.2, "p_mw": 1.82, "q_mvar": 0.41}
  ],
  "lines": [{"id": 0, "name": "F1_L1", "loading_pct": 68.2, "pl_mw": 0.021}],
  "trafos": [{"id": 0, "name": "T1_20MVA", "loading_pct": 52.1, "pl_mw": 0.048}],
  "feeders": [
    {"name": "F1_SalkiaMain", "p_mw": 1.82, "loading_pct": 68.2, "status": "ok"}
  ],
  "grid": {
    "total_load_mw": 9.84,
    "total_loss_mw": 0.41,
    "loss_pct": 4.17,
    "frequency_hz": 49.98,
    "rocof": 0.001,
    "pf": 0.89,
    "max_vm_pu": 1.020,
    "min_vm_pu": 0.961
  },
  "fault": null
}
```

---

## How to Run

```bash
# Backend
cd janus/backend
pip install -r requirements.txt
python run.py

# Frontend (separate terminal)
cd janus/frontend
npm install
npm run dev

# Open: http://localhost:5173
# WebSocket: ws://localhost:8000/ws/stream
# API docs: http://localhost:8000/docs
```
