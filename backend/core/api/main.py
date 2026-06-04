"""
janus/backend/core/api/main.py

JANUS FastAPI Backend
=====================
WebSocket: ws://localhost:8000/ws/stream     - live simulation data (2s)
REST:      http://localhost:8000/api/...     - control + history
Docs:      http://localhost:8000/docs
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
from pydantic import BaseModel

from ..simulator.simulation_engine import SimSnapshot, SimulationEngine, run_simulation


DataDict: TypeAlias = dict[str, Any]


def _to_int(value: Any) -> int:
    return int(cast(Any, value))


def _to_float(value: Any) -> float:
    return float(cast(Any, value))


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
    engine = state.engine
    if engine is None:
        raise HTTPException(503, "Engine not ready")
    return engine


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
    if len(state.snapshots) > 300:
        state.snapshots.pop(0)

    if snapshot.fault:
        alert: DataDict = {
            "id": f"ALT-{int(time.time() * 1000)}",
            "ts": time.time(),
            "sim_time": snapshot.sim_time,
            "type": snapshot.fault["type"],
            "location": snapshot.fault["location"],
            "severity": snapshot.fault["severity"],
            "description": snapshot.fault["description"],
            "value": snapshot.fault["value"],
        }
        state.alerts.insert(0, alert)
        state.alerts = state.alerts[:100]

    if state.clients:
        await broadcast(data)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    state.engine = SimulationEngine()
    stop_event = asyncio.Event()
    state.stop_event = stop_event
    state.is_running = True
    task = asyncio.create_task(run_simulation(state.engine, simulation_callback, stop_event))
    print("JANUS simulation engine started - CESC Salkia digital twin running")
    yield
    stop_event.set()
    task.cancel()
    print("JANUS simulation stopped")


app = FastAPI(
    title="JANUS - Grid Analytics & Management API",
    description="Digital twin of CESC Salkia 33/11kV substation, Howrah",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000", "*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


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


@app.get("/health")
def health() -> DataDict:
    return {
        "status": "ok",
        "simulation": "running" if state.is_running else "stopped",
        "clients": len(state.clients),
        "snapshots": len(state.snapshots),
    }


@app.get("/api/v1/current")
def get_current() -> DataDict:
    if not state.snapshots:
        raise HTTPException(503, "No data yet - simulation starting")
    return state.snapshots[-1]


@app.get("/api/v1/history")
def get_history(minutes: int = 5) -> DataDict:
    n = min(minutes * 30, len(state.snapshots))
    return {"snapshots": state.snapshots[-n:], "count": n}


@app.get("/api/v1/alerts")
def get_alerts(limit: int = 50) -> DataDict:
    return {"alerts": state.alerts[:limit], "total": len(state.alerts)}


@app.get("/api/v1/network")
def get_network() -> DataDict:
    """Static network topology for frontend map rendering."""
    net = _require_engine().net
    buses: list[DataDict] = [
        {
            "id": _to_int(i),
            "name": str(row["name"]),
            "vn_kv": _to_float(row["vn_kv"]),
        }
        for i, row in net.bus.iterrows()
    ]
    lines: list[DataDict] = [
        {
            "id": _to_int(i),
            "name": str(row["name"]),
            "from_bus": _to_int(row["from_bus"]),
            "to_bus": _to_int(row["to_bus"]),
            "length_km": _to_float(row["length_km"]),
        }
        for i, row in net.line.iterrows()
    ]
    trafos: list[DataDict] = [
        {
            "id": _to_int(i),
            "name": str(row["name"]),
            "hv_bus": _to_int(row["hv_bus"]),
            "lv_bus": _to_int(row["lv_bus"]),
            "sn_mva": _to_float(row["sn_mva"]),
        }
        for i, row in net.trafo.iterrows()
    ]
    return {"buses": buses, "lines": lines, "trafos": trafos}


class ScenarioRequest(BaseModel):
    scenario: str | None = None


@app.post("/api/v1/scenario")
def set_scenario(req: ScenarioRequest) -> DataDict:
    valid: set[str | None] = {
        "overload_f3",
        "low_voltage_f8",
        "transformer_stress",
        "power_quality",
        None,
    }
    if req.scenario not in valid:
        raise HTTPException(400, f"Invalid scenario. Valid: {valid}")
    _require_engine().set_demo_scenario(req.scenario)
    return {"scenario": req.scenario, "status": "applied"}


@app.get("/api/v1/feeder/{feeder_name}")
def get_feeder_detail(feeder_name: str) -> DataDict:
    """Get detailed data for a specific feeder."""
    if not state.snapshots:
        raise HTTPException(503, "No data")
    snap = state.snapshots[-1]
    feeders = cast(list[DataDict], snap.get("feeders", []))
    feeder = next((f for f in feeders if str(f.get("name")) == feeder_name), None)
    if feeder is None:
        raise HTTPException(404, f"Feeder {feeder_name} not found")
    return feeder


@app.get("/api/v1/summary")
def get_summary() -> DataDict:
    """Analytics summary - 1-hour stats."""
    if len(state.snapshots) < 2:
        raise HTTPException(503, "Insufficient data")
    recent = state.snapshots[-min(1800, len(state.snapshots)):]
    grids = [cast(DataDict, snapshot.get("grid", {})) for snapshot in recent]
    loads = [_to_float(grid.get("total_load_mw", 0.0)) for grid in grids]
    losses = [_to_float(grid.get("loss_pct", 0.0)) for grid in grids]
    freqs = [_to_float(grid.get("frequency_hz", 50.0)) for grid in grids]
    return {
        "period_minutes": len(recent) / 30,
        "avg_load_mw": round(sum(loads) / len(loads), 3),
        "peak_load_mw": round(max(loads), 3),
        "min_load_mw": round(min(loads), 3),
        "avg_loss_pct": round(sum(losses) / len(losses), 2),
        "avg_frequency_hz": round(sum(freqs) / len(freqs), 4),
        "freq_deviation_hz": round(max(abs(freq - 50.0) for freq in freqs), 4),
        "alert_count": len(state.alerts),
        "fault_events": sum(1 for snapshot in recent if snapshot.get("fault") is not None),
    }
