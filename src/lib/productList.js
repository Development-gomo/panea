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
