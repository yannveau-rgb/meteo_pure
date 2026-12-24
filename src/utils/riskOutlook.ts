import { VigilanceCategory, VigilanceStatus } from '../types';
// Explicit extension: this module also runs as native ESM in api/ (Vercel).
import { calculateVigilance } from './weatherUtils.js';

/** How far ahead the estimated risk looks. */
export const RISK_HORIZON_HOURS = 24;

/** One hour of forecast. `null` means the source did not say, never "zero". */
export interface RiskHour {
  /** Start of the hour, Paris time: "2026-12-24T17:00". */
  time: string;
  temp: number | null;
  windSpeed: number | null;
  windGusts: number | null;
  weatherCode: number | null;
  precipitation: number | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && !Number.isNaN(v) ? v : null);

/**
 * Slices raw Open-Meteo hourly series into the hours to assess.
 *
 * Precipitation, gusts and the weather code describe the hour that ENDS at their
 * timestamp; temperature and mean wind are instant values. The hour starting at
 * index `i` therefore takes the former at `i + 1`.
 *
 * `resolveCode` lets the app pass its own multi-model code (already hour-aligned),
 * so the risk level never disagrees with the hourly strip.
 */
export function buildRiskHours(
  hourly: any,
  startIdx: number,
  count: number = RISK_HORIZON_HOURS,
  resolveCode?: (idx: number) => number
): RiskHour[] {
  const times: string[] = hourly?.time ?? [];
  const out: RiskHour[] = [];
  for (let i = Math.max(0, startIdx); i < startIdx + count && i < times.length; i++) {
    const rawCode = num(hourly.weather_code?.[i + 1]);
    out.push({
      time: times[i],
      temp: num(hourly.temperature_2m?.[i]),
      windSpeed: num(hourly.wind_speed_10m?.[i]),
      windGusts: num(hourly.wind_gusts_10m?.[i + 1]),
      weatherCode: rawCode !== null && resolveCode ? resolveCode(i) : rawCode,
      precipitation: num(hourly.precipitation?.[i + 1]),
    });
  }
  return out;
}

const RANK = { green: 0, yellow: 1, orange: 2, red: 3 } as const;
const LABEL = { green: 'Verte', yellow: 'Jaune', orange: 'Orange', red: 'Rouge' } as const;

/** Rank of a level, for comparisons. Unknown strings count as green. */
export function levelRank(level: string | undefined | null): number {
  return RANK[level as keyof typeof RANK] ?? 0;
}

/**
 * Worst level per category over the given hours, with the first hour reaching it.
 *
 * `daySum` is today's rain total: a long, light rain is a flood risk no single
 * hour reveals. The coming 24-hour total is considered too, whichever is higher.
 */
export function assessOutlook(hours: RiskHour[], daySum?: number): VigilanceStatus {
  // Temperate, windless, dry: every category starts green with its default text.
  const categories: VigilanceCategory[] = calculateVigilance(15, 0, 0, 0).categories;
  const raise = (i: number, candidate: VigilanceCategory, peakAt?: string) => {
    if (levelRank(candidate.level) > levelRank(categories[i].level)) {
      categories[i] = peakAt ? { ...candidate, peakAt } : candidate;
    }
  };

  for (const h of hours) {
    const at = calculateVigilance(
      h.temp ?? 15,
      h.windSpeed ?? undefined,
      h.weatherCode ?? 0,
      h.precipitation ?? 0,
      undefined,
      h.windGusts ?? undefined
    ).categories;
    at.forEach((cat, i) => raise(i, cat, h.time));
  }

  const rainKnown = hours.some(h => h.precipitation !== null);
  const coming = hours.reduce((sum, h) => sum + (h.precipitation ?? 0), 0);
  raise(2, calculateVigilance(15, 0, 0, 0, Math.max(daySum ?? 0, coming)).categories[2]);

  // No data is not "no risk": say so instead of leaving the reassuring default.
  const unknown = (i: number, label: string) => {
    if (categories[i].level !== 'green') return;
    categories[i] = {
      ...categories[i],
      description: `${label} : donnée indisponible, niveau non évalué.`,
      advice: 'Consultez la vigilance officielle de Météo-France.',
    };
  };
  if (!hours.some(h => h.weatherCode !== null)) unknown(0, 'Orages');
  if (!hours.some(h => h.windSpeed !== null || h.windGusts !== null)) unknown(1, 'Vent');
  if (!rainKnown && daySum === undefined) unknown(2, 'Pluie');
  if (!hours.some(h => h.temp !== null)) unknown(3, 'Température');

  const globalLevel = categories.reduce<VigilanceStatus['globalLevel']>(
    (top, c) => (levelRank(c.level) > levelRank(top) ? c.level : top), 'green'
  );
  return { globalLevel, globalLabel: LABEL[globalLevel], categories };
}

/** The category that sets the global level, if any is above green. */
export function topCategory(status: VigilanceStatus): VigilanceCategory | undefined {
  return status.categories
    .filter(c => c.level !== 'green')
    .sort((a, b) => levelRank(b.level) - levelRank(a.level))[0];
}

/** "2026-12-24T17" for an instant, in Paris time (the format of Open-Meteo hours). */
export function parisHourKey(at: Date): string {
  const p: Record<string, string> = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).forEach(x => { p[x.type] = x.value; });
  return `${p.year}-${p.month}-${p.day}T${p.hour}`;
}

/** Hours from `now` until the peak hour starts (0 when it has started). */
export function hoursUntil(peakAt: string | undefined, now: Date): number {
  if (!peakAt) return 0;
  const utc = (key: string) => Date.parse(`${key.substring(0, 13)}:00:00Z`);
  return Math.max(0, Math.round((utc(peakAt) - utc(parisHourKey(now))) / 3_600_000));
}

/** "en ce moment", "vers 17 h", "demain vers 3 h" — empty when no hour is known. */
export function formatPeak(peakAt: string | undefined, now: Date = new Date()): string {
  if (!peakAt) return '';
  if (hoursUntil(peakAt, now) === 0) return 'en ce moment';
  const hour = parseInt(peakAt.substring(11, 13), 10);
  const sameDay = peakAt.substring(0, 10) === parisHourKey(now).substring(0, 10);
  return `${sameDay ? '' : 'demain '}vers ${hour} h`;
}
