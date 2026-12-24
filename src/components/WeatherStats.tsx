import React from 'react';
import { CurrentWeather, HourlyForecastItem, DailyForecastItem } from '../types';

interface WeatherStatsProps {
  current: CurrentWeather;
  uvIndex?: number;
  hourlyData?: HourlyForecastItem[];
  dailyData?: DailyForecastItem[];
}

function getWindDir(deg?: number): string {
  if (deg === undefined) return '';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return dirs[Math.round(deg / 45) % 8];
}

function getUvRiskStyle(uv: number): { label: string; color: string } {
  if (uv <= 2) return { label: 'Faible', color: 'text-green-300 bg-green-500/10 border-green-500/30' };
  if (uv <= 5) return { label: 'Modéré', color: 'text-amber-300 bg-amber-500/20 border-amber-500/30' };
  if (uv <= 7) return { label: 'Élevé', color: 'text-orange-300 bg-orange-500/20 border-orange-500/30' };
  if (uv <= 10) return { label: 'Très élevé', color: 'text-red-300 bg-red-500/20 border-red-500/30' };
  return { label: 'Extrême', color: 'text-fuchsia-300 bg-fuchsia-500/20 border-fuchsia-500/30' };
}

function WeatherStats({ current, uvIndex }: WeatherStatsProps) {
  const uvRisk = uvIndex !== undefined ? getUvRiskStyle(uvIndex) : null;
  const windDir = getWindDir(current.windDirection);
  const hasGusts =
    current.windGusts !== undefined &&
    current.windGusts > (current.windSpeed ?? 0) + 5;

  const visibilityValue =
    current.visibility !== undefined
      ? current.visibility >= 1000
        ? `${(current.visibility / 1000).toFixed(1)} km`
        : `${current.visibility} m`
      : null;

  return (
    <div
      id="weather-details-card"
      className="card select-none"
    >
      <div className="grid grid-cols-3 gap-2">
        <div className="tile !p-2.5 flex flex-col justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/75">Vent</span>
          <span className="text-sm font-bold text-white tabular-figures leading-tight">
            {current.windSpeed !== undefined ? `${Math.round(current.windSpeed)} km/h` : '—'}
          </span>
          {(hasGusts || windDir) && (
            <span className="text-[11px] text-white/80 tabular-figures leading-none">
              {hasGusts ? `Raf. ${Math.round(current.windGusts!)}` : ''}
              {hasGusts && windDir ? ' · ' : ''}
              {windDir}
            </span>
          )}
        </div>

        <div className="tile !p-2.5 flex flex-col justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/75">Ressenti</span>
          <span className="text-sm font-bold text-white tabular-figures leading-tight">
            {Math.round(current.feelsLike)}°
          </span>
        </div>

        <div className="tile !p-2.5 flex flex-col justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/75">UV</span>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-sm font-bold text-white tabular-figures leading-tight">
              {uvIndex ?? '—'}
            </span>
            {uvRisk && <span className={`pill !py-0 !px-1.5 !text-[11px] border ${uvRisk.color}`}>{uvRisk.label}</span>}
          </div>
        </div>

        <div className="tile !p-2.5 flex flex-col justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/75">Pluie (1 h)</span>
          <span className="text-sm font-bold text-white tabular-figures leading-tight">
            {current.precipitation !== undefined ? `${current.precipitation.toFixed(1)} mm` : '—'}
          </span>
        </div>

        <div className="tile !p-2.5 flex flex-col justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/75">Pression</span>
          <span className="text-sm font-bold text-white tabular-figures leading-tight">
            {current.pressure !== undefined ? `${Math.round(current.pressure)} hPa` : '—'}
          </span>
        </div>

        <div className="tile !p-2.5 flex flex-col justify-between gap-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/75">
            {visibilityValue ? 'Visibilité' : current.cloudCover !== undefined ? 'Nuages' : 'Visibilité'}
          </span>
          <span className="text-sm font-bold text-white tabular-figures leading-tight">
            {visibilityValue ?? (current.cloudCover !== undefined ? `${current.cloudCover}%` : '—')}
          </span>
        </div>
      </div>
    </div>
  );
}

export default React.memo(WeatherStats);
