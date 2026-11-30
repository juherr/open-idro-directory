import type { MiddlewareHandler } from "astro";

import { countryPageMiddleware } from "./country/buffer.ts";

// Typed through the `astro` package rather than `defineMiddleware` from the
// virtual `astro:middleware` module, whose types exist only after
// `astro sync` has generated `.astro/`: CI type-checks a fresh checkout.
export const onRequest: MiddlewareHandler = (context, next) => countryPageMiddleware(context, next);
