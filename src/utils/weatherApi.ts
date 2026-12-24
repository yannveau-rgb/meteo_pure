import { Commune, WeatherData, CurrentWeather, HourlyForecastItem, DailyForecastItem } from '../types';
import { parseRealMinutelyRain, reconcileCurrentRain, getWeatherUI, isNightTime } from './weatherUtils';
import { consensus, skyCodeFromCloudCover, computeRepresentativeDailyCode } from './skyCodes';
import { buildRiskHours, assessOutlook, RISK_HORIZON_HOURS } from './riskOutlook';
import { assessConfidence, assessRainAgreement } from './forecastConfidence';
import { fetchObservation } from './observationApi';

export { consensus, skyCodeFromCloudCover, computeRepresentativeDailyCode };

// Météo-France returns precipitation_probability as null for all 240 hours on
// /v1/meteofrance, so this field is always somebody else's. Take it from the
// GFS/ICON blend, whose probability is calibrated, rather than from ECMWF —
// its 0.25° grid is the coarsest of the three for showers.
export const PREFER_BLEND = new Set(['precipitation_probability', 'precipitation_probability_max']);

/**
 * 3-way coalesce of a daily/hourly series object: prefers whatever `primary`
 * already has, then `secondary`, then `tertiary` — except for the
 * PREFER_BLEND fields, which prefer `tertiary` over `secondary`. Mutates and
 * returns `primary`.
 */
export function mergeSeries(primary: any, secondary: any, tertiary: any) {
  const keys = new Set<string>([
    ...Object.keys(secondary ?? {}),
    ...Object.keys(tertiary ?? {}),
  ]);
  for (const key of keys) {
    const sources = PREFER_BLEND.has(key) ? [tertiary, secondary] : [secondary, tertiary];
    for (const source of sources) {
      const srcArr = source?.[key];
      if (!Array.isArray(srcArr)) continue;
      const curArr = primary[key];
      if (!curArr || !Array.isArray(curArr)) {
        primary[key] = [...srcArr];
        continue;
      }
      const maxLength = Math.max(curArr.length, srcArr.length);
      const merged: any[] = [];
      for (let i = 0; i < maxLength; i++) {
        const curVal = curArr[i];
        if (i < curArr.length && curVal !== null && curVal !== undefined) {
          merged.push(curVal);
        } else if (i < srcArr.length && srcArr[i] !== null && srcArr[i] !== undefined) {
          merged.push(srcArr[i]);
        } else {
          merged.push(i < curArr.length ? curArr[i] : null);
        }
      }
      primary[key] = merged;
    }
  }
  return primary;
}

const isStormCode = (code: unknown): boolean => code === 95 || code === 96 || code === 99;
/** Rain, snow or storm: anything falling, as opposed to sky state or fog. */
const isActiveCode = (code: unknown): boolean => typeof code === 'number' && code >= 50;

/** Days requested from every model — the UI renders exactly 7 (see the daily loop). */
const FORECAST_DAYS = 7;

/** Longest the forecast waits for a station observation before shipping without it. */
export const OBSERVATION_BUDGET_MS = 1500;
/** Hours over which the gap between the displayed temperature and the models fades out. */
const ANCHOR_FADE_HOURS = 4;
/** Beyond this distance a station only informs the temperature, never wind, humidity or rain. */
export const OBSERVATION_LOCAL_KM = 10;

/** Resolves with `promise`, or with `fallback` once `ms` have elapsed — whichever comes first. */
export function withBudget<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

/**
 * Search French communes by name via the official geo.api.gouv.fr.
 * Throws on failure: "service indisponible" and "aucune commune" are two
 * different answers, and returning [] for both hid the first one.
 */
export async function searchFrenchCommunes(query: string): Promise<Commune[]> {
  if (!query || query.trim().length < 2) return [];
  try {
    const formattedQuery = encodeURIComponent(query.trim());
    const response = await fetch(
      `https://geo.api.gouv.fr/communes?nom=${formattedQuery}&fields=nom,code,codesPostaux,centre,codeDepartement&limit=8`
    );
    if (!response.ok) throw new Error('Search failed');
    return await response.json();
  } catch (error) {
    console.error('Error searching communes:', error);
    throw error;
  }
}

/**
 * Reverse-geocode coordinates to get the nearest French commune.
 */
export async function getCommuneByCoords(lat: number, lon: number): Promise<Commune | null> {
  try {
    const response = await fetch(
      `https://geo.api.gouv.fr/communes?lat=${lat}&lon=${lon}&fields=nom,code,codesPostaux,centre,codeDepartement&limit=1`
    );
    if (!response.ok) throw new Error('Reverse geocoding failed');
    const data = await response.json();
    return data.length > 0 ? data[0] : null;
  } catch (error) {
    console.error('Error reverse geocoding:', error);
    return null;
  }
}

/** Longest wait per Open-Meteo model endpoint so one slow endpoint never blocks the others. */
const MODEL_FETCH_TIMEOUT_MS = 6500;

function fetchJsonWithTimeout(url: string, label: string, parentSignal?: AbortSignal): Promise<any> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), MODEL_FETCH_TIMEOUT_MS);

  return fetch(url, { signal: controller.signal })
    .then(r => {
      if (!r.ok) throw new Error(`${label} status ${r.status}`);
      return r.json();
    })
    .finally(() => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    });
}

/**
 * Fetch Weather Data for selected French commune via Open-Meteo using Météo-France high-resolution model.
 */
export async function fetchWeatherData(commune: Commune, signal?: AbortSignal): Promise<WeatherData> {
  const [longitude, latitude] = commune.centre.coordinates;

  // Primary: Météo-France AROME model (1.3 km resolution over France — highest precision available)
  const currentVars = 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,pressure_msl,visibility';
  const hourlyVars  = 'temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover,cloud_cover_low,cloud_cover_mid,cape';
  const stdHourlyVars = `${hourlyVars},uv_index`;
  const ecmwfHourlyVars = 'temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover,cape';
  const dailyVars   = 'weather_code,temperature_2m_max,temperature_2m_min,uv_index_max,sunrise,sunset,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,precipitation_probability_max';
  const minuteVars  = 'precipitation,weather_code,lightning_potential';

  // Payload diet (startup speed): the UI only ever reads 7 days (daily loop
  // k < 7) and the 15-min series only for the current hour + the next 12
  // (rain-in-the-hour nowcast and per-hour lightning). Asking for 10 days of
  // minutely_15 shipped 960 rows per model that were never read — ~70% of each
  // response. `past_minutely_15=4` keeps the whole current hour so the
  // per-hour lightning max and the current-slot lookup stay correct.
  const minutelyWindow = `minutely_15=${minuteVars}&past_minutely_15=4&forecast_minutely_15=56`;

  const urlMeteoFrance = `https://api.open-meteo.com/v1/meteofrance?latitude=${latitude}&longitude=${longitude}&current=${currentVars}&hourly=${hourlyVars}&daily=${dailyVars}&${minutelyWindow}&forecast_days=${FORECAST_DAYS}&timezone=Europe/Paris`;

  // Secondary: standard endpoint (GFS/ECMWF-open-data/ICON "best_match" blend) — supports minutely_15 & hourly uv_index unlike /v1/ecmwf
  const urlStandard = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=${currentVars}&hourly=${stdHourlyVars}&daily=${dailyVars}&${minutelyWindow}&forecast_days=${FORECAST_DAYS}&timezone=Europe/Paris`;

  // Tertiary: ECMWF IFS — AROME covers only ~2 days and ARPEGE ~4 days (both return
  // null beyond that in the /v1/meteofrance response), so days 5-10 currently fell
  // back to the generic "best_match" blend above. ECMWF has stronger medium-range
  // skill than that generic blend, so it's used specifically to fill that gap.
  // No `current`/`minutely_15` needed — ECMWF is never used for today's precision.
  const urlEcmwf = `https://api.open-meteo.com/v1/ecmwf?latitude=${latitude}&longitude=${longitude}&hourly=${ecmwfHourlyVars}&daily=${dailyVars}&forecast_days=${FORECAST_DAYS}&timezone=Europe/Paris`;

  let data: any = null;
  let fallbackData: any = null;
  let ecmwfData: any = null;

  // Per-model series, captured pre-merge. Model agreement can only be measured
  // against un-blended values, and the consensus median needs each model's own
  // number rather than the coalesced one.
  type ModelSeries = { hourlyTemp: any[]; dailyMax: any[]; dailyMin: any[]; hourlyCloud: any[]; dailyPrecip: any[] };
  const empty = (): ModelSeries => ({ hourlyTemp: [], dailyMax: [], dailyMin: [], hourlyCloud: [], dailyPrecip: [] });
  const models: { meteoFrance: ModelSeries; ecmwf: ModelSeries; blend: ModelSeries } = {
    meteoFrance: empty(), ecmwf: empty(), blend: empty(),
  };

  // Requested alongside the models rather than after them — a measurement that
  // arrives half a second late is a measurement the user never sees.
  const observationPromise = fetchObservation(latitude, longitude, signal);

  try {
    const [resMF, resStd, resEcmwf] = await Promise.allSettled([
      fetchJsonWithTimeout(urlMeteoFrance, 'MeteoFrance', signal),
      fetchJsonWithTimeout(urlStandard, 'Standard API', signal),
      fetchJsonWithTimeout(urlEcmwf, 'ECMWF', signal),
    ]);

    if (resMF.status === 'fulfilled') {
      data = resMF.value;
    }
    if (resStd.status === 'fulfilled') {
      fallbackData = resStd.value;
      if (!data) data = fallbackData; // If MeteoFrance failed completely
    }
    if (resEcmwf.status === 'fulfilled') {
      ecmwfData = resEcmwf.value;
    }

    if (!data) {
      // A superseded request (city switched, component unmounted) is not a
      // failure and must not surface as one — otherwise React StrictMode's
      // double-mount in dev, or any fast city switch in production, logs a
      // bogus "connexion échouée" and can flash an error state.
      if (signal?.aborted) {
        const abortErr = new Error('Requête météo annulée');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw new Error('Échec de la connexion à l\'API météo. Veuillez vérifier votre connexion ou réessayer.');
    }

    // Snapshot each model's own temperatures and cloud covers before the merge overwrites them.
    const snapshot = (src: any): ModelSeries => ({
      hourlyTemp: Array.isArray(src?.hourly?.temperature_2m) ? [...src.hourly.temperature_2m] : [],
      dailyMax: Array.isArray(src?.daily?.temperature_2m_max) ? [...src.daily.temperature_2m_max] : [],
      dailyMin: Array.isArray(src?.daily?.temperature_2m_min) ? [...src.daily.temperature_2m_min] : [],
      hourlyCloud: Array.isArray(src?.hourly?.cloud_cover) ? [...src.hourly.cloud_cover] : [],
      dailyPrecip: Array.isArray(src?.daily?.precipitation_sum) ? [...src.daily.precipitation_sum] : [],
    });
    // When Météo-France failed outright, `data` *is* the blend — counting it
    // twice would fake a perfect agreement between two identical series.
    models.meteoFrance = data === fallbackData ? empty() : snapshot(data);
    models.ecmwf = snapshot(ecmwfData);
    models.blend = snapshot(fallbackData);

    // Blend missing (null, undefined, or truncated) future data into MeteoFrance data
    if (data !== fallbackData) {
      if (!data.daily) data.daily = {};
      mergeSeries(data.daily, ecmwfData?.daily, fallbackData?.daily);
      if (!data.hourly) data.hourly = {};
      mergeSeries(data.hourly, ecmwfData?.hourly, fallbackData?.hourly);
    }
  } catch (error: any) {
    if (error?.name === 'AbortError' || signal?.aborted) throw error;
    console.error('API Error:', error);
    throw new Error('Échec de la connexion à l\'API météo.');
  }

  try {
    // Calculate start index first to align current time with hourly indices
    const hourlyTimes = data.hourly?.time || [];
    
    // Formatter to accurately grab the current hour in Europe/Paris
    const parisFormatter = new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false
    });
    const parts = parisFormatter.formatToParts(new Date());
    const tMap: Record<string, string> = {};
    parts.forEach(p => tMap[p.type] = p.value);
    
    // Construct the prefix formatted identically to OpenMeteo's API (YYYY-MM-DDTHH)
    let localHour = parseInt(tMap.hour, 10);
    if (localHour === 24) localHour = 0;
    const hourStr = localHour.toString().padStart(2, '0');
    const isoStringPrefix = `${tMap.year}-${tMap.month}-${tMap.day}T${hourStr}`;
    
    // Find closest hour index in data
    let startIdx = -1;
    for (let i = 0; i < hourlyTimes.length; i++) {
      if (hourlyTimes[i].startsWith(isoStringPrefix)) {
        startIdx = i;
        break;
      }
    }
    
    if (startIdx === -1) {
      // Fallback: use Paris hour to avoid offset with API data (always Europe/Paris)
      startIdx = Math.max(0, localHour);
    }

    // Map current parameters (safe fallback handling & intelligent multi-model blending)
    const rawCurrentMF = data.current || {};
    const rawCurrentStd = fallbackData?.current || {};
    
    let currentCode = rawCurrentMF.weather_code ?? 0;
    const fallbackCurrentCode = rawCurrentStd.weather_code ?? 0;

    // 1. Multi-model active weather (Rain/Storm) upgrade:
    // If MeteoFrance model shows dry sky but standard model (ECMWF/GFS) reports a storm (95, 96, 99) or rain (51-69, 80-84) currently,
    // and we have significant precipitation probability, prioritize the active weather!
    const isMFActive = currentCode >= 50;
    const isStdActive = (fallbackCurrentCode >= 50 && fallbackCurrentCode <= 69) || (fallbackCurrentCode >= 80 && fallbackCurrentCode <= 99);
    const currentProb = data.hourly?.precipitation_probability?.[startIdx] ?? fallbackData?.hourly?.precipitation_probability?.[startIdx] ?? 0;

    if (!isMFActive && isStdActive && (currentProb >= 30 || (rawCurrentStd.precipitation ?? 0) > 0)) {
      currentCode = fallbackCurrentCode;
    }

    // Cloud cover: 3-model consensus (median) rather than Météo-France alone.
    // A single regional run (AROME) can easily be 30-60 min early or late on a
    // cloud front arrival (e.g. 100% overcast vs 21-30% in ECMWF/blend).
    const cloudMF = typeof rawCurrentMF.cloud_cover === 'number' ? rawCurrentMF.cloud_cover : null;
    const cloudStd = typeof rawCurrentStd.cloud_cover === 'number' ? rawCurrentStd.cloud_cover : null;
    const cloudEcmwf = models.ecmwf.hourlyCloud[startIdx] ?? null;
    const currentCloudCover = consensus([cloudMF, cloudStd, cloudEcmwf]) ?? rawCurrentMF.cloud_cover ?? rawCurrentStd.cloud_cover;
    const lowCloud = rawCurrentMF.cloud_cover_low ?? rawCurrentStd.cloud_cover_low;
    const midCloud = rawCurrentMF.cloud_cover_mid ?? rawCurrentStd.cloud_cover_mid;

    // 2. Fix false drizzle (Meteo-France bug where code is 51-69 but precipitation is 0.0)
    if ((currentCode >= 50 && currentCode <= 59) || (currentCode >= 60 && currentCode <= 69)) {
       const currentPrecip = rawCurrentMF.precipitation ?? rawCurrentStd.precipitation ?? 0;
       if (currentPrecip === 0) {
          currentCode = skyCodeFromCloudCover(currentCloudCover, 3, lowCloud, midCloud);
       }
    }

    // 3. Storm lookahead: the hour in progress and the next one (Open-Meteo stamps
    // an hour's weather at its END, hence +1/+2). This used to overwrite the
    // *current* sky, so the hero read "Pluie modérée" or "Orageux" while it was
    // still dry and the rain card right below said "Sec". What is coming is now
    // reported separately, in `current.upcoming`.
    const hourlyCodesMF = data.hourly?.weather_code || [];
    const hourlyCodesStd = fallbackData?.hourly?.weather_code || [];
    const hourlyProbMF = data.hourly?.precipitation_probability || [];
    const stormSoon = [startIdx + 1, startIdx + 2].some(idx =>
      (isStormCode(hourlyCodesMF[idx]) || isStormCode(hourlyCodesStd[idx])) && (hourlyProbMF[idx] ?? 0) >= 35
    );

    // 4. Dry-sky refinement from observed cloud cover.
    // Only applies to clear/cloudy sky codes (0-3) — never overwrite fog (45, 48)!
    if (currentCode <= 3) {
      currentCode = skyCodeFromCloudCover(currentCloudCover, currentCode, lowCloud, midCloud);
    }

    // A real measurement beats every model, and this is the whole point of the
    // DPObs proxy: on the afternoon that started all this, the three models
    // spanned 24.8 to 31.8°C over the Aisne and the station 7.6 km away simply
    // read 23.8°C. Null whenever no station is close and comparable enough — the
    // forecast then stands, exactly as before.
    //
    // Bounded wait: /api/observation is a serverless proxy whose cold start
    // was measured at 11 s (station directory + elevation + DPObs, often for
    // a 204 in the end). Awaiting it unconditionally held the *whole* forecast
    // hostage. Past the budget the model forecast ships; the next refresh
    // (served warm / from the CDN) picks the observation up.
    const observed = await withBudget(observationPromise, OBSERVATION_BUDGET_MS, null);

    // Measured rain settles what the models were getting wrong. Keyed on the
    // rate, not the hourly total: an hour that collected 3 mm at dawn reads the
    // same as one still pouring at noon, and only the second should show rain.
    // Wind, humidity and rain are local: a station 30 km away says little about
    // this commune, so beyond OBSERVATION_LOCAL_KM only its (altitude-corrected)
    // temperature is used; the models keep the rest.
    const observedLocal = observed && observed.distanceKm <= OBSERVATION_LOCAL_KM ? observed : null;
    const observedRate = observedLocal?.precipitationRateMmH;

    // Rain-in-the-hour nowcast from real minutely_15 data; standard blend if MF is null.
    const extractMinutely = (src: any) =>
      src?.minutely_15
        ? parseRealMinutelyRain({
            time: src.minutely_15.time ?? [],
            precipitation: src.minutely_15.precipitation ?? [],
            weather_code: src.minutely_15.weather_code ?? [],
          })
        : null;

    // One verdict on "is it raining right now", shared by the hero and the rain card.
    // No minutely_15 data: the curve stays empty (the card says "indisponible")
    // rather than being drawn out of a probability.
    const inProgressCode = hourlyCodesMF[startIdx + 1];
    const reconciled = reconcileCurrentRain({
      code: currentCode,
      skyCode: skyCodeFromCloudCover(currentCloudCover, 3, lowCloud, midCloud),
      nowcast: extractMinutely(data) ?? extractMinutely(fallbackData) ?? [],
      observedRate,
      // Fresh local 6-min station confirms dry ground.
      stationDry: observedLocal?.sampling === '6min' && observedRate === 0 && currentProb < 60,
      activeCode: isActiveCode(inProgressCode) ? inProgressCode : undefined,
    });
    currentCode = reconciled.code;
    const rainInTheHour = reconciled.nowcast;

    const firstWet = rainInTheHour.find(slot => slot.intensity !== 'none');
    const upcoming: CurrentWeather['upcoming'] =
      isStormCode(currentCode) ? undefined
      : stormSoon ? { kind: 'storm' }
      : firstWet && firstWet.minutes > 0 ? { kind: 'rain', inMinutes: firstWet.minutes }
      : undefined;

    // Extract sunrise & sunset times early so current.weatherDesc matches day/night
    const sunriseRaw = data.daily?.sunrise?.[0] || '';
    const sunsetRaw = data.daily?.sunset?.[0] || '';
    const sunrise = sunriseRaw ? sunriseRaw.split('T')[1]?.substring(0, 5) : undefined;
    const sunset = sunsetRaw ? sunsetRaw.split('T')[1]?.substring(0, 5) : undefined;

    const ui = getWeatherUI(currentCode, isNightTime(sunrise, sunset));

    // Temperature: median of the three models rather than Météo-France alone.
    // AROME's 15-minute `current` is a single volatile run — it read 29.7°C then
    // 26.2°C for the *same* timestamp minutes apart, while the other models sat
    // 3-5°C lower. ECMWF has no `current` block, so its nearest hour stands in.
    const tempMF = typeof rawCurrentMF.temperature_2m === 'number' ? rawCurrentMF.temperature_2m : null;
    const tempStd = typeof rawCurrentStd.temperature_2m === 'number' ? rawCurrentStd.temperature_2m : null;
    const tempEcmwf = models.ecmwf.hourlyTemp[startIdx] ?? null;
    const currentSources = [tempMF, tempStd, tempEcmwf];
    // No invented value: if neither a model nor a station gave a temperature,
    // fail so the caller falls back to the cached forecast (or the error state)
    // instead of showing a plausible-looking 15 °C.
    const modelTempOrNull = consensus(currentSources) ?? observed?.temperature ?? null;
    if (modelTempOrNull === null) {
      throw new Error('Aucune température disponible : tous les modèles ont échoué.');
    }
    const modelTemp: number = modelTempOrNull;
    const modelConfidence = assessConfidence(currentSources);

    const displayTemp = observed?.temperature ?? modelTemp;

    // Feels-like is only published by MF/std, and re-anchoring it on the value
    // actually displayed keeps the humidity- and wind-driven offset while staying
    // coherent with it — otherwise the two can contradict each other on screen.
    const rawApparent = rawCurrentMF.apparent_temperature ?? rawCurrentStd.apparent_temperature;
    const rawApparentBase = rawCurrentMF.apparent_temperature !== undefined ? tempMF : tempStd;
    const apparent = typeof rawApparent === 'number' && typeof rawApparentBase === 'number'
      ? Math.round((displayTemp + (rawApparent - rawApparentBase)) * 10) / 10
      : displayTemp;

    const rawCurrentUv = fallbackData?.hourly?.uv_index?.[startIdx] ?? data.hourly?.uv_index?.[startIdx];
    const currentUvIndex = typeof rawCurrentUv === 'number' && !Number.isNaN(rawCurrentUv)
      ? Math.max(0, Math.round(rawCurrentUv))
      : undefined;

    const current: CurrentWeather = {
      temperature: displayTemp,
      feelsLike: apparent,
      // Model spread is only meaningful while the models are what we are showing.
      confidence: observed ? undefined : modelConfidence?.level,
      modelSpread: observed ? undefined : modelConfidence?.spread,
      observed: observed ?? undefined,
      humidity: observedLocal?.humidity ?? rawCurrentMF.relative_humidity_2m ?? rawCurrentStd.relative_humidity_2m ?? undefined,
      windSpeed: observedLocal?.windSpeed ?? rawCurrentMF.wind_speed_10m ?? rawCurrentStd.wind_speed_10m ?? undefined,
      windGusts: observedLocal?.windGusts ?? rawCurrentMF.wind_gusts_10m ?? rawCurrentStd.wind_gusts_10m ?? undefined,
      windDirection: rawCurrentMF.wind_direction_10m ?? rawCurrentStd.wind_direction_10m ?? undefined,
      cloudCover: currentCloudCover ?? rawCurrentMF.cloud_cover ?? rawCurrentStd.cloud_cover ?? undefined,
      // Sea-level pressure (what a barometer app or a forecast quotes), not the station
      // pressure, which reads ~12 hPa lower per 100 m of altitude.
      pressure: rawCurrentMF.pressure_msl ?? rawCurrentStd.pressure_msl ?? undefined,
      visibility: rawCurrentMF.visibility ?? rawCurrentStd.visibility ?? undefined,
      weatherCode: currentCode,
      weatherDesc: ui.label,
      iconName: currentCode.toString(),
      // Over the last hour, whichever source: the station's hourly total, or the
      // model's (stamped at the end of the hour it sums). `current.precipitation`
      // is a 15-minute sum and must not be mixed with either.
      precipitation: observedLocal?.precipitation1h ?? data.hourly?.precipitation?.[startIdx] ?? undefined,
      upcoming,
      uvIndex: currentUvIndex,
      time: rawCurrentMF.time ?? rawCurrentStd.time ?? ''
    };

    // Build per-hour max lightning_potential from minutely_15 (4 slots per hour)
    const lightningByHour = new Map<string, number>();
    const m15 = data.minutely_15;
    if (m15?.lightning_potential && m15.time) {
      for (let i = 0; i < m15.time.length; i++) {
        const hKey = (m15.time[i] as string).substring(0, 13); // "YYYY-MM-DDTHH"
        const lp = (m15.lightning_potential[i] ?? 0) as number;
        if (lp > (lightningByHour.get(hKey) ?? 0)) lightningByHour.set(hKey, lp);
      }
    }

    // Open-Meteo stamps precipitation, probability and the code derived from them at
    // the END of the hour they cover, while temperature, cloud and wind are instant
    // values. A tile reading "14h" is understood as "from 14h on", so its rain is
    // the one stamped 15h; reading both at the same index showed rain an hour late.
    const wetIndex = (idx: number): number => idx + 1;

    // Map Hourly forecasts (next 12 hours)
    const hourly: HourlyForecastItem[] = [];
    const hourlyTemps = data.hourly?.temperature_2m || [];
    const hourlyCodes = data.hourly?.weather_code || [];
    const hourlyProb = data.hourly?.precipitation_probability || [];
    const hourlyPrecip = data.hourly?.precipitation || [];
    const hourlyWind = data.hourly?.wind_speed_10m || [];
    const hourlyCape = data.hourly?.cape || [];
    const hourlyCloud = data.hourly?.cloud_cover || [];

    /** Consensus temperature for one hourly index, across the three models. */
    const hourlyConsensusTemp = (idx: number): number | null =>
      consensus([
        models.meteoFrance.hourlyTemp[idx],
        models.ecmwf.hourlyTemp[idx],
        models.blend.hourlyTemp[idx],
      ]) ?? hourlyTemps[idx] ?? null;

    // The hero shows the station, the strip used to show the models: "9,4°" above
    // "Maint. 7°". The gap measured now is carried into the next hours and fades
    // out, so the strip starts from the displayed value without a sudden jump.
    const anchorGap = displayTemp - (hourlyConsensusTemp(startIdx) ?? displayTemp);
    const anchoredTemp = (idx: number): number | null => {
      const model = hourlyConsensusTemp(idx);
      if (idx === startIdx) return displayTemp;
      const ahead = idx - startIdx;
      if (model === null || ahead < 0 || ahead >= ANCHOR_FADE_HOURS) return model;
      return Math.round((model + anchorGap * (1 - ahead / ANCHOR_FADE_HOURS)) * 10) / 10;
    };

    /** Consensus cloud cover for one hourly index, across the three models. */
    const hourlyConsensusCloud = (idx: number): number =>
      consensus([
        models.meteoFrance.hourlyCloud[idx],
        models.ecmwf.hourlyCloud[idx],
        models.blend.hourlyCloud[idx],
      ]) ?? hourlyCloud[idx] ?? fallbackData?.hourly?.cloud_cover?.[idx] ?? 0;

    /** Resolves one hourly slot's weather code with multi-model blending, false-drizzle fix & fog preservation. */
    const resolveHourlyCode = (idx: number): number => {
      const wet = wetIndex(idx);
      // What falls during the hour, else the sky at its start (rain that has just
      // ended counts as cloudy; the cloud cover below settles it).
      const slotCode = (codes: any[] | undefined): number =>
        isActiveCode(codes?.[wet]) ? codes![wet]
        : isActiveCode(codes?.[idx]) ? 3
        : codes?.[idx] ?? 0;
      let code = slotCode(hourlyCodes);
      const fallbackCode = slotCode(fallbackData?.hourly?.weather_code);

      // 1. Multi-model hourly blending for active rain/storm
      const codeIsDry = code <= 3;
      const fallbackIsActive = (fallbackCode >= 50 && fallbackCode <= 69) || (fallbackCode >= 80 && fallbackCode <= 99);
      const prob = hourlyProb[wet] ?? fallbackData?.hourly?.precipitation_probability?.[wet] ?? 0;

      if (codeIsDry && fallbackIsActive && prob >= 30) {
        code = fallbackCode;
      }

      // 2. Fix false drizzle
      const precip = hourlyPrecip[wet] ?? fallbackData?.hourly?.precipitation?.[wet] ?? 0;
      const cloud = hourlyConsensusCloud(idx);
      const hLowCloud = data.hourly?.cloud_cover_low?.[idx] ?? fallbackData?.hourly?.cloud_cover_low?.[idx];
      const hMidCloud = data.hourly?.cloud_cover_mid?.[idx] ?? fallbackData?.hourly?.cloud_cover_mid?.[idx];
      if ((code >= 50 && code <= 69) || (code >= 80 && code <= 82)) {
        if (precip === 0) {
          code = skyCodeFromCloudCover(cloud, 3, hLowCloud, hMidCloud);
        }
      }

      // 3. Dry-sky codes (0-3) come from cloud cover (with cirrus veil awareness), preserving fog (45, 48)
      if (code <= 3) {
        code = skyCodeFromCloudCover(cloud, code, hLowCloud, hMidCloud);
      }

      return code;
    };

    for (let j = 0; j < 12; j++) {
      const idx = startIdx + j;
      if (idx < hourlyTimes.length) {
        // A slot with no temperature is dropped, not filled with a made-up 15 °C.
        const hTemp = anchoredTemp(idx);
        if (hTemp === null) continue;
        const timeStr = hourlyTimes[idx];
        const hourLabel = timeStr ? timeStr.split('T')[1].substring(0, 5) : `${(localHour + j) % 24}:00`;
        // "Maint." is the hero's own verdict, not a second opinion.
        const code = j === 0 ? currentCode : resolveHourlyCode(idx);

        const hourKey = hourlyTimes[idx]?.substring(0, 13) ?? '';
        const lpMax = lightningByHour.get(hourKey) ?? 0;
        const capeVal = (hourlyCape[idx] ?? 0) as number;
        // stormRisk: elevated instability but model hasn't coded it as active storm yet
        const stormRisk = (lpMax > 5 || capeVal > 300) && code < 95;

        hourly.push({
          time: hourLabel,
          temp: hTemp,
          weatherCode: code,
          iconName: code.toString(),
          precipitationProbability: hourlyProb[wetIndex(idx)] ?? 0,
          precipitation: hourlyPrecip[wetIndex(idx)] ?? 0,
          windSpeed: hourlyWind[idx] ?? undefined,
          stormRisk
        });
      }
    }

    // Map Daily forecasts (next 7 days)
    const daily: DailyForecastItem[] = [];
    const daysArr = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
    const dailyCodes = data.daily?.weather_code || [];
    const dailyMax = data.daily?.temperature_2m_max || [];
    const dailyMin = data.daily?.temperature_2m_min || [];
    const dailyUv = data.daily?.uv_index_max || [];
    const dailyPrecipSum = data.daily?.precipitation_sum || [];
    const dailyPrecipProbMax = data.daily?.precipitation_probability_max || [];
    const dailyWindMax = data.daily?.wind_speed_10m_max || [];
    const dailyWindGusts = data.daily?.wind_gusts_10m_max || [];
    const dailySunrise = data.daily?.sunrise || [];
    const dailySunset = data.daily?.sunset || [];
    const hourlyHumidity = data.hourly?.relative_humidity_2m || [];

    for (let k = 0; k < 7; k++) {
      const apiDailyCode = dailyCodes[k] ?? 0;

      // Grab 24 hours for this day (indices k*24 to k*24 + 23)
      const dailyHourly: HourlyForecastItem[] = [];
      const dayDateStr = data.daily?.time?.[k];

      // Derive the weekday directly from the API's own date string (already
      // anchored to Europe/Paris via the ?timezone= param) instead of the
      // browser's local clock — avoids an off-by-one day when the device's
      // timezone differs from Paris (e.g. checking French weather while abroad).
      let dayName = '';
      if (dayDateStr) {
        const [y, m, d] = dayDateStr.split('-').map(Number);
        const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        dayName = daysArr[weekday];
      }

      let startIdxDay = k * 24; // Fallback
      if (dayDateStr) {
        const foundIdx = hourlyTimes.findIndex((t: string) => t.startsWith(dayDateStr));
        if (foundIdx !== -1) {
          startIdxDay = foundIdx;
        }
      }
      for (let h = 0; h < 24; h++) {
        const idx = startIdxDay + h;
        if (idx < hourlyTimes.length) {
          const timeStr = hourlyTimes[idx];
          const hourLabel = timeStr ? timeStr.split('T')[1].substring(0, 5) : `${h.toString().padStart(2, '0')}:00`;
          const hCode = idx === startIdx ? currentCode : resolveHourlyCode(idx);

          const dTemp = anchoredTemp(idx);
          if (dTemp === null) continue;
          dailyHourly.push({
            time: hourLabel,
            temp: dTemp,
            weatherCode: hCode,
            iconName: hCode.toString(),
            precipitationProbability: hourlyProb[wetIndex(idx)] ?? 0,
            precipitation: hourlyPrecip[wetIndex(idx)] ?? 0
          });
        }
      }

      // Average humidity over daytime hours (7h-21h) for this specific day —
      // replaces what used to be a hardcoded 55% placeholder for any non-today day.
      let dayAvgHumidity: number | undefined;
      {
        const daytimeHumidityVals: number[] = [];
        for (let h = 7; h <= 21; h++) {
          const idx = startIdxDay + h;
          const val = hourlyHumidity[idx];
          if (typeof val === 'number') daytimeHumidityVals.push(val);
        }
        if (daytimeHumidityVals.length > 0) {
          dayAvgHumidity = Math.round(daytimeHumidityVals.reduce((a, b) => a + b, 0) / daytimeHumidityVals.length);
        }
      }

      // How much do the three models disagree about this day's high?
      const dayMaxSources = [models.meteoFrance.dailyMax[k], models.ecmwf.dailyMax[k], models.blend.dailyMax[k]];
      const dayMinSources = [models.meteoFrance.dailyMin[k], models.ecmwf.dailyMin[k], models.blend.dailyMin[k]];
      const dayConfidence = assessConfidence(dayMaxSources);

      // Compute a representative weather code for the day based on daily and hourly parameters
      let representativeCode = apiDailyCode;
      if (dailyHourly.length > 0) {
        // Filter actual daylight hours using that day's real sunrise & sunset
        // (falling back to 7h-21h), so winter nighttime hours (e.g. 18h-21h)
        // don't overwrite a sunny winter day's icon.
        const parseDayHour = (iso: string | undefined, fallback: number, roundUp: boolean): number => {
          const hm = iso?.split('T')[1];
          if (!hm) return fallback;
          const [hh, mm] = hm.split(':').map(Number);
          if (Number.isNaN(hh)) return fallback;
          const dec = hh + (Number.isNaN(mm) ? 0 : mm) / 60;
          return roundUp ? Math.min(23, Math.ceil(dec)) : Math.max(0, Math.floor(dec));
        };
        const dayStartHr = parseDayHour(dailySunrise[k], 7, false);
        const dayEndHr = parseDayHour(dailySunset[k], 21, true);

        const daytimeHours = dailyHourly.filter(h => {
          const hr = parseInt(h.time.split(':')[0], 10);
          return hr >= dayStartHr && hr <= dayEndHr;
        });

        // For today (k === 0), prefer upcoming daytime hours if at least 3 remain,
        // so an early-morning shower doesn't keep a rain icon over a sunny afternoon.
        const remainingDaytime = k === 0
          ? daytimeHours.filter(h => parseInt(h.time.split(':')[0], 10) >= localHour)
          : daytimeHours;
        const targetDaytime = (k === 0 && remainingDaytime.length >= 3) ? remainingDaytime : daytimeHours;

        if (targetDaytime.length > 0) {
          representativeCode = computeRepresentativeDailyCode({
            apiDailyCode,
            daytimeHours: targetDaytime,
            fallbackDailyCode: fallbackData?.daily?.weather_code?.[k],
            dayPrecipSum: dailyPrecipSum[k],
          });
        }
      }

      // Day indexes are offsets from today (daylight, selection, "Auj."), so a
      // day is never skipped from the middle: stop at the first missing one.
      let tMax = consensus(dayMaxSources) ?? dailyMax[k] ?? null;
      let tMin = consensus(dayMinSources) ?? dailyMin[k] ?? null;
      if (k === 0 && tMax !== null && tMin !== null) {
        // A measured temperature outside the forecast range widens the range:
        // "−1,9° now, min −0,9° today" cannot both be right.
        const shown = [displayTemp, ...dailyHourly
          .filter(h => parseInt(h.time, 10) > localHour && parseInt(h.time, 10) < localHour + ANCHOR_FADE_HOURS)
          .map(h => h.temp)];
        tMax = Math.max(tMax, ...shown);
        tMin = Math.min(tMin, ...shown);
      }
      if (tMax === null || tMin === null) {
        if (k === 0) throw new Error('Températures du jour indisponibles.');
        break;
      }

      const dayPrecipSources = [models.meteoFrance.dailyPrecip[k], models.ecmwf.dailyPrecip[k], models.blend.dailyPrecip[k]];
      const precipConsensus = consensus(dayPrecipSources);
      const dayPrecipFinal = precipConsensus !== null
        ? Math.round(precipConsensus * 10) / 10
        : (dailyPrecipSum[k] ?? undefined);

      daily.push({
        date: k === 0 ? "Auj." : dayName,
        tempMax: tMax,
        tempMin: tMin,
        weatherCode: representativeCode,
        iconName: representativeCode.toString(),
        // A real UV of 0 (winter, polar night) must stay 0; only a missing value is unknown.
        uvIndex: typeof dailyUv[k] === 'number' ? Math.round(dailyUv[k]) : undefined,
        precipitationSum: dayPrecipFinal,
        precipProbMax: dailyPrecipProbMax[k] ?? undefined,
        windMax: dailyWindMax[k] ?? undefined,
        windGusts: dailyWindGusts[k] ?? undefined,
        humidity: dayAvgHumidity,
        confidence: dayConfidence?.level,
        modelSpread: dayConfidence?.spread,
        rainConfidence: assessRainAgreement(dayPrecipSources) ?? undefined,
        sunrise: dailySunrise[k] ? dailySunrise[k].split('T')[1]?.substring(0, 5) : undefined,
        sunset: dailySunset[k] ? dailySunset[k].split('T')[1]?.substring(0, 5) : undefined,
        hourly: dailyHourly
      });
    }

    // Risk over the next 24 hours, hour by hour, plus what is measured right now.
    // It used to be computed from current conditions alone, so a storm forecast for
    // the afternoon read "Verte, RAS" at noon.
    const riskHours = buildRiskHours(data.hourly, startIdx, RISK_HORIZON_HOURS, resolveHourlyCode);
    if (riskHours.length > 0) {
      const now = riskHours[0];
      const highest = (a?: number | null, b?: number | null) =>
        a == null ? b ?? null : b == null ? a : Math.max(a, b);
      now.temp = displayTemp;
      now.windSpeed = highest(now.windSpeed, current.windSpeed);
      now.windGusts = highest(now.windGusts, current.windGusts);
      now.precipitation = highest(now.precipitation, observedLocal?.precipitation1h);
      if (isStormCode(currentCode)) now.weatherCode = highest(now.weatherCode, currentCode);
    }
    const vigilance = assessOutlook(riskHours, daily[0]?.precipitationSum);

    return {
      city: commune.nom,
      postalCode: commune.codesPostaux?.[0],
      departmentCode: commune.codeDepartement,
      latitude,
      longitude,
      current,
      hourly,
      daily,
      rainInTheHour,
      vigilance,
      sunrise,
      sunset,
      elevation: typeof data.elevation === 'number' ? data.elevation : undefined
    };
  } catch (parseError) {
    console.error('Error parsing weather API data:', parseError);
    throw new Error('Erreur de traitement des données météo.');
  }
}
