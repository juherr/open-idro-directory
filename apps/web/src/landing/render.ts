import { escapeHtml } from "../html.ts";
import { formatNumber } from "../i18n/format.ts";
import type { Lang } from "../i18n/lang.ts";
import { countryName } from "../i18n/shared.ts";
import { LANDING_CONSTANTS, LANDING_COPY } from "./copy.ts";
import { ADD_COUNTRY_ISSUE_URL } from "./data.ts";
import {
  countryCaption,
  countryCards,
  countryFlag,
  popularChips,
  type CountryCard,
} from "./model.ts";

// The markup of the country grid and the chips, as landing.js writes it. The
// page prerenders it at build time and its script writes it again on a
// language or data change, so both come from here.

function countryCardHtml(card: CountryCard, lang: Lang): string {
  const name = escapeHtml(countryName(card.code, lang));
  const count =
    card.count > 0
      ? `<div class="country-count">${escapeHtml(formatNumber(card.count, lang))}</div>`
      : "";
  const content =
    `<div class="country-card-top">` +
    `<span class="country-flag" aria-hidden="true">${escapeHtml(countryFlag(card.code))}</span>` +
    `<span class="status-dot ${card.status}"></span>` +
    `</div>` +
    `<div class="country-name">${name}</div>` +
    count +
    `<div class="country-caption">${escapeHtml(countryCaption(card, lang))}</div>`;
  const className = `country-card country-card-${card.status}`;
  if (!card.href) return `<article class="${className}" aria-label="${name}">${content}</article>`;
  const target = card.href.startsWith("http") ? ' target="_blank" rel="noreferrer"' : "";
  return `<a class="${className}" href="${escapeHtml(card.href)}"${target}>${content}</a>`;
}

function addCountryCardHtml(lang: Lang): string {
  const copy = LANDING_COPY[lang];
  return (
    `<a class="country-card country-card-cta" href="${ADD_COUNTRY_ISSUE_URL}" target="_blank" rel="noreferrer">` +
    `<div class="country-card-top">` +
    `<span class="country-flag" aria-hidden="true">${LANDING_CONSTANTS.addCountryFlag}</span>` +
    `<span class="country-code">${LANDING_CONSTANTS.addCountryCode}</span>` +
    `</div>` +
    `<div class="country-name">${escapeHtml(copy.addCountryTitle)}</div>` +
    `<div class="country-caption">${escapeHtml(copy.addCountryBody)}</div>` +
    `</a>`
  );
}

/** The content of `#country-grid`: one card per country, then the add-your-country card. */
export function countryGridHtml(stats: Parameters<typeof countryCards>[0], lang: Lang): string {
  const cards = countryCards(stats, lang).map((card) => countryCardHtml(card, lang));
  return cards.join("") + addCountryCardHtml(lang);
}

/** The content of `#popular-chips`. */
export function chipsHtml(lang: Lang): string {
  return popularChips(lang)
    .map(({ label, href }) => `<a class="chip" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`)
    .join("");
}
