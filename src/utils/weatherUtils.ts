import {
  Sun,
  CloudSun,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudDrizzle,
  CloudLightning,
  CloudFog,
  Moon,
  CloudMoon
} from 'lucide-react';
import React from 'react';
import { RainInTheHour, VigilanceStatus, VigilanceCategory } from '../types';

export interface WeatherUI {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  colorClass: string;
  bgGradient: string;
}

export interface MoonPhaseInfo {
  phase: number;
  name: string;
  emoji: string;
  date: Date;
}

/**
 * Calculates current moon phase.
 */
export function getMoonPhase(date: Date = new Date()): MoonPhaseInfo {
  const LUNAR_MONTH = 29.53058867;
  const NEW_MOON = new Date(Date.UTC(2000, 0, 6, 18, 14, 0));
  
  const diffMs = date.getTime() - NEW_MOON.getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  const phase = (diffDays % LUNAR_MONTH) / LUNAR_MONTH;
  const normalizedPhase = phase < 0 ? phase + 1 : phase;
  
  let name, emoji;
  if (normalizedPhase < 0.03 || normalizedPhase > 0.97) {
    name = "Nouvelle lune";
    emoji = "🌑";
  } else if (normalizedPhase < 0.22) {
    name = "Premier croissant";
    emoji = "🌒";
  } else if (normalizedPhase < 0.28) {
    name = "Premier quartier";
    emoji = "🌓";
  } else if (normalizedPhase < 0.47) {
    name = "Gibbeuse croissante";
    emoji = "🌔";
  } else if (normalizedPhase < 0.53) {
    name = "Pleine lune";
    emoji = "🌕";
  } else if (normalizedPhase < 0.72) {
    name = "Gibbeuse décrois.";
    emoji = "🌖";
  } else if (normalizedPhase < 0.78) {
    name = "Dernier quartier";
    emoji = "🌗";
  } else {
    name = "Dernier croissant";
    emoji = "🌘";
  }
  
  return { phase: normalizedPhase, name, emoji, date };
}

export function getNext7DaysMoonPhases(): MoonPhaseInfo[] {
  const result: MoonPhaseInfo[] = [];
  const today = new Date();
  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    result.push(getMoonPhase(d));
  }
  return result;
}

/**
 * Determines whether it is currently night time (Europe/Paris), using the real
 * sunrise/sunset for the searched commune when available, with a 6h-22h fallback
 * otherwise. Centralizing this avoids each component guessing day/night on its own
 * with inconsistent rules, which previously caused mismatched sun/moon icons.
 */
export function isNightTime(sunrise?: string, sunset?: string, referenceDate: Date = new Date()): boolean {
  try {
    const parisFormatter = new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    const parts = parisFormatter.formatToParts(referenceDate);
    let hour = 12, minute = 0;
    parts.forEach(p => {
      if (p.type === 'hour') hour = parseInt(p.value, 10);
      if (p.type === 'minute') minute = parseInt(p.value, 10);
    });
    if (hour === 24) hour = 0;
    return isHourNight(hour + minute / 60, sunrise, sunset);
  } catch (e) {
    console.error('Error calculating night time:', e);
    const h = referenceDate.getHours();
    return h < 6 || h >= 22;
  }
}

/**
 * Same logic as isNightTime, but for an arbitrary hour-of-day (e.g. an hourly
 * forecast slot at 19:00) rather than "now". Accepts a decimal hour (19.5 = 19:30).
 */
export function isHourNight(decimalHour: number, sunrise?: string, sunset?: string): boolean {
  if (isNaN(decimalHour)) return false;

  if (sunrise && sunset) {
    const [srH, srM] = sunrise.split(':').map(Number);
    const [ssH, ssM] = sunset.split(':').map(Number);
    if (!isNaN(srH) && !isNaN(ssH)) {
      const sunriseDec = srH + (isNaN(srM) ? 0 : srM) / 60;
      const sunsetDec = ssH + (isNaN(ssM) ? 0 : ssM) / 60;
      return decimalHour < sunriseDec || decimalHour >= sunsetDec;
    }
  }
  // Fallback when sunrise/sunset unavailable
  return decimalHour < 6 || decimalHour >= 22;
}

/**
 * Maps WMO code to French weather metadata
 */
export function getWeatherUI(code: number, isNight = false): WeatherUI {
  // WMO Codes mapping
  switch (code) {
    case 0:
      return {
        label: isNight ? 'Nuit claire' : 'Ensoleillé',
        icon: isNight ? Moon : Sun,
        colorClass: isNight ? 'text-indigo-300' : 'text-amber-400',
        bgGradient: isNight ? 'from-slate-900 via-indigo-950 to-slate-900' : 'from-sky-400 via-indigo-200 to-indigo-100'
      };
    case 1:
      return {
        label: 'Peu nuageux',
        icon: isNight ? CloudMoon : CloudSun,
        colorClass: isNight ? 'text-indigo-200' : 'text-amber-300',
        bgGradient: isNight ? 'from-slate-900 via-indigo-900 to-slate-950' : 'from-sky-300 via-indigo-100 to-sky-100'
      };
    case 2:
      return {
        label: 'Éclaircies',
        icon: isNight ? CloudMoon : CloudSun,
        colorClass: isNight ? 'text-indigo-100' : 'text-sky-200',
        bgGradient: isNight ? 'from-slate-900 via-slate-800 to-indigo-950' : 'from-sky-300 via-slate-200 to-indigo-100'
      };
    case 3:
      return {
        label: 'Couvert',
        icon: Cloud,
        colorClass: 'text-slate-300',
        bgGradient: 'from-slate-400 via-slate-300 to-slate-100'
      };
    case 45:
    case 48:
      return {
        label: 'Brouillard',
        icon: CloudFog,
        colorClass: 'text-zinc-300',
        bgGradient: 'from-zinc-400 via-zinc-200 to-zinc-100'
      };
    case 51:
      return {
        label: 'Bruine légère',
        icon: CloudDrizzle,
        colorClass: 'text-sky-300',
        bgGradient: 'from-sky-300 via-slate-300 to-sky-100'
      };
    case 53:
      return {
        label: 'Bruine modérée',
        icon: CloudDrizzle,
        colorClass: 'text-sky-300',
        bgGradient: 'from-sky-300 via-slate-300 to-sky-100'
      };
    case 55:
      return {
        label: 'Bruine dense',
        icon: CloudDrizzle,
        colorClass: 'text-sky-300',
        bgGradient: 'from-sky-300 via-slate-300 to-sky-100'
      };
    case 56:
    case 57:
    case 66:
    case 67:
      return {
        label: 'Pluie verglaçante',
        icon: CloudSnow,
        colorClass: 'text-cyan-300',
        bgGradient: 'from-sky-400 via-cyan-100 to-blue-200'
      };
    case 61:
      return {
        label: 'Pluie faible',
        icon: CloudRain,
        colorClass: 'text-sky-400',
        bgGradient: 'from-sky-400 via-indigo-200 to-indigo-100'
      };
    case 63:
      return {
        label: 'Pluie modérée',
        icon: CloudRain,
        colorClass: 'text-sky-300',
        bgGradient: 'from-sky-500 via-blue-300 to-slate-200'
      };
    case 65:
      return {
        label: 'Pluie forte',
        icon: CloudRain,
        colorClass: 'text-sky-300',
        bgGradient: 'from-sky-600 via-blue-400 to-slate-300'
      };
    case 71:
    case 73:
    case 75:
    case 77:
      return {
        label: 'Chutes de neige',
        icon: CloudSnow,
        colorClass: 'text-blue-200',
        bgGradient: 'from-slate-200 via-blue-100 to-white'
      };
    case 85:
    case 86:
      return {
        label: 'Averses de neige',
        icon: CloudSnow,
        colorClass: 'text-blue-200',
        bgGradient: 'from-slate-200 via-blue-100 to-white'
      };
    case 80:
      return {
        label: 'Averses faibles',
        icon: CloudRain,
        colorClass: 'text-sky-300',
        bgGradient: 'from-blue-500 via-sky-300 to-indigo-200'
      };
    case 81:
    case 82:
      return {
        label: 'Averses de pluie',
        icon: CloudRain,
        colorClass: 'text-sky-300',
        bgGradient: 'from-blue-600 via-sky-300 to-indigo-200'
      };
    case 95:
    case 96:
    case 99:
      return {
        label: 'Orageux',
        icon: CloudLightning,
        colorClass: 'text-amber-400',
        bgGradient: 'from-slate-700 via-indigo-950 to-indigo-900'
      };
    default:
      return {
        label: 'Inconnu',
        icon: CloudSun,
        colorClass: 'text-slate-300',
        bgGradient: 'from-sky-300 via-slate-200 to-indigo-100'
      };
  }
}

/**
 * Converts real Open-Meteo minutely_15 data into the RainInTheHour format.
 * Uses actual precipitation measurements (mm per 15-min interval).
 */
export function parseRealMinutelyRain(minutely15: {
  time: string[];
  precipitation: number[];
  weather_code?: number[];
} | null): RainInTheHour[] | null {
  if (!minutely15 || !minutely15.time || !minutely15.precipitation) return null;

  try {
    // Find current 15-min slot in Paris time
    const parisFormatter = new Intl.DateTimeFormat('fr-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
    const parts = parisFormatter.formatToParts(new Date());
    const tMap: Record<string, string> = {};
    parts.forEach(p => { tMap[p.type] = p.value; });

    let hour = parseInt(tMap.hour, 10);
    if (hour === 24) hour = 0;
    const rawMinute = parseInt(tMap.minute, 10);
    const slotMinute = Math.floor(rawMinute / 15) * 15;

    const slotPrefix = `${tMap.year}-${tMap.month}-${tMap.day}T${hour.toString().padStart(2, '0')}:${slotMinute.toString().padStart(2, '0')}`;
    const slotIdx = minutely15.time.findIndex(t => t.startsWith(slotPrefix));
    if (slotIdx === -1) return null;

    // Open-Meteo stamps each 15-min sum at its END: the value read at 14:30 fell
    // between 14:15 and 14:30. At 14:16 the current slot is therefore the NEXT
    // timestamp; reading the current one announced rain 15 minutes late.
    // Five slots when the quarter has started, so that a full hour is covered.
    const intoSlot = rawMinute - slotMinute;
    const slots: Array<{ minutes: number; precip: number }> = [];
    for (let i = 0; i < (intoSlot > 0 ? 5 : 4); i++) {
      const raw = minutely15.precipitation[slotIdx + 1 + i];
      if (typeof raw !== 'number' || Number.isNaN(raw)) break; // unknown is not dry
      const startsIn = i === 0 ? 0 : Math.max(5, Math.round((i * 15 - intoSlot) / 5) * 5);
      slots.push({ minutes: startsIn, precip: raw });
    }
    if (slots.length === 0) return null;

    return slots.map(({ minutes, precip }) => {
      let intensity: 'none' | 'light' | 'moderate' | 'heavy' = 'none';
      let percentage = 5;

      if (precip >= 2) {
        intensity = 'heavy';
        percentage = Math.min(100, 80 + precip * 5);
      } else if (precip >= 0.5) {
        intensity = 'moderate';
        percentage = 50 + precip * 15;
      } else if (precip > 0.01) {
        intensity = 'light';
        percentage = 20 + precip * 60;
      }

      return { minutes, intensity, percentage: Math.round(percentage) };
    });
  } catch (e) {
    console.error('parseRealMinutelyRain error:', e);
    return null;
  }
}

const LIQUID_RAIN_CODES = [51, 53, 55, 61, 63, 65, 80, 81, 82];

/**
 * Settles "is it raining right now" once, for both the hero and the rain card.
 *
 * They used to be computed apart and could contradict each other on the same
 * screen. Priority: a local station, then the 15-min nowcast, then the model code.
 * Storm, snow and freezing rain codes are never demoted: too costly to miss.
 */
export function reconcileCurrentRain(input: {
  code: number;
  /** Sky code to fall back on when it is not raining. */
  skyCode: number;
  nowcast: RainInTheHour[];
  /** mm/h measured by a local station, if any. */
  observedRate?: number;
  /** A local 6-min station reads dry and rain is not considered likely. */
  stationDry?: boolean;
  /** Precipitation code of the hour in progress (rain, snow…), if any. */
  activeCode?: number;
}): { code: number; nowcast: RainInTheHour[] } {
  const { skyCode, observedRate, stationDry, activeCode } = input;
  const nowcast = [...input.nowcast];
  let code = input.code;
  const isDry = (c: number) => c < 50;
  const isRain = (c: number) => LIQUID_RAIN_CODES.includes(c);

  if (observedRate !== undefined && observedRate > 0) {
    if (isDry(code)) code = observedRate >= 2.5 ? 63 : 61;
    if (nowcast[0]?.intensity === 'none') {
      nowcast[0] = {
        minutes: 0,
        intensity: observedRate >= 2.5 ? 'heavy' : observedRate >= 0.5 ? 'moderate' : 'light',
        percentage: observedRate >= 2.5 ? 85 : observedRate >= 0.5 ? 58 : 30,
      };
    }
    return { code, nowcast };
  }

  if (stationDry && [51, 53, 55, 61, 80, 0, 1, 2, 3, 45, 48].includes(code)) {
    if (isRain(code)) code = skyCode;
    if (nowcast[0] && nowcast[0].intensity !== 'none') {
      nowcast[0] = { minutes: 0, intensity: 'none', percentage: 5 };
    }
    return { code, nowcast };
  }

  const first = nowcast[0];
  if (!first) return { code, nowcast };
  if (first.intensity === 'none') {
    if (isRain(code)) code = skyCode;
  } else if (isDry(code)) {
    code = activeCode ?? (first.intensity === 'heavy' ? 65 : first.intensity === 'moderate' ? 63 : 61);
  }
  return { code, nowcast };
}

/**
 * Calculates dynamic meteorological vigilance categories based on actual weather readings.
 * Includes French Météo-France standard alert names.
 *
 * `rainAmt` is a HOURLY amount in mm. The thresholds were rewritten with that unit
 * in mind when the outlook moved to the next 24 hours: applied to a whole day of
 * forecast, the former ones (gusts over 35 km/h or 5 mm in a storm, −4 °C) would
 * have put most summer storms and frosty nights in orange or red.
 */
export function calculateVigilance(
  temp: number,
  windSpeed: number | undefined,
  weatherCode: number,
  rainAmt: number,
  dailyPrecipSum?: number,
  windGusts?: number
): VigilanceStatus {
  // Météo-France vigilance is driven by gusts, not sustained wind speed —
  // use whichever is higher so a gusty-but-calm-average hour isn't underrated.
  // `!= null` on purpose: an API `null` is as unknown as `undefined`.
  const windKnown = windSpeed != null || windGusts != null;
  const effectiveWind = Math.max(windSpeed ?? 0, windGusts ?? 0);
  const categories: VigilanceCategory[] = [
    {
      name: 'Orages',
      level: 'green',
      description: 'Aucune vigilance particulière.',
      advice: 'Pas d\'exigences de sécurité particulières.'
    },
    {
      name: 'Vent violent',
      level: 'green',
      description: 'Aucune vigilance particulière.',
      advice: 'Soyez juste attentif si vous pratiquez des activités extérieures.'
    },
    {
      name: 'Inondation / Pluie-Inondation',
      level: 'green',
      description: 'Aucune vigilance particulière.',
      advice: 'Pas d\'activité à risque identifiée.'
    },
    {
      name: 'Canicule / Grand Froid',
      level: 'green',
      description: 'Aucune vigilance particulière.',
      advice: 'Températures de saison.'
    }
  ];

  // Logic to dynamically flag concerns
  
  // 1. Orages
  if ((weatherCode === 96 || weatherCode === 99) && (rainAmt >= 20 || effectiveWind >= 90)) {
    categories[0].level = 'red';
    categories[0].description = 'Orages d\'une violence exceptionnelle avec chutes de grêle géante, pluies torrentielles et violentes rafales destructrices.';
    categories[0].advice = 'Restez à l\'abri dans un bâtiment en dur. Coupez les appareils électriques. Évitez les déplacements.';
  } else if (weatherCode === 96 || weatherCode === 99 || (weatherCode === 95 && (rainAmt >= 10 || effectiveWind >= 65))) {
    categories[0].level = 'orange';
    categories[0].description = 'Orages violents prévus avec fortes rafales de vent et chutes de grêle fréquente.';
    categories[0].advice = 'Mettez à l\'abri les objets sensibles au vent. Évitez les déplacements ou soyez extrêmement prudent.';
  } else if (weatherCode === 95) {
    categories[0].level = 'yellow';
    categories[0].description = 'Risque d\'activité électrique et chutes de grêle isolées.';
    categories[0].advice = 'Évitez d\'utiliser des téléphones fixes et de vous abriter sous les arbres.';
  }

  // 2. Vent violent (basé sur les rafales, critères Météo-France en plaine)
  // Sans mesure de vent, on ne conclut pas « aucune vigilance » : on le dit.
  if (!windKnown) {
    categories[1].description = 'Vent : donnée indisponible, niveau non évalué.';
    categories[1].advice = 'Consultez la vigilance officielle pour le vent.';
  } else
  if (effectiveWind >= 120) {
    categories[1].level = 'red';
    categories[1].description = 'Tempête majeure avec risques de chutes d\'arbres massives et dégâts matériels importants.';
    categories[1].advice = 'Restez chez vous. Ne vous déplacez sous aucun prétexte. Restez vigilant face aux chutes d\'objets.';
  } else if (effectiveWind >= 90) {
    categories[1].level = 'orange';
    categories[1].description = 'Rafales très fortes pouvant provoquer des perturbations locales importantes.';
    categories[1].advice = 'Limitez vos déplacements. Fixez solidement tous les objets extérieurs légers.';
  } else if (effectiveWind >= 65) {
    categories[1].level = 'yellow';
    categories[1].description = 'Vent soutenu sensible, soyez attentif dans vos activités de plein air.';
    categories[1].advice = 'Prenez garde aux branches mortes, objets volants et échafaudages lors de vos sorties.';
  }

  // 3. Pluie / Inondation — combine le taux horaire instantané ET le cumul
  // journalier, car une pluie fine mais continue toute la journée présente un
  // risque d'inondation réel que le seul débit horaire ne détecte jamais.
  const dailySum = dailyPrecipSum ?? 0;
  if (rainAmt >= 30 || (rainAmt >= 20 && weatherCode >= 95) || dailySum >= 100) {
    categories[2].level = 'red';
    categories[2].description = 'Cumuls de pluie exceptionnels provoquant des inondations majeures, coulées de boue et crues flash de cours d\'eau.';
    categories[2].advice = 'Ne vous déplacez pas. Réfugiez-vous en hauteur. Ne descendez sous aucun prétexte dans les sous-sols.';
  } else if (rainAmt >= 15 || (rainAmt >= 10 && weatherCode >= 95) || dailySum >= 60) {
    categories[2].level = 'orange';
    categories[2].description = 'Cumuls de pluie très importants. Fortes crues de cours d\'eau locales possibles.';
    categories[2].advice = 'Ne vous engagez en aucun cas sur une route inondée, à pied ou en voiture. Surveillez les sous-sols.';
  } else if (rainAmt >= 5 || dailySum >= 30) {
    categories[2].level = 'yellow';
    categories[2].description = 'Précipitations soutenues de nature à faire réagir certains ruisseaux et saturer les sols.';
    categories[2].advice = 'Soyez attentif à la proximité des zones inondables habituelles ou ruissellements.';
  }

  // 4. Température (Canicule ou Grand Froid)
  if (temp >= 38) {
    categories[3].name = 'Canicule';
    categories[3].level = 'red';
    categories[3].description = 'Canicule extrême et historique de très forte intensité, de jour comme de nuit, présentant un risque vital.';
    categories[3].advice = 'Restez au frais au maximum. Buvez de l\'eau régulièrement même sans soif. Donnez et prenez des nouvelles de vos proches.';
  } else if (temp >= 34) {
    categories[3].name = 'Canicule';
    categories[3].level = 'orange';
    categories[3].description = 'Chaleur étouffante exceptionnelle persistant de jour comme de nuit.';
    categories[3].advice = 'Buvez régulièrement de l\'eau. Mouillez-vous le corps. Fermez les volets le jour et évitez les efforts physiques.';
  } else if (temp >= 30) {
    categories[3].name = 'Canicule';
    categories[3].level = 'yellow';
    categories[3].description = 'Températures élevées, prudence pour les personnes fragiles ou âgées.';
    categories[3].advice = 'Maintenez votre logement au frais, fermez les volets le jour, hydratez-vous.';
  } else if (temp <= -18) {
    categories[3].name = 'Grand Froid';
    categories[3].level = 'red';
    categories[3].description = 'Vague de froid exceptionnellement intense et prolongée avec température ressentie glaciale et mortelle pour l\'exposition prolongée.';
    categories[3].advice = 'Évitez absolument de sortir. Chauffez convenablement votre logement sans boucher les aérations. Signalez toute personne sans abri.';
  } else if (temp <= -10) {
    categories[3].name = 'Grand Froid';
    categories[3].level = 'orange';
    categories[3].description = 'Froid polaire extrême persistant, vent aggravant fortement le ressenti de gel.';
    categories[3].advice = 'Limitez l\'exposition des enfants et personnes sensibles dehors. Habillez-vous chaudement en multipliant les couches.';
  } else if (temp <= 0) {
    categories[3].name = 'Grand Froid';
    categories[3].level = 'yellow';
    categories[3].description = 'Gelées généralisées. Verglas fréquent sur chaussées et trottoirs.';
    categories[3].advice = 'Prudence accrue lors de vos déplacements sur route ou à pied. Portez des vêtements et chaussures isolants.';
  }

  // Find the highest alert level
  const levelsOrdered: ('green' | 'yellow' | 'orange' | 'red')[] = ['green', 'yellow', 'orange', 'red'];
  let highestLevelIdx = 0;
  
  categories.forEach(cat => {
    const idx = levelsOrdered.indexOf(cat.level);
    if (idx > highestLevelIdx) {
      highestLevelIdx = idx;
    }
  });

  const globalLevel = levelsOrdered[highestLevelIdx];
  let globalLabel = 'Verte';
  if (globalLevel === 'yellow') globalLabel = 'Jaune';
  if (globalLevel === 'orange') globalLabel = 'Orange';
  if (globalLevel === 'red') globalLabel = 'Rouge';

  return {
    globalLevel,
    globalLabel,
    categories
  };
}

/**
 * Calculates current UV index dynamically depending on local time, sunrise and sunset.
 * This avoids showing high UV index during early morning or late evening.
 */
export function calculateCurrentUv(uvIndexMax: number | undefined, sunriseStr: string = '06:00', sunsetStr: string = '21:30'): number | undefined {
  if (uvIndexMax === undefined) return undefined;
  if (!uvIndexMax) return 0;

  try {
    const parisFormatter = new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    const parts = parisFormatter.formatToParts(new Date());
    let currentHour = 12;
    let currentMinute = 0;
    
    parts.forEach(p => {
      if (p.type === 'hour') currentHour = parseInt(p.value, 10);
      if (p.type === 'minute') currentMinute = parseInt(p.value, 10);
    });
    if (currentHour === 24) currentHour = 0;
    
    const nowDec = currentHour + currentMinute / 60;

    // Parse sunrise/sunset times
    const [riseH, riseM] = sunriseStr.split(':').map(Number);
    const [setH, setM] = sunsetStr.split(':').map(Number);

    const riseDec = (isNaN(riseH) ? 6 : riseH) + (isNaN(riseM) ? 0 : riseM) / 60;
    const setDec = (isNaN(setH) ? 21 : setH) + (isNaN(setM) ? 30 : setM) / 60;

    // Outside sunrise and sunset, UV index is 0
    if (nowDec < riseDec || nowDec > setDec) {
      return 0;
    }

    const dayLength = setDec - riseDec;
    if (dayLength <= 0) return 0;

    // Follow a sine curve model peaking at solar noon
    const angle = Math.PI * (nowDec - riseDec) / dayLength;
    const currentUv = uvIndexMax * Math.sin(angle);

    return Math.max(0, Math.round(currentUv));
  } catch (e) {
    console.error('Error calculating current UV:', e);
    return uvIndexMax; // fallback
  }
}

