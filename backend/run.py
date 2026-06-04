"""Start the JANUS backend."""

from __future__ import annotations

import sys
from importlib import import_module
from pathlib import Path
from typing import cast

import uvicorn
from fastapi import FastAPI

app: FastAPI

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    app = cast(FastAPI, getattr(import_module("backend.core.api.main_dss"), "app"))
else:
    from .core.api.main_dss import app as imported_app
    app = imported_app


def main() -> None:
    print("=" * 60)
    print("JANUS - Power Grid Analytics & Management System")
    print("CESC Salkia Substation Digital Twin")
    print("=" * 60)
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8000,
        log_level="info",
        ws_ping_interval=20,
        ws_ping_timeout=30,
    )


if __name__ == "__main__":
    main()
