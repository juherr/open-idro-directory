import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

// `PROXY_MARKER_HEADER` of apps/web/src/proxy/api-proxy.ts, pinned by its own
// test. Not imported: the root type check does not load the Workers types that
// module needs.
const PROXY_MARKER_HEADER = "X-Open-Idro-Proxy";

const API_SOURCES = resolve(import.meta.dirname, "../../apps/api/src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

describe("the proxy marker header", () => {
  // The site smoke test proves that production serves /api/* from the API
  // Worker by the absence of this header, so the API must never send it.
  it("is never written by the API Worker", () => {
    const files = sourceFiles(API_SOURCES);
    expect(files.length).toBeGreaterThan(0);

    const writers = files.filter((file) =>
      readFileSync(file, "utf8").toLowerCase().includes(PROXY_MARKER_HEADER.toLowerCase()),
    );

    expect(writers).toEqual([]);
  });
});
