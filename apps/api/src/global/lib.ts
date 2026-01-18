export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseBool(value: unknown, defaultValue: boolean): boolean {
  const s = String(value ?? "").trim().toLowerCase();
  if (!s) return defaultValue;
  if (["1", "true", "t", "yes", "y", "on"].includes(s)) return true;
  if (["0", "false", "f", "no", "n", "off"].includes(s)) return false;
  return defaultValue;
}

export function parseIntEnv(value: unknown, defaultValue: number): number {
  const n = Number(String(value ?? "").trim());
  if (!Number.isFinite(n)) return defaultValue;
  const i = Math.trunc(n);
  return i > 0 ? i : defaultValue;
}

export function maskConnString(input: unknown): string {
  const raw = String(input ?? "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    // Hide credentials & query params (Prisma's ?schema=public 등)
    const username = u.username ? decodeURIComponent(u.username) : "";
    const host = u.host;
    const db = u.pathname?.replace(/^\//, "") || "";
    return `${u.protocol}//${username ? `${username}:***@` : ""}${host}/${db}`;
  } catch {
    // Fallback: mask anything that looks like password separators
    return raw
      .replace(/:\/\/[^@]+@/g, "://***@")
      .replace(/password=[^&]+/gi, "password=***");
  }
}

export function logLine(tag: string, msg: string, extra?: Record<string, any>) {
  const base = `[${new Date().toISOString()}] ${tag} ${msg}`;
  if (extra && Object.keys(extra).length) {
    // Avoid accidental secrets dump
    const safeExtra: Record<string, any> = {};
    for (const [k, v] of Object.entries(extra)) {
      if (k.toLowerCase().includes("token") || k.toLowerCase().includes("secret") || k.toLowerCase().includes("password")) {
        safeExtra[k] = "***";
      } else {
        safeExtra[k] = v;
      }
    }
    console.log(base, safeExtra);
    return;
  }
  console.log(base);
}
