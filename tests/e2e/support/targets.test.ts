import { describe, expect, it } from "vitest";
import {
  externalBaseUrl,
  selectedTargets,
  targetPorts,
  webServers,
  type E2eTarget,
  type TargetServer,
} from "./targets.js";

describe("selectedTargets", () => {
  it("selects both targets, legacy first, when the variable is unset or blank", () => {
    expect(selectedTargets(undefined)).toEqual(["legacy", "astro"]);
    expect(selectedTargets(" ")).toEqual(["legacy", "astro"]);
  });

  it("reads a comma-separated list in the canonical order, without duplicates", () => {
    expect(selectedTargets("astro")).toEqual(["astro"]);
    expect(selectedTargets(" astro , legacy,astro ")).toEqual(["legacy", "astro"]);
  });

  it("refuses an unknown target rather than running fewer scenarios", () => {
    expect(() => selectedTargets("legacy,next")).toThrow(/E2E_TARGETS.*next/);
  });
});

describe("externalBaseUrl", () => {
  it("has none when the variable is unset or blank, whatever the targets", () => {
    expect(externalBaseUrl(undefined, ["legacy", "astro"])).toBeUndefined();
    expect(externalBaseUrl(" ", ["legacy", "astro"])).toBeUndefined();
  });

  it("points exactly one target at the running site", () => {
    expect(externalBaseUrl("http://127.0.0.1:1", ["astro"])).toBe("http://127.0.0.1:1");
    expect(externalBaseUrl("http://127.0.0.1:1", ["legacy"])).toBe("http://127.0.0.1:1");
  });

  it("refuses an external base URL for both targets, naming the variable to set", () => {
    expect(() => externalBaseUrl("http://127.0.0.1:1", ["legacy", "astro"])).toThrow(
      /E2E_BASE_URL.*one target.*E2E_TARGETS=legacy.*E2E_TARGETS=astro/,
    );
  });
});

describe("targetPorts", () => {
  it("defaults to 8788 for legacy and 8789 for astro", () => {
    expect(targetPorts({})).toEqual({ legacy: 8788, astro: 8789 });
  });

  it("reads E2E_LEGACY_PORT and E2E_ASTRO_PORT", () => {
    expect(targetPorts({ E2E_LEGACY_PORT: "8798", E2E_ASTRO_PORT: "8799" })).toEqual({
      legacy: 8798,
      astro: 8799,
    });
  });

  it("refuses a port that is not a TCP port number", () => {
    expect(() => targetPorts({ E2E_ASTRO_PORT: "87a9" })).toThrow(/E2E_ASTRO_PORT/);
    expect(() => targetPorts({ E2E_LEGACY_PORT: "70000" })).toThrow(/E2E_LEGACY_PORT/);
  });

  it("refuses the same port for both targets", () => {
    expect(() => targetPorts({ E2E_LEGACY_PORT: "8790", E2E_ASTRO_PORT: "8790" })).toThrow(
      /same port/,
    );
  });
});

describe("webServers", () => {
  const ports = { legacy: 8798, astro: 8799 };

  /** The server of `target` among the servers of `targets`. */
  function server(targets: E2eTarget[], target: E2eTarget): TargetServer {
    const found = webServers(targets, ports).find((candidate) => candidate.target === target);
    if (!found) throw new Error(`no ${target} server`);
    return found;
  }

  it("prepares the fixture in the first server's command only", () => {
    const legacy = server(["legacy", "astro"], "legacy");
    const astro = server(["legacy", "astro"], "astro");

    expect(legacy.command).toMatch(/^node --import tsx '[^']*prepare-legacy\.ts' && /);
    expect(astro.command).not.toContain("prepare-legacy");
  });

  it("prepares the fixture before building the website when astro runs alone", () => {
    const astro = server(["astro"], "astro");

    expect(astro.command).toMatch(
      /prepare-legacy\.ts' && bun run --cwd '[^']*apps\/web' build && /,
    );
  });

  it("serves the website and the API in one wrangler process on the fixture D1", () => {
    const astro = server(["astro"], "astro");

    expect(astro.command).toMatch(
      /wrangler' dev -c '[^']*apps\/web\/dist\/server\/wrangler\.json' -c '[^']*apps\/api\/wrangler\.jsonc' /,
    );
    expect(astro.command).toContain(" --port 8799 --inspector-port 9799 ");
    expect(astro.command).toMatch(/--persist-to '[^']*build\/e2e\/fixture\/d1'$/);
    expect(astro.url).toBe("http://127.0.0.1:8799/api/v1/health");
  });

  it("serves the legacy site with its own inspector port on the fixture D1", () => {
    const legacy = server(["legacy"], "legacy");

    expect(legacy.command).toContain(" --port 8798 --inspector-port 9798 ");
    expect(legacy.command).toMatch(/--persist-to '[^']*build\/e2e\/fixture\/d1'$/);
    expect(legacy.cwd).toMatch(/apps\/api$/);
    expect(legacy.url).toBe("http://127.0.0.1:8798/api/v1/health");
  });
});
