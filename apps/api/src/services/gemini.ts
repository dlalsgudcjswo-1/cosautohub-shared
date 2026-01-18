import { config } from "../env";

function trimOrEmpty(v: any): string {
  return (v === null || v === undefined ? "" : String(v)).trim();
}

export function normalizeGeminiModel(model: string): string {
  const m = trimOrEmpty(model);
  if (!m) return "models/gemini-2.5-flash";
  if (m.startsWith("models/")) return m;
  if (m.includes("/")) return m; // allow full paths
  return `models/${m}`;
}

export type GeminiGenerateJsonArgs = {
  prompt: string;
  model?: string;
  // JSON Schema (Google Generative Language API "responseSchema")
  // - Keep it small and strict; validation still happens client-side.
  responseSchema?: any;
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  timeoutMs?: number;
};

// STEP10: Gemini structured JSON generation wrapper.
// - This project uses Gemini ONLY for judgment/normalization (not creative generation).
// - Caller should provide a strict schema and validate/parse the returned JSON.
export async function geminiGenerateJson(args: GeminiGenerateJsonArgs): Promise<string> {
  const apiKey = trimOrEmpty(config.geminiApiKey);
  const base = trimOrEmpty(config.geminiApiBase) || "https://generativelanguage.googleapis.com";
  const model = normalizeGeminiModel(args.model || config.geminiModel);

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set");
  }

  const url = `${base.replace(/\/$/, "")}/v1beta/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), args.timeoutMs ?? config.geminiTimeoutMs);

  try {
    const generationConfig: any = {
      temperature: typeof args.temperature === "number" ? args.temperature : 0.2,
      topP: typeof args.topP === "number" ? args.topP : 0.95,
      maxOutputTokens: typeof args.maxOutputTokens === "number" ? args.maxOutputTokens : 512,
      // Structured output hint (supported by recent Gemini API versions).
      responseMimeType: "application/json",
    };

    if (args.responseSchema) {
      generationConfig.responseSchema = args.responseSchema;
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: args.prompt }] }],
        generationConfig,
      }),
    });

    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `Gemini HTTP ${res.status}`;
      throw new Error(msg);
    }

    const outParts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(outParts) && outParts.length) {
      const text = outParts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("").trim();
      if (text) return text;
    }

    const text = data?.candidates?.[0]?.output || data?.text;
    if (typeof text === "string" && text.trim()) return text.trim();

    throw new Error("Gemini returned empty output");
  } finally {
    clearTimeout(timeout);
  }
}
