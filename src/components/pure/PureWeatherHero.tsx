import React, { useMemo } from 'react';
import { Leaf, CloudSun, MapPin, Sparkles, Sunrise, Sunset, Loader2, Droplets, Sun, Wind, Star, Share2, ChevronDown, CloudLightning, CloudRain } from 'lucide-react';
import { WeatherData, Commune } from '../../types';
import { getWeatherUI, isNightTime, calculateCurrentUv } from '../../utils/weatherUtils';
import { getAqiBand } from '../../utils/airQuality';
import { getDaylightInfo } from '../../utils/ephemeris';
import { formatCacheTime } from '../../utils/weatherCache';
import InfoBadge from '../ui/InfoBadge';

interface PureWeatherHeroProps {
  weather: WeatherData;
  cityName: string;
  onOpenDetails?: () => void;
  mode: 'weather' | 'aqi';
  onToggleMode: (mode: 'weather' | 'aqi') => void;
  airQualityIndex?: number;
  airQualityLabel?: string;
  onOpenBrief?: () => void;
  favorites?: Commune[];
  onSelectFavorite?: (c: Commune) => void;
  staleSince?: number | null;
  refreshing?: boolean;
  onOpenDaylight?: () => void;
  /** Ouvre la recherche de ville. */
  onChangeCity?: () => void;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  onShare?: () => void;
}

function formatObservedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
}

/**
 * PureWeatherHero: Ultra-clean, modern minimalist weather hero view
 * integrated at the top of the unified single-page forecast.
 */
export default function PureWeatherHero({
  weather,
  cityName,
  mode,
  onToggleMode,
  airQualityIndex,
  airQualityLabel,
  onOpenBrief,
  favorites,
  onSelectFavorite,
  staleSince,
  refreshing,
  onOpenDaylight,
  onChangeCity,
  isFavorite,
  onToggleFavorite,
  onShare,
}: PureWeatherHeroProps) {
  // Live current conditions.
  const temp = Math.round(weather.current.temperature);
  const isNight = isNightTime(weather.sunrise, weather.sunset);
  const activeCode = weather.current.weatherCode;
  const weatherUI = getWeatherUI(activeCode, isNight);
  const conditionDesc = weatherUI.label;
  const WeatherConditionIcon = weatherUI.icon;
  
  // High and low for today
  const todayDaily = weather.daily[0];
  const maxTemp = todayDaily ? Math.round(todayDaily.tempMax) : Math.round(temp + 3);
  const minTemp = todayDaily ? Math.round(todayDaily.tempMin) : Math.round(temp - 4);
  const humidity = weather.current.humidity ?? todayDaily?.humidity;
  const uvIndex =
    weather.current.uvIndex ??
    calculateCurrentUv(todayDaily?.uvIndex, weather.sunrise, weather.sunset) ??
    todayDaily?.uvIndex;

  const windDirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const windDir = weather.current.windDirection !== undefined
    ? ` ${windDirs[Math.round(weather.current.windDirection / 45) % 8]}` : '';
  const windLabel = weather.current.windSpeed !== undefined
    ? `${Math.round(weather.current.windSpeed)} km/h${windDir}` : '—';
  const gusts = weather.current.windGusts !== undefined && weather.current.windGusts > (weather.current.windSpeed ?? 0) + 5
    ? Math.round(weather.current.windGusts) : undefined;

  // Daylight duration & daily minutes gained/lost
  const daylight = useMemo(
    () => getDaylightInfo(weather.latitude, weather.longitude, 0, weather.sunrise, weather.sunset),
    [weather.latitude, weather.longitude, weather.sunrise, weather.sunset]
  );

  const handleScrollToDaylight = () => {
    if (onOpenDaylight) {
      onOpenDaylight();
      return;
    }
    const el = document.getElementById('daylight-ephemeris-card');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div className="hero-root relative w-full flex flex-col justify-between pt-1 pb-1 px-1 z-10 pointer-events-auto">
      {/* Top Header Row */}
      <div className="flex items-center justify-between w-full">
        {/* Top Left Frosted Toggle Pill (AQI Leaf / Weather Sun) */}
        <div className="flex items-center bg-black/25 backdrop-blur-md border border-white/20 rounded-full p-1 shadow-lg">
          <button
            onClick={() => onToggleMode('aqi')}
            className={`p-1.5 rounded-full transition-all duration-200 cursor-pointer ${
              mode === 'aqi'
                ? 'bg-white/25 text-emerald-300 shadow-sm scale-105'
                : 'text-white/80 hover:text-white/90'
            }`}
            title="Qualité de l'air"
            aria-label="Qualité de l'air"
          >
            <Leaf className="w-4 h-4" />
          </button>
          <button
            onClick={() => onToggleMode('weather')}
            className={`p-1.5 rounded-full transition-all duration-200 cursor-pointer ${
              mode === 'weather'
                ? 'bg-white/25 text-amber-300 shadow-sm scale-105'
                : 'text-white/80 hover:text-white/90'
            }`}
            title="Prévisions météo"
            aria-label="Météo"
          >
            <CloudSun className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            className="icon-btn"
            aria-pressed={!!isFavorite}
            aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          >
            <Star className={`w-4 h-4 ${isFavorite ? 'text-amber-300 fill-amber-300' : ''}`} />
          </button>
        )}
        {onShare && (
          <button type="button" onClick={onShare} className="icon-btn" aria-label="Partager la météo en image">
            <Share2 className="w-4 h-4" />
          </button>
        )}
        {/* Top Right: Morning Brief Trigger or Brand */}
        {onOpenBrief ? (
          <button
            onClick={onOpenBrief}
            className="pill !h-9 !px-3 !text-[12px] !bg-white/15 hover:!bg-white/25 active:scale-95 border-white/25 text-amber-200 shadow-md transition-all cursor-pointer"
            title="Lire votre brief météo du jour"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>Brief</span>
          </button>
        ) : (
          <div className="kicker text-white/80">
            Météo Pure
          </div>
        )}
        </div>
      </div>

      {/* Lower Section: Giant Temperature + Prominent Daylight Gain/Loss Pill */}
      <div className="relative mt-3 sm:mt-4">
        <div className="flex items-end justify-between gap-2">
          {/* Left: Giant Temperature (or AQI index when AQI mode is active) */}
          {mode === 'aqi' ? (
            <div className="flex items-baseline gap-2">
              <span
                id="main-temp"
                className="text-[68px] sm:text-[84px] font-extralight tracking-tighter leading-none text-white select-none drop-shadow-md transition-all duration-200 tabular-figures"
              >
                {airQualityIndex !== undefined ? Math.round(airQualityIndex) : '—'}
              </span>
              <div className="flex flex-col leading-tight pb-1">
                <span className="text-sm font-bold uppercase tracking-wider text-emerald-300">
                  {airQualityIndex !== undefined ? (airQualityLabel || getAqiBand(airQualityIndex).label) : 'Indisponible'}
                </span>
                <span className="text-[11px] font-medium text-white/80">
                  Air · indice européen
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-start">
              <span
                id="main-temp"
                key={temp}
                className="text-[68px] sm:text-[84px] font-extralight tracking-tighter leading-none text-white select-none drop-shadow-md transition-all duration-200 tabular-figures"
              >
                {temp}
              </span>
              <span className="text-[30px] sm:text-[38px] font-light text-white/80 ml-0.5 leading-tight select-none">
                °
              </span>
            </div>
          )}

          {/* Right: what the number alone does not say — how it feels outside. */}
          <dl className="mb-1 flex flex-col gap-1 text-right tabular-figures">
            <div>
              <dt className="text-[11px] font-medium text-white/80 leading-none">Ressenti</dt>
              <dd className="text-xl font-semibold text-white leading-tight">{Math.round(weather.current.feelsLike)}°</dd>
            </div>
            <div>
              <dt className="sr-only">Vent</dt>
              <dd className="text-[13px] font-semibold text-white inline-flex items-center gap-1">
                <Wind className="w-3.5 h-3.5 text-white/80" aria-hidden="true" />
                {windLabel}
              </dd>
              {gusts !== undefined && (
                <dd className="text-[11px] font-medium text-white/80 leading-tight">rafales {gusts}</dd>
              )}
            </div>
          </dl>
        </div>

        {/* Location & Condition line with elegant font-display italic */}
        <div className="flex items-center gap-2 text-white/95 text-[14px] font-medium tracking-tight mt-1">
          {onChangeCity ? (
            <button
              type="button"
              onClick={onChangeCity}
              className="inline-flex items-center gap-1.5 min-w-0 -ml-1.5 pl-1.5 pr-1 py-1 rounded-full hover:bg-white/15 active:scale-[0.98] transition cursor-pointer"
            >
              <MapPin className="w-4 h-4 text-white/85 shrink-0" />
              <span className="font-semibold truncate">{cityName}</span>
              <span className="sr-only">, changer de ville</span>
              <ChevronDown className="w-3.5 h-3.5 text-white/75 shrink-0" />
            </button>
          ) : (
            <span className="font-semibold inline-flex items-center gap-1.5"><MapPin className="w-4 h-4 text-white/85 shrink-0" />{cityName}</span>
          )}
          <span className="text-white/40">•</span>
          <WeatherConditionIcon className={`w-4 h-4 ${weatherUI.colorClass} shrink-0`} />
          <span className="font-display italic text-base sm:text-lg text-white/90">{conditionDesc}</span>
        </div>

        {/* Sub-metrics: High, Low, Humidity, UV */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-white/75 text-[12px] font-medium mt-1 tracking-tight tabular-figures">
          <span>↑{maxTemp}° ↓{minTemp}°</span>
          <span className="text-white/30">•</span>
          <span className="inline-flex items-center gap-1">
            <Droplets className="w-3 h-3 text-sky-300/80" />
            {humidity !== undefined ? `${humidity}%` : '—'}
          </span>
          <span className="text-white/30">•</span>
          <span className="inline-flex items-center gap-1">
            <Sun className="w-3 h-3 text-amber-300/80" />
            UV {uvIndex ?? '—'}
          </span>
          {weather.current.observed && (
            <InfoBadge
              className="pill !py-0 !px-2 !text-[11px] !bg-emerald-400/20 !border-emerald-400/30 !text-emerald-200 inline-flex items-center gap-1"
              label={
                `Relevé de la station ${weather.current.observed.station}, à ${weather.current.observed.distanceKm} km, mesuré à ${formatObservedTime(weather.current.observed.observedAt)}` +
                (weather.current.observed.lapseCorrected ? `, ajusté de ${weather.current.observed.altitudeDeltaM} m de dénivelé` : '')
              }
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 inline-block" />
              <span>{formatObservedTime(weather.current.observed.observedAt) || 'Station'}</span>
            </InfoBadge>
          )}
          {staleSince && (
            <span className="pill !py-0 !px-2 !bg-amber-500/20 !border-amber-400/30 !text-amber-200">
              {/* An old cache is also painted while a refresh runs, online: only
                  say "hors ligne" when the device really is. */}
              {navigator.onLine ? 'Prévision de' : 'Hors ligne · prévision de'} {formatCacheTime(staleSince)}
            </span>
          )}
          {refreshing && (
            <Loader2 className="w-3 h-3 animate-spin text-white/80" aria-label="Actualisation en cours" />
          )}
        </div>

        {/* What is about to change, kept apart from the current sky above. */}
        {weather.current.upcoming && mode === 'weather' && (
          <p className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold border ${
            weather.current.upcoming.kind === 'storm'
              ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
              : 'bg-sky-500/20 border-sky-400/40 text-sky-200'
          }`}>
            {weather.current.upcoming.kind === 'storm' ? (
              <><CloudLightning className="w-4 h-4" /> Orage possible d'ici 2 h</>
            ) : (
              <><CloudRain className="w-4 h-4" /> Pluie dans {weather.current.upcoming.inMinutes} min</>
            )}
          </p>
        )}

        {/* Daylight: useful, but secondary to what the weather is doing. */}
        <button
          type="button"
          onClick={handleScrollToDaylight}
          className="mt-1.5 -ml-1.5 px-1.5 py-1 rounded-full hover:bg-white/10 inline-flex items-center gap-2 text-[12px] font-medium text-white/80 tabular-figures transition cursor-pointer"
        >
          <span className="sr-only">Soleil : lever </span>
          <span className="inline-flex items-center gap-1"><Sunrise className="w-3.5 h-3.5 text-amber-300" />{daylight.sunrise}</span>
          <span className="sr-only">, coucher </span>
          <span className="inline-flex items-center gap-1"><Sunset className="w-3.5 h-3.5 text-indigo-300" />{daylight.sunset}</span>
          <span>{daylight.dayLengthFormatted} ({daylight.shortDeltaLabel})</span>
        </button>

        {/* Quick horizontal favorite chips right on the main hero */}
        {favorites && favorites.length > 1 && (
          <div className="flex gap-1.5 items-center mt-2 overflow-x-auto no-scrollbar py-0.5 select-none" style={{ WebkitOverflowScrolling: 'touch' }}>
            {favorites.map((fav) => (
              <button
                key={fav.code}
                onClick={() => onSelectFavorite?.(fav)}
                className={`px-3 py-1 rounded-full text-[12px] font-semibold transition-all border shrink-0 cursor-pointer ${
                  fav.nom === cityName
                    ? 'bg-white/30 text-white border-white/40 shadow-sm'
                    : 'bg-black/20 text-white/80 hover:text-white border-white/10'
                }`}
              >
                {fav.nom}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
