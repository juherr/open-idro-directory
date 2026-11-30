import { describe, expect, it } from "vitest";

import {
  COUNTRY_PAGE_CACHE_CONTROL,
  ifNoneMatchMatches,
  pageEtag,
  UNVERSIONED_DEPLOYMENT,
  WEB_COUNTRY_PAGE_VERSION,
} from "../../src/country/cache.ts";

const url = (pathAndQuery: string) => new URL(`https://web.example.test${pathAndQuery}`);

describe("country page ETag", () => {
  it("is a strong quoted sha256 hex digest", async () => {
    await expect(pageEtag('"api-1"', url("/countries/fr/"))).resolves.toMatch(/^"[0-9a-f]{64}"$/);
  });

  it("is stable whatever the query order", async () => {
    await expect(pageEtag('"api-1"', url("/countries/fr/?b=2&a=1"))).resolves.toBe(
      await pageEtag('"api-1"', url("/countries/fr/?a=1&b=2")),
    );
  });

  it("changes with the API ETag, so a new dataset never revalidates the old page", async () => {
    await expect(pageEtag('"api-2"', url("/countries/fr/"))).resolves.not.toBe(
      await pageEtag('"api-1"', url("/countries/fr/")),
    );
  });

  it("changes with the markup version, so a web deploy never revalidates the old page", async () => {
    await expect(pageEtag('"api-1"', url("/countries/fr/"), { version: "next" })).resolves.not.toBe(
      await pageEtag('"api-1"', url("/countries/fr/"), { version: WEB_COUNTRY_PAGE_VERSION }),
    );
  });

  it("changes with the web deployment, so a new script hash never revalidates the old page", async () => {
    await expect(
      pageEtag('"api-1"', url("/countries/fr/"), { deploymentId: "version-b" }),
    ).resolves.not.toBe(
      await pageEtag('"api-1"', url("/countries/fr/"), { deploymentId: "version-a" }),
    );
  });

  it("uses a fixed deployment id when the Worker has no version metadata", async () => {
    await expect(pageEtag('"api-1"', url("/countries/fr/"))).resolves.toBe(
      await pageEtag('"api-1"', url("/countries/fr/"), { deploymentId: UNVERSIONED_DEPLOYMENT }),
    );
  });

  it("differs between the English and the French page", async () => {
    await expect(pageEtag('"api-1"', url("/countries/fr/?lang=fr"))).resolves.not.toBe(
      await pageEtag('"api-1"', url("/countries/fr/")),
    );
  });

  it("does not depend on the origin", async () => {
    await expect(
      pageEtag('"api-1"', new URL("https://other.example.test/countries/fr/")),
    ).resolves.toBe(await pageEtag('"api-1"', url("/countries/fr/")));
  });

  it("is cached for an hour and revalidated in the background for a day", () => {
    expect(COUNTRY_PAGE_CACHE_CONTROL).toBe("public, max-age=3600, stale-while-revalidate=86400");
  });
});

// Ported from apps/api/tests/domain.test.ts (`ifNoneMatchMatches`).
describe("If-None-Match matching", () => {
  it.each([
    ['"abc"', true],
    ['"zzz", "abc"', true],
    ['"a,b", "abc"', true],
    ['"zzz","abc"', true],
    ["*", true],
    [" * ", true],
    ['W/"abc"', true],
    ['"zzz", W/"abc"', true],
    ['"zzz", "abcd"', false],
    ['"a,abc"', false],
    ['xW/"abc"', false],
    ['"zzz"x"abc"', false],
    ['"a,b", W/"abc"', true],
    ['"a,b" , "abc"', true],
    ["", false],
    [null, false],
    [undefined, false],
  ])("matches %j against the current ETag: %s", (header, expected) => {
    expect(ifNoneMatchMatches(header, '"abc"')).toBe(expected);
  });
});
