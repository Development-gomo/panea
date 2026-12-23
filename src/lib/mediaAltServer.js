// Server-only. Do not import this from a client component (it fetches from
// WordPress and pulls in api.js). Client components use "@/lib/mediaAlt".
//
// WPML keeps a separate media item per language, but English posts often point
// at the Swedish media id, so the alt text embedded in `_embedded["wp:featuredmedia"]`
// is Swedish. This looks up the English copies (`/wp/v2/media?lang=en&include=<ids>`)
// and returns copies of the items whose embedded alt_text is the English alt, or
// "" when there is none (the component then falls back to the item's title).
import { fetchWP } from "@/lib/api";
import { DEFAULT_LANG } from "@/config";

// Total cap for one lookup. On timeout or failure every alt becomes "".
const MEDIA_ALT_LOOKUP_TIMEOUT_MS = 5000;
// Same cache time as CATALOGUE_REVALIDATE in api.js (not exported from there).
const MEDIA_ALT_REVALIDATE = 600;
// One call per group; media beyond this fall back to the title.
const MAX_MEDIA_IDS = 100;

function getEmbeddedMedia(item) {
  const media = item?._embedded?.["wp:featuredmedia"]?.[0];
  return media && typeof media === "object" ? media : null;
}

function cleanAlt(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Looks up the English copies of the featured media of every item in `groups`
 * (an array of item arrays) with ONE `/wp/v2/media` call.
 *
 * Returns null for the default language (nothing to look up). Otherwise a Map
 * of source_url -> { id, alt } for media that have an English alt; the map is
 * empty if the lookup fails or times out. A failure is never cached.
 */
export async function fetchMediaAltMap(groups, lang) {
  if (!lang || lang === DEFAULT_LANG) return null;

  const ids = new Set();
  for (const group of groups || []) {
    if (!Array.isArray(group)) continue;
    for (const item of group) {
      const id = Number(getEmbeddedMedia(item)?.id);
      if (Number.isInteger(id) && id > 0) ids.add(id);
    }
  }

  const altByUrl = new Map();
  if (ids.size === 0) return altByUrl;

  // Sorted, so the same set of images always gives the same (cacheable) URL.
  const include = [...ids].sort((a, b) => a - b).slice(0, MAX_MEDIA_IDS);

  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), MEDIA_ALT_LOOKUP_TIMEOUT_MS);
  });
  const lookup = fetchWP(
    `/wp/v2/media?lang=${lang}&per_page=100&include=${include.join(",")}&_fields=id,alt_text,source_url`,
    { revalidate: MEDIA_ALT_REVALIDATE }
  ).catch(() => null);
  const result = await Promise.race([lookup, timeout]);
  clearTimeout(timer);

  if (Array.isArray(result)) {
    for (const media of result) {
      const alt = cleanAlt(media?.alt_text);
      if (media?.source_url && alt) {
        altByUrl.set(media.source_url, { id: Number(media.id), alt });
      }
    }
  }

  return altByUrl;
}

/**
 * Returns copies of `items` whose embedded featured media alt_text is the
 * English alt from `altMap` (matched by exact source_url), else "". The input
 * and its cached objects are never modified. With no map (default language) the
 * items are returned as they are.
 */
export function applyMediaAltMap(items, altMap) {
  if (!altMap || !Array.isArray(items)) return items;

  return items.map((item) => {
    const media = getEmbeddedMedia(item);
    if (!media) return item;

    const english = altMap.get(media.source_url);
    let alt = english?.alt || "";
    // A different media id with the very same alt is an untranslated copy
    // (WPML duplicates the Swedish text): never show it on an English page.
    if (
      english &&
      english.id !== Number(media.id) &&
      cleanAlt(media.alt_text) === english.alt
    ) {
      alt = "";
    }

    return {
      ...item,
      _embedded: {
        ...item._embedded,
        "wp:featuredmedia": [
          { ...media, alt_text: alt },
          ...item._embedded["wp:featuredmedia"].slice(1),
        ],
      },
    };
  });
}

/** One group, one call: look up and apply. */
export async function localizeMediaAlts(items, lang) {
  if (!lang || lang === DEFAULT_LANG || !Array.isArray(items)) return items;
  return applyMediaAltMap(items, await fetchMediaAltMap([items], lang));
}
