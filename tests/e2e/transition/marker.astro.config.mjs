// Build "B" of the transition harness: the website's own Astro config, plus a
// Vite plugin that appends a marker to every page script of apps/web. The
// scripts then hash differently from a plain build ("A"), as after a real
// deploy that changed them, and a page that ran build B's code says so through
// `globalThis.__transitionBuild`. Test-only: production builds never load it.
import base from "../../../apps/web/astro.config.mjs";

export const TRANSITION_MARKER = "B";

/** @type {import("vite").Plugin} */
const markerPlugin = {
  name: "transition-build-marker",
  enforce: "post",
  transform(code, id) {
    // Astro's hoisted page scripts: `<file>.astro?astro&type=script&index=0&lang.ts`.
    if (!id.includes("/apps/web/src/") || !id.includes("type=script")) return null;
    return {
      code: `${code}\nglobalThis.__transitionBuild = ${JSON.stringify(TRANSITION_MARKER)};\n`,
      map: null,
    };
  },
};

export default {
  ...base,
  vite: { ...base.vite, plugins: [...(base.vite?.plugins ?? []), markerPlugin] },
};
