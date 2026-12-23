// Alt text helper. The WordPress media alt wins; otherwise the fallback; otherwise "".
export function pickAlt(wpAlt, fallback) {
  const alt = typeof wpAlt === "string" ? wpAlt.trim() : "";
  if (alt) return alt;
  return typeof fallback === "string" ? fallback.trim() : "";
}
