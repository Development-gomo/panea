import { DEFAULT_LANG, SUPPORTED_LANGS, langHome, langHref } from "@/config";
import { WP_BASE } from "@/config";
import { cache } from "react";
import { getProductLangFromLink, trimProductForList } from "@/lib/productList";

// Products ignore the `lang` REST parameter (every product comes back in both
// languages), so a product's language is read from its `link` (/en/product/...).
const productLang = (link) =>
  getProductLangFromLink(link, SUPPORTED_LANGS, DEFAULT_LANG);

// Process-level cache for WP responses. Needed on top of Next's fetch data
// cache because that cache silently refuses to store responses over 2MB
// (several of our list endpoints with `_embed` are well past that) — without
// this, every static page render re-fetches those multi-MB payloads from the
// WP backend, which is what causes build timeouts on large sites.
const memoryCache = new Map();

// The in-process cache never outlives this, whatever `revalidate` asks for, so
// a page regenerated after its Next revalidate can't reuse hour-old data.
const MEMORY_CACHE_MAX_AGE_S = 15 * 60;

// Per attempt, and how many attempts: a slow WordPress call must fail fast
// enough to stay inside the 60s per-page static generation limit.
const FETCH_TIMEOUT_MS = 20000;
const FETCH_MAX_ATTEMPTS = 2;

// Catalogue data (products, categories, brands, store images): ten minutes.
// WordPress doesn't call /api/revalidate for products or categories yet.
const CATALOGUE_REVALIDATE = 600;

// Deduped fetch: React.cache ensures identical calls within the same
// server render are only executed once (works across page + generateMetadata).
const _fetchWP = cache(async function _fetchWP(
  url,
  revalidate,
  tagsKey = "",
  useMemoryCache = true
) {
  const cached = useMemoryCache ? memoryCache.get(url) : null;
  const memoryTtlMs =
    revalidate === false
      ? Infinity
      : Math.min(revalidate, MEMORY_CACHE_MAX_AGE_S) * 1000;
  const isFresh = cached && Date.now() - cached.time < memoryTtlMs;

  if (isFresh) {
    return cached.data;
  }

  // A single transient failure (timeout, bot-protection challenge page, etc.)
  // must not silently render an empty page section — retry before giving up.
  for (let attempt = 0; attempt < FETCH_MAX_ATTEMPTS; attempt += 1) {
    try {
      const tags = tagsKey ? tagsKey.split(",") : [];
      const res = await fetch(url, {
        next: { revalidate, tags },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const data = await res.json();

      if (res.ok) {
        // Timestamp after the fetch, so slow responses aren't born stale.
        if (useMemoryCache) {
          memoryCache.set(url, { data, time: Date.now() });
        }
        return data;
      }

      // 4xx: callers rely on WP's error body (e.g. rest_no_route) to fall
      // through to another endpoint, so return it. Only "not found" style
      // answers (400, 404, 410: unknown route, page past the end) are cached,
      // so they aren't refetched on every request; 408, 429 and all other
      // statuses are never cached.
      if (res.status < 500) {
        if (useMemoryCache && [400, 404, 410].includes(res.status)) {
          memoryCache.set(url, { data, time: Date.now() });
        }
        return data;
      }
      // 5xx: treat like a transient failure and retry.
    } catch {
      // timeout, network error or non-JSON body: retry
    }

    if (attempt < FETCH_MAX_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }

  // Serve stale data on persistent failure rather than nothing.
  return cached ? cached.data : null;
});

// Generic fetch helper with ISR revalidation (60s by default).
export function fetchWP(
  endpoint,
  { revalidate = 60, tags = [], useMemoryCache = true } = {}
) {
  const url = `${WP_BASE}${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;
  const tagsKey = [...new Set(tags)].sort().join(",");
  return _fetchWP(url, revalidate, tagsKey, useMemoryCache);
}

async function fetchAllWP(endpoint, { perPage = 20, revalidate } = {}) {
  const items = [];
  const separator = endpoint.includes("?") ? "&" : "?";

  for (let page = 1; page <= 100; page += 1) {
    const pageItems = await fetchWP(
      `${endpoint}${separator}per_page=${perPage}&page=${page}`,
      revalidate === undefined ? undefined : { revalidate }
    );

    if (!Array.isArray(pageItems) || pageItems.length === 0) break;
    items.push(...pageItems);
    if (pageItems.length < perPage) break;
  }

  return items;
}

// Pages
async function getSingleEntry(endpoint, slug, lang = DEFAULT_LANG) {
  if (!slug) return null;

  try {
    const url = `/wp/v2/${endpoint}?slug=${encodeURIComponent(slug)}&lang=${lang}`;
    const entries = await fetchWP(url);

    if (!Array.isArray(entries) || entries.length === 0) {
      return null;
    }

    return (
      entries.find((entry) => entry.lang === lang) ||
      entries.find((entry) => entry.slug === slug) ||
      entries[0]
    );
  } catch (err) {
    return null;
  }
}

export async function getPageBySlug(slug, lang = DEFAULT_LANG) {
  if (!slug) return null;

  try {
    const entries = await fetchWP(
      `/wp/v2/pages?slug=${encodeURIComponent(slug)}&lang=${lang}&_embed&acf_format=standard`
    );

    if (!Array.isArray(entries) || entries.length === 0) {
      return null;
    }

    return (
      entries.find((entry) => entry.lang === lang) ||
      entries.find((entry) => entry.slug === slug) ||
      entries[0]
    );
  } catch {
    return null;
  }
}

export async function getSolutionBySlug(slug, lang = DEFAULT_LANG) {
  return getSingleEntry("solutions", slug, lang);
}

export async function getBusinessAreaBySlug(slug, lang = DEFAULT_LANG) {
  return getSingleEntry("business_areas", slug, lang);
}

export async function getCaseStudyBySlug(slug, lang = DEFAULT_LANG) {
  return getSingleEntry("case_study", slug, lang);
}

export async function getPostBySlug(slug, lang = DEFAULT_LANG) {
  const post = await getSingleEntry("posts", slug, lang);

  if (post) {
    // Fetch related posts based on categories or tags
    const relatedPosts = await fetchWP(
      `/wp/v2/posts?categories=${post.categories?.join(",")}&exclude=${post.id}&per_page=5&lang=${lang}`
    );
    post.relatedPosts = relatedPosts || [];
  }

  return post;
}

export async function getProductBySlug(slug, lang = DEFAULT_LANG) {
  if (!slug) return null;

  // The "products" endpoint is only a fallback for sites without "product".
  let productEndpointExists = false;

  const getProductFromEndpoint = async (endpoint) => {
    const entries = await fetchWP(
      `/wp/v2/${endpoint}?slug=${encodeURIComponent(slug)}&lang=${lang}&_embed&acf_format=standard`
    );
    if (endpoint === "product" && Array.isArray(entries)) {
      productEndpointExists = true;
    }

    if (!Array.isArray(entries) || entries.length === 0) {
      return null;
    }

    // A slug can belong to a product in each language (and `lang` is ignored),
    // so pick the one in the requested language. A product that only exists in
    // the other language is not returned (see getProductTranslationSlug).
    return (
      entries.find((entry) => {
        const entryLang = productLang(entry.link);
        return !entryLang || entryLang === lang;
      }) || null
    );
  };

  const product = (
    (await getProductFromEndpoint("product")) ||
    (productEndpointExists ? null : await getProductFromEndpoint("products"))
  );

  if (!product) return null;

  const storeProducts = await fetchWP(
    `/wc/store/v1/products?slug=${encodeURIComponent(slug)}`
  );
  const storeProduct = Array.isArray(storeProducts)
    ? storeProducts.find((item) => item?.id === product.id) ||
      (storeProducts.length === 1 ? storeProducts[0] : null)
    : null;

  return storeProduct
    ? {
        ...product,
        woo: storeProduct,
      }
    : product;
}

// Team member order is controlled in WP admin via the "Post Types Order"
// plugin, which stores the drag-and-drop order in menu_order. Reordering
// doesn't go through a single page/slug (employee_listing can appear on any
// page), so this is invalidated by tag rather than path, and — like the
// menu — bypasses the memory cache so a revalidate is never masked by it.
export async function getAllTeam(lang = DEFAULT_LANG) {
  return await fetchWP(
    `/wp/v2/team?per_page=100&orderby=menu_order&order=asc&_embed&lang=${lang}`,
    {
      revalidate: 300,
      tags: [`team-${lang}`],
      useMemoryCache: false,
    }
  );
}

// "Team Type" taxonomy terms (names + slugs) used to group employee_listing.
// Needs "Show in REST API" enabled on the teamtype taxonomy; until then WP
// answers with a rest_no_route error object, so callers get [] back.
export async function getTeamTypes(lang = DEFAULT_LANG) {
  const terms = await fetchWP(
    `/wp/v2/teamtype?lang=${lang}&per_page=100&hide_empty=true&_fields=id,name,slug`,
    {
      revalidate: 300,
      tags: [`team-${lang}`],
      useMemoryCache: false,
    }
  );

  return Array.isArray(terms) ? terms : [];
}

export async function getTeamMembersByIds(ids = [], lang = DEFAULT_LANG) {
  const cleanIds = [...new Set(ids.map((id) => Number(id)).filter(Boolean))];

  if (!cleanIds.length) return [];

  return await fetchWP(
    `/wp/v2/team?include=${cleanIds.join(",")}&per_page=${cleanIds.length}&orderby=include&_embed&lang=${lang}`
  );
}

export async function getMediaById(id) {
  if (!id) return null;
  try {
    return await fetchWP(`/wp/v2/media/${id}`);
  } catch (err) {
    return null;
  }
}

// Menus use targeted invalidation, with five minutes as a webhook-failure fallback.
export async function getMenu(lang = DEFAULT_LANG) {
  const menu = await fetchWP(`/myroutes/v1/menus?lang=${lang}`, {
    revalidate: 300,
    tags: [`menu-${lang}`],
    useMemoryCache: false,
  });
  return menu;
}

// Footer widgets — cache for 1 hour
export async function getFooterWidgets(lang = DEFAULT_LANG) {
  const footer = await fetchWP(`/myroutes/v1/footer-widgets?lang=${lang}`, { revalidate: 3600 });
  return footer;
}

// Theme options (logo, colours, socials) — cache for 5 minutes
export async function getThemeOptions(lang = DEFAULT_LANG) {
  try {
    const options = await fetchWP(
      `/panea/v1/theme-options?lang=${lang}&cache_version=2026-10-09`,
      { revalidate: 300 }
    );
    if (!options) {
      return { header: {}, footer: {} };
    }
    return options;
  } catch {
    return { header: {}, footer: {} };
  }
}

async function getEntryById(endpoint, id, lang = DEFAULT_LANG) {
  if (!id) return null;
  try {
    return await fetchWP(`/wp/v2/${endpoint}/${id}?lang=${lang}`);
  } catch {
    return null;
  }
}

// Get translated slug for other languages
export async function getTranslations(pageId) {
  const data = await fetchWP(`/wp/v2/pages/${pageId}`);
  return data?.translations || null;
}

// Get a page by ID (for finding translated slugs)
export async function getPageById(id, lang) {
  return await getEntryById("pages", id, lang);
}

export async function getSolutionById(id, lang) {
  return await getEntryById("solutions", id, lang);
}

export async function getAllSolutions(lang = DEFAULT_LANG) {
  return await fetchWP(`/wp/v2/solutions?lang=${lang}&per_page=100&_embed&acf_format=standard`);
}

export async function getAllBusinessAreas(lang = DEFAULT_LANG) {
  return await fetchWP(`/wp/v2/business_areas?lang=${lang}&per_page=100&_embed`);
}

export async function getCaseStudies(lang = DEFAULT_LANG) {
  return await fetchAllWP(`/wp/v2/case_study?lang=${lang}&_embed`);
}

export async function getRecentCaseStudies(lang = DEFAULT_LANG) {
  return await fetchWP(
    `/wp/v2/case_study?lang=${lang}&per_page=8&orderby=date&order=desc&_embed`
  );
}

export async function getCaseStudiesByIds(ids = [], lang = DEFAULT_LANG) {
  const cleanIds = [...new Set(ids.map((id) => Number(id)).filter(Boolean))];

  if (!cleanIds.length) return [];

  return await fetchWP(
    `/wp/v2/case_study?include=${cleanIds.join(",")}&per_page=${cleanIds.length}&orderby=include&lang=${lang}&_embed`
  );
}

export async function getCaseStudySlugs(lang = DEFAULT_LANG) {
  return await fetchWP(
    `/wp/v2/case_study?lang=${lang}&per_page=100&_fields=slug`
  );
}

export async function getCaseStudyTypes(lang = DEFAULT_LANG) {
  return await fetchWP(
    `/wp/v2/case_study_type?lang=${lang}&per_page=100&hide_empty=true`
  );
}

export async function getCaseStudiesByType(typeId, lang = DEFAULT_LANG) {
  if (!typeId) return [];

  return await fetchAllWP(
    `/wp/v2/case_study?lang=${lang}&case_study_type=${typeId}&_embed`
  );
}

export async function getAllSuppliers(lang = DEFAULT_LANG) {
  return await fetchWP(`/wp/v2/suppliers?lang=${lang}&per_page=100&_embed&acf_format=standard`);
}

export async function getAllCareers(lang = DEFAULT_LANG) {
  const careers = await fetchWP(
    `/wp/v2/career?lang=${lang}&per_page=100&_embed&acf_format=standard`
  );

  return Array.isArray(careers) ? careers : [];
}

export async function getTestimonialsByIds(ids = [], lang = DEFAULT_LANG) {
  const cleanIds = [...new Set(ids.map((id) => Number(id)).filter(Boolean))];

  if (!cleanIds.length) return [];

  return await fetchWP(
    `/wp/v2/testimonial?include=${cleanIds.join(",")}&per_page=${cleanIds.length}&orderby=include&lang=${lang}&_embed`
  );
}

export async function getAllPosts(lang) {
  return fetchWP(`/wp/v2/posts?lang=${lang}&per_page=3&orderby=date&order=desc&_embed`);
}

export async function getArticleArchivePosts(lang = DEFAULT_LANG) {
  const posts = [];

  for (let page = 1; page <= 100; page += 1) {
    const pagePosts = await fetchWP(
      `/wp/v2/posts?lang=${lang}&per_page=50&page=${page}&orderby=date&order=desc&_embed`
    );

    if (!Array.isArray(pagePosts) || pagePosts.length === 0) break;
    posts.push(...pagePosts);
    if (pagePosts.length < 50) break;
  }

  return posts;
}

export async function getPostCategories(lang = DEFAULT_LANG) {
  const categories = [];

  for (let page = 1; page <= 100; page += 1) {
    const pageCategories = await fetchWP(
      `/wp/v2/categories?lang=${lang}&per_page=100&page=${page}&hide_empty=true&orderby=name&order=asc`
    );

    if (!Array.isArray(pageCategories) || pageCategories.length === 0) break;
    categories.push(...pageCategories);
    if (pageCategories.length < 100) break;
  }

  return categories;
}

// Attaches the WooCommerce store product (images, brands, attributes) to each
// WP product as `woo`, matched by slug. With `onlyIds` it asks the store API
// for just those products; otherwise it reads every page of the store list
// (the store has 279 products, the default page size caps at 100).
async function mergeStoreImages(products = [], { onlyIds = null } = {}) {
  const storeProducts = onlyIds
    ? await fetchAllWP(
        `/wc/store/v1/products?include=${onlyIds.join(",")}`,
        { perPage: 100, revalidate: CATALOGUE_REVALIDATE }
      )
    : await fetchAllWP(`/wc/store/v1/products`, {
        perPage: 100,
        revalidate: CATALOGUE_REVALIDATE,
      });
  if (!Array.isArray(storeProducts) || storeProducts.length === 0) {
    return products;
  }

  const storeBySlug = new Map(
    storeProducts
      .filter((product) => product?.slug)
      .map((product) => [product.slug, product])
  );

  return products.map((product) => {
    const storeProduct = storeBySlug.get(product.slug);
    return storeProduct
      ? {
          ...product,
          woo: storeProduct,
        }
      : product;
  });
}

// ---- Webshop product list (all products, lean) ----------------------------
// Only what the webshop cards, brand filter and category sidebar read. `_embed`
// is left out (it made each 100-product page ~2.7 MB / 20s); the featured
// image and the store data are fetched separately, in small batches.
const WEBSHOP_PRODUCT_FIELDS =
  "id,slug,title,date,link,featured_media,product_brand,product_cat,acf";
const WEBSHOP_CONCURRENCY = 4;

class CatalogueFetchError extends Error {}

// Runs the task functions with at most `limit` in flight; results keep order.
async function runLimited(tasks, limit = WEBSHOP_CONCURRENCY) {
  const results = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      results[index] = await tasks[index]();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker)
  );
  return results;
}

const chunk = (list, size) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, i * size + size)
  );

// Reads a paginated WP list: page 1, then the next pages in parallel waves.
// A non-array body (WP answers 400 rest_post_invalid_page_number past the end,
// or rest_no_route for an unknown endpoint) means "end of list". A null result
// is a real failure (5xx / timeout after retries) and throws, so a partial
// list is never returned or cached.
async function fetchPagesParallel(endpoint, { perPage = 100, revalidate } = {}) {
  const separator = endpoint.includes("?") ? "&" : "?";
  const getPage = (page) =>
    fetchWP(`${endpoint}${separator}per_page=${perPage}&page=${page}`, {
      revalidate,
    });
  const fail = () => {
    throw new CatalogueFetchError(`Failed to load ${endpoint}`);
  };

  const items = [];
  const first = await getPage(1);
  if (first === null || first === undefined) fail();
  if (!Array.isArray(first)) return items;
  items.push(...first);
  if (first.length < perPage) return items;

  // First wave: pages 2 and 3 (up to 300 products, so no request past the
  // end for the current catalogue); later waves use the full concurrency.
  let waveSize = 2;
  for (let start = 2; start <= 100; start += waveSize, waveSize = WEBSHOP_CONCURRENCY) {
    const pages = await Promise.all(
      Array.from({ length: waveSize }, (_, i) => getPage(start + i))
    );
    for (const pageItems of pages) {
      if (pageItems === null || pageItems === undefined) fail();
      if (!Array.isArray(pageItems) || pageItems.length === 0) return items;
      items.push(...pageItems);
      if (pageItems.length < perPage) return items;
    }
  }
  return items;
}

// Adds the featured media (as `_embedded["wp:featuredmedia"]`, the shape the
// cards already read) and the store product (as `woo`), both matched by id
// and fetched in batches of 100.
async function attachListExtras(products) {
  const productIds = [...new Set(products.map((p) => p?.id).filter(Boolean))];
  const mediaIds = [
    ...new Set(products.map((p) => p?.featured_media).filter(Boolean)),
  ];

  const loadBatches = (endpoint, ids) =>
    chunk(ids, 100).map((batch) => async () => {
      const result = await fetchWP(`${endpoint}${batch.join(",")}`, {
        revalidate: CATALOGUE_REVALIDATE,
      });
      if (result === null || result === undefined) {
        throw new CatalogueFetchError(`Failed to load ${endpoint}`);
      }
      return Array.isArray(result) ? result : [];
    });

  const mediaTasks = loadBatches(
    `/wp/v2/media?per_page=100&_fields=id,source_url,media_details.sizes&include=`,
    mediaIds
  );
  const storeTasks = loadBatches(
    `/wc/store/v1/products?per_page=100&_fields=id,slug,images,brands,attributes&include=`,
    productIds
  );
  const results = await runLimited([...mediaTasks, ...storeTasks]);
  const mediaById = new Map(
    results.slice(0, mediaTasks.length).flat().map((m) => [m.id, m])
  );
  // Matched by id: the list holds one language, but SV and EN products can
  // share a slug, so a slug match could attach the other language's brands.
  const storeById = new Map(
    results
      .slice(mediaTasks.length)
      .flat()
      .filter((s) => s?.id)
      .map((s) => [s.id, s])
  );

  return products.map((product) => {
    const media = mediaById.get(product.featured_media);
    const woo = storeById.get(product.id);
    return {
      ...product,
      ...(media ? { _embedded: { "wp:featuredmedia": [media] } } : {}),
      ...(woo ? { woo } : {}),
    };
  });
}

// All products for the webshop, trimmed to what the cards read (see
// lib/productList.js). Throws if WordPress fails, rather than returning a
// partial list.
// Last successful list per language, kept in this process only. If WordPress
// fails at request time we serve it (or an empty list, as the site did before)
// instead of an error page. During `next build` a failure still throws, so an
// empty webshop can never be baked into a prerendered page; the build retries.
const lastGoodProducts = new Map();

export async function getAllProducts(lang = DEFAULT_LANG) {
  try {
    const products = await loadAllProducts(lang);
    if (products.length > 0) lastGoodProducts.set(lang, products);
    return products;
  } catch (error) {
    if (
      !(error instanceof CatalogueFetchError) ||
      process.env.NEXT_PHASE === "phase-production-build"
    ) {
      throw error;
    }
    return lastGoodProducts.get(lang) || [];
  }
}

async function loadAllProducts(lang) {
  const load = async (endpoint) => {
    // orderby=id keeps paging stable (date alone has ties); the list is then
    // sorted newest first, ties by id, which is the order the site always had.
    const list = await fetchPagesParallel(
      `/wp/v2/${endpoint}?lang=${lang}&acf_format=standard&orderby=id&order=asc&_fields=${WEBSHOP_PRODUCT_FIELDS}`,
      { perPage: 100, revalidate: CATALOGUE_REVALIDATE }
    );
    if (list.length === 0) return [];

    // Only this language's products (the REST `lang` parameter is ignored).
    const inLang = list.filter((p) => {
      const itemLang = productLang(p?.link);
      return !itemLang || itemLang === lang;
    });
    const unique = [...new Map(inLang.map((p) => [p?.id, p])).values()].sort(
      (a, b) =>
        String(b?.date || "").localeCompare(String(a?.date || "")) ||
        (a?.id || 0) - (b?.id || 0)
    );
    return (await attachListExtras(unique)).map(trimProductForList);
  };

  const products = await load("product");
  return products.length > 0 ? products : load("products");
}

// Products of one category (and its sub-categories), for the category pages.
// `lang` alone does not filter /wp/v2/product (it returns both languages), but
// filtering by a language's own category id does. Returned trimmed to what the
// category list reads, see lib/productList.js.
export async function getProductsByCategory(categoryId, lang = DEFAULT_LANG) {
  if (!categoryId) return [];

  const fetchFrom = (endpoint) =>
    fetchAllWP(
      `/wp/v2/${endpoint}?lang=${lang}&product_cat=${categoryId}&_embed&acf_format=standard`,
      { perPage: 100, revalidate: CATALOGUE_REVALIDATE }
    );

  let products = await fetchFrom("product");
  if (products.length === 0) products = await fetchFrom("products");
  if (products.length === 0) return [];

  // Same order as the full-catalogue list had: newest first, and products
  // published at the same moment by id (WP leaves that tie order undefined).
  products = [...products].sort(
    (a, b) =>
      String(b?.date || "").localeCompare(String(a?.date || "")) ||
      (a?.id || 0) - (b?.id || 0)
  );

  const ids = products.map((product) => product?.id).filter(Boolean);
  const merged = await mergeStoreImages(
    products,
    ids.length > 0 && ids.length <= 100 ? { onlyIds: ids } : {}
  );

  return merged.map(trimProductForList);
}

// Lightweight fetch for the cart page's related-products slider — only the
// most recently published N products, sorted server-side, instead of
// pulling the entire catalog just to sample a handful client-side.
export async function getRecentProducts(lang = DEFAULT_LANG, limit = 6) {
  // `lang` is ignored for products, so find this language's newest ids first.
  const recent = await fetchWP(
    `/wp/v2/product?per_page=${Math.min(100, limit * 8)}&orderby=date&order=desc&_fields=id,link`
  );
  const recentIds = Array.isArray(recent)
    ? recent
        .filter((item) => {
          const itemLang = productLang(item?.link);
          return !itemLang || itemLang === lang;
        })
        .slice(0, limit)
        .map((item) => item.id)
    : [];
  if (recentIds.length > 0) {
    const inLang = await fetchWP(
      `/wp/v2/product?include=${recentIds.join(",")}&per_page=${limit}&orderby=include&_embed&acf_format=standard`
    );
    if (Array.isArray(inLang) && inLang.length > 0) return inLang;
  }

  const products = await fetchWP(
    `/wp/v2/product?lang=${lang}&per_page=${limit}&orderby=date&order=desc&_embed&acf_format=standard`
  );
  if (Array.isArray(products) && products.length > 0) return products;
  if (Array.isArray(products)) return []; // "product" exists, just empty

  const fallbackProducts = await fetchWP(
    `/wp/v2/products?lang=${lang}&per_page=${limit}&orderby=date&order=desc&_embed&acf_format=standard`
  );
  return Array.isArray(fallbackProducts) ? fallbackProducts : [];
}

// For a slug that has no product in `lang`: the slug of its translation in
// `lang`, or null (no such product, or no translation). Used to redirect
// /en/<sv-slug> to /en/<en-slug> and /<en-slug> to /<sv-slug>.
export async function getProductTranslationSlug(slug, lang = DEFAULT_LANG) {
  if (!slug) return null;

  const entries = await fetchWP(
    `/wp/v2/product?slug=${encodeURIComponent(slug)}&per_page=100&_fields=id,slug,link`
  );
  if (!Array.isArray(entries) || entries.length === 0) return null;
  if (entries.some((entry) => productLang(entry.link) === lang)) return null;

  const other = entries[0];
  const target = await getTranslatedSlug(
    other.id,
    "product",
    productLang(other.link) || DEFAULT_LANG,
    lang
  );
  return target && target !== slug ? target : null;
}

export async function getProductSlugs(lang = DEFAULT_LANG) {
  return await fetchAllWP(
    `/wp/v2/product?lang=${lang}&_fields=slug`,
    { perPage: 100 }
  );
}

export async function getProductCategories(lang = DEFAULT_LANG, options = {}) {
  const { includeChildren = false } = options;
  const parentQuery = includeChildren ? "" : "&parent=0";
  const categories = await fetchWP(
    `/wp/v2/product_cat?lang=${lang}&per_page=100${parentQuery}&acf_format=standard`,
    { revalidate: CATALOGUE_REVALIDATE }
  );
  if (Array.isArray(categories)) return categories;

  const storeCategories = await fetchWP(
    `/wc/store/v1/products/categories?per_page=100`,
    { revalidate: CATALOGUE_REVALIDATE }
  );
  if (!Array.isArray(storeCategories)) return [];

  return includeChildren
    ? storeCategories
    : storeCategories.filter((category) => !category.parent);
}

async function hydrateProductCategoryAcf(acf = {}) {
  const hydrateLogoRows = async (rows) => {
    if (!Array.isArray(rows)) return rows;

    return Promise.all(
      rows.map(async (row) => {
        const logo = row?.logo;

        if (!Number.isInteger(Number(logo))) {
          return row;
        }

        const media = await getMediaById(Number(logo));
        if (!media) return row;

        return { ...row, logo: media };
      })
    );
  };

  const group = acf.product_category_information;

  return {
    ...acf,
    client_logos: await hydrateLogoRows(acf.client_logos),
    product_category_information:
      group && typeof group === "object"
        ? {
            ...group,
            client_logos: await hydrateLogoRows(group.client_logos),
          }
        : group,
  };
}

export async function getProductCategoryBySlug(slug, lang = DEFAULT_LANG) {
  if (!slug) return null;

  const categories = await fetchWP(
    `/wp/v2/product_cat?slug=${encodeURIComponent(slug)}&lang=${lang}&per_page=1&acf_format=standard`
  );
  const category = Array.isArray(categories) ? categories[0] : null;

  if (!category) return null;

  return {
    ...category,
    acf: await hydrateProductCategoryAcf(category.acf || {}),
  };
}

export async function getProductCategoryAcf(categoryId) {
  if (!categoryId) return {};

  const endpoints = [
    `/acf/v3/product_cat/${categoryId}`,
    `/acf/v3/product_cat/product_cat_${categoryId}`,
    `/acf/v3/terms/product_cat/${categoryId}`,
    `/acf/v3/terms/product_cat/product_cat_${categoryId}`,
    `/acf/v3/term/product_cat/${categoryId}`,
    `/acf/v3/term/product_cat_${categoryId}`,
  ];

  for (const endpoint of endpoints) {
    const data = await fetchWP(endpoint);
    const first = Array.isArray(data) ? data[0] : data;
    const acf = first?.acf || first;

    if (acf && typeof acf === "object" && !acf.code && Object.keys(acf).length > 0) {
      return hydrateProductCategoryAcf(acf);
    }
  }

  return {};
}

export async function getProductBrands(lang = DEFAULT_LANG) {
  const endpoints = [
    `/wp/v2/product_brand?lang=${lang}&per_page=100`,
    `/wp/v2/pwb-brand?lang=${lang}&per_page=100`,
    `/wp/v2/pa_brand?lang=${lang}&per_page=100`,
  ];

  for (const endpoint of endpoints) {
    const brands = await fetchWP(endpoint, { revalidate: CATALOGUE_REVALIDATE });
    if (Array.isArray(brands)) return brands;
  }

  return [];
}

function getProductCategoryIds(product) {
  const ids = new Set();

  [
    product?.product_cat,
    product?.product_categories,
    product?.categories,
  ].forEach((value) => {
    if (!Array.isArray(value)) return;
    value.forEach((id) => {
      if (Number.isInteger(Number(id))) ids.add(Number(id));
    });
  });

  const embeddedTerms = product?._embedded?.["wp:term"] || [];
  embeddedTerms.flat().forEach((term) => {
    if (term?.taxonomy === "product_cat" && term?.id) {
      ids.add(Number(term.id));
    }
  });

  return [...ids];
}

export async function getRelatedProducts(product, lang = DEFAULT_LANG, limit = 8) {
  if (!product?.id) return [];

  const categoryIds = getProductCategoryIds(product);
  // Without categories the query below would not be limited to one language.
  const endpoints = categoryIds.length > 0 ? ["product", "products"] : [];

  for (const endpoint of endpoints) {
    const categoryQuery = categoryIds.length > 0
      ? `&product_cat=${categoryIds.join(",")}`
      : "";
    const related = await fetchWP(
      `/wp/v2/${endpoint}?lang=${lang}&per_page=${limit + 1}&exclude=${product.id}&_embed&acf_format=standard${categoryQuery}`
    );

    if (Array.isArray(related)) {
      if (related.length > 0) return related.slice(0, limit);
      break; // the "product" endpoint exists: don't try the "products" fallback
    }
  }

  let products = [];
  try {
    products = await getAllProducts(lang);
  } catch {
    return [];
  }
  if (!Array.isArray(products) || products.length === 0) return [];

  return products
    .filter((item) => item?.id !== product.id)
    .filter((item) => {
      if (categoryIds.length === 0) return true;
      const itemCategoryIds = getProductCategoryIds(item);
      return itemCategoryIds.some((id) => categoryIds.includes(id));
    })
    .slice(0, limit);
}

export async function getCaseStudyById(id, lang) {
  return await getEntryById("case_study", id, lang);
}

// Get translations for any entry type - try custom endpoint first, then fallback
export async function getEntryTranslations(entryId, entryType = "pages", lang = DEFAULT_LANG) {
  // Try custom endpoint first (works for all post types if WordPress endpoint supports it)
  const customTranslations = await fetchWP(`/myroutes/v1/translations/${entryId}?lang=${lang}`);
  if (customTranslations && Object.keys(customTranslations).length > 0) {
    return customTranslations;
  }

  // Fallback: get the entry and extract translations
  const entry = await fetchWP(`/wp/v2/${entryType}/${entryId}`);
  return entry?.translations || entry?.wpml_translations || entry?.icl_translations || null;
}

const TRANSLATION_REST_ENDPOINTS = {
  page: "pages",
  pages: "pages",
  post: "posts",
  posts: "posts",
  solution: "solutions",
  solutions: "solutions",
  business_area: "business_areas",
  business_areas: "business_areas",
  case_study: "case_study",
  product: "product",
};

// Translation maps come in several shapes depending on the source:
//   custom endpoint: { en: { slug, id } }
//   Polylang REST:   { en: 24637 }
//   WPML REST:       [{ locale: "en_US", id: 24637, href }]
function pickTranslation(translations, targetLang) {
  if (!translations || typeof translations !== "object") return null;

  if (Array.isArray(translations)) {
    return (
      translations.find((t) =>
        [t?.lang, t?.language_code, t?.code, String(t?.locale || "").slice(0, 2)].includes(
          targetLang
        )
      ) || null
    );
  }

  return translations[targetLang] ?? null;
}

// Resolve the slug of an entry's translation in targetLang (null if none).
export async function getTranslatedSlug(entryId, entryType, lang, targetLang) {
  if (!entryId) return null;
  const endpoint = TRANSLATION_REST_ENDPOINTS[entryType] || entryType;

  const sources = [
    () => fetchWP(`/myroutes/v1/translations/${entryId}?lang=${lang}`),
    async () => {
      const entry = await fetchWP(`/wp/v2/${endpoint}/${entryId}`);
      return entry?.translations || entry?.wpml_translations || entry?.icl_translations;
    },
  ];

  for (const load of sources) {
    const translation = pickTranslation(await load(), targetLang);
    if (!translation) continue;

    if (typeof translation === "object") {
      if (translation.slug) return translation.slug;
      if (translation.href) {
        const lastSegment = String(translation.href).split("?")[0].split("/").filter(Boolean).pop();
        if (lastSegment) return lastSegment;
      }
    }

    const translatedId =
      typeof translation === "object"
        ? translation.id ?? translation.element_id ?? translation.ID
        : translation;
    if (!translatedId || String(translatedId) === String(entryId)) continue;

    const translatedEntry = await fetchWP(
      `/wp/v2/${endpoint}/${translatedId}?lang=${targetLang}&_fields=slug`
    );
    if (translatedEntry?.slug) return translatedEntry.slug;
  }

  return null;
}

// Build the language-switcher URL for an entry (null if no translation found).
// Called server-side so the switcher link is correct in the initial HTML,
// rather than pointing at the homepage until a client fetch finishes.
export async function getAltLangUrl(entryId, entryType, lang, pathPrefix = "") {
  const altLang = SUPPORTED_LANGS.find((l) => l !== lang);
  if (!entryId || !altLang) return null;

  try {
    const translatedSlug = await getTranslatedSlug(entryId, entryType, lang, altLang);
    if (!translatedSlug) return null;
    if (translatedSlug === "frontpage") return langHome(altLang);

    const resolvedPrefix =
      typeof pathPrefix === "object" ? pathPrefix?.[altLang] || "" : pathPrefix;
    const prefix = resolvedPrefix ? `/${resolvedPrefix}` : "";
    // langHref adds the language prefix and applies localized paths (e.g. /webshop → /webbshop).
    return langHref(`${prefix}/${translatedSlug}`, altLang);
  } catch {
    return null;
  }
}

// Get translations for a page - try custom endpoint first, then fallback
export async function getPageTranslations(pageId, lang) {
  return getEntryTranslations(pageId, "pages", lang);
}

// Get translation by slug - with fallback for custom post types
export async function getTranslationBySlug(slug, currentLang, targetLang, postType = "page") {
  // Map postType to WordPress REST endpoint names
  const endpointMap = {
    page: "pages",
    solution: "solutions",
    solutions: "solutions",
    business_area: "business_areas",
    business_areas: "business_areas",
    case_study: "case_study",
    posts: "posts",
    post: "posts",
  };
  const endpoint = endpointMap[postType] || postType;

  // First try the custom endpoint (works for pages)
  const translation = await fetchWP(`/myroutes/v1/translation-by-slug?slug=${encodeURIComponent(slug)}&lang=${currentLang}&target_lang=${targetLang}&post_type=${postType}`);

  // If custom endpoint returned valid data, use it
  if (translation?.slug && !translation?.code) {
    return translation;
  }

  // Fallback: Fetch the current entry by slug and extract WPML translation data
  try {
    // Get the current entry to find its ID and translation data
    const entries = await fetchWP(`/wp/v2/${endpoint}?slug=${encodeURIComponent(slug)}&lang=${currentLang}`);

    if (!Array.isArray(entries) || entries.length === 0) {
      return null;
    }

    const currentEntry = entries[0];
    const entryId = currentEntry.id;

    // Check for WPML translation data in various formats
    const translations = currentEntry?.translations ||
      currentEntry?.wpml_translations ||
      currentEntry?.icl_translations;

    if (translations && translations[targetLang]) {
      const translatedId = typeof translations[targetLang] === 'number'
        ? translations[targetLang]
        : translations[targetLang]?.id || translations[targetLang]?.element_id;

      if (translatedId) {
        // Fetch the translated entry to get its slug
        const translatedEntry = await fetchWP(`/wp/v2/${endpoint}/${translatedId}?lang=${targetLang}`);
        if (translatedEntry?.slug) {
          return { slug: translatedEntry.slug };
        }
      }
    }

    // Alternative: Query all entries in target language and find by translation group
    const allTargetEntries = await fetchWP(`/wp/v2/${endpoint}?lang=${targetLang}&per_page=100`);

    if (Array.isArray(allTargetEntries)) {
      for (const altEntry of allTargetEntries) {
        const altTranslations = altEntry?.translations ||
          altEntry?.wpml_translations ||
          altEntry?.icl_translations;

        if (altTranslations && altTranslations[currentLang]) {
          const currentId = typeof altTranslations[currentLang] === 'number'
            ? altTranslations[currentLang]
            : altTranslations[currentLang]?.id || altTranslations[currentLang]?.element_id;

          if (currentId === entryId) {
            return { slug: altEntry.slug };
          }
        }
      }
    }

    return null;
  } catch (err) {
    return null;
  }
}

// Get all entries of a type in a language (for finding translations)
export async function getAllEntriesByType(endpoint, lang = DEFAULT_LANG) {
  try {
    const entries = await fetchWP(`/wp/v2/${endpoint}?lang=${lang}&per_page=100`);
    return Array.isArray(entries) ? entries : [];
  } catch (err) {
    return [];
  }
}

// Find translation by checking all entries in alternate language
export async function findTranslationByEntry(entryId, entryType, currentLang, targetLang) {
  try {
    // First, try to get the entry's translation metadata
    const entry = await fetchWP(`/wp/v2/${entryType}/${entryId}`);

    // Check for translation relationships
    const translations = entry?.translations ||
      entry?.wpml_translations ||
      entry?.icl_translations;

    if (translations && translations[targetLang]) {
      const translatedId = typeof translations[targetLang] === 'number'
        ? translations[targetLang]
        : translations[targetLang]?.id || translations[targetLang]?.element_id;

      if (translatedId) {
        const translatedEntry = await getEntryById(entryType, translatedId, targetLang);
        if (translatedEntry) {
          return translatedEntry;
        }
      }
    }

    // Fallback: query all entries in target language
    const allEntries = await getAllEntriesByType(entryType, targetLang);

    for (const altEntry of allEntries) {
      const altTranslations = altEntry?.translations ||
        altEntry?.wpml_translations ||
        altEntry?.icl_translations;

      if (altTranslations && altTranslations[currentLang]) {
        const currentId = typeof altTranslations[currentLang] === 'number'
          ? altTranslations[currentLang]
          : altTranslations[currentLang]?.id || altTranslations[currentLang]?.element_id;

        if (currentId === entryId) {
          return altEntry;
        }
      }
    }

    return null;
  } catch {
    return null;
  }
}

// Alternative: Get page by slug in alternate language (if WPML uses same slug structure)
export async function getPageBySlugInLang(slug, lang) {
  const page = await getPageBySlug(slug, lang);
  return page;
}

// Team type

export function extractTeamTypes(member) {
  const types = [];

  // Preferred: embedded taxonomy
  const embedded = member?._embedded?.["wp:term"] || [];
  embedded.flat().forEach((term) => {
    if (term.taxonomy === "teamtype") {
      types.push({
        id: term.id,
        slug: term.slug,
        name: term.name,
      });
    }
  });

  // Fallback: class_list
  if (types.length === 0 && Array.isArray(member?.class_list)) {
    member.class_list.forEach((cls) => {
      if (cls.startsWith("teamtype-")) {
        const slug = cls.replace("teamtype-", "");
        types.push({
          slug,
          name: slug.replace(/-/g, " "),
        });
      }
    });
  }

  return types;
}

export function buildTeamFilters(team = []) {
  const map = {};

  team.forEach((member) => {
    extractTeamTypes(member).forEach((type) => {
      map[type.slug] = type;
    });
  });

  return [
    { slug: "all", name: "All" },
    ...Object.values(map),
  ];
}

export function filterTeamByType(team = [], activeType = "all") {
  if (activeType === "all") return team;

  return team.filter((member) =>
    extractTeamTypes(member).some(
      (type) => type.slug === activeType
    )
  );
}
export function getTeamImage(member) {
  return (
    member?._embedded?.["wp:featuredmedia"]?.[0]?.source_url ||
    null
  );
}


// ✅ schema endpoint you already exposed
export async function getCf7FormSchema(formId, lang = DEFAULT_LANG) {
  return await fetchWP(`/panea/v1/cf7-form/${formId}?lang=${lang}`);
}

// ✅ recommended: submit via your proxy endpoint (stable)
export async function submitCf7FormProxy(formId, payload) {
  const res = await fetch(`${WP_BASE}/panea/v1/cf7-submit/${formId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw json;
  return json;
}

export async function submitCf7Direct(formId, schemaHidden, values) {
  const fd = new FormData();
  Object.entries({ ...(schemaHidden || {}), ...(values || {}) }).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) {
      v.forEach((vv) => fd.append(k, vv instanceof Blob ? vv : String(vv)));
    } else {
      fd.append(k, v instanceof Blob ? v : String(v));
    }
  });

  const res = await fetch(`${WP_BASE}/contact-form-7/v1/contact-forms/${formId}/feedback`, {
    method: "POST",
    body: fd,
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw {
      ...json,
      message: json?.message || "CF7 direct submit failed",
      cf7: json,
    };
  }

  if (json?.status && json.status !== "mail_sent") {
    throw {
      ...json,
      message: json?.message || "CF7 validation failed",
      cf7: json,
    };
  }

  return json;
}

// ---- Translated image alt text for non-default-language product pages -------
// WordPress returns a product's featured/gallery image ids as the attachments of
// the default language, so their alt text (and the Yoast JSON-LD image caption)
// is in the wrong language on other-language pages. `/wp/v2/media` with `lang`
// and `include` returns the translated copy of each attachment.
const PRODUCT_ALT_LOOKUP_TIMEOUT_MS = 5000;

/**
 * Returns a copy of `product` whose image alt text (featured media, store
 * images) and Yoast JSON-LD image caption are in `lang`: the translated media's
 * alt_text, matched by exact image URL, else the product's own title. Never the
 * default-language alt. The input product is not modified. The lookup is
 * limited to PRODUCT_ALT_LOOKUP_TIMEOUT_MS; on timeout or failure every alt
 * is the product title (nothing is cached for the fallback).
 */
export async function localizeProductImageAlts(product, lang = DEFAULT_LANG) {
  if (!product || typeof product !== "object" || lang === DEFAULT_LANG) {
    return product;
  }

  const { stripHtml } = await import("@/lib/htmlText");
  const title = stripHtml(product.title?.rendered ?? product.title);

  const embeddedMedia = Array.isArray(product._embedded?.["wp:featuredmedia"])
    ? product._embedded["wp:featuredmedia"]
    : [];
  const storeImages = Array.isArray(product.woo?.images) ? product.woo.images : [];

  const ids = [
    ...new Set(
      [product.featured_media, ...storeImages.map((image) => image?.id)]
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0)
    ),
  ].slice(0, 100);

  let translated = [];
  if (ids.length > 0) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), PRODUCT_ALT_LOOKUP_TIMEOUT_MS);
    });
    const lookup = fetchWP(
      `/wp/v2/media?lang=${lang}&per_page=100&include=${ids.join(",")}&_fields=id,alt_text,source_url`,
      { revalidate: CATALOGUE_REVALIDATE }
    ).catch(() => null);
    const result = await Promise.race([lookup, timeout]);
    clearTimeout(timer);
    if (Array.isArray(result)) translated = result;
  }

  const altByUrl = new Map();
  translated.forEach((media) => {
    const alt = typeof media?.alt_text === "string" ? media.alt_text.trim() : "";
    if (media?.source_url && alt) altByUrl.set(media.source_url, alt);
  });
  const altFor = (url) => (url && altByUrl.get(url)) || title;

  const localized = { ...product };

  if (embeddedMedia.length > 0) {
    localized._embedded = {
      ...product._embedded,
      "wp:featuredmedia": embeddedMedia.map((media) =>
        media && typeof media === "object"
          ? { ...media, alt_text: altFor(media.source_url) }
          : media
      ),
    };
  }

  if (storeImages.length > 0) {
    localized.woo = {
      ...product.woo,
      images: storeImages.map((image) =>
        image && typeof image === "object"
          ? { ...image, alt: altFor(image.src) }
          : image
      ),
    };
  }

  const graph = product.yoast_head_json?.schema?.["@graph"];
  if (Array.isArray(graph)) {
    const knownUrls = new Set(
      [
        ...embeddedMedia.map((media) => media?.source_url),
        ...storeImages.map((image) => image?.src),
      ].filter(Boolean)
    );
    const isProductImage = (node) =>
      [node?.contentUrl, node?.url].some((url) => knownUrls.has(url)) ||
      String(node?.["@id"] || "").endsWith("#primaryimage");

    localized.yoast_head_json = {
      ...product.yoast_head_json,
      schema: {
        ...product.yoast_head_json.schema,
        "@graph": graph.map((node) =>
          [node?.["@type"]].flat().includes("ImageObject") &&
          node.caption &&
          isProductImage(node)
            ? { ...node, caption: altFor(node.contentUrl || node.url) }
            : node
        ),
      },
    };
  }

  return localized;
}
