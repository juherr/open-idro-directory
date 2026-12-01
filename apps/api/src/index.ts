import { createApp, type Env } from "./http/app.js";

const app = createApp();

/** The API Worker: `/api/*`, `/docs` and `/openapi.json`; any other path is a JSON 404. */
export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
