#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
naver_blog_minmax_collector.py

Goal: 최소 호출(=비용)로, 최대 정보(=원본 + 정규화)를 저장.
- Naver Search API (블로그 검색) 공식 엔드포인트 사용
- sort=date(최신순) + display=100(최대) + state 기반 조기 종료로 호출 수 절감
- 원본(raw) 응답 JSON + 정규화(normalized) JSONL 저장
- search API는 하루 호출 한도 25,000회(클라이언트 ID 기준 합산)  : 공식 문서 참고

필수 환경변수(둘 중 하나 세트만 있어도 됨)
- NAVER_SEARCH_CLIENT_ID / NAVER_SEARCH_CLIENT_SECRET
  또는
- NAVER_CLIENT_ID / NAVER_CLIENT_SECRET

실행 예시:
  pip install requests
  export NAVER_SEARCH_CLIENT_ID="발급받은ID"
  export NAVER_SEARCH_CLIENT_SECRET="발급받은SECRET"

  # 단일 쿼리
  python naver_blog_minmax_collector.py --query "선크림 후기" --max_pages 5

  # 여러 쿼리
  python naver_blog_minmax_collector.py --query "레티놀 부작용" --query "쿠션 지속력" --max_pages 3

출력:
  out/naver_blog/YYYYmmddTHHMMSSZ/
    run_meta.json
    raw/<query_hash>/start_0001.json
    items.jsonl
  out/naver_blog/state.json   (증분 수집용)

주의:
- 블로그 검색 API는 '본문 전체'가 아니라 '요약 패시지(description)'를 줍니다.
- html 태그(<b>)와 엔티티는 정규화 단계에서 제거한 별도 필드(clean_*)로 제공합니다.
"""

from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import hashlib
import html
import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import requests


API_URL = "https://openapi.naver.com/v1/search/blog.json"

# Naver Search API: display 기본 10, 최댓값 100 / start 기본 1, 최댓값 1000 / sort=sim|date  : 공식 문서 참고
DISPLAY_MAX = 100
START_MAX = 1000

UA = "naver-blog-minmax-collector/1.0"

TAG_RE = re.compile(r"<[^>]+>")

def utc_now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()

def sha1(s: str) -> str:
    return hashlib.sha1(s.encode("utf-8")).hexdigest()

def clean_text(s: str) -> str:
    """Remove HTML tags and unescape HTML entities."""
    if s is None:
        return ""
    s = html.unescape(s)
    s = TAG_RE.sub("", s)
    # normalize whitespace
    s = re.sub(r"\s+", " ", s).strip()
    return s

def parse_postdate(postdate: str) -> Optional[dt.date]:
    """
    blog item 'postdate' is typically 'YYYYMMDD' per examples.
    If parsing fails, return None.
    """
    if not postdate:
        return None
    postdate = str(postdate).strip()
    # keep digits only
    digits = re.sub(r"\D", "", postdate)
    if len(digits) != 8:
        return None
    try:
        y = int(digits[0:4])
        m = int(digits[4:6])
        d = int(digits[6:8])
        return dt.date(y, m, d)
    except Exception:
        return None

def load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default

def dump_json(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")

def append_jsonl(path: Path, rows: Iterable[Dict[str, Any]]) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    with path.open("a", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
            n += 1
    return n

def get_creds() -> Tuple[str, str]:
    cid = os.environ.get("NAVER_SEARCH_CLIENT_ID") or os.environ.get("NAVER_CLIENT_ID") or ""
    csec = os.environ.get("NAVER_SEARCH_CLIENT_SECRET") or os.environ.get("NAVER_CLIENT_SECRET") or ""
    cid = cid.strip()
    csec = csec.strip()
    if not cid or not csec:
        raise SystemExit(
            "Naver API 키가 없습니다.\n"
            "export NAVER_SEARCH_CLIENT_ID='...'\n"
            "export NAVER_SEARCH_CLIENT_SECRET='...'\n"
            "(또는 NAVER_CLIENT_ID / NAVER_CLIENT_SECRET)\n"
        )
    return cid, csec

def request_json(session: requests.Session, params: Dict[str, Any], client_id: str, client_secret: str, timeout: int = 20, retries: int = 5) -> Dict[str, Any]:
    headers = {
        "User-Agent": UA,
        "X-Naver-Client-Id": client_id,
        "X-Naver-Client-Secret": client_secret,
        "Accept": "application/json",
    }

    backoff = 1.0
    for attempt in range(1, retries + 1):
        r = session.get(API_URL, headers=headers, params=params, timeout=timeout)
        if r.status_code == 200:
            return r.json()

        # retry transient
        if r.status_code in (429, 500, 502, 503, 504):
            retry_after = r.headers.get("Retry-After")
            if retry_after:
                try:
                    time.sleep(float(retry_after))
                except Exception:
                    time.sleep(backoff)
            else:
                time.sleep(backoff)
            backoff = min(backoff * 2, 30.0)
            continue

        # non-retry
        try:
            err = r.json()
        except Exception:
            err = {"status_code": r.status_code, "text": r.text[:2000]}
        raise RuntimeError(f"Naver API error {r.status_code}: {err}")

    raise RuntimeError("Naver API failed after retries")

@dataclasses.dataclass
class CollectConfig:
    out_root: Path
    queries: List[str]
    display: int = 100
    max_pages: int = 3
    sort: str = "date"  # date|sim
    lookback_days: int = 3
    sleep_sec: float = 0.2
    state_path: Path = Path("out/naver_blog/state.json")
    start: int = 1  # start offset for pagination

def iter_starts(display: int, max_pages: int, start0: int = 1) -> List[int]:
    """Generate start values: 1, 1+display, ... up to START_MAX."""
    starts = []
    start = max(1, int(start0 or 1))
    for _ in range(max_pages):
        if start > START_MAX:
            break
        starts.append(start)
        start += display
    return starts

def collect_query(session: requests.Session, client_id: str, client_secret: str, q: str, cfg: CollectConfig, since_date: Optional[dt.date]) -> Dict[str, Any]:
    """
    Returns:
      {
        "query": ...,
        "api_calls": int,
        "items_written": int,
        "newest_postdate": "YYYY-MM-DD" or None,
        "oldest_postdate": ...,
        "stopped_reason": ...
      }
    """
    q_clean = q.strip()
    q_hash = sha1(q_clean)[:12]
    raw_dir = cfg.out_root / "raw" / q_hash
    raw_dir.mkdir(parents=True, exist_ok=True)

    api_calls = 0
    written = 0
    newest: Optional[dt.date] = None
    oldest: Optional[dt.date] = None
    stopped_reason = "max_pages_reached"

    # Stop threshold = since_date - lookback_days
    stop_before: Optional[dt.date] = None
    if since_date:
        stop_before = since_date - dt.timedelta(days=cfg.lookback_days)

    # Write normalized items as we stream pages
    norm_rows: List[Dict[str, Any]] = []

    starts = iter_starts(cfg.display, cfg.max_pages, cfg.start)
    for page_idx, start in enumerate(starts, start=1):
        params = {
            "query": q_clean,
            "display": min(max(1, cfg.display), DISPLAY_MAX),
            "start": start,
            "sort": cfg.sort,
        }
        data = request_json(session, params, client_id, client_secret)
        api_calls += 1

        dump_json(raw_dir / f"start_{start:04d}.json", data)

        items = data.get("items", []) or []
        if not items:
            stopped_reason = "no_items"
            break

        # Process items
        for rank_in_page, it in enumerate(items, start=1):
            postdate_raw = it.get("postdate", "")
            post_dt = parse_postdate(postdate_raw)

            if post_dt:
                newest = post_dt if (newest is None or post_dt > newest) else newest
                oldest = post_dt if (oldest is None or post_dt < oldest) else oldest

            # Normalize record
            link = str(it.get("link", "") or "")
            uid = sha1("naver_blog|" + link) if link else sha1("naver_blog|" + json.dumps(it, ensure_ascii=False, sort_keys=True))
            rec = {
                "uid": uid,
                "source": "naver_search_blog",
                "query": q_clean,
                "rank_global_guess": (start - 1) + rank_in_page,
                "title_raw": it.get("title"),
                "description_raw": it.get("description"),
                "title_clean": clean_text(it.get("title", "")),
                "description_clean": clean_text(it.get("description", "")),
                "link": link,
                "bloggername": it.get("bloggername"),
                "bloggerlink": it.get("bloggerlink"),
                "postdate_raw": postdate_raw,
                "postdate": post_dt.isoformat() if post_dt else None,
                "collected_at_utc": utc_now_iso(),
            }
            norm_rows.append(rec)

        # Flush periodically (per page)
        written += append_jsonl(cfg.out_root / "items.jsonl", norm_rows)
        norm_rows = []

        # Early stop when page tail is older than stop_before
        # Because sort=date, later pages are older or equal
        if stop_before and oldest and oldest < stop_before:
            stopped_reason = "reached_stop_before"
            break

        time.sleep(cfg.sleep_sec)

    # in case leftover
    if norm_rows:
        written += append_jsonl(cfg.out_root / "items.jsonl", norm_rows)

    return {
        "query": q_clean,
        "query_hash": q_hash,
        "api_calls": api_calls,
        "items_written": written,
        "since_date": since_date.isoformat() if since_date else None,
        "lookback_days": cfg.lookback_days,
        "stop_before": stop_before.isoformat() if stop_before else None,
        "newest_postdate": newest.isoformat() if newest else None,
        "oldest_postdate": oldest.isoformat() if oldest else None,
        "stopped_reason": stopped_reason,
    }

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--query", action="append", default=[], help="검색어(여러 번 지정 가능). 예) --query '선크림 후기'")
    ap.add_argument("--queries_file", type=str, default="", help="검색어 목록 JSON 파일. 예) ['선크림 후기', '레티놀 부작용']")
    ap.add_argument("--out", type=str, default="out/naver_blog", help="출력 루트 폴더")
    ap.add_argument("--display", type=int, default=100, help="페이지당 결과 개수(1~100)")
    ap.add_argument("--max_pages", type=int, default=3, help="쿼리당 최대 페이지 수 (start<=1000 제한)")
    ap.add_argument("--sort", type=str, default="date", choices=["date", "sim"], help="정렬: date(최신) or sim(정확도)")
    ap.add_argument("--lookback_days", type=int, default=3, help="증분 수집 안전구간(일). 이전 날짜도 일부 다시 수집 후 dedup")
    ap.add_argument("--sleep", type=float, default=0.2, help="요청 간 sleep(초)")
    ap.add_argument("--state", type=str, default="out/naver_blog/state.json", help="증분 수집 상태 파일")
    ap.add_argument("--start", type=int, default=1, help="첫 페이지 start 값(1~1000). 예) 51이면 2페이지부터")
    args = ap.parse_args()

    # load queries
    queries = [q for q in (args.query or []) if str(q).strip()]
    if args.queries_file:
        p = Path(args.queries_file)
        q2 = load_json(p, [])
        if isinstance(q2, list):
            queries.extend([str(x) for x in q2 if str(x).strip()])

    # dedup queries while preserving order
    seen = set()
    uniq_queries = []
    for q in queries:
        qn = q.strip()
        if qn and qn not in seen:
            seen.add(qn)
            uniq_queries.append(qn)

    if not uniq_queries:
        raise SystemExit("검색어가 없습니다. --query 또는 --queries_file 을 사용하세요.")

    client_id, client_secret = get_creds()

    out_root = Path(args.out)
    state_path = Path(args.state)
    state = load_json(state_path, default={"version": 1, "queries": {}})

    run_dir = out_root / dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    run_dir.mkdir(parents=True, exist_ok=True)

    cfg = CollectConfig(
        out_root=run_dir,
        queries=uniq_queries,
        display=args.display,
        max_pages=args.max_pages,
        sort=args.sort,
        lookback_days=args.lookback_days,
        sleep_sec=args.sleep,
        state_path=state_path,
        start=int(args.start),
    )

    session = requests.Session()

    run_meta = {
        "source": "naver_search_blog",
        "api_url": API_URL,
        "started_at_utc": utc_now_iso(),
        "queries": uniq_queries,
        "params": {
            "display": min(max(1, args.display), DISPLAY_MAX),
            "max_pages": args.max_pages,
            "sort": args.sort,
            "lookback_days": args.lookback_days,
            "sleep_sec": args.sleep,
        },
        "per_query": [],
        "totals": {"api_calls": 0, "items_written": 0},
    }

    for q in uniq_queries:
        q_state = (state.get("queries", {}) or {}).get(q, {}) or {}
        last = q_state.get("last_newest_postdate")  # ISO date
        since_date = None
        if last:
            try:
                since_date = dt.date.fromisoformat(str(last))
            except Exception:
                since_date = None

        info = collect_query(session, client_id, client_secret, q, cfg, since_date)
        run_meta["per_query"].append(info)
        run_meta["totals"]["api_calls"] += int(info["api_calls"])
        run_meta["totals"]["items_written"] += int(info["items_written"])

        # update state with newest_postdate (max)
        newest = info.get("newest_postdate")
        if newest:
            state.setdefault("queries", {}).setdefault(q, {})
            state["queries"][q]["last_newest_postdate"] = newest
            state["queries"][q]["updated_at_utc"] = utc_now_iso()

    run_meta["finished_at_utc"] = utc_now_iso()

    dump_json(run_dir / "run_meta.json", run_meta)
    dump_json(state_path, state)

    print(f"[OK] saved: {run_dir}")
    print(f"[CALLS] {run_meta['totals']['api_calls']}  [ITEMS] {run_meta['totals']['items_written']}")
    print(f"[STATE] {state_path}")

if __name__ == "__main__":
    main()
