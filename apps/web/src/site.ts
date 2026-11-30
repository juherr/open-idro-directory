/** Public name of the website, shared by the page titles. */
export const siteTitle = "Open IDRO Directory";

/** The landing page description; English, as the legacy `index.html` has it. */
export const siteDescription =
  "Open directory for European e-mobility identifiers aggregated from official IDRO registries.";

/**
 * The published origin of the website. Every absolute self URL of a page
 * (canonical, `hreflang` alternates, `og:url`, JSON-LD breadcrumbs, the link
 * to the other language) starts with it, whatever host served the request:
 * a `workers.dev` preview then points search engines at production rather
 * than at itself.
 */
export const siteOrigin = "https://idro.juherr.dev";
