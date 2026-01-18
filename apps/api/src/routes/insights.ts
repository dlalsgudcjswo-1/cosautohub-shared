import { Router } from "express";
import { prisma } from "../prisma";
import { requireAuth, type AuthRequest } from "../middleware/auth";

const router = Router();

function dateKeyUTC(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function scoreStatus(score: number): "good" | "warning" | "bad" | "critical" {
  if (score >= 70) return "good";
  if (score >= 50) return "warning";
  if (score >= 30) return "bad";
  return "critical";
}

router.get("/overview", requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;

  const now = new Date();
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const days: string[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    days.push(dateKeyUTC(new Date(now.getTime() - i * 24 * 60 * 60 * 1000)));
  }

  const [
    globalTotal,
    personalTotal,
    customTotal,
    collectionsCount,
    enabledCollectionsCount,
    lastGlobalRun,
    lastPersonalRun,
    lastCustomRun,
    globalRecent,
    personalRecent,
  ] = await Promise.all([
    prisma.contentItem.count({ where: { userId: null } }),
    prisma.contentItem.count({ where: { userId: user.id, collectionId: null } }),
    prisma.contentItem.count({ where: { userId: user.id, collectionId: { not: null } } }),
    prisma.userCollection.count({ where: { userId: user.id } }),
    prisma.userCollection.count({ where: { userId: user.id, enabled: true } }),
    prisma.collectorRun.findFirst({
      where: { type: "GLOBAL" },
      orderBy: { startedAt: "desc" },
      select: { id: true, type: true, status: true, startedAt: true, finishedAt: true, meta: true },
    }),
    prisma.collectorRun.findFirst({
      where: { type: "PERSONAL", userId: user.id },
      orderBy: { startedAt: "desc" },
      select: { id: true, type: true, status: true, startedAt: true, finishedAt: true, meta: true },
    }),
    prisma.collectorRun.findFirst({
      where: { type: "CUSTOM", userId: user.id },
      orderBy: { startedAt: "desc" },
      include: { collection: { select: { id: true, name: true } } },
    }),
    prisma.contentItem.findMany({
      where: { userId: null, collectedAt: { gte: since } },
      select: { collectedAt: true, source: true },
    }),
    prisma.contentItem.findMany({
      where: { userId: user.id, collectedAt: { gte: since } },
      select: { collectedAt: true },
    }),
  ]);

  // ---- Timeseries: global by source ----
  const byDay: Record<
    string,
    { news: number; blog: number; shop: number; total: number }
  > = Object.fromEntries(days.map((d) => [d, { news: 0, blog: 0, shop: 0, total: 0 }]));

  for (const it of globalRecent) {
    const k = dateKeyUTC(it.collectedAt);
    const bucket = byDay[k];
    if (!bucket) continue;

    bucket.total += 1;
    if (it.source === "NAVER_NEWS") bucket.news += 1;
    if (it.source === "NAVER_BLOG") bucket.blog += 1;
    if (it.source === "NAVER_SHOP") bucket.shop += 1;
  }

  const globalBySourceSeries = days.map((d) => ({
    date: d,
    name: d.slice(5), // MM-DD
    news: byDay[d].news,
    blog: byDay[d].blog,
    shop: byDay[d].shop,
  }));

  // ---- Timeseries: global vs personal ----
  const globalByDayTotal: Record<string, number> = Object.fromEntries(days.map((d) => [d, 0]));
  for (const it of globalRecent) {
    const k = dateKeyUTC(it.collectedAt);
    if (globalByDayTotal[k] !== undefined) globalByDayTotal[k] += 1;
  }

  const personalByDayTotal: Record<string, number> = Object.fromEntries(days.map((d) => [d, 0]));
  for (const it of personalRecent) {
    const k = dateKeyUTC(it.collectedAt);
    if (personalByDayTotal[k] !== undefined) personalByDayTotal[k] += 1;
  }

  const globalVsPersonalSeries = days.map((d) => ({
    date: d,
    name: d.slice(5),
    global: globalByDayTotal[d] ?? 0,
    personal: personalByDayTotal[d] ?? 0,
  }));

  const globalLast7 = Object.values(globalByDayTotal).reduce((a, b) => a + b, 0);
  const personalLast7 = Object.values(personalByDayTotal).reduce((a, b) => a + b, 0);

  // ---- Scores (data-driven, pipeline focused) ----
  const hoursSinceGlobal = lastGlobalRun?.finishedAt
    ? (now.getTime() - new Date(lastGlobalRun.finishedAt).getTime()) / (1000 * 60 * 60)
    : null;

  const freshnessScore = hoursSinceGlobal === null ? 0 : clamp(100 - Math.max(0, hoursSinceGlobal - 24) * 4, 0, 100);
  const globalVolumeScore = clamp((globalLast7 / 3500) * 100, 0, 100);
  const personalVolumeScore = clamp((personalLast7 / 70) * 100, 0, 100);
  const customConfigScore = enabledCollectionsCount >= 3 ? 100 : enabledCollectionsCount >= 1 ? 80 : 30;

  const dimensions = [
    {
      name: "데이터 신선도",
      score: Math.round(freshnessScore),
      description: hoursSinceGlobal === null ? "GLOBAL 수집 이력 없음" : `마지막 GLOBAL 수집 후 ${Math.round(hoursSinceGlobal)}시간`,
    },
    {
      name: "전체 수집량(7일)",
      score: Math.round(globalVolumeScore),
      description: `최근 7일 GLOBAL ${globalLast7}건`,
    },
    {
      name: "개인화 수집량(7일)",
      score: Math.round(personalVolumeScore),
      description: `최근 7일 PERSONAL/CUSTOM ${personalLast7}건`,
    },
    {
      name: "맞춤 수집 설정",
      score: Math.round(customConfigScore),
      description: `활성 설정 ${enabledCollectionsCount}개 / 전체 ${collectionsCount}개`,
    },
  ].map((d) => ({ ...d, status: scoreStatus(d.score) }));

  const totalScore = Math.round(dimensions.reduce((acc, d) => acc + d.score, 0) / dimensions.length);

  const weakest = dimensions.slice().sort((a, b) => a.score - b.score)[0];

  const urgent = {
    dimension: weakest.name,
    message:
      weakest.name === "데이터 신선도"
        ? "GLOBAL 수집이 오래되었습니다. 스케줄러/키를 점검하고 1회 수집을 실행하세요."
        : weakest.name === "전체 수집량(7일)"
          ? "GLOBAL 수집량이 낮습니다. API 키/쿼리/실행 로그를 확인하세요."
          : weakest.name === "개인화 수집량(7일)"
            ? "개인화 데이터가 부족합니다. 온보딩 키워드를 저장하고 개인화 수집을 실행하세요."
            : "맞춤 수집 설정이 없습니다. 수집 설정에서 키워드를 추가해보세요.",
  };

  // ---- Actions (3) ----
  const actions = [
    {
      id: 1,
      title: globalTotal === 0 ? "전체 트렌드 수집을 1회 실행하세요" : "GLOBAL 수집 주기를 점검하세요",
      reason: {
        stat: globalTotal === 0 ? "GLOBAL 데이터 0건" : `최근 7일 GLOBAL ${globalLast7}건`,
        description:
          globalTotal === 0
            ? "현재 DB에 전체 트렌드 데이터가 없어 화면에 표시할 수 없습니다. 스케줄러(01:00) 또는 수동 실행으로 최초 데이터를 생성하세요."
            : "수집량/신선도가 기대치보다 낮다면 API 키(네이버) 및 실행 로그를 확인해야 합니다.",
      },
      impact: "전체 트렌드 피드 활성화 및 차트 데이터 정상화",
      guides: [
        "(Docker) api 컨테이너 로그에서 collectors 에러(401/403/429)를 확인하세요.",
        "필요 시 /api/admin/collect/global 을 OPS_ADMIN_TOKEN으로 호출해 수동 실행하세요.",
        "수집 후 트렌드 탭에서 최신 50개가 노출되는지 확인하세요.",
      ],
    },
    {
      id: 2,
      title: personalTotal + customTotal === 0 ? "온보딩 정보를 저장하고 개인화 수집을 실행하세요" : "개인화 키워드를 확장하세요",
      reason: {
        stat: `개인화 데이터 ${personalTotal + customTotal}건`,
        description:
          personalTotal + customTotal === 0
            ? "개인화 피드는 온보딩(브랜드명/키워드/카테고리) 기반으로 생성됩니다. 온보딩 저장 후 자동 1회 수집되며, 필요 시 수동으로 재실행할 수 있습니다."
            : "개인화 데이터가 기대보다 적다면 키워드/카테고리를 추가하고 수동 수집을 실행해 보완하세요.",
      },
      impact: "내 맞춤 트렌드(최근 10개) 데이터 즉시 반영",
      guides: [
        "프로필/온보딩에서 브랜드명, 카테고리, 키워드를 저장하세요.",
        "수집 설정 탭에서 '개인화 수집 실행'을 눌러 즉시 갱신하세요.",
        "트렌드 탭에서 '내 맞춤 트렌드' 목록이 채워지는지 확인하세요.",
      ],
    },
    {
      id: 3,
      title: enabledCollectionsCount === 0 ? "맞춤 수집을 추가하세요" : "맞춤 수집을 운영 자동화하세요",
      reason: {
        stat: `활성 맞춤 설정 ${enabledCollectionsCount}개`,
        description:
          enabledCollectionsCount === 0
            ? "사용자 맞춤 수집 설정을 추가하면 특정 키워드/소스를 기준으로 데이터 수집을 실행할 수 있습니다."
            : "활성화된 맞춤 수집은 매일 03:00에 자동 실행됩니다. 필요 시 수동 실행으로 즉시 반영할 수 있습니다.",
      },
      impact: "사용자 맞춤형 수집 데이터가 개인화 피드에 반영",
      guides: [
        "수집 설정 탭에서 키워드(예: '장벽크림', '히알루론산')와 소스를 선택하세요.",
        "'수집 실행' 후 생성된 CUSTOM CollectorRun 상태를 확인하세요.",
        "트렌드 탭에서 컬렉션 이름 배지가 표시되는지 확인하세요.",
      ],
    },
  ];

  return res.json({
    ok: true,
    counts: {
      globalTotal,
      personalTotal,
      customTotal,
      collectionsCount,
      enabledCollectionsCount,
      globalLast7,
      personalLast7,
    },
    lastRuns: {
      global: lastGlobalRun,
      personal: lastPersonalRun,
      custom: lastCustomRun,
    },
    timeseries: {
      globalBySourceSeries,
      globalVsPersonalSeries,
    },
    scores: {
      totalScore,
      dimensions,
      urgent,
    },
    actions,
  });
});

export default router;
