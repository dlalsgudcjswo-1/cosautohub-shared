#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
yt_onefile_minquota_maxinfo_v2.py
YouTube Data API v3 - One-file collector (no search endpoint usage)

추가 목표(v2):
- 비정보성(감사/축하/이모지/맞구독/홍보) 댓글을 "수집 후" 정리 + "가능하면 수집 시점"에도 줄이기
- 사용자가 원하는 베스트 형태: "XX가/이 ~해서 좋았다/별로였다" 같은 **경험+이유** 코멘트 추출

중요한 사실(공식 문서 기반)
- search endpoint는 quota cost가 매우 큼 (비싸서 금지)
- commentThreads.list는 quota cost = 1 unit
- commentThreads.list에는 order(time|relevance), searchTerms(댓글에 포함된 단어로 필터) 파라미터가 있음
  * searchTerms는 검색 API가 아니라 commentThreads.list의 필터 옵션이므로 비용은 여전히 1 unit
  * 단, searchTerms를 너무 빡세게 걸면 "좋은 댓글도 같이" 누락될 수 있음(리콜 손실)

출력
out/<RUN_ID>/<REGION>/raw/*.json                : 원본 그대로(감사/축하 포함)
out/<RUN_ID>/<REGION>/tables/comments_all.jsonl : top-level 댓글(정규화)
out/<RUN_ID>/<REGION>/tables/comments_keep.jsonl: "정보성"만 선별한 댓글
out/<RUN_ID>/<REGION>/tables/comment_claims.jsonl: "XX가/이 ~해서 좋았다" 형태 추출(가능할 때만)
out/<RUN_ID>/<REGION>/tables/video_comment_targets.jsonl: 어떤 영상에 댓글을 달았는지 근거
out/<RUN_ID>/run_summary.json

실행 예시 (KR 10 units 테스트)
  pip install requests
  export YT_API_KEY="YOUR_KEY"
  python yt_onefile_minquota_maxinfo_v2.py --regions KR --budget 10 --channels_per_region 5 --videos_per_channel 10 --comment_videos 3 --comment_pages 1

품질 튜닝(추천)
  # 1) 댓글은 relevance가 정보성이 더 높음(보통 좋아요/대댓글이 있는 코멘트가 위로 옴)
  python yt_onefile_minquota_maxinfo_v2.py ... --comment_order relevance

  # 2) (옵션) commentThreads.list의 searchTerms로 "제품/피부고민" 키워드가 들어간 댓글만 받기
  python yt_onefile_minquota_maxinfo_v2.py ... --comment_search_mode auto
  python yt_onefile_minquota_maxinfo_v2.py ... --comment_search_mode custom --comment_search_terms "파운데이션"

주의(보안)
- API key를 공개(깃/채팅)에 올렸으면 즉시 폐기/재발급 권장.

"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import time
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import requests


YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3"

# Quota costs (method-level) — see official "determine_quota_cost"
COST: Dict[str, int] = {
    "channels.list": 1,
    "playlistItems.list": 1,
    "videos.list": 1,
    "commentThreads.list": 1,
    "comments.list": 1,   # optional deep replies
    "search_endpoint": 100,   # 금지(참고용)
}

DEFAULT_UA = "yt-onefile-minquota-maxinfo-v2/1.0"

SESSION = requests.Session()
SESSION.headers.update({"User-Agent": DEFAULT_UA})


# ---- Built-in seeds (KR). 다른 국가(US/IN/...)는 seeds.json에 채널ID를 넣어야 search 없이 운영 가능 ----
BUILTIN_SEEDS: Dict[str, List[str]] = {
    "KR": [
        "UCqrNqg3UgVoD3Sa-F_TxuSA",
        "UC9kmlDcqksaOnCkC_qzGacA",
        "UCTQGAYPtbnCEfW9IGx65kiw",
        "UC8P33HyFhfqThDUGk0disqw",
        "UCT-_4GqC-yLY1xtTHhwY0hA",
    ]
}

# ---- Cosmetics lexicon (video-level intent + comment-level detection) ----
COSMETICS_TERMS = [
    # KR product categories
    "선크림","썬크림","자외선","spf","pa+","파운데이션","파데","쿠션","컨실러","파우더","프라이머",
    "립","틴트","립스틱","블러셔","블러쉬","아이섀도","섀도","마스카라","아이브로우",
    "토너","세럼","앰플","에센스","크림","로션","미스트","클렌징","클렌저","오일","밤","패드","마스크","팩",
    # KR skin concerns
    "건성","지성","복합","민감","여드름","트러블","홍조","모공","각질","장벽","수분","보습","미백","주름",
    # EN
    "skincare","makeup","cosmetics","sunscreen","foundation","cushion","concealer","lip","tint","blush",
    "toner","serum","ampoule","cream","cleanser","exfoliation","retinol","vitamin c","niacinamide",
    "dry","oily","combination","sensitive","acne","pores","redness",
]

# 영상이 "이벤트/선물/나눔"이면 댓글이 축하/감사/참여 위주로 쏠리기 쉬움 → 댓글 대상에서 제외(유닛 낭비 방지)
VIDEO_HARD_SKIP_TOKENS = [
    "이벤트","나눔","선물","증정","무료","추첨","당첨","기부","후원","착한박스",
    "giveaway","donation","free gift",
]

# 경험담(좋았다/별로였다) 댓글을 찾는데 도움이 되는 '이유/경험/비교' 표현
REASON_RE = re.compile(r"(해서|라서|때문에|덕분에|그래서|왜냐|because|since|due to)", re.I)
FIRST_PERSON_RE = re.compile(r"(저는|저도|제가|나는|내가|저한테|제\s|내\s|저의|my\s|i\s|i'm|ive|i've|me\s)", re.I)
USE_VERB_RE = re.compile(r"(쓰|사용|발라|바르|사|구매|재구매|써봤|써 보|써봄|테스트|바꿨|used|using|bought|repurchase|rebuy|apply)", re.I)
COMPARE_RE = re.compile(r"(비교|대비|보다|보단|대체|vs|versus|compared|better|worse)", re.I)
NUMBERS_RE = re.compile(r"(spf\s*\d+|pa\+|%\b|\b\d+\s?(ml|g|원|달러)|\b\d{2,}\b)", re.I)

# "감사/축하/응원/새해복" 류의 대화는 정보성이 낮은 편(단, 제품/경험이 섞이면 예외)
GENERIC_NOISE_RE = re.compile(
    r"(축하|새해\s*복|감사|고마워|응원|사랑|항상\s*잘\s*보고|좋은\s*영상|주말\s*잘|건강하세요|파이님|디파님|최고에요)$",
    re.I,
)

URL_RE = re.compile(r"https?://", re.I)
FIRST_COMMENT_RE = re.compile(r"(첫댓|1등|first\b)", re.I)
SUB_PROMO_RE = re.compile(r"(구독|맞구독|subscribe|sub4sub|제\s*채널|my\s*channel)", re.I)

# 제품명/카테고리 추정(“OOO 크림”, “OOO 파운데이션” 등)
PRODUCT_PHRASE_RE = re.compile(
    r"([가-힣A-Za-z0-9·\-\s]{2,30}"
    r"(크림|세럼|토너|앰플|에센스|로션|미스트|클렌저|클렌징|오일|밤|선크림|썬크림|파운데이션|쿠션|컨실러|틴트|립스틱|블러셔|마스크|팩))"
)


def now_utc_iso_z() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def mkdir(p: Path) -> None:
    p.mkdir(parents=True, exist_ok=True)


def json_default(o: Any) -> Any:
    if isinstance(o, Path):
        return str(o)
    if isinstance(o, dt.datetime):
        return o.isoformat()
    return str(o)


def dump_json(path: Path, obj: Any) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, default=json_default), encoding="utf-8")


def append_jsonl(path: Path, rows: Iterable[Dict[str, Any]]) -> None:
    with path.open("a", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, default=json_default) + "\n")


def uniq_preserve(xs: Iterable[str]) -> List[str]:
    seen = set()
    out: List[str] = []
    for x in xs:
        if not x:
            continue
        if x in seen:
            continue
        seen.add(x)
        out.append(x)
    return out


def safe_filename(s: str, max_len: int = 140) -> str:
    s = re.sub(r"[^a-zA-Z0-9._-]+", "_", (s or "")).strip("_")
    return s[:max_len] if s else "x"


def to_int(x: Any) -> int:
    try:
        return int(x)
    except Exception:
        return 0


def parse_iso8601(s: Optional[str]) -> Optional[dt.datetime]:
    if not s:
        return None
    try:
        if s.endswith("Z"):
            return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
        return dt.datetime.fromisoformat(s)
    except Exception:
        return None


def normalize_text(t: str) -> str:
    t = (t or "").replace("\r\n", "\n").replace("\r", "\n")
    t = re.sub(r"<br\s*/?>", "\n", t, flags=re.I)
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


def is_emoji_or_punct_only(t: str) -> bool:
    # 문자/숫자/한글이 0개면 거의 정보성 0 (이모지/기호만)
    return len(re.findall(r"[0-9A-Za-z가-힣]", t)) == 0


def contains_any_term(blob_lower: str, terms: List[str]) -> bool:
    for term in terms:
        if not term:
            continue
        if term.lower() in blob_lower:
            return True
    return False


def video_should_skip_for_comments(title: str, desc: str) -> bool:
    blob = (title or "") + " " + (desc or "")
    blob_l = blob.lower()
    for tok in VIDEO_HARD_SKIP_TOKENS:
        if tok.lower() in blob_l:
            return True
    return False


def comment_quality_score(text: str, like_count: int, reply_count: int, has_product: bool) -> float:
    t = normalize_text(text)
    L = len(t)

    score = 0.0
    score += min(L / 80.0, 3.0)  # 길이 기반(너무 긴 건 cap)
    score += 3.0 if REASON_RE.search(t) else 0.0
    score += 2.0 if FIRST_PERSON_RE.search(t) else 0.0
    score += 2.0 if USE_VERB_RE.search(t) else 0.0
    score += 1.0 if COMPARE_RE.search(t) else 0.0
    score += 1.0 if NUMBERS_RE.search(t) else 0.0
    score += 2.0 if has_product else 0.0

    score += math.log1p(max(like_count, 0)) / 1.2
    score += math.log1p(max(reply_count, 0)) / 1.2
    return score


def is_noise_comment(text: str, has_product: bool, min_len: int) -> bool:
    t = normalize_text(text)
    if not t:
        return True
    if is_emoji_or_punct_only(t):
        return True
    if URL_RE.search(t):
        return True
    if FIRST_COMMENT_RE.search(t):
        return True
    if SUB_PROMO_RE.search(t):
        return True
    if len(t) < min_len and not has_product:
        return True
    # "감사/축하/응원"만 있고 제품/경험이 없으면 대부분 비정보성
    if (not has_product) and GENERIC_NOISE_RE.search(t) and (len(t) < 80) and (not REASON_RE.search(t)) and (not USE_VERB_RE.search(t)):
        return True
    return False


def extract_product_phrases(text: str) -> List[str]:
    t = normalize_text(text)
    out = []
    for m in PRODUCT_PHRASE_RE.finditer(t):
        phrase = normalize_text(m.group(1))
        if 2 <= len(phrase) <= 40:
            out.append(phrase)
    return uniq_preserve(out)[:5]


def infer_sentiment(text: str) -> Optional[str]:
    t = normalize_text(text).lower()
    # simple polarity
    neg = ["별로", "비추", "실망", "최악", "자극", "따갑", "트러블", "홍조", "뒤집", "건조해", "뜸", "밀림", "가려", "안맞", "worse", "hate", "breakout", "irritat"]
    pos = ["좋", "추천", "만족", "최고", "강추", "재구매", "인생템", "괜찮", "대박", "love", "great", "works", "better"]
    if any(w in t for w in neg) and not any(w in t for w in pos):
        return "negative"
    if any(w in t for w in pos) and not any(w in t for w in neg):
        return "positive"
    if any(w in t for w in pos) and any(w in t for w in neg):
        return "mixed"
    return None


def extract_reason_clause(text: str) -> Optional[str]:
    t = normalize_text(text)
    m = REASON_RE.search(t)
    if not m:
        return None
    # reason clause: take ~120 chars after the connector
    start = max(m.start() - 30, 0)
    end = min(m.end() + 120, len(t))
    return normalize_text(t[start:end])


def best_claim_candidate(text: str) -> bool:
    # 사용자가 원하는 베스트 형태: 제품/카테고리 + 이유(해서/라서/때문에/덕분에)
    t = normalize_text(text)
    return bool(PRODUCT_PHRASE_RE.search(t) and REASON_RE.search(t) and len(t) >= 25)


class YouTubeAPI:
    def __init__(self, api_key: str):
        self.api_key = api_key.strip()

    def get(self, endpoint: str, params: Dict[str, Any], retries: int = 6, timeout: int = 30) -> Dict[str, Any]:
        url = f"{YOUTUBE_API_BASE}/{endpoint}"
        params = dict(params)
        params["key"] = self.api_key

        backoff = 1.0
        last_err: Optional[Dict[str, Any]] = None

        for _ in range(retries):
            r = SESSION.get(url, params=params, timeout=timeout)
            if r.status_code == 200:
                return r.json()

            if r.status_code in (429, 500, 502, 503, 504):
                try:
                    last_err = r.json()
                except Exception:
                    last_err = {"status_code": r.status_code, "text": r.text[:2000]}
                time.sleep(backoff)
                backoff = min(backoff * 2, 30.0)
                continue

            try:
                err = r.json()
            except Exception:
                err = {"status_code": r.status_code, "text": r.text[:2000]}
            raise RuntimeError(f"API error {r.status_code}: {err}")

        raise RuntimeError(f"API failed after retries: {last_err}")


# ---- part helpers (public-friendly) ----
def parts_channels_public() -> str:
    return ",".join(["id", "snippet", "contentDetails", "statistics", "status", "brandingSettings", "topicDetails", "localizations"])


def parts_playlist_items_public() -> str:
    return ",".join(["id", "snippet", "contentDetails", "status"])


def parts_videos_public() -> str:
    return ",".join(["id", "snippet", "contentDetails", "statistics", "status", "topicDetails", "player", "recordingDetails", "liveStreamingDetails", "localizations"])


def parts_comment_threads_public() -> str:
    return ",".join(["id", "snippet", "replies"])


def extract_uploads_playlist_id(channel_item: Dict[str, Any]) -> Optional[str]:
    try:
        return channel_item["contentDetails"]["relatedPlaylists"]["uploads"]
    except Exception:
        return None


def extract_video_id_from_playlist_item(pi: Dict[str, Any]) -> Optional[str]:
    try:
        return pi["contentDetails"]["videoId"]
    except Exception:
        try:
            return pi["snippet"]["resourceId"]["videoId"]
        except Exception:
            return None


def load_seeds(path: Optional[str]) -> Dict[str, Any]:
    if not path:
        return {}
    p = Path(path)
    if not p.exists():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


def region_seed_channels(seeds: Dict[str, Any], region: str) -> List[str]:
    region = region.upper()
    block = seeds.get(region) or seeds.get(region.lower())
    if isinstance(block, list):
        return [str(x).strip() for x in block if str(x).strip()]
    if isinstance(block, dict):
        chs = block.get("channels") or []
        if isinstance(chs, list):
            return [str(x).strip() for x in chs if str(x).strip()]
    return list(BUILTIN_SEEDS.get(region, []))


def load_state(state_path: Path) -> Dict[str, Any]:
    if state_path.exists():
        try:
            return json.loads(state_path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_state(state_path: Path, state: Dict[str, Any]) -> None:
    mkdir(state_path.parent)
    state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2, default=json_default), encoding="utf-8")


@dataclass
class QuotaBudget:
    budget: int
    used: int = 0
    breakdown: List[Dict[str, Any]] = None

    def __post_init__(self) -> None:
        if self.breakdown is None:
            self.breakdown = []

    def can_spend(self, cost: int) -> bool:
        return self.used + cost <= self.budget

    def spend(self, cost: int, label: str) -> None:
        if not self.can_spend(cost):
            raise RuntimeError(f"[QUOTA] exceeded: used={self.used} + cost={cost} > budget={self.budget} ({label})")
        self.used += cost
        self.breakdown.append({"label": label, "cost": cost, "used_total": self.used})


@dataclass
class Config:
    regions: List[str]
    budget: int
    out_base: Path
    seed_path: Optional[str]
    channels_per_region: int
    videos_per_channel: int
    comment_videos: int
    comment_pages: int
    comment_order: str
    comment_search_mode: str         # off|auto|custom
    comment_search_terms: Optional[str]
    comment_min_len: int
    comment_min_score: float
    sleep_s: float


class Collector:
    def __init__(self, api: YouTubeAPI, cfg: Config):
        self.api = api
        self.cfg = cfg
        self.budget = QuotaBudget(cfg.budget)
        self.run_ts = now_utc_iso_z()
        self.run_id = self.run_ts.replace(":", "").replace("-", "")
        self.run_dir = cfg.out_base / self.run_id
        mkdir(self.run_dir)
        dump_json(self.run_dir / "run_config.json", asdict(cfg))
        self.seeds = load_seeds(cfg.seed_path)
        mkdir(self.run_dir / "state")

    def _save_raw(self, region: str, name: str, obj: Any) -> None:
        p = self.run_dir / region / "raw"
        mkdir(p)
        dump_json(p / f"{safe_filename(name)}.json", obj)

    def _append_rows(self, region: str, table: str, rows: List[Dict[str, Any]]) -> None:
        p = self.run_dir / region / "tables"
        mkdir(p)
        append_jsonl(p / f"{table}.jsonl", rows)

    def _call(self, method_key: str, endpoint: str, params: Dict[str, Any], region: str) -> Dict[str, Any]:
        cost = COST[method_key]
        self.budget.spend(cost, f"{method_key}:{endpoint}:{region}")
        resp = self.api.get(endpoint, params)
        self._append_rows(region, "api_calls", [{
            "collected_at_utc": self.run_ts,
            "region": region,
            "endpoint": endpoint,
            "method_key": method_key,
            "quota_cost": cost,
            "budget_used_total": self.budget.used,
            "params": params,
            "response_meta": {
                "kind": resp.get("kind"),
                "etag": resp.get("etag"),
                "pageInfo": resp.get("pageInfo"),
                "items_count": len(resp.get("items", []) or []),
            }
        }])
        return resp

    def _pick_comment_search_terms(self, video: Dict[str, Any]) -> Optional[str]:
        mode = self.cfg.comment_search_mode
        if mode == "off":
            return None
        if mode == "custom":
            return (self.cfg.comment_search_terms or "").strip() or None

        # auto: title/desc/tags에서 "가장 명확한" 제품 카테고리 1개를 고르고, 그 단어가 들어간 댓글만 받는다.
        sn = video.get("snippet") or {}
        title = str(sn.get("title") or "")
        desc = str(sn.get("description") or "")
        tags = " ".join((sn.get("tags") or [])[:50])
        blob_l = (title + " " + desc + " " + tags).lower()

        # 우선순위: 제품 카테고리(정확), 피부고민(그다음)
        priority_terms = [
            "파운데이션","파데","foundation",
            "선크림","썬크림","sunscreen","spf",
            "쿠션","cushion",
            "클렌저","클렌징","cleanser",
            "세럼","serum","크림","cream","토너","toner",
            "여드름","트러블","acne","민감","sensitive","건조","dry","지성","oily",
        ]
        for t in priority_terms:
            if t.lower() in blob_l:
                return t

        # fallback: 아무것도 못 고르면 검색Terms 안 씀(리콜 손실 방지)
        return None

    def run_region(self, region: str) -> Dict[str, Any]:
        region = region.upper()
        mkdir(self.run_dir / region)

        state_path = self.run_dir / "state" / f"{region}.json"
        state = load_state(state_path)
        seen_videos = set(state.get("seen_videos") or [])

        channel_ids = region_seed_channels(self.seeds, region)[: self.cfg.channels_per_region]
        if not channel_ids:
            err = {"region": region, "error": "NO_SEED_CHANNELS. Provide seeds.json for this region. search API is disabled by design."}
            dump_json(self.run_dir / region / "summary.json", err)
            return err

        # 1) channels.list (1 unit)
        ch_params = {"part": parts_channels_public(), "id": ",".join(channel_ids[:50]), "maxResults": 50}
        ch_resp = self._call("channels.list", "channels", ch_params, region)
        self._save_raw(region, "channels_list", ch_resp)
        ch_items = ch_resp.get("items", []) or []
        ch_map = {c.get("id"): c for c in ch_items if isinstance(c.get("id"), str)}

        uploads = [extract_uploads_playlist_id(c) for c in ch_items]
        uploads = [u for u in uniq_preserve([u or "" for u in uploads]) if u]

        # 2) playlistItems.list per uploads playlist (채널당 1 unit)
        video_ids: List[str] = []
        for pid in uploads:
            if not self.budget.can_spend(COST["playlistItems.list"]):
                break
            pli_params = {
                "part": parts_playlist_items_public(),
                "playlistId": pid,
                "maxResults": min(max(self.cfg.videos_per_channel, 1), 50),
            }
            pli_resp = self._call("playlistItems.list", "playlistItems", pli_params, region)
            self._save_raw(region, f"playlistItems_{pid}_p1", pli_resp)
            items = pli_resp.get("items", []) or []
            for it in items:
                vid = extract_video_id_from_playlist_item(it)
                if isinstance(vid, str) and vid:
                    video_ids.append(vid)
            time.sleep(self.cfg.sleep_s)

        video_ids = uniq_preserve(video_ids)[:50]

        # 3) videos.list (50개당 1 unit)
        videos_items: List[Dict[str, Any]] = []
        if video_ids:
            if not self.budget.can_spend(COST["videos.list"]):
                raise RuntimeError("No quota left for videos.list")
            v_params = {"part": parts_videos_public(), "id": ",".join(video_ids[:50]), "maxResults": 50}
            v_resp = self._call("videos.list", "videos", v_params, region)
            self._save_raw(region, "videos_list", v_resp)
            videos_items = v_resp.get("items", []) or []
            self._append_rows(region, "videos", [{"collected_at_utc": self.run_ts, "region": region, **it} for it in videos_items])

        # ---- 댓글 대상 영상 선정(유닛 낭비 최소화) ----
        # 규칙:
        # - 이벤트/나눔/선물 영상은 제외
        # - 같은 영상 중복 수집 방지(state)
        # - 최신 + 조회/속도 기반으로 상위 N개 선택
        collected_at_dt = dt.datetime.now(dt.timezone.utc)

        ranked: List[Dict[str, Any]] = []
        for v in videos_items:
            vid = v.get("id")
            if not isinstance(vid, str):
                continue
            sn = v.get("snippet") or {}
            title = str(sn.get("title") or "")
            desc = str(sn.get("description") or "")
            if video_should_skip_for_comments(title, desc):
                continue

            published = parse_iso8601(sn.get("publishedAt"))
            age_h = None
            if published:
                age_h = max((collected_at_dt - published).total_seconds() / 3600.0, 1e-6)
            views = to_int((v.get("statistics") or {}).get("viewCount"))
            vph = float(views) / (age_h or 24.0)

            is_new = 1 if vid not in seen_videos else 0
            seen_videos.add(vid)

            blob_l = (title + " " + desc + " " + " ".join((sn.get("tags") or [])[:50])).lower()
            has_cosmetics = contains_any_term(blob_l, COSMETICS_TERMS)
            intent = 2 if has_cosmetics else 0
            # "리뷰/후기/비교" 같은 의도 단어 가점
            if re.search(r"(리뷰|후기|비교|테스트|추천|best|review|compare|test)", blob_l, re.I):
                intent += 2

            ranked.append({
                "videoId": vid,
                "title": title,
                "publishedAt": sn.get("publishedAt"),
                "viewCount": views,
                "velocity_vph": vph,
                "intent_score": intent,
                "is_new": is_new,
            })

        ranked.sort(key=lambda r: (r["is_new"], r["intent_score"], r["velocity_vph"], r["viewCount"]), reverse=True)
        self._save_raw(region, "video_ranking_for_comments", ranked)
        self._append_rows(region, "video_comment_targets", [{
            "collected_at_utc": self.run_ts,
            "region": region,
            **r
        } for r in ranked[: max(self.cfg.comment_videos, 0)]])

        selected = ranked[: max(self.cfg.comment_videos, 0)]

        # ---- commentThreads.list (영상×페이지당 1 unit) ----
        all_rows = []
        keep_rows = []
        claim_rows = []
        total_threads = 0

        for idx, sel in enumerate(selected):
            vid = sel["videoId"]

            # 실제로 API 호출하기 전, 남은 quota 확인
            if not self.budget.can_spend(COST["commentThreads.list"]):
                break

            # video object 찾기(검색 없이) — title/desc 기반 자동 searchTerms
            v_obj = next((x for x in videos_items if x.get("id") == vid), {})
            st = self._pick_comment_search_terms(v_obj)

            ct_params: Dict[str, Any] = {
                "part": parts_comment_threads_public(),
                "videoId": vid,
                "maxResults": 100,
                "order": self.cfg.comment_order,
                "textFormat": "plainText",
            }
            if st:
                ct_params["searchTerms"] = st

            ct_resp = self._call("commentThreads.list", "commentThreads", ct_params, region)
            self._save_raw(region, f"commentThreads_{idx+1:02d}_{vid}_p1", ct_resp)

            items = ct_resp.get("items", []) or []
            total_threads += len(items)

            # 정규화(Top-level comment만)
            for it in items:
                sn = it.get("snippet") or {}
                top = ((sn.get("topLevelComment") or {}).get("snippet")) or {}
                text = normalize_text(top.get("textDisplay") or top.get("textOriginal") or "")
                like_count = to_int(top.get("likeCount"))
                reply_count = to_int(sn.get("totalReplyCount"))

                # 제품 키워드(가벼운 휴리스틱): 댓글 자체 + 영상 제목/태그
                video_sn = (v_obj or {}).get("snippet") or {}
                video_blob_l = (str(video_sn.get("title") or "") + " " + " ".join((video_sn.get("tags") or [])[:50])).lower()
                has_product = contains_any_term((text + " " + video_blob_l).lower(), COSMETICS_TERMS) or bool(PRODUCT_PHRASE_RE.search(text))

                qscore = comment_quality_score(text, like_count, reply_count, has_product)
                noise = is_noise_comment(text, has_product, min_len=self.cfg.comment_min_len)

                row = {
                    "collected_at_utc": self.run_ts,
                    "region": region,
                    "videoId": vid,
                    "videoTitle": sel.get("title"),
                    "commentThreadId": it.get("id"),
                    "authorDisplayName": top.get("authorDisplayName"),
                    "authorChannelId": (top.get("authorChannelId") or {}).get("value"),
                    "publishedAt": top.get("publishedAt"),
                    "updatedAt": top.get("updatedAt"),
                    "likeCount": like_count,
                    "replyCount": reply_count,
                    "text": text,
                    "searchTerms_used": st,
                    "qscore": qscore,
                    "is_noise": noise,
                    "has_reason": bool(REASON_RE.search(text)),
                    "has_first_person": bool(FIRST_PERSON_RE.search(text)),
                    "has_use_verb": bool(USE_VERB_RE.search(text)),
                    "has_compare": bool(COMPARE_RE.search(text)),
                    "has_numbers": bool(NUMBERS_RE.search(text)),
                    "product_phrases": extract_product_phrases(text),
                    "sentiment": infer_sentiment(text),
                }
                all_rows.append(row)

                # keep rule: noise 아님 + score threshold
                if (not noise) and (qscore >= self.cfg.comment_min_score):
                    keep_rows.append(row)

                # best claim rule: "XX ~해서 좋았다" 형태 (가능할 때만)
                if best_claim_candidate(text):
                    claim_rows.append({
                        "collected_at_utc": self.run_ts,
                        "region": region,
                        "videoId": vid,
                        "videoTitle": sel.get("title"),
                        "commentThreadId": it.get("id"),
                        "publishedAt": top.get("publishedAt"),
                        "likeCount": like_count,
                        "replyCount": reply_count,
                        "product_phrases": extract_product_phrases(text),
                        "sentiment": infer_sentiment(text),
                        "reason_clause": extract_reason_clause(text),
                        "text": text,
                        "qscore": qscore,
                    })

            time.sleep(self.cfg.sleep_s)

        self._append_rows(region, "comments_all", all_rows)
        self._append_rows(region, "comments_keep", keep_rows)
        self._append_rows(region, "comment_claims", claim_rows)

        # state update
        state = {"updated_at_utc": self.run_ts, "seen_videos": list(seen_videos)[-50000:]}
        save_state(state_path, state)

        summary = {
            "region": region,
            "budget_total": self.budget.budget,
            "budget_used_total": self.budget.used,
            "seed_channels_used": len(channel_ids),
            "uploads_playlists": len(uploads),
            "videos_collected": len(videos_items),
            "comment_videos_targeted": len(selected),
            "comment_threads_fetched": total_threads,
            "comments_all": len(all_rows),
            "comments_keep": len(keep_rows),
            "comment_claims": len(claim_rows),
            "comment_order": self.cfg.comment_order,
            "comment_search_mode": self.cfg.comment_search_mode,
            "note": "No search API. commentThreads.list supports order/searchTerms with cost=1.",
        }
        dump_json(self.run_dir / region / "summary.json", summary)
        return summary

    def run(self) -> Dict[str, Any]:
        region_summaries: List[Dict[str, Any]] = []
        for region in self.cfg.regions:
            if not self.budget.can_spend(1):
                break
            try:
                region_summaries.append(self.run_region(region))
            except Exception as e:
                err = {"region": region, "error": str(e), "budget_used_total": self.budget.used}
                mkdir(self.run_dir / region.upper())
                dump_json(self.run_dir / region.upper() / "error.json", err)
                region_summaries.append(err)

        final = {
            "run_id": self.run_id,
            "collected_at_utc": self.run_ts,
            "budget_total": self.budget.budget,
            "budget_used_total": self.budget.used,
            "regions": self.cfg.regions,
            "region_summaries": region_summaries,
            "quota_breakdown": self.budget.breakdown,
            "output_dir": str(self.run_dir),
        }
        dump_json(self.run_dir / "run_summary.json", final)
        return final


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="YouTube Data API v3 one-file collector (no search endpoint) + comment quality filter (v2)")
    p.add_argument("--regions", type=str, default="KR", help="Comma-separated region codes (e.g., KR,US,IN)")
    p.add_argument("--budget", type=int, default=10, help="Total unit budget for this run")
    p.add_argument("--out", type=str, default="out/yt_onefile_v2", help="Output base directory")
    p.add_argument("--seeds", type=str, default="", help="Optional seeds.json path (missing file is OK)")

    p.add_argument("--channels_per_region", type=int, default=5, help="How many seed channels per region (<=50)")
    p.add_argument("--videos_per_channel", type=int, default=10, help="Latest uploads to pull per channel (1..50)")

    p.add_argument("--comment_videos", type=int, default=3, help="How many videos to fetch comment threads for")
    p.add_argument("--comment_pages", type=int, default=1, help="Pages of commentThreads per video (each costs 1). v2는 1페이지만 사용.")
    p.add_argument("--comment_order", type=str, default="relevance", choices=["relevance", "time"], help="Comment order (relevance 추천)")

    p.add_argument("--comment_search_mode", type=str, default="off", choices=["off", "auto", "custom"],
                   help="commentThreads.list searchTerms 사용 여부: off|auto|custom")
    p.add_argument("--comment_search_terms", type=str, default="", help="custom 모드일 때 searchTerms 값")

    p.add_argument("--comment_min_len", type=int, default=15, help="비정보성 필터: 최소 길이(제품/경험 없으면 제거)")
    p.add_argument("--comment_min_score", type=float, default=4.5, help="정보성 keep 기준 점수(휴리스틱)")

    p.add_argument("--sleep", type=float, default=0.10, help="Sleep seconds between requests")
    return p.parse_args()


def main() -> None:
    args = parse_args()

    api_key = os.environ.get("YT_API_KEY", "").strip()
    if not api_key:
        raise SystemExit("환경변수 YT_API_KEY가 필요합니다. 예) export YT_API_KEY='AIza...'\n")

    regions = [r.strip().upper() for r in args.regions.split(",") if r.strip()]

    cfg = Config(
        regions=regions,
        budget=int(args.budget),
        out_base=Path(args.out),
        seed_path=(args.seeds.strip() or None),
        channels_per_region=int(min(max(args.channels_per_region, 1), 50)),
        videos_per_channel=int(min(max(args.videos_per_channel, 1), 50)),
        comment_videos=int(max(args.comment_videos, 0)),
        comment_pages=int(max(args.comment_pages, 1)),
        comment_order=str(args.comment_order),
        comment_search_mode=str(args.comment_search_mode),
        comment_search_terms=(args.comment_search_terms.strip() or None),
        comment_min_len=int(max(args.comment_min_len, 0)),
        comment_min_score=float(max(args.comment_min_score, 0.0)),
        sleep_s=float(max(args.sleep, 0.0)),
    )

    api = YouTubeAPI(api_key=api_key)
    collector = Collector(api, cfg)
    final = collector.run()

    print("[DONE] output_dir =", final["output_dir"])
    print("[QUOTA] used =", final["budget_used_total"], "/", final["budget_total"])
    for rs in final["region_summaries"]:
        if rs.get("error"):
            print(f"  - {rs.get('region')}: ERROR {rs['error']}")
        else:
            print(f"  - {rs.get('region')}: videos={rs.get('videos_collected')} comment_videos={rs.get('comment_videos_targeted')} all_comments={rs.get('comments_all')} keep={rs.get('comments_keep')} claims={rs.get('comment_claims')} used_total={rs.get('budget_used_total')}")


if __name__ == "__main__":
    main()
