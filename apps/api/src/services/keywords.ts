// STEP03: Keyword dictionary (>=200) + extraction.
//
// - Category: INGREDIENT / EFFICACY / ISSUE / PRODUCT_TYPE / AUDIENCE / BRAND / OTHER
// - Type: DICTIONARY / STAT
//
// Matching strategy (DICTIONARY): case-insensitive substring matching over title/summary/contentText.
// Statistical fallback (STAT): token + n-gram frequency with stopword removal.

export type KeywordType = "DICTIONARY" | "STAT";

export type KeywordCategory =
  | "INGREDIENT"
  | "EFFICACY"
  | "ISSUE"
  | "PRODUCT_TYPE"
  | "AUDIENCE"
  | "BRAND"
  | "OTHER";

export type KeywordEntry = {
  // Canonical label stored in DB + used for UI tag.
  label: string;
  // Category used for filtering/trends in Step4.
  category: KeywordCategory;
  // Match terms (synonyms/variants). Case-insensitive substring matching.
  terms: string[];
};

export type ExtractedKeyword = {
  keyword: string;
  type: KeywordType;
  category: KeywordCategory;
  weight: number;
};

const MIN_KEYWORDS = 200;
const DEFAULT_MAX_KEYWORDS = 30;

const CATEGORY_LABEL_KO: Record<KeywordCategory, string> = {
  INGREDIENT: "성분",
  EFFICACY: "효능",
  ISSUE: "피부고민",
  PRODUCT_TYPE: "제품유형",
  AUDIENCE: "대상",
  BRAND: "브랜드",
  OTHER: "기타",
};

function normalizeMatchText(text: string): string {
  return (text || "").toLowerCase();
}

function uniqByLabel(entries: KeywordEntry[]): KeywordEntry[] {
  const out: KeywordEntry[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const key = e.label.trim();
    if (!key) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...e, label: key, terms: Array.from(new Set(e.terms.map((t) => t.trim()).filter(Boolean))) });
  }
  return out;
}

function countOccurrences(haystack: string, needle: string): number {
  const h = String(haystack || "");
  const n = String(needle || "");
  if (!h || !n) return 0;

  // For very short *pure-letter* tokens (e.g., "ha"), substring matching causes many false positives
  // (e.g., "hairstyle" -> "ha"). Use word-boundary matching in those cases.
  // We intentionally KEEP substring matching for tokens that contain digits (e.g., "q10") for recall.
  const isShortPureLetters = n.length <= 3 && /^[a-z]+$/i.test(n);
  if (isShortPureLetters) {
    // n is letters only here, so safe to inject without escaping.
    const re = new RegExp(`\\b${n}\\b`, "gi");
    const m = h.match(re);
    return m ? m.length : 0;
  }

  // Default: case-insensitive substring count
  const h2 = h.toLowerCase();
  const n2 = n.toLowerCase();
  let count = 0;
  let idx = 0;
  while (true) {
    idx = h2.indexOf(n2, idx);
    if (idx === -1) break;
    count += 1;
    idx += Math.max(1, n2.length);
  }
  return count;
}

function makeEntries(category: KeywordCategory, labels: string[]): KeywordEntry[] {
  return labels
    .map((label) => String(label || "").trim())
    .filter(Boolean)
    .map((label) => ({ label, category, terms: [label] }));
}

// --- STEP03 Dictionary (>= 200 labels) ---
// Notes:
// - Keep labels UI-friendly (Korean preferred when available).
// - Add common English variants into terms when it improves matching.
const DICTIONARY_RAW: KeywordEntry[] = uniqByLabel([
  // INGREDIENT (actives + common ingredients)
  ...makeEntries("INGREDIENT", [
    "레티놀",
    "레티날",
    "레티노이드",
    "바쿠치올",
    "비타민C",
    "아스코빅애씨드",
    "아스코르빈산",
    "나이아신아마이드",
    "아젤라익애씨드",
    "트라넥사믹애씨드",
    "알부틴",
    "글루타치온",
    "살리실산",
    "아하",
    "바하",
    "파하",
    "락틱애씨드",
    "글라이콜릭애씨드",
    "만델릭애씨드",
    "우레아",
    "아연",
    "징크PCA",
    "유황",
    "티트리",
    "센텔라",
    "병풀",
    "시카",
    "마데카소사이드",
    "판테놀",
    "알란토인",
    "세라마이드",
    "히알루론산",
    "히알루론",
    "스쿠알란",
    "글리세린",
    "프로폴리스",
    "달팽이뮤신",
    "콜라겐",
    "펩타이드",
    "카페인",
    "비오틴",
    "아데노신",
    "토코페롤",
    "비타민E",
    "레시틴",
    "카올린",
    "스피큘",
    "바이옴",
    "락토바실러스",
    "프로바이오틱",
    "갈락토미세스",
    "효모",
    "발효",
    "알로에",
    "녹차",
    "카모마일",
    "라벤더",
    "로즈마리",
    "쌀겨",
    "쌀추출물",
    "콩추출물",
    "감귤추출물",
    "엔자임",
    "파파인",
    "브로멜라인",
    "글루코노락톤",
    "락토바이오닉애씨드",
    "트레할로스",
    "베타인",
    "소듐PCA",
    "아르간오일",
    "호호바오일",
    "시어버터",
    "코코넛오일",
    "미네랄오일",
    "바셀린",
    "세틸알코올",
    "스테아릭애씨드",
    "실리콘",
    "디메치콘",
    "피토스핑고신",
    "콜레스테롤",
    "NMF",
    "PDRN",
    "EGF",
    "Q10",
    "코엔자임Q10",
    "아스타잔틴",
    "레스베라트롤",
    "코직애씨드",
    "아미노산",
    "우유단백",
    "세라마이드NP",
    "세라마이드AP",
    "세라마이드EOP",
    "콜로이달오트밀",
    "오트밀",
    "오트",
    "프로테아제",
    "펩타이드복합",
  ]),
  // English variants for matching (kept as individual labels for >200 requirement too)
  ...makeEntries("INGREDIENT", [
    "retinol",
    "retinal",
    "bakuchiol",
    "vitamin c",
    "niacinamide",
    "azelaic",
    "tranexamic",
    "arbutin",
    "glutathione",
    "salicylic",
    "AHA",
    "BHA",
    "PHA",
    "lactic",
    "glycolic",
    "mandelic",
    "urea",
    "zinc",
    "sulfur",
    "tea tree",
    "centella",
    "madecassoside",
    "panthenol",
    "allantoin",
    "ceramide",
    "hyaluronic",
    "HA",
    "squalane",
    "glycerin",
    "propolis",
    "snail",
    "mucin",
    "collagen",
    "peptide",
    "peptides",
    "caffeine",
    "biotin",
    "adenosine",
    "tocopherol",
    "vitamin e",
    "lecithin",
    "kaolin",
    "spicule",
    "biome",
    "lactobacillus",
    "probiotic",
    "galactomyces",
    "yeast",
    "ferment",
    "aloe",
    "green tea",
    "chamomile",
    "lavender",
    "rosemary",
    "rice bran",
    "rice",
    "soy",
    "citrus",
    "enzyme",
    "papain",
    "bromelain",
    "gluconolactone",
    "lactobionic",
    "trehalose",
    "betaine",
    "sodium pca",
    "argan",
    "jojoba",
    "shea butter",
    "coconut",
    "mineral oil",
    "petrolatum",
    "cetyl alcohol",
    "stearic",
    "silicone",
    "dimethicone",
    "phytosphingosine",
    "cholesterol",
    "pdrn",
    "egf",
    "coenzyme q10",
    "q10",
    "resveratrol",
    "astaxanthin",
  ]),

  // EFFICACY (claims)
  ...makeEntries("EFFICACY", [
    "보습",
    "수분",
    "영양",
    "진정",
    "미백",
    "탄력",
    "안티에이징",
    "항산화",
    "피지조절",
    "모공축소",
    "각질케어",
    "트러블케어",
    "여드름케어",
    "피부장벽강화",
    "장벽케어",
    "광채",
    "피부결개선",
    "톤개선",
    "쿨링",
    "열진정",
    "붓기케어",
    "브라이트닝",
    "리페어",
    "리커버리",
    "회복",
    "재생",
    "저자극",
    "무자극",
    "논코메도",
    "논코메도제닉",
    "피부과테스트",
    "임상",
    "인체적용시험",
    "EWG",
    "비건",
    "크루얼티프리",
    "클린뷰티",
    "무향",
    "향료무첨가",
    "알코올프리",
    "파라벤프리",
    "설페이트프리",
    "미네랄오일프리",
    "흡수력",
    "지속력",
    "밀착",
    "톤업",
    "커버",
    "잡티커버",
    "모공커버",
    "광피부",
    "윤광",
    "매트",
    "세미매트",
  ]),
  ...makeEntries("EFFICACY", ["repair", "recovery", "non-comedogenic", "vegan", "cruelty free", "clean beauty"]),

  // ISSUE (skin concerns)
  ...makeEntries("ISSUE", [
    "여드름",
    "트러블",
    "뾰루지",
    "여드름흉터",
    "트러블자국",
    "모공",
    "블랙헤드",
    "화이트헤드",
    "피지",
    "각질",
    "홍조",
    "붉은기",
    "민감",
    "예민",
    "건조",
    "속건조",
    "수분부족",
    "지성",
    "복합성",
    "건성",
    "중성",
    "수부지",
    "피부장벽",
    "장벽",
    "주름",
    "탄력저하",
    "리프팅",
    "처짐",
    "잡티",
    "기미",
    "주근깨",
    "색소침착",
    "톤불균형",
    "칙칙",
    "다크스팟",
    "다크서클",
    "눈가",
    "입가",
    "목주름",
    "피부결",
    "결거침",
    "유분",
    "번들",
    "열감",
    "자극",
    "따가움",
    "가려움",
    "알러지",
    "아토피",
    "습진",
    "염증",
    "각화",
    "모공각화증",
    "필링",
    "스크럽",
    "피부과",
    "시술",
    "레이저",
    "보톡스",
    "필러",
    "MTS",
    "니들링",
  ]),

  // PRODUCT_TYPE
  ...makeEntries("PRODUCT_TYPE", [
    "크림",
    "로션",
    "토너",
    "스킨",
    "에센스",
    "세럼",
    "앰플",
    "오일",
    "미스트",
    "에멀전",
    "클렌저",
    "클렌징",
    "폼클렌징",
    "젤클렌저",
    "오일클렌저",
    "클렌징오일",
    "클렌징밤",
    "클렌징워터",
    "필링젤",
    "패드",
    "토너패드",
    "마스크",
    "마스크팩",
    "시트마스크",
    "슬리핑팩",
    "워시오프",
    "선크림",
    "선스크린",
    "선로션",
    "선스틱",
    "선쿠션",
    "자외선",
    "SPF",
    "PA++",
    "PA+++",
    "PA++++",
    "메이크업",
    "프라이머",
    "파운데이션",
    "쿠션",
    "컨실러",
    "파우더",
    "블러셔",
    "틴트",
    "립",
    "립밤",
    "아이크림",
    "바디로션",
    "바디크림",
    "바디워시",
    "핸드크림",
    "풋크림",
    "샴푸",
    "트리트먼트",
    "헤어에센스",
    "두피",
    "탈모",
    "립케어",
    "아이케어",
    "승무원 크림",
    "장벽크림",
    "수분크림",
    "재생크림",
    "톤업크림",
    "쿠션팩트",
  ]),
  ...makeEntries("PRODUCT_TYPE", ["sunscreen", "uv", "uva", "uvb"]),

  // AUDIENCE (target)
  ...makeEntries("AUDIENCE", [
    "남성",
    "남자",
    "여성",
    "여자",
    "임산부",
    "민감성피부",
    "지성피부",
    "건성피부",
    "복합성피부",
    "여드름피부",
    "10대",
    "20대",
    "30대",
    "40대",
    "50대",
    "키즈",
    "아기",
    "베이비",
    "청소년",
    "성인",
    "직장인",
    "승무원",
  ]),

  // BRAND
  ...makeEntries("BRAND", [
    "아모레퍼시픽",
    "설화수",
    "라네즈",
    "이니스프리",
    "에뛰드",
    "헤라",
    "마몽드",
    "아이오페",
    "닥터자르트",
    "COSRX",
    "코스알엑스",
    "라로슈포제",
    "세타필",
    "유리아쥬",
    "아벤느",
    "비쉬",
    "더마비",
    "더마토리",
    "토리든",
    "라운드랩",
    "넘버즈인",
    "메디힐",
    "스킨1004",
    "아누아",
    "센텔리안24",
    "바이오더마",
    "클리니크",
    "키엘",
    "에스티로더",
    "랑콤",
    "디올",
    "샤넬",
    "조말론",
    "이솝",
    "더오디너리",
    "폴라초이스",
    "세라비",
    "뉴트로지나",
    "더페이스샵",
    "미샤",
    "에센허브",
    "달바",
    "닥터지",
    "에스트라",
    "라로슈",
    "바이오힐보",
    "클레어스",
    "아비브",
    "라네이처",
    "메디큐브",
    "동국제약",
    "브이티",
    "VT",
    "토니모리",
    "헤이네이처",
    "구달",
    "네이처리퍼블릭",
    "스킨푸드",
    "시드물",
    "비플레인",
    "라벨영",
    "닥터자르트",
    "토니",
    "오휘",
    "숨37",
    "후",
    "빌리프",
    "정샘물",
    "에스쁘아",
    "클리오",
    "페리페라",
    "롬앤",
    "힌스",
    "3CE",
    "NARS",
    "MAC",
    "톰포드",
    "Tom Ford",
    "올리브영",
    "올영",
    "쿠팡",
    "네이버쇼핑",
    "스마트스토어",
  ]),
  ...makeEntries("BRAND", [
    "dr.jart",
    "laroche-posay",
    "cetaphil",
    "uriage",
    "avene",
    "vichy",
    "torriden",
    "round lab",
    "numbuzin",
    "mediheal",
    "skin1004",
    "anua",
    "bioderma",
    "clinique",
    "kiehl",
    "estee lauder",
    "lancome",
    "dior",
    "chanel",
    "jo malone",
    "aesop",
    "the ordinary",
    "paula's choice",
    "cerave",
    "neutrogena",
    "missha",
    "essenherb",
  ]),

  // OTHER
  ...makeEntries("OTHER", [
    "유튜브",
    "YouTube",
    "인스타",
    "instagram",
    "틱톡",
    "tiktok",
    "블로그",
    "네이버블로그",
    "네이버뉴스",
    "리뷰",
    "후기",
    "광고",
    "협찬",
    "내돈내산",
    "전성분",
    "INCI",
    "추천",
    "랭킹",
    "베스트",
    "가성비",
    "프리미엄",
    "럭셔리",
    "세일",
    "할인",
    "신제품",
    "신상",
    "리뉴얼",
    "단종",
    "재고",
    "프로모션",
    "이벤트",
    "모이다",
    "올리브영세일",
  ]),
]);

export const KEYWORD_DICTIONARY: KeywordEntry[] = DICTIONARY_RAW;

// Fail-fast in dev/CI if the dictionary size requirement is broken.
if (KEYWORD_DICTIONARY.length < MIN_KEYWORDS) {
  // eslint-disable-next-line no-throw-literal
  throw new Error(`KEYWORD_DICTIONARY must have >=${MIN_KEYWORDS} entries (got ${KEYWORD_DICTIONARY.length})`);
}

const ENTRY_BY_LABEL = new Map<string, KeywordEntry>(KEYWORD_DICTIONARY.map((e) => [e.label, e]));

const DICTIONARY_TERMS_NORM = new Set<string>(
  KEYWORD_DICTIONARY.flatMap((e) => e.terms.map((t) => normalizeMatchText(t)))
);

export function keywordCategoryLabelKo(category: KeywordCategory): string {
  return CATEGORY_LABEL_KO[category] || "기타";
}

export function getKeywordEntry(label: string): KeywordEntry | undefined {
  return ENTRY_BY_LABEL.get(label);
}

function dictionaryExtract(params: {
  title?: string | null;
  summary?: string | null;
  contentText?: string | null;
  maxKeywords: number;
}): ExtractedKeyword[] {
  const title = normalizeMatchText(params.title || "");
  const summary = normalizeMatchText(params.summary || "");
  const contentText = normalizeMatchText(params.contentText || "");

  const out: ExtractedKeyword[] = [];

  for (const entry of KEYWORD_DICTIONARY) {
    let titleHits = 0;
    let summaryHits = 0;
    let contentHits = 0;
    let longestTermLen = 0;

    for (const termRaw of entry.terms) {
      const term = normalizeMatchText(termRaw);
      if (!term) continue;
      longestTermLen = Math.max(longestTermLen, term.length);

      if (title) titleHits += countOccurrences(title, term);
      if (summary) summaryHits += countOccurrences(summary, term);
      if (contentText) contentHits += countOccurrences(contentText, term);
    }

    // Title is strongly indicative of the content's main topic; keep it dominant.
    const scoreBase = titleHits * 6 + summaryHits * 3 + contentHits * 1;
    if (scoreBase <= 0) continue;

    const lenBonus = Math.min(longestTermLen / 8, 2); // cap bonus
    const weight = scoreBase + lenBonus;

    out.push({
      keyword: entry.label,
      type: "DICTIONARY",
      category: entry.category,
      weight,
    });
  }

  out.sort((a, b) => b.weight - a.weight);
  return out.slice(0, Math.max(0, params.maxKeywords));
}

const STOPWORDS = new Set<string>([
  // Korean
  "그리고",
  "하지만",
  "또한",
  "그래서",
  "그러나",
  "때문에",
  "위해",
  "대한",
  "에서",
  "으로",
  "부터",
  "까지",
  "정말",
  "진짜",
  "너무",
  "조금",
  "아주",
  "이런",
  "저런",
  "그런",
  "저희",
  "우리",
  "여러분",
  "사용",
  "사용법",
  "방법",
  "후",
  "전",
  "중",
  "및",
  "등",
  "것",
  "수",
  "점",
  "때",
  "좀",
  "더",
  "덜",
  "같은",
  "같이",
  "관련",
  "제품",
  "화장품",
  "스킨케어",
  "브랜드",
  "추천",
  "리뷰",
  "후기",
  // English
  "and",
  "or",
  "the",
  "a",
  "an",
  "to",
  "for",
  "of",
  "in",
  "on",
  "with",
  "this",
  "that",
  "it",
  "is",
  "are",
  "was",
  "were",
  "be",
  "as",
  "at",
  "by",
  "from",
]);

function tokenize(text: string): string[] {
  const cleaned = normalizeMatchText(text)
    .replace(/[^0-9a-z\s가-힣]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .filter((t) => !STOPWORDS.has(t))
    .filter((t) => !/^\d+$/.test(t));
}

function statExtract(params: {
  title?: string | null;
  summary?: string | null;
  contentText?: string | null;
  maxKeywords: number;
}): ExtractedKeyword[] {
  const text = [params.title || "", params.summary || "", params.contentText || ""].join(" ");
  const tokens = tokenize(text);
  if (tokens.length === 0) return [];

  const freq = new Map<string, number>();
  const bump = (k: string, inc = 1) => {
    if (!k) return;
    freq.set(k, (freq.get(k) || 0) + inc);
  };

  for (const t of tokens) bump(t, 1);
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i];
    const b = tokens[i + 1];
    // Skip bigrams that start/end with stopwords (after normalization)
    if (STOPWORDS.has(a) || STOPWORDS.has(b)) continue;
    bump(`${a} ${b}`, 1);
  }

  const titleNorm = normalizeMatchText(params.title || "");

  const ranked = Array.from(freq.entries())
    .map(([term, c]) => {
      const isBigram = term.includes(" ");
      const titleBoost = titleNorm && titleNorm.includes(term) ? 2 : 0;
      const weight = c * (isBigram ? 1.5 : 1) + titleBoost;
      return { term, c, isBigram, weight };
    })
    // avoid singletons to reduce noise
    .filter((x) => x.c >= 2)
    // skip anything that's already in dictionary terms
    .filter((x) => !DICTIONARY_TERMS_NORM.has(x.term))
    .sort((a, b) => b.weight - a.weight);

  const out: ExtractedKeyword[] = [];
  for (const r of ranked.slice(0, Math.max(0, params.maxKeywords))) {
    out.push({ keyword: r.term, type: "STAT", category: "OTHER", weight: r.weight });
  }

  return out;
}

export function extractKeywordsForContent(input: {
  title?: string | null;
  summary?: string | null;
  contentText?: string | null;
  maxKeywords?: number;
}): ExtractedKeyword[] {
  const maxKeywords = Math.max(1, Math.min(60, input.maxKeywords ?? DEFAULT_MAX_KEYWORDS));

  // Start with DICTIONARY matches, then enrich with a small STAT set.
  // (We still slice to maxKeywords after merging; this avoids accidentally dropping
  // obvious title keywords when many dictionary hits exist.)
  const dict = dictionaryExtract({ ...input, maxKeywords });
  const stat = statExtract({ ...input, maxKeywords: Math.min(10, maxKeywords) });

  const merged = new Map<string, ExtractedKeyword>();
  for (const k of [...dict, ...stat]) {
    const prev = merged.get(k.keyword);
    if (!prev || k.weight > prev.weight) merged.set(k.keyword, k);
  }

  const out = Array.from(merged.values()).sort((a, b) => b.weight - a.weight);
  return out.slice(0, maxKeywords);
}

// STEP10 (YouTube): 0원(lexicon) 기반 뷰티 relevance 점수.
// - 입력: title + tags + short_desc(<=200)
// - 출력: beautyScore = Σ(term_weight) (dictionary 기반, category 가중치)
//
// NOTE: 이 함수는 LLM을 쓰지 않고, 기존 STEP03 키워드 사전을 재사용하여
// "진짜 화장품" 관련 신호(성분/제품유형/피부고민/효능/브랜드)를 스코어링한다.
export function scoreBeautyRelevanceLexicon(input: {
  title: string;
  tags?: string[] | null;
  shortDesc?: string | null;
  maxMatches?: number;
}): {
  beautyScore: number;
  matches: ExtractedKeyword[];
  topTags: string[];
} {
  const title = String(input.title || "");
  const tags = Array.isArray(input.tags) ? input.tags : [];
  const topTags = Array.from(
    new Set(
      tags
        .map((t) => String(t || "").trim())
        .filter(Boolean)
        .slice(0, 10)
    )
  );

  const shortDescRaw = String(input.shortDesc || "").trim();
  const shortDesc = shortDescRaw.length > 200 ? shortDescRaw.slice(0, 200) : shortDescRaw;

  // Summary input = tags + shortDesc (kept short to avoid CPU + avoid sending full text to LLM later)
  const summary = [topTags.join(" "), shortDesc].filter(Boolean).join(" ");

  const maxMatches = Math.max(5, Math.min(80, input.maxMatches ?? 40));
  const dict = dictionaryExtract({ title, summary, contentText: "", maxKeywords: maxMatches });

  const allowed = new Set<KeywordCategory>(["INGREDIENT", "PRODUCT_TYPE", "ISSUE", "EFFICACY", "BRAND"]);
  const filtered = dict.filter((k) => allowed.has(k.category));

  const mult: Record<KeywordCategory, number> = {
    INGREDIENT: 1.25,
    PRODUCT_TYPE: 1.15,
    ISSUE: 1.0,
    EFFICACY: 0.9,
    BRAND: 0.8,
    AUDIENCE: 0.4,
    OTHER: 0.3,
  };

  let score = 0;
  for (const k of filtered) {
    // dictionaryExtract weight: titleHits*6 + summaryHits*3 + contentHits*1 + lenBonus
    // Normalize into a small, stable unit.
    const base = Math.min(2.0, Math.max(0.1, k.weight / 10));
    score += base * (mult[k.category] || 1.0);
  }

  // Keep score scale stable across runs (2 decimals).
  const beautyScore = Math.round(score * 100) / 100;

  return {
    beautyScore,
    matches: filtered.slice(0, Math.min(30, filtered.length)),
    topTags,
  };
}

// --------------------------------------------------------------------------------------
// Search-term expansion (Korean <-> English) for cosmetics/beauty queries
//
// Goal:
// - If a user types a Korean query (e.g. "레티놀"), also match English videos ("retinol").
// - If a user types an English query (e.g. "sunscreen"), also match Korean videos ("선크림").
//
// NOTE: This is NOT used to call external search APIs. It's only a lightweight normalization/
// expansion helper for ranking/filtering within already-collected content (e.g. YouTube mostPopular).
// --------------------------------------------------------------------------------------

type BilingualAliasGroup = {
  id: string;
  terms: string[];
};

// "~400 keywords" target: the `terms` below intentionally include both Korean and English variants
// (plus common spelling variants) for major cosmetic search intents.
const BEAUTY_BILINGUAL_ALIASES: BilingualAliasGroup[] = [
  // --- Ingredients / actives ---
  { id: "pdrn", terms: ["pdrn", "피디알엔", "PDRN", "폴리데옥시리보뉴클레오타이드", "polydeoxyribonucleotide"] },
  { id: "pn", terms: ["pn", "PN", "폴리뉴클레오타이드", "polynucleotide", "polynucleotides"] },
  { id: "exosome", terms: ["엑소좀", "exosome", "exosomes"] },
  { id: "retinol", terms: ["레티놀", "retinol", "vitamin a", "비타민a", "비타민 a", "vitamin-a"] },
  { id: "retinal", terms: ["레티날", "retinal", "retinaldehyde", "레티날데하이드", "레티날데하이드"] },
  { id: "retinyl_palmitate", terms: ["레티닐팔미테이트", "retinyl palmitate", "retinylpalmitate"] },
  { id: "niacinamide", terms: ["나이아신아마이드", "niacinamide", "nicotinamide", "vitamin b3", "비타민b3", "비타민 b3"] },
  { id: "panthenol", terms: ["판테놀", "panthenol", "provitamin b5", "vitamin b5", "비타민b5", "비타민 b5"] },
  { id: "ceramide", terms: ["세라마이드", "ceramide", "ceramides"] },
  { id: "cholesterol", terms: ["콜레스테롤", "cholesterol"] },
  { id: "hyaluronic_acid", terms: ["히알루론산", "hyaluronic acid", "sodium hyaluronate", "하이알루로닉", "히알루론", "hyaluronate"] },
  { id: "glycerin", terms: ["글리세린", "glycerin", "glycerine"] },
  { id: "urea", terms: ["요소", "urea", "유레아"] },
  { id: "squalane", terms: ["스쿠알란", "squalane", "스쿠알렌", "squalene"] },
  { id: "petrolatum", terms: ["페트롤라툼", "petrolatum", "바세린", "vaseline"] },
  { id: "dimethicone", terms: ["디메치콘", "dimethicone", "실리콘", "silicone"] },
  { id: "allantoin", terms: ["알란토인", "allantoin"] },
  { id: "beta_glucan", terms: ["베타글루칸", "beta glucan", "\u03b2-glucan"] },
  { id: "ectoin", terms: ["엑토인", "ectoin"] },
  { id: "bifida", terms: ["비피다", "bifida", "bifida ferment", "bifida ferment lysate"] },
  { id: "galactomyces", terms: ["갈락토미세스", "galactomyces", "galactomyces ferment", "갈락토"] },
  { id: "lactobacillus", terms: ["락토바실러스", "lactobacillus", "lactobacillus ferment", "프로바이오틱", "probiotic", "probiotics"] },
  { id: "centella", terms: ["병풀", "센텔라", "시카", "cica", "centella", "centella asiatica", "centella asiatica extract"] },
  { id: "madecassoside", terms: ["마데카소사이드", "madecassoside"] },
  { id: "asiaticoside", terms: ["아시아티코사이드", "asiaticoside"] },
  { id: "tea_tree", terms: ["티트리", "tea tree", "tea tree oil", "melaleuca"] },
  { id: "green_tea", terms: ["녹차", "green tea", "camellia sinensis"] },
  { id: "mugwort", terms: ["쑥", "머그워트", "mugwort", "artemisia"] },
  { id: "houttuynia", terms: ["어성초", "houttuynia", "houttuynia cordata"] },
  { id: "propolis", terms: ["프로폴리스", "propolis"] },
  { id: "snail", terms: ["달팽이", "달팽이점액", "snail", "snail mucin", "mucin"] },
  { id: "collagen", terms: ["콜라겐", "collagen", "collagen peptide", "collagen peptides", "콜라겐펩타이드"] },
  { id: "peptide", terms: ["펩타이드", "peptide", "peptides"] },
  { id: "copper_peptide", terms: ["구리펩타이드", "copper peptide", "ghk-cu", "ghkcu"] },
  { id: "argireline", terms: ["아르지렐린", "argireline", "acetyl hexapeptide-8", "acetylhexapeptide-8"] },
  { id: "vitamin_c", terms: ["비타민c", "비타민 c", "vitamin c", "ascorbic acid", "l-ascorbic acid", "l ascorbic acid", "아스코빅애씨드"] },
  { id: "ascorbyl_glucoside", terms: ["아스코빌글루코사이드", "ascorbyl glucoside", "ascorbylglucoside"] },
  { id: "map", terms: ["마그네슘아스코빌포스페이트", "magnesium ascorbyl phosphate", "magnesium ascorbyl phosphate"] },
  { id: "sap", terms: ["소듐아스코빌포스페이트", "sodium ascorbyl phosphate", "sodium ascorbyl phosphate"] },
  { id: "vitamin_e", terms: ["비타민e", "비타민 e", "vitamin e", "tocopherol", "토코페롤"] },
  { id: "ferulic", terms: ["페룰릭애씨드", "ferulic acid", "ferulic"] },
  { id: "resveratrol", terms: ["레스베라트롤", "resveratrol"] },
  { id: "caffeine", terms: ["카페인", "caffeine"] },
  { id: "azelaic", terms: ["아젤라익", "아젤라산", "아젤라인산", "azelaic acid", "azelaic"] },
  { id: "tranexamic", terms: ["트라넥사믹", "트라넥삼", "tranexamic acid", "tranexamic"] },
  { id: "arbutin", terms: ["알부틴", "arbutin", "alpha arbutin", "\u03b1-arbutin", "알파알부틴"] },
  { id: "kojic", terms: ["코직산", "코직", "kojic acid", "kojic"] },
  { id: "glutathione", terms: ["글루타치온", "glutathione"] },
  { id: "licorice", terms: ["감초", "licorice", "licorice root", "glabridin", "글라브리딘"] },
  { id: "salicylic", terms: ["살리실산", "salicylic acid", "bha", "BHA"] },
  { id: "glycolic", terms: ["글리콜산", "glycolic acid", "aha", "AHA"] },
  { id: "lactic", terms: ["락틱산", "젖산", "lactic acid"] },
  { id: "mandelic", terms: ["만델릭", "만델산", "mandelic acid"] },
  { id: "gluconolactone", terms: ["글루코놀락톤", "gluconolactone", "pha", "PHA"] },
  { id: "lha", terms: ["lha", "LHA", "capryloyl salicylic acid", "카프릴로일살리실산"] },
  { id: "benzoyl_peroxide", terms: ["벤조일퍼옥사이드", "benzoyl peroxide", "bpo", "BPO"] },
  { id: "sulfur", terms: ["황", "sulfur"] },
  { id: "zinc", terms: ["아연", "zinc", "zinc pca", "징크pca", "징크 pca"] },
  { id: "aloe", terms: ["알로에", "aloe", "aloe vera"] },
  { id: "oat", terms: ["귀리", "오트", "oat", "colloidal oatmeal"] },
  { id: "rice", terms: ["쌀", "rice", "rice extract"] },
  { id: "witch_hazel", terms: ["위치하젤", "witch hazel", "hamamelis"] },
  { id: "shea", terms: ["시어버터", "shea butter", "karite"] },
  { id: "jojoba", terms: ["호호바", "jojoba", "jojoba oil"] },
  { id: "argan", terms: ["아르간", "argan", "argan oil"] },
  { id: "rosehip", terms: ["로즈힙", "rosehip", "rose hip", "rosehip oil"] },

  // --- Sunscreen filters (common) ---
  { id: "zinc_oxide", terms: ["산화아연", "징크옥사이드", "zinc oxide"] },
  { id: "titanium_dioxide", terms: ["산화티타늄", "티타늄디옥사이드", "titanium dioxide"] },
  { id: "avobenzone", terms: ["아보벤존", "avobenzone"] },
  { id: "octinoxate", terms: ["옥티녹세이트", "octinoxate", "ethylhexyl methoxycinnamate"] },
  { id: "octocrylene", terms: ["옥토크릴렌", "octocrylene"] },
  { id: "homosalate", terms: ["호모살레이트", "homosalate"] },
  { id: "oxybenzone", terms: ["옥시벤존", "oxybenzone", "benzophenone-3", "bp-3"] },
  { id: "bemotrizinol", terms: ["티노소브s", "tinosorb s", "bemotrizinol"] },
  { id: "bisoctrizole", terms: ["티노소브m", "tinosorb m", "bisoctrizole"] },
  { id: "uvinul_a_plus", terms: ["유비눌a플러스", "uvinul a plus", "diethylamino hydroxybenzoyl hexyl benzoate"] },
  { id: "uvinul_t150", terms: ["유비눌t150", "uvinul t150", "ethylhexyl triazone"] },
  { id: "mexoryl_sx", terms: ["멕소릴sx", "mexoryl sx", "ecamsule"] },
  { id: "mexoryl_xl", terms: ["멕소릴xl", "mexoryl xl", "drometrizole trisiloxane"] },

  // --- Safety / formulation terms (search intent) ---
  { id: "fragrance", terms: ["향료", "fragrance", "perfume"] },
  { id: "essential_oil", terms: ["에센셜오일", "essential oil", "essential oils"] },
  { id: "alcohol", terms: ["알코올", "에탄올", "alcohol", "denatured alcohol", "alcohol denat"] },
  { id: "paraben", terms: ["파라벤", "paraben", "parabens"] },
  { id: "phenoxyethanol", terms: ["페녹시에탄올", "phenoxyethanol"] },
  { id: "sls", terms: ["sls", "SLS", "sodium lauryl sulfate", "라우릴황산나트륨"] },
  { id: "sles", terms: ["sles", "SLES", "sodium laureth sulfate", "라우레스황산나트륨"] },

  // --- Product types / formats ---
  { id: "cleanser", terms: ["클렌저", "cleanser", "facial cleanser", "face cleanser", "face wash", "세안제"] },
  { id: "foam_cleanser", terms: ["폼클렌징", "foam cleanser", "foam cleansing"] },
  { id: "gel_cleanser", terms: ["젤클렌저", "gel cleanser"] },
  { id: "oil_cleanser", terms: ["오일클렌저", "oil cleanser"] },
  { id: "cleansing_oil", terms: ["클렌징오일", "cleansing oil"] },
  { id: "cleansing_balm", terms: ["클렌징밤", "cleansing balm"] },
  { id: "micellar", terms: ["미셀라", "micellar", "micellar water", "클렌징워터", "cleansing water"] },
  { id: "makeup_remover", terms: ["리무버", "메이크업리무버", "makeup remover", "eye&lip remover", "eye lip remover"] },
  { id: "toner", terms: ["토너", "스킨", "toner", "skin toner"] },
  { id: "pad", terms: ["패드", "pad", "cotton pad", "toner pad", "토너패드"] },
  { id: "essence", terms: ["에센스", "essence"] },
  { id: "serum", terms: ["세럼", "serum"] },
  { id: "ampoule", terms: ["앰플", "ampoule", "ampule"] },
  { id: "cream", terms: ["크림", "cream", "face cream", "크림추천", "크림 추천"] },
  { id: "moisturizer", terms: ["보습제", "moisturizer", "moisturiser", "수분크림", "hydrating cream"] },
  { id: "lotion", terms: ["로션", "lotion"] },
  { id: "emulsion", terms: ["에멀전", "emulsion"] },
  { id: "facial_oil", terms: ["페이스오일", "페이셜오일", "face oil", "facial oil"] },
  { id: "mist", terms: ["미스트", "mist", "facial mist"] },
  { id: "mask", terms: ["마스크", "마스크팩", "mask", "mask pack"] },
  { id: "sheet_mask", terms: ["시트마스크", "시트", "sheet mask", "sheet masks"] },
  { id: "sleeping_mask", terms: ["슬리핑팩", "sleeping mask", "sleep mask", "overnight mask"] },
  { id: "washoff_mask", terms: ["워시오프", "wash off", "wash-off", "wash off mask", "wash-off mask"] },
  { id: "clay_mask", terms: ["클레이마스크", "clay mask", "머드마스크", "mud mask"] },
  { id: "exfoliator", terms: ["각질제거", "각질", "exfoliation", "exfoliate", "exfoliating", "exfoliator"] },
  { id: "peeling_gel", terms: ["필링젤", "peeling gel", "gommage"] },
  { id: "scrub", terms: ["스크럽", "scrub", "exfoliating scrub"] },
  { id: "spot_treatment", terms: ["스팟", "스팟케어", "spot treatment", "spot care"] },
  { id: "pimple_patch", terms: ["여드름패치", "트러블패치", "acne patch", "pimple patch", "hydrocolloid patch"] },

  // Sunscreen formats
  { id: "sunscreen", terms: ["선크림", "선스크린", "선블록", "자외선차단", "sunscreen", "sun screen", "sun cream", "sunblock", "spf", "pa+++", "pa++++"] },
  { id: "sun_stick", terms: ["선스틱", "sun stick", "sunstick"] },
  { id: "sun_cushion", terms: ["선쿠션", "sun cushion"] },
  { id: "tone_up", terms: ["톤업", "톤업크림", "tone up", "tone-up", "toneup"] },

  // Base makeup
  { id: "primer", terms: ["프라이머", "primer", "makeup primer"] },
  { id: "foundation", terms: ["파운데이션", "foundation"] },
  { id: "cushion", terms: ["쿠션", "쿠션팩트", "cushion", "cushion foundation"] },
  { id: "bb", terms: ["비비", "bb", "bb cream", "bbcream"] },
  { id: "cc", terms: ["씨씨", "cc", "cc cream", "cccream"] },
  { id: "concealer", terms: ["컨실러", "concealer"] },
  { id: "powder", terms: ["파우더", "powder", "setting powder", "loose powder", "compact powder"] },
  { id: "setting_spray", terms: ["세팅스프레이", "fixer", "setting spray", "makeup fixer", "메이크업픽서", "픽서"] },

  // Color makeup
  { id: "blush", terms: ["블러셔", "블러쉬", "blush"] },
  { id: "highlighter", terms: ["하이라이터", "highlighter", "highlight"] },
  { id: "contour", terms: ["컨투어", "쉐딩", "contour", "shading", "bronzer", "브론저"] },

  // Lip makeup
  { id: "lip_tint", terms: ["틴트", "립틴트", "tint", "lip tint"] },
  { id: "lipstick", terms: ["립스틱", "lipstick"] },
  { id: "lip_balm", terms: ["립밤", "lip balm", "lipbalm"] },
  { id: "lip_oil", terms: ["립오일", "lip oil"] },
  { id: "lip_gloss", terms: ["립글로스", "lip gloss", "lipgloss"] },

  // Eye makeup
  { id: "mascara", terms: ["마스카라", "mascara"] },
  { id: "eyeliner", terms: ["아이라이너", "eyeliner", "eye liner"] },
  { id: "eyeshadow", terms: ["아이섀도", "아이섀도우", "eyeshadow", "eye shadow"] },
  { id: "eyebrow", terms: ["아이브로우", "눈썹", "eyebrow", "brow", "brow pencil"] },

  // Body / hand / foot
  { id: "body_lotion", terms: ["바디로션", "body lotion"] },
  { id: "body_wash", terms: ["바디워시", "body wash", "shower gel", "샤워젤"] },
  { id: "body_scrub", terms: ["바디스크럽", "body scrub"] },
  { id: "hand_cream", terms: ["핸드크림", "hand cream"] },
  { id: "foot_cream", terms: ["풋크림", "foot cream"] },

  // Hair / scalp (still common in beauty searches)
  { id: "shampoo", terms: ["샴푸", "shampoo"] },
  { id: "conditioner", terms: ["컨디셔너", "conditioner", "트리트먼트", "treatment"] },
  { id: "scalp", terms: ["두피", "scalp"] },
  { id: "hair_oil", terms: ["헤어오일", "hair oil", "헤어에센스", "hair essence", "hair serum"] },

  // --- Concerns / effects ---
  { id: "acne", terms: ["여드름", "acne", "pimple", "breakout", "트러블", "breakouts"] },
  { id: "pores", terms: ["모공", "pores", "pore"] },
  { id: "blackhead", terms: ["블랙헤드", "blackhead", "black head"] },
  { id: "whitehead", terms: ["화이트헤드", "whitehead", "white head"] },
  { id: "sebum", terms: ["피지", "sebum", "oily", "oiliness", "유분"] },
  { id: "barrier", terms: ["장벽", "피부장벽", "barrier", "skin barrier"] },
  { id: "redness", terms: ["홍조", "redness", "rosacea", "로사시아"] },
  { id: "sensitive", terms: ["민감", "민감성", "sensitive", "sensitivity"] },
  { id: "irritation", terms: ["자극", "irritation", "irritated"] },
  { id: "soothing", terms: ["진정", "soothing", "calming"] },
  { id: "dryness", terms: ["건조", "dry", "dryness"] },
  { id: "hydration", terms: ["수분", "hydration", "hydrating", "dehydration", "dehydrated", "속건조"] },
  { id: "moisture", terms: ["보습", "moisture", "moisturizing", "moisturise"] },
  { id: "brightening", terms: ["미백", "브라이트닝", "brightening", "whitening", "tone correction", "톤개선"] },
  { id: "dark_spots", terms: ["잡티", "dark spot", "dark spots", "spot", "hyperpigmentation", "색소침착"] },
  { id: "melasma", terms: ["기미", "melasma"] },
  { id: "freckles", terms: ["주근깨", "freckles", "freckle"] },
  { id: "wrinkles", terms: ["주름", "wrinkle", "wrinkles"] },
  { id: "anti_aging", terms: ["안티에이징", "anti-aging", "anti aging", "aging", "노화"] },
  { id: "elasticity", terms: ["탄력", "elasticity", "firming", "firmness"] },
  { id: "lifting", terms: ["리프팅", "lifting"] },
  { id: "exfoliation", terms: ["각질", "각질제거", "exfoliation", "exfoliate"] },
  { id: "glow", terms: ["광", "윤광", "glow", "radiance", "radiant"] },
  { id: "dewy", terms: ["촉촉", "dewy", "glowy", "glass skin", "글로우"] },
  { id: "matte", terms: ["매트", "matte"] },
  { id: "longwear", terms: ["지속력", "longwear", "long wear", "lasting"] },
  { id: "coverage", terms: ["커버", "커버력", "coverage", "full coverage"] },
  { id: "uv", terms: ["자외선", "uv", "uva", "uvb", "sun protection", "자외선차단"] },

  // --- Brands (common cross-language spellings) ---
  { id: "larocheposay", terms: ["라로슈포제", "la roche-posay", "la roche posay", "larocheposay"] },
  { id: "cetaphil", terms: ["세타필", "cetaphil"] },
  { id: "avene", terms: ["아벤느", "avene"] },
  { id: "uriage", terms: ["유리아쥬", "uriage"] },
  { id: "kiehls", terms: ["키엘", "kiehl's", "kiehls"] },
  { id: "the_ordinary", terms: ["더오디너리", "the ordinary", "ordinary"] },
  { id: "paulas_choice", terms: ["폴라초이스", "paula's choice", "paulas choice"] },
  { id: "cosrx", terms: ["코스알엑스", "cosrx"] },
  { id: "drjart", terms: ["닥터자르트", "dr jart", "dr. jart", "drjart"] },
  { id: "bioderma", terms: ["바이오더마", "bioderma"] },
  { id: "roundlab", terms: ["라운드랩", "round lab", "roundlab"] },
  { id: "anua", terms: ["아누아", "anua"] },
  { id: "torriden", terms: ["토리든", "torriden"] },
  { id: "isntree", terms: ["이즈앤트리", "isntree"] },
  { id: "numbuzin", terms: ["넘버즈인", "numbuzin", "no.\u00a0", "number\u00a0"] },
  { id: "mediheal", terms: ["메디힐", "mediheal"] },
  { id: "innisfree", terms: ["이니스프리", "innisfree"] },
  { id: "laneige", terms: ["라네즈", "laneige"] },
  { id: "sulwhasoo", terms: ["설화수", "sulwhasoo"] },
  { id: "hera", terms: ["헤라", "hera"] },
  { id: "etude", terms: ["에뛰드", "etude", "etude house"] },
  { id: "clio", terms: ["클리오", "clio"] },
  { id: "peripera", terms: ["페리페라", "peripera"] },
  { id: "romand", terms: ["롬앤", "romand", "rom&nd", "romand\u00a0"] },
  { id: "threece", terms: ["3ce", "threece"] },
  { id: "manyo", terms: ["마녀공장", "manyo", "ma:nyo", "manyo factory"] },
  { id: "cnp", terms: ["cnp", "CNP", "cnp laboratory", "cnp lab", "차앤박"] },
  { id: "skii", terms: ["sk-ii", "skii", "SK-II"] },
];

function normSearchTerm(term: string): string {
  return String(term || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

const BEAUTY_ALIAS_LOOKUP: Map<string, string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const g of BEAUTY_BILINGUAL_ALIASES) {
    const uniq = Array.from(new Set((g.terms || []).map(normSearchTerm).filter(Boolean)));
    if (!uniq.length) continue;
    for (const t of uniq) {
      // If duplicates collide, prefer the larger group (more variants).
      const prev = m.get(t);
      if (!prev || prev.length < uniq.length) m.set(t, uniq);
    }
  }
  return m;
})();

function tokenizeQuery(q: string): string[] {
  const raw = String(q || "").trim();
  if (!raw) return [];
  // Keep both whitespace and punctuation splitting.
  const parts = raw
    .split(/[\s,|\/]+/g)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts;
}

export function expandBeautySearchTerms(query: string, opts?: { maxExpanded?: number }): string[] {
  const q = String(query || "").trim();
  if (!q) return [];

  const maxExpanded = Math.max(10, Math.min(500, opts?.maxExpanded ?? 120));

  const qNorm = normSearchTerm(q);
  const tokens = tokenizeQuery(q).map(normSearchTerm).filter(Boolean);

  const out = new Set<string>();
  // Always keep tokens + full query.
  out.add(qNorm);
  for (const t of tokens) out.add(t);

  // Exact-token alias expansion.
  for (const t of [qNorm, ...tokens]) {
    const ali = BEAUTY_ALIAS_LOOKUP.get(t);
    if (!ali) continue;
    for (const a of ali) out.add(a);
  }

  // Substring expansion (handles concatenated queries like "레티놀세럼")
  if (qNorm.length >= 2) {
    for (const g of BEAUTY_BILINGUAL_ALIASES) {
      const terms = (g.terms || []).map(normSearchTerm).filter(Boolean);
      if (!terms.length) continue;
      let hit = false;
      for (const t of terms) {
        if (t.length < 3) continue;
        if (qNorm.includes(t)) {
          hit = true;
          break;
        }
      }
      if (hit) {
        for (const t of terms) out.add(t);
      }
      if (out.size >= maxExpanded) break;
    }
  }

  // Emit most-informative tokens first (longer first) and cap.
  return Array.from(out)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .slice(0, maxExpanded);
}