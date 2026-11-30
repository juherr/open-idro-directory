import { escapeHtml } from "../html.ts";
import { SHARED_COPY } from "../i18n/shared.ts";
import { LAYOUT_CONSTANTS } from "../layout/nav.ts";
import { siteTitle } from "../site.ts";
import { ERROR_CACHE_CONTROL } from "./cache.ts";
import { COUNTRY_COPY } from "./copy.ts";

/**
 * The error page of `/countries/*`, ported from the legacy `renderErrorPage`
 * (`apps/api/src/http/pages/country-page.ts`): always English, whatever `?lang`
 * asked for, and plain HTML with no script, so it is built here rather than on
 * `BaseLayout`, whose language switch carries one.
 */
export interface ErrorPageInput {
  status: number;
  message: string;
  requestId: string;
}

const ERROR_TITLES: Record<number, string> = {
  400: "Conflicting country",
  404: "Page not found",
  503: "Data temporarily unavailable",
};
const FALLBACK_TITLE = "Something went wrong";

/**
 * The English shell of the country page, from the dictionaries its header and
 * footer use. Only the error page's own lines, which exist in English only,
 * are written here.
 */
const SHELL = {
  nav: {
    explorer: COUNTRY_COPY.en.nav.explorer,
    countries: SHARED_COPY.en.nav.countries,
    trust: SHARED_COPY.en.nav.trust,
    api: COUNTRY_COPY.en.nav.api,
  },
  browseCountries: "Browse countries",
  searchAll: "Search all identifiers",
  requestId: "Request id:",
  disclaimer: COUNTRY_COPY.en.disclaimer,
} as const;

export function renderErrorPage({ status, message, requestId }: ErrorPageInput): string {
  const title = escapeHtml(ERROR_TITLES[status] ?? FALLBACK_TITLE);
  const site = escapeHtml(siteTitle);
  const nav = {
    explorer: escapeHtml(SHELL.nav.explorer),
    countries: escapeHtml(SHELL.nav.countries),
    trust: escapeHtml(SHELL.nav.trust),
    api: escapeHtml(SHELL.nav.api),
  };
  const { docsHref, githubHref, githubLabel } = LAYOUT_CONSTANTS;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title} - ${site}</title>
    <link rel="icon" type="image/png" href="/assets/favicon.png" />
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <div class="site-shell">
      <nav class="topbar">
        <div class="topbar-inner">
          <a class="brand" href="/" aria-label="${site}">
            <span class="brand-name">${site}</span>
          </a>
          <div class="nav-links">
            <a href="/explore/">${nav.explorer}</a>
            <a href="/#pays">${nav.countries}</a>
            <a href="/#sources">${nav.trust}</a>
            <a class="nav-muted" href="${docsHref}">${nav.api}</a>
          </div>
        </div>
      </nav>
      <main class="content country-page">
        <header class="page-header">
          <h1 class="page-title">${title}</h1>
          <p class="page-subtitle">${escapeHtml(message)}</p>
        </header>
        <p><a class="text-link" href="/#pays">${SHELL.browseCountries}</a></p>
        <p><a class="text-link" href="/explore/">${SHELL.searchAll}</a></p>
        <p class="country-page-meta">${SHELL.requestId} ${escapeHtml(requestId)}</p>
      </main>
      <footer class="site-footer">
        <div class="footer-inner">
          <div class="footer-about">
            <p>${escapeHtml(SHELL.disclaimer)}</p>
          </div>
          <div class="footer-links">
            <div>
              <a href="/explore/">${nav.explorer}</a>
              <a href="/#pays">${nav.countries}</a>
              <a href="${githubHref}" rel="noreferrer">${escapeHtml(githubLabel)}</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  </body>
</html>
`;
}

/** The error answer: `no-store`, no ETag, no dataset release, so it is never revalidated with a 304. */
export function errorPageResponse(input: ErrorPageInput): Response {
  return new Response(renderErrorPage(input), {
    status: input.status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": ERROR_CACHE_CONTROL,
      "X-Request-Id": input.requestId,
    },
  });
}
