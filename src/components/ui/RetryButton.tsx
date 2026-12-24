import { RotateCw } from 'lucide-react';

/** « Réessayer » : même action et même apparence partout où un chargement échoue. */
export default function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/20 hover:bg-white/30 border border-white/30 text-white text-[13px] font-bold active:scale-95 transition cursor-pointer"
    >
      <RotateCw className="w-4 h-4" />
      Réessayer
    </button>
  );
}
