import { describe, it, expect } from 'vitest';
import { getLocalClimatology, interpolateNormals } from '../climatology';
import { CLIMATE_STATIONS } from '../climateNormals';

const DEC = 11;

describe('normales de saison', () => {
  it('Strasbourg en décembre : 0,8 / 5,9 °C (et non 3,8 / 10,2 comme avant)', () => {
    const n = interpolateNormals(48.57, 7.75, DEC, 145);
    expect(Math.abs(n.min - 0.8)).toBeLessThan(0.5);
    expect(Math.abs(n.max - 5.9)).toBeLessThan(0.5);
  });

  it('retrouve la fiche officielle à la position de chaque station, à 1 °C près', () => {
    for (const s of CLIMATE_STATIONS) {
      for (let m = 0; m < 12; m++) {
        const n = interpolateNormals(s.lat, s.lon, m, s.alt);
        expect(Math.abs(n.min - s.min[m]), `${s.name} min ${m}`).toBeLessThan(1);
        expect(Math.abs(n.max - s.max[m]), `${s.name} max ${m}`).toBeLessThan(1);
      }
    }
  });

  it('table saine : 12 mois, min < max, identifiants uniques', () => {
    expect(new Set(CLIMATE_STATIONS.map((s) => s.id)).size).toBe(CLIMATE_STATIONS.length);
    for (const s of CLIMATE_STATIONS) {
      expect(s.min).toHaveLength(12);
      expect(s.max).toHaveLength(12);
      s.min.forEach((v, m) => expect(v).toBeLessThan(s.max[m]));
    }
  });
});

describe('getLocalClimatology — altitude', () => {
  const lat = 45.92; // Chamonix
  const lon = 6.87;

  it("abaisse les normales d'environ 6,5 °C par 1000 m", () => {
    const low = getLocalClimatology(lat, lon, 5, 10, 1000);
    const high = getLocalClimatology(lat, lon, 5, 10, 2000);
    expect(low.normalMax - high.normalMax).toBeCloseTo(6.5, 0);
    expect(low.normalMin - high.normalMin).toBeCloseTo(6.5, 0);
  });

  it("l'écart affiché reflète des normales corrigées", () => {
    const high = getLocalClimatology(lat, lon, 0, 0, 1080);
    const warmer = getLocalClimatology(lat, lon, high.normalMin + 2, high.normalMax + 2, 1080);
    expect(warmer.deviationMax).toBeCloseTo(2, 1);
    expect(warmer.seasonStatus).toBe('warmer');
  });
});
