import { describe, expect, it } from "vitest";
import { externalBaseUrl, sitePort, webServer } from "./targets.js";

describe("externalBaseUrl", () => {
  it("has none when the variable is unset or blank", () => {
    expect(externalBaseUrl(undefined)).toBeUndefined();
    expect(externalBaseUrl(" ")).toBeUndefined();
  });

  it("points the suite at the running site", () => {
    expect(externalBaseUrl(" http://127.0.0.1:1 ")).toBe("http://127.0.0.1:1");
  });
});

describe("sitePort", () => {
  it("defaults to 8789", () => {
    expect(sitePort({})).toBe(8789);
    expect(sitePort({ E2E_ASTRO_PORT: "" })).toBe(8789);
  });

  it("reads E2E_ASTRO_PORT", () => {
    expect(sitePort({ E2E_ASTRO_PORT: "8799" })).toBe(8799);
  });

  it("refuses a port that is not a TCP port number", () => {
    expect(() => sitePort({ E2E_ASTRO_PORT: "87a9" })).toThrow(/E2E_ASTRO_PORT/);
    expect(() => sitePort({ E2E_ASTRO_PORT: "70000" })).toThrow(/E2E_ASTRO_PORT/);
  });
});

describe("webServer", () => {
  const server = webServer(8799);

  it("prepares the fixture before building the website", () => {
    expect(server.command).toMatch(
      /^node --import tsx '[^']*prepare-fixture\.ts' && bun run --cwd '[^']*apps\/web' build && /,
    );
  });

  it("serves the website and the API in one wrangler process on the fixture D1", () => {
    expect(server.command).toMatch(
      /wrangler' dev -c '[^']*apps\/web\/dist\/server\/wrangler\.json' -c '[^']*apps\/api\/wrangler\.jsonc' /,
    );
    expect(server.command).toContain(" --port 8799 --inspector-port 9799 ");
    expect(server.command).toMatch(/--persist-to '[^']*build\/e2e\/fixture\/d1'$/);
    expect(server.cwd).toMatch(/apps\/api$/);
    expect(server.url).toBe("http://127.0.0.1:8799/api/v1/health");
  });
});
