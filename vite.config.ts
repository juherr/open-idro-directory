import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: [
      "dist/**",
      "node_modules/**",
      "data/raw/**",
      "data/registry.json",
      "data/registry.min.json",
      "data/registry.ndjson",
      "data/registry.csv",
      "data/registry-invalid.json",
      "data/sources.json",
      "data/stats.json",
      // Generated like the datasets above. `JSON.stringify` always expands
      // arrays, the formatter collapses the short ones, and neither is worth a
      // formatting pass over an artifact nobody edits by hand.
      "data/reports/**",
      "schemas/*.json",
      "tests/fixtures/fr-afirev/public-prefixes.json",
      // Formatting rewrites the escaped Astro island payload, so the captured
      // page would stop matching what SuisseEnergie actually serves.
      "tests/fixtures/ch-suisseenergie/register.html",
      "tests/fixtures/dk-fstyr/idro-registration-2026-09.html",
      "tests/fixtures/hr-croidro/pretraga-2026-10.html",
      // `pdftotext -layout` captures: the column positions are the test data.
      "tests/fixtures/ie-tii/idro-public-register.json",
      "tests/fixtures/ie-tii/idro-public-register-2026-11-09.json",
      "tests/fixtures/ie-tii/idro-public-register-2026-11-30.json",
      // The zevi.ie page that links the current register edition, as served.
      "tests/fixtures/ie-tii/idro-listing-page-2026-12.html",
      // Trimmed from a live `/ocpi/static` capture: CPOs and locations removed,
      // every kept field and value as TII serves it.
      "tests/fixtures/ie-tii-dxp/static.json",
      "tests/fixtures/se-energimyndigheten/idro-landing-page-2026-10.html",
      "build/change-summary.md",
      "build/change-summary-pr.md",
      // Serena rewrites its project file in its own format whenever it activates
      // the project, so formatting it would only dirty the tree again.
      ".serena/**",
    ],
  },
  lint: {
    ignorePatterns: ["dist/**", "node_modules/**"],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
});
