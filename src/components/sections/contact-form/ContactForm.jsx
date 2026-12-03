"use client";

import { DEFAULT_LANG } from "@/config";
import { useEffect, useId, useMemo, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  getCf7FormSchema,
  submitCf7Direct,
  submitCf7FormProxy,
} from "@/lib/api";
import NewsletterIcon from "../../../../public/newsletter-icon.svg";

function parsePipeOption(value = "") {
  const text = String(value);
  const separatorIndex = text.indexOf("|");

  if (separatorIndex === -1) {
    return {
      label: text.trim(),
      value: text.trim(),
      hasPipe: false,
    };
  }

  const label = text.slice(0, separatorIndex).trim();

  return {
    label,
    value: label,
    pipeValue: text.slice(separatorIndex + 1).trim(),
    hasPipe: true,
  };
}

function getSelectOption(option) {
  if (typeof option === "string" || typeof option === "number") {
    return parsePipeOption(option);
  }

  const rawLabel =
    option?.label ||
    option?.text ||
    option?.title ||
    option?.name ||
    "";
  const rawValue =
    option?.value ||
    option?.option_value ||
    option?.raw_value ||
    "";
  const parsedLabel = parsePipeOption(rawLabel);

  if (parsedLabel.hasPipe) {
    return parsedLabel;
  }

  if (rawValue) {
    const parsedValue = parsePipeOption(rawValue);

    return {
      label: parsedLabel.label || parsedValue.label,
      value: parsedValue.value,
    };
  }

  return parsedLabel;
}

// Hidden CF7 select that routes the enquiry: the Mail tab sends to
// [business_area], and CF7 swaps the submitted label for the e-mail
// addresses after its "|". So the label (never the e-mail) is sent, picked
// from the page slug. Add a language here (e.g. en) to enable it elsewhere.
const BUSINESS_AREA_FIELD = "business_area";
const BUSINESS_AREA_BY_SLUG = {
  sv: {
    fallback: "Kontor & arbetsplats",
    slugs: {
      "kontor-och-arbetsplats": "Kontor & arbetsplats",
      "kontor-arbetsplatser": "Kontor & arbetsplats",
      hotell: "Hotell",
      restaurang: "Restaurang",
      cafe: "Café",
      "bageri-konditori": "Bageri & konditori",
      livsmedelsindustri: "Livsmedelsindustri",
    },
  },
  en: {
    fallback: "Offices & workplaces",
    slugs: {
      offices: "Offices & workplaces",
      hotels: "Hotels",
      restaurant: "Restaurant",
      cafe: "Cafe",
      "bakery-pastry-shop": "Bakery & pastry shop",
      "food-industry": "Food industry",
    },
  },
};

function isBusinessAreaField(field) {
  const classes = Array.isArray(field?.options) ? field.options.map(String) : [];
  return (
    field?.key === BUSINESS_AREA_FIELD ||
    classes.includes("class:hidden-field") ||
    String(field?.class || "").split(/\s+/).includes("hidden-field")
  );
}

function getBusinessAreaLabel(pathname, lang) {
  const config = BUSINESS_AREA_BY_SLUG[lang];
  if (!config) return "";

  const slug = String(pathname || "").split("/").filter(Boolean).pop() || "";
  return config.slugs[slug] || config.fallback;
}

function isFileField(field) {
  return String(field?.type || "").replace("*", "") === "file";
}

// CF7 file tags carry options like "limit:5mb" and "filetypes:pdf|doc"; the
// schema may expose them as fields or inside the options array.
function getFileRules(field) {
  const opts = Array.isArray(field?.options) ? field.options.map(String) : [];
  const findOpt = (name) =>
    opts.find((o) => o.startsWith(`${name}:`))?.slice(name.length + 1);

  const rawTypes = field?.filetypes || findOpt("filetypes") || "";
  const extensions = (Array.isArray(rawTypes) ? rawTypes : String(rawTypes).split("|"))
    .map((t) => t.trim().toLowerCase().replace(/^\./, ""))
    .filter(Boolean);

  const rawLimit = String(field?.limit || findOpt("limit") || "").toLowerCase();
  const match = rawLimit.match(/^(\d+(?:\.\d+)?)\s*(kb|mb)?$/);
  const multiplier = { kb: 1024, mb: 1024 * 1024 }[match?.[2]] || 1;
  const maxBytes = match ? Number(match[1]) * multiplier : 0;

  return { extensions, maxBytes, limitLabel: rawLimit };
}

function isAcceptanceField(field) {
  return String(field?.type || "").replace("*", "") === "acceptance";
}

// labelHtml comes from CF7 (already kses'd by the endpoint). Force every link
// to open in a new tab; the first duplicate attribute wins, so ours go first.
function acceptanceLabelHtml(field) {
  const html = field?.labelHtml;
  if (!html) return "";
  return String(html).replace(
    /<a\s/gi,
    '<a target="_blank" rel="noopener noreferrer" ',
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Unticked checkbox for a CF7 [acceptance] field. Sends "1" when ticked.
function AcceptanceField({ field, value, setValue, error, variant, idPrefix }) {
  const isFooter = variant === "footer";
  const dark = isFooter || variant === "solution";
  const inputId = `${idPrefix}-${field.key}`;
  const errorId = `${inputId}-error`;
  const html = acceptanceLabelHtml(field);
  const textClass = dark ? "text-white/70" : "text-black/70";
  const linkClass = dark
    ? "[&_a]:underline [&_a]:transition-colors [&_a:hover]:text-white"
    : "[&_a]:underline";

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        <input
          id={inputId}
          name={field.key}
          type="checkbox"
          checked={value === "1"}
          onChange={(e) => setValue(field.key, e.target.checked ? "1" : "")}
          aria-required={field.required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`mt-[3px] h-4 w-4 shrink-0 cursor-pointer ${
            dark ? "accent-[#B8D1D1]" : "accent-(--color-brand)"
          }`}
        />
        {html ? (
          <label
            htmlFor={inputId}
            className={`text-sm leading-snug ${textClass} ${linkClass}`}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <label htmlFor={inputId} className={`text-sm leading-snug ${textClass}`}>
            {field.label || field.key}
          </label>
        )}
      </div>
      {error ? (
        <p
          id={errorId}
          className={`text-xs ${dark ? "text-red-300" : "text-red-600"}`}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

// Browser autofill hints, guessed from the CF7 field type and name.
function getAutoComplete(field) {
  const key = String(field?.key || "").toLowerCase();
  if (field?.type === "email") return "email";
  if (field?.type === "tel") return "tel";
  if (key.includes("company")) return "organization";
  if (key.includes("name")) return "name";
  return undefined;
}

function Field({
  field,
  value,
  setValue,
  error,
  variant = "default",
  lang = DEFAULT_LANG,
  idPrefix = "cf7",
}) {
  const isSolution = variant === "solution";
  const common = isSolution
    ? "w-full border-0 border-b bg-transparent px-0 py-3 text-sm text-white outline-none placeholder:text-white/55 " +
      (error ? "border-red-400" : "border-white/25 focus:border-white/55")
    : "w-full rounded-md border px-4 py-3 text-sm outline-none " +
      (error ? "border-red-500" : "border-black/15 focus:border-black/30");
  const labelClass = isSolution
    ? "text-sm font-medium text-white/60"
    : "text-sm font-medium";
  const errorClass = isSolution ? "text-xs text-red-300" : "text-xs text-red-600";

  const label = field.label || field.key;
  const hasPlaceholder = Boolean(field.placeholder);
  const visibleLabelClass = hasPlaceholder ? "sr-only" : labelClass;
  const inputId = `${idPrefix}-${field.key}`;
  const errorId = `${inputId}-error`;
  const a11yProps = {
    id: inputId,
    name: field.key,
    "aria-required": field.required || undefined,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  };
  const errorNode = error ? (
    <p id={errorId} className={errorClass}>
      {error}
    </p>
  ) : null;

  if (isAcceptanceField(field)) {
    return (
      <AcceptanceField
        field={field}
        value={value}
        setValue={setValue}
        error={error}
        variant={variant}
        idPrefix={idPrefix}
      />
    );
  }

  if (field.type === "textarea") {
    return (
      <div className="space-y-2">
        <label htmlFor={inputId} className={visibleLabelClass}>
          {label} {field.required ? "*" : ""}
        </label>
        <textarea
          {...a11yProps}
          className={common + " min-h-[90px]"}
          value={value || ""}
          placeholder={field.placeholder || ""}
          onChange={(e) => setValue(field.key, e.target.value)}
        />
        {errorNode}
      </div>
    );
  }

  if (field.type === "select") {
    return (
      <div className="space-y-2">
        <label htmlFor={inputId} className={`block ${visibleLabelClass}`}>
          {label} {field.required ? "*" : ""}
        </label>
        {/* Select and file rows share a fixed height so their underlines line up. */}
        <select
          {...a11yProps}
          className={
            common +
            " h-12 py-0" +
            (isSolution && !value ? " !text-white/55" : "")
          }
          value={value || ""}
          onChange={(e) => setValue(field.key, e.target.value)}
        >
          <option value="" className="bg-[#f2ebe2] text-[#1e2e31]">
            {field.placeholder || (lang === "sv" ? "Välj" : "Select")}
          </option>
          {(field.options || []).map((opt, idx) => {
            const option = getSelectOption(opt);

            return (
              <option
                key={`${option.value}-${idx}`}
                value={option.value}
                className="bg-[#f2ebe2] text-[#1e2e31]"
              >
                {option.label}
              </option>
            );
          })}
        </select>
        {errorNode}
      </div>
    );
  }

  if (isFileField(field)) {
    const { extensions } = getFileRules(field);
    const isSv = lang === "sv";

    // The native file input's button and "No file chosen" text follow the
    // browser's language, so it is hidden and replaced with translated UI.
    return (
      <div className="space-y-2">
        <span className={`block ${labelClass}`}>
          {label} {field.required ? "*" : ""}
        </span>
        <label
          htmlFor={inputId}
          className={common + " flex h-12 cursor-pointer items-center gap-4 py-0"}
        >
          <span
            className={`shrink-0 rounded-sm px-2 text-sm leading-5 font-normal ${
              isSolution ? "bg-white/10 text-white/55" : "bg-black/10 text-black/55"
            }`}
          >
            {isSv ? "Ladda upp fil" : "Upload file"}
          </span>
          <span className={`truncate leading-5 ${isSolution ? "text-white/55" : "text-black/55"}`}>
            {value?.name || (isSv ? "Ingen fil vald" : "No file chosen")}
          </span>
        </label>
        <input
          {...a11yProps}
          className="sr-only"
          type="file"
          accept={extensions.map((ext) => `.${ext}`).join(",") || undefined}
          onChange={(e) => setValue(field.key, e.target.files?.[0] || null)}
        />
        {errorNode}
      </div>
    );
  }

  // default input: text/email/tel/url
  const type = ["email", "tel", "url"].includes(field.type)
    ? field.type
    : "text";

  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className={visibleLabelClass}>
        {label} {field.required ? "*" : ""}
      </label>
      <input
        {...a11yProps}
        className={common}
        type={type}
        autoComplete={getAutoComplete(field)}
        value={value || ""}
        placeholder={field.placeholder || ""}
        onChange={(e) => setValue(field.key, e.target.value)}
      />
      {errorNode}
    </div>
  );
}

export default function ContactForm({
  formId = 982,
  lang = DEFAULT_LANG,
  variant = "default",
  className = "",
  showTitle = false,
  formTitle = "",
  submitLabel,
}) {
  const isSv = lang === "sv";
  const t = {
    submit: isSv ? "Skicka meddelande" : "Send message",
    sending: isSv ? "Skickar…" : "Sending…",
    loading: isSv ? "Laddar formulär…" : "Loading form…",
    sent: isSv ? "Tack! Ditt meddelande har skickats." : "Thank you! Your message has been sent.",
    sendFailed: isSv
      ? "Det gick inte att skicka. Försök igen."
      : "Failed to send. Please try again.",
    required: isSv ? "Detta fält är obligatoriskt" : "This field is required",
    invalidEmail: isSv ? "Ange en giltig e-postadress" : "Please enter a valid email address",
    acceptRequired: isSv
      ? "Du måste godkänna för att prenumerera."
      : "Please tick the box to subscribe.",
  };
  // Unique per form instance, so two forms on one page never share input ids.
  const idPrefix = `cf7-${useId().replace(/:/g, "")}`;
  const [schema, setSchema] = useState(null);
  const [values, setValues] = useState({});
  const [errors, setErrors] = useState({});
  // File inputs can't be cleared through state, so bump this to remount them.
  const [resetKey, setResetKey] = useState(0);
  const [state, setState] = useState({
    loading: true,
    submitting: false,
    ok: false,
    msg: "",
  });

  const fields = useMemo(() => schema?.fields || [], [schema]);
  const pathname = usePathname();
  const businessAreaField = fields.find(isBusinessAreaField);
  const businessArea = businessAreaField
    ? getBusinessAreaLabel(pathname, lang)
    : "";

  useEffect(() => {
    let alive = true;

    if (variant === "footer") {
      const footerField = {
        key: "your-email",
        type: "email",
        required: true,
        label: lang === "sv" ? "Emailadress" : "Email address",
        placeholder: lang === "sv" ? "Emailadress" : "Email address",
      };

      setSchema({
        fields: [footerField],
        hidden: {
          _wpcf7: String(formId),
          _wpcf7_locale: lang === "sv" ? "sv_SE" : "en_US",
          _wpcf7_unit_tag: `wpcf7-f${formId}-o1`,
          _wpcf7_container_post: "0",
          wpml_language: lang,
        },
      });
      setValues({ [footerField.key]: "" });
      setState({ loading: false, submitting: false, ok: false, msg: "" });

      // The email field above renders instantly. Fetch the real form in the
      // background and add any consent (acceptance) fields it defines. If
      // the fetch fails, the form works as before without them.
      getCf7FormSchema(formId, lang)
        .then((data) => {
          if (!alive) return;
          const extra = (data?.fields || []).filter(isAcceptanceField);
          if (!extra.length) return;
          setSchema((prev) =>
            prev ? { ...prev, fields: [...prev.fields, ...extra] } : prev,
          );
          setValues((prev) => {
            const next = { ...prev };
            extra.forEach((f) => {
              if (!(f.key in next)) next[f.key] = "";
            });
            return next;
          });
        })
        .catch(() => {});

      return () => {
        alive = false;
      };
    }

    (async () => {
      try {
        setState({ loading: true, submitting: false, ok: false, msg: "" });
        const data = await getCf7FormSchema(formId, lang);
        if (!alive) return;

        setSchema(data);

        const initial = {};
        (data.fields || []).forEach((f) => (initial[f.key] = ""));
        setValues(initial);

        setState({ loading: false, submitting: false, ok: false, msg: "" });
      } catch (e) {
        if (!alive) return;
        setState({
          loading: false,
          submitting: false,
          ok: false,
          msg:
            lang === "sv"
              ? "Formuläret kunde inte laddas."
              : "Failed to load form.",
        });
      }
    })();

    return () => {
      alive = false;
    };
  }, [formId, lang, variant]);

  function setValue(key, val) {
    setValues((p) => ({ ...p, [key]: val }));
    setErrors((p) => ({ ...p, [key]: "" }));
  }

  function validate() {
    const next = {};
    for (const f of fields) {
      // Filled from the page path on submit, never by the visitor.
      if (isBusinessAreaField(f)) continue;

      if (isAcceptanceField(f)) {
        if (f.required && values[f.key] !== "1") {
          next[f.key] = variant === "footer" ? t.acceptRequired : t.required;
        }
        continue;
      }

      if (isFileField(f)) {
        const file = values[f.key];
        if (!file) {
          if (f.required) next[f.key] = t.required;
          continue;
        }

        const { extensions, maxBytes, limitLabel } = getFileRules(f);
        const ext = file.name.split(".").pop().toLowerCase();
        if (extensions.length && !extensions.includes(ext)) {
          next[f.key] =
            lang === "sv"
              ? `Filtypen stöds inte. Tillåtna: ${extensions.join(", ")}`
              : `File type not allowed. Allowed: ${extensions.join(", ")}`;
        } else if (maxBytes && file.size > maxBytes) {
          next[f.key] =
            lang === "sv"
              ? `Filen är för stor (max ${limitLabel})`
              : `File is too large (max ${limitLabel})`;
        }
        continue;
      }

      const v = (values[f.key] || "").toString().trim();
      if (!v) {
        if (f.required) next[f.key] = t.required;
        continue;
      }
      // The form uses noValidate, so check e-mail format here instead of
      // leaving it to the browser's own (untranslated) popup.
      if (f.type === "email" && !EMAIL_RE.test(v)) {
        next[f.key] = t.invalidEmail;
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmit(e) {
    e.preventDefault();
    setState((s) => ({ ...s, submitting: true, ok: false, msg: "" }));

    if (!validate()) {
      setState((s) => ({
        ...s,
        submitting: false,
        ok: false,
        msg: isSv
          ? "Vänligen kontrollera de markerade fälten."
          : "Please check the highlighted fields.",
      }));
      return;
    }

    // Transform payload to match backend expectations
    const transformedValues = Object.keys(values).reduce((acc, key) => {
      const value = values[key];
      acc[key] = value instanceof Blob ? value : value?.toString().trim();
      return acc;
    }, {});
    if (businessAreaField && businessArea) {
      transformedValues[businessAreaField.key] = businessArea;
    }
    const hasFile = Object.values(transformedValues).some(
      (value) => value instanceof Blob,
    );

    try {
      let res;
      try {
        // Primary: direct CF7 submit
        res = await submitCf7Direct(
          formId,
          schema?.hidden || {},
          transformedValues,
        );
      } catch (directErr) {
        const directStatus = directErr?.cf7?.status;
        const directMessage = (directErr?.message || "").toLowerCase();
        const isNetworkError =
          directErr?.name === "TypeError" ||
          directMessage.includes("failed to fetch") ||
          directMessage.includes("networkerror");

        // The proxy sends JSON, so it can't carry file uploads.
        if (directStatus || !isNetworkError || hasFile) {
          throw directErr;
        }

        // Fallback: proxy submit (only if direct failed due to network/CORS)
        res = await submitCf7FormProxy(formId, {
          lang,
          values: transformedValues,
        });
      }

      const okMessage =
        res?.message ||
        res?.cf7?.message ||
        schema?.settings?.successMessage ||
        t.sent;

      setState({
        loading: false,
        submitting: false,
        ok: true,
        msg: okMessage,
      });

      // Reset form values
      const reset = {};
      fields.forEach((f) => (reset[f.key] = ""));
      setValues(reset);
      setResetKey((k) => k + 1);
    } catch (err) {
      // If CF7 validation errors come back, map them
      const cf7 = err?.cf7;
      // Errors for fields that aren't on screen (e.g. the hidden
      // business_area select) are added to the main message instead.
      const hiddenErrors = [];
      if (
        cf7?.status === "validation_failed" &&
        Array.isArray(cf7?.invalid_fields)
      ) {
        const visibleKeys = new Set(
          fields.filter((f) => !isBusinessAreaField(f)).map((f) => f.key),
        );
        const next = {};
        cf7.invalid_fields.forEach((f) => {
          if (!f?.field) return;
          const message = f?.message || "Invalid";
          if (visibleKeys.has(f.field)) next[f.field] = message;
          else hiddenErrors.push(message);
        });
        setErrors(next);
      }

      const baseMsg = err?.message || err?.error || t.sendFailed;
      setState({
        loading: false,
        submitting: false,
        ok: false,
        msg: hiddenErrors.length
          ? `${baseMsg} ${hiddenErrors.join(" ")}`
          : baseMsg,
      });
    }
  }

  if (state.loading)
    return (
      <div
        className={`flex items-center gap-3 py-10 text-sm ${
          variant === "solution" ? "text-white/65" : "text-gray-500"
        }`}
      >
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-[var(--color-brand)]" />
        {t.loading}
      </div>
    );

  if (variant === "footer") {
    const emailField =
      fields.find((field) => field.type === "email") || fields[0];
    const emailError = emailField ? errors[emailField.key] : "";
    const acceptanceFields = fields.filter(isAcceptanceField);
    const hasAcceptanceError = acceptanceFields.some((f) => errors[f.key]);
    // The checkbox shows its own error, so skip the generic "check fields" text.
    const footerMsg = emailError || (hasAcceptanceError ? "" : state.msg);

    return (
      <form onSubmit={onSubmit} className={className} noValidate>
        <div
          className={`mt-10 flex items-center justify-between border-b pb-4 ${
            emailError ? "border-red-300" : "border-white/20"
          }`}
        >
          {emailField && (
            <>
              <label htmlFor="footer-contact-email" className="sr-only">
                {emailField.label}
              </label>
              <input
                id="footer-contact-email"
                name={emailField.key}
                type="email"
                autoComplete="email"
                required
                value={values[emailField.key] || ""}
                onChange={(event) => setValue(emailField.key, event.target.value)}
                placeholder={emailField.placeholder}
                className="w-full bg-transparent text-white outline-none placeholder:text-white"
              />
            </>
          )}
          <button
            type="submit"
            disabled={state.submitting}
            aria-label={lang === "sv" ? "Prenumerera" : "Subscribe"}
            className="ml-4 shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Image
              src={NewsletterIcon}
              alt=""
              width={14}
              height={14}
              className="h-[14px] w-[14px]"
            />
          </button>
        </div>

        {acceptanceFields.map((f) => (
          <div key={f.key} className="mt-4">
            <AcceptanceField
              field={f}
              value={values[f.key]}
              setValue={setValue}
              error={errors[f.key]}
              variant="footer"
              idPrefix="footer-contact"
            />
          </div>
        ))}

        {footerMsg && (
          <p
            role="status"
            aria-live="polite"
            className={`mt-3 text-sm ${state.ok ? "text-[#B8D1D1]" : "text-red-300"}`}
          >
            {footerMsg}
          </p>
        )}
      </form>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className={`${variant === "solution" ? "space-y-8" : "space-y-5"} ${className}`}
    >
      {showTitle && (formTitle || schema?.title) ? (
        <h3 className="ff-larken mb-10 text-center text-[28px] font-light leading-tight text-white md:text-[34px]">
          {formTitle || schema?.title}
        </h3>
      ) : null}

      <div
        className={
          variant === "solution"
            ? "grid gap-x-4 gap-y-7 md:grid-cols-2"
            : "space-y-5"
        }
      >
        {fields.filter((f) => !isBusinessAreaField(f)).map((f) => (
          <div
            key={`${f.key}-${resetKey}`}
            className={
              variant === "solution" &&
              (f.type === "textarea" || isAcceptanceField(f))
                ? "md:col-span-2"
                : ""
            }
          >
            <Field
              field={f}
              value={values[f.key]}
              setValue={setValue}
              error={errors[f.key]}
              variant={variant}
              lang={lang}
              idPrefix={idPrefix}
            />
          </div>
        ))}
      </div>

      <button
        type="submit"
        disabled={state.submitting}
        className={`cursor-pointer
                    relative inline-flex items-center justify-center select-none
                    px-6 py-4
                    overflow-hidden
                    border border-transparent transition-colors duration-300 hover:border-(--color-brand) hover:bg-(--color-body) hover:text-(--color-brand)
                    disabled:opacity-50 disabled:cursor-not-allowed
                    ${
                      variant === "solution"
                        ? "w-[164px] rounded-[50px] bg-white text-(--color-body)"
                        : "w-[170px] rounded-sm bg-(--color-brand) text-white"
                    }`}
      >
        <span
          className="
                      text-[16px] leading-none
                      whitespace-nowrap"
        >
          {state.submitting ? t.sending : submitLabel || t.submit}
        </span>
      </button>

      {/* Per-form text: the <p class="form-privacy"> written in the CF7
          template, sent by the panea/v1/cf7-form endpoint as privacyHtml
          (already passed through wp_kses_post there). Shown directly below
          the submit button. */}
      {schema?.privacyHtml ? (
        <div
          className={`form-privacy text-sm [&_a]:underline ${
            variant === "solution" ? "text-white/60" : "text-black/60"
          }`}
          dangerouslySetInnerHTML={{ __html: schema.privacyHtml }}
        />
      ) : null}

      {state.msg ? (
        <p
          role="status"
          aria-live="polite"
          className={`text-sm ${
            variant === "solution"
              ? state.ok
                ? "text-[#B8D1D1]"
                : "text-red-300"
              : state.ok
                ? "text-green-700"
                : "text-red-700"
          }`}
        >
          {state.msg}
        </p>
      ) : null}
    </form>
  );
}
