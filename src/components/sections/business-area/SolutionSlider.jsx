"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Autoplay, Pagination } from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";

import PExplore from "../../../../public/p-explore.svg";
import PExploreHover from "../../../../public/p-explore-hover.svg";
import { DEFAULT_LANG, langHref } from "@/config";
import useSliderSideOffset from "@/lib/useSliderSideOffset";

import "swiper/css";
import "swiper/css/pagination";
import { decodeHtml, stripHtml } from "@/lib/htmlText";
import { pickAlt } from "@/lib/mediaAlt";

const MIN_LOOP_SLIDES = 8;

// Solutions whose card links to the contact page instead of "Explore solution".
const CONTACT_SOLUTION_SLUGS = ["service"];

const CONTACT_BUTTONS = {
  en: { text: "Contact us for service", url: "/contact/" },
  sv: { text: "Kontakta oss för service", url: "/kontakt/" },
};

const EXPLORE_LABELS = {
  en: "Explore solution",
  sv: "Utforska tjänsten",
};

// Gives every card's title/description panel the height of the tallest one.
function useEqualPanelHeights(containerRef, deps = []) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    function equalize() {
      const panels = container.querySelectorAll("[data-solution-panel]");
      panels.forEach((panel) => {
        panel.style.minHeight = "";
      });

      const maxHeight = Math.max(
        0,
        ...Array.from(panels, (panel) => panel.offsetHeight)
      );

      panels.forEach((panel) => {
        panel.style.minHeight = `${maxHeight}px`;
      });
    }

    equalize();
    document.fonts?.ready.then(equalize);
    window.addEventListener("resize", equalize);
    return () => window.removeEventListener("resize", equalize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

function getTitle(item) {
  return decodeHtml(
    stripHtml(item?.title?.rendered || item?.title || item?.post_title || "")
  );
}

function getFeaturedImage(item) {
  return (
    item?._embedded?.["wp:featuredmedia"]?.[0]?.source_url ||
    item?.featured_image?.url ||
    item?.acf?.featured_image?.url ||
    item?.acf?.image?.url ||
    ""
  );
}

function getImageUrl(image) {
  if (!image) return "";
  if (typeof image === "string") return image;

  return (
    image?.url ||
    image?.sizes?.large ||
    image?.sizes?.medium_large ||
    ""
  );
}

// Alt text of an ACF image object ("" for a plain URL string).
function getImageAlt(image) {
  return image && typeof image === "object" && typeof image.alt === "string"
    ? image.alt
    : "";
}

function getButtons(rows) {
  const items = Array.isArray(rows) ? rows : rows ? [rows] : [];

  return items
    .map((row) => ({
      text: row?.cta_text || row?.text || row?.title || "",
      url: row?.cta_url || row?.url || row?.link || "",
    }))
    .filter((button) => button.text && button.url);
}

function getSliderDetails(solution) {
  return (
    solution?.acf?.slider_details ||
    solution?.acf?.solution_area_details?.slider_details ||
    solution?.slider_details ||
    {}
  );
}

/*
 * Supports:
 *
 * 1. New Business Area repeater row:
 * {
 *   solution: {...},
 *   short_description: "...",
 *   hover_text: "...",
 *   background_image: {...},
 *   button_row: [...]
 * }
 *
 * 2. Existing solution objects, so the component remains backwards compatible.
 */
function resolveSolutionRow(row) {
  const solution = row?.solution || row;

  if (!solution) return null;

  const defaults = getSliderDetails(solution);

  const shortDescription =
    row?.solution && row?.short_description
      ? row.short_description
      : defaults?.short_description ||
        solution?.acf?.short_description ||
        "";

  const hoverText =
    row?.solution && row?.hover_text
      ? row.hover_text
      : defaults?.hover_text ||
        solution?.acf?.hover_text ||
        "";

  const overrideImage =
    row?.solution ? getImageUrl(row?.background_image) : "";

  // Alt text of whichever image is actually used below.
  let backgroundAlt = "";
  let backgroundImage = "";
  if (overrideImage) {
    backgroundImage = overrideImage;
    backgroundAlt = getImageAlt(row?.background_image);
  } else if (getImageUrl(defaults?.background_image)) {
    backgroundImage = getImageUrl(defaults.background_image);
    backgroundAlt = getImageAlt(defaults.background_image);
  } else if (getImageUrl(defaults?.backgroundImage)) {
    backgroundImage = getImageUrl(defaults.backgroundImage);
    backgroundAlt = getImageAlt(defaults.backgroundImage);
  } else {
    backgroundImage = getFeaturedImage(solution);
  }

  const overrideButtons =
    row?.solution ? getButtons(row?.button_row) : [];

  const defaultButtons = getButtons(defaults?.button_row);

  const buttons =
    overrideButtons.length > 0 ? overrideButtons : defaultButtons;

  return {
    solution,
    shortDescription,
    hoverText,
    backgroundImage,
    backgroundAlt,
    buttons,
  };
}

function ExploreIcon() {
  return (
    <span className="relative h-[14px] w-[14px] shrink-0 transition-transform duration-300 group-hover/cta:translate-x-1">
      <Image
        src={PExplore}
        alt=""
        width={14}
        height={14}
        className="absolute inset-0 transition-opacity duration-300 group-hover/cta:opacity-0"
      />
      <Image
        src={PExploreHover}
        alt=""
        width={14}
        height={14}
        className="absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/cta:opacity-100"
      />
    </span>
  );
}

function SolutionSlideCard({ row, lang }) {
  const resolved = resolveSolutionRow(row);

  if (!resolved) return null;

  const {
    solution,
    shortDescription,
    hoverText,
    backgroundImage,
    backgroundAlt,
    buttons,
  } = resolved;

  const title = getTitle(solution);

  // Draft solutions aren't in the fetched list, so only the raw ACF post
  // object (with `post_name`, no `slug`) is available for them.
  const isContactSolution = CONTACT_SOLUTION_SLUGS.includes(
    solution?.slug || solution?.post_name
  );

  let mainButton = null;
  if (isContactSolution) {
    const contactButton = CONTACT_BUTTONS[lang] || CONTACT_BUTTONS.en;
    mainButton = {
      text: contactButton.text,
      url: langHref(contactButton.url, lang),
      isMain: true,
    };
  } else if (solution?.slug) {
    mainButton = {
      text: EXPLORE_LABELS[lang] || EXPLORE_LABELS.en,
      url: langHref(`/${solution.slug}`, lang),
      isMain: true,
    };
  }

  const allButtons = [...buttons, ...(mainButton ? [mainButton] : [])];

  return (
    <article className="group relative h-[500px] overflow-hidden rounded-[7px] bg-[#1E2E31] text-white">
      {backgroundImage && (
        <Image
          src={backgroundImage}
          alt={pickAlt(backgroundAlt, title)}
          fill
          sizes="(max-width: 767px) calc(100vw - 48px), 31vw"
          className="object-cover transition-opacity duration-0 group-hover:duration-500 group-hover:opacity-0"
        />
      )}

      <div className="absolute inset-0 bg-[#1E2E31] opacity-0 transition-opacity duration-0 group-hover:duration-500 group-hover:opacity-100" />

      {/* One blurred panel behind both the text and the CTA row (the pb-[51px]
          reserves the CTA row's height), so there is no seam between them. */}
      <div className="absolute inset-x-0 bottom-0 bg-black/25 pb-[51px] text-white shadow-[0_-12px_36px_rgba(0,0,0,0.3)] backdrop-blur-md transition-opacity duration-0 group-hover:duration-300 group-hover:opacity-0">
        <div
          data-solution-panel
          className="px-5 py-5 md:px-6 md:py-6">
          {title && (
            <h3 className="mb-3 text-[18px] font-normal leading-tight md:text-[24px]">
              {title}
            </h3>
          )}

          {shortDescription && (
            <div
              className="max-w-[420px] text-[14px] font-light leading-[1.45] text-white/90 md:text-[16px] [&_p]:mb-0"
              dangerouslySetInnerHTML={{ __html: shortDescription }}
            />
          )}
        </div>
      </div>
      

      <div className="absolute inset-x-0 top-0 bottom-[51px] overflow-auto p-6 text-white opacity-0 transition-opacity duration-0 group-hover:duration-300 group-hover:opacity-100">
        {title && (
          <h3 className="mb-3 text-[22px] font-light leading-tight text-white md:text-[24px]">
            {title}
          </h3>
        )}

        {hoverText && (
          <div
            className="text-[16px] font-light leading-[1.5] md:text-[16px] text-[#B8D1D1] [&_p]:text-[14px] [&_p]:font-light [&_p]:leading-[1.45] [&_p]:text-white/90 [&_p]:md:text-[16px] [&_li]:border-b [&_li]:border-white/15 [&_li]:py-3 [&_li]:text-[16px] [&_li]:[font-family:var(--font-larken)!important] [&_li:first-child]:pt-0 [&_ul]:mt-0 [&_p]:mb-6"
            dangerouslySetInnerHTML={{ __html: hoverText }}
          />
        )}
      </div>

      {allButtons.length > 0 && (
        <div className={`absolute inset-x-0 bottom-0 z-10 grid ${
          // The contact label is longer, so its button grows to fit it on one line.
          isContactSolution && allButtons.length === 1
            ? "grid-cols-[1fr_auto] [&>a]:whitespace-nowrap"
            : "grid-cols-2"
        } border-t border-white/15 transition-colors duration-0 group-hover:duration-300 group-hover:bg-[#1E2E31]`}>
          {allButtons.length === 1 && <span aria-hidden="true" />}

          {allButtons.map((button, index) => (
            <Link
              key={`${button.text}-${index}`}
              href={button.url}
              className={`group/cta inline-flex min-h-[50px] items-center justify-center gap-2 border-white/15 px-5 py-4 text-[14px] leading-none text-white/85 transition-colors duration-300 hover:border hover:border-[#1E2E31]/30 hover:bg-[#F2EBE2] hover:text-[#1E2E31] sm:px-6 sm:text-[16px] ${
                index > 0 || button.isMain ? "border-l" : ""
              }`}
            >
              {button.text}
              <ExploreIcon />
            </Link>
          ))}
        </div>
      )}
    </article>
  );
}

export default function BusinessAreaSolutionSlider({
  data,
  lang = DEFAULT_LANG,
  solutions = [],
}) {
  const { text_above_title, title } = data || {};
  const sliderSideOffset = useSliderSideOffset();
  const sliderRef = useRef(null);

  useEqualPanelHeights(sliderRef, [data, solutions, lang]);

  if (!data) return null;

  /*
   * Pass the new business_area_solutions repeater as `solutions`.
   *
   * If your parent component passes the complete Business Area ACF object
   * instead, you can use:
   *
   * const sliderSolutions =
   *   data?.business_area_solutions?.length
   *     ? data.business_area_solutions
   *     : solutions;
   */

  const sliderSolutions =
    data?.business_area_solutions?.length
      ? data.business_area_solutions
      : solutions;

  // Swiper only loops when there are more slides than fit on screen, so repeat
  // the solutions until there are enough. Pagination still shows one bullet
  // per real solution.
  const solutionCount = sliderSolutions.length;
  const shouldLoop = solutionCount > 3;
  const loopSolutions = [];
  while (shouldLoop && loopSolutions.length < MIN_LOOP_SLIDES) {
    loopSolutions.push(...sliderSolutions);
  }
  const renderedSolutions = shouldLoop ? loopSolutions : sliderSolutions;

  function syncBullets(swiper) {
    swiper.pagination?.bullets?.forEach((bullet, index) => {
      bullet.classList.toggle(
        "swiper-pagination-bullet-active",
        index === swiper.realIndex % solutionCount
      );
    });
  }

  return (
    <section className="w-full overflow-hidden pt-[60px] pb-0 md:pt-[120px]">
      <div className="web-width mx-auto px-6">
        <div className="mb-10 flex flex-col items-center text-center md:mb-16">
          {text_above_title && (
            <motion.p
              className="ff-larken mb-4 text-[16px] font-light leading-normal text-(--color-body)"
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              viewport={{ once: true }}
            >
              {text_above_title}
            </motion.p>
          )}

          {title && (
            <motion.div
              className="section-heading h2 max-w-[920px] text-2xl font-regular leading-[1.3] text-(--color-body) md:text-3xl lg:text-[36px]"
              dangerouslySetInnerHTML={{ __html: title }}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
              viewport={{ once: true }}
            />
          )}
        </div>
      </div>

      {sliderSolutions.length > 0 && (
        <motion.div
          ref={sliderRef}
          className="w-full"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1 }}
          viewport={{ once: true }}
        >
          <Swiper
            modules={[Pagination, Autoplay]}
            loop={shouldLoop}
            autoplay={
              shouldLoop
                ? { delay: 2000, disableOnInteraction: false, pauseOnMouseEnter: true }
                : false
            }
            onPaginationUpdate={syncBullets}
            onSlideChange={syncBullets}
            className="panea-testimonial-slider panea-solution-slider"
            slidesPerView="auto"
            slidesOffsetBefore={sliderSideOffset}
            slidesOffsetAfter={sliderSideOffset}
            spaceBetween={12}
            pagination={{
              clickable: true,
              enabled: true,
              renderBullet: (index, className) =>
                `<span class="${className}"${
                  index >= solutionCount ? ' style="display:none"' : ""
                }></span>`,
            }}
            breakpoints={{
              768: {
                spaceBetween: 14,
                allowTouchMove: true,
                pagination: { enabled: true },
              },
              1024: {
                spaceBetween: 16,
                allowTouchMove: true,
                pagination: { enabled: true },
              },
              // From this width three 416px slides fit (3 × 416 + 2 × 16 + 2 × 24),
              // so there is nothing to slide unless there are more than three.
              1328: {
                spaceBetween: 16,
                allowTouchMove: sliderSolutions.length > 3,
                pagination: { enabled: sliderSolutions.length > 3 },
              },
            }}
          >
            {renderedSolutions.map((row, index) => {
              const solution = row?.solution || row;

              if (!solution) return null;

              return (
                <SwiperSlide
                  key={`${
                    solution?.id || solution?.ID || solution?.slug || "slide"
                  }-${index}`}
                  className="!h-auto"
                  style={{ width: "min(416px, calc(100vw - 48px))" }}
                >
                  <SolutionSlideCard row={row} lang={lang} />
                </SwiperSlide>
              );
            })}
          </Swiper>
        </motion.div>
      )}
    </section>
  );
}
