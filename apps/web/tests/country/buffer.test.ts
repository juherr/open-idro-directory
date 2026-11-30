import { afterEach, describe, expect, it, vi } from "vitest";

import { bufferCountryPage, isCountryPagePath } from "../../src/country/buffer.ts";

const ORIGIN = "https://web.example.test";
const request = new Request(`${ORIGIN}/countries/fr/`);
const requestId = () => "req-buffer";
const encoder = new TextEncoder();

/** A body that sends its first chunk, then fails as a component throwing mid-render does. */
function failingBody(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode("<!DOCTYPE html>"));
      controller.error(new Error("component failed"));
    },
  });
}

/** A body sent in two chunks. */
function chunkedBody(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

const renderedHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
  ETag: '"page-1"',
  "X-Dataset-Release": "release-1",
  "X-Request-Id": "req-page",
};

afterEach(() => vi.restoreAllMocks());

describe("bufferCountryPage", () => {
  it("answers the 500 page without ETag when the rendering fails after its first chunk", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await bufferCountryPage(
      request,
      new Response(failingBody(), { status: 200, headers: renderedHeaders }),
      requestId,
    );

    expect(res.status).toBe(500);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.has("ETag")).toBe(false);
    expect(res.headers.has("X-Dataset-Release")).toBe(false);
    expect(res.headers.get("X-Request-Id")).toBe("req-buffer");
    const html = await res.text();
    expect(html).toContain("<title>Something went wrong - Open IDRO Directory</title>");
    expect(html).toContain("Unexpected server failure.");
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      requestId: "req-buffer",
      route: "/countries/fr/",
      status: 500,
      errorCode: "INTERNAL_ERROR",
      message: "component failed",
    });
  });

  it("passes a rendered page through whole, with its status and headers", async () => {
    const res = await bufferCountryPage(
      request,
      new Response(chunkedBody("<!DOCTYPE html>", "<html></html>"), {
        status: 200,
        headers: renderedHeaders,
      }),
      requestId,
    );

    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toEqual(
      Object.fromEntries(new Headers(renderedHeaders)),
    );
    await expect(res.text()).resolves.toBe("<!DOCTYPE html><html></html>");
  });

  it("passes a 304 and a 301 through without a body", async () => {
    const notModified = new Response(null, {
      status: 304,
      headers: { ETag: '"page-1"', "Cache-Control": renderedHeaders["Cache-Control"] },
    });
    const redirect = new Response(null, {
      status: 301,
      headers: { Location: "/countries/fr/", "X-Request-Id": "req-page" },
    });

    const res304 = await bufferCountryPage(request, notModified, requestId);
    const res301 = await bufferCountryPage(request, redirect, requestId);

    expect(res304.status).toBe(304);
    expect(res304.body).toBeNull();
    expect(res304.headers.get("ETag")).toBe('"page-1"');
    expect(res301.status).toBe(301);
    expect(res301.body).toBeNull();
    expect(res301.headers.get("Location")).toBe("/countries/fr/");
  });

  it("keeps the status of an error page it reads whole", async () => {
    const res = await bufferCountryPage(
      request,
      new Response("<p>Page not found</p>", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      }),
      requestId,
    );

    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    await expect(res.text()).resolves.toBe("<p>Page not found</p>");
  });
});

describe("isCountryPagePath", () => {
  it.each(["/countries", "/countries/", "/countries/fr/", "/countries/FR", "/countries/fr/extra"])(
    "matches %s",
    (path) => expect(isCountryPagePath(path)).toBe(true),
  );

  it.each(["/", "/explore/", "/api/v1/countries/fr", "/countriesx", "/docs", "/styles.css"])(
    "leaves %s alone",
    (path) => expect(isCountryPagePath(path)).toBe(false),
  );
});
