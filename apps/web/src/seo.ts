import type { Lang } from "./i18n/lang.ts";
import { siteTitle } from "./site.ts";

/** The `<head>` of a page, before the layout renders it. */
export interface HeadInput {
  title: string;
  description: string;
  /** The canonical URL of the page; no `<link rel="canonical">` when absent. */
  canonical?: string;
  /** The URL of each language version; no `hreflang` links when absent. */
  alternates?: { en: string; fr: string; xDefault: string };
  /** The page URL and language for Open Graph; no `og:*` tags when absent. */
  openGraph?: { url: string; locale: Lang };
  /** Structured data for a JSON-LD script; no script when absent. */
  jsonLd?: unknown;
}

export interface HeadLink {
  rel: "canonical" | "alternate";
  href: string;
  hreflang?: "en" | "fr" | "x-default";
}

export interface HeadMeta {
  property: string;
  content: string;
}

/** What the layout renders in `<head>`, in order. */
export interface HeadModel {
  title: string;
  description: string;
  links: HeadLink[];
  meta: HeadMeta[];
  /** The JSON-LD text, already escaped for a `<script>` element. */
  jsonLd?: string;
}

const OG_LOCALES: Record<Lang, string> = { en: "en_GB", fr: "fr_FR" };
const OTHER_LANGUAGE: Record<Lang, Lang> = { en: "fr", fr: "en" };

/**
 * JSON text for a `<script type="application/ld+json">` element. Every `<`
 * is escaped as `\u003c`, which JSON reads back unchanged, so no value can
 * close the tag or open a comment, as the legacy country page does.
 */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/**
 * The head model of a page. Each optional part of `input` adds its tags, in
 * the order of the legacy country page; an absent part adds none.
 */
export function buildHead(input: HeadInput): HeadModel {
  const links: HeadLink[] = [];
  if (input.canonical !== undefined) links.push({ rel: "canonical", href: input.canonical });
  if (input.alternates) {
    const { en, fr, xDefault } = input.alternates;
    links.push(
      { rel: "alternate", hreflang: "en", href: en },
      { rel: "alternate", hreflang: "fr", href: fr },
      { rel: "alternate", hreflang: "x-default", href: xDefault },
    );
  }

  const meta: HeadMeta[] = [];
  if (input.openGraph) {
    const { url, locale } = input.openGraph;
    meta.push(
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: siteTitle },
      { property: "og:title", content: input.title },
      { property: "og:description", content: input.description },
      { property: "og:url", content: url },
      { property: "og:locale", content: OG_LOCALES[locale] },
      { property: "og:locale:alternate", content: OG_LOCALES[OTHER_LANGUAGE[locale]] },
    );
  }

  const head: HeadModel = { title: input.title, description: input.description, links, meta };
  if (input.jsonLd !== undefined) head.jsonLd = jsonLdText(input.jsonLd);
  return head;
}
