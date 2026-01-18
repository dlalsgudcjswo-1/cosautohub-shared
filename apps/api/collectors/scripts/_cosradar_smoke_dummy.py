#!/usr/bin/env python3
"""COS RADAR smoke helper.

This script is NOT a real collector.

It exists only to allow end-to-end smoke testing in environments where real
external API keys are unavailable. It is invoked by the Node.js collectors
wrapper when specific COSRADAR_FORCE_* environment variables are set.

SECURITY:
- Never prints environment variables.
- Never prints key material.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Optional


def _truthy(v: Optional[str]) -> bool:
    if v is None:
        return False
    s = str(v).strip().lower()
    return s in {"1", "true", "yes", "y", "on"}


def _now_ms() -> int:
    return int(time.time() * 1000)


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _ensure_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)


def _touch_dummy_raw(dir_path: Path) -> None:
    _ensure_dir(dir_path)
    _write_json(dir_path / "dummy.json", {"ok": True, "ts": _now_ms()})


def _make_blog_like(run_dir: Path) -> None:
    _write_json(run_dir / "run_meta.json", {"totals": {"api_calls": 1}, "_smoke": True})
    _touch_dummy_raw(run_dir / "raw")
    _write_text(run_dir / "items.jsonl", json.dumps({"id": "dummy", "ts": _now_ms()}, ensure_ascii=False) + "\n")


def _make_datalab(run_dir: Path) -> None:
    _write_json(run_dir / "run_meta.json", {"totals": {"api_calls": 1}, "_smoke": True})
    _write_json(run_dir / "request.json", {"query": "smoke", "ts": _now_ms()})
    _write_json(run_dir / "response_raw.json", {"result": "smoke", "ts": _now_ms()})
    _write_text(run_dir / "trend_normalized.jsonl", json.dumps({"keyword": "smoke", "value": 1}, ensure_ascii=False) + "\n")


def _make_google_like(run_dir: Path) -> None:
    _write_json(run_dir / "run_summary.json", {"used_units": 1, "_smoke": True})
    _ensure_dir(run_dir / "tables")
    _write_text(run_dir / "tables" / "api_calls.jsonl", json.dumps({"ts": _now_ms(), "ok": True}, ensure_ascii=False) + "\n")
    _touch_dummy_raw(run_dir / "raw")


def _make_youtube(run_dir: Path) -> None:
    _write_json(run_dir / "run_summary.json", {"budget_used_total": 1, "_smoke": True})
    _write_json(run_dir / "run_config.json", {"regions": ["KR"], "_smoke": True})
    region = run_dir / "KR"
    _touch_dummy_raw(region / "raw")
    _ensure_dir(region / "tables")
    _write_text(region / "tables" / "summary.json", json.dumps({"region": "KR", "ok": True}, ensure_ascii=False) + "\n")


def _make_shopping(work_output_dir: Path) -> None:
    # NAVER_SHOPPING standardizer treats work_output_dir as the script run dir.
    _touch_dummy_raw(work_output_dir / "raw")
    _write_text(work_output_dir / "items.jsonl", json.dumps({"id": "dummy", "ts": _now_ms()}, ensure_ascii=False) + "\n")


def _make_success_outputs(source: str, work_output_dir: Path) -> None:
    src = source.strip().upper()

    if src == "NAVER_SHOPPING":
        _make_shopping(work_output_dir)
        return

    run_dir = work_output_dir / f"smoke_{_now_ms()}"
    _ensure_dir(run_dir)

    if src in {"NAVER_BLOG", "NAVER_NEWS"}:
        _make_blog_like(run_dir)
        return
    if src == "NAVER_DATALAB":
        _make_datalab(run_dir)
        return
    if src in {"GOOGLE_CSE", "GOOGLE_KG"}:
        _make_google_like(run_dir)
        return
    if src == "YOUTUBE":
        _make_youtube(run_dir)
        return

    # Fallback: create a generic run_meta.json and a raw dir.
    _write_json(run_dir / "run_meta.json", {"_smoke": True, "totals": {"api_calls": 1}})
    _touch_dummy_raw(run_dir / "raw")


def main() -> int:
    kind = (os.environ.get("COSRADAR_SMOKE_KIND") or "").strip().lower()
    if not kind:
        # Backward compatible: use FORCE flags if kind isn't passed.
        if _truthy(os.environ.get("COSRADAR_FORCE_QUOTA")):
            kind = "quota"
        elif _truthy(os.environ.get("COSRADAR_FORCE_SUCCESS")):
            kind = "success"

    if kind == "quota":
        # Emit text patterns that our JS classifier detects as RATE_LIMIT.
        sys.stderr.write("HTTP 429 Too Many Requests (forced smoke)\n")
        sys.stderr.write("rate limit exceeded\n")
        return 1

    if kind != "success":
        sys.stderr.write("Unknown COSRADAR_SMOKE_KIND; expected quota|success\n")
        return 2

    source = os.environ.get("COSRADAR_SOURCE") or "UNKNOWN"
    work_output_dir_raw = os.environ.get("COSRADAR_WORK_OUTPUT_DIR")
    if not work_output_dir_raw:
        sys.stderr.write("Missing COSRADAR_WORK_OUTPUT_DIR\n")
        return 2

    work_output_dir = Path(work_output_dir_raw)
    work_output_dir.mkdir(parents=True, exist_ok=True)
    _make_success_outputs(source, work_output_dir)
    # Keep stdout/stderr minimal.
    sys.stdout.write("smoke success\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
