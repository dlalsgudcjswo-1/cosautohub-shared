// URL normalization utilities
//
// NOTE: This is used both by ingestion and by search-time de-duplication so that
// "already collected" checks match the DB uniqueness constraints.

export function canonicalizeUrl(input: string): string {
  const raw = String(input || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);

    // Drop fragment.
    u.hash = "";

    // Remove common tracking params.
    // Keep this conservative: remove only widely-known tracking keys.
    const dropExact = new Set([
      "gclid",
      "fbclid",
      "igshid",
      "yclid",
      "ttclid",
      "si",
      "mc_cid",
      "mc_eid",
      "spm",
      "ref",
      "ref_src",
      "_branch_match_id",
    ]);

    for (const key of Array.from(u.searchParams.keys())) {
      const k = String(key || "").toLowerCase();
      if (!k) continue;
      if (k.startsWith("utm_") || dropExact.has(k)) {
        u.searchParams.delete(key);
      }
    }

    // YouTube watch URLs: keep only v.
    if (u.hostname.includes("youtube.com") && u.pathname === "/watch") {
      const v = u.searchParams.get("v") || "";
      u.search = "";
      if (v) u.searchParams.set("v", v);
    }

    return u.toString();
  } catch {
    return raw;
  }
}
