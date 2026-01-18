
// --- host normalize (www -> root) + API hostname fix ---
const normalizeHost = (h: string) => (h || "").replace(/^www\./i, "");
const SITE_HOST = typeof window !== "undefined" ? normalizeHost(window.location.hostname) : "";
const API_HOST = SITE_HOST ? ("api." + SITE_HOST) : "api.cosautohub.shop";
// -------------------------------------------------------

const API_BASE = `https://${API_HOST}/api`;

type Json = any;

async function request(path: string, opts: RequestInit & { token?: string; adminToken?: string } = {}): Promise<Json> {
  const url = `${API_BASE}${path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers as any)
  };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  if (opts.adminToken) {
    headers['x-admin-token'] = opts.adminToken;
  }

  const res = await fetch(url, {
    ...opts,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message = (data && (data.error || data.message)) ? (data.error || data.message) : `HTTP ${res.status}`;
    throw new Error(message);
  }

  return data;
}

export type User = {
  id: string;
  email: string;
  name?: string;
  onboardingComplete: boolean;
};

export type Profile = {
  brandName?: string | null;
  keywords?: string[];
  category?: string[];
  targetIssues?: string[];
  targetAudience?: string | null;
  snsLinks?: { type: string; url: string }[];

  productName?: string | null;
  productCategory?: string | null;
  productIngredients?: string | null;
  productFeatures?: string | null;

  salesChannels?: string[];
  referenceBrand?: string | null;
  referenceBrandLink?: string | null;

  goals?: string[];
  customGoal?: string | null;
};

export type FeedItem = {
  id: string;
  uid: string;
  userId?: string | null;
  collectionId?: string | null;
  collection?: { id: string; name: string } | null;
  source: string;
  title: string;
  summary?: string | null;
  url?: string | null;
  query?: string | null;
  publishedAt?: string | null;
  collectedAt?: string | null;
  keywords?: ContentKeyword[];
};

export type ContentKeyword = {
  keyword: string;
  category: string;
  type: string;
  weight: number;
};

export type FeedItemDetail = FeedItem & {
  contentText?: string | null;
  keywords?: ContentKeyword[];
};

export type FeedResponse = {
  page: number;
  limit: number;
  total: number;
  items: FeedItem[];
};

export type TrendKeyword = {
  keyword: string;
  weight: number;
  category: string;
};

export type Trend = {
  trendKey: string;
  score: number;
  windowStart: string;
  windowEnd: string;
  sourcesBreakdown: Record<string, number>;
  keywords: TrendKeyword[];
};

export type TrendsResponse = {
  ok: boolean;
  windowStart: string;
  windowEnd: string;
  items: Trend[];
};

// ---- Trend Ranking (STEP03+) ----
export type TrendRankingRow = {
  rank: number;
  keyword: string;
  baseCount: number;
  compareCount: number;
  surgeIndex: number;
  sources: Record<string, number>;
  topContexts: Array<{ title: string; url: string; source: string }>;
};

export type TrendRankingResponse = {
  baseDays: number;
  compareDays: number;
  platforms: string[];
  rows: TrendRankingRow[];
};

export type CollectorRun = {
  id: string;
  type: 'GLOBAL' | 'PERSONAL' | 'CUSTOM';
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  startedAt: string;
  finishedAt?: string | null;
  userId?: string | null;
  collectionId?: string | null;
  collection?: { id: string; name: string } | null;
  meta?: any;
  outputDir?: string | null;
};


export type SearchRun = {
  id: string;
  query: string;
  sources?: any;
  status: string;
  inserted: number;
  error?: string | null;
  createdAt: string;
};

export type UserCollection = {
  id: string;
  name: string;
  queries: string[];
  sources: string[];
  targetCount: number;
  enabled: boolean;
  itemsCount?: number;
  lastRun?: CollectorRun | null;
  createdAt: string;
  updatedAt: string;
};

// ---- Item analysis (아이템 분석) ----
export type ItemImageInput = {
  mimeType: string;
  dataBase64: string;
  name?: string | null;
};

export type ItemAnalyzeRequest = {
  productName: string;
  category?: string | null;
  ingredientsOrFeaturesText?: string | null;
  targetCustomer?: string | null;
  imageUrls?: string[] | null;
  // (MVP+) Image upload 지원: base64 inline 데이터 (최대 6장 권장)
  images?: ItemImageInput[] | null;
};

export type ItemAnalysisResponseV1 = {
  version: 'item_analysis.v1';
  scores: {
    uspClarity: number;
    detailPageFlow: number;
    promoToneMatch: number;
  };
  expectedUsp: {
    full: string;
    highlight: string;
  };
  analysisBullets: Array<{ severity: 'red' | 'yellow' | 'green'; text: string }>;
  nextQuestions: string[];
  meta: {
    trendContextUsed: boolean;
    inputHash: string;
    model: string;
    promptVersion: string;
  };
};

export type ItemAnalysisResponseV2 = {
  version: 'item_analysis.v2';
  scores: {
    uspClarity: number;
    detailPageFlow: number;
    promoToneMatch: number;
  };
  expectedUsp: {
    full: string;
    highlight: string;
  };
  uspFramework: {
    target: string;
    problem: string;
    solution: string;
    proof: string;
  };
  uspVariants: Array<{ angle: string; full: string; highlight: string }>;
  detailPageFlow: string[];
  promoTone: {
    recommendedTone: string;
    reason: string;
    keywords: string[];
    sampleCopies: string[];
    do: string[];
    dont: string[];
  };
  imageInsights?: {
    summary: string;
    detectedText: string[];
    detectedBadges: string[];
    packagingTone: string;
    confidence: number;
  } | null;
  analysisBullets: Array<{ severity: 'red' | 'yellow' | 'green'; text: string }>;
  nextQuestions: string[];
  meta: {
    trendContextUsed: boolean;
    inputHash: string;
    model: string;
    promptVersion: string;
  };
};

export type ItemAnalysisResponse = ItemAnalysisResponseV1 | ItemAnalysisResponseV2;

export type ItemAnalysisHistoryPreview = {
  id: string;
  createdAt: string;
  inputHash: string;
  productName: string;
  category: string | null;
  hasImages: boolean;
  imagesCount: number;
};

export type ItemAnalysisHistoryItem = {
  id: string;
  createdAt: string;
  input: ItemAnalyzeRequest | null;
  result: ItemAnalysisResponse;
};

export async function listItemAnalysisHistory(token: string, limit: number = 20): Promise<{ items: ItemAnalysisHistoryPreview[] }> {
  const qs = new URLSearchParams();
  qs.set('limit', String(limit));
  return await request(`/items/history?${qs.toString()}`, { method: 'GET', token });
}

export async function getLatestItemAnalysis(token: string): Promise<{ item: ItemAnalysisHistoryItem | null }> {
  return await request('/items/history/latest', { method: 'GET', token });
}

export async function getItemAnalysisById(token: string, id: string): Promise<{ item: ItemAnalysisHistoryItem }>{
  return await request(`/items/history/${encodeURIComponent(id)}`, { method: 'GET', token });
}


// ---- Detail page analysis (상세페이지 분석) ----
export type DetailAnalyzeRequest = {
  text: string;
  imageUrls?: string[] | null;
  images?: ItemImageInput[] | null;
};

export type DetailAnalysisResponse = {
  version: 'detail_analysis.v1';
  copy: {
    problem: { severity: 'red' | 'yellow' | 'green'; title: string; description: string };
    solution: { title: string; description: string; example: string; alternatives: string[] };
  };
  image: { severity: 'red' | 'yellow' | 'green'; title: string; description: string; moodTags: string[] };
  nextQuestions: string[];
  meta: { inputHash: string; model: string; promptVersion: string };
};

export async function analyzeDetailPage(token: string, payload: DetailAnalyzeRequest): Promise<DetailAnalysisResponse> {
  return await request('/detail/analyze', { method: 'POST', token, body: JSON.stringify(payload) });
}

export async function register(email: string, password: string, name?: string) {
  return await request('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, name })
  });
}

export async function login(email: string, password: string) {
  return await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
}

export async function me(token: string): Promise<{ user: User; profile: any }> {
  return await request('/auth/me', { method: 'GET', token });
}

export async function updateProfile(token: string, profile: Profile) {
  return await request('/profile/me', {
    method: 'PUT',
    token,
    body: JSON.stringify(profile)
  });
}

// ---- Trends (STEP04) ----
export async function getTrends(
  token: string,
  opts: { days?: number; limit?: number } = {}
): Promise<TrendsResponse> {
  const qs = new URLSearchParams();
  if (opts.days) qs.set('days', String(opts.days));
  if (opts.limit) qs.set('limit', String(opts.limit));
  const q = qs.toString();
  return await request(`/trends${q ? `?${q}` : ''}`, { method: 'GET', token });
}

export async function getTrendRanking(
  token: string,
  opts: {
    platforms?: string[];
    baseDays?: number;
    compareDays?: number;
    q?: string;
    limit?: number;
    country?: string;
  } = {}
): Promise<TrendRankingResponse> {
  const qs = new URLSearchParams();
  if (opts.country) qs.set('country', String(opts.country));
  if (opts.platforms && opts.platforms.length) qs.set('platforms', opts.platforms.join(','));
  if (typeof opts.baseDays === 'number') qs.set('baseDays', String(opts.baseDays));
  if (typeof opts.compareDays === 'number') qs.set('compareDays', String(opts.compareDays));
  if (opts.q) qs.set('q', String(opts.q));
  if (typeof opts.limit === 'number') qs.set('limit', String(opts.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return await request(`/trends/ranking${suffix}`, { method: 'GET', token });
}

export async function getGlobalFeed(
  token: string,
  page = 1,
  limit = 50,
  opts: { keywordCategory?: string } = {}
): Promise<FeedResponse> {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (opts.keywordCategory) qs.set('keywordCategory', opts.keywordCategory);
  return await request(`/feed/global?${qs.toString()}`, { method: 'GET', token });
}

export async function getPersonalFeed(
  token: string,
  page = 1,
  limit = 10,
  collectionId?: string,
  opts: { keywordCategory?: string } = {}
): Promise<FeedResponse> {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (collectionId) qs.set('collectionId', collectionId);
  if (opts.keywordCategory) qs.set('keywordCategory', opts.keywordCategory);
  return await request(`/feed/personal?${qs.toString()}`, { method: 'GET', token });
}

export async function getFeedItemDetail(token: string, id: string): Promise<FeedItemDetail> {
  return await request(`/feed/item/${encodeURIComponent(id)}`, { method: 'GET', token });
}

// ---- Collections (user custom collectors) ----
export async function listCollections(token: string): Promise<{ items: UserCollection[] }> {
  return await request('/collections', { method: 'GET', token });
}

export async function createCollection(
  token: string,
  payload: { name: string; queries: string[]; sources?: string[]; targetCount?: number; enabled?: boolean }
): Promise<{ item: UserCollection }> {
  return await request('/collections', { method: 'POST', token, body: JSON.stringify(payload) });
}

export async function updateCollection(
  token: string,
  id: string,
  payload: Partial<{ name: string; queries: string[]; sources: string[]; targetCount: number; enabled: boolean }>
): Promise<{ item: UserCollection }> {
  return await request(`/collections/${id}`, { method: 'PUT', token, body: JSON.stringify(payload) });
}

export async function deleteCollection(token: string, id: string): Promise<{ ok: boolean }> {
  return await request(`/collections/${id}`, { method: 'DELETE', token });
}

export async function runCollection(token: string, id: string): Promise<{ ok: boolean; queued: boolean; runId: string }> {
  return await request(`/collections/${id}/run`, { method: 'POST', token });
}

// ---- Collector runs ----
export async function listRuns(token: string, opts: { type?: 'GLOBAL' | 'PERSONAL' | 'CUSTOM'; page?: number; limit?: number } = {}) {
  const qs = new URLSearchParams();
  if (opts.type) qs.set('type', opts.type);
  if (opts.page) qs.set('page', String(opts.page));
  if (opts.limit) qs.set('limit', String(opts.limit));
  return await request(`/runs?${qs.toString()}`, { method: 'GET', token });
}

export async function getRun(token: string, runId: string): Promise<{ run: CollectorRun }> {
  return await request(`/runs/${runId}`, { method: 'GET', token });
}

export async function analyzeItem(token: string, payload: ItemAnalyzeRequest): Promise<ItemAnalysisResponse> {
  return await request('/items/analyze', { method: 'POST', token, body: JSON.stringify(payload) });
}



// ---- Ad-hoc user search (stored to DB) ----
export async function runSearch(
  token: string,
  payload: { query: string; sources?: string[]; targetCount?: number }
): Promise<{ ok: boolean; searchRunId: string; inserted: number }> {
  return await request("/search/run", { method: "POST", token, body: JSON.stringify(payload) });
}

export async function listSearchHistory(token: string): Promise<{ items: SearchRun[] }> {
  return await request("/search/history", { method: "GET", token });
}

export async function getSearchItems(token: string, searchRunId: string): Promise<{ run: any; items: FeedItem[] }> {
  return await request(`/search/${searchRunId}/items`, { method: "GET", token });
}

// ---- User-triggered personal collect ----
export async function runPersonalCollect(token: string): Promise<{ ok: boolean; queued: boolean; runId?: string }> {
  return await request('/collect/personal', { method: 'POST', token });
}

// ---- Insights / dashboard ----
export type OverviewResponse = {
  ok: boolean;
  counts: {
    globalTotal: number;
    personalTotal: number;
    customTotal: number;
    collectionsCount: number;
    enabledCollectionsCount: number;
    globalLast7: number;
    personalLast7: number;
  };
  lastRuns: {
    global: CollectorRun | null;
    personal: CollectorRun | null;
    custom: CollectorRun | null;
  };
  timeseries: {
    globalBySourceSeries: Array<{ date: string; name: string; news: number; blog: number; shop: number }>;
    globalVsPersonalSeries: Array<{ date: string; name: string; global: number; personal: number }>;
  };
  scores: {
    totalScore: number;
    dimensions: Array<{ name: string; score: number; status: 'good' | 'warning' | 'bad' | 'critical'; description: string }>;
    urgent: { dimension: string; message: string };
  };
  actions: Array<{
    id: number;
    title: string;
    reason: { stat: string; description: string };
    impact: string;
    guides: string[];
  }>;
};

export async function getOverview(token: string): Promise<OverviewResponse> {
  return await request('/insights/overview', { method: 'GET', token });
}

// ---- Admin operations (optional) ----
export async function adminCollectGlobal(adminToken: string): Promise<any> {
  return await request('/admin/collect/global', { method: 'POST', adminToken });
}

export async function adminCollectCustomAll(adminToken: string): Promise<any> {
  return await request('/admin/collect/custom/all', { method: 'POST', adminToken });
}

export async function adminExportSnapshot(adminToken: string): Promise<any> {
  return await request('/admin/snapshots/export', { method: 'POST', adminToken });
}

// ---- Influencers (STEP05) ----
export type InfluencerRankItem = {
  id: string;
  platform: string;
  handle: string;
  displayName: string | null;
  url: string | null;
  followerCount: number | null;
  avatarUrl: string | null;
  postsCount: number;
  // Extended optional fields (server may or may not provide)
  viewCount?: number | null;
  videoCount?: number | null;
  recentMentions?: number;
  compareMentions?: number;
  topKeywords?: string[];
  evidence?: Array<{
    title: string;
    source: string;
    url: string | null;
    viewCount?: number | null;
    likeCount?: number | null;
    commentCount?: number | null;
  }>;
  reach: {
    d1: number | null;
    d3: number | null;
    d7: number | null;
  };
  trending?: boolean;
  updatedAt?: string;
};

export type InfluencersResponse = {
  computedAt: string;
  limit: number;
  total: number;
  items: InfluencerRankItem[];
  method?: { reachApprox?: string };
};

export type InfluencerDetailItem = {
  id: string;
  uid: string;
  source: string;
  title: string;
  summary: string | null;
  url: string | null;
  query: string | null;
  publishedAt: string;
  collectedAt: string;
  viewCount: number | null;
  role: string | null;
  keywords?: Array<{ keyword: string; category: string; type: string; weight: number }>;
};

export type InfluencerDetailResponse = {
  influencer: {
    id: string;
    platform: string;
    handle: string;
    displayName: string | null;
    url: string | null;
    followerCount: number | null;
    avatarUrl: string | null;
    createdAt: string;
    updatedAt: string;
  };
  stats: {
    postsCount: number;
    reach: { d1: number | null; d3: number | null; d7: number | null };
    method?: { reachApprox?: string };
  };
  items: InfluencerDetailItem[];
};

export async function getInfluencers(
  token: string,
  params?: { limit?: number; platform?: string; platforms?: string[]; baseDays?: number; compareDays?: number }
): Promise<InfluencersResponse> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.platform) qs.set('platform', String(params.platform));
  if (params?.platforms && params.platforms.length) qs.set('platforms', params.platforms.join(','));
  if (typeof params?.baseDays === 'number') qs.set('baseDays', String(params.baseDays));
  if (typeof params?.compareDays === 'number') qs.set('compareDays', String(params.compareDays));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return await request(`/influencers${suffix}`, { method: 'GET', token });
}

export async function getInfluencerDetail(
  token: string,
  id: string,
  params?: { limit?: number }
): Promise<InfluencerDetailResponse> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return await request(`/influencers/${id}${suffix}`, { method: 'GET', token });
}

// ---- Promo posts (STEP08) ----

export type PromoPlatform = 'instagram' | 'x' | 'youtube' | 'blog' | 'other' | 'all' | 'twitter';

export type PromoPost = {
  id: string;
  userId: string;
  source: 'MANUAL' | 'SYNC';
  platform: 'INSTAGRAM' | 'X' | 'YOUTUBE' | 'BLOG' | 'OTHER';
  postedAt?: string | null;
  url?: string | null;
  externalId?: string | null;
  contentText: string;
  hashtags?: string[] | null;
  imageUrls?: string[] | null;
  metrics?: { views?: number; likes?: number; comments?: number } | null;
  createdAt: string;
  updatedAt: string;
};

export type PromoAnalysisResponse = {
  version: 'promo_analysis.v1';
  scope: 'SINGLE' | 'ALL';
  emphasisTags: string[];
  consistency: {
    severity: 'red' | 'yellow' | 'green';
    detailCore: string;
    snsCore: string;
    issueCode: 'M0' | 'M1' | 'M2' | 'M3';
    description: string;
  };
  recommend: {
    guide: string;
    copy: string;
    alternatives: string[];
  };
  meta: {
    inputHash: string;
    model: string;
    promptVersion: string;
    detailAnchorSource: 'item' | 'detail' | 'profile' | 'default';
    detailAnchorQuality: 'high' | 'medium' | 'low';
    postCount?: number;
    analyzedCount?: number;
  };
};

export async function listPromoPosts(
  token: string,
  opts: { platform?: PromoPlatform } = {}
): Promise<{ items: PromoPost[] }> {
  const qs = new URLSearchParams();
  if (opts.platform) qs.set('platform', String(opts.platform));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return await request(`/promo/posts${suffix}`, { method: 'GET', token });
}

export async function createPromoPost(
  token: string,
  payload: {
    platform: PromoPlatform;
    postedAt?: string | null;
    url?: string | null;
    contentText: string;
    hashtags?: string[] | null;
    imageUrls?: string[] | null;
    metrics?: { views?: number; likes?: number; comments?: number } | null;
    analyze?: boolean;
  }
): Promise<{ post: PromoPost; analysis?: PromoAnalysisResponse }> {
  return await request('/promo/posts', { method: 'POST', token, body: JSON.stringify(payload) });
}

export async function updatePromoPost(
  token: string,
  id: string,
  payload: Partial<{
    platform: PromoPlatform;
    postedAt: string | null;
    url: string | null;
    contentText: string;
    hashtags: string[] | null;
    imageUrls: string[] | null;
    metrics: { views?: number; likes?: number; comments?: number } | null;
  }>
): Promise<{ post: PromoPost }> {
  return await request(`/promo/posts/${id}`, { method: 'PUT', token, body: JSON.stringify(payload) });
}

export async function deletePromoPost(token: string, id: string): Promise<{ ok: boolean }> {
  return await request(`/promo/posts/${id}`, { method: 'DELETE', token });
}

export async function analyzePromoPostById(token: string, id: string): Promise<PromoAnalysisResponse> {
  return await request(`/promo/posts/${id}/analyze`, { method: 'POST', token });
}

export async function getLatestPromoPostAnalysisById(
  token: string,
  id: string
): Promise<{ analysis: PromoAnalysisResponse | null }> {
  return await request(`/promo/posts/${id}/analysis/latest`, { method: 'GET', token });
}

export async function getPromoAggregateAnalysis(
  token: string,
  opts: { platform?: PromoPlatform } = {}
): Promise<PromoAnalysisResponse> {
  const qs = new URLSearchParams();
  if (opts.platform) qs.set('platform', String(opts.platform));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return await request(`/promo/analysis/aggregate${suffix}`, { method: 'GET', token });
}

// ---------------------------------------------------------------------------
// Home (designer dashboard)
// ---------------------------------------------------------------------------

export type HomeOverviewResponse = {
  ok: boolean;
  updatedAt: string;
  keyActions: Array<{
    id: number;
    title: string;
    reason: { stat: string; description: string };
    impact: string;
    guides: string[];
    link?: { label: string; to: string };
  }>;
  salesSeries: Array<{ dateKey: string; name: string; smartStore: number; ownMall: number; coupang: number }>;
  snsSeries: Array<{ dateKey: string; name: string; likes: number; comments: number }>;
  diagnosis: {
    total: number;
    productMessage: number;
    detailPage: number;
    promoStrategy: number;
    customerReaction: number;
    weak: 'productMessage' | 'detailPage' | 'promoStrategy' | 'customerReaction';
    urgent: { title: string; message: string };
    meta: { inputHash: string; model: string; promptVersion: string; cached: boolean };
  };
};

export async function getHomeOverview(token: string, opts: { force?: boolean } = {}): Promise<HomeOverviewResponse> {
  const qs = new URLSearchParams();
  if (opts.force) qs.set('force', '1');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return await request(`/home/overview${suffix}`, { method: 'GET', token });
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

export type SalesOverviewResponse = {
  ok: boolean;
  updatedAt: string;
  today: {
    dateKey: string;
    totalOrders: number;
    delta: number;
    byChannel: { SMARTSTORE: number; OWN_MALL: number; COUPANG: number };
  };
  series: Array<{ dateKey: string; name: string; smartStore: number; ownMall: number; coupang: number }>;
};

export async function getSalesOverview(token: string, opts: { days?: number } = {}): Promise<SalesOverviewResponse> {
  const qs = new URLSearchParams();
  if (opts.days) qs.set('days', String(opts.days));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return await request(`/sales/overview${suffix}`, { method: 'GET', token });
}

export async function upsertSalesDaily(
  token: string,
  payload: {
    dateKey: string;
    values: { SMARTSTORE?: number; OWN_MALL?: number; COUPANG?: number; OTHER?: number };
  }
): Promise<{ ok: boolean; updatedAt: string }> {
  return await request('/sales/daily', { method: 'POST', token, body: JSON.stringify(payload) });
}

export type SalesDesignPlanResponse = {
  ok: boolean;
  plan: Array<{
    page: string;
    section: string;
    keywords: string[];
    copy: string;
    why: string;
  }>;
  recommendedCopy: { top: string; alt: string };
  sources: { itemAnalysisId: string | null; detailAnalysisId: string | null; promoAggregateHash: string | null };
};

export async function getSalesDesignPlan(token: string): Promise<SalesDesignPlanResponse> {
  return await request('/sales/design-plan', { method: 'GET', token });
}
