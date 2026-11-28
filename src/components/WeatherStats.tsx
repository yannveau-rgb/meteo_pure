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
  if (uv <= 2) return { label: 'Faible', color: 'text-green-300 bg-green-500/20 border-green-500/30' };
  if (uv <= 5) return { label: 'Modéré', color: 'text-amber-300 bg-amber-500/20 border-amber-500/30' };
  if (uv <= 7) return { label: 'Élevé', color: 'text-orange-300 bg-orange-500/20 border-orange-500/30' };
  if (uv <= 10) return { label: 'Très élevé', color: 'text-red-300 bg-red-500/20 border-red-500/30' };
  return { label: 'Extrême', color: 'text-fuchsia-300 bg-fuchsia-500/20 border-fuchsia-500/30' };
}

function WeatherStats({ current, uvIndex }: WeatherStatsProps) {
  const uvRisk = uvIndex !== undefined ? getUvRiskStyle(uvIndex) : null;

  // Calculate relative indicator representation
  const windPercentage = Math.min(95, Math.max(5, ((current.windSpeed ?? 0) / 50) * 100));

  return (
    <div
      id="weather-details-card"
      className="card space-y-3 select-none"
    >
      <div className="space-y-2.5">
        <div className="flex justify-between items-center text-[12px] font-semibold text-white/85">
          <span>
            Vent : {current.windSpeed !== undefined ? `${Math.round(current.windSpeed)} km/h` : 'indisponible'}
            {current.windGusts !== undefined && current.windGusts > (current.windSpeed ?? 0) + 5 && (
              <span className="text-white/55 font-normal"> (raf. {Math.round(current.windGusts)})</span>
            )}
          </span>
          <span>Ressenti : {Math.round(current.feelsLike)}°C</span>
        </div>

        {/* Glowing glassmorphic slider track with mercury bead */}
        <div className="relative w-full h-1 bg-white/20 rounded-full">
          <div
            className="absolute top-0 left-0 h-full bg-white/70 rounded-full"
            style={{ width: `${windPercentage}%` }}
          />
          <div
            className="absolute w-3.5 h-3.5 rounded-full slider-handle-mercury top-1/2 -translate-y-1/2"
            style={{ left: `calc(${windPercentage}% - 7px)` }}
          />
        </div>
      </div>

      {/* Minor parameters */}
      <div className="flex justify-between items-center text-[11px] font-semibold text-white/70 pt-0.5">
        <div className="flex items-center gap-1.5">
          <span>UV : {uvIndex ?? 'indisponible'}</span>
          {uvRisk && <span className={`pill !py-0 border ${uvRisk.color}`}>{uvRisk.label}</span>}
        </div>
        <div className="flex items-center gap-2">
          {current.windDirection !== undefined && (
            <span className="text-white/50">{getWindDir(current.windDirection)}</span>
          )}
          <span>Précip. : {current.precipitation.toFixed(1)} mm</span>
        </div>
      </div>

      {/* Extra precision fields */}
      {(current.pressure !== undefined || current.visibility !== undefined || current.cloudCover !== undefined) && (
        <div className="flex justify-between items-center text-[11px] text-white/55 pt-1 border-t border-white/10">
          {current.pressure !== undefined && (
            <span>{Math.round(current.pressure)} hPa</span>
          )}
          {current.cloudCover !== undefined && (
            <span>Nuages {current.cloudCover}%</span>
          )}
          {current.visibility !== undefined && (
            <span>Visib. {current.visibility >= 1000 ? `${(current.visibility / 1000).toFixed(1)} km` : `${current.visibility} m`}</span>
          )}
        </div>
      )}
    </div>
  );
}

export default React.memo(WeatherStats);
