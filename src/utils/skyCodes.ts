/**
 * Pure helpers turning raw model output into one displayed value or sky code.
 *
 * Kept free of any import on purpose: the serverless push check needs them too,
 * and Vercel runs `api/` as native ESM, where an extension-less import inside a
 * shared module fails at runtime.
 */

/**
 * Consensus value across the models that supplied one.
 *
 * The median, not the mean: on a convective afternoon a single run can sit 5°C
 * above the other two (AROME read 29.7°C over the Aisne while ECMWF said 26.0
 * and the blend 24.8), and an average would carry that outlier into the number
 * shown to the user. The median simply ignores it.
 */
export function consensus(values: Array<number | null | undefined>): number | null {
  const usable = values.filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
  if (usable.length === 0) return null;
  usable.sort((a, b) => a - b);
  const mid = usable.length >> 1;
  return usable.length % 2 ? usable[mid] : (usable[mid - 1] + usable[mid]) / 2;
}

/**
 * Sky code derived from actual cloud cover and cloud layers.
 *
 * Replaces the rule that promoted "Couvert" to "Peu nuageux" whenever rain
 * probability was low — cloudiness and rain probability are different physical
 * quantities, and that rule painted a near-clear sky over a 100%-overcast
 * afternoon. Thresholds follow the okta convention (clear / few / broken /
 * overcast).
 *
 * When total cloudiness is >= 85% but low clouds are nearly zero (< 20%) and
 * mid clouds < 40%, the cloud layer is high-altitude cirrus (voile d'altitude):
 * the sun shines through, so it is capped at code 2 (Éclaircies / ciel voilé)
 * rather than code 3 (Couvert, completely grey cloud).
 */
export function skyCodeFromCloudCover(
  cloudCover: number | null | undefined,
  fallback: number,
  lowCloud?: number | null,
  midCloud?: number | null
): number {
  if (typeof cloudCover !== 'number' || Number.isNaN(cloudCover)) return fallback;
  if (cloudCover < 20) return 0; // Soleil
  if (cloudCover < 50) return 1; // Peu nuageux
  if (cloudCover < 85) return 2; // Éclaircies

  if (typeof lowCloud === 'number' && lowCloud < 20 && (midCloud === undefined || midCloud === null || midCloud < 40)) {
    return 2;
  }

  return 3;                      // Couvert
}

/**
 * Computes a representative weather code for a day's list card from its daytime
 * hourly forecast so the daily icon matches what the user sees hour by hour:
 *
 * 1. Priority to Thunderstorm (95, 96, 99) only when present in daytime hours.
 * 2. Priority to Freezing Rain (56, 57, 66, 67) if present in daytime hours.
 * 3. Priority to Snow (71–77, 85, 86) when present over >= 2 daytime hours or >= 1h with >= 0.3 mm.
 * 4. Priority to Rain/Drizzle/Showers only when sustained (>= 25% of daytime hours, min 2h on a full day,
 *    with >= 0.5 mm daytime precip) or a heavy episode (>= 2h heavy with >= 3 mm, or >= 5 mm total),
 *    so an isolated 30-min/1h shower or nighttime-only rain never makes a sunny day look rainy.
 * 5. Priority to Fog (45, 48) only when persistent (>= 35% of daytime hours, min 2h).
 * 6. Representative daytime sky (0=Soleil, 1=Peu nuageux, 2=Éclaircies, 3=Couvert) via rounded mean
 *    over daytime hours (any brief rain/fog below thresholds counts as cloudy 3).
 */
export function computeRepresentativeDailyCode(params: {
  apiDailyCode: number;
  daytimeHours: Array<{ weatherCode: number; precipitation: number; precipitationProbability: number }>;
  fallbackDailyCode?: number;
  dayPrecipSum?: number;
}): number {
  const { apiDailyCode, daytimeHours } = params;
  if (!daytimeHours || daytimeHours.length === 0) {
    return apiDailyCode;
  }

  const n = daytimeHours.length;

  const mostFrequentCode = (items: Array<{ weatherCode: number }>): number => {
    const freq = new Map<number, number>();
    for (const item of items) {
      freq.set(item.weatherCode, (freq.get(item.weatherCode) ?? 0) + 1);
    }
    let bestCode = items[0].weatherCode;
    let bestCount = -1;
    for (const [c, count] of freq.entries()) {
      if (count > bestCount || (count === bestCount && c > bestCode)) {
        bestCode = c;
        bestCount = count;
      }
    }
    return bestCode;
  };

  // Priority 1: Daytime thunderstorm
  const stormHours = daytimeHours.filter(h => h.weatherCode === 95 || h.weatherCode === 96 || h.weatherCode === 99);
  if (stormHours.length > 0) {
    return mostFrequentCode(stormHours);
  }

  // Priority 2: Daytime freezing rain (safety hazard)
  const freezingRainHours = daytimeHours.filter(h =>
    h.weatherCode === 56 || h.weatherCode === 57 || h.weatherCode === 66 || h.weatherCode === 67
  );
  if (freezingRainHours.length > 0) {
    return mostFrequentCode(freezingRainHours);
  }

  const daytimePrecip = daytimeHours.reduce((sum, h) => sum + h.precipitation, 0);

  // Priority 3: Daytime snow
  const snowHours = daytimeHours.filter(h =>
    (h.weatherCode >= 71 && h.weatherCode <= 77) || h.weatherCode === 85 || h.weatherCode === 86
  );
  if (snowHours.length >= 2 || (snowHours.length >= 1 && daytimePrecip >= 0.3)) {
    return mostFrequentCode(snowHours);
  }

  // Priority 4: Sustained daytime rain/drizzle/showers or heavy downpour
  const heavyRainHours = daytimeHours.filter(h =>
    h.weatherCode === 63 || h.weatherCode === 65 || h.weatherCode === 81 || h.weatherCode === 82
  );
  const lightRainHours = daytimeHours.filter(h =>
    h.weatherCode === 61 || h.weatherCode === 80 || h.weatherCode === 51 || h.weatherCode === 53 || h.weatherCode === 55
  );
  const rainHours = [...heavyRainHours, ...lightRainHours];

  const minRainHours = n >= 5 ? Math.max(2, Math.ceil(n * 0.25)) : 1;
  const sustainedRain = rainHours.length >= minRainHours && daytimePrecip >= 0.5;
  const heavyEpisode =
    (heavyRainHours.length >= 2 && daytimePrecip >= 3.0) ||
    (rainHours.length >= 1 && daytimePrecip >= 5.0);

  if (sustainedRain || heavyEpisode) {
    if (
      heavyRainHours.length >= 2 ||
      (heavyRainHours.length > 0 && heavyRainHours.length >= rainHours.length / 2)
    ) {
      return mostFrequentCode(heavyRainHours);
    }
    return mostFrequentCode(rainHours);
  }

  // Priority 5: Persistent daytime fog (>= 35% of daytime hours, min 2h)
  const fogHours = daytimeHours.filter(h => h.weatherCode === 45 || h.weatherCode === 48);
  const minFogHours = Math.max(2, Math.ceil(n * 0.35));
  if (fogHours.length >= minFogHours) {
    return mostFrequentCode(fogHours);
  }

  // Priority 6: Representative daytime sky via rounded mean (0=Soleil, 1=Peu nuageux, 2=Éclaircies, 3=Couvert).
  // Brief isolated rain/fog hours below thresholds count as cloudy (3).
  const skySum = daytimeHours.reduce((sum, h) => sum + (h.weatherCode <= 3 ? h.weatherCode : 3), 0);
  return Math.min(3, Math.max(0, Math.round(skySum / n)));
}
