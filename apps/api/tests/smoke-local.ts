const configuredBaseUrl = process.env.API_BASE_URL ?? "http://127.0.0.1:8787";
const siteOrigin = new URL(configuredBaseUrl).origin;

const checks = [
  "/api/v1/health",
  "/api/v1/sources",
  "/api/v1/parties?limit=1",
  "/openapi.json",
  "/docs",
];

for (const path of checks) {
  const response = await fetch(`${siteOrigin}${path}`);
  if (!response.ok) {
    throw new Error(`Smoke check failed for ${path}: ${response.status}`);
  }
}

const docs = await fetch(`${siteOrigin}/docs`);
if (!docs.headers.get("content-type")?.includes("text/html")) {
  throw new Error(`Smoke check failed for /docs: ${docs.headers.get("content-type")}`);
}

const methodCheck = await fetch(`${siteOrigin}/api/v1/parties`, { method: "POST" });
if (methodCheck.status !== 404 && methodCheck.status !== 405) {
  throw new Error(`Unexpected write endpoint response: ${methodCheck.status}`);
}

console.log(`Local API smoke checks passed against ${siteOrigin}.`);

export {};
