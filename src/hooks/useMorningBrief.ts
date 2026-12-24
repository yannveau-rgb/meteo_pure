import { useState } from 'react';
import { getMorningBriefContent, HumorLevel } from '../utils/notificationService';
import { buildMorningAnchor, analyzeRainTiming, MorningAnchorInput } from '../utils/morningAnchor';
import { parisHourKey } from '../utils/riskOutlook';
import { WeatherData } from '../types';

export interface MorningBriefView {
  title: string;
  anchor: string;
  punchline: string;
  ai?: boolean;
}

/**
 * Derives the factual anchor inputs from the weather already loaded in the app,
 * so the modal shows the same numbers the user can see on screen.
 */
function toAnchorInput(weather: WeatherData | null | undefined): MorningAnchorInput | undefined {
  if (!weather) return undefined;
  const today = weather.daily?.[0];
  const hours = (today?.hourly ?? weather.hourly ?? []).map(h => ({
    hour: parseInt(h.time.split(':')[0], 10),
    precip: h.precipitation ?? 0,
    precipProb: h.precipitationProbability ?? 0,
  }));
  // Opened in the evening, the brief must not announce this morning's rain.
  const nowHour = parseInt(parisHourKey(new Date()).substring(11, 13), 10);
  const timing = analyzeRainTiming(hours.filter(h => h.hour >= nowHour));

  return {
    // The day's sky, not the sky at opening time: a clear 7 a.m. before a grey
    // afternoon used to read "grand soleil".
    weatherCode: today?.weatherCode ?? weather.current.weatherCode,
    tempMax: today?.tempMax,
    tempMin: today?.tempMin,
    uvMax: today?.uvIndex,
    windGustsMax: today?.windGusts ?? weather.current.windGusts,
    precipSum: today?.precipitationSum,
    rainStartsAtHour: timing.startsAtHour,
    rainAllDay: timing.allDay,
  };
}

export function useMorningBrief() {
  const [showMoonModal, setShowMoonModal] = useState<boolean>(false);
  const [showMorningBriefModal, setShowMorningBriefModal] = useState<boolean>(false);
  const [aiBrief, setAiBrief] = useState<MorningBriefView | null>(null);
  const [loadingBrief, setLoadingBrief] = useState<boolean>(false);

  async function openMorningBrief(
    currentCode: number,
    humorLevel: HumorLevel,
    cityName: string,
    weather?: WeatherData | null
  ) {
    setShowMorningBriefModal(true);
    setLoadingBrief(true);
    setAiBrief(null);

    const anchorInput = toAnchorInput(weather);
    const weatherCode = anchorInput?.weatherCode ?? currentCode;
    // Computed locally too, so a failed API call still shows correct facts.
    const localAnchor = buildMorningAnchor(anchorInput ?? { weatherCode });

    const fallback = (): MorningBriefView => {
      const fb = getMorningBriefContent(humorLevel, weatherCode);
      return {
        title: fb.title,
        anchor: localAnchor,
        punchline: fb.body,
        ai: false,
      };
    };

    try {
      const res = await fetch('/api/morning-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weatherCode, humorLevel, cityName, anchorInput })
      });
      if (res.ok) {
        const data = await res.json();
        setAiBrief({
          title: data.title || fallback().title,
          anchor: anchorInput ? localAnchor : (data.anchor || localAnchor),
          punchline: data.punchline || data.body,
          ai: data.ai !== false,
        });
      } else {
        setAiBrief(fallback());
      }
    } catch (err) {
      console.error('[BRIEF]', err);
      setAiBrief(fallback());
    } finally {
      setLoadingBrief(false);
    }
  }

  return {
    showMoonModal, setShowMoonModal,
    showMorningBriefModal, setShowMorningBriefModal,
    aiBrief, setAiBrief,
    loadingBrief,
    openMorningBrief,
  };
}
