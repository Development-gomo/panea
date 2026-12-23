// src/lib/productList.js
// Pure helpers (no imports) for the product category list.

// ACF keys the category product card reads (ProductCategoryProductsSection):
// article number, available models (new array format and the legacy flat
// "available_models_<n>_<field>" format), the short description, and the
// image fallbacks.
const LIST_ACF_KEYS = new Set([
  "article_number",
  "available_models",
  "short_information",
  "short_description",
  "description",
  "featured_image",
  "product_image",
]);

function trimAcf(source) {
  if (!source || typeof source !== "object") return undefined;

  const out = {};
  Object.keys(source).forEach((key) => {
    if (LIST_ACF_KEYS.has(key) || key.startsWith("available_models_")) {
      out[key] = source[key];
    }
  });
  return out;
}

function trimMedia(media) {
  if (!media || typeof media !== "object") return media;

  const sizes = media.media_details?.sizes;
  return {
    source_url: media.source_url,
    url: media.url,
    media_details: sizes
      ? {
          sizes: {
            full: sizes.full && { source_url: sizes.full.source_url },
            medium: sizes.medium && { source_url: sizes.medium.source_url },
            large: sizes.large && { source_url: sizes.large.source_url },
          },
        }
      : undefined,
  };
}

const LIST_TERM_TAXONOMIES = new Set([
  "product_cat",
  "product_brand",
  "pwb-brand",
  "pa_brand",
]);

function trimEmbedded(embedded) {
  if (!embedded || typeof embedded !== "object") return undefined;

  const terms = (embedded["wp:term"] || []).map((group) =>
    (Array.isArray(group) ? group : [])
      .filter((term) => LIST_TERM_TAXONOMIES.has(term?.taxonomy))
      .map((term) => ({
        id: term.id,
        slug: term.slug,
        name: term.name,
        taxonomy: term.taxonomy,
      }))
  );

  return {
    "wp:featuredmedia": (embedded["wp:featuredmedia"] || [])
      .slice(0, 1)
      .map(trimMedia),
    "wp:term": terms,
  };
}

function trimWoo(woo) {
  if (!woo || typeof woo !== "object") return undefined;

  return {
    images: Array.isArray(woo.images) ? woo.images.slice(0, 1) : undefined,
    brands: woo.brands,
    attributes: Array.isArray(woo.attributes)
      ? woo.attributes.map((attribute) => ({
          name: attribute?.name,
          terms: attribute?.terms,
        }))
      : undefined,
  };
}

/**
 * Keep only what the category product list (cards, brand filter, share
 * image) reads, so the client component receives a few KB per product
 * instead of the full REST object with every ACF field.
 */
export function trimProductForList(product) {
  if (!product || typeof product !== "object") return product;

  return {
    id: product.id,
    slug: product.slug,
    title: product.title,
    product_cat: product.product_cat,
    product_categories: product.product_categories,
    categories: product.categories,
    product_brand: product.product_brand,
    product_brands: product.product_brands,
    brands: product.brands,
    pa_brand: product.pa_brand,
    featured_media: product.featured_media,
    featured_image: product.featured_image,
    featured_image_url: product.featured_image_url,
    images: Array.isArray(product.images) ? product.images.slice(0, 1) : undefined,
    acf: {
      ...trimAcf(product.acf),
      ...trimAcf(product.acf_fields),
      ...trimAcf(product.advanced_custom_fields),
      ...trimAcf(product.meta?.acf),
    },
    yoast_head_json: product.yoast_head_json?.og_image
      ? { og_image: product.yoast_head_json.og_image }
      : undefined,
    _embedded: trimEmbedded(product._embedded),
    woo: trimWoo(product.woo),
  };
}

/**
 * Language of a WP product, read from its `link` (WPML puts non-default
 * languages in a directory: /en/product/x/; the default language has none).
 * The REST API ignores `lang` for products and exposes no language field, but
 * this matches the product's categories for every product. Returns null when
 * there is no usable link.
 */
export function getProductLangFromLink(link, langs, defaultLang) {
  if (typeof link !== "string" || !link) return null;

  let path = link;
  try {
    path = new URL(link).pathname;
  } catch {
    // relative link: use as is
  }
  const first = path.split("/").filter(Boolean)[0];
  return langs.includes(first) && first !== defaultLang ? first : defaultLang;
}

/**
 * Ids of categories that have products (own or in a sub-category), from the
 * category terms' `count` field. Returns null when counts are unavailable, so
 * callers never hide categories by mistake.
 */
export function getNonEmptyCategoryIds(categories = []) {
  const list = Array.isArray(categories) ? categories : [];
  if (list.length === 0 || list.some((c) => typeof c?.count !== "number")) {
    return null;
  }

  const parentId = (category) => {
    if (!category?.parent) return 0;
    if (typeof category.parent === "object") {
      return Number(category.parent.id || category.parent.ID || 0);
    }
    return Number(category.parent);
  };

  const total = (category, depth = 0) =>
    (Number(category.count) || 0) +
    (depth > 5
      ? 0
      : list
          .filter((child) => parentId(child) === Number(category.id))
          .reduce((sum, child) => sum + total(child, depth + 1), 0));

  return list
    .filter((category) => total(category) > 0)
    .map((category) => Number(category.id));
}

// The "Övrigt" / "Other" category always goes last in the sidebar. Matched by
// slug (not label) so it works in both languages. Stable: every other
// category keeps its current order.
const OTHER_CATEGORY_SLUGS = ["ovrigt", "other"];

export function moveOtherCategoryLast(categories = []) {
  const isOther = (category) => OTHER_CATEGORY_SLUGS.includes(category?.slug);
  return [
    ...categories.filter((category) => !isOther(category)),
    ...categories.filter(isOther),
  ];
}

// ---- Product order: A–Ö by brand (supplier) name, then product name --------

const BRAND_TAXONOMIES = ["product_brand", "pwb-brand", "pa_brand"];

function plainText(value) {
  if (value && typeof value === "object") {
    return plainText(value.rendered ?? value.name ?? "");
  }
  return String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&ndash;/g, "–")
    .replace(/&rsquo;/g, "’")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

/**
 * Sorts products A–Ö (sv) / A–Z (other) by brand name, then by product name.
 * Products without a brand go last, sorted by name. Brand names come from the
 * `brands` list the page already has (matched through `getBrandKeys`, the
 * page's own product→brand-key reader), with the product's embedded brand
 * term as fallback. No extra requests. Returns a new array.
 */
export function sortProductsByBrand(products, brands, lang, getBrandKeys) {
  const collator = new Intl.Collator(lang === "sv" ? "sv" : "en", {
    sensitivity: "base",
    numeric: true,
  });

  const nameByKey = new Map();
  (Array.isArray(brands) ? brands : []).forEach((brand) => {
    const name = plainText(brand?.name);
    if (!name) return;
    if (brand.id) nameByKey.set(`id:${brand.id}`, name);
    if (brand.slug) nameByKey.set(`slug:${brand.slug}`, name);
  });

  const brandName = (product) => {
    const names = new Set();
    (getBrandKeys(product) || []).forEach((key) => {
      if (nameByKey.has(key)) names.add(nameByKey.get(key));
    });

    if (names.size === 0) {
      (product?._embedded?.["wp:term"] || []).flat().forEach((term) => {
        if (BRAND_TAXONOMIES.includes(term?.taxonomy) && term.name) {
          names.add(plainText(term.name));
        }
      });
    }

    return [...names].sort(collator.compare)[0] || "";
  };

  return products
    .map((product) => ({
      product,
      brand: brandName(product),
      title: plainText(product?.title),
    }))
    .sort((a, b) => {
      if (!a.brand !== !b.brand) return a.brand ? -1 : 1;
      return (
        (a.brand ? collator.compare(a.brand, b.brand) : 0) ||
        collator.compare(a.title, b.title)
      );
    })
    .map((entry) => entry.product);
}

