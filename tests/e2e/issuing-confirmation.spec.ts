import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_FIXTURE } from "./fixtures/dataset.js";
import { resultRow, search } from "./support/results.js";

// The issuing authority, the listings by other registers and the
// confirmation by the issuing register, as the detail panel words them
// (docs/data-model.md, "Reference Scenarios" 2 and 3). The confirmation
// date of the fixture is SEEN_AT, a calendar date the panel shows in UTC.

const { issuingCases } = E2E_FIXTURE;

function detailPanel(page: Page) {
  return page.getByRole("complementary", { name: /^(Party details|Détails de l'opérateur)$/ });
}

/** The provenance card of the register `sourceId`. */
function observationCard(panel: Locator, sourceId: string) {
  return panel.getByRole("article").filter({ hasText: sourceId });
}

/** The section headed `name` of the panel. */
function section(panel: Locator, name: string) {
  return panel.getByRole("region", { name });
}

async function openParty(page: Page, name: string) {
  await page.goto("/explore/");
  await search(page, name);
  await resultRow(page, name).click();
  const panel = detailPanel(page);
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText(name);
  return panel;
}

/**
 * Switches to French with the panel still open. The open panel covers the
 * header's language switch at desktop width, but does not trap the focus: a
 * keyboard user reaches the switch and presses Enter, as here.
 */
async function switchToFrench(page: Page) {
  const button = page.getByRole("button", { name: "FR", exact: true });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
}

test("a Danish identifier listed in Sweden keeps Denmark as its issuer, in English and French", async ({
  page,
}) => {
  const panel = await openParty(page, issuingCases.danishName);

  await expect(section(panel, "Issuing authority")).toContainText("Issuing country");
  await expect(section(panel, "Issuing authority")).toContainText("Denmark");

  const confirmation = section(panel, "Issuing-register confirmation");
  await expect(confirmation.getByRole("listitem")).toHaveCount(1);
  await expect(confirmation.getByRole("listitem")).toContainText(
    "Confirmed by the issuing register: Danish Energy Agency",
  );
  await expect(confirmation.getByRole("listitem")).toContainText("Confirmed on November 1, 2026");

  const swedish = observationCard(panel, "se-energimyndigheten");
  const danish = observationCard(panel, "dk-fstyr");
  await expect(swedish).toContainText("Observed/listed in Sweden");
  await expect(swedish).toContainText("Listing from another register");
  await expect(swedish).not.toContainText("Official assignment");
  await expect(danish).toContainText("Official assignment");
  await expect(danish).not.toContainText("Observed/listed in");
  // The authority dot is not the only cue: each card names its level.
  await expect(swedish).toContainText("Level of this observation: Secondary");
  await expect(danish).toContainText("Level of this observation: Authoritative");

  // The panel stays open while the language changes.
  await switchToFrench(page);
  await expect(section(panel, "Autorité émettrice")).toContainText("Pays émetteur");
  await expect(section(panel, "Autorité émettrice")).toContainText("Danemark");
  const confirmationFr = section(panel, "Confirmation par le registre émetteur");
  await expect(confirmationFr.getByRole("listitem")).toContainText(
    "Confirmé par le registre émetteur : Danish Energy Agency",
  );
  await expect(confirmationFr.getByRole("listitem")).toContainText("Confirmé le 1 novembre 2026");
  await expect(swedish).toContainText("Observé/listé dans : Suède");
  await expect(swedish).not.toContainText("Attribution officielle");
  await expect(swedish).toContainText("Niveau de cette observation : Secondaire");
  await expect(danish).toContainText("Attribution officielle");
  await expect(danish).toContainText("Niveau de cette observation : Faisant autorité");
});

test("a Dutch identifier listed in Poland reads as unchecked, never as invalid", async ({
  page,
}) => {
  const panel = await openParty(page, issuingCases.dutchName);

  await expect(section(panel, "Issuing authority")).toContainText("Netherlands");
  const confirmation = section(panel, "Issuing-register confirmation");
  await expect(confirmation.getByRole("listitem")).toContainText(
    "Could not be checked: the issuing register is not available",
  );
  await expect(confirmation).not.toContainText("Confirmed on");
  const polish = observationCard(panel, "pl-eipa");
  await expect(polish).toContainText("Observed/listed in Poland");
  await expect(polish).toContainText("Level of this observation: Secondary");
  // Asserted once the wording is on screen, so an empty panel cannot pass.
  await expect(panel).not.toContainText(/invalid/i);

  await switchToFrench(page);
  const confirmationFr = section(panel, "Confirmation par le registre émetteur");
  await expect(confirmationFr.getByRole("listitem")).toContainText(
    "Vérification impossible : le registre émetteur n'est pas disponible",
  );
  await expect(polish).toContainText("Observé/listé dans : Pologne");
  await expect(section(panel, "Autorité émettrice")).toContainText("Pays-Bas");
  await expect(panel).not.toContainText(/invalide/i);
});
