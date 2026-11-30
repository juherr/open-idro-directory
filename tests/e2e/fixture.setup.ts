// Runs before the scenarios of each target, through its own origin: on
// `astro` the request crosses the website's `API` binding, so the check
// fails when the binding reached any API other than this run's fixture.
import { expect, test as setup } from "@playwright/test";
import { E2E_FIXTURE } from "./fixtures/dataset.js";

interface PartyPage {
  data: { items: Array<{ preferredName: string }>; pagination: { nextCursor: string | null } };
}

setup("the target serves the browser-suite fixture", async ({ request }) => {
  const response = await request.get("/api/v1/parties?q=Voltline&limit=100");
  expect(response.status()).toBe(200);

  const { data } = (await response.json()) as PartyPage;
  expect(data.pagination.nextCursor).toBeNull();
  const names = data.items.map((party) => party.preferredName).sort();
  expect(names).toEqual(
    Array.from(
      { length: E2E_FIXTURE.voltlineCount },
      (_, index) => `Voltline ${String(index + 1).padStart(2, "0")}`,
    ),
  );
});
