/**
 * HTTP caching of the country pages (ADR 0001, § Cache).
 *
 * Bump `WEB_COUNTRY_PAGE_VERSION` whenever the page markup changes: the page
 * ETag covers it, so a markup-only deploy is never answered with a stale 304.
 */
export const WEB_COUNTRY_PAGE_VERSION = "1";

/**
 * Every successful HTML response the web Worker renders (ADR 0001, § Cache).
 * A browser copy is revalidated on every use: a fresh-but-old page could
 * reference hashed `/_astro/*` scripts a later deployment no longer serves,
 * and the deployment-aware ETag only helps when the browser asks. It is also
 * the Workers static assets default the prerendered pages already get.
 */
export const HTML_CACHE_CONTROL = "public, max-age=0, must-revalidate";

/** Errors are never stored, so a release that fixes them is seen at once. */
export const ERROR_CACHE_CONTROL = "no-store";

export interface PageEtagInputs {
  /**
   * The id of the web Worker version serving the page (`CF_VERSION_METADATA.id`,
   * which wrangler also provides locally: a random id per dev start). Every
   * deployment rebuilds the hashed `/_astro/*` scripts the page loads, so a
   * page from an earlier deployment must never be revalidated.
   */
  deploymentId: string;
  /** The markup version; defaults to `WEB_COUNTRY_PAGE_VERSION`. */
  version?: string;
}

/**
 * The page ETag: a SHA-256 of the API ETag of `/api/v1/countries/{code}` (it
 * covers the release id and the dataset checksum), the web Worker deployment
 * id, the markup version, and the page path with its sorted query, `lang`
 * included, so the English and French pages never revalidate each other.
 */
export async function pageEtag(
  apiEtag: string,
  url: URL,
  { deploymentId, version = WEB_COUNTRY_PAGE_VERSION }: PageEtagInputs,
): Promise<string> {
  const params = new URLSearchParams(url.searchParams);
  params.sort();
  const input = [apiEtag, deploymentId, version, url.pathname, params.toString()].join(":");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `"${hex}"`;
}

/**
 * Evaluates an If-None-Match header against the current ETag (RFC 9110, section 13.1.2):
 * `*` matches, and each listed tag is compared weakly. The list is split on commas outside
 * quotes, so a comma inside a tag never splits it, and a member that is not a whole entity
 * tag never matches. Ported from `apps/api/src/domain/etag.ts`.
 */
export function ifNoneMatchMatches(header: string | null | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  const opaque = stripWeak(etag);
  return (header.match(/(?:[^,"]|"[^"]*")+/g) ?? [])
    .map((member) => member.trim())
    .some((member) => ENTITY_TAG.test(member) && stripWeak(member) === opaque);
}

const ENTITY_TAG = /^(?:W\/)?"[^"]*"$/;

function stripWeak(tag: string) {
  return tag.startsWith("W/") ? tag.slice(2) : tag;
}
