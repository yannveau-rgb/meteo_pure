import React from 'react';
import { getLocalClimatology } from '../utils/climatology';
import { Thermometer, Info } from 'lucide-react';
import InfoBadge from './ui/InfoBadge';

interface ClimateComparisonProps {
  latitude: number;
  longitude: number;
  currentMin: number;
  currentMax: number;
  elevation?: number;
}

function ClimateComparison({
  latitude,
  longitude,
  currentMin,
  currentMax,
  elevation
}: ClimateComparisonProps) {
  const stats = getLocalClimatology(latitude, longitude, currentMin, currentMax, elevation);

  // Styling based on season anomalies
  const statusConfig = {
    warmer: {
      color: "text-amber-300",
      badgeColor: "bg-red-500/20 text-red-200 border-red-500/35",
      label: "Plus chaud",
    },
    colder: {
      color: "text-sky-300",
      badgeColor: "bg-blue-500/20 text-blue-200 border-blue-500/35",
      label: "Plus froid",
    },
    normal: {
      color: "text-emerald-300",
      badgeColor: "bg-emerald-500/20 text-emerald-200 border-emerald-500/35",
      label: "De saison",
    }
  };

  const currentStatus = statusConfig[stats.seasonStatus];

  // Helper safely format signed numbers
  const formatDiff = (diff: number) => {
    return diff > 0 ? `+${diff.toFixed(1)}°` : `${diff.toFixed(1)}°`;
  };

  return (
    <div 
      id="climatology-comparison-card"
      className="card select-none text-white space-y-3"
    >
      {/* Card Header title + concise status pill + info popover */}
      <div className="flex justify-between items-center border-b border-white/10 pb-2.5 gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Thermometer className="w-4 h-4 text-sky-300 shrink-0" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-sky-200 truncate">
            Normales · {stats.monthName}
          </h2>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${currentStatus.badgeColor}`}>
            {currentStatus.label}
          </span>
          <InfoBadge
            label="Écart moyen face aux normales 1991-2020, estimées d'après les stations Météo-France les plus proches et corrigées de l'altitude. Précision : environ 1 °C."
            className="text-white/75 hover:text-white/90 inline-flex items-center p-0.5"
          >
            <Info className="w-3.5 h-3.5" />
          </InfoBadge>
        </div>
      </div>

      {/* Comparison Grid */}
      <div className="grid grid-cols-2 gap-3">
        {/* Box 1: Min */}
        <div className="tile flex flex-col justify-between">
          <span className="text-[11px] text-white/80 font-bold uppercase tracking-wider">Min</span>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-xl font-extrabold tabular-figures">{Math.round(currentMin * 10) / 10}°</span>
          </div>
          <div className="mt-1.5 pt-1.5 border-t border-white/5 flex justify-between items-center text-[11px] tabular-figures">
            <span className="text-white/80">Norm. {stats.normalMin}°</span>
            <span className={`font-bold ${stats.deviationMin > 1.2 ? 'text-rose-300' : stats.deviationMin < -1.2 ? 'text-sky-300' : 'text-emerald-300'}`}>
              {stats.deviationMin === 0 ? '±0°' : formatDiff(stats.deviationMin)}
            </span>
          </div>
        </div>

        {/* Box 2: Max */}
        <div className="tile flex flex-col justify-between">
          <span className="text-[11px] text-white/80 font-bold uppercase tracking-wider">Max</span>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-xl font-extrabold tabular-figures">{Math.round(currentMax * 10) / 10}°</span>
          </div>
          <div className="mt-1.5 pt-1.5 border-t border-white/5 flex justify-between items-center text-[11px] tabular-figures">
            <span className="text-white/80">Norm. {stats.normalMax}°</span>
            <span className={`font-bold ${stats.deviationMax > 1.2 ? 'text-rose-300' : stats.deviationMax < -1.2 ? 'text-sky-300' : 'text-emerald-300'}`}>
              {stats.deviationMax === 0 ? '±0°' : formatDiff(stats.deviationMax)}
            </span>
          </div>
        </div>
      </div>

      {/* Visual Slide Gauge Comparative Scale */}
      <div className="bg-slate-900/40 p-2.5 rounded-2xl border border-white/5 space-y-2">
        <div className="flex justify-between items-center text-[11px] text-white/75 uppercase font-extrabold">
          <span>Froid</span>
          <span className={currentStatus.color}>Normal</span>
          <span>Chaud</span>
        </div>

        {/* The slider gutter */}
        <div className="relative h-2 rounded-full bg-white/10 overflow-visible">
          {/* Historical normal range backdrop */}
          <div className="absolute left-[30%] right-[30%] h-full bg-emerald-400/25 rounded-full" />
          
          {/* Target pointer indicating deviation */}
          <div 
            className={`absolute w-3.5 h-3.5 rounded-full -top-0.5 -translate-x-1/2 flex items-center justify-center transition-all duration-700 shadow-md ${
              stats.seasonStatus === 'warmer' ? 'bg-amber-400 ring-2 ring-white' :
              stats.seasonStatus === 'colder' ? 'bg-sky-400 ring-2 ring-white' :
              'bg-emerald-400 ring-2 ring-white'
            }`}
            style={{ 
              left: `${Math.min(95, Math.max(5, 50 + ((stats.deviationMin + stats.deviationMax) / 2) * 8))}%` 
            }}
          >
            <div className="w-1.5 h-1.5 rounded-full bg-slate-900" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default React.memo(ClimateComparison);
