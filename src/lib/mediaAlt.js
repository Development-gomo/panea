// Alt text helpers. Safe to import from client components (no fetching here;
// the English lookup lives in "@/lib/mediaAltServer", which is server-only).

// The WordPress media alt wins; otherwise the fallback; otherwise "".
export function pickAlt(wpAlt, fallback) {
  const alt = typeof wpAlt === "string" ? wpAlt.trim() : "";
  if (alt) return alt;
  return typeof fallback === "string" ? fallback.trim() : "";
}

// alt_text of an item's embedded featured image ("" if there is none).
export function getFeaturedMediaAlt(item) {
  const alt = item?._embedded?.["wp:featuredmedia"]?.[0]?.alt_text;
  return typeof alt === "string" ? alt.trim() : "";
}
