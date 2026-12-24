import React, { Suspense, lazy, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Clock,
  Loader2,
  Share2,
  Star,
  TrendingUp,
  TrendingDown,
  ChevronDown,
  SlidersHorizontal
} from 'lucide-react';
import { WeatherData, Commune } from '../../types';
import { calculateCurrentUv, getMoonPhase } from '../../utils/weatherUtils';
import { getDaylightInfo } from '../../utils/ephemeris';
import { getNotablePollens } from '../../utils/airQuality';
import { useFrenchClock } from '../../hooks/useFrenchClock';

// Child components
import RainForecast from '../RainForecast';
import VigilanceCard from '../VigilanceCard';
import DailyForecast from '../DailyForecast';
import ClimateComparison from '../ClimateComparison';
import AirQualityCard from '../AirQualityCard';

const WeatherStats = lazy(() => import('../WeatherStats'));

interface PureDetailedCardsProps {
  weather: WeatherData;
  currentCommune: Commune;
  favorites: Commune[];
  toggleFavorite: (c: Commune) => void;
  todayShare: { openShare: (id: string) => void };
  frenchDate?: string;
  saintDuJour: string | null;
  currentTime?: string;
  staleSince: number | null;
  refreshing: boolean;
  selectedDayIndex: number;
  setSelectedDayIndex: (idx: number) => void;
  setShowMoonModal: (show: boolean) => void;
  airQuality: any;
  detailsOpen?: boolean;
  onToggleDetails?: () => void;
  onOpenRadar?: () => void;
}

export default function PureDetailedCards({
  weather,
  currentCommune,
  favorites,
  toggleFavorite,
  todayShare,
  frenchDate: propFrenchDate,
  saintDuJour,
  currentTime: propCurrentTime,
  selectedDayIndex,
  setSelectedDayIndex,
  setShowMoonModal,
  airQuality,
  detailsOpen: controlledDetailsOpen,
  onToggleDetails,
  onOpenRadar,
}: PureDetailedCardsProps) {
  const [internalDetailsOpen, setInternalDetailsOpen] = useState(false);
  const detailsOpen = controlledDetailsOpen ?? internalDetailsOpen;
  const toggleDetails = onToggleDetails ?? (() => setInternalDetailsOpen((v) => !v));

  const internalClock = useFrenchClock();
  const frenchDate = propFrenchDate || internalClock.frenchDate;
  const currentTime = propCurrentTime || internalClock.currentTime;

  const isFavorite = favorites.some((fav) => fav.code === currentCommune.code);
  const moon = getMoonPhase();

  const selectedDay = weather.daily[selectedDayIndex] || weather.daily[0];
  const activeSunrise = (selectedDayIndex === 0 ? weather.sunrise : selectedDay?.sunrise) || weather.sunrise;
  const activeSunset = (selectedDayIndex === 0 ? weather.sunset : selectedDay?.sunset) || weather.sunset;

  const daylight = useMemo(
    () =>
      getDaylightInfo(
        weather.latitude,
        weather.longitude,
        selectedDayIndex,
        activeSunrise,
        activeSunset
      ),
    [weather.latitude, weather.longitude, selectedDayIndex, activeSunrise, activeSunset]
  );

  // Surface AirQualityCard directly on the main flow only when air is degraded
  // or notable pollens are active; otherwise keep it tucked inside "Plus de détails".
  const airNeedsAttention = useMemo(() => {
    if (!airQuality) return false;
    const badAqi = typeof airQuality.aqi === 'number' && airQuality.aqi > 40;
    const hasPollens = Array.isArray(airQuality.pollens) && getNotablePollens(airQuality.pollens).length > 0;
    return badAqi || hasPollens;
  }, [airQuality]);

  const activeUvIndex =
    selectedDayIndex === 0
      ? (weather.current.uvIndex ?? calculateCurrentUv(weather.daily[0]?.uvIndex, weather.sunrise, weather.sunset))
      : weather.daily[selectedDayIndex]?.uvIndex;

  const formatSignedMin = (m: number) => (m > 0 ? `+${m} min` : m < 0 ? `${m} min` : '±0 min');
  const weeklySign = daylight.weeklyDeltaMinutes >= 0 ? '+' : '';

  return (
    <div id="today-weather-widget" className="relative z-10 w-full flex flex-col gap-3.5 text-white lg:grid lg:grid-cols-2 lg:items-start">

      {/* Image partagée seulement : sans cela, elle n'indiquait ni la ville ni la température. */}
      <div data-share-only className="hidden" aria-hidden="true">
        <p className="text-2xl font-bold">{currentCommune.nom}</p>
        <p className="text-lg mt-1">
          {Math.round(weather.current.temperature)}° · {weather.current.weatherDesc} · ressenti {Math.round(weather.current.feelsLike)}°
        </p>
        <p className="text-[13px] text-white/80 mt-1">{frenchDate}, {currentTime} · Météo Pure</p>
      </div>

      {/* 1. PLUIE DANS L'HEURE & VIGILANCE (Actionnable immédiatement) */}
      <div className="grid grid-cols-2 gap-3">
        <RainForecast
          rainData={weather.rainInTheHour}
          onOpenRadar={onOpenRadar}
        />
        <VigilanceCard
          vigilance={weather.vigilance}
          uvIndex={activeUvIndex}
        />
      </div>

      {/* 2. PRÉVISIONS SUR 7 JOURS (avec heure par heure au clic sur chaque jour) */}
      <div className="lg:col-start-2 lg:row-start-1 lg:row-span-6">
      <DailyForecast
        dailyData={weather.daily}
        cityName={currentCommune.nom}
        selectedDayIndex={selectedDayIndex}
        onSelectDay={setSelectedDayIndex}
        latitude={weather.latitude}
        longitude={weather.longitude}
      />
      </div>

      {/* 3. AIR & POLLENS (remonté automatiquement uniquement si air dégradé ou pollens actifs) */}
      {airQuality && airNeedsAttention && <AirQualityCard data={airQuality} />}

      {/* 4. SECTION DÉPLIABLE : DÉTAILS ATMOSPHÉRIQUES, NORMALES & ÉPHÉMÉRIDE */}
      <button
        type="button"
        onClick={toggleDetails}
        aria-expanded={detailsOpen}
        className="card w-full flex items-center justify-between gap-2 cursor-pointer hover:bg-white/10 active:scale-[0.99] transition-all text-left select-none"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <SlidersHorizontal className="w-4 h-4 text-sky-300 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-white">Plus de détails</p>
            <p className="text-[11px] text-white/80 truncate tabular-figures">
              {weather.current.windSpeed !== undefined ? `${Math.round(weather.current.windSpeed)} km/h` : '—'}
              {weather.current.pressure !== undefined ? ` · ${Math.round(weather.current.pressure)} hPa` : ''}
              {` · ${moon.emoji}`}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-white/80 shrink-0 transition-transform duration-200 ${detailsOpen ? 'rotate-180 text-sky-300' : ''}`}
        />
      </button>

      <AnimatePresence initial={false}>
        {detailsOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.24, ease: 'easeOut' }}
            className="overflow-hidden -mx-3 px-3 pb-1 space-y-3.5"
          >
            {/* MÉTRIQUES ATMOSPHÉRIQUES (Vent, Ressenti, Pression, UV, Visibilité...) */}
            <Suspense fallback={<div className="card h-32 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-white/40" /></div>}>
              <WeatherStats
                current={weather.current}
                uvIndex={activeUvIndex}
              />
            </Suspense>

            {/* QUALITÉ DE L'AIR & POLLENS (si non affichée au-dessus) */}
            {airQuality && !airNeedsAttention && <AirQualityCard data={airQuality} />}

            {/* NORMALES DE SAISON */}
            <ClimateComparison
              latitude={weather.latitude}
              longitude={weather.longitude}
              elevation={weather.elevation}
              currentMin={weather.daily[0]?.tempMin ?? Math.round(weather.current.temperature - 4)}
              currentMax={weather.daily[0]?.tempMax ?? Math.round(weather.current.temperature + 4)}
            />

            {/* CARTE UNIFIÉE : ÉPHÉMÉRIDE, LUMIÈRE DU JOUR & CYCLE LUNAIRE */}
            <div
              id="daylight-ephemeris-card"
              className="card space-y-3.5 select-none"
            >
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-white/90 flex flex-wrap items-center gap-1.5">
                    <span className="capitalize font-semibold">
                      {selectedDayIndex === 0 ? (frenchDate || "Aujourd'hui") : selectedDay?.date}
                    </span>
                    {saintDuJour && selectedDayIndex === 0 && (
                      <>
                        <span className="text-white/40">•</span>
                        <span className="text-white/80 font-display italic text-sm">
                          {saintDuJour}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="text-[11px] text-white/80 mt-1 flex items-center gap-2">
                    <span className="flex items-center gap-1 tabular-figures">
                      <Clock className="w-3 h-3 text-white/80" />
                      {currentTime || '00:00'}
                    </span>
                  </div>
                </div>

                {/* Actions rapides : Favori & Partage (aussi en haut de l'écran) */}
                <div className="flex items-center gap-1.5 shrink-0" data-html2canvas-ignore="true">
                  <button
                    onClick={() => toggleFavorite(currentCommune)}
                    aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                    className="icon-btn"
                    title={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                  >
                    <Star className={`w-4 h-4 ${isFavorite ? 'text-amber-300 fill-amber-300' : 'text-white/80'}`} />
                  </button>
                  <button
                    onClick={() => todayShare.openShare('today-weather-widget')}
                    aria-label="Partager la météo"
                    className="icon-btn"
                    title="Partager en image"
                  >
                    <Share2 className="w-4 h-4 text-white/85" />
                  </button>
                </div>
              </div>

              {/* Détail lumière du jour */}
              <div className="flex items-start gap-2 px-1">
                <div
                  className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                    daylight.isGaining ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-400/15 text-amber-300'
                  }`}
                >
                  {daylight.isGaining ? (
                    <TrendingUp className="w-3.5 h-3.5" />
                  ) : (
                    <TrendingDown className="w-3.5 h-3.5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p
                    className={`text-[12px] font-semibold tracking-tight tabular-figures ${
                      daylight.isGaining ? 'text-emerald-200/90' : 'text-amber-200/90'
                    }`}
                  >
                    {daylight.shortDeltaLabel}/j · {weeklySign}{daylight.weeklyDeltaMinutes} min / 7 j
                  </p>
                  <p className="text-[11px] text-white/80 mt-0.5 tabular-figures">
                    Matin {formatSignedMin(daylight.morningDeltaMinutes)} · Soir {formatSignedMin(daylight.eveningDeltaMinutes)}
                  </p>
                </div>
              </div>

              {/* Cycle lunaire intégré */}
              <button
                type="button"
                onClick={() => setShowMoonModal(true)}
                className="w-full pt-3 border-t border-white/10 flex items-center justify-between cursor-pointer hover:opacity-90 active:scale-[0.99] transition-all text-left"
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-xl filter drop-shadow-sm">{moon.emoji}</span>
                  <div>
                    <p className="kicker text-white/80">Cycle lunaire</p>
                    <p className="text-xs font-medium text-white">{moon.name}</p>
                  </div>
                </div>
                <span className="pill hover:bg-white/20">
                  Calendrier →
                </span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
