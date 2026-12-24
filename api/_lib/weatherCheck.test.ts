import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const state = vi.hoisted(() => ({ subs: [] as any[], sent: [] as any[] }));
vi.mock('web-push', () => ({
  default: { sendNotification: vi.fn(async (_s: any, body: string) => { state.sent.push(JSON.parse(body)); }) },
}));
vi.mock('./vapid.js', () => ({ configureVapid: () => {} }));
vi.mock('./storage.js', () => ({
  getSubscriptions: async () => structuredClone(state.subs),
  withSubscriptionsLock: async (fn: any) => { state.subs = (await fn(structuredClone(state.subs))).subs; },
}));

import { checkAllSubscriptions, dayCodeFromHourly } from './weatherCheck';

/** 72 h à partir du 24/12 00:00 (heure de Paris), indexées par heure. */
function hourly(over: Record<string, Record<number, number>> = {}) {
  const time = Array.from({ length: 72 }, (_, i) =>
    `2026-12-${24 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
  const fill = (key: string, v: number) => time.map((_, i) => over[key]?.[i] ?? v);
  return {
    time, temperature_2m: fill('temp', 9), precipitation: fill('precip', 0), precipitation_probability: time.map(() => null),
    weather_code: fill('code', 3), cloud_cover: fill('cloud', 100), wind_speed_10m: fill('wind', 10), wind_gusts_10m: fill('gusts', 20),
  };
}
const daily = {
  weather_code: [3], sunrise: ['2026-12-24T08:40'], sunset: ['2026-12-24T16:55'], precipitation_sum: [0],
  temperature_2m_max: [11], temperature_2m_min: [6], uv_index_max: [1], wind_gusts_10m_max: [30],
};

function serve(h: any) {
  const current = { temperature_2m: 9, apparent_temperature: 8, precipitation: 0, weather_code: 0, wind_speed_10m: 10, wind_gusts_10m: 20 };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (url.includes('meteofrance')
      ? { current, hourly: h, daily }
      : { current, hourly: {}, daily: { temperature_2m_max: [13], temperature_2m_min: [7] } }),
  })));
}
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  delete process.env.MISTRAL_API_KEY;
  state.sent = [];
  state.subs = [{
    id: '1', subscription: { endpoint: 'x' }, humorLevel: 'safe', morningBriefEnabled: false,
    commune: { nom: 'Testville', centre: { coordinates: [2, 48] } },
    prevHot: false, prevRain: false, prevStorm: false, prevVigilance: 'green', lastBriefDate: '', lastChristmasDate: '',
  }];
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('alerte sur les prochaines 24 h', () => {
  const storm = { code: { 18: 95 }, gusts: { 18: 105 } }; // entre 17 h et 18 h

  it("annonce à 13 h l'orage de 17 h, avec l'heure, une seule fois", async () => {
    serve(hourly(storm));
    at('2026-12-24T12:05:00Z');
    await checkAllSubscriptions();
    at('2026-12-24T12:45:00Z');
    await checkAllSubscriptions();
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0].intensity).toBe('alert_orange');
    expect(state.sent[0].message).toMatch(/^(Orages|Vent violent) vers 17 h\. /);
  });

  it('à 3 h, attend 7 h pour annoncer un risque de la fin de journée', async () => {
    serve(hourly(storm));
    at('2026-12-24T02:00:00Z');
    await checkAllSubscriptions();
    expect(state.sent).toHaveLength(0);
    at('2026-12-24T06:05:00Z');
    await checkAllSubscriptions();
    expect(state.sent).toHaveLength(1);
  });
});

describe('brief matinal', () => {
  // Ciel clair jusqu'à 9 h, couvert ensuite.
  const greyDay = { code: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, 0])), cloud: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, 5])) };

  it("un matin clair avant un jour gris n'est pas « grand soleil »", async () => {
    state.subs[0].morningBriefEnabled = true;
    serve(hourly(greyDay));
    at('2026-12-24T06:00:00Z');
    await checkAllSubscriptions();
    // Maximum : moyenne des deux modèles (11 et 13).
    expect(state.sent[0].title).toBe('12° · sec toute la journée · rien à prévoir');
  });

  it("la pluie datée 15:00 est annoncée dès 14 h", async () => {
    state.subs[0].morningBriefEnabled = true;
    serve(hourly({ precip: { 15: 1, 16: 1 }, code: { 15: 61, 16: 61 } }));
    at('2026-12-24T06:00:00Z');
    await checkAllSubscriptions();
    expect(state.sent[0].title).toContain('pluie dès 14h');
  });

  it('résume le ciel des heures de jour', () => {
    expect(dayCodeFromHourly(hourly({ cloud: Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i, 5])) }), daily, '2026-12-24')).toBe(0);
  });
});
