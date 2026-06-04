"""
janus/backend/core/api/main.py

JANUS FastAPI Backend — OpenDSS Edition
========================================
WebSocket: ws://localhost:8000/ws/stream          live simulation (2s tick)
REST:      GET  /api/v1/current                   latest snapshot
           GET  /api/v1/history                   rolling history
           GET  /api/v1/alerts                    alert log
           GET  /api/v1/summary                   1-hour analytics
           GET  /api/v1/network                   static topology
           GET  /api/v1/topology                  SLD topology with live data
           GET  /api/v1/feeder/{name}             per-feeder detail
           GET  /api/v1/inspect/{type}/{name}     element deep-dive
           POST /api/v1/scenario                  inject fault scenario
           POST /api/v1/control/oltc              OLTC tap change
           POST /api/v1/control/breaker           CB open/close
           POST /api/v1/control/load_scale        feeder load scaling
           POST /api/v1/control/capacitor         cap bank toggle
           POST /api/v1/control/limits            alarm thresholds
           GET  /api/v1/control/state             full control state
           GET  /health
           GET  /docs                             Swagger UI
"""
from __future__ import annotations

import asyncio
import json
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass, field
from typing import Any, TypeAlias, cast

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from ..simulator.simulation_engine_opendss import (
    SimSnapshot,
    SimulationEngine,
    run_simulation,
)

DataDict: TypeAlias = dict[str, Any]


# ─────────────────────────────────────────────────────────────────────────────
# Application state
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class AppState:
    engine: SimulationEngine | None = None
    clients: list[WebSocket] = field(default_factory=list)
    snapshots: list[DataDict] = field(default_factory=list)
    stop_event: asyncio.Event | None = None
    is_running: bool = False
    alerts: list[DataDict] = field(default_factory=list)


state = AppState()


def _require_engine() -> SimulationEngine:
    if state.engine is None:
        raise HTTPException(503, "Engine not ready — simulation initialising")
    return state.engine


# ─────────────────────────────────────────────────────────────────────────────
# WebSocket broadcast helpers
# ─────────────────────────────────────────────────────────────────────────────

async def broadcast(data: DataDict) -> None:
    payload = json.dumps(data, default=str)
    dead: list[WebSocket] = []
    for ws in state.clients:
        try:
            await ws.send_text(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        if ws in state.clients:
            state.clients.remove(ws)


async def simulation_callback(snapshot: SimSnapshot) -> None:
    data = cast(DataDict, asdict(snapshot))
    state.snapshots.append(data)
    if len(state.snapshots) > 600:          # keep 20 min of history
        state.snapshots.pop(0)

    if snapshot.fault:
        alert: DataDict = {
            "id":          f"ALT-{int(time.time() * 1000)}",
            "ts":          time.time(),
            "sim_time":    snapshot.sim_time,
            "type":        snapshot.fault["type"],
            "location":    snapshot.fault["location"],
            "severity":    snapshot.fault["severity"],
            "description": snapshot.fault["description"],
            "value":       snapshot.fault["value"],
        }
        state.alerts.insert(0, alert)
        state.alerts = state.alerts[:200]

    if state.clients:
        await broadcast(data)


# ─────────────────────────────────────────────────────────────────────────────
# Lifespan — start/stop simulation
# ─────────────────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    print("JANUS: Building CESC Salkia OpenDSS digital twin…")
    state.engine = SimulationEngine()
    stop_event   = asyncio.Event()
    state.stop_event = stop_event
    state.is_running = True
    task = asyncio.create_task(
        run_simulation(state.engine, simulation_callback, stop_event)
    )
    print("JANUS: Simulation engine running — CESC Salkia 33/11kV Howrah")
    yield
    stop_event.set()
    task.cancel()
    print("JANUS: Simulation stopped")


# ─────────────────────────────────────────────────────────────────────────────
# FastAPI app
# ─────────────────────────────────────────────────────────────────────────────

app = FastAPI(
    title="JANUS — Grid Analytics & Management API",
    description="OpenDSS digital twin of CESC Salkia 33/11kV substation, Howrah",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000", "*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─────────────────────────────────────────────────────────────────────────────
# WebSocket
# ─────────────────────────────────────────────────────────────────────────────

@app.websocket("/ws/stream")
async def ws_stream(ws: WebSocket) -> None:
    await ws.accept()
    state.clients.append(ws)
    if state.snapshots:
        await ws.send_text(json.dumps(state.snapshots[-1], default=str))
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        if ws in state.clients:
            state.clients.remove(ws)


# ─────────────────────────────────────────────────────────────────────────────
# Health / status
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/health", tags=["status"])
def health() -> DataDict:
    return {
        "status":     "ok",
        "simulation": "running" if state.is_running else "stopped",
        "solver":     "OpenDSS (dss_python)",
        "clients":    len(state.clients),
        "snapshots":  len(state.snapshots),
        "alerts":    len(state.alerts),
    }


# ─────────────────────────────────────────────────────────────────────────────
# Data endpoints
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/api/v1/current", tags=["data"])
def get_current() -> DataDict:
    if not state.snapshots:
        raise HTTPException(503, "No data yet — simulation starting")
    return state.snapshots[-1]


@app.get("/api/v1/history", tags=["data"])
def get_history(minutes: int = 5) -> DataDict:
    n = min(minutes * 30, len(state.snapshots))
    return {"snapshots": state.snapshots[-n:], "count": n}


@app.get("/api/v1/alerts", tags=["data"])
def get_alerts(limit: int = 50) -> DataDict:
    return {"alerts": state.alerts[:limit], "total": len(state.alerts)}


@app.get("/api/v1/feeder/{feeder_name}", tags=["data"])
def get_feeder_detail(feeder_name: str) -> DataDict:
    if not state.snapshots:
        raise HTTPException(503, "No data")
    snap    = state.snapshots[-1]
    feeders = cast(list[DataDict], snap.get("feeders", []))
    feeder  = next((f for f in feeders if f.get("name") == feeder_name), None)
    if feeder is None:
        raise HTTPException(404, f"Feeder {feeder_name!r} not found")
    return feeder


@app.get("/api/v1/summary", tags=["analytics"])
def get_summary() -> DataDict:
    if len(state.snapshots) < 2:
        raise HTTPException(503, "Insufficient data")
    recent = state.snapshots[-min(1800, len(state.snapshots)):]

    def _g(snap: DataDict) -> DataDict:
        return cast(DataDict, snap.get("grid", {}))

    loads  = [float(_g(s).get("total_load_mw", 0)) for s in recent]
    losses = [float(_g(s).get("loss_pct",       0)) for s in recent]
    freqs  = [float(_g(s).get("frequency_hz",  50)) for s in recent]
    pfs    = [float(_g(s).get("power_factor",   1)) for s in recent]

    return {
        "period_minutes":    round(len(recent) / 30, 1),
        "avg_load_mw":       round(sum(loads)  / len(loads),  3),
        "peak_load_mw":      round(max(loads),  3),
        "min_load_mw":       round(min(loads),  3),
        "avg_loss_pct":      round(sum(losses) / len(losses), 2),
        "avg_frequency_hz":  round(sum(freqs)  / len(freqs),  4),
        "freq_deviation_hz": round(max(abs(f - 50.0) for f in freqs), 4),
        "avg_power_factor":  round(sum(pfs)   / len(pfs),    3),
        "alert_count":       len(state.alerts),
        "fault_events":      sum(1 for s in recent if s.get("fault") is not None),
    }


# ─────────────────────────────────────────────────────────────────────────────
# Network topology
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/api/v1/network", tags=["topology"])
def get_network() -> DataDict:
    """Static network topology (bus list, line list, trafo list)."""
    eng = _require_engine()
    buses  = [{"id": int(i), "name": str(r["name"]), "vn_kv": float(r["vn_kv"])}
              for i, r in eng.net.bus.iterrows()]
    lines  = [{"id": int(i), "name": str(r["name"]),
               "from_bus": str(r["from_bus"]), "to_bus": str(r["to_bus"]),
               "length_km": float(r["length_km"])}
              for i, r in eng.net.line.iterrows()]
    trafos = [{"id": int(i), "name": str(r["name"]),
               "sn_mva": float(r["sn_mva"])}
              for i, r in eng.net.trafo.iterrows()]
    return {"buses": buses, "lines": lines, "trafos": trafos}


@app.get("/api/v1/topology", tags=["topology"])
def get_topology() -> DataDict:
    """
    Full SLD topology with live electrical data overlaid.
    Used by the interactive topology diagram on the frontend.
    """
    eng = _require_engine()
    if not state.snapshots:
        raise HTTPException(503, "No simulation data yet")

    snap    = state.snapshots[-1]
    buses   = cast(list[DataDict], snap.get("buses", []))
    lines   = cast(list[DataDict], snap.get("lines", []))
    trafos  = cast(list[DataDict], snap.get("trafos", []))
    feeders = cast(list[DataDict], snap.get("feeders", []))

    # Pre-defined SLD node positions (SVG pixels, 1400×860 canvas)
    POSITIONS: dict[str, tuple[int, int]] = {
        "wbsetcl_33kv_infeed":   (700, 40),
        "salkia_33kv_busbar":    (700, 130),
        "salkia_33kv_hv":        (700, 160),
        "salkia_11kv_t1":        (330, 250),
        "salkia_11kv_t2":        (1070, 250),
        # Feeder heads
        "f1_salkiamain_head":    (100, 320),
        "f2_rkp_head":           (220, 320),
        "f4_market_head":        (340, 320),
        "f7_stationrd_head":     (460, 320),
        "f3_ghusuri_head":       (820, 320),
        "f5_belilious_head":     (940, 320),
        "f6_hariharsh_head":     (1060, 320),
        "f8_nischinda_head":     (1180, 320),
    }

    def _pos(name: str) -> tuple[int, int]:
        return POSITIONS.get(name.lower(), (700, 500))

    def _status(vm: float) -> str:
        if vm < 0.92:  return "critical"
        if vm < 0.94:  return "warning"
        if vm > 1.06:  return "high"
        return "ok"

    nodes = []
    for b in buses:
        x, y = _pos(b["name"])
        nodes.append({
            "id":     b["name"],
            "type":   "bus",
            "vn_kv":  b["vn_kv"],
            "vm_pu":  b["vm_pu"],
            "va_deg": b.get("va_degree", 0),
            "status": _status(b["vm_pu"]),
            "x": x, "y": y,
        })

    # Enrich lines with status
    enriched_lines = []
    for l in lines:
        enriched_lines.append({
            **l,
            "status": (
                "critical" if l["loading_pct"] > 100 else
                "warning"  if l["loading_pct"] > 85  else "ok"
            ),
        })

    # Enrich trafos
    enriched_trafos = []
    for t in trafos:
        enriched_trafos.append({
            **t,
            "status": (
                "critical" if t["loading_pct"] > 100 else
                "warning"  if t["loading_pct"] > 85  else "ok"
            ),
        })

    # Control state
    cb_states  = eng.get_cb_states()
    cap_states = eng.get_cap_states()
    tap_states = eng.get_tap_states()

    return {
        "nodes":     nodes,
        "lines":     enriched_lines,
        "trafos":    enriched_trafos,
        "feeders":   feeders,
        "cb_states": cb_states,
        "cap_states":cap_states,
        "tap_states": tap_states,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Element inspection
# ─────────────────────────────────────────────────────────────────────────────

VALID_ELEM_TYPES = {"line", "transformer", "load", "capacitor", "bus"}

@app.get("/api/v1/inspect/{elem_type}/{elem_name}", tags=["inspection"])
def inspect_element(elem_type: str, elem_name: str) -> DataDict:
    """
    Deep-dive inspection for any network element.
    elem_type: line | transformer | load | capacitor | bus
    """
    if elem_type not in VALID_ELEM_TYPES:
        raise HTTPException(400, f"Invalid element type. Valid: {VALID_ELEM_TYPES}")
    eng = _require_engine()
    try:
        detail = eng.get_element_detail(elem_type, elem_name)
    except Exception as exc:
        raise HTTPException(404, f"Element {elem_type}/{elem_name} not found: {exc}")
    return detail


@app.get("/api/v1/inspect/feeder/{feeder_id}/buses", tags=["inspection"])
def inspect_feeder_buses(feeder_id: str) -> DataDict:
    """Return all bus states for a given feeder prefix."""
    if not state.snapshots:
        raise HTTPException(503, "No data")
    snap  = state.snapshots[-1]
    buses = cast(list[DataDict], snap.get("buses", []))
    prefix = feeder_id.lower().replace("_", "")
    feeder_buses = [b for b in buses
                    if prefix[:6] in b["name"].lower().replace("_", "")]
    return {"feeder": feeder_id, "buses": feeder_buses}


# ─────────────────────────────────────────────────────────────────────────────
# Control endpoints
# ─────────────────────────────────────────────────────────────────────────────

class ScenarioRequest(BaseModel):
    scenario: str | None = None


@app.post("/api/v1/scenario", tags=["control"])
def set_scenario(req: ScenarioRequest) -> DataDict:
    valid = {"overload_f3", "low_voltage_f8", "transformer_stress", "power_quality", None}
    if req.scenario not in valid:
        raise HTTPException(400, f"Invalid scenario. Valid: {valid}")
    _require_engine().set_demo_scenario(req.scenario)
    return {"scenario": req.scenario, "status": "applied"}


class OLTCRequest(BaseModel):
    trafo: str = Field(..., description="Transformer name, e.g. T1_20MVA_33_11kV")
    tap_step: int = Field(..., ge=-2, le=2, description="Tap step: -2 to +2 (each step = 2.5%)")


@app.post("/api/v1/control/oltc", tags=["control"])
def control_oltc(req: OLTCRequest) -> DataDict:
    """Adjust OLTC tap position on T1 or T2."""
    eng = _require_engine()
    # Map short names → full names
    name_map = {
        "T1": "T1_20MVA_33_11kV",
        "T2": "T2_20MVA_33_11kV",
    }
    trafo_name = name_map.get(req.trafo, req.trafo)
    return eng.control_oltc(trafo_name, req.tap_step)


class BreakerRequest(BaseModel):
    feeder: str = Field(..., description="Feeder ID, e.g. F1_SalkiaMain")
    action: str = Field(..., pattern="^(open|close)$", description="'open' or 'close'")


@app.post("/api/v1/control/breaker", tags=["control"])
def control_breaker(req: BreakerRequest) -> DataDict:
    """Open or close a feeder circuit breaker."""
    return _require_engine().control_breaker(req.feeder, req.action)


class LoadScaleRequest(BaseModel):
    feeder: str = Field(..., description="Feeder ID")
    scale: float = Field(..., ge=0.0, le=2.0, description="Load scale factor (1.0 = normal)")


@app.post("/api/v1/control/load_scale", tags=["control"])
def control_load_scale(req: LoadScaleRequest) -> DataDict:
    """Manually scale loads on a feeder (0–200%)."""
    return _require_engine().control_load_scale(req.feeder, req.scale)


class CapacitorRequest(BaseModel):
    cap_name: str = Field(..., description="Capacitor name, e.g. CAP_F3_Ghusuri")
    action: str = Field(..., pattern="^(on|off)$", description="'on' or 'off'")


@app.post("/api/v1/control/capacitor", tags=["control"])
def control_capacitor(req: CapacitorRequest) -> DataDict:
    """Toggle a capacitor bank on or off."""
    return _require_engine().control_capacitor(req.cap_name, req.action)


class LimitsRequest(BaseModel):
    vm_min: float = Field(0.94, ge=0.80, le=0.98, description="Minimum voltage limit (pu)")
    vm_max: float = Field(1.06, ge=1.02, le=1.15, description="Maximum voltage limit (pu)")
    overload_pct: float = Field(90.0, ge=50.0, le=120.0, description="Line overload alarm threshold (%)")
    trafo_pct: float    = Field(85.0, ge=50.0, le=120.0, description="Trafo overload alarm threshold (%)")


@app.post("/api/v1/control/limits", tags=["control"])
def set_limits(req: LimitsRequest) -> DataDict:
    """Configure system alarm thresholds."""
    return _require_engine().set_limits(req.vm_min, req.vm_max, req.overload_pct, req.trafo_pct)


@app.get("/api/v1/control/state", tags=["control"])
def get_control_state() -> DataDict:
    """Return full control state: CBs, taps, caps, scales, limits."""
    eng = _require_engine()
    return {
        "cb_states":   eng.get_cb_states(),
        "tap_states":  eng.get_tap_states(),
        "cap_states":  eng.get_cap_states(),
        "load_scales": eng.get_load_scales(),
        "limits":      eng.get_limits(),
        "demo_scenario": eng._demo_scenario,
    }


@app.post("/api/v1/control/reset", tags=["control"])
def reset_all_controls() -> DataDict:
    """Reset all overrides to default state."""
    eng = _require_engine()
    eng.set_demo_scenario(None)
    for fid in eng.get_cb_states():
        eng.control_breaker(fid, "close")
    eng.control_breaker("BC_11kV_NOP", "open")
    for fid in eng.get_load_scales():
        eng.control_load_scale(fid, 1.0)
    eng.control_oltc("T1_20MVA_33_11kV", 0)
    eng.control_oltc("T2_20MVA_33_11kV", 0)
    eng.set_limits(0.94, 1.06, 90.0, 85.0)
    return {"status": "reset", "message": "All controls returned to default"}

