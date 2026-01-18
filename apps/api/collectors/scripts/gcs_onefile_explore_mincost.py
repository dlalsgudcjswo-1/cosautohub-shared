#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
gcs_onefile_explore_mincost.py
--------------------------------
Google Programmable Search Engine (Custom Search JSON API) 수집기.

목표(1인 사업자/마케터 기준):
- "탐색(Exploration)"을 저비용으로 반복 실행(예: 하루 1회, 10유닛)해서
  오늘 의사결정에 필요한 웹 신호(리뷰/불만/트렌드)를 빠르게 확보한다.

탐색(Exploration) 정의(본 스크립트의 운영 정의):
- 제한된 요청 예산(max_units) 내에서,
  (1) 키워드 커버리지(다양성) + (2) 최근성(dateRestrict) + (3) 중복 최소화(duplicate filter + URL canonicalize)
  를 우선시하여 "새로운 링크/스니펫"을 최대한 얻는 수집 전략.

리소스/비용 최소화 전략:
- Custom Search는 비용/쿼터가 "요청 1회" 단위(=유닛)로 발생한다.
- 1유닛당 결과량을 최대화하기 위해 기본 num=10(최대)을 사용한다. (num은 1~10) 
- pages=1 기본: 페이지네이션은 페이지마다 요청 1회 추가(=유닛 추가)라서 비용이 증가한다.
- fields(Partial response) 기본 활성화: 네트워크/저장 비용을 줄이기 위해 필요한 필드만 받는다.
  (주의: fields는 '유닛 비용'은 줄이지 못하고 페이로드만 줄인다.)

출력:
- out_root/<RUN_TS>/
  - raw/            (옵션) API 원본 JSON 저장
  - tables/
      - api_calls.jsonl     (요청 단위 로그)
      - queries.jsonl       (쿼리 단위 메타)
      - items.jsonl         (결과 평탄화: 최소 필드 + 계산 필드)
  - run_summary.json
- out_root/state.json       (요청 캐시/URL seen 상태)

환경변수:
- GOOGLE_CSE_API_KEY (또는 GOOGLE_API_KEY) : API Key
- GOOGLE_CSE_CX (또는 CSE_CX)              : Search Engine ID (cx)

주의(공식 제한):
- num 최대 10, start+num > 100이면 에러(=한 쿼리당 최대 100결과) — pages를 늘려도 100까지만.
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
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import requests

BASE_URL = "https://customsearch.googleapis.com/customsearch/v1"

# ---- Defaults tuned for "1인 사업자 탐색" ----
DEFAULT_EXPLORE_TEMPLATES = [
    # 1) 긍정/경험
    '{kw} (review OR 후기 OR 리뷰)',
    # 2) 불만/부작용/리스크
    '{kw} (complaints OR complaint OR 부작용 OR 단점 OR "피부 트러블")',
]
# Deep-dive 템플릿(유닛이 더 있을 때)
DEFAULT_DEEP_TEMPLATES = DEFAULT_EXPLORE_TEMPLATES + [
    '{kw} (ingredient OR 성분 OR "전성분")',
    '{kw} (trend OR trending OR 유행 OR "요즘")',
]

TRACKING_QUERY_KEYS_PREFIX = ("utm_",)
TRACKING_QUERY_KEYS_EXACT = {
    "gclid", "fbclid", "igshid", "mc_cid", "mc_eid", "spm", "ref", "ref_src"
}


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


def canonicalize_url(url: str) -> str:
    """
    중복 제거 정확도를 올리기 위한 최소 canonicalization:
    - fragment 제거
    - 흔한 트래킹 파라미터 제거(utm_*, gclid, fbclid 등)
    """
    try:
        parts = urlsplit(url)
        q = []
        for k, v in parse_qsl(parts.query, keep_blank_values=True):
            lk = k.lower()
            if lk in TRACKING_QUERY_KEYS_EXACT:
                continue
            if any(lk.startswith(p) for p in TRACKING_QUERY_KEYS_PREFIX):
                continue
            q.append((k, v))
        query = urlencode(q, doseq=True)
        parts2 = parts._replace(query=query, fragment="")
        return urlunsplit(parts2)
    except Exception:
        return url


def get_domain(url: str) -> str:
    try:
        return urlsplit(url).netloc.lower()
    except Exception:
        return ""


def default_fields_selector() -> str:
    """
    fields(Partial response) 기본값.
    - items: title/link/displayLink/snippet만 받는다(가장 비용-효율적인 텍스트 신호)
    - searchInformation: totalResults/searchTime 정도만
    - spelling.correctedQuery는 오타 보정 힌트로 유용
    - queries.request는 디버깅/재현에 유용
    """
    return (
        "items(title,link,displayLink,snippet),"
        "searchInformation(totalResults,searchTime),"
        "spelling(correctedQuery),"
        "queries/request(searchTerms,count,startIndex)"
    )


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
    cx: str

    # Cost controls
    max_units: int = 10
    num: int = 10
    pages: int = 1  # each page consumes 1 unit
    page_start: int = 0  # page index offset (for pagination across runs)

    # Recency / locale
    date_restrict: Optional[str] = "d7"
    hl: Optional[str] = "ko"
    gl: Optional[str] = "KR"
    lr: Optional[str] = None

    # Result quality controls
    safe: Optional[str] = None  # "active" or "off"
    filter_dup: str = "1"       # duplicate content filter (0 off, 1 on)
    sort: Optional[str] = None  # e.g., "date"

    # Partial response
    fields: Optional[str] = dataclasses.field(default_factory=default_fields_selector)

    # Runtime
    out_root: Path = Path("out/gcs_onefile")
    request_ttl_hours: float = 20.0  # same params within TTL => skip (unit save)
    seen_url_ttl_days: int = 120     # prune seen_urls to keep state small
    sleep_s: float = 0.15
    timeout_s: float = 30.0
    max_retries: int = 5
    min_backoff_s: float = 0.5
    max_backoff_s: float = 8.0

    # Debug
    save_raw: bool = True


def load_state(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {"version": 2, "request_cache": {}, "seen_urls": {}}
    try:
        obj = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(obj, dict):
            raise ValueError("state not dict")
        obj.setdefault("version", 2)
        obj.setdefault("request_cache", {})
        obj.setdefault("seen_urls", {})
        return obj
    except Exception:
        return {"version": 2, "request_cache": {}, "seen_urls": {}}


def save_state(path: Path, state: Dict[str, Any]) -> None:
    dump_json(path, state)


def prune_seen_urls(state: Dict[str, Any], ttl_days: int) -> int:
    if ttl_days <= 0:
        return 0
    seen = state.get("seen_urls", {})
    if not isinstance(seen, dict):
        return 0
    now = dt.datetime.now(dt.timezone.utc)
    cutoff = now - dt.timedelta(days=ttl_days)
    removed = 0
    to_del = []
    for h, meta in seen.items():
        ts = (meta or {}).get("last_seen_utc")
        if not ts:
            continue
        try:
            t = dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except Exception:
            continue
        if t < cutoff:
            to_del.append(h)
    for h in to_del:
        seen.pop(h, None)
        removed += 1
    state["seen_urls"] = seen
    return removed


def request_cache_key(params_wo_key: Dict[str, Any]) -> str:
    blob = json.dumps(params_wo_key, sort_keys=True, ensure_ascii=False)
    return sha1_hex(blob)


def should_skip_request(state: Dict[str, Any], cache_key: str, ttl_hours: float) -> bool:
    cache = state.get("request_cache", {})
    meta = (cache or {}).get(cache_key)
    if not meta:
        return False
    ts = meta.get("last_utc_ts")
    if not ts:
        return False
    try:
        last = dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except Exception:
        return False
    age = dt.datetime.now(dt.timezone.utc) - last
    return age.total_seconds() < ttl_hours * 3600.0


def mark_request(state: Dict[str, Any], cache_key: str, meta: Dict[str, Any]) -> None:
    state.setdefault("request_cache", {})
    state["request_cache"][cache_key] = {"last_utc_ts": now_utc_iso_z(), **meta}


def http_get_json_with_retry(
    sess: requests.Session,
    url: str,
    params: Dict[str, Any],
    timeout_s: float,
    max_retries: int,
    min_backoff_s: float,
    max_backoff_s: float,
) -> Tuple[int, Dict[str, Any], float]:
    last_exc: Optional[Exception] = None
    for attempt in range(max_retries + 1):
        t0 = time.time()
        try:
            r = sess.get(url, params=params, timeout=timeout_s)
            dt_s = time.time() - t0
            status = r.status_code
            if status == 200:
                return status, r.json(), dt_s
            try:
                payload = r.json()
            except Exception:
                payload = {"error": {"code": status, "message": r.text[:500]}}
            if status in (429, 500, 502, 503, 504):
                backoff = min(max_backoff_s, min_backoff_s * (2 ** attempt)) + random.random() * 0.25
                time.sleep(backoff)
                continue
            return status, payload, dt_s
        except Exception as e:
            dt_s = time.time() - t0
            last_exc = e
            backoff = min(max_backoff_s, min_backoff_s * (2 ** attempt)) + random.random() * 0.25
            time.sleep(backoff)
            continue
    raise RuntimeError(f"HTTP request failed after retries: {last_exc}")


def normalize_query(q: str) -> str:
    return " ".join(q.split())


def plan_queries(
    explicit_queries: List[str],
    keywords: List[str],
    templates: List[str],
    max_units: int,
    pages: int,
    mode: str,
) -> List[str]:
    """
    쿼리 플래너(탐색 전략의 핵심):
    - max_units / pages 고려하여 "실제로 호출 가능한 쿼리 수"를 먼저 계산
    - 키워드 x 템플릿을 '균등하게' 섞어서(커버리지) 앞쪽 키워드 편향을 줄임
    """
    if pages <= 0:
        pages = 1
    max_queries = max_units // pages
    max_queries = max(0, max_queries)

    out: List[str] = []
    seen = set()

    def add(q: str) -> None:
        qq = normalize_query(q)
        if not qq or qq in seen:
            return
        seen.add(qq)
        out.append(qq)

    # 1) explicit queries 우선(에이전트가 이후 생성할 부분)
    for q in explicit_queries:
        add(q)
        if len(out) >= max_queries:
            return out[:max_queries]

    # 2) keyword 기반 생성(임시 단계)
    if not keywords:
        return out[:max_queries]

    # mode에 따라 템플릿 축소/확장
    if mode == "explore":
        use_templates = templates[: max(1, min(2, len(templates)))]
    else:
        use_templates = templates

    # 균형 배치: template 0로 모든 키워드, template 1로 모든 키워드 ...
    for tpl in use_templates:
        for kw in keywords:
            try:
                q = tpl.format(kw=kw)
            except Exception:
                continue
            add(q)
            if len(out) >= max_queries:
                return out[:max_queries]

    return out[:max_queries]


def make_params(cfg: Config, q: str, start: int) -> Dict[str, Any]:
    params: Dict[str, Any] = {
        "key": cfg.api_key,
        "cx": cfg.cx,
        "q": q,
        "num": int(cfg.num),
        "start": int(start),
        "filter": cfg.filter_dup,
    }
    if cfg.date_restrict:
        params["dateRestrict"] = cfg.date_restrict
    if cfg.hl:
        params["hl"] = cfg.hl
    if cfg.gl:
        params["gl"] = cfg.gl
    if cfg.lr:
        params["lr"] = cfg.lr
    if cfg.safe:
        params["safe"] = cfg.safe
    if cfg.sort:
        params["sort"] = cfg.sort
    if cfg.fields:
        params["fields"] = cfg.fields
    # payload 줄이기(가능한 경우)
    params["prettyPrint"] = "false"
    return params


def run(cfg: Config, planned_queries: List[str], dry_run: bool = False) -> Path:
    run_ts = dt.datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    run_dir = cfg.out_root / run_ts
    raw_dir = run_dir / "raw"
    tables_dir = run_dir / "tables"
    ensure_dir(tables_dir)
    if cfg.save_raw:
        ensure_dir(raw_dir)

    state_path = cfg.out_root / "state.json"
    state = load_state(state_path)

    # prune state to avoid growth
    pruned = prune_seen_urls(state, cfg.seen_url_ttl_days)

    budget = UnitBudget(max_units=cfg.max_units)
    sess = requests.Session()

    api_calls_path = tables_dir / "api_calls.jsonl"
    queries_path = tables_dir / "queries.jsonl"
    items_path = tables_dir / "items.jsonl"

    # quick run counters
    calls_made = 0
    calls_skipped_ttl = 0
    items_total = 0
    items_new = 0
    items_dup_in_run = 0

    seen_urls: Dict[str, Any] = state.get("seen_urls", {})
    if not isinstance(seen_urls, dict):
        seen_urls = {}

    run_seen_url_hashes = set()

    for q in planned_queries:
        for page_idx in range(max(1, cfg.pages)):
            start = 1 + (cfg.page_start + page_idx) * cfg.num
            params = make_params(cfg, q=q, start=start)
            params_wo_key = {k: v for k, v in params.items() if k != "key"}
            cache_key = request_cache_key(params_wo_key)

            if should_skip_request(state, cache_key, cfg.request_ttl_hours):
                calls_skipped_ttl += 1
                append_jsonl(api_calls_path, {
                    "ts_utc": now_utc_iso_z(),
                    "q": q,
                    "page_idx": page_idx,
                    "start": start,
                    "num": cfg.num,
                    "skipped_by_ttl": True,
                    "cache_key": cache_key,
                    "params_wo_key": params_wo_key,
                })
                continue

            if not budget.can_consume(1):
                break

            call_row = {
                "ts_utc": now_utc_iso_z(),
                "q": q,
                "page_idx": page_idx,
                "start": start,
                "num": cfg.num,
                "cache_key": cache_key,
                "params_wo_key": params_wo_key,
                "dry_run": bool(dry_run),
            }

            if dry_run:
                budget.consume(1)
                calls_made += 1
                mark_request(state, cache_key, {"dry_run": True})
                append_jsonl(api_calls_path, call_row)
                time.sleep(cfg.sleep_s)
                continue

            budget.consume(1)
            status, payload, dur_s = http_get_json_with_retry(
                sess=sess,
                url=BASE_URL,
                params=params,
                timeout_s=cfg.timeout_s,
                max_retries=cfg.max_retries,
                min_backoff_s=cfg.min_backoff_s,
                max_backoff_s=cfg.max_backoff_s,
            )
            calls_made += 1

            raw_file = None
            if cfg.save_raw:
                raw_file = f"{sha1_hex(q)[:10]}_p{page_idx+1}_s{start}_status{status}.json"
                dump_json(raw_dir / raw_file, payload)

            # log api call
            append_jsonl(api_calls_path, {
                **call_row,
                "http_status": status,
                "duration_ms": int(dur_s * 1000),
                "raw_file": raw_file,
            })

            # query meta (small)
            append_jsonl(queries_path, {
                "ts_utc": now_utc_iso_z(),
                "q": q,
                "page_idx": page_idx,
                "start": start,
                "http_status": status,
                "searchInformation": payload.get("searchInformation"),
                "spelling": payload.get("spelling"),
                "queries": payload.get("queries"),
                "raw_file": raw_file,
            })

            # items
            items = payload.get("items") or []
            for i, it in enumerate(items):
                link = it.get("link") or ""
                canon = canonicalize_url(link)
                url_hash = sha1_hex(canon) if canon else sha1_hex(link or f"{q}:{start+i}")
                domain = get_domain(canon) if canon else get_domain(link)

                # new/dup 판단
                hist = seen_urls.get(url_hash)
                is_new = hist is None
                dup_in_run = url_hash in run_seen_url_hashes

                if dup_in_run:
                    items_dup_in_run += 1
                else:
                    run_seen_url_hashes.add(url_hash)

                if is_new:
                    items_new += 1
                    seen_urls[url_hash] = {
                        "first_seen_utc": now_utc_iso_z(),
                        "last_seen_utc": now_utc_iso_z(),
                        "count": 1,
                        "url": canon[:500],
                        "domain": domain,
                    }
                else:
                    # update seen meta
                    try:
                        hist["last_seen_utc"] = now_utc_iso_z()
                        hist["count"] = int(hist.get("count", 0)) + 1
                    except Exception:
                        pass

                row = {
                    "ts_utc": now_utc_iso_z(),
                    "q": q,
                    "rank": start + i,
                    "page_idx": page_idx,
                    "title": it.get("title"),
                    "link": link,
                    "canonical_link": canon,
                    "displayLink": it.get("displayLink"),
                    "snippet": it.get("snippet"),
                    "domain": domain,
                    "url_hash": url_hash,
                    "is_new": is_new,
                    "dup_in_run": dup_in_run,
                    "_meta": {
                        "http_status": status,
                        "raw_file": raw_file,
                    },
                }
                append_jsonl(items_path, row)
                items_total += 1

            mark_request(state, cache_key, {"http_status": status})
            time.sleep(cfg.sleep_s)

        if not budget.can_consume(1):
            break

    # persist state
    state["seen_urls"] = seen_urls
    save_state(state_path, state)

    # run summary
    summary = {
        "run_ts_utc": now_utc_iso_z(),
        "run_dir": str(run_dir),
        "max_units": cfg.max_units,
        "used_units": budget.used,
        "planned_queries": len(planned_queries),
        "pages_per_query": cfg.pages,
        "calls_made": calls_made,
        "calls_skipped_by_ttl": calls_skipped_ttl,
        "items_total": items_total,
        "items_new_vs_history": items_new,
        "items_dup_in_run": items_dup_in_run,
        "state_pruned_seen_urls": pruned,
        "notes": [
            "유닛=요청 1회. pages>1이면 페이지마다 1유닛 추가.",
            "num은 1~10(최대 10).",
            "fields(Partial response)는 페이로드 최적화(유닛 비용 자체는 동일).",
        ],
    }
    dump_json(run_dir / "run_summary.json", summary)
    return run_dir


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Programmable Search (Custom Search JSON API) explore collector (min-cost, agent-ready).")

    # creds
    p.add_argument("--api_key", default=os.environ.get("GOOGLE_CSE_API_KEY") or os.environ.get("GOOGLE_API_KEY"),
                   help="API key (env: GOOGLE_CSE_API_KEY or GOOGLE_API_KEY).")
    p.add_argument("--cx", default=os.environ.get("GOOGLE_CSE_CX") or os.environ.get("CSE_CX"),
                   help="Search Engine ID (cx) (env: GOOGLE_CSE_CX or CSE_CX).")

    # queries / keywords
    p.add_argument("--query", action="append", default=[], help="Explicit query (repeatable). Agent output will use this.")
    p.add_argument("--queries_file", type=str, default=None, help="File with queries (one per line).")
    p.add_argument("--keyword", action="append", default=[], help="Seed keyword (repeatable).")
    p.add_argument("--keywords_file", type=str, default=None, help="File with keywords (one per line).")
    p.add_argument("--templates_file", type=str, default=None, help="Query templates file (one per line). Use {kw}.")
    p.add_argument("--mode", type=str, default="explore", choices=["explore", "deep"], help="explore=coverage-first, deep=template-rich.")

    # budgets / search params
    p.add_argument("--max_units", type=int, default=10, help="Max request units (default 10).")
    p.add_argument("--pages", type=int, default=1, help="Pages per query. Each page consumes 1 unit.")
    p.add_argument("--page_start", type=int, default=0, help="Start page index offset (0=first page).")
    p.add_argument("--num", type=int, default=10, help="Results per request (1..10).")
    p.add_argument("--date_restrict", type=str, default="d7", help="dateRestrict: d7/w2/m1/y1 etc.")
    p.add_argument("--hl", type=str, default="ko", help="Interface language (hl).")
    p.add_argument("--gl", type=str, default="KR", help="Geolocation (gl) two-letter country code.")
    p.add_argument("--lr", type=str, default=None, help="Language restrict (lr), e.g., lang_en.")

    p.add_argument("--safe", type=str, default=None, help="SafeSearch: active/off.")
    p.add_argument("--filter_dup", type=str, default="1", choices=["0", "1"], help="Duplicate content filter: 1 on (default), 0 off.")
    p.add_argument("--sort", type=str, default=None, help='Sort expression, e.g., "date".')

    p.add_argument("--fields", type=str, default=None, help="Partial response fields selector. If omitted, default minimal fields are used.")
    p.add_argument("--no_fields", action="store_true", help="Disable partial response fields (get full payload).")

    # runtime / output
    p.add_argument("--out_root", type=str, default="out/gcs_onefile", help="Output root directory.")
    p.add_argument("--request_ttl_hours", type=float, default=20.0, help="Skip same request params within TTL hours.")
    p.add_argument("--seen_url_ttl_days", type=int, default=120, help="Prune seen_urls older than N days.")
    p.add_argument("--sleep_s", type=float, default=0.15, help="Sleep seconds between requests.")
    p.add_argument("--timeout_s", type=float, default=30.0, help="HTTP timeout seconds.")
    p.add_argument("--max_retries", type=int, default=5, help="Max retries for 429/5xx.")
    p.add_argument("--save_raw", action="store_true", help="Save raw API JSON responses (debug).")
    p.add_argument("--no_raw", action="store_true", help="Disable raw saving.")
    p.add_argument("--print_plan", action="store_true", help="Print planned queries then exit(=dry).")
    p.add_argument("--dry_run", action="store_true", help="Log planned calls only; do not call API.")
    return p.parse_args()


def main() -> None:
    args = parse_args()
    if not args.api_key:
        raise SystemExit("Missing api_key. Set env GOOGLE_CSE_API_KEY (or pass --api_key).")
    if not args.cx:
        raise SystemExit("Missing cx. Set env GOOGLE_CSE_CX (or pass --cx).")

    # load explicit queries
    explicit_queries: List[str] = list(args.query or [])
    if args.queries_file:
        p = Path(args.queries_file)
        if not p.exists():
            raise SystemExit(f"queries_file not found: {p}")
        explicit_queries.extend(read_lines(p))

    # load keywords
    keywords: List[str] = list(args.keyword or [])
    if args.keywords_file:
        p = Path(args.keywords_file)
        if not p.exists():
            raise SystemExit(f"keywords_file not found: {p}")
        keywords.extend(read_lines(p))

    keywords = [k.strip() for k in keywords if k and k.strip()]
    explicit_queries = [q.strip() for q in explicit_queries if q and q.strip()]

    # templates
    if args.templates_file:
        tp = Path(args.templates_file)
        if not tp.exists():
            raise SystemExit(f"templates_file not found: {tp}")
        templates = read_lines(tp)
    else:
        templates = DEFAULT_DEEP_TEMPLATES if args.mode == "deep" else DEFAULT_EXPLORE_TEMPLATES

    # fields selector
    fields = None
    if args.no_fields:
        fields = None
    elif args.fields:
        fields = args.fields
    else:
        fields = default_fields_selector()

    # plan queries within budget
    planned_queries = plan_queries(
        explicit_queries=explicit_queries,
        keywords=keywords,
        templates=templates,
        max_units=int(args.max_units),
        pages=int(args.pages),
        mode=str(args.mode),
    )

    if args.print_plan:
        for q in planned_queries:
            print(q)
        return

    if not planned_queries:
        raise SystemExit("No planned queries. Provide --query/--queries_file or --keyword/--keywords_file.")

    cfg = Config(
        api_key=str(args.api_key),
        cx=str(args.cx),
        max_units=max(0, int(args.max_units)),
        num=max(1, min(10, int(args.num))),
        pages=max(1, int(args.pages)),
        page_start=max(0, int(getattr(args, "page_start", 0) or 0)),
        date_restrict=str(args.date_restrict) if args.date_restrict else None,
        hl=str(args.hl) if args.hl else None,
        gl=str(args.gl) if args.gl else None,
        lr=str(args.lr) if args.lr else None,
        safe=str(args.safe) if args.safe else None,
        filter_dup=str(args.filter_dup),
        sort=str(args.sort) if args.sort else None,
        fields=fields,
        out_root=Path(str(args.out_root)),
        request_ttl_hours=float(args.request_ttl_hours),
        seen_url_ttl_days=int(args.seen_url_ttl_days),
        sleep_s=max(0.0, float(args.sleep_s)),
        timeout_s=float(args.timeout_s),
        max_retries=max(0, int(args.max_retries)),
        save_raw=(bool(args.save_raw) and not bool(args.no_raw)),
    )

    run_dir = run(cfg, planned_queries=planned_queries, dry_run=bool(args.dry_run))
    print(str(run_dir.resolve()))


if __name__ == "__main__":
    main()
