import { WeatherData } from '../types';
import { getWeatherUI, isNightTime } from './weatherUtils';
import { hoursUntil, parisHourKey } from './riskOutlook';

/**
 * Last-known-good weather, per city.
 *
 * Without this the app is simply unusable offline: the Service Worker
 * deliberately skips `/api/`, and Open-Meteo lives on another origin whose
 * responses were never cached — so the SW's network-first fallback always
 * missed and the user got an error screen in a metro/lift/plane.
 *
 * Strategy is stale-while-revalidate: paint the cached forecast instantly,
 * refresh in the background, and *always* tell the user when what they're
 * looking at isn't live (see STALE_AFTER_MS).
 */

const PREFIX = 'meteo_cache_';
export const MAX_AGE_MS = 3 * 60 * 60 * 1000;   // beyond 3h, showing nothing beats showing fiction
export const STALE_AFTER_MS = 20 * 60 * 1000; // past 20 min, badge it as not-live

export interface CachedWeather {
  data: WeatherData;
  at: number;
}

/**
 * Moves a cached forecast forward to the present.
 *
 * The cache is painted as is for up to 3 h, so at 13:50 "Maint." still showed the
 * 11:00 slot and "Pluie · 1h" an hour long gone. Elapsed hours and quarters are
 * dropped, and once the hour has changed the "current" block becomes the forecast
 * made for this hour — a two-hour-old measurement is not "now".
 */
export function advanceCachedWeather(cached: CachedWeather, now: number = Date.now()): WeatherData {
  const { data, at } = cached;
  const elapsedHours = hoursUntil(`${parisHourKey(new Date(now))}:00`, new Date(at));
  const quarter = 15 * 60_000;
  const elapsedQuarters = Math.floor(now / quarter) - Math.floor(at / quarter);
  if (elapsedHours <= 0 && elapsedQuarters <= 0) return data;

  const elapsedMinutes = (now - at) / 60_000;
  const rainInTheHour = (data.rainInTheHour ?? [])
    .slice(Math.max(0, elapsedQuarters))
    .map((slot, i) => ({
      ...slot,
      minutes: i === 0 ? 0 : Math.max(5, Math.round((slot.minutes - elapsedMinutes) / 5) * 5),
    }));

  if (elapsedHours <= 0) return { ...data, rainInTheHour };

  const hourly = data.hourly.slice(elapsedHours);
  const slot = hourly[0];
  if (!slot) return { ...data, hourly, rainInTheHour };
  return {
    ...data,
    hourly,
    rainInTheHour,
    current: {
      ...data.current,
      temperature: slot.temp,
      feelsLike: Math.round((slot.temp + data.current.feelsLike - data.current.temperature) * 10) / 10,
      weatherCode: slot.weatherCode,
      weatherDesc: getWeatherUI(slot.weatherCode, isNightTime(data.sunrise, data.sunset, new Date(now))).label,
      iconName: slot.iconName,
      windSpeed: slot.windSpeed ?? data.current.windSpeed,
      windGusts: undefined,
      precipitation: undefined,
      uvIndex: undefined,
      upcoming: undefined,
      observed: undefined,
    },
  };
}

const keyFor = (cityKey: string) => `${PREFIX}${cityKey}`;

function parisDateKey(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

export function readWeatherCache(cityKey: string): CachedWeather | null {
  try {
    const raw = localStorage.getItem(keyFor(cityKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedWeather;
    if (!parsed?.data?.current || typeof parsed.at !== 'number') return null;
    if (Date.now() - parsed.at > MAX_AGE_MS || parisDateKey(parsed.at) !== parisDateKey(Date.now())) {
      localStorage.removeItem(keyFor(cityKey));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeWeatherCache(cityKey: string, data: WeatherData): void {
  const payload = JSON.stringify({ data, at: Date.now() } satisfies CachedWeather);
  try {
    localStorage.setItem(keyFor(cityKey), payload);
  } catch {
    // Almost certainly a quota error — a full 7-day forecast is sizeable and
    // users with many favourites accumulate entries. Drop every cached city
    // and keep only the one being viewed.
    try {
      Object.keys(localStorage)
        .filter(k => k.startsWith(PREFIX))
        .forEach(k => localStorage.removeItem(k));
      localStorage.setItem(keyFor(cityKey), payload);
    } catch {
      // Storage unavailable (private mode, disabled) — caching is optional.
    }
  }
}

export function isStale(at: number): boolean {
  return Date.now() - at > STALE_AFTER_MS;
}

export function formatCacheTime(at: number): string {
  return new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
