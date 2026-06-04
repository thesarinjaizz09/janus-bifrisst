"""
janus/backend/core/simulator/simulation_engine.py

JANUS Simulation Engine — OpenDSS Version
==========================================
Replaces pandapower with OpenDSS (dss_python) as the power-flow solver.
All public interfaces (SimSnapshot, run_simulation) are identical so the
FastAPI layer needs zero changes.

New capabilities vs pandapower version:
  - Per-element OpenDSS inspection (currents, powers, losses)
  - OLTC tap control via engine method
  - Circuit-breaker open/close control
  - Per-feeder load scaling control
  - Capacitor bank on/off control
  - Configurable alarm thresholds
  - DTR temperature model (top-oil rise)
"""
from __future__ import annotations

import asyncio
import math
import time
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Any, TypeAlias, cast

import numpy as np

from .cesc_salkia_opendss import (
    FEEDER_DEFS,
    build_salkia_network,
    get_all_bus_data,
    get_all_line_data,
    get_all_trafo_data,
    get_element_detail,
    get_network_summary,
)
from .load_profiles import FEEDER_PEAK_MW, FEEDER_TYPES, get_load_factor

DataDict: TypeAlias = dict[str, Any]
SimCallback: TypeAlias = Callable[["SimSnapshot"], Awaitable[None]]

STEP_SECONDS = 2.0    # real-time step
TIME_SCALE   = 30.0   # sim minutes per real second


# ── Feeder metadata (for CB and load-scale maps) ──────────────────────────────
FEEDER_IDS = [fd[0] for fd in FEEDER_DEFS]  # e.g. "F1_SalkiaMain"

# Map feeder_id → source bus (T1 or T2)
FEEDER_SOURCE = {fd[0]: fd[1] for fd in FEEDER_DEFS}

# Map load name prefix → feeder_id
LOAD_TO_FEEDER: dict[str, str] = {}
for _fid, _src, _segs in FEEDER_DEFS:
    for _seg in _segs:
        LOAD_TO_FEEDER[_seg[0]] = _fid   # seg_name → feeder_id


# ─────────────────────────────────────────────────────────────────────────────
# Dataclasses (same public API as pandapower version)
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class GridSummary:
    total_load_mw: float
    total_gen_mw: float
    total_loss_mw: float
    loss_pct: float
    frequency_hz: float
    rocof_hz_per_s: float
    power_factor: float
    vm_min_pu: float
    vm_max_pu: float
    max_line_loading_pct: float
    max_trafo_loading_pct: float
    t1_loading_pct: float
    t2_loading_pct: float


@dataclass
class FaultInfo:
    type: str
    location: str
    severity: str
    description: str
    value: float


@dataclass
class SimSnapshot:
    ts: float
    sim_time: str
    step: int
    buses: list[DataDict]
    lines: list[DataDict]
    trafos: list[DataDict]
    feeders: list[DataDict]
    grid: DataDict
    fault: DataDict | None
    demo_scenario: str | None


# ─────────────────────────────────────────────────────────────────────────────
# SimulationEngine
# ─────────────────────────────────────────────────────────────────────────────

class SimulationEngine:
    """
    Real-time OpenDSS-based CESC Salkia simulation engine.

    Thread-safety: Not thread-safe — designed to run inside a single
    asyncio task (run_simulation coroutine).
    """

    def __init__(self) -> None:
        # ── Build network ──────────────────────────────────────────────────
        self._dss  = build_salkia_network()
        self._ckt  = self._dss.ActiveCircuit

        # ── Cache base loads {load_name: (kW, kvar)} ──────────────────────
        self._base_loads: dict[str, tuple[float, float]] = {}
        lo = self._ckt.Loads
        n  = lo.First
        while n > 0:
            self._base_loads[lo.Name] = (float(lo.kW), float(lo.kvar))
            n = lo.Next

        # ── State ──────────────────────────────────────────────────────────
        self._step            = 0
        self._sim_start_real  = time.time()
        self._demo_scenario: str | None = None
        self._last_snapshot: SimSnapshot | None = None

        # Frequency simulation
        self._freq        = 50.0
        self._rocof       = 0.0
        self._freq_target = 50.0

        # OLTC tap state (−2 … +2 → maps to ±5% in 2.5% steps)
        self._tap: dict[str, int] = {"T1_20MVA_33_11kV": 0, "T2_20MVA_33_11kV": 0}

        # CB state {feeder_id: True=closed}
        self._cb: dict[str, bool] = {fid: True for fid in FEEDER_IDS}
        self._cb["BC_11kV_NOP"] = False  # bus coupler normally open

        # Per-feeder load scale overrides
        self._load_scale: dict[str, float] = {fid: 1.0 for fid in FEEDER_IDS}

        # Capacitor states {cap_name: True=on}
        self._cap_states: dict[str, bool] = {
            "CAP_F3_Ghusuri":   True,
            "CAP_F5_Belilious": False,
        }

        # Alarm thresholds (configurable)
        self._vm_min_limit    = 0.94
        self._vm_max_limit    = 1.06
        self._overload_limit  = 90.0   # line loading %
        self._trafo_limit     = 85.0   # transformer loading %

        # net attribute (exposed for /api/v1/network compatibility)
        self.net = _NetShim(self._dss)

    # ── Public control API ────────────────────────────────────────────────────

    def set_demo_scenario(self, scenario: str | None) -> None:
        self._demo_scenario = scenario

    def control_oltc(self, trafo_name: str, tap_step: int) -> dict:
        """
        Set OLTC tap for a transformer. tap_step: −2 … +2.
        Each step = 2.5% voltage change.
        """
        tap_step = max(-2, min(2, tap_step))
        self._tap[trafo_name] = tap_step
        tap_pu = 1.0 + tap_step * 0.025
        self._dss.Text.Command = f"Edit Transformer.{trafo_name} tap={tap_pu:.4f}"
        return {"trafo": trafo_name, "tap_step": tap_step, "tap_pu": tap_pu}

    def control_breaker(self, feeder_id: str, action: str) -> dict:
        """Open or close a feeder circuit breaker. action: 'open' | 'close'."""
        closed = action.lower() == "close"
        self._cb[feeder_id] = closed
        cb_name = f"Line.CB_{feeder_id}"
        if closed:
            self._dss.Text.Command = f"Edit {cb_name} enabled=yes"
        else:
            self._dss.Text.Command = f"Edit {cb_name} enabled=no"
        return {"feeder": feeder_id, "action": action, "state": "closed" if closed else "open"}

    def control_load_scale(self, feeder_id: str, scale: float) -> dict:
        """
        Scale all loads on a feeder by `scale` (0.0–2.0).
        Persists until reset.
        """
        scale = max(0.0, min(2.0, scale))
        self._load_scale[feeder_id] = scale
        return {"feeder": feeder_id, "scale": scale}

    def control_capacitor(self, cap_name: str, action: str) -> dict:
        """Toggle a capacitor bank. action: 'on' | 'off'."""
        on = action.lower() == "on"
        self._cap_states[cap_name] = on
        state_str = "[1]" if on else "[0]"
        self._dss.Text.Command = f"Edit Capacitor.{cap_name} states={state_str}"
        return {"capacitor": cap_name, "action": action, "state": "on" if on else "off"}

    def set_limits(self, vm_min: float = 0.94, vm_max: float = 1.06,
                   overload_pct: float = 90.0, trafo_pct: float = 85.0) -> dict:
        """Configure alarm thresholds."""
        self._vm_min_limit   = vm_min
        self._vm_max_limit   = vm_max
        self._overload_limit = overload_pct
        self._trafo_limit    = trafo_pct
        return {"vm_min": vm_min, "vm_max": vm_max,
                "overload_pct": overload_pct, "trafo_pct": trafo_pct}

    def get_limits(self) -> dict:
        return {
            "vm_min": self._vm_min_limit,
            "vm_max": self._vm_max_limit,
            "overload_pct": self._overload_limit,
            "trafo_pct": self._trafo_limit,
        }

    def get_element_detail(self, elem_type: str, elem_name: str) -> dict:
        """Delegate to the DSS inspection module."""
        return get_element_detail(self._dss, elem_type, elem_name)

    def get_cb_states(self) -> dict:
        return dict(self._cb)

    def get_cap_states(self) -> dict:
        return dict(self._cap_states)

    def get_tap_states(self) -> dict:
        return dict(self._tap)

    def get_load_scales(self) -> dict:
        return dict(self._load_scale)

    # ── Main simulation step ──────────────────────────────────────────────────

    def step(self) -> SimSnapshot:
        """Compute one 2-second simulation step and return a snapshot."""
        sim_dt = self._get_sim_datetime()
        self._apply_load_factors(sim_dt)
        fault  = self._apply_demo_scenario()

        # Solve power flow
        self._ckt.Solution.Solve()
        converged = bool(self._ckt.Solution.Converged)

        if not converged and self._last_snapshot is not None:
            self._step += 1
            return self._last_snapshot

        # ── Extract results ───────────────────────────────────────────────
        buses  = get_all_bus_data(self._dss)
        lines  = get_all_line_data(self._dss)
        trafos = get_all_trafo_data(self._dss)

        # Grid summary
        summary = get_network_summary(self._dss)
        total_gen  = summary["total_gen_mw"]
        total_load = summary["total_load_mw"]
        total_loss = summary["total_loss_mw"]

        # Power factor (approximate from feeder loads)
        lo  = self._ckt.Loads
        tot_p = tot_q = 0.0
        n = lo.First
        while n > 0:
            tot_p += float(lo.kW)
            tot_q += float(lo.kvar)
            n = lo.Next
        pf = tot_p / max(math.sqrt(tot_p**2 + tot_q**2), 1e-6)

        self._simulate_frequency(total_load)

        # Transformer split
        main_trafos  = [t for t in trafos if "20MVA" in t["name"]]
        t1_loading   = main_trafos[0]["loading_pct"] if main_trafos else 0.0
        t2_loading   = main_trafos[1]["loading_pct"] if len(main_trafos) > 1 else 0.0
        max_tl       = max((t["loading_pct"] for t in main_trafos), default=0.0)

        real_lines   = [l for l in lines if not l["is_switch"] and l["length_km"] > 0.01]
        max_ll       = max((l["loading_pct"] for l in real_lines), default=0.0)

        vm_all       = [b["vm_pu"] for b in buses if b["vm_pu"] > 0.05]
        vm_min       = min(vm_all) if vm_all else 0.0
        vm_max       = max(vm_all) if vm_all else 1.0

        grid_summary = GridSummary(
            total_load_mw        = round(total_load, 3),
            total_gen_mw         = round(total_gen,  3),
            total_loss_mw        = round(total_loss, 4),
            loss_pct             = round(summary["loss_pct"], 2),
            frequency_hz         = round(self._freq, 4),
            rocof_hz_per_s       = round(self._rocof, 5),
            power_factor         = round(float(pf), 3),
            vm_min_pu            = round(vm_min, 4),
            vm_max_pu            = round(vm_max, 4),
            max_line_loading_pct = round(max_ll, 1),
            max_trafo_loading_pct= round(max_tl, 1),
            t1_loading_pct       = round(t1_loading, 1),
            t2_loading_pct       = round(t2_loading, 1),
        )

        if fault is None:
            fault = self._detect_faults(buses, lines, trafos)

        feeders = self._build_feeder_summary(sim_dt, lines)

        snapshot = SimSnapshot(
            ts            = time.time(),
            sim_time      = sim_dt.strftime("%H:%M IST"),
            step          = self._step,
            buses         = buses,
            lines         = lines,
            trafos        = trafos,
            feeders       = feeders,
            grid          = cast(DataDict, asdict(grid_summary)),
            fault         = cast(DataDict, asdict(fault)) if fault else None,
            demo_scenario = self._demo_scenario,
        )
        self._last_snapshot = snapshot
        self._step += 1
        return snapshot

    # ── Private helpers ───────────────────────────────────────────────────────

    def _get_sim_datetime(self) -> datetime:
        elapsed_real  = time.time() - self._sim_start_real
        elapsed_sim_s = elapsed_real * TIME_SCALE
        now           = datetime.now()
        sim_hour      = (now.hour + elapsed_sim_s / 3600) % 24
        return now.replace(
            hour=int(sim_hour),
            minute=int((sim_hour % 1) * 60),
            second=0,
            microsecond=0,
        )

    def _apply_load_factors(self, sim_dt: datetime) -> None:
        """Scale loads by time-of-day factor, feeder type, and any manual override."""
        lo = self._ckt.Loads
        n  = lo.First
        while n > 0:
            load_name = lo.Name
            # Find feeder for this load
            feeder_id = None
            for seg_prefix, fid in LOAD_TO_FEEDER.items():
                if load_name.lower().startswith(seg_prefix.lower()):
                    feeder_id = fid
                    break

            ftype  = FEEDER_TYPES.get(feeder_id, "mixed") if feeder_id else "mixed"
            factor = get_load_factor(sim_dt, ftype)
            manual = self._load_scale.get(feeder_id, 1.0) if feeder_id else 1.0
            noise  = float(np.random.normal(1.0, 0.005))  # ±0.5% stochastic noise

            base_kw, base_kvar = self._base_loads.get(load_name, (0.0, 0.0))
            lo.kW   = base_kw   * factor * manual * noise
            lo.kvar = base_kvar * factor * manual * noise
            n = lo.Next

    def _apply_demo_scenario(self) -> FaultInfo | None:
        """Apply demo fault scenarios."""
        if not self._demo_scenario:
            return None

        if self._demo_scenario == "overload_f3":
            lo = self._ckt.Loads
            n  = lo.First
            while n > 0:
                if "f3_ghusuri" in lo.Name.lower():
                    lo.kW   *= 1.85
                    lo.kvar *= 1.85
                n = lo.Next
            return FaultInfo(
                type="overload", location="F3_Ghusuri",
                severity="critical",
                description="Industrial demand surge — F3 Ghusuri 185% rated load",
                value=185.0,
            )

        if self._demo_scenario == "low_voltage_f8":
            lo = self._ckt.Loads
            n  = lo.First
            while n > 0:
                if "f8_nischinda" in lo.Name.lower():
                    lo.kW   *= 1.40
                    lo.kvar *= 1.40
                n = lo.Next
            return FaultInfo(
                type="low_voltage", location="F8_Nischinda",
                severity="warning",
                description="End-of-feeder voltage below 0.94 pu — Nischinda peripheral zone",
                value=0.93,
            )

        if self._demo_scenario == "transformer_stress":
            lo = self._ckt.Loads
            n  = lo.First
            while n > 0:
                lo.kW   *= 1.65
                lo.kvar *= 1.65
                n = lo.Next
            return FaultInfo(
                type="transformer_fault", location="T1_20MVA_33_11kV",
                severity="critical",
                description="T1 transformer overloaded — system-wide demand surge",
                value=105.0,
            )

        if self._demo_scenario == "power_quality":
            lo = self._ckt.Loads
            n  = lo.First
            while n > 0:
                if "f4_market" in lo.Name.lower():
                    fluct = float(np.random.choice([0.7, 1.4]))
                    lo.kW   *= fluct
                    lo.kvar *= fluct
                n = lo.Next
            return FaultInfo(
                type="low_voltage", location="F4_Market",
                severity="warning",
                description="Voltage fluctuation — possible capacitor bank issue at Market feeder",
                value=0.96,
            )

        return None

    def _detect_faults(self, buses: list[DataDict], lines: list[DataDict],
                       trafos: list[DataDict]) -> FaultInfo | None:
        """Auto-detect abnormal conditions using configurable thresholds."""
        # Voltage violation
        worst_bus = min(buses, key=lambda b: b["vm_pu"] if b["vm_pu"] > 0.05 else 1.0, default=None)
        if worst_bus and worst_bus["vm_pu"] < self._vm_min_limit and worst_bus["vm_pu"] > 0.05:
            vm = worst_bus["vm_pu"]
            return FaultInfo(
                type="low_voltage",
                location=worst_bus["name"],
                severity="critical" if vm < 0.92 else "warning",
                description=f"End-of-feeder voltage below {self._vm_min_limit} pu — {worst_bus['name']}",
                value=round(vm, 4),
            )

        # Overvoltage
        worst_high = max(buses, key=lambda b: b["vm_pu"], default=None)
        if worst_high and worst_high["vm_pu"] > self._vm_max_limit:
            return FaultInfo(
                type="overvoltage",
                location=worst_high["name"],
                severity="warning",
                description=f"Bus voltage {worst_high['vm_pu']:.4f} pu exceeds {self._vm_max_limit} pu",
                value=round(worst_high["vm_pu"], 4),
            )

        # Line overload
        real_lines = [l for l in lines if not l["is_switch"] and l["length_km"] > 0.01]
        if real_lines:
            worst_line = max(real_lines, key=lambda l: l["loading_pct"])
            if worst_line["loading_pct"] > self._overload_limit:
                lp = worst_line["loading_pct"]
                return FaultInfo(
                    type="overload",
                    location=worst_line["name"],
                    severity="critical" if lp > 100 else "warning",
                    description=f"Line {worst_line['name']} at {lp:.1f}% thermal rating",
                    value=round(lp, 1),
                )

        # Transformer overload
        main_trafos = [t for t in trafos if "20MVA" in t["name"]]
        if main_trafos:
            worst_trafo = max(main_trafos, key=lambda t: t["loading_pct"])
            if worst_trafo["loading_pct"] > self._trafo_limit:
                tp = worst_trafo["loading_pct"]
                return FaultInfo(
                    type="transformer_fault",
                    location=worst_trafo["name"],
                    severity="critical" if tp > 100 else "warning",
                    description=f"Transformer {worst_trafo['name']} at {tp:.1f}% — thermal stress",
                    value=round(tp, 1),
                )

        # Frequency
        if abs(self._freq - 50.0) > 0.2:
            return FaultInfo(
                type="frequency",
                location="Grid",
                severity="warning",
                description=f"Frequency deviation {self._freq:.3f} Hz (limit ±0.2 Hz)",
                value=round(self._freq, 4),
            )

        return None

    def _simulate_frequency(self, total_load_mw: float) -> None:
        """Eastern Region POSOCO frequency model: 50 Hz ± 0.2 Hz typical."""
        load_deviation = (total_load_mw - 10.5) / 10.5
        noise = float(np.random.normal(0, 0.008))
        drift = -load_deviation * 0.015
        d_freq = (self._freq_target - self._freq) * 0.05 + drift + noise
        self._rocof = float(d_freq / STEP_SECONDS)
        self._freq  = float(np.clip(self._freq + d_freq, 49.7, 50.3))

    def _build_feeder_summary(self, sim_dt: datetime,
                               lines: list[DataDict]) -> list[DataDict]:
        """Build per-feeder summary combining load model + actual line data."""
        feeders: list[DataDict] = []
        for feeder_key, feeder_type in FEEDER_TYPES.items():
            factor    = get_load_factor(sim_dt, feeder_type)
            peak_mw   = FEEDER_PEAK_MW[feeder_key]
            manual    = self._load_scale.get(feeder_key, 1.0)
            p_mw      = peak_mw * factor * manual
            cb_closed = self._cb.get(feeder_key, True)

            # Max line loading from actual results
            prefix = feeder_key.lower().replace("_", "")
            feeder_lines = [
                l for l in lines
                if prefix[:8] in l["name"].lower().replace("_", "")
                and not l["is_switch"]
            ]
            max_loading = (
                max((l["loading_pct"] for l in feeder_lines), default=0.0)
                if feeder_lines else factor * 70
            )

            if not cb_closed:
                status = "isolated"
            elif max_loading > 100:
                status = "critical"
            elif max_loading > 90:
                status = "overload"
            elif max_loading > 75:
                status = "warning"
            else:
                status = "ok"

            feeders.append({
                "name":         feeder_key,
                "display_name": feeder_key.replace("_", " "),
                "feeder_type":  feeder_type,
                "p_mw":         round(p_mw, 3),
                "q_mvar":       round(p_mw * 0.48, 3),
                "loading_pct":  round(max_loading, 1),
                "peak_mw":      peak_mw,
                "load_factor":  round(factor, 3),
                "cb_closed":    cb_closed,
                "load_scale":   manual,
                "status":       status,
            })
        return feeders


# ── NetShim: expose minimal interface expected by /api/v1/network ─────────────

class _NetShim:
    """Minimal shim so main.py /api/v1/network keeps working."""

    def __init__(self, dss_engine: Any) -> None:
        self._dss = dss_engine

    @property
    def bus(self):  # type: ignore
        return _BusDFShim(self._dss)

    @property
    def line(self):  # type: ignore
        return _LineDFShim(self._dss)

    @property
    def trafo(self):  # type: ignore
        return _TrafoDFShim(self._dss)


class _BusDFShim:
    def __init__(self, dss_engine: Any) -> None:
        self._data = get_all_bus_data(dss_engine)

    def iterrows(self):
        for i, row in enumerate(self._data):
            yield i, _RowDict(row)


class _LineDFShim:
    def __init__(self, dss_engine: Any) -> None:
        self._data = get_all_line_data(dss_engine)

    def iterrows(self):
        for i, row in enumerate(self._data):
            yield i, _RowDict(row)


class _TrafoDFShim:
    def __init__(self, dss_engine: Any) -> None:
        self._data = get_all_trafo_data(dss_engine)

    def iterrows(self):
        for i, row in enumerate(self._data):
            yield i, _RowDict(row)


class _RowDict(dict):
    def __getitem__(self, key):  # type: ignore
        return super().__getitem__(key)


# ── run_simulation (unchanged public interface) ───────────────────────────────

async def run_simulation(
    engine: SimulationEngine,
    callback: SimCallback,
    stop_event: asyncio.Event,
) -> None:
    while not stop_event.is_set():
        t0       = time.time()
        snapshot = engine.step()
        await callback(snapshot)
        elapsed  = time.time() - t0
        await asyncio.sleep(max(0.0, STEP_SECONDS - elapsed))
