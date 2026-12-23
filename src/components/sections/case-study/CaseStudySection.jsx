"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import Image from "next/image";
import ArrowSvg from "../../../../public/right-arrow.svg";
import { DEFAULT_LANG } from "@/config";
import CaseStudiesSlider from "../home/CaseStudiesSlider";

const SECTION_LABELS = {
  en: {
    label: "How we create value for our clients",
    title: "Our successful projects delivered together with our clients",
    cta: "See previous projects",
  },
  sv: {
    label: "Hur vi skapar värde för våra kunder",
    title: "Våra framgångsrika projekt levererade tillsammans med våra kunder",
    cta: "Se tidigare projekt",
  },
};

export default function CaseStudySection({
  data,
  lang = DEFAULT_LANG,
  prefetchedCases,
  currentSlug = "",
}) {
  const cases = prefetchedCases || [];

  const { cta_url_copy, cta_url } = data || {};

  const labels = SECTION_LABELS[lang] || SECTION_LABELS.en;
  const label = labels.label;
  const sectionTitle = labels.title;
  const cta_text = labels.cta;
  const cmsUrl = cta_url_copy || cta_url;
  // English case pages have the Swedish "/cases/" saved in WordPress.
  const ctaUrl = cmsUrl && lang === "en" ? "/en/cases" : cmsUrl;

  if (!cases.length) return null;

  return (
    <section
      id="case-study-section"
      className="w-full overflow-hidden pt-[60px] pb-[60px]"
    >
      <div className="web-width-sm mx-auto px-6">
        <div className="mb-10 flex flex-col items-center text-center md:mb-16">
          {label && (
            <motion.p
              className="cases-subheading ff-larken mb-4 text-[16px] font-light leading-normal text-(--color-body)"
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              viewport={{ once: true }}
            >
              {label}
            </motion.p>
          )}

          {sectionTitle && (
            <motion.div
              className="cases-heading section-heading h2 max-w-[920px] text-2xl font-regular leading-[1.3] text-(--color-body) md:text-3xl lg:text-[36px]"
              dangerouslySetInnerHTML={{ __html: sectionTitle }}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
              viewport={{ once: true }}
            />
          )}

          {cta_text && ctaUrl && (
            <motion.div
              className="cases-cta mt-6"
              initial={{ opacity: 0, y: 10 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.2 }}
              viewport={{ once: true }}
            >
              <Link
                href={ctaUrl}
                className="group inline-flex items-center text-xs font-normal text-(--color-body) transition-all"
              >
                <span className="relative pb-[2px]">
                  {cta_text}
                  <span className="absolute bottom-0 left-0 h-[1px] w-full bg-(--color-dark) transition-all duration-300 ease-out group-hover:w-[calc(100%+22px)]" />
                </span>
                <span className="ml-2 transition-transform duration-300 ease-out group-hover:translate-x-1.5">
                  <Image src={ArrowSvg} alt="arrow" width={13} height={15} />
                </span>
              </Link>
            </motion.div>
          )}
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.1 }}
        viewport={{ once: true }}
      >
        <CaseStudiesSlider
          cases={cases}
          lang={lang}
          excludeSlug={currentSlug}
        />
      </motion.div>
    </section>
  );
}
