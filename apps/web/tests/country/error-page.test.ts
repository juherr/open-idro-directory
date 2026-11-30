import { describe, expect, it } from "vitest";

import { errorPageResponse, renderErrorPage } from "../../src/country/error-page.ts";

describe("country error page", () => {
  it.each([
    [400, "Conflicting country"],
    [404, "Page not found"],
    [503, "Data temporarily unavailable"],
    [502, "Something went wrong"],
  ])("titles a %i as %s, in English", (status, title) => {
    const html = renderErrorPage({ status, message: "Message.", requestId: "req-1" });

    expect(html).toContain('<html lang="en">');
    expect(html).toContain(`<title>${title} - Open IDRO Directory</title>`);
    expect(html).toContain(`<h1 class="page-title">${title}</h1>`);
    expect(html).toContain('<p class="page-subtitle">Message.</p>');
    expect(html).toContain('<p class="country-page-meta">Request id: req-1</p>');
  });

  it("links back to the countries and the explorer, without any script", () => {
    const html = renderErrorPage({ status: 404, message: "Route not found.", requestId: "r" });

    expect(html).toContain('<a class="text-link" href="/#pays">Browse countries</a>');
    expect(html).toContain('<a class="text-link" href="/explore/">Search all identifiers</a>');
    expect(html).toContain('<link rel="stylesheet" href="/styles.css" />');
    expect(html).not.toMatch(/<script/i);
  });

  it("escapes the message and the request id", () => {
    const html = renderErrorPage({
      status: 503,
      message: "<script>alert(1)</script>",
      requestId: '"><img src=x>',
    });

    expect(html).not.toMatch(/<script|<img/i);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("answers no-store HTML with the request id and without any validator", async () => {
    const response = errorPageResponse({
      status: 404,
      message: "Route not found.",
      requestId: "r",
    });

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Request-Id")).toBe("r");
    expect(response.headers.has("ETag")).toBe(false);
    expect(response.headers.has("X-Dataset-Release")).toBe(false);
    await expect(response.text()).resolves.toContain("Page not found");
  });
});
