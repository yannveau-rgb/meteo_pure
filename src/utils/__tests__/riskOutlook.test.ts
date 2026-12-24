import { describe, it, expect } from 'vitest';
import { assessOutlook, buildRiskHours, formatPeak, hoursUntil, topCategory } from '../riskOutlook';

/** 48 h de séries brutes Open-Meteo à partir du 24/12 00:00, temps calme. */
function raw(over: Record<string, Record<number, number | null>> = {}) {
  const time = Array.from({ length: 48 }, (_, i) =>
    `2026-12-${i < 24 ? 24 : 25}T${String(i % 24).padStart(2, '0')}:00`);
  const fill = (v: number, key: string) => time.map((_, i) => (over[key] && i in over[key] ? over[key][i] : v));
  return {
    time,
    temperature_2m: fill(8, 'temp'),
    precipitation: fill(0, 'precip'),
    weather_code: fill(3, 'code'),
    wind_speed_10m: fill(10, 'wind'),
    wind_gusts_10m: fill(20, 'gusts'),
  };
}

describe('assessOutlook — les 24 prochaines heures, pas l\'instant', () => {
  it("à 13 h, un orage à 105 km/h prévu à 16 h n'est pas « Verte »", () => {
    // Daté 17:00 = tombe entre 16 h et 17 h.
    const v = assessOutlook(buildRiskHours(raw({ code: { 17: 95 }, gusts: { 17: 105 } }), 13));
    expect(v.globalLevel).toBe('orange');
    expect(topCategory(v)?.peakAt).toBe('2026-12-24T16:00');
  });

  it("oublie ce qui est passé et ce qui dépasse l'horizon", () => {
    expect(assessOutlook(buildRiskHours(raw({ gusts: { 10: 130 } }), 13)).globalLevel).toBe('green');
    expect(assessOutlook(buildRiskHours(raw({ gusts: { 39: 130 } }), 13)).globalLevel).toBe('green');
  });

  it("retient la première heure du niveau le plus haut", () => {
    const v = assessOutlook(buildRiskHours(raw({ gusts: { 15: 70, 20: 95, 21: 96 } }), 13));
    expect(v.categories[1]).toMatchObject({ level: 'orange', peakAt: '2026-12-24T19:00' });
  });

  it('détecte une longue pluie faible sur 24 h, sans heure précise', () => {
    const precip = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [14 + i, 1.5]));
    const v = assessOutlook(buildRiskHours(raw({ precip }), 13));
    expect(v.categories[2].level).toBe('yellow');
    expect(v.categories[2].peakAt).toBeUndefined();
  });

  it('gel et chaleur le même jour : garde le plus grave', () => {
    const v = assessOutlook(buildRiskHours(raw({ temp: { 20: -12 } }), 13));
    expect(v.categories[3]).toMatchObject({ name: 'Grand Froid', level: 'orange' });
  });

  it("sans donnée, ne conclut pas « aucune vigilance »", () => {
    const v = assessOutlook([]);
    expect(v.categories.every((c) => /non évalué/.test(c.description))).toBe(true);
  });
});

describe('formatPeak / hoursUntil (heure de Paris)', () => {
  const now = new Date('2026-12-24T12:40:00Z'); // 13:40 à Paris
  it('situe le pic en clair', () => {
    expect(formatPeak('2026-12-24T13:00', now)).toBe('en ce moment');
    expect(formatPeak('2026-12-24T17:00', now)).toBe('vers 17 h');
    expect(formatPeak('2026-12-25T03:00', now)).toBe('demain vers 3 h');
    expect(formatPeak(undefined, now)).toBe('');
  });
  it('compte les heures restantes, jamais négatives', () => {
    expect(hoursUntil('2026-12-24T17:00', now)).toBe(4);
    expect(hoursUntil('2026-12-24T09:00', now)).toBe(0);
  });
});
