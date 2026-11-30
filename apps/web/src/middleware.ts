import { defineMiddleware } from "astro:middleware";

import { countryPageMiddleware } from "./country/buffer.ts";

export const onRequest = defineMiddleware(countryPageMiddleware);
