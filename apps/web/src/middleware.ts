import { defineMiddleware } from "astro:middleware";

import { bufferCountryPage, isCountryPagePath } from "./country/buffer.ts";

// Only the country page is read whole before it is sent: it is the one
// on-demand page with an ETag. Prerendered pages, the API proxy and every
// other route stream as they did.
export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered || !isCountryPagePath(context.url.pathname)) return next();
  return bufferCountryPage(context.request, await next());
});
