export type PlatformOption = {
  value: string;
  label: string;
  shortLabel?: string;
};

// NOTE: UI "플랫폼 선택 (n/12)" 요구사항에 맞춰 12개 고정 옵션을 유지합니다.
// - 실제 데이터는 Google CSE 결과에서 INSTAGRAM/X/THREADS 등이 섞여 들어올 수 있습니다.
// - NAVER_BLOG는 UI에서 "블로그"로 표기합니다.
export const PLATFORM_OPTIONS_12: PlatformOption[] = [
  { value: 'NAVER_NEWS', label: '뉴스', shortLabel: 'NEWS' },
  { value: 'NAVER_BLOG', label: '블로그', shortLabel: 'BLOG' },
  { value: 'NAVER_SHOP', label: '쇼핑', shortLabel: 'SHOP' },
  { value: 'NAVER_CAFE', label: '카페', shortLabel: 'CAFE' },
  { value: 'NAVER_KIN', label: '지식인', shortLabel: 'KIN' },
  { value: 'NAVER_WEBKR', label: '웹문서', shortLabel: 'WEB' },
  { value: 'GOOGLE_CSE', label: '구글검색', shortLabel: 'CSE' },
  { value: 'GOOGLE_KG', label: '구글KG', shortLabel: 'KG' },
  { value: 'YOUTUBE', label: '유튜브', shortLabel: 'YT' },
  { value: 'INSTAGRAM', label: '인스타', shortLabel: 'IG' },
  { value: 'X', label: 'X', shortLabel: 'X' },
  { value: 'THREADS', label: 'Threads', shortLabel: 'TH' },
];

export function toUpper(v: string | null | undefined): string {
  return String(v || '').trim().toUpperCase();
}

export function platformLabel(value: string | null | undefined): string {
  const v = toUpper(value);
  const hit = PLATFORM_OPTIONS_12.find((o) => o.value === v);
  return hit?.label || (v ? v : '기타');
}

export function platformShortLabel(value: string | null | undefined): string {
  const v = toUpper(value);
  const hit = PLATFORM_OPTIONS_12.find((o) => o.value === v);
  return hit?.shortLabel || (v ? v.slice(0, 6) : '—');
}

export function isNews(value: string | null | undefined): boolean {
  const v = toUpper(value);
  return v.includes('NEWS');
}

// Defaults
export const DEFAULT_TREND_PLATFORMS = ['YOUTUBE', 'NAVER_BLOG', 'INSTAGRAM'];
export const DEFAULT_INFLUENCER_PLATFORMS = ['YOUTUBE', 'NAVER_BLOG', 'INSTAGRAM'];

// Influencer page policy (allowlist-based; easy to extend later)
export const INFLUENCER_PLATFORM_ALLOWLIST = new Set<string>([
  'YOUTUBE',
  'NAVER_BLOG',
  'BLOG',
  'INSTAGRAM',
  'X',
  // future: 'THREADS'
]);
