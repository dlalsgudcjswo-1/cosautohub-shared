import dotenv from "dotenv";

dotenv.config();

function requireEnv(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") {
    throw new Error(`Missing required env: ${name}`);
  }
  return v;
}

function parseIntEnv(name: string, fallback: number, opts?: { min?: number; max?: number }): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === "" ? fallback : parseInt(String(raw), 10);
  const v = Number.isFinite(n) ? n : fallback;
  const min = opts?.min ?? Number.NEGATIVE_INFINITY;
  const max = opts?.max ?? Number.POSITIVE_INFINITY;
  return Math.max(min, Math.min(max, v));
}

function parseFloatEnv(name: string, fallback: number, opts?: { min?: number; max?: number }): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === "" ? fallback : parseFloat(String(raw));
  const v = Number.isFinite(n) ? n : fallback;
  const min = opts?.min ?? Number.NEGATIVE_INFINITY;
  const max = opts?.max ?? Number.POSITIVE_INFINITY;
  return Math.max(min, Math.min(max, v));
}

export const config = {
  port: parseInt(process.env.API_PORT || process.env.PORT || "8080", 10),
  authSecret: requireEnv("AUTH_SECRET"),
  adminToken: process.env.ADMIN_TOKEN || process.env.OPS_ADMIN_TOKEN || "",
  webOrigin: process.env.WEB_ORIGIN || "http://localhost:5173",
  pythonBin: process.env.COLLECTORS_PYTHON_BIN || process.env.PYTHON_BIN || "python3",
  timezone: process.env.TZ || "Asia/Seoul",
  bootstrapCollectOnStart: (process.env.BOOTSTRAP_COLLECT_ON_START || "false").toLowerCase() === "true",
  // Prisma uses DATABASE_URL directly from process.env.
  databaseUrl: requireEnv("DATABASE_URL"),

  // Gemini (Google Generative Language API)
  // NOTE: GEMINI_API_KEY can be left empty in local dev; the item analysis endpoint
  // will fall back to deterministic heuristics when the key is missing.
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  geminiApiBase: process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com",
  geminiTimeoutMs: parseIntEnv("GEMINI_TIMEOUT_MS", 10_000, { min: 1000, max: 60_000 }),
  geminiMaxRepairAttempts: parseIntEnv("GEMINI_MAX_REPAIR_ATTEMPTS", 2, { min: 0, max: 5 }),
  geminiTemperature: parseFloatEnv("GEMINI_TEMPERATURE", 0.4, { min: 0, max: 2 }),
  geminiTopP: parseFloatEnv("GEMINI_TOP_P", 0.95, { min: 0, max: 1 }),
  geminiMaxOutputTokens: parseIntEnv("GEMINI_MAX_OUTPUT_TOKENS", 1536, { min: 256, max: 8192 }),

  // Item analysis behavior
  itemAnalysisPromptVersion: process.env.ITEM_ANALYSIS_PROMPT_VERSION || "2026-01-15.2",
  // Detail page analysis behavior
  detailAnalysisPromptVersion: process.env.DETAIL_ANALYSIS_PROMPT_VERSION || "2026-01-15.1",
  // Promo post analysis behavior
  promoAnalysisPromptVersion: process.env.PROMO_ANALYSIS_PROMPT_VERSION || "2026-01-16.1",
  // Home marketing diagnosis behavior
  marketingDiagnosisPromptVersion: process.env.MARKETING_DIAG_PROMPT_VERSION || "2026-01-16.1",
  itemAnalysisTrendWindowDays: parseIntEnv("ITEM_ANALYSIS_TREND_WINDOW_DAYS", 90, { min: 7, max: 365 }),
  itemAnalysisTopTrendsLimit: parseIntEnv("ITEM_ANALYSIS_TOP_TRENDS_LIMIT", 20, { min: 5, max: 50 }),
};
