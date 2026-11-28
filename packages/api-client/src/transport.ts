import { ApiError, isRecord, parseErrorEnvelope } from "./errors.js";

/**
 * Structural on purpose: the SSR side passes the `API` service binding's `fetch`, the browser
 * the global `fetch`, and neither type has to be named here.
 */
export type ApiFetcher = (input: Request | string | URL, init?: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  /** Defaults to the global `fetch`. */
  fetch?: ApiFetcher;
  /**
   * Origin the paths are resolved against. Defaults to `globalThis.location.origin` in a
   * browser. A service binding needs an absolute URL, so SSR passes a placeholder origin.
   */
  baseUrl?: string;
  /**
   * Covers the whole exchange, fetcher call and body read included, even when the fetcher
   * ignores the signal. Defaults to 10 000 ms.
   */
  timeoutMs?: number;
}

export type QueryValue = string | number | boolean | undefined;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  /** Sent as `If-None-Match` when given. */
  ifNoneMatch?: string;
  signal?: AbortSignal;
}

/** The metadata headers the API sets; each is `undefined` when the answer lacks it. */
export interface ResponseHeaders {
  etag: string | undefined;
  datasetRelease: string | undefined;
  schemaVersion: string | undefined;
  requestId: string | undefined;
  cacheControl: string | undefined;
}

/** The body `meta` every 2xx dataset answer carries (`meta()` in `apps/api/src/http/app.ts`). */
export interface ResponseMeta {
  datasetReleaseId: string;
  generatedAt: string;
  schemaVersion: string;
}

export interface FreshResult<T> {
  notModified: false;
  data: T;
  meta: ResponseMeta;
  headers: ResponseHeaders;
}

/** A 304 answer to `If-None-Match`: the cached copy is still current. */
export interface NotModifiedResult {
  notModified: true;
  headers: ResponseHeaders;
}

export type ApiResult<T> = FreshResult<T> | NotModifiedResult;

export interface ApiClient {
  /** GET `path` (starting with `/`) and return the `{ data, meta }` body with its headers. */
  request<T>(path: string, options?: RequestOptions): Promise<ApiResult<T>>;
}

export const DEFAULT_TIMEOUT_MS = 10_000;

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = (options.baseUrl ?? browserOrigin())?.replace(/\/+$/, "");
  if (!baseUrl) {
    throw new TypeError("createApiClient needs a baseUrl outside a browser.");
  }
  const fetcher: ApiFetcher = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    request: <T>(path: string, requestOptions: RequestOptions = {}) =>
      send<T>(
        fetcher,
        `${baseUrl}${path}${queryString(requestOptions.query)}`,
        timeoutMs,
        requestOptions,
      ),
  };
}

/** Sorted keys, `undefined` dropped, values form-encoded; empty string when nothing is left. */
function queryString(query: Record<string, QueryValue> | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    if (value !== undefined) params.append(key, String(value));
  }
  const serialised = params.toString();
  return serialised ? `?${serialised}` : "";
}

async function send<T>(
  fetcher: ApiFetcher,
  url: string,
  timeoutMs: number,
  { ifNoneMatch, signal }: RequestOptions,
): Promise<ApiResult<T>> {
  if (signal?.aborted) {
    throw new ApiError({
      kind: "aborted",
      message: "The request was aborted.",
      cause: signal.reason,
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", forwardAbort, { once: true });

  const headers: Record<string, string> = { Accept: "application/json" };
  if (ifNoneMatch !== undefined) headers["If-None-Match"] = ifNoneMatch;

  const aborted = rejectOnAbort(controller.signal);
  try {
    let response: Response;
    let responseHeaders: ResponseHeaders;
    let text: string;
    try {
      // A fetcher may ignore the signal, for the call or for the body stream: race both
      // against it.
      response = await Promise.race([
        fetcher(url, { method: "GET", headers, signal: controller.signal }),
        aborted.promise,
      ]);
      responseHeaders = readHeaders(response.headers);
      if (response.status === 304) return { notModified: true, headers: responseHeaders };
      text = await Promise.race([response.text(), aborted.promise]);
    } catch (error) {
      throw transportError(error, timedOut, timeoutMs, signal);
    }
    return parseBody<T>(response, responseHeaders, text);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
    aborted.dispose();
  }
}

/** A promise that rejects with the signal's reason once it aborts, and its cleanup. */
function rejectOnAbort(signal: AbortSignal) {
  let onAbort: () => void = () => {};
  const promise = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
  });
  // Only ever awaited through Promise.race; never leave the rejection unhandled.
  promise.catch(() => {});
  signal.addEventListener("abort", onAbort, { once: true });
  return { promise, dispose: () => signal.removeEventListener("abort", onAbort) };
}

function parseBody<T>(response: Response, headers: ResponseHeaders, text: string): FreshResult<T> {
  let body: unknown;
  let parseError: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    parseError = error;
  }

  if (!response.ok) {
    const envelope = parseErrorEnvelope(body);
    throw new ApiError({
      kind: "http",
      message: envelope?.message ?? `The API answered HTTP ${response.status}.`,
      status: response.status,
      requestId: headers.requestId ?? envelope?.requestId,
      envelope,
    });
  }
  if (parseError !== undefined) {
    throw new ApiError({
      kind: "invalid-json",
      message: `The API answered HTTP ${response.status} with a body that is not JSON.`,
      status: response.status,
      requestId: headers.requestId,
      cause: parseError,
    });
  }

  // The `{ data, meta }` envelope is checked; the `data` payload DTOs are not, their shape is
  // the API's contract.
  if (!isEnvelope(body)) {
    throw new ApiError({
      kind: "invalid-envelope",
      message: `The API answered HTTP ${response.status} with a body that is not a { data, meta } envelope.`,
      status: response.status,
      requestId: headers.requestId,
    });
  }
  return { notModified: false, data: body.data as T, meta: body.meta, headers };
}

function isEnvelope(body: unknown): body is { data: unknown; meta: ResponseMeta } {
  if (!isRecord(body) || !Object.hasOwn(body, "data") || !isRecord(body.meta)) return false;
  const { datasetReleaseId, generatedAt, schemaVersion } = body.meta;
  return (
    typeof datasetReleaseId === "string" &&
    typeof generatedAt === "string" &&
    typeof schemaVersion === "string"
  );
}

function transportError(
  error: unknown,
  timedOut: boolean,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): ApiError {
  if (timedOut) {
    return new ApiError({
      kind: "timeout",
      message: `The request timed out after ${timeoutMs} ms.`,
      cause: error,
    });
  }
  if (signal?.aborted) {
    return new ApiError({ kind: "aborted", message: "The request was aborted.", cause: error });
  }
  return new ApiError({ kind: "network", message: "The API could not be reached.", cause: error });
}

function readHeaders(headers: Headers): ResponseHeaders {
  return {
    etag: headers.get("ETag") ?? undefined,
    datasetRelease: headers.get("X-Dataset-Release") ?? undefined,
    schemaVersion: headers.get("X-Registry-Schema-Version") ?? undefined,
    requestId: headers.get("X-Request-Id") ?? undefined,
    cacheControl: headers.get("Cache-Control") ?? undefined,
  };
}

/** `location.origin` without depending on the DOM lib types. */
function browserOrigin(): string | undefined {
  const { location } = globalThis as { location?: { origin?: unknown } };
  return typeof location?.origin === "string" ? location.origin : undefined;
}
