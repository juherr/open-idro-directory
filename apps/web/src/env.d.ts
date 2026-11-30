// Bindings declared in wrangler.jsonc, read through `env` from
// "cloudflare:workers". The website reads the API only, never D1.
declare namespace Cloudflare {
  interface Env {
    API: Fetcher;
    // Its id changes with every deployment (a random one per local dev
    // start) and feeds the country page ETag.
    CF_VERSION_METADATA: WorkerVersionMetadata;
  }
}
