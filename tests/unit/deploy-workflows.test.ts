// The deploy workflows must let the stale-deploy guard (scripts/ci/deploy-scope.ts)
// stop every write to production: a refusal or a read error fails the guard
// step, and a skip sets `deploy=false`. Either way no D1 migration, no D1
// import and no Worker deploy may run (#143).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const ROOT = resolve(import.meta.dirname, "../..");
const GATE = "steps.scope.outputs.deploy == 'true'";

interface Step {
  readonly id?: string;
  readonly name?: string;
  readonly if?: string;
  readonly run?: string;
  readonly uses?: string;
  readonly "continue-on-error"?: unknown;
}

interface Workflow {
  readonly on: { readonly workflow_dispatch: { readonly inputs: Record<string, unknown> } };
  readonly jobs: Record<string, { readonly steps: Step[]; readonly "continue-on-error"?: unknown }>;
}

function workflow(file: string): Workflow {
  return parse(readFileSync(resolve(ROOT, ".github/workflows", file), "utf8")) as Workflow;
}

function label(step: Step): string {
  return step.name ?? step.run ?? step.uses ?? "?";
}

describe.each([
  {
    file: "deploy-api.yml",
    writes: [/migrate:remote/, /import:remote/, /\bdeploy -- --tag\b/],
    inputs: ["allow_older", "allow_unverified", "force_import"],
  },
  {
    file: "deploy-web.yml",
    writes: [/wrangler deploy --tag/],
    inputs: ["allow_older", "allow_unverified"],
  },
])("$file", ({ file, writes, inputs }) => {
  const { on, jobs } = workflow(file);
  const job = jobs.deploy!;
  const guard = job.steps.findIndex((step) => step.id === "scope");
  const after = job.steps.slice(guard + 1);

  it("runs the guard step, which cannot be told to carry on after a failure", () => {
    expect(guard).toBeGreaterThan(-1);
    const step = job.steps[guard]!;
    expect(step.run).toContain("scripts/ci/deploy-scope.ts");
    expect(step.if).toBeUndefined();
    expect(step["continue-on-error"]).toBeUndefined();
    expect(job["continue-on-error"]).toBeUndefined();
  });

  it.each(writes.map((pattern) => [pattern.source, pattern] as const))(
    "runs %s after the guard",
    (_, pattern) => {
      const index = job.steps.findIndex((step) => pattern.test(step.run ?? ""));

      expect(index).toBeGreaterThan(guard);
    },
  );

  it("gates every later step on the guard's decision alone", () => {
    for (const step of after) {
      // An expression without a status function implies success(): a failed
      // guard skips the step. `&&` may only narrow it further.
      const condition = step.if ?? "";
      expect(condition === GATE || condition.startsWith(`${GATE} && `), label(step)).toBe(true);
      expect(condition, label(step)).not.toMatch(/always\(|cancelled\(|failure\(|success\(|\|\|/);
      expect(step["continue-on-error"], label(step)).toBeUndefined();
    }
  });

  it.runIf(file === "deploy-web.yml")(
    "carries the served release's assets between the build and the deploy (#168)",
    () => {
      const index = (pattern: RegExp) =>
        job.steps.findIndex((step) => pattern.test(step.run ?? ""));
      const build = index(/bun run web:build/);
      const carry = index(/scripts\/ci\/carry-web-assets\.ts/);
      const deploy = index(/wrangler deploy --tag/);
      const smoke = index(/--astro-assets-dir/);

      expect(build).toBeGreaterThan(guard);
      expect(carry).toBeGreaterThan(build);
      expect(deploy).toBeGreaterThan(carry);
      const run = job.steps[carry]!.run!;
      expect(run).toContain("--origin https://idro.juherr.dev");
      expect(run).toContain("--client-dir apps/web/dist/client");
      expect(run).not.toContain("--dry-run");
      // The production smoke test checks an asset of this build, not a carried one.
      const snapshot = run.indexOf(
        'cp -R apps/web/dist/client/_astro "$RUNNER_TEMP/web-build-assets"',
      );
      expect(snapshot).toBeGreaterThan(-1);
      expect(snapshot).toBeLessThan(run.indexOf("carry-web-assets.ts"));
      expect(job.steps[smoke]!.run).toContain('--astro-assets-dir "$RUNNER_TEMP/web-build-assets"');
    },
  );

  it("passes the bypass inputs only from their own dispatch inputs", () => {
    expect(Object.keys(on.workflow_dispatch.inputs).sort()).toEqual(inputs);
    const run = job.steps[guard]!.run!;
    expect(run).toContain('if [ "$ALLOW_OLDER" = true ]; then flags+=(--allow-older); fi');
    expect(run).toContain(
      'if [ "$ALLOW_UNVERIFIED" = true ]; then flags+=(--allow-unverified); fi',
    );
  });
});

// The import rewrites every D1 table: it runs only when the import scope
// (scripts/ci/import-scope.ts) finds that the active release does not hold
// the bundle's dataset, or a dispatch forces it (#179).
describe("deploy-api.yml import scope", () => {
  const { jobs } = workflow("deploy-api.yml");
  const steps = jobs.deploy!.steps;
  const indexOf = (pattern: RegExp) => steps.findIndex((step) => pattern.test(step.run ?? ""));
  const scope = steps.findIndex((step) => step.id === "import-scope");

  it("decides after the migrations and before the import", () => {
    expect(scope).toBeGreaterThan(indexOf(/migrate:remote/));
    expect(scope).toBeLessThan(indexOf(/import:remote/));
    expect(steps[scope]!.run).toContain("scripts/ci/import-scope.ts");
    expect(steps[scope]!.if).toBe(GATE);
  });

  it("runs the import only when the import scope asks for it", () => {
    expect(steps[indexOf(/import:remote/)]!.if).toBe(
      `${GATE} && steps.import-scope.outputs.import == 'true'`,
    );
  });

  it("forces the import only from its own dispatch input", () => {
    expect(steps[scope]!.run).toContain('if [ "$FORCE_IMPORT" = true ]; then flags+=(--force); fi');
    expect((steps[scope] as { env?: Record<string, string> }).env?.FORCE_IMPORT).toBe(
      "${{ inputs.force_import }}",
    );
  });
});
