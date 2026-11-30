// The static asset headers of public/_headers (ADR 0001, § Cache). Cloudflare
// joins the values of every rule matching a path with a comma, so a second
// Cache-Control on an HTML path would contradict HTML_CACHE_CONTROL, and the
// adapter only skips its own /_astro/* rule when this file already sets one.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const HEADERS_FILE = new URL("../public/_headers", import.meta.url);

interface HeaderRule {
  pattern: string;
  headers: string[];
}

function parseRules(content: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const line of content.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) rules.at(-1)?.headers.push(line.trim());
    else rules.push({ pattern: line.trim(), headers: [] });
  }
  return rules;
}

/** A `_headers` path pattern as a regex: `*` is a splat, `:name` one segment. */
function patternRegex(pattern: string): RegExp {
  const source = pattern
    .replace(/^https?:\/\/[^/]+/, "")
    .split(/(\*|:[A-Za-z]\w*)/)
    .map((part) =>
      part === "*"
        ? ".*"
        : part.startsWith(":")
          ? "[^/]+"
          : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${source}$`);
}

const rules = parseRules(readFileSync(HEADERS_FILE, "utf8"));

describe("public/_headers", () => {
  it("caches the hashed /_astro/* assets for a year as immutable", () => {
    const astro = rules.filter((rule) => patternRegex(rule.pattern).test("/_astro/page.Ab12Cd.js"));

    expect(astro).toEqual([
      { pattern: "/_astro/*", headers: ["Cache-Control: public, max-age=31536000, immutable"] },
    ]);
  });

  it.each(["/", "/index.html", "/explore/", "/countries/fr/", "/styles.css", "/assets/flag.svg"])(
    "sets no header on %s, which keeps the platform default",
    (path) => {
      expect(rules.filter((rule) => patternRegex(rule.pattern).test(path))).toEqual([]);
    },
  );
});
