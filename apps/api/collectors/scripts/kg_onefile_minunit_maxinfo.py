#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
kg_onefile_minunit_maxinfo.py
- Google Knowledge Graph Search API(entities:search)로 텍스트를 "정규화된 엔티티" 후보로 변환/매핑
- 목표: 검색 스니펫/댓글/제목에서 나온 브랜드/제품/성분명을 "동일 엔티티"로 통합하기 위한 10유닛 스모크 테스트

핵심 포인트(유닛):
- 본 스크립트에서 '유닛'은 요청 1회로 정의합니다.
- limit를 늘리는 것은 "유닛"을 늘리지 않지만(요청 수 동일), 응답 크기/처리 시간이 커질 수 있습니다.
"""

from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import hashlib
import json
import os
import random
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests


BASE_URL = "https://kgsearch.googleapis.com/v1/entities:search"


def now_utc_iso_z() -> str:
    return dt.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def sha1_hex(s: str) -> str:
    return hashlib.sha1(s.encode("utf-8")).hexdigest()


def ensure_dir(p: Path) -> None:
    p.mkdir(parents=True, exist_ok=True)


def dump_json(path: Path, obj: Any) -> None:
    ensure_dir(path.parent)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")


def append_jsonl(path: Path, row: Dict[str, Any]) -> None:
    ensure_dir(path.parent)
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")


def read_lines(path: Path) -> List[str]:
    out: List[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        out.append(s)
    return out


@dataclasses.dataclass
class UnitBudget:
    max_units: int
    used: int = 0

    def can_consume(self, n: int = 1) -> bool:
        return (self.used + n) <= self.max_units

    def consume(self, n: int = 1) -> None:
        if not self.can_consume(n):
            raise RuntimeError(f"UnitBudget exceeded: used={self.used}, need={n}, max={self.max_units}")
        self.used += n


@dataclasses.dataclass
class Config:
    api_key: str

    # KG params
    languages: Optional[str] = "ko"  # ISO-639. 예: "ko", "en". (docs: languages param)
    types: Optional[List[str]] = None  # schema.org types. 예: ["Organization","Product"]
    limit: int = 10  # default 20, max 500 (높으면 timeout 가능)
    prefix: bool = False
    indent: bool = False

    # runtime/output
    out_root: Path = Path("out/kg_onefile")
    sleep_s: float = 0.12
    timeout_s: float = 20.0
    max_retries: int = 5
    min_backoff_s: float = 0.5
    max_backoff_s: float = 8.0
    cache_ttl_days: int = 30  # KG는 비교적 안정적이므로 장기 캐싱 권장


def request_cache_key(query: str, cfg: Config) -> str:
    blob = json.dumps(
        {
            "query": query,
            "languages": cfg.languages,
            "types": cfg.types,
            "limit": cfg.limit,
            "prefix": cfg.prefix,
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    return sha1_hex(blob)


def load_state(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {"request_cache": {}}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"request_cache": {}}


def save_state(path: Path, state: Dict[str, Any]) -> None:
    dump_json(path, state)


def should_skip_by_ttl_days(state: Dict[str, Any], key: str, ttl_days: int) -> bool:
    cache = state.get("request_cache", {})
    if key not in cache:
        return False
    last_ts = cache.get(key, {}).get("last_utc_ts")
    if not last_ts:
        return False
    try:
        last = dt.datetime.fromisoformat(last_ts.replace("Z", "+00:00"))
    except Exception:
        return False
    age = dt.datetime.now(dt.timezone.utc) - last
    return age.total_seconds() < ttl_days * 86400.0


def mark_state(state: Dict[str, Any], key: str, meta: Dict[str, Any]) -> None:
    state.setdefault("request_cache", {})
    state["request_cache"][key] = {"last_utc_ts": now_utc_iso_z(), **meta}


def http_get_json_with_retry(
    sess: requests.Session,
    url: str,
    params: Dict[str, Any],
    timeout_s: float,
    max_retries: int,
    min_backoff_s: float,
    max_backoff_s: float,
) -> Tuple[int, Dict[str, Any]]:
    last_exc: Optional[Exception] = None
    for attempt in range(max_retries + 1):
        try:
            r = sess.get(url, params=params, timeout=timeout_s)
            status = r.status_code
            if status == 200:
                return status, r.json()
            try:
                payload = r.json()
            except Exception:
                payload = {"error": {"message": r.text[:500], "code": status}}
            if status in (429, 500, 502, 503, 504):
                backoff = min(max_backoff_s, min_backoff_s * (2 ** attempt)) + random.random() * 0.25
                time.sleep(backoff)
                continue
            return status, payload
        except Exception as e:
            last_exc = e
            backoff = min(max_backoff_s, min_backoff_s * (2 ** attempt)) + random.random() * 0.25
            time.sleep(backoff)
            continue
    raise RuntimeError(f"HTTP request failed after retries: {last_exc}")


def make_params(cfg: Config, query: str) -> Dict[str, Any]:
    params: Dict[str, Any] = {
        "query": query,
        "key": cfg.api_key,
        "limit": int(cfg.limit),
        "indent": "true" if cfg.indent else "false",
        "prefix": "true" if cfg.prefix else "false",
    }
    if cfg.languages:
        params["languages"] = cfg.languages
    if cfg.types:
        # docs: types can be repeated; requests can encode list as repeated keys
        params["types"] = cfg.types
    return params


def run(cfg: Config, surface_forms: List[str], max_units: int, dry_run: bool = False) -> Path:
    run_ts = dt.datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    run_dir = cfg.out_root / run_ts
    raw_dir = run_dir / "raw"
    tables_dir = run_dir / "tables"
    ensure_dir(raw_dir)
    ensure_dir(tables_dir)

    state_path = cfg.out_root / "state.json"
    state = load_state(state_path)

    budget = UnitBudget(max_units=max_units)
    sess = requests.Session()

    api_calls_path = tables_dir / "api_calls.jsonl"
    entities_path = tables_dir / "entities.jsonl"       # 후보 엔티티 전체
    best_path = tables_dir / "best_entities.jsonl"      # top1만 추려서(정규화 매핑용)

    collected_calls = 0
    collected_candidates = 0
    skipped_by_cache = 0

    for sf in surface_forms:
        if not budget.can_consume(1):
            break

        key = request_cache_key(sf, cfg)
        if should_skip_by_ttl_days(state, key, cfg.cache_ttl_days):
            skipped_by_cache += 1
            continue

        params = make_params(cfg, sf)
        call_meta = {
            "ts_utc": now_utc_iso_z(),
            "surface_form": sf,
            "cache_key": key,
            "params_wo_key": {k: v for k, v in params.items() if k != "key"},
        }

        if dry_run:
            append_jsonl(api_calls_path, {**call_meta, "dry_run": True})
            budget.consume(1)
            mark_state(state, key, {"dry_run": True})
            time.sleep(cfg.sleep_s)
            continue

        budget.consume(1)
        status, payload = http_get_json_with_retry(
            sess=sess,
            url=BASE_URL,
            params=params,
            timeout_s=cfg.timeout_s,
            max_retries=cfg.max_retries,
            min_backoff_s=cfg.min_backoff_s,
            max_backoff_s=cfg.max_backoff_s,
        )

        raw_name = f"{sha1_hex(sf)[:10]}_status{status}.json"
        dump_json(raw_dir / raw_name, payload)

        append_jsonl(api_calls_path, {**call_meta, "http_status": status, "raw_file": raw_name})
        collected_calls += 1

        # 후보 엔티티들
        items = payload.get("itemListElement") or []
        best_row: Optional[Dict[str, Any]] = None
        best_score = None

        for idx, el in enumerate(items):
            # el 구조: { "@type": "EntitySearchResult", "result": {...}, "resultScore": ... }
            result = el.get("result") or {}
            score = el.get("resultScore")
            row = {
                "ts_utc": now_utc_iso_z(),
                "surface_form": sf,
                "rank": idx + 1,
                "resultScore": score,
                "result": result,  # 최대정보: result 통째로
                "http_status": status,
                "raw_file": raw_name,
            }
            append_jsonl(entities_path, row)
            collected_candidates += 1

            if best_score is None:
                best_score = score
                best_row = row
            else:
                try:
                    if score is not None and best_score is not None and float(score) > float(best_score):
                        best_score = score
                        best_row = row
                except Exception:
                    pass

        if best_row is not None:
            # 정규화 매핑에 필요한 핵심 필드도 한 번 더 평탄화해서 넣어줌
            r = best_row.get("result") or {}
            flat = {
                "ts_utc": best_row["ts_utc"],
                "surface_form": sf,
                "best_resultScore": best_row.get("resultScore"),
                "id": r.get("@id"),
                "name": r.get("name"),
                "types": r.get("@type"),
                "description": r.get("description"),
                "url": r.get("url"),
                "detailedDescription": r.get("detailedDescription"),
                "http_status": status,
                "raw_file": raw_name,
            }
            append_jsonl(best_path, flat)

        mark_state(state, key, {"http_status": status, "raw_file": raw_name})
        time.sleep(cfg.sleep_s)

    run_summary = {
        "run_ts_utc": now_utc_iso_z(),
        "run_dir": str(run_dir),
        "max_units": max_units,
        "used_units": budget.used,
        "collected_calls": collected_calls,
        "collected_candidates": collected_candidates,
        "skipped_by_cache": skipped_by_cache,
        "notes": [
            "유닛=요청 1회로 계산",
            "limit는 응답 크기/시간에 영향(요청 수=유닛에는 영향 없음)",
            "types/languages를 좁히면 정규화 품질과 안정성이 올라가고, 후속 파이프라인 비용이 줄어듦",
        ],
    }
    dump_json(run_dir / "run_summary.json", run_summary)
    save_state(state_path, state)
    return run_dir


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Knowledge Graph Search API minimal-unit collector (entity normalization).")
    p.add_argument("--api_key", default=os.environ.get("KG_API_KEY") or os.environ.get("GOOGLE_API_KEY"), help="API key (env: KG_API_KEY).")
    p.add_argument("--surface", action="append", default=[], help="Surface form (repeatable). e.g., COSRX, 코스알엑스")
    p.add_argument("--surface_file", type=str, default=None, help="Text file: one surface form per line.")
    p.add_argument("--max_units", type=int, default=10, help="Max request units (default 10).")
    p.add_argument("--languages", type=str, default="ko", help="Language codes, e.g., ko or en.")
    p.add_argument("--types", type=str, default=None, help="Comma-separated schema.org types, e.g., Organization,Product.")
    p.add_argument("--limit", type=int, default=10, help="Max candidates per request (default 10).")
    p.add_argument("--prefix", action="store_true", help="Enable prefix match.")
    p.add_argument("--indent", action="store_true", help="Pretty JSON response (bigger payload).")
    p.add_argument("--out_root", type=str, default="out/kg_onefile", help="Output root directory.")
    p.add_argument("--sleep_s", type=float, default=0.12, help="Sleep between calls.")
    p.add_argument("--timeout_s", type=float, default=20.0, help="HTTP timeout seconds.")
    p.add_argument("--cache_ttl_days", type=int, default=30, help="Skip same request within TTL days.")
    p.add_argument("--dry_run", action="store_true", help="Do not call API; only log planned calls and consume units.")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    if not args.api_key:
        raise SystemExit("Missing api_key. Set env KG_API_KEY (or pass --api_key).")

    surface_forms: List[str] = list(args.surface or [])
    if args.surface_file:
        surface_forms.extend(read_lines(Path(args.surface_file)))

    # 스모크 테스트용: 빈 입력이면 종료 (명시적으로 넣는 걸 추천)
    surface_forms = [s for s in surface_forms if s.strip()]
    if not surface_forms:
        raise SystemExit("No surface forms provided. Use --surface or --surface_file.")

    types_list: Optional[List[str]] = None
    if args.types:
        types_list = [t.strip() for t in args.types.split(",") if t.strip()]

    cfg = Config(
        api_key=args.api_key,
        languages=args.languages.strip() if args.languages else None,
        types=types_list,
        limit=max(1, min(500, int(args.limit))),
        prefix=bool(args.prefix),
        indent=bool(args.indent),
        out_root=Path(args.out_root),
        sleep_s=max(0.0, float(args.sleep_s)),
        timeout_s=float(args.timeout_s),
        cache_ttl_days=int(args.cache_ttl_days),
    )

    run_dir = run(cfg, surface_forms=surface_forms[: args.max_units], max_units=int(args.max_units), dry_run=bool(args.dry_run))
    print(str(run_dir.resolve()))


if __name__ == "__main__":
    main()
