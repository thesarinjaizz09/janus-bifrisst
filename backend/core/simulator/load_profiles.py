"""
janus/backend/core/simulator/load_profiles.py

Howrah/Salkia load profiles based on:
  - WBERC load research studies (filed with tariff petitions)
  - CEA Load Generation Balance Report
  - POSOCO Eastern Region hourly data patterns
  - Salkia load composition: 75% residential, 15% commercial, 10% industrial

Seasonal definitions (Kolkata climate):
  Summer:  Mar 15 - Jun 30  (pre-monsoon + early monsoon, max AC load)
  Monsoon: Jul 01 - Sep 30  (reduced AC, lower industrial)
  Autumn:  Oct 01 - Nov 14  (transitional, mild)
  Winter:  Nov 15 - Feb 28  (no AC, lighting peak, fog loads)
  Spring:  Mar 01 - Mar 14  (transitional)
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal, TypeAlias

import numpy as np


FeederType: TypeAlias = Literal["residential", "commercial", "industrial", "mixed"]


# Per-component diurnal profiles (24 hourly multipliers, base = peak = 1.0)
RESIDENTIAL_SUMMER: list[float] = [
    0.42, 0.38, 0.35, 0.33, 0.32, 0.36,
    0.52, 0.72, 0.80, 0.78, 0.80, 0.88,
    1.05, 1.10, 1.12, 1.10, 0.98, 0.95,
    1.05, 1.25, 1.30, 1.20, 0.88, 0.62,
]

RESIDENTIAL_WINTER: list[float] = [
    0.40, 0.36, 0.33, 0.31, 0.30, 0.38,
    0.62, 0.82, 0.85, 0.80, 0.75, 0.78,
    0.78, 0.75, 0.72, 0.74, 0.80, 0.88,
    1.00, 1.20, 1.25, 1.15, 0.90, 0.65,
]

RESIDENTIAL_MONSOON: list[float] = [
    0.38, 0.35, 0.32, 0.30, 0.30, 0.34,
    0.48, 0.65, 0.72, 0.70, 0.72, 0.75,
    0.80, 0.82, 0.80, 0.78, 0.80, 0.88,
    0.95, 1.10, 1.15, 1.05, 0.80, 0.55,
]

COMMERCIAL: list[float] = [
    0.15, 0.12, 0.10, 0.10, 0.10, 0.12,
    0.20, 0.45, 0.75, 0.90, 0.95, 1.00,
    1.00, 0.98, 0.95, 0.98, 1.00, 0.90,
    0.85, 0.80, 0.70, 0.50, 0.30, 0.18,
]

INDUSTRIAL: list[float] = [
    0.65, 0.62, 0.60, 0.60, 0.65, 0.70,
    0.80, 0.85, 0.90, 0.92, 0.92, 0.90,
    0.88, 0.85, 0.88, 0.90, 0.88, 0.80,
    0.72, 0.68, 0.65, 0.65, 0.65, 0.65,
]


def get_season(dt: datetime) -> str:
    m, d = dt.month, dt.day
    if (m == 3 and d >= 15) or (4 <= m <= 6):
        return "summer"
    if 7 <= m <= 9:
        return "monsoon"
    if m == 10 or (m == 11 and d < 15):
        return "autumn"
    return "winter"


def get_load_factor(dt: datetime, feeder_type: FeederType = "residential") -> float:
    """
    Get the load multiplier for a given datetime and feeder type.

    Args:
        dt: datetime object (IST assumed)
        feeder_type: 'residential', 'commercial', 'industrial', or 'mixed'

    Returns:
        Load factor multiplier (0-1.3 range)
    """
    hour = dt.hour
    season = get_season(dt)

    if feeder_type == "residential":
        if season == "summer":
            base = RESIDENTIAL_SUMMER[hour]
        elif season == "monsoon":
            base = RESIDENTIAL_MONSOON[hour]
        else:
            base = RESIDENTIAL_WINTER[hour]
    elif feeder_type == "commercial":
        base = COMMERCIAL[hour]
    elif feeder_type == "industrial":
        base = INDUSTRIAL[hour]
    elif feeder_type == "mixed":
        if season == "summer":
            res = RESIDENTIAL_SUMMER[hour]
        elif season == "monsoon":
            res = RESIDENTIAL_MONSOON[hour]
        else:
            res = RESIDENTIAL_WINTER[hour]
        base = 0.75 * res + 0.15 * COMMERCIAL[hour] + 0.10 * INDUSTRIAL[hour]
    else:
        base = 0.70

    noise = float(np.random.normal(0, 0.015))
    return float(np.clip(base + noise, 0.10, 1.40))


FEEDER_TYPES: dict[str, FeederType] = {
    "F1_SalkiaMain": "mixed",
    "F2_RKP": "residential",
    "F3_Ghusuri": "industrial",
    "F4_Market": "commercial",
    "F5_Belilious": "mixed",
    "F6_HariharSeth": "residential",
    "F7_StationRd": "commercial",
    "F8_Nischinda": "residential",
}

FEEDER_PEAK_MW: dict[str, float] = {
    "F1_SalkiaMain": 2.14,
    "F2_RKP": 1.80,
    "F3_Ghusuri": 1.83,
    "F4_Market": 1.69,
    "F5_Belilious": 2.01,
    "F6_HariharSeth": 1.42,
    "F7_StationRd": 1.38,
    "F8_Nischinda": 1.06,
}
