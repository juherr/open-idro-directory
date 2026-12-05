import type { Lang } from "./lang.ts";

// Number and time formatting of the legacy shared.js (`formatNumber`,
// `relativeTime`), with the clock passed in so the result is testable.

function locale(lang: Lang): string {
  return lang === "fr" ? "fr-FR" : "en-US";
}

/** `value` rounded and grouped the `lang` way; 0 when it is not a number. */
export function formatNumber(value: unknown, lang: Lang): string {
  return Math.round(Number(value) || 0).toLocaleString(locale(lang));
}

/** How long before `now` the `iso` timestamp is, or its date past 30 days. */
export function relativeTime(iso: string | undefined, lang: Lang, now: number): string {
  if (!iso) return "—";
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "—";
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return lang === "fr" ? "à l'instant" : "just now";
  if (minutes < 60) return lang === "fr" ? `il y a ${minutes} min` : `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return lang === "fr" ? `il y a ${hours} h` : `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return lang === "fr" ? `il y a ${days} j` : `${days} d ago`;
  return new Date(iso).toLocaleDateString(locale(lang));
}

/** The calendar date of `iso` in UTC, spelled out the `lang` way; `""` when it is not a date. */
export function formatDate(iso: string, lang: Lang): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(locale(lang), { dateStyle: "long", timeZone: "UTC" });
}
