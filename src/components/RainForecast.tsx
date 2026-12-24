import { useState } from 'react';
import { RainInTheHour } from '../types';
import { motion } from 'motion/react';
import { Radar } from 'lucide-react';

interface RainForecastProps {
  rainData: RainInTheHour[];
  /** Ouvre le radar (onglet Carte). */
  onOpenRadar?: () => void;
}

const INTENSITY_LABELS: Record<RainInTheHour['intensity'], string> = {
  heavy: 'Forte pluie',
  moderate: 'Pluie modérée',
  light: 'Pluie faible',
  none: 'Sec',
};

const RANK: Record<RainInTheHour['intensity'], number> = { none: 0, light: 1, moderate: 2, heavy: 3 };

const whenLabel = (minutes: number) => (minutes === 0 ? 'Maintenant' : `Dans ${minutes} min`);

export default function RainForecast({ rainData, onOpenRadar }: RainForecastProps) {
  const [selected, setSelected] = useState<number | null>(null);

  const unavailable = rainData.length === 0;
  const firstWet = rainData.find((s) => s.intensity !== 'none');
  const strongest = rainData.reduce<RainInTheHour['intensity']>(
    (acc, s) => (RANK[s.intensity] > RANK[acc] ? s.intensity : acc), 'none'
  );
  // The quarter-hours known may stop short of a full hour (hors ligne): do not
  // promise 60 dry minutes on 20 minutes of data.
  const covered = unavailable ? 0 : Math.min(60, rainData[rainData.length - 1].minutes + 15);

  const headline = unavailable ? 'Indisponible'
    : !firstWet ? 'Pas de pluie'
    : firstWet.minutes === 0 ? INTENSITY_LABELS[firstWet.intensity]
    : `Pluie dans ${firstWet.minutes} min`;
  const detail = unavailable ? 'Aucune donnée à cette heure'
    : !firstWet ? `pour les ${covered} prochaines minutes`
    : firstWet.minutes === 0
      ? (RANK[strongest] > RANK[firstWet.intensity] ? 'puis plus forte dans l\'heure' : 'en ce moment')
      : INTENSITY_LABELS[strongest].toLowerCase();

  const active = selected !== null ? rainData[selected] : undefined;

  return (
    <section
      id="rain-forecast-widget"
      aria-label="Pluie dans l'heure"
      className="card flex flex-col justify-between min-h-40 gap-2"
    >
      <div className="flex justify-between items-center gap-1 select-none">
        <span className="kicker whitespace-nowrap !tracking-[0.06em]">Pluie · 1 h</span>
        {onOpenRadar && (
          <button type="button" onClick={onOpenRadar} className="icon-btn icon-btn--sm -my-1 -mr-1" aria-label="Voir le radar de pluie">
            <Radar className="w-4 h-4" />
          </button>
        )}
      </div>

      <div aria-live="polite">
        <p className="text-[15px] font-bold text-white leading-tight">
          {active ? INTENSITY_LABELS[active.intensity] : headline}
        </p>
        <p className="text-[11px] text-white/75 leading-snug mt-0.5">
          {active ? whenLabel(active.minutes) : detail}
        </p>
      </div>

      {!unavailable && (
        <div className="select-none">
          <div className="flex items-end gap-0.5 h-12 border-b border-white/25" onMouseLeave={() => setSelected(null)}>
            {rainData.map((slot, i) => (
              <button
                type="button"
                key={i}
                className="flex-1 h-full flex items-end justify-center cursor-pointer rounded-t-lg"
                aria-pressed={selected === i}
                aria-label={`${whenLabel(slot.minutes)} : ${INTENSITY_LABELS[slot.intensity]}`}
                onClick={() => setSelected(selected === i ? null : i)}
                onMouseEnter={() => setSelected(i)}
              >
                {slot.intensity !== 'none' && (
                  <motion.span
                    initial={{ height: 0 }}
                    animate={{ height: `${Math.max(16, slot.percentage)}%` }}
                    transition={{ duration: 0.5, delay: i * 0.04, ease: 'easeOut' }}
                    className={`block w-full max-w-5 rounded-t bg-sky-400 ${selected !== null && selected !== i ? 'opacity-50' : ''}`}
                  />
                )}
              </button>
            ))}
          </div>
          <div className="flex justify-between text-[11px] text-white/75 mt-1 tabular-figures" aria-hidden="true">
            <span>Maint.</span>
            <span>+{covered} min</span>
          </div>
        </div>
      )}
    </section>
  );
}
