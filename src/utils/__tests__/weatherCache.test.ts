import { describe, it, expect } from 'vitest';
import { advanceCachedWeather } from '../weatherCache';

const paris = (hm: string) => Date.parse(`2026-12-24T${hm}:00+01:00`);

function cachedAt(hm: string): any {
  const h0 = parseInt(hm, 10);
  return {
    at: paris(hm),
    data: {
      sunrise: '08:40', sunset: '16:55',
      current: {
        temperature: 5, feelsLike: 3, weatherCode: 0, weatherDesc: 'Ensoleillé', iconName: '0',
        observed: { station: 'X' }, precipitation: 0, windGusts: 40, humidity: 70,
      },
      hourly: Array.from({ length: 12 }, (_, i) => ({
        time: `${String(h0 + i).padStart(2, '0')}:00`, temp: 5 + i, weatherCode: i >= 2 ? 61 : 0,
        iconName: '', precipitationProbability: 0, precipitation: 0, windSpeed: 10 + i,
      })),
      rainInTheHour: [0, 15, 30, 45].map((minutes, i) => ({ minutes, intensity: i === 2 ? 'light' : 'none', percentage: 5 })),
    },
  };
}

describe('advanceCachedWeather', () => {
  it('ne touche à rien dans le même quart d\'heure', () => {
    const c = cachedAt('11:01');
    expect(advanceCachedWeather(c, paris('11:09'))).toBe(c.data);
  });

  it('à 13:50, « Maint. » est le créneau de 13 h, pas celui de 11 h', () => {
    const w = advanceCachedWeather(cachedAt('11:05'), paris('13:50'));
    expect(w.hourly[0].time).toBe('13:00');
    expect(w.hourly).toHaveLength(10);
    expect(w.current).toMatchObject({ temperature: 7, feelsLike: 5, weatherCode: 61, weatherDesc: 'Pluie faible' });
  });

  it("ne présente plus une mesure de station vieille de deux heures comme actuelle", () => {
    expect(advanceCachedWeather(cachedAt('11:05'), paris('13:50')).current.observed).toBeUndefined();
  });

  it("décale la pluie dans l'heure, puis la vide", () => {
    const w = advanceCachedWeather(cachedAt('11:00'), paris('11:15'));
    expect(w.rainInTheHour.map((s) => [s.minutes, s.intensity])).toEqual([[0, 'none'], [15, 'light'], [30, 'none']]);
    expect(w.current.temperature).toBe(5);
    expect(advanceCachedWeather(cachedAt('11:00'), paris('12:10')).rainInTheHour).toEqual([]);
  });
});
