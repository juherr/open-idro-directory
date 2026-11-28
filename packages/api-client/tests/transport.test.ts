import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  createApiClient,
  type ApiClient,
  type ApiClientOptions,
  type ApiFetcher,
} from "../src/index.js";
import {
  BASE_URL,
  META,
  jsonResponse,
  recordingFetcher,
  type RecordedCall,
} from "./support/fixtures.js";

/** A client on `BASE_URL` over `fetcher`; `options` may override the base URL or timeout. */
function clientFor(fetcher: ApiFetcher, options: Omit<ApiClientOptions, "fetch"> = {}) {
  return createApiClient({ fetch: fetcher, baseUrl: BASE_URL, ...options });
}

/** A client over a recording fetcher answering with `respond`, and the calls it records. */
function recordingClient(respond: (call: RecordedCall) => Response | Promise<Response>) {
  const { calls, fetcher } = recordingFetcher(respond);
  return { calls, client: clientFor(fetcher) };
}

/**
 * A fetcher that never finishes on its own. It stalls either the call itself or, after a 200
 * with a partial body, the body read. When it honours the signal, the stalled step fails with
 * the signal's reason once it aborts; a deaf one ignores the signal, like a service binding
 * that does not honour it.
 */
function stalledFetcher(stall: "call" | "body", { honoursSignal }: { honoursSignal: boolean }) {
  const fetcher: ApiFetcher = (_input, init) => {
    const signal = honoursSignal ? init?.signal : undefined;
    if (stall === "call") {
      return new Promise<Response>((_resolve, reject) => {
        if (!signal) return;
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"data":'));
        signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      },
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  };
  return fetcher;
}

const hangingFetcher = stalledFetcher("call", { honoursSignal: true });
const hangingBodyFetcher = stalledFetcher("body", { honoursSignal: true });
const deafFetcher = stalledFetcher("call", { honoursSignal: false });
const deafBodyFetcher = stalledFetcher("body", { honoursSignal: false });

/** Records whether `promise` settled, without awaiting it. */
function settlement(promise: Promise<unknown>) {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  return () => settled;
}

/** Counts the abort listeners added to and removed from `signal`. */
function abortListenerBalance(signal: AbortSignal) {
  const added = vi.spyOn(signal, "addEventListener");
  const removed = vi.spyOn(signal, "removeEventListener");
  const count = (spy: typeof added | typeof removed) =>
    spy.mock.calls.filter(([type]) => type === "abort").length;
  return () => count(added) - count(removed);
}

/**
 * Starts a request on `client` with a caller signal, without awaiting it: the caller
 * controller, the pending error, whether it settled, and the abort listeners left on the
 * caller signal.
 */
function requestWithCallerSignal(client: ApiClient) {
  const caller = new AbortController();
  const listenersLeft = abortListenerBalance(caller.signal);
  const pending = captureError(client.request("/api/v1/stats", { signal: caller.signal }));
  return { caller, pending, settled: settlement(pending), listenersLeft };
}

async function captureError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("expected the request to fail");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createApiClient request building", () => {
  it("joins the base URL and the path, and sends Accept: application/json with GET", async () => {
    const { calls, fetcher } = recordingFetcher(() => jsonResponse({ data: {}, meta: META }));
    const client = clientFor(fetcher, { baseUrl: `${BASE_URL}/` });

    await client.request("/api/v1/stats");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE_URL}/api/v1/stats`);
    expect(calls[0]?.init?.method).toBe("GET");
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("Accept")).toBe("application/json");
  });

  it("serialises the query in sorted key order, omits undefined values and encodes them", async () => {
    const { calls, client } = recordingClient(() => jsonResponse({ data: [], meta: META }));

    await client.request("/api/v1/parties", {
      query: { q: "a&b c", country: "FR", cursor: undefined, limit: 25, active: true },
    });

    expect(calls[0]?.url).toBe(
      `${BASE_URL}/api/v1/parties?active=true&country=FR&limit=25&q=a%26b+c`,
    );
  });

  it("sends no query string when every value is undefined", async () => {
    const { calls, client } = recordingClient(() => jsonResponse({ data: [], meta: META }));

    await client.request("/api/v1/parties", { query: { cursor: undefined } });

    expect(calls[0]?.url).toBe(`${BASE_URL}/api/v1/parties`);
  });

  it("sends If-None-Match only when the caller gives one", async () => {
    const { calls, client } = recordingClient(() => jsonResponse({ data: {}, meta: META }));

    await client.request("/api/v1/stats");
    await client.request("/api/v1/stats", { ifNoneMatch: '"abc"' });

    expect(new Headers(calls[0]?.init?.headers).has("If-None-Match")).toBe(false);
    expect(new Headers(calls[1]?.init?.headers).get("If-None-Match")).toBe('"abc"');
  });

  it("defaults the base URL to globalThis.location.origin", async () => {
    vi.stubGlobal("location", { origin: "https://idro.example" });
    try {
      const { calls, fetcher } = recordingFetcher(() => jsonResponse({ data: {}, meta: META }));
      const client = createApiClient({ fetch: fetcher });

      await client.request("/api/v1");

      expect(calls[0]?.url).toBe("https://idro.example/api/v1");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses to build a client without a base URL", () => {
    const { fetcher } = recordingFetcher(() => jsonResponse({}));
    expect(() => createApiClient({ fetch: fetcher })).toThrow(TypeError);
  });

  it("defaults the fetcher to the global fetch", async () => {
    const globalFetch = vi.fn(async () => jsonResponse({ data: {}, meta: META }));
    vi.stubGlobal("fetch", globalFetch);
    try {
      const client = createApiClient({ baseUrl: BASE_URL });

      await client.request("/api/v1");

      expect(globalFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("createApiClient results", () => {
  it("returns data, body meta and header metadata on success", async () => {
    const { client } = recordingClient(() =>
      jsonResponse({ data: { total: 3 }, meta: META }, 200, {
        ETag: '"etag-1"',
        "X-Dataset-Release": "release-1",
        "X-Registry-Schema-Version": "1.4.0",
        "X-Request-Id": "req-1",
        "Cache-Control": "public, max-age=300",
      }),
    );

    const result = await client.request<{ total: number }>("/api/v1/stats");

    expect(result).toEqual({
      notModified: false,
      data: { total: 3 },
      meta: META,
      headers: {
        etag: '"etag-1"',
        datasetRelease: "release-1",
        schemaVersion: "1.4.0",
        requestId: "req-1",
        cacheControl: "public, max-age=300",
      },
    });
  });

  it("reports absent metadata headers as undefined", async () => {
    const { client } = recordingClient(() => jsonResponse({ data: {}, meta: META }));

    const result = await client.request("/api/v1/stats");

    expect(result.headers).toEqual({
      etag: undefined,
      datasetRelease: undefined,
      schemaVersion: undefined,
      requestId: undefined,
      cacheControl: undefined,
    });
  });

  it("returns a notModified result carrying header metadata on 304", async () => {
    const { client } = recordingClient(
      () =>
        new Response(null, {
          status: 304,
          headers: { ETag: '"etag-1"', "X-Request-Id": "req-304", "Cache-Control": "no-cache" },
        }),
    );

    const result = await client.request("/api/v1/stats", { ifNoneMatch: '"etag-1"' });

    expect(result).toEqual({
      notModified: true,
      headers: {
        etag: '"etag-1"',
        datasetRelease: undefined,
        schemaVersion: undefined,
        requestId: "req-304",
        cacheControl: "no-cache",
      },
    });
  });
});

describe("createApiClient errors", () => {
  it("raises an http ApiError with the parsed envelope on a 4xx envelope", async () => {
    const { client } = recordingClient(() =>
      jsonResponse(
        {
          error: {
            code: "INVALID_QUERY",
            message: "limit must be at most 100.",
            details: { field: "limit" },
            requestId: "req-envelope",
          },
        },
        400,
        { "X-Request-Id": "req-header", "Cache-Control": "no-store" },
      ),
    );

    const error = await captureError(client.request("/api/v1/parties"));

    expect(error).toBeInstanceOf(Error);
    expect(error.kind).toBe("http");
    expect(error.status).toBe(400);
    expect(error.requestId).toBe("req-header");
    expect(error.envelope).toEqual({
      code: "INVALID_QUERY",
      message: "limit must be at most 100.",
      details: { field: "limit" },
      requestId: "req-envelope",
    });
    expect(error.message).toBe("limit must be at most 100.");
  });

  it("falls back to the envelope request id when X-Request-Id is absent", async () => {
    const { client } = recordingClient(() =>
      jsonResponse(
        { error: { code: "PARTY_NOT_FOUND", message: "Not found.", requestId: "req-envelope" } },
        404,
      ),
    );

    const error = await captureError(client.request("/api/v1/parties/FR/ABC"));

    expect(error.kind).toBe("http");
    expect(error.status).toBe(404);
    expect(error.requestId).toBe("req-envelope");
    expect(error.envelope?.details).toBeUndefined();
  });

  it("raises an http ApiError without envelope on a 5xx non-JSON body", async () => {
    const { client } = recordingClient(
      () =>
        new Response("<html>Bad gateway</html>", {
          status: 502,
          headers: { "Content-Type": "text/html", "X-Request-Id": "req-edge" },
        }),
    );

    const error = await captureError(client.request("/api/v1/stats"));

    expect(error.kind).toBe("http");
    expect(error.status).toBe(502);
    expect(error.requestId).toBe("req-edge");
    expect(error.envelope).toBeUndefined();
  });

  it("raises an http ApiError without envelope on a JSON body that is not an envelope", async () => {
    const { client } = recordingClient(() => jsonResponse({ message: "nope" }, 503));

    const error = await captureError(client.request("/api/v1/stats"));

    expect(error.kind).toBe("http");
    expect(error.status).toBe(503);
    expect(error.requestId).toBeUndefined();
    expect(error.envelope).toBeUndefined();
  });

  it("raises an invalid-json ApiError on a 2xx body that is not JSON", async () => {
    const { client } = recordingClient(
      () => new Response("not json", { status: 200, headers: { "X-Request-Id": "req-bad" } }),
    );

    const error = await captureError(client.request("/api/v1/stats"));

    expect(error.kind).toBe("invalid-json");
    expect(error.status).toBe(200);
    expect(error.requestId).toBe("req-bad");
    expect(error.envelope).toBeUndefined();
    expect(error.cause).toBeInstanceOf(SyntaxError);
  });

  it.each([
    ["null", null],
    ["an empty object", {}],
    ["an array", [{ data: {}, meta: META }]],
    ["a body without data", { meta: META }],
    ["a body without meta", { data: {} }],
    ["a null meta", { data: {}, meta: null }],
    ["a meta without generatedAt", { data: {}, meta: { ...META, generatedAt: undefined } }],
    ["a meta with a non-string schemaVersion", { data: {}, meta: { ...META, schemaVersion: 1 } }],
    [
      "a meta with a non-string datasetReleaseId",
      { data: {}, meta: { ...META, datasetReleaseId: null } },
    ],
  ])("raises an invalid-envelope ApiError on a 2xx JSON body that is %s", async (_label, body) => {
    const { client } = recordingClient(() =>
      jsonResponse(body, 200, { "X-Request-Id": "req-envelope" }),
    );

    const error = await captureError(client.request("/api/v1/stats"));

    expect(error.kind).toBe("invalid-envelope");
    expect(error.status).toBe(200);
    expect(error.requestId).toBe("req-envelope");
    expect(error.envelope).toBeUndefined();
  });

  it("accepts a null data inside a valid envelope", async () => {
    const { client } = recordingClient(() => jsonResponse({ data: null, meta: META }));

    const result = await client.request("/api/v1/stats");

    expect(result).toMatchObject({ notModified: false, data: null, meta: META });
  });

  it("raises a network ApiError when the fetcher rejects", async () => {
    const failure = new TypeError("fetch failed");
    const client = clientFor(async () => {
      throw failure;
    });

    const error = await captureError(client.request("/api/v1/stats"));

    expect(error.kind).toBe("network");
    expect(error.status).toBeUndefined();
    expect(error.requestId).toBeUndefined();
    expect(error.cause).toBe(failure);
  });
});

describe("createApiClient timeout and abort", () => {
  it("times out after 10 000 ms by default", async () => {
    vi.useFakeTimers();
    const client = clientFor(hangingFetcher);

    const pending = captureError(client.request("/api/v1/stats"));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    const error = await pending;

    expect(error.kind).toBe("timeout");
    expect(error.status).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("honours a configured timeout", async () => {
    vi.useFakeTimers();
    const client = clientFor(hangingFetcher, { timeoutMs: 500 });

    const pending = captureError(client.request("/api/v1/stats"));
    await vi.advanceTimersByTimeAsync(500);

    expect((await pending).kind).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("covers the body read with the timeout", async () => {
    vi.useFakeTimers();
    const client = clientFor(hangingBodyFetcher, { timeoutMs: 500 });

    const pending = captureError(client.request("/api/v1/stats"));
    await vi.advanceTimersByTimeAsync(500);

    expect((await pending).kind).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out a body read the fetcher does not wire to the signal", async () => {
    vi.useFakeTimers();
    const client = clientFor(deafBodyFetcher, { timeoutMs: 500 });
    const { pending, listenersLeft } = requestWithCallerSignal(client);

    await vi.advanceTimersByTimeAsync(500);
    const error = await pending;

    expect(error.kind).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
    expect(listenersLeft()).toBe(0);
  });

  it("reports a caller abort during a deaf body read as aborted", async () => {
    vi.useFakeTimers();
    const client = clientFor(deafBodyFetcher);
    const { caller, pending, listenersLeft } = requestWithCallerSignal(client);

    await vi.advanceTimersByTimeAsync(100);
    caller.abort();
    const error = await pending;

    expect(error.kind).toBe("aborted");
    expect(vi.getTimerCount()).toBe(0);
    expect(listenersLeft()).toBe(0);
  });

  it("times out a fetcher call that ignores the signal", async () => {
    vi.useFakeTimers();
    const client = clientFor(deafFetcher, { timeoutMs: 500 });
    const { pending, settled, listenersLeft } = requestWithCallerSignal(client);

    await vi.advanceTimersByTimeAsync(500);

    expect(settled()).toBe(true);
    const error = await pending;
    expect(error.kind).toBe("timeout");
    expect(vi.getTimerCount()).toBe(0);
    expect(listenersLeft()).toBe(0);
  });

  it("reports a caller abort during a deaf fetcher call as aborted", async () => {
    vi.useFakeTimers();
    const client = clientFor(deafFetcher);
    const { caller, pending, settled, listenersLeft } = requestWithCallerSignal(client);

    await vi.advanceTimersByTimeAsync(100);
    caller.abort();
    await vi.advanceTimersByTimeAsync(0);

    expect(settled()).toBe(true);
    const error = await pending;
    expect(error.kind).toBe("aborted");
    expect(vi.getTimerCount()).toBe(0);
    expect(listenersLeft()).toBe(0);
  });

  it("reports a caller abort as aborted, not as a timeout", async () => {
    vi.useFakeTimers();
    const client = clientFor(hangingFetcher);
    const { caller, pending } = requestWithCallerSignal(client);

    await vi.advanceTimersByTimeAsync(100);
    caller.abort();
    const error = await pending;

    expect(error.kind).toBe("aborted");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports a signal aborted before the call as aborted", async () => {
    vi.useFakeTimers();
    const { calls, client } = recordingClient(() => jsonResponse({ data: {}, meta: META }));

    const error = await captureError(
      client.request("/api/v1/stats", { signal: AbortSignal.abort() }),
    );

    expect(error.kind).toBe("aborted");
    expect(calls).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer pending after a success", async () => {
    vi.useFakeTimers();
    const { client } = recordingClient(() => jsonResponse({ data: {}, meta: META }));

    await client.request("/api/v1/stats");

    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer pending after an http failure", async () => {
    vi.useFakeTimers();
    const { client } = recordingClient(() => new Response("oops", { status: 500 }));

    await captureError(client.request("/api/v1/stats"));

    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes an abort signal to the fetcher", async () => {
    const { calls, client } = recordingClient(() => jsonResponse({ data: {}, meta: META }));

    await client.request("/api/v1/stats");

    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });
});
