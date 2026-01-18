#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
naver_shop_minmax_collector.py
Naver Search API (Shopping) collector - 최소 호출(비용) + 최대 정보(원본/정규화) 목표

공식 스펙 요약 (Naver Developers, Shopping Search API)
- Endpoint: https://openapi.naver.com/v1/search/shop.json (GET)
- Auth headers: X-Naver-Client-Id, X-Naver-Client-Secret
- Params:
  - query (UTF-8), display (max 100), start (max 1000), sort(sim|date|asc|dsc), filter(naverpay), exclude(used:rental:cbshop)
- Response item fields:
  title(<b>태그 포함 가능), link, image, lprice, hprice, mallName, productId, productType, maker, brand, category1~4
- Note: link URL 패턴이 변경될 수 있음(공지)

중요한 제약
- 쇼핑 검색 결과에는 블로그 postdate/뉴스 pubDate처럼 "문서 시각" 필드가 없습니다.
  => '증분 수집'은 날짜 기준이 아니라, productId 기반 중복 감지(상대적으로 비용 최소)로 구현합니다.

출력
out/
  raw/query_<slug>_p<page>_start<start>.json   # 원본 응답
  items.jsonl                                  # 정규화 레코드(상품)
  state.json                                   # query별 seen productId(중복 감지용)

환경변수
- NAVER_CLIENT_ID
- NAVER_CLIENT_SECRET

실행 예시
  pip install requests
  export NAVER_CLIENT_ID="..."
  export NAVER_CLIENT_SECRET="..."
  python naver_shop_minmax_collector.py --query "선크림" --query "레티놀 세럼" --sort date --max_pages 5 --display 100
"""

from __future__ import annotations

import os
import re
import json
import time
import argparse
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests


API_URL = "https://openapi.naver.com/v1/search/shop.json"

B_TAG_RE = re.compile(r"</?b>", re.IGNORECASE)
SAFE_FN_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def strip_b(s: str) -> str:
    return B_TAG_RE.sub("", s or "").strip()


def safe_slug(s: str, max_len: int = 80) -> str:
    s = SAFE_FN_RE.sub("_", (s or "").strip()).strip("_")
    return (s[:max_len] if s else "q")


def mkdir(p: Path) -> None:
    p.mkdir(parents=True, exist_ok=True)


def json_default(o: Any) -> Any:
    if isinstance(o, Path):
        return str(o)
    return str(o)


def dump_json(path: Path, obj: Any) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, default=json_default), encoding="utf-8")


def append_jsonl(path: Path, rows: List[Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, default=json_default) + "\n")


def load_state(state_path: Path) -> Dict[str, Any]:
    if state_path.exists():
        try:
            return json.loads(state_path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_state(state_path: Path, state: Dict[str, Any]) -> None:
    mkdir(state_path.parent)
    dump_json(state_path, state)


def make_session(client_id: str, client_secret: str) -> requests.Session:
    s = requests.Session()
    s.headers.update({
        "X-Naver-Client-Id": client_id,          # header auth
        "X-Naver-Client-Secret": client_secret,  # header auth
        "User-Agent": "naver-shop-minmax/1.0",
        "Accept": "application/json",
    })
    return s


def shop_search(
    sess: requests.Session,
    query: str,
    display: int,
    start: int,
    sort: str,
    filter_: Optional[str],
    exclude: Optional[str],
    timeout: int = 30,
) -> Dict[str, Any]:
    params: Dict[str, Any] = {
        "query": query,
        "display": display,  # max 100
        "start": start,      # max 1000
        "sort": sort,        # sim|date|asc|dsc
    }
    if filter_:
        params["filter"] = filter_
    if exclude:
        params["exclude"] = exclude

    r = sess.get(API_URL, params=params, timeout=timeout)
    r.raise_for_status()
    return r.json()


def main() -> None:
    ap = argparse.ArgumentParser(description="Naver Shopping Search API collector (min calls, max info)")
    ap.add_argument("--query", action="append", help="검색어(여러 번 가능)")
    ap.add_argument("--query_file", default="", help="한 줄에 하나씩 query가 있는 txt 파일(옵션)")
    ap.add_argument("--sort", default="date", choices=["sim", "date", "asc", "dsc"])  #
    ap.add_argument("--display", type=int, default=100, help="1~100 (max 100)")
    ap.add_argument("--start", type=int, default=1, help="첫 페이지 start 값(1~1000). 예) 101이면 2페이지부터")
    ap.add_argument("--max_pages", type=int, default=5, help="query당 최대 페이지 수(페이지당 display개)")
    ap.add_argument("--sleep", type=float, default=0.15)
    ap.add_argument("--out", default="out/naver_shop", help="output directory")
    ap.add_argument("--filter", default="", help="filter=naverpay 만 지원")
    ap.add_argument("--exclude", default="", help="exclude=used:rental:cbshop 형태")
    ap.add_argument("--only_mall_contains", default="", help="mallName에 포함 문자열(옵션)")
    ap.add_argument("--only_link_contains", default="", help="link에 포함 문자열(옵션, 예: 'oliveyoung')")
    ap.add_argument("--dup_stop_ratio", type=float, default=0.98, help="이 페이지의 중복비율이 높으면 조기중단 (0~1)")
    ap.add_argument("--state_limit", type=int, default=50000, help="query별 productId 저장 최대치")
    args = ap.parse_args()

    client_id = os.environ.get("NAVER_CLIENT_ID", "").strip()
    client_secret = os.environ.get("NAVER_CLIENT_SECRET", "").strip()
    if not client_id or not client_secret:
        raise SystemExit("Set NAVER_CLIENT_ID and NAVER_CLIENT_SECRET environment variables.\n")

    queries: List[str] = []
    if args.query:
        queries.extend([q.strip() for q in args.query if q and q.strip()])
    if args.query_file:
        p = Path(args.query_file)
        if p.exists():
            lines = [ln.strip() for ln in p.read_text(encoding="utf-8").splitlines()]
            queries.extend([ln for ln in lines if ln and not ln.startswith("#")])

    queries = [q for q in queries if q]
    if not queries:
        raise SystemExit("Provide at least one --query or --query_file.\n")

    display = max(1, min(int(args.display), 100))
    max_pages = max(1, int(args.max_pages))
    base_start = max(1, int(getattr(args, 'start', 1) or 1))

    out_dir = Path(args.out)
    raw_dir = out_dir / "raw"
    mkdir(raw_dir)
    items_path = out_dir / "items.jsonl"
    state_path = out_dir / "state.json"
    state = load_state(state_path)

    only_mall = args.only_mall_contains.strip()
    only_link = args.only_link_contains.strip()
    exclude = args.exclude.strip() or None
    filter_ = args.filter.strip() or None

    sess = make_session(client_id, client_secret)

    total_saved = 0
    total_calls = 0

    if "seen" not in state or not isinstance(state.get("seen"), dict):
        state["seen"] = {}

    for q in queries:
        qslug = safe_slug(q)
        seen_list = state["seen"].get(q, [])
        if not isinstance(seen_list, list):
            seen_list = []
        seen_set = set(map(str, seen_list))

        for page in range(max_pages):
            start = base_start + page * display
            if start > 1000:  # start max 1000
                break

            data = shop_search(
                sess=sess,
                query=q,
                display=display,
                start=start,
                sort=args.sort,
                filter_=filter_,
                exclude=exclude,
            )
            total_calls += 1

            raw_path = raw_dir / f"{qslug}_p{page+1:02d}_start{start}.json"
            dump_json(raw_path, data)

            items = data.get("items", []) or []
            if not items:
                break

            rows: List[Dict[str, Any]] = []
            new_in_page = 0
            dup_in_page = 0

            for it in items:
                product_id = str(it.get("productId") or "").strip()
                mall = it.get("mallName") or ""
                link = it.get("link") or ""

                if only_mall and only_mall not in mall:
                    continue
                if only_link and only_link not in link:
                    continue

                if product_id and product_id in seen_set:
                    dup_in_page += 1
                else:
                    new_in_page += 1
                    if product_id:
                        seen_set.add(product_id)

                rows.append({
                    "query": q,
                    "collected_at": data.get("lastBuildDate"),  # generated time
                    "title": strip_b(it.get("title", "")),      # may contain <b> tags
                    "link": it.get("link"),                     # URL pattern can change
                    "image": it.get("image"),
                    "lprice": it.get("lprice"),
                    "hprice": it.get("hprice"),
                    "mallName": it.get("mallName"),
                    "productId": it.get("productId"),
                    "productType": it.get("productType"),
                    "maker": it.get("maker"),
                    "brand": it.get("brand"),
                    "category1": it.get("category1"),
                    "category2": it.get("category2"),
                    "category3": it.get("category3"),
                    "category4": it.get("category4"),
                    "start": data.get("start"),
                    "display": data.get("display"),
                    "total": data.get("total"),
                })

            if rows:
                append_jsonl(items_path, rows)
                total_saved += len(rows)

            page_count = len(items)
            if page_count > 0:
                dup_ratio = dup_in_page / page_count
                # heuristic: if almost everything is already seen, stop early
                if page >= 1 and dup_ratio >= float(args.dup_stop_ratio):
                    break
                if new_in_page == 0:
                    break

            time.sleep(args.sleep)

        # persist state per query
        seen_list_new = list(seen_set)
        if len(seen_list_new) > int(args.state_limit):
            seen_list_new = seen_list_new[-int(args.state_limit):]
        state["seen"][q] = seen_list_new
        save_state(state_path, state)

    print(f"[OK] saved_items={total_saved} calls={total_calls} -> {out_dir.resolve()}")


if __name__ == "__main__":
    main()
