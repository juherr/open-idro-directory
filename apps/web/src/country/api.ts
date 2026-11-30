import {
  createApiClient,
  createDirectoryApi,
  type DirectoryApi,
} from "@open-idro-directory/api-client";

/**
 * The origin SSR requests are resolved against. A service binding needs an
 * absolute URL but ignores its host: `.invalid` (RFC 2606) can never resolve,
 * so a request that leaked out of the binding would fail rather than reach a
 * real host.
 */
export const API_BINDING_ORIGIN = "https://api.binding.invalid";

/** The directory API read through the `API` service binding (`env.API` in SSR). */
export function bindingApi(binding: Fetcher): DirectoryApi {
  return createDirectoryApi(
    createApiClient({
      fetch: (input, init) => binding.fetch(input, init),
      baseUrl: API_BINDING_ORIGIN,
    }),
  );
}
