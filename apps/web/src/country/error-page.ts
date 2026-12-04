import { escapeHtml } from "../html.ts";
import { SHARED_COPY } from "../i18n/shared.ts";
import { LAYOUT_CONSTANTS } from "../layout/nav.ts";
import { siteTitle } from "../site.ts";
import { ERROR_CACHE_CONTROL } from "./cache.ts";
import { COUNTRY_COPY } from "./copy.ts";

/**
 * The error page of `/countries/*`, ported from the legacy `renderErrorPage`
 * of the API Worker's country pages (removed in #144): always English, whatever `?lang`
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
 * The error page's own lines, which exist in English only. Its header and
 * footer take theirs from the dictionaries of the country page.
 */
const SHELL = {
  browseCountries: "Browse countries",
  searchAll: "Search all identifiers",
  requestId: "Request id:",
} as const;

/** The legacy `onError` message for any failure that is not an `ApiError`. */
const INTERNAL_ERROR_MESSAGE = "Unexpected server failure.";

export function renderErrorPage({ status, message, requestId }: ErrorPageInput): string {
  const title = escapeHtml(ERROR_TITLES[status] ?? FALLBACK_TITLE);
  const site = escapeHtml(siteTitle);
  const country = COUNTRY_COPY.en;
  const shared = SHARED_COPY.en.nav;
  const nav = {
    explorer: escapeHtml(country.nav.explorer),
    countries: escapeHtml(shared.countries),
    trust: escapeHtml(shared.trust),
    api: escapeHtml(country.nav.api),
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
      <header class="topbar">
        <nav class="topbar-inner">
          <a class="brand" href="/" aria-label="${site}">
            <span class="brand-name">${site}</span>
          </a>
          <div class="nav-links">
            <a href="/explore/">${nav.explorer}</a>
            <a href="/#pays">${nav.countries}</a>
            <a href="/#sources">${nav.trust}</a>
            <a class="nav-muted" href="${docsHref}">${nav.api}</a>
          </div>
        </nav>
      </header>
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
            <p>${escapeHtml(country.disclaimer)}</p>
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

/**
 * The legacy 500 page for an unexpected failure, logged as the legacy
 * `onError` does, since the page shows only a fixed message.
 */
export function internalErrorResponse(
  request: Request,
  error: unknown,
  requestId: string = crypto.randomUUID(),
): Response {
  console.error(
    JSON.stringify({
      requestId,
      route: new URL(request.url).pathname,
      status: 500,
      errorCode: "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  return errorPageResponse({ status: 500, message: INTERNAL_ERROR_MESSAGE, requestId });
}
