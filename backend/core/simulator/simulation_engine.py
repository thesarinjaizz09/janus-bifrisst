"""
janus/backend/core/simulator/simulation_engine.py

JANUS Simulation Engine
=======================
Runs the CESC Salkia digital twin in real-time, applying:
  - Diurnal + seasonal load profiles (Howrah)
  - Frequency simulation (POSOCO Eastern Region patterns)
  - Fault injection scenarios
  - Voltage regulation (OLTC simulation)

Outputs a snapshot every STEP_SECONDS (default 2s) via async generator.
"""
from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Any, TypeAlias, cast

import numpy as np
import pandapower as pp

from .cesc_salkia import build_salkia_network
from .load_profiles import FEEDER_PEAK_MW, FEEDER_TYPES, get_load_factor


DataDict: TypeAlias = dict[str, Any]
SimCallback: TypeAlias = Callable[["SimSnapshot"], Awaitable[None]]

STEP_SECONDS = 2.0
TIME_SCALE = 30.0

RUNPP_KWARGS: dict[str, Any] = {
    "algorithm": "nr",
    "numba": False,
    "verbose": False,
}

STEP_RUNPP_KWARGS: dict[str, Any] = {
    **RUNPP_KWARGS,
    "tolerance_mva": 1e-5,
    "max_iteration": 20,
}


def _to_int(value: Any) -> int:
    return int(cast(Any, value))


def _to_float(value: Any) -> float:
    return float(cast(Any, value))


def _to_str(value: Any) -> str:
    return str(cast(Any, value))


@dataclass
class BusState:
    id: int
    name: str
    vn_kv: float
    vm_pu: float
    va_degree: float
    p_mw: float
    q_mvar: float


@dataclass
class LineState:
    id: int
    name: str
    from_bus: int
    to_bus: int
    loading_pct: float
    pl_mw: float
    i_ka: float


@dataclass
class TrafoState:
    id: int
    name: str
    loading_pct: float
    pl_mw: float
    vm_lv_pu: float


@dataclass
class FeederState:
    name: str
    feeder_type: str
    p_mw: float
    q_mvar: float
    loading_pct: float
    peak_mw: float
    load_factor: float
    status: str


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


class SimulationEngine:
    """
    Real-time CESC Salkia simulation engine.
    Applies time-varying loads and detects abnormal conditions.
    """

    def __init__(self) -> None:
        self.net: pp.pandapowerNet = build_salkia_network()
        self._base_loads_p = self.net.load["p_mw"].values.copy()
        self._base_loads_q = self.net.load["q_mvar"].values.copy()
        self._step = 0
        self._sim_start_real = time.time()
        self._demo_scenario: str | None = None
        self._freq = 50.0
        self._rocof = 0.0
        self._freq_target = 50.0
        self._load_feeder_map: dict[int, str] = self._build_load_feeder_map()
        self._last_snapshot: SimSnapshot | None = None

        pp.runpp(self.net, **RUNPP_KWARGS)

    def _build_load_feeder_map(self) -> dict[int, str]:
        """Map each pandapower load index to its feeder name."""
        mapping: dict[int, str] = {}
        for raw_index, row in self.net.load.iterrows():
            load_index = _to_int(raw_index)
            name = _to_str(row["name"])
            for feeder_key in FEEDER_TYPES:
                parts = feeder_key.split("_")
                feeder_prefix = f"{parts[0]}_{parts[1]}"
                if feeder_prefix in name:
                    mapping[load_index] = feeder_key
                    break
        return mapping

    def _get_sim_datetime(self) -> datetime:
        """Get the current simulated IST datetime."""
        elapsed_real = time.time() - self._sim_start_real
        elapsed_sim_s = elapsed_real * TIME_SCALE
        now = datetime.now()
        sim_hour = (now.hour + elapsed_sim_s / 3600) % 24
        return now.replace(
            hour=int(sim_hour),
            minute=int((sim_hour % 1) * 60),
            second=0,
        )

    def _apply_load_factors(self, sim_dt: datetime) -> None:
        """Apply time-varying load factors based on simulated time."""
        for raw_index, _row in self.net.load.iterrows():
            load_index = _to_int(raw_index)
            feeder = self._load_feeder_map.get(load_index)
            ftype = FEEDER_TYPES.get(feeder, "mixed") if feeder is not None else "mixed"
            factor = get_load_factor(sim_dt, ftype)
            self.net.load.at[load_index, "p_mw"] = _to_float(self._base_loads_p[load_index]) * factor
            self.net.load.at[load_index, "q_mvar"] = _to_float(self._base_loads_q[load_index]) * factor

    def _simulate_frequency(self, total_load_mw: float) -> None:
        """
        Simulate grid frequency based on load-generation balance.
        Eastern Region POSOCO: 50 Hz +/- 0.2 Hz typical.
        """
        load_deviation = (total_load_mw - 10.5) / 10.5
        noise = float(np.random.normal(0, 0.008))
        drift = -load_deviation * 0.015
        d_freq = (self._freq_target - self._freq) * 0.05 + drift + noise
        self._rocof = float(d_freq / STEP_SECONDS)
        self._freq = float(np.clip(self._freq + d_freq, 49.7, 50.3))

    def _apply_demo_scenario(self, sim_dt: datetime) -> FaultInfo | None:
        """Apply demo fault scenarios if active."""
        _ = sim_dt
        if not self._demo_scenario:
            return None

        if self._demo_scenario == "overload_f3":
            for raw_index, row in self.net.load.iterrows():
                load_index = _to_int(raw_index)
                if "F3_Ghusuri" in _to_str(row["name"]):
                    current_p = _to_float(self.net.load.at[load_index, "p_mw"])
                    current_q = _to_float(self.net.load.at[load_index, "q_mvar"])
                    self.net.load.at[load_index, "p_mw"] = current_p * 1.85
                    self.net.load.at[load_index, "q_mvar"] = current_q * 1.85
            return FaultInfo(
                type="overload",
                location="F3_Ghusuri",
                severity="critical",
                description="Industrial load surge on Ghusuri feeder - 185% rated load",
                value=1.85,
            )

        if self._demo_scenario == "low_voltage_f8":
            for raw_index, row in self.net.load.iterrows():
                load_index = _to_int(raw_index)
                if "F8_Nischinda" in _to_str(row["name"]):
                    current_p = _to_float(self.net.load.at[load_index, "p_mw"])
                    self.net.load.at[load_index, "p_mw"] = current_p * 1.50
            return FaultInfo(
                type="low_voltage",
                location="F8_Nischinda",
                severity="warning",
                description="End-of-feeder voltage below 0.94 pu - Nischinda peripheral zone",
                value=0.94,
            )

        if self._demo_scenario == "transformer_stress":
            for raw_index in self.net.load.index:
                load_index = _to_int(raw_index)
                self.net.load.at[load_index, "p_mw"] = _to_float(self._base_loads_p[load_index]) * 1.30
                self.net.load.at[load_index, "q_mvar"] = _to_float(self._base_loads_q[load_index]) * 1.30
            return FaultInfo(
                type="transformer_fault",
                location="T1_20MVA + T2_20MVA",
                severity="warning",
                description="Both 20MVA transformers above 85% loading - summer evening peak",
                value=0.87,
            )

        if self._demo_scenario == "power_quality":
            for raw_index, row in self.net.load.iterrows():
                load_index = _to_int(raw_index)
                if "F4_Market" in _to_str(row["name"]):
                    fluctuation = float(np.random.choice([0.7, 1.4]))
                    current_p = _to_float(self.net.load.at[load_index, "p_mw"])
                    self.net.load.at[load_index, "p_mw"] = current_p * fluctuation
            return FaultInfo(
                type="low_voltage",
                location="F4_Market",
                severity="warning",
                description="Voltage fluctuation on Market feeder - possible capacitor bank issue",
                value=0.96,
            )

        return None

    def set_demo_scenario(self, scenario: str | None) -> None:
        self._demo_scenario = scenario

    def step(self) -> SimSnapshot:
        """Compute one simulation step and return a snapshot."""
        sim_dt = self._get_sim_datetime()
        self._apply_load_factors(sim_dt)
        fault = self._apply_demo_scenario(sim_dt)
        print(f"Sim step {self._step} - Simulated time: {sim_dt.strftime('%H:%M:%S')} - Demo scenario: {self._demo_scenario or 'None'}")
        print(self.net)

        try:
            pp.runpp(self.net, **STEP_RUNPP_KWARGS)
            converged = True
        except Exception:
            converged = False

        if not converged:
            self._step += 1
            assert self._last_snapshot is not None
            return self._last_snapshot

        total_gen = _to_float(self.net.res_ext_grid.p_mw.sum())
        total_load = _to_float(self.net.res_bus.p_mw.abs().sum()) - _to_float(self.net.res_ext_grid.p_mw.sum())
        line_loss = _to_float(self.net.res_line.pl_mw.sum())
        trafo_loss = _to_float(self.net.res_trafo.pl_mw.sum())
        total_loss = line_loss + trafo_loss
        total_q = _to_float(self.net.res_bus.q_mvar.abs().sum()) / 2
        pf = total_gen / max((total_gen**2 + total_q**2) ** 0.5, 1e-6)

        self._simulate_frequency(abs(total_gen))

        trafo_loadings = self.net.res_trafo["loading_percent"].values
        grid_summary = GridSummary(
            total_load_mw=round(abs(total_load), 3),
            total_gen_mw=round(abs(total_gen), 3),
            total_loss_mw=round(total_loss, 4),
            loss_pct=round(total_loss / max(abs(total_gen), 1e-6) * 100, 2),
            frequency_hz=round(self._freq, 4),
            rocof_hz_per_s=round(self._rocof, 5),
            power_factor=round(float(pf), 3),
            vm_min_pu=round(_to_float(self.net.res_bus.vm_pu.min()), 4),
            vm_max_pu=round(_to_float(self.net.res_bus.vm_pu.max()), 4),
            max_line_loading_pct=round(_to_float(self.net.res_line.loading_percent.max()), 1),
            max_trafo_loading_pct=round(_to_float(self.net.res_trafo.loading_percent.max()), 1),
            t1_loading_pct=round(_to_float(trafo_loadings[0]) if len(trafo_loadings) > 0 else 0.0, 1),
            t2_loading_pct=round(_to_float(trafo_loadings[1]) if len(trafo_loadings) > 1 else 0.0, 1),
        )

        if fault is None:
            fault = self._detect_faults()

        buses: list[DataDict] = []
        for raw_index, row in self.net.bus.iterrows():
            bus_index = _to_int(raw_index)
            res = self.net.res_bus.loc[bus_index]
            buses.append({
                "id": bus_index,
                "name": _to_str(row["name"]),
                "vn_kv": _to_float(row["vn_kv"]),
                "vm_pu": round(_to_float(res["vm_pu"]), 4),
                "va_degree": round(_to_float(res["va_degree"]), 3),
                "p_mw": round(_to_float(res["p_mw"]), 4),
                "q_mvar": round(_to_float(res["q_mvar"]), 4),
            })

        lines: list[DataDict] = []
        for raw_index, row in self.net.line.iterrows():
            line_index = _to_int(raw_index)
            res = self.net.res_line.loc[line_index]
            lines.append({
                "id": line_index,
                "name": _to_str(row["name"]),
                "from_bus": _to_int(row["from_bus"]),
                "to_bus": _to_int(row["to_bus"]),
                "loading_pct": round(_to_float(res["loading_percent"]), 1),
                "pl_mw": round(_to_float(res["pl_mw"]), 5),
                "i_ka": round(_to_float(res["i_ka"]), 4),
            })

        trafos: list[DataDict] = []
        for raw_index, row in self.net.trafo.iterrows():
            trafo_index = _to_int(raw_index)
            res = self.net.res_trafo.loc[trafo_index]
            lv_bus = _to_int(row["lv_bus"])
            vm_lv = _to_float(self.net.res_bus.loc[lv_bus, "vm_pu"])
            trafos.append({
                "id": trafo_index,
                "name": _to_str(row["name"]),
                "sn_mva": _to_float(row["sn_mva"]),
                "loading_pct": round(_to_float(res["loading_percent"]), 1),
                "pl_mw": round(_to_float(res["pl_mw"]), 5),
                "vm_lv_pu": round(vm_lv, 4),
            })

        feeders = self._build_feeder_summary(sim_dt)
        fault_dict = cast(DataDict, asdict(fault)) if fault else None

        snapshot = SimSnapshot(
            ts=time.time(),
            sim_time=sim_dt.strftime("%H:%M IST"),
            step=self._step,
            buses=buses,
            lines=lines,
            trafos=trafos,
            feeders=feeders,
            grid=cast(DataDict, asdict(grid_summary)),
            fault=fault_dict,
            demo_scenario=self._demo_scenario,
        )
        self._last_snapshot = snapshot
        self._step += 1
        return snapshot

    def _detect_faults(self) -> FaultInfo | None:
        """Auto-detect abnormal conditions in the network."""
        vm_min = _to_float(self.net.res_bus.vm_pu.min())
        if vm_min < 0.94:
            bus_index = _to_int(self.net.res_bus.vm_pu.idxmin())
            bus_name = _to_str(self.net.bus.loc[bus_index, "name"])
            return FaultInfo(
                type="low_voltage",
                location=bus_name,
                severity="critical" if vm_min < 0.92 else "warning",
                description=f"Voltage {vm_min:.3f} pu below 0.94 pu limit at {bus_name}",
                value=round(vm_min, 4),
            )

        max_load = _to_float(self.net.res_line.loading_percent.max())
        if max_load > 90:
            line_index = _to_int(self.net.res_line.loading_percent.idxmax())
            line_name = _to_str(self.net.line.loc[line_index, "name"])
            return FaultInfo(
                type="overload",
                location=line_name,
                severity="critical" if max_load > 100 else "warning",
                description=f"Line {line_name} loading {max_load:.1f}% - thermal limit approaching",
                value=round(max_load, 1),
            )

        max_trafo = _to_float(self.net.res_trafo.loading_percent.max())
        if max_trafo > 85:
            trafo_index = _to_int(self.net.res_trafo.loading_percent.idxmax())
            trafo_name = _to_str(self.net.trafo.loc[trafo_index, "name"])
            return FaultInfo(
                type="transformer_fault",
                location=trafo_name,
                severity="critical" if max_trafo > 100 else "warning",
                description=f"Transformer {trafo_name} loading {max_trafo:.1f}%",
                value=round(max_trafo, 1),
            )

        if abs(self._freq - 50.0) > 0.2:
            return FaultInfo(
                type="frequency",
                location="Grid",
                severity="warning",
                description=f"Frequency deviation: {self._freq:.3f} Hz (limit +/-0.2 Hz)",
                value=round(self._freq, 4),
            )

        return None

    def _build_feeder_summary(self, sim_dt: datetime) -> list[DataDict]:
        feeders: list[DataDict] = []
        for feeder_key, feeder_type in FEEDER_TYPES.items():
            factor = get_load_factor(sim_dt, feeder_type)
            peak_mw = FEEDER_PEAK_MW[feeder_key]
            p_mw = peak_mw * factor

            feeder_prefix = feeder_key
            feeder_lines = [
                _to_int(raw_index)
                for raw_index, row in self.net.line.iterrows()
                if feeder_prefix.replace("_", "") in _to_str(row["name"]).replace("_", "")
            ]
            if feeder_lines:
                max_loading = _to_float(self.net.res_line.loc[feeder_lines, "loading_percent"].max())
            else:
                max_loading = factor * 70

            status = (
                "critical" if max_loading > 100 else
                "overload" if max_loading > 90 else
                "warning" if max_loading > 75 else
                "ok"
            )

            feeders.append({
                "name": feeder_key,
                "display_name": feeder_key.replace("_", " ").replace("F1 ", "F1: ").replace(
                    "F2 ", "F2: ").replace("F3 ", "F3: ").replace("F4 ", "F4: ").replace(
                    "F5 ", "F5: ").replace("F6 ", "F6: ").replace("F7 ", "F7: ").replace(
                    "F8 ", "F8: "),
                "feeder_type": feeder_type,
                "p_mw": round(p_mw, 3),
                "q_mvar": round(p_mw * 0.48, 3),
                "loading_pct": round(max_loading, 1),
                "peak_mw": peak_mw,
                "load_factor": round(factor, 3),
                "status": status,
            })
        return feeders


async def run_simulation(
    engine: SimulationEngine,
    callback: SimCallback,
    stop_event: asyncio.Event,
) -> None:
    """Run simulation loop, calling callback with each snapshot."""
    while not stop_event.is_set():
        t0 = time.time()
        snapshot = engine.step()
        await callback(snapshot)
        elapsed = time.time() - t0
        await asyncio.sleep(max(0.0, STEP_SECONDS - elapsed))
