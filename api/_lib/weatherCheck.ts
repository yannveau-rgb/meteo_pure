import webPush from 'web-push';
import { assessOutlook, buildRiskHours, formatPeak, hoursUntil, parisHourKey, topCategory } from '../../src/utils/riskOutlook.js';
import { computeRepresentativeDailyCode, consensus, skyCodeFromCloudCover } from '../../src/utils/skyCodes.js';
import { getFunnyRainMessage, getSarcasticChristmasCountdownMessage, getMonthlyChristmasCountdown } from '../../src/utils/notificationService.js';
import { generateAiMorningBrief } from './gemini.js';
import { analyzeRainTiming, hourSamplesFromRaw, MorningAnchorInput } from '../../src/utils/morningAnchor.js';
import { getSubscriptions, withSubscriptionsLock } from './storage.js';
import { configureVapid } from './vapid.js';
import { decideTransition, settleVigilance } from '../../src/utils/transitionDecision.js';

// Fields this cron run is allowed to overwrite when it saves. Everything
// else on a subscription (commune, humorLevel, notification prefs...) is
// re-read fresh at save time and left untouched, so a subscribe/unsubscribe
// that happened during this run's ~11-subscriber loop of weather fetches
// and pushes (which can take a while — this doesn't hold the write lock)
// never gets clobbered by this run's now-stale copy of those fields.
const CRON_OWNED_FIELDS = [
  'prevHot', 'prevRain', 'prevStorm', 'prevVigilance', 'vigilanceSeenAt', 'updatedAt',
  'lastBriefDate', 'lastMonthlyXmasDate', 'lastChristmasDate',
  'lastTransitionPushAt', 'lastMsgIndexByIntensity',
] as const;

/**
 * Sky code that sums up today's daylight hours, for the morning brief.
 *
 * The brief used the code of the moment it was sent (6-7 a.m.) as the day's sky:
 * a clear dawn before a grey afternoon was announced as "grand soleil".
 */
export function dayCodeFromHourly(hourly: any, daily: any, today: string): number {
  const hourOf = (iso: unknown, fallback: number) =>
    typeof iso === 'string' ? parseInt(iso.substring(11, 13), 10) : fallback;
  const first = hourOf(daily?.sunrise?.[0], 7);
  const last = hourOf(daily?.sunset?.[0], 21);
  const daytimeHours: Array<{ weatherCode: number; precipitation: number; precipitationProbability: number }> = [];
  (hourly?.time ?? []).forEach((t: string, i: number) => {
    const hour = parseInt(t.substring(11, 13), 10);
    if (!t.startsWith(today) || hour < first || hour > last) return;
    // Rain is stamped at the end of its hour, the sky at its start.
    const falling = hourly.weather_code?.[i + 1];
    const precipitation = hourly.precipitation?.[i + 1] ?? 0;
    const sky = hourly.weather_code?.[i];
    if (typeof falling !== 'number' && typeof sky !== 'number') return;
    const isFalseDrizzle = falling >= 50 && falling <= 69 && precipitation === 0;
    const code = falling >= 50 && !isFalseDrizzle ? falling
      : sky === 45 || sky === 48 ? sky
      : skyCodeFromCloudCover(hourly.cloud_cover?.[i], typeof sky === 'number' && sky <= 3 ? sky : 3);
    daytimeHours.push({ weatherCode: code, precipitation, precipitationProbability: 0 });
  });
  return computeRepresentativeDailyCode({ apiDailyCode: daily?.weather_code?.[0] ?? 3, daytimeHours });
}

export async function checkAllSubscriptions(): Promise<{ checked: number; sent: number }> {
  configureVapid();
  const subs = await getSubscriptions();
  if (subs.length === 0) return { checked: 0, sent: 0 };

  let sent = 0;
  // Collected here instead of saved immediately: the loop's final
  // `saveSubscriptions(subs)` (below) used to overwrite an in-place removal
  // with the original, still-including-the-dead-entry `subs` array, so the
  // cleanup never actually stuck.
  const deadIds = new Set<string>();

  for (const sub of subs) {
    try {
      const [longitude, latitude] = sub.commune.centre.coordinates;
      // Use Météo-France AROME (1.3 km) + Open-Meteo blend in parallel:
      // MF returns precipitation_probability as null, and a single volatile AROME
      // run can spike temperature by 4-5°C, causing false heat/canicule alerts.
      const mfUrl = `https://api.open-meteo.com/v1/meteofrance?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,cloud_cover&hourly=temperature_2m,precipitation,precipitation_probability,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m&daily=weather_code,sunrise,sunset,precipitation_sum,temperature_2m_max,temperature_2m_min,uv_index_max,wind_gusts_10m_max&forecast_days=3&timezone=Europe/Paris`;
      const stdUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,apparent_temperature,precipitation,weather_code&hourly=precipitation_probability&daily=temperature_2m_max,temperature_2m_min,uv_index_max&forecast_days=3&timezone=Europe/Paris`;
      const [resMF, resStd] = await Promise.allSettled([
        fetch(mfUrl).then(r => (r.ok ? r.json() : null)),
        fetch(stdUrl).then(r => (r.ok ? r.json() : null)),
      ]);
      const weather: any = resMF.status === 'fulfilled' ? resMF.value : null;
      const stdWeather: any = resStd.status === 'fulfilled' ? resStd.value : null;
      if (!weather?.current) continue;

      const mfTemp = weather.current.temperature_2m;
      const stdTemp = typeof stdWeather?.current?.temperature_2m === 'number' ? stdWeather.current.temperature_2m : null;
      const currentTemp = stdTemp !== null && typeof mfTemp === 'number' ? (mfTemp + stdTemp) / 2 : mfTemp;

      const mfApparent = weather.current.apparent_temperature ?? mfTemp;
      const stdApparent = typeof stdWeather?.current?.apparent_temperature === 'number' ? stdWeather.current.apparent_temperature : null;
      const currentApparent = stdApparent !== null && typeof mfApparent === 'number' ? (mfApparent + stdApparent) / 2 : mfApparent;

      const windSpeed = weather.current.wind_speed_10m ?? undefined;
      const windGusts = weather.current.wind_gusts_10m ?? undefined;
      const currentPrecip = weather.current.precipitation ?? 0;
      const rawCode = weather.current.weather_code || 0;
      // Guard against Météo-France false-drizzle bug (code 51-69 with 0 mm precipitation)
      const currentCode = rawCode >= 50 && rawCode <= 69 && currentPrecip === 0 ? 3 : rawCode;
      const isRainingNow = currentPrecip >= 0.1;
      const isStormingNow = [95, 96, 99].includes(currentCode);
      const isHotNow = currentApparent >= 30;

      // Same outlook as the app: the next 24 hours, not the conditions of the moment.
      const checkedAt = new Date();
      const hourKey = parisHourKey(checkedAt);
      const startIdx = (weather.hourly?.time ?? []).findIndex((t: string) => t.startsWith(hourKey));
      const riskHours = startIdx >= 0 ? buildRiskHours(weather.hourly, startIdx) : [];
      const currentHour = {
        time: `${hourKey}:00`,
        temp: typeof currentTemp === 'number' ? currentTemp : null,
        windSpeed: windSpeed ?? null,
        windGusts: windGusts ?? null,
        weatherCode: currentCode,
        precipitation: null, // `current` holds a 15-min sum, not an hourly one
      };
      const vigilanceStatus = assessOutlook([currentHour, ...riskHours], weather.daily?.precipitation_sum?.[0] ?? undefined);
      const topRisk = topCategory(vigilanceStatus);
      const currentVigilance = vigilanceStatus.globalLevel || 'green';

      // Morning brief (Europe/Paris). Opt-out: on unless explicitly disabled.
      if (sub.morningBriefEnabled !== false) {
        const now = new Date();
        const pStr = now.toLocaleTimeString('en-US', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false });
        const parisHour = parseInt(pStr, 10);
        const dateStrParis = now.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });

        // Window 6-10 AM Paris so a once-daily Vercel Hobby cron still hits reliably
        if (parisHour >= 6 && parisHour <= 10 && sub.lastBriefDate !== dateStrParis) {
          // Today's hours, used to say *when* rain starts rather than just "il pleuvra".
          const times: string[] = weather.hourly?.time ?? [];
          const probabilities = times.map((_, i) =>
            weather.hourly?.precipitation_probability?.[i] ?? stdWeather?.hourly?.precipitation_probability?.[i]);
          const todaysHours = hourSamplesFromRaw(times, weather.hourly?.precipitation ?? [], probabilities, dateStrParis)
            .filter((h) => h.hour >= parisHour);

          const rainTiming = analyzeRainTiming(todaysHours);
          const dayCode = dayCodeFromHourly(weather.hourly, weather.daily, dateStrParis);
          const bothModels = (field: string) =>
            consensus([weather.daily?.[field]?.[0], stdWeather?.daily?.[field]?.[0]]) ?? undefined;
          const anchorInput: MorningAnchorInput = {
            weatherCode: dayCode,
            tempMax: bothModels('temperature_2m_max'),
            tempMin: bothModels('temperature_2m_min'),
            uvMax: weather.daily?.uv_index_max?.[0] ?? stdWeather?.daily?.uv_index_max?.[0] ?? undefined,
            windGustsMax: weather.daily?.wind_gusts_10m_max?.[0],
            precipSum: weather.daily?.precipitation_sum?.[0],
            rainStartsAtHour: rainTiming.startsAtHour,
            rainAllDay: rainTiming.allDay,
          };

          const brief = await generateAiMorningBrief(
            dayCode, sub.humorLevel, sub.commune.nom, anchorInput
          );
          if (brief) {
            try {
              await webPush.sendNotification(sub.subscription, JSON.stringify({
                title: brief.anchor,
                message: brief.punchline,
                intensity: 'morning_brief',
                city: sub.commune.nom
              }), { urgency: 'high', TTL: 3600 });
              sub.lastBriefDate = dateStrParis;
              sent++;
            } catch (err: any) {
              console.error('[PUSH] morning brief failed:', sub.id, err.statusCode);
            }
          }
        }
      }

      // 1st of month: monthly Christmas countdown (all year long)
      {
        const now1 = new Date();
        const pHour1 = parseInt(now1.toLocaleTimeString('en-US', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }), 10);
        const pDay1 = parseInt(now1.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit' }), 10);
        const monthKey = now1.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).substring(0, 7); // "YYYY-MM"

        if (pDay1 === 1 && pHour1 >= 7 && pHour1 <= 10 && (sub as any).lastMonthlyXmasDate !== monthKey) {
          const parisNow1 = new Date(now1.toLocaleString('en-US', { timeZone: 'Europe/Paris' }));
          const msg = getMonthlyChristmasCountdown(parisNow1, sub.humorLevel as any);
          try {
            await webPush.sendNotification(sub.subscription, JSON.stringify({
              title: msg.title,
              message: msg.body,
              intensity: 'alert_yellow',
              city: sub.commune.nom
            }), { urgency: 'high', TTL: 7200 });
            (sub as any).lastMonthlyXmasDate = monthKey;
            sent++;
          } catch (err: any) {
            console.error('[PUSH] monthly xmas failed:', sub.id, err.statusCode);
          }
        }
      }

      // 25th of month Christmas countdown
      const now2 = new Date();
      const pHourStr = now2.toLocaleTimeString('en-US', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false });
      const parisHour2 = parseInt(pHourStr, 10);
      const parisDayStr = now2.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit' });
      const parisDay = parseInt(parisDayStr, 10);
      const dateStrParis2 = now2.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });

      if (parisHour2 >= 6 && parisHour2 <= 10 && parisDay === 25 && sub.lastChristmasDate !== dateStrParis2) {
        const parisDateStrObj = now2.toLocaleString('en-US', { timeZone: 'Europe/Paris' });
        const parisNowObj = new Date(parisDateStrObj);
        const christmasMsg = getSarcasticChristmasCountdownMessage(parisNowObj, sub.humorLevel as any);
        if (christmasMsg) {
          try {
            await webPush.sendNotification(sub.subscription, JSON.stringify({
              title: christmasMsg.title,
              message: christmasMsg.body,
              intensity: 'alert_orange',
              city: sub.commune.nom
            }), { urgency: 'high', TTL: 3600 });
            sub.lastChristmasDate = dateStrParis2;
            sent++;
          } catch (err: any) {
            console.error('[PUSH] christmas failed:', sub.id, err.statusCode);
          }
        }
      }

      // Transition alerts — decision logic lives in the pure, unit-tested
      // decideTransition() (vigilance priority, per-category opt-out, quiet
      // hours, cooldown) so it's testable without mocking Open-Meteo/web-push/Redis.
      const prevVigilance = sub.prevVigilance || 'green';
      const { shouldTrigger, transitionType } = decideTransition({
        currentVigilance,
        prevVigilance,
        isRainingNow,
        isStormingNow,
        isHotNow,
        prevRain: !!sub.prevRain,
        prevStorm: !!sub.prevStorm,
        prevHot: !!sub.prevHot,
        rainNotificationsEnabled: sub.rainNotificationsEnabled,
        stormNotificationsEnabled: sub.stormNotificationsEnabled,
        alertNotificationsEnabled: sub.alertNotificationsEnabled,
        minMinutesBetweenAlerts: sub.minMinutesBetweenAlerts,
        lastTransitionPushAt: sub.lastTransitionPushAt,
        vigilanceStartsInHours: hoursUntil(topRisk?.peakAt, checkedAt),
      }, checkedAt);
      let vigilanceAnnounced = false;

      sub.prevHot = isHotNow;
      sub.prevRain = isRainingNow;
      sub.prevStorm = isStormingNow;
      sub.updatedAt = new Date().toISOString();

      if (shouldTrigger && transitionType) {
        const isVigilanceAlert = transitionType.startsWith('alert_');
        const prevMsgIndex = sub.lastMsgIndexByIntensity?.[transitionType];
        const msg = getFunnyRainMessage(transitionType, sub.humorLevel as any, prevMsgIndex);
        try {
          await webPush.sendNotification(sub.subscription, JSON.stringify({
            title: msg.title,
            // Alerts say what and when; the humour only follows.
            message: isVigilanceAlert && topRisk
              ? `${topRisk.name}${topRisk.peakAt ? ` ${formatPeak(topRisk.peakAt, checkedAt)}` : ''}. ${msg.message}`
              : msg.message,
            intensity: transitionType,
            city: sub.commune.nom
          }), { urgency: 'high', TTL: 3600 });
          sub.lastTransitionPushAt = new Date().toISOString();
          vigilanceAnnounced = isVigilanceAlert;
          sub.lastMsgIndexByIntensity = { ...(sub.lastMsgIndexByIntensity || {}), [transitionType]: msg.messageIndex };
          sent++;
        } catch (err: any) {
          console.error('[PUSH] alert failed:', sub.id, err.statusCode);
          if (err.statusCode === 410 || err.statusCode === 404) {
            deadIds.add(sub.id);
          }
        }
      }

      const settled = settleVigilance({
        current: currentVigilance,
        prev: prevVigilance,
        seenAt: sub.vigilanceSeenAt,
        announced: vigilanceAnnounced,
        alertsEnabled: sub.alertNotificationsEnabled !== false,
      }, checkedAt);
      sub.prevVigilance = settled.level;
      sub.vigilanceSeenAt = settled.seenAt;
    } catch (err) {
      console.error('[PUSH] check error:', sub.id, err);
    }
  }

  // Merge our processed fields onto a freshly-read copy rather than saving
  // this run's now-stale `subs` wholesale — see CRON_OWNED_FIELDS above.
  await withSubscriptionsLock(async (freshSubs) => {
    const byId = new Map(freshSubs.map((s) => [s.id, s]));
    for (const processed of subs) {
      if (deadIds.has(processed.id)) continue;
      const current = byId.get(processed.id);
      if (!current) continue; // unsubscribed while this run was in flight
      for (const field of CRON_OWNED_FIELDS) {
        (current as any)[field] = (processed as any)[field];
      }
    }
    return { subs: freshSubs.filter((s) => !deadIds.has(s.id)), result: undefined };
  });

  return { checked: subs.length, sent };
}
