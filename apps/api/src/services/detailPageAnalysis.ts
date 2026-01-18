import { z } from "zod";
import { prisma } from "../prisma";
import { sha1 } from "../utils/sha1";
import { config } from "../env";

// -----------------------------------------------------------------------------
// Detail page analysis (v1)
// - fixed UI schema for the web app (copy + image mood)
// - Gemini multimodal, but token-minimized: LLM outputs only small "issue codes" + short examples
// -----------------------------------------------------------------------------

export const VERSION = "detail_analysis.v1" as const;

export type DetailImageInput = {
  mimeType: string;
  dataBase64: string;
  name?: string | null;
};

export type DetailAnalyzeInput = {
  text: string;
  imageUrls?: string[] | null;
  images?: DetailImageInput[] | null;
};

export type DetailAnalysisResponse = {
  version: typeof VERSION;
  copy: {
    problem: { severity: "red" | "yellow" | "green"; title: string; description: string };
    solution: { title: string; description: string; example: string; alternatives: string[] };
  };
  image: {
    severity: "red" | "yellow" | "green";
    title: string;
    description: string;
    moodTags: string[];
  };
  nextQuestions: string[];
  meta: {
    inputHash: string;
    model: string;
    promptVersion: string;
  };
};

// --------------------
// LLM minimal schema
// --------------------

const LlmSevSchema = z.enum(["r", "y", "g"]);
const CopyIssueSchema = z.enum(["C1", "C2", "C3", "C4"]);
const CopyFixSchema = z.enum(["F1", "F2", "F3"]);
const ImageIssueSchema = z.enum(["I0", "I1", "I2", "I3"]);

const LlmOutputSchema = z
  .object({
    c: z
      .object({
        sev: LlmSevSchema,
        ic: CopyIssueSchema,
        fx: CopyFixSchema,
        ex: z.array(z.string().trim().min(1).max(60)).min(1).max(2),
      })
      .strict(),
    i: z
      .object({
        sev: LlmSevSchema,
        ic: ImageIssueSchema,
        tags: z.array(z.string().trim().min(1).max(16)).min(0).max(3),
        fx: z.array(z.string().trim().min(1).max(40)).min(0).max(2),
      })
      .strict(),
    q: z.array(z.string().trim().min(1).max(120)).min(0).max(2),
  })
  .strict();

type LlmOutput = z.infer<typeof LlmOutputSchema>;

// --------------------
// UI templates (server-side expansion)
// --------------------

const COPY_ISSUE_TEMPLATES: Record<z.infer<typeof CopyIssueSchema>, { title: string; description: string }> = {
  C1: {
    title: "고객의 공감을 얻기 어려워요",
    description:
      "첫 문장이 제품 소개로 시작하면 고객의 고민과 바로 연결되지 않아 3초 만에 이탈할 수 있어요. 먼저 ‘고객 상황/불편’에서 시작해 주세요.",
  },
  C2: {
    title: "혜택이 추상적으로 느껴져요",
    description:
      "‘촉촉해요/좋아요/순해요’ 같은 표현만 있으면 차별점이 흐려집니다. 구체적인 상황(언제/누구에게)과 결과(무엇이 달라지는지)를 명시해 주세요.",
  },
  C3: {
    title: "근거가 부족해 신뢰가 떨어져요",
    description:
      "효과 주장만 있고 수치/시험/인증/성분 근거가 부족하면 설득력이 약해져요. 가능한 범위에서 ‘근거 한 줄’을 추가해 주세요.",
  },
  C4: {
    title: "다음 행동을 유도하는 문장이 약해요",
    description:
      "고객이 무엇을 해야 하는지(구매/장바구니/혜택 확인)가 명확하지 않으면 전환이 떨어질 수 있어요. 마지막에 한 줄 CTA를 넣어 주세요.",
  },
};

const COPY_FIX_TEMPLATES: Record<z.infer<typeof CopyFixSchema>, { description: string }> = {
  F1: {
    description:
      "고객의 불편/의문을 찌르는 ‘질문형’ 문장으로 시작해 호기심을 만들고, 다음 문장에서 해결책을 제시하세요.",
  },
  F2: {
    description:
      "‘문제 → 해결 → 근거’ 3단 구조로 문단을 재배열하세요. 한 문장에 한 정보만 넣어 읽기 흐름을 단순하게 만듭니다.",
  },
  F3: {
    description:
      "Before/After 대비(사용 전/후) 또는 상황 대비(아침/저녁)를 써서 변화가 눈에 보이게 만들고, 마지막에 짧은 CTA로 마무리하세요.",
  },
};

const IMAGE_ISSUE_TEMPLATES: Record<z.infer<typeof ImageIssueSchema>, { title: string; description: string }> = {
  I0: {
    title: "수정할 내용이 없어요",
    description: "이미지 톤앤매너와 정보 밀도가 무난합니다. 현재 스타일을 유지해도 좋아요.",
  },
  I1: {
    title: "브랜드 무드와 이미지 톤이 어긋나요",
    description:
      "색감/질감/폰트 분위기가 브랜드 포지션과 다르면 신뢰가 떨어질 수 있어요. 대표 컬러와 폰트 톤을 통일해 주세요.",
  },
  I2: {
    title: "가독성이 낮아 핵심이 안 보여요",
    description:
      "대비(텍스트/배경), 폰트 크기, 줄간격이 부족하면 중요한 메시지가 묻혀요. ‘큰 제목 1개 + 짧은 포인트 2~3개’로 정리해 주세요.",
  },
  I3: {
    title: "정보가 과밀해 피로도가 높아요",
    description:
      "한 화면에 정보가 너무 많으면 읽는 사람이 지칩니다. 섹션을 쪼개고, 중복 문장을 줄여 ‘핵심 1개씩’ 전달하세요.",
  },
};

function trimOrEmpty(v: any): string {
  return String(v ?? "").trim();
}

function safeJsonExtract(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return s;

  const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch?.[1]) return fenceMatch[1].trim();

  const firstBrace = s.indexOf("{");
  const firstBracket = s.indexOf("[");
  let start = -1;
  if (firstBrace === -1) start = firstBracket;
  else if (firstBracket === -1) start = firstBrace;
  else start = Math.min(firstBrace, firstBracket);
  if (start === -1) return s;

  const lastBrace = s.lastIndexOf("}");
  const lastBracket = s.lastIndexOf("]");
  let end = -1;
  if (lastBrace === -1) end = lastBracket;
  else if (lastBracket === -1) end = lastBrace;
  else end = Math.max(lastBrace, lastBracket);
  if (end === -1 || end <= start) return s;

  return s.slice(start, end + 1).trim();
}

function zodErrorSummary(err: z.ZodError): string[] {
  const out: string[] = [];
  for (const issue of err.issues || []) {
    const path = issue.path?.length ? issue.path.join(".") : "(root)";
    out.push(`${path}: ${issue.message}`);
  }
  return out.slice(0, 12);
}

function normalizeGeminiModel(model: string): string {
  const m = trimOrEmpty(model);
  if (!m) return "gemini-2.5-flash";
  if (m.startsWith("models/")) return m;
  if (m.includes("/")) return m;
  return `models/${m}`;
}

async function geminiGenerateText(args: {
  prompt: string;
  images?: DetailImageInput[];
  maxOutputTokens?: number;
}): Promise<string> {
  const apiKey = config.geminiApiKey;
  const base = trimOrEmpty(config.geminiApiBase) || "https://generativelanguage.googleapis.com";
  const model = normalizeGeminiModel(config.geminiModel);

  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");

  const url = `${base.replace(/\/$/, "")}/v1beta/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.geminiTimeoutMs);

  const parts: any[] = [{ text: args.prompt }];
  for (const img of args.images || []) {
    const mimeType = trimOrEmpty(img.mimeType);
    const dataBase64 = trimOrEmpty(img.dataBase64);
    if (!mimeType.startsWith("image/") || !dataBase64) continue;
    parts.push({
      inline_data: {
        mime_type: mimeType,
        data: dataBase64,
      },
    });
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.25,
          topP: 0.95,
          maxOutputTokens: Math.max(128, Math.min(1024, args.maxOutputTokens ?? 512)),
        },
      }),
    });

    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `Gemini HTTP ${res.status}`;
      throw new Error(msg);
    }

    const outParts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(outParts) && outParts.length) {
      return outParts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("").trim();
    }

    const text = data?.candidates?.[0]?.output || data?.text;
    if (typeof text === "string" && text.trim()) return text.trim();

    throw new Error("Gemini returned empty output");
  } finally {
    clearTimeout(timeout);
  }
}

function mapSev(sev: "r" | "y" | "g"): "red" | "yellow" | "green" {
  if (sev === "g") return "green";
  if (sev === "y") return "yellow";
  return "red";
}

function uniqKeepOrder<T>(arr: T[]): T[] {
  const seen = new Set<any>();
  const out: T[] = [];
  for (const x of arr || []) {
    const k = typeof x === "string" ? x : JSON.stringify(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

function condenseDetailText(text: string): { condensedText: string; firstLine: string } {
  const raw = trimOrEmpty(text);
  if (!raw) {
    return { condensedText: "", firstLine: "" };
  }

  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const firstLine = lines[0] || "";

  const head = normalized.slice(0, 1100);

  const evidenceRe = /(\d+(?:\.\d+)?\s?%|임상|테스트\s*완료|특허|인증|논문|clinical|dermat|비건|vegan|EWG|논코메도|저자극)/i;
  const usageRe = /(사용법|사용\s*방법|도포|루틴|아침|저녁|제형|텍스처|흡수|끈적|산뜻|민감|주의)/i;

  const picked: string[] = [];
  for (const l of lines) {
    if (evidenceRe.test(l) || usageRe.test(l)) picked.push(l);
  }

  const tail = uniqKeepOrder(picked).slice(0, 12);

  const condensed = [
    "[상단 핵심]",
    head,
    tail.length ? "\n[근거/사용/주의 라인]" : "",
    tail.join("\n"),
  ]
    .filter(Boolean)
    .join("\n");

  // Hard cap (character-based) to keep prompt small.
  return { condensedText: condensed.slice(0, 1400), firstLine };
}

function buildLitePrompt(args: {
  condensedText: string;
  imageCount: number;
}): string {
  return [
    "너는 Beauty Next 상세페이지 진단기.",
    "입력(텍스트 요약+이미지)을 보고 아래 JSON만 출력.",
    "JSON:",
    '{"c":{"sev":"r|y|g","ic":"C1|C2|C3|C4","fx":"F1|F2|F3","ex":[string,string]},',
    ' "i":{"sev":"r|y|g","ic":"I0|I1|I2|I3","tags":[string],"fx":[string]},',
    ' "q":[string]}',
    "규칙:",
    "- JSON 외 출력 금지.",
    "- ex는 2개, 각 60자 이하, 서로 다른 후킹.",
    "- tags 1~3개(단어/짧은 구).",
    "- fx는 0~2개(각 40자 이하).",
    "- q는 0~2개.",
    "- 과장/치료/완치 표현 금지. 한국어.",
    "- 이미지가 없으면 i.ic는 I0, i.sev는 g로.",
    "입력:",
    `- imageCount: ${args.imageCount}`,
    args.condensedText ? args.condensedText : "(텍스트 없음)",
  ].join("\n");
}

function buildRepairPrompt(args: { rawOutput: string; errors: string[]; basePrompt: string }): string {
  return [
    "너의 이전 출력이 JSON 스키마를 위반했다.",
    "아래 규칙을 지키며 오직 JSON만 다시 출력하라.",
    "Markdown/설명/주석/코드펜스 금지.",
    "오류:",
    ...args.errors.map((e) => `- ${e}`),
    "이전 출력(참고용, 그대로 복붙 금지):",
    safeJsonExtract(args.rawOutput),
    "원래 프롬프트(재확인):",
    args.basePrompt,
  ].join("\n");
}

function deterministicFallback(args: {
  firstLine: string;
  hasImages: boolean;
  condensedText: string;
}): LlmOutput {
  const t = (args.condensedText || "").toLowerCase();
  const first = trimOrEmpty(args.firstLine);
  const evidenceRe = /(\d+(?:\.\d+)?\s?%|임상|테스트|특허|인증|논문|clinical|dermat|비건|vegan|ewg|논코메도)/i;
  const hasEvidence = evidenceRe.test(args.condensedText);
  const hasCta = /(구매|장바구니|지금|바로|클릭|링크|주문|혜택|쿠폰)/i.test(args.condensedText);

  let ic: z.infer<typeof CopyIssueSchema> = "C1";
  if (!hasEvidence) ic = "C3";
  else if (!hasCta) ic = "C4";
  else if (t.includes("촉촉") || t.includes("산뜻") || t.includes("좋") || t.includes("순")) ic = "C2";

  // If first line is clearly product-intro-y, force C1.
  if (first && /(입니다\.?$|크림|앰플|세럼|토너|선크림|쿠션|파운데이션|클렌저|패드)/.test(first)) {
    ic = "C1";
  }

  const fx: z.infer<typeof CopyFixSchema> = ic === "C1" ? "F1" : ic === "C4" ? "F3" : "F2";
  const ex: string[] =
    fx === "F1"
      ? ["건성인데도 번들거림이 걱정되나요?", "바르면 답답한 크림, 왜 계속 써야 할까요?"]
      : fx === "F3"
        ? ["바르기 전/후 피부가 어떻게 달라질까요?", "오늘부터 ‘당김 없는 루틴’ 시작해볼까요?"]
        : ["당김은 줄이고, 촉촉함은 오래—근거까지 한 번에.", "문제는 간단합니다. 해결도 간단해야 해요."];

  const imgIc: z.infer<typeof ImageIssueSchema> = args.hasImages ? "I0" : "I0";
  const imgSev: "r" | "y" | "g" = "g";

  return {
    c: { sev: ic === "C1" || ic === "C3" ? "r" : "y", ic, fx, ex: ex.slice(0, 2) },
    i: {
      sev: imgSev,
      ic: imgIc,
      tags: args.hasImages ? ["클린", "미니멀"] : [],
      fx: [],
    },
    q: [],
  };
}

async function fetchImageAsBase64(url: string, maxBytes: number): Promise<DetailImageInput | null> {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(8000, config.geminiTimeoutMs));

    try {
      const res = await fetch(url, { method: "GET", signal: controller.signal });
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") || "").split(";")[0].trim();
      if (!ct.startsWith("image/")) return null;
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) return null;
      return {
        mimeType: ct,
        dataBase64: Buffer.from(ab).toString("base64"),
        name: u.pathname.split("/").filter(Boolean).pop() || "remote-image",
      };
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return null;
  }
}

async function generateWithRepair(args: {
  basePrompt: string;
  imagesForModel: DetailImageInput[];
  draft: LlmOutput;
}): Promise<{ out: LlmOutput; validationFailCount: number; raw?: string }> {
  if (!config.geminiApiKey) {
    return { out: args.draft, validationFailCount: 0, raw: undefined };
  }

  let validationFailCount = 0;
  let lastRaw = "";
  let lastErrors: string[] = [];

  const maxRepair = config.geminiMaxRepairAttempts;

  for (let attempt = 0; attempt <= maxRepair; attempt++) {
    const prompt =
      attempt === 0
        ? args.basePrompt
        : buildRepairPrompt({ rawOutput: lastRaw, errors: lastErrors, basePrompt: args.basePrompt });

    let raw = "";
    try {
      raw = await geminiGenerateText({ prompt, images: args.imagesForModel, maxOutputTokens: 512 });
    } catch (e1: any) {
      // One immediate retry
      try {
        raw = await geminiGenerateText({ prompt, images: args.imagesForModel, maxOutputTokens: 512 });
      } catch (e2: any) {
        validationFailCount += 1;
        lastErrors = [String(e2?.message || e1?.message || "Gemini API call failed")];
        lastRaw = "";
        break;
      }
    }

    lastRaw = raw;

    const jsonText = safeJsonExtract(raw);
    let obj: any;
    try {
      obj = JSON.parse(jsonText);
    } catch {
      validationFailCount += 1;
      lastErrors = ["Output is not valid JSON"]; // triggers repair
      continue;
    }

    try {
      const parsed = LlmOutputSchema.parse(obj);
      // Ensure ex length 2 for UI (fill if 1)
      if (parsed.c.ex.length === 1) parsed.c.ex.push(parsed.c.ex[0]);
      parsed.c.ex = parsed.c.ex.slice(0, 2);
      parsed.i.tags = uniqKeepOrder((parsed.i.tags || []).filter(Boolean)).slice(0, 3);
      parsed.i.fx = uniqKeepOrder((parsed.i.fx || []).filter(Boolean)).slice(0, 2);
      parsed.q = uniqKeepOrder((parsed.q || []).filter(Boolean)).slice(0, 2);
      return { out: parsed, validationFailCount, raw };
    } catch (e: any) {
      validationFailCount += 1;
      if (e instanceof z.ZodError) {
        lastErrors = zodErrorSummary(e);
      } else {
        lastErrors = ["Schema validation failed"]; // triggers repair
      }
      continue;
    }
  }

  return { out: args.draft, validationFailCount, raw: lastRaw };
}

function expandToUi(args: {
  llm: LlmOutput;
}): Pick<DetailAnalysisResponse, "copy" | "image" | "nextQuestions"> {
  const copyIssue = COPY_ISSUE_TEMPLATES[args.llm.c.ic];
  const copyFix = COPY_FIX_TEMPLATES[args.llm.c.fx];
  const imgIssue = IMAGE_ISSUE_TEMPLATES[args.llm.i.ic];

  const example = trimOrEmpty(args.llm.c.ex?.[0]) || "";
  const alt = trimOrEmpty(args.llm.c.ex?.[1]) || "";

  const tags = (args.llm.i.tags || []).map(trimOrEmpty).filter(Boolean).slice(0, 3);
  const moodTags = tags.length ? tags : ["클린", "더마", "미니멀"].slice(0, 3);

  const extraFx = (args.llm.i.fx || []).map(trimOrEmpty).filter(Boolean);
  const imageDescription = extraFx.length ? `${imgIssue.description} ${extraFx.join(" ")}`.trim() : imgIssue.description;

  return {
    copy: {
      problem: {
        severity: mapSev(args.llm.c.sev),
        title: copyIssue.title,
        description: copyIssue.description,
      },
      solution: {
        title: "이렇게 바꿔보세요!",
        description: copyFix.description,
        example,
        alternatives: alt ? [alt] : [],
      },
    },
    image: {
      severity: mapSev(args.llm.i.sev),
      title: imgIssue.title,
      description: imageDescription,
      moodTags,
    },
    nextQuestions: (args.llm.q || []).map(trimOrEmpty).filter(Boolean),
  };
}

export async function analyzeDetailPage(args: {
  userId: string;
  input: DetailAnalyzeInput;
}): Promise<DetailAnalysisResponse> {
  const promptVersion = config.detailAnalysisPromptVersion;

  const MAX_INLINE_IMAGES = 4;
  const MAX_REMOTE_IMAGES = 4;
  const MAX_REMOTE_IMAGE_BYTES = 2 * 1024 * 1024; // 2MB

  const normalizedInput: DetailAnalyzeInput = {
    text: trimOrEmpty(args.input.text),
    imageUrls: Array.isArray(args.input.imageUrls) ? args.input.imageUrls.filter(Boolean).slice(0, MAX_REMOTE_IMAGES) : [],
    images: Array.isArray(args.input.images)
      ? args.input.images
          .filter(Boolean)
          .map((img: any) => ({
            mimeType: trimOrEmpty(img?.mimeType),
            dataBase64: trimOrEmpty(img?.dataBase64),
            name: trimOrEmpty(img?.name) || null,
          }))
          .filter((img: any) => img.mimeType && img.dataBase64)
          .slice(0, MAX_INLINE_IMAGES)
      : [],
  };

  const { condensedText, firstLine } = condenseDetailText(normalizedInput.text);

  // Cache key: use condensedText (not full) and image fingerprints (not base64)
  const imageFingerprints = (normalizedInput.images || []).map((img) => ({
    mimeType: img.mimeType,
    sha1: sha1(img.dataBase64),
  }));

  const hashPayload = {
    textCondensed: condensedText,
    imageUrls: normalizedInput.imageUrls,
    images: imageFingerprints,
    promptVersion,
  };
  const inputHash = sha1(JSON.stringify(hashPayload));

  const cached = await prisma.detailPageAnalysis.findUnique({
    where: { userId_inputHash: { userId: args.userId, inputHash } },
  });
  if (cached?.result) {
    return cached.result as any;
  }

  const startedAt = Date.now();

  // Resolve images for multimodal generation (inline uploads + fetched URLs)
  const imagesForModel: DetailImageInput[] = [...(normalizedInput.images || [])].slice(0, MAX_INLINE_IMAGES);
  if (config.geminiApiKey) {
    const remaining = Math.max(0, MAX_INLINE_IMAGES - imagesForModel.length);
    if (remaining > 0 && Array.isArray(normalizedInput.imageUrls)) {
      for (const url of normalizedInput.imageUrls.slice(0, remaining)) {
        const img = await fetchImageAsBase64(url, MAX_REMOTE_IMAGE_BYTES);
        if (img) imagesForModel.push(img);
      }
    }
  }

  const basePrompt = buildLitePrompt({ condensedText, imageCount: imagesForModel.length });
  const draft = deterministicFallback({ firstLine, hasImages: imagesForModel.length > 0, condensedText });

  const { out: llm, validationFailCount } = await generateWithRepair({
    basePrompt,
    imagesForModel,
    draft,
  });

  const ui = expandToUi({ llm });

  const response: DetailAnalysisResponse = {
    version: VERSION,
    copy: ui.copy,
    image: ui.image,
    nextQuestions: ui.nextQuestions,
    meta: {
      inputHash: `sha1:${inputHash}`,
      model: config.geminiModel,
      promptVersion,
    },
  };

  const latencyMs = Date.now() - startedAt;

  // Store sanitized input only (avoid base64 blobs in DB)
  const storedInput = {
    text: normalizedInput.text,
    imageUrls: normalizedInput.imageUrls || [],
    images: (normalizedInput.images || []).map((img) => ({ mimeType: img.mimeType, name: img.name || null })),
    condensedText,
  };

  await prisma.detailPageAnalysis
    .create({
      data: {
        userId: args.userId,
        inputHash,
        promptVersion,
        model: config.geminiModel,
        input: storedInput as any,
        result: response as any,
        validationFailCount,
        latencyMs,
      },
    })
    .catch((e) => {
      console.error("[detailPageAnalysis] failed to persist cache", e);
    });

  return response;
}
