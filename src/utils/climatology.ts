import { CLIMATE_STATIONS } from './climateNormals';

/**
 * Climatology utility for comparing current weather with historical normals (1991-2020) in France.
 */

export interface LocalClimatology {
  monthName: string;
  normalMin: number;
  normalMax: number;
  normalMean: number;
  deviationMin: number;
  deviationMax: number;
  comparisonText: string;
  seasonStatus: 'warmer' | 'colder' | 'normal';
}

/** Standard temperature lapse rate. */
const LAPSE_C_PER_M = 0.0065;
const NEIGHBOURS = 8;

/**
 * Normals of one month at any point: the 8 nearest stations, each brought to the
 * local altitude, weighted by 1/distance². Predicting each station from the others
 * this way is off by 0.6 °C on average (up to 2 °C on some coasts, where the sea
 * changes the climate within a few kilometres).
 *
 * The previous version blended 5 stations for the whole country: Strasbourg was
 * given a December normal of 3.8/10.2 °C instead of 0.8/5.9.
 */
export function interpolateNormals(lat: number, lon: number, monthIdx: number, elevationM?: number) {
  const kmPerLonDeg = 111 * Math.cos((lat * Math.PI) / 180);
  const near = CLIMATE_STATIONS
    .map((station) => ({
      station,
      distSq: ((lat - station.lat) * 111) ** 2 + ((lon - station.lon) * kmPerLonDeg) ** 2,
    }))
    .sort((a, b) => a.distSq - b.distSq)
    .slice(0, NEIGHBOURS);

  // Unknown altitude: assume the nearest station's rather than sea level.
  const altitude = elevationM ?? near[0].station.alt;
  let total = 0;
  let min = 0;
  let max = 0;
  for (const { station, distSq } of near) {
    const weight = 1 / (distSq + 25); // +25 km²: no division by zero at a station
    const lapse = (altitude - station.alt) * LAPSE_C_PER_M;
    total += weight;
    min += weight * (station.min[monthIdx] - lapse);
    max += weight * (station.max[monthIdx] - lapse);
  }
  return { min: min / total, max: max / total };
}

/**
 * Compares the local monthly normals with today's actual Min & Max temperatures.
 */
export function getLocalClimatology(
  lat: number,
  lon: number,
  currentTempMin: number,
  currentTempMax: number,
  elevationM?: number
): LocalClimatology {
  const date = new Date();
  let monthIdx = date.getMonth(); // 0-11
  try {
    const mStr = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', month: 'numeric' }).format(date);
    const parsed = parseInt(mStr, 10);
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 12) {
      monthIdx = parsed - 1;
    }
  } catch {
    // fallback to local month
  }
  
  const FrenchMonths = [
    "Janvier", "Février", "Mars", "Avril", "Mai", "Juin", 
    "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"
  ];
  
  const monthName = FrenchMonths[monthIdx];
  
  const normals = interpolateNormals(lat, lon, monthIdx, elevationM);
  const normalMin = Math.round(normals.min * 10) / 10;
  const normalMax = Math.round(normals.max * 10) / 10;
  const normalMean = Math.round(((normalMin + normalMax) / 2) * 10) / 10;
  
  // Calculate deviations
  const deviationMin = Math.round((currentTempMin - normalMin) * 10) / 10;
  const deviationMax = Math.round((currentTempMax - normalMax) * 10) / 10;
  
  // Average deviation
  const avgDeviation = (deviationMin + deviationMax) / 2;
  
  let comparisonText = "";
  let seasonStatus: 'warmer' | 'colder' | 'normal' = 'normal';
  
  if (avgDeviation >= 1.5) {
    seasonStatus = 'warmer';
    comparisonText = `Températures nettement au-dessus des normales de saison (${avgDeviation > 0 ? '+' : ''}${avgDeviation.toFixed(1)}°C par rapport à la moyenne historique de ${monthName}).`;
  } else if (avgDeviation <= -1.5) {
    seasonStatus = 'colder';
    comparisonText = `Températures nettement en dessous des normales de saison (${avgDeviation.toFixed(1)}°C par rapport à la moyenne historique de ${monthName}).`;
  } else {
    seasonStatus = 'normal';
    comparisonText = `Températures conformes aux normales de saison (écart léger de ${avgDeviation > 0 ? '+' : ''}${avgDeviation.toFixed(1)}°C par rapport à la moyenne historique de ${monthName}).`;
  }
  
  return {
    monthName,
    normalMin,
    normalMax,
    normalMean,
    deviationMin,
    deviationMax,
    comparisonText,
    seasonStatus
  };
}
