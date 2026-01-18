#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
naver_datalab_searchtrend_minmax_collector.py

Goal: 최소 호출(=비용)로, 최대 정보(=원본 + 정규화)를 저장.
- Naver DataLab "통합 검색어 트렌드" 공식 엔드포인트 사용 (POST)
- 1회 호출에 기간별 time series(일/주/월) 비율(ratio) 데이터가 오기 때문에,
  하루 1회만 돌려도 "트렌드 파악"에 충분한 경우가 많습니다.

공식 문서 핵심:
- 요청 URL: https://openapi.naver.com/v1/datalab/search
- HTTP 메서드: POST
- 하루 호출 한도: 1,000회
- keywordGroups: 최대 5개 그룹, 그룹당 keywords 최대 20개  : 공식 문서 참고

필수 환경변수(둘 중 하나 세트만 있어도 됨)
- NAVER_DATALAB_CLIENT_ID / NAVER_DATALAB_CLIENT_SECRET
  또는
- NAVER_CLIENT_ID / NAVER_CLIENT_SECRET

실행 예시:
  pip install requests
  export NAVER_DATALAB_CLIENT_ID="발급받은ID"
  export NAVER_DATALAB_CLIENT_SECRET="발급받은SECRET"

  # payload를 JSON 파일로 준비(가장 안전/명확)
  python naver_datalab_searchtrend_minmax_collector.py --payload_json datalab_payload.json

출력:
  out/naver_datalab_searchtrend/YYYYmmddTHHMMSSZ/
    request.json
    response_raw.json
    trend_normalized.jsonl
    trend_normalized.csv
    run_meta.json

payload 예시(datalab_payload.json):
{
  "startDate": "2026-01-01",
  "endDate": "2026-01-11",
  "timeUnit": "date",
  "keywordGroups": [
    {"groupName": "선크림", "keywords": ["선크림","썬크림","sunscreen","SPF"]},
    {"groupName": "레티놀", "keywords": ["레티놀","retinol"]}
  ],
  "device": "mo",
  "gender": "f",
  "ages": ["4","5","6"]
}

주의:
- ratio는 '상대 비율'입니다. 기간/그룹 내 최대값이 100이 되도록 정규화됩니다.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests


API_URL = "https://openapi.naver.com/v1/datalab/search"
UA = "naver-datalab-searchtrend-minmax-collector/1.0"

def utc_now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()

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

def get_creds() -> Tuple[str, str]:
    cid = os.environ.get("NAVER_DATALAB_CLIENT_ID") or os.environ.get("NAVER_CLIENT_ID") or ""
    csec = os.environ.get("NAVER_DATALAB_CLIENT_SECRET") or os.environ.get("NAVER_CLIENT_SECRET") or ""
    cid = cid.strip()
    csec = csec.strip()
    if not cid or not csec:
        raise SystemExit(
            "Naver DataLab API 키가 없습니다.\n"
            "export NAVER_DATALAB_CLIENT_ID='...'\n"
            "export NAVER_DATALAB_CLIENT_SECRET='...'\n"
            "(또는 NAVER_CLIENT_ID / NAVER_CLIENT_SECRET)\n"
        )
    return cid, csec

def request_json(session: requests.Session, payload: Dict[str, Any], client_id: str, client_secret: str, timeout: int = 30, retries: int = 5) -> Dict[str, Any]:
    headers = {
        "User-Agent": UA,
        "X-Naver-Client-Id": client_id,
        "X-Naver-Client-Secret": client_secret,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    backoff = 1.0
    for _ in range(retries):
        r = session.post(API_URL, headers=headers, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"), timeout=timeout)
        if r.status_code == 200:
            return r.json()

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

        try:
            err = r.json()
        except Exception:
            err = {"status_code": r.status_code, "text": r.text[:2000]}
        raise RuntimeError(f"Naver DataLab API error {r.status_code}: {err}")

    raise RuntimeError("Naver DataLab API failed after retries")

def normalize_trend(resp: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Return flat rows:
      {group_title, keyword, period, ratio}
    """
    out: List[Dict[str, Any]] = []
    results = resp.get("results", []) or []
    for group in results:
        title = group.get("title")
        keywords = group.get("keywords", []) or []
        data = group.get("data", []) or []
        for pt in data:
            out.append({
                "group_title": title,
                "keywords": keywords,
                "period": pt.get("period"),
                "ratio": pt.get("ratio"),
            })
    return out

def write_csv(path: Path, rows: List[Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not rows:
        path.write_text("", encoding="utf-8")
        return
    cols = ["group_title", "period", "ratio", "keywords"]
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for r in rows:
            w.writerow({
                "group_title": r.get("group_title"),
                "period": r.get("period"),
                "ratio": r.get("ratio"),
                "keywords": json.dumps(r.get("keywords", []), ensure_ascii=False),
            })

def append_jsonl(path: Path, rows: List[Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--payload_json", required=True, help="DataLab 요청 payload JSON 파일 경로")
    ap.add_argument("--out", type=str, default="out/naver_datalab_searchtrend", help="출력 루트 폴더")
    args = ap.parse_args()

    payload_path = Path(args.payload_json)
    payload = load_json(payload_path, default=None)
    if not isinstance(payload, dict):
        raise SystemExit(f"payload_json 파싱 실패: {payload_path}")

    client_id, client_secret = get_creds()

    out_root = Path(args.out)
    run_dir = out_root / dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    run_dir.mkdir(parents=True, exist_ok=True)

    # save request
    dump_json(run_dir / "request.json", payload)

    session = requests.Session()
    started = utc_now_iso()
    resp = request_json(session, payload, client_id, client_secret)

    dump_json(run_dir / "response_raw.json", resp)

    rows = normalize_trend(resp)
    append_jsonl(run_dir / "trend_normalized.jsonl", rows)
    write_csv(run_dir / "trend_normalized.csv", rows)

    run_meta = {
        "source": "naver_datalab_searchtrend",
        "api_url": API_URL,
        "started_at_utc": started,
        "finished_at_utc": utc_now_iso(),
        "payload_file": str(payload_path),
        "rows": len(rows),
    }
    dump_json(run_dir / "run_meta.json", run_meta)

    print(f"[OK] saved: {run_dir}")
    print(f"[ROWS] {len(rows)}")

if __name__ == "__main__":
    main()
