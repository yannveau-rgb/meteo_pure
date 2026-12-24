import { describe, it, expect, vi, afterEach } from 'vitest';
import { calculateVigilance, parseRealMinutelyRain, reconcileCurrentRain } from '../weatherUtils';
import { RainInTheHour } from '../../types';

describe('calculateVigilance', () => {
  it('returns all green for calm conditions', () => {
    const v = calculateVigilance(18, 10, 1, 0);
    expect(v.globalLevel).toBe('green');
    expect(v.categories.every(c => c.level === 'green')).toBe(true);
  });

  it('flags wind yellow at 65 km/h, orange at 90 km/h and red at 120 km/h+', () => {
    const yellow = calculateVigilance(18, 68, 1, 0);
    expect(yellow.categories.find(c => c.name === 'Vent violent')?.level).toBe('yellow');

    const orange = calculateVigilance(18, 95, 1, 0);
    expect(orange.categories.find(c => c.name === 'Vent violent')?.level).toBe('orange');

    const red = calculateVigilance(18, 125, 1, 0);
    expect(red.categories.find(c => c.name === 'Vent violent')?.level).toBe('red');
  });

  it('does not trigger frost vigilance above 0°C', () => {
    const v = calculateVigilance(0.9, 10, 1, 0);
    expect(v.categories.find(c => c.name === 'Canicule / Grand Froid')?.level).toBe('green');
  });

  it('flags thunderstorm yellow for code 95', () => {
    const v = calculateVigilance(18, 10, 95, 1);
    const orage = v.categories.find(c => c.name === 'Orages');
    expect(orage?.level).toBe('yellow');
  });

  it('escalates to red on extreme storm + rain', () => {
    const v = calculateVigilance(18, 50, 99, 20);
    expect(v.globalLevel).toBe('red');
  });

  it('flags rain orange for 15 mm in one hour (hourly thresholds)', () => {
    const v = calculateVigilance(18, 10, 80, 15);
    const rain = v.categories.find(c => c.name === 'Inondation / Pluie-Inondation');
    expect(rain?.level).toBe('orange');
  });
});

describe('calculateVigilance — seuils applicables à une prévision', () => {
  const level = (v: ReturnType<typeof calculateVigilance>, i: number) => v.categories[i].level;

  it("un orage ordinaire (rafales 45 km/h, 6 mm/h) reste jaune", () => {
    expect(calculateVigilance(24, 20, 95, 6, undefined, 45).globalLevel).toBe('yellow');
  });

  it('un orage avec rafales de 70 km/h passe orange', () => {
    expect(level(calculateVigilance(24, 20, 95, 2, undefined, 70), 0)).toBe('orange');
  });

  it('20 mm en une heure est orange, rouge si cela tombe sous un orage', () => {
    expect(level(calculateVigilance(18, 10, 65, 20), 2)).toBe('orange');
    expect(level(calculateVigilance(18, 10, 95, 20), 2)).toBe('red');
  });

  it('une gelée de −5 °C est jaune, pas un « froid polaire »', () => {
    expect(level(calculateVigilance(-5, 5, 0, 0), 3)).toBe('yellow');
    expect(level(calculateVigilance(-11, 5, 0, 0), 3)).toBe('orange');
  });
});

describe('parseRealMinutelyRain — cumuls datés de la FIN du quart d\'heure', () => {
  afterEach(() => vi.useRealTimers());
  const at = (hm: string) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`2026-12-24T${hm}:00+01:00`));
  };
  // 14:30 = pluie tombée entre 14:15 et 14:30.
  const series = (wet: string[], mm = 1) => {
    const time: string[] = [];
    for (let h = 14; h < 17; h++) for (const m of ['00', '15', '30', '45']) time.push(`2026-12-24T${h}:${m}`);
    return { time, precipitation: time.map((t) => (wet.includes(t.slice(11)) ? mm : 0)) };
  };

  it("à 14:16, la pluie datée 14:30 est en cours, pas « dans 15 min »", () => {
    at('14:16');
    const r = parseRealMinutelyRain(series(['14:30']))!;
    expect(r[0]).toMatchObject({ minutes: 0, intensity: 'moderate' });
    expect(r.slice(1).every((s) => s.intensity === 'none')).toBe(true);
  });

  it('à 14:16, la pluie datée 14:15 est passée', () => {
    at('14:16');
    expect(parseRealMinutelyRain(series(['14:15']))!.every((s) => s.intensity === 'none')).toBe(true);
  });

  it('donne le délai réel, et couvre une heure entière en cours de quart', () => {
    at('14:25');
    const r = parseRealMinutelyRain(series(['15:30']))!;
    expect(r.map((s) => s.minutes)).toEqual([0, 5, 20, 35, 50]);
    expect(r[4].intensity).toBe('moderate');
  });

  it("n'annonce pas « sec » les créneaux que la source ne donne pas", () => {
    at('14:00');
    const s = series([]);
    s.precipitation = s.precipitation.map((v, i) => (i > 2 ? (null as any) : v));
    expect(parseRealMinutelyRain(s)).toHaveLength(2);
  });
});

describe('reconcileCurrentRain — un seul verdict pour tout l\'écran', () => {
  const slot = (intensity: RainInTheHour['intensity'], minutes = 0): RainInTheHour => ({ minutes, intensity, percentage: 5 });

  it('pluie prévue plus tard : le ciel actuel reste sec', () => {
    const r = reconcileCurrentRain({ code: 63, skyCode: 3, nowcast: [slot('none'), slot('moderate', 45)] });
    expect(r.code).toBe(3);
    expect(r.nowcast[1].intensity).toBe('moderate');
  });

  it('pluie en cours : le ciel affiché devient pluvieux', () => {
    expect(reconcileCurrentRain({ code: 2, skyCode: 2, nowcast: [slot('light')] }).code).toBe(61);
  });

  it('neige en cours : garde le code neige du modèle', () => {
    expect(reconcileCurrentRain({ code: 3, skyCode: 3, nowcast: [slot('light')], activeCode: 71 }).code).toBe(71);
  });

  it('la station qui mesure de la pluie l\'emporte sur un modèle sec', () => {
    const r = reconcileCurrentRain({ code: 1, skyCode: 1, nowcast: [slot('none')], observedRate: 3 });
    expect(r.code).toBe(63);
    expect(r.nowcast[0].intensity).toBe('heavy');
  });

  it('la station sèche corrige aussi la carte de pluie', () => {
    const r = reconcileCurrentRain({ code: 61, skyCode: 2, nowcast: [slot('light')], observedRate: 0, stationDry: true });
    expect(r.code).toBe(2);
    expect(r.nowcast[0].intensity).toBe('none');
  });

  it('ne rétrograde jamais un orage ni une pluie verglaçante', () => {
    for (const code of [95, 66]) {
      expect(reconcileCurrentRain({ code, skyCode: 3, nowcast: [slot('none')] }).code).toBe(code);
    }
  });
});
