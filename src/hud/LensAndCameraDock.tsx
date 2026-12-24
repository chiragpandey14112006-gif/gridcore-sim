import type { DataLensMode } from './types';

interface LensAndCameraDockProps {
  activeLens: DataLensMode;
  lightingMood: 'DUSK' | 'DAY';
  onSelectLens: (lens: DataLensMode) => void;
  onToggleMood: () => void;
  onResetCamera: () => void;
}

const LENS_MODES: ReadonlyArray<{ id: DataLensMode; label: string }> = [
  { id: 'STD', label: 'STD' },
  { id: 'PWR', label: 'PWR' },
  { id: 'TEMP', label: 'TEMP' },
  { id: 'FLOW', label: 'FLOW' },
];

export function LensAndCameraDock({
  activeLens,
  lightingMood,
  onSelectLens,
  onToggleMood,
  onResetCamera,
}: LensAndCameraDockProps) {
  return (
    <aside
      aria-label="Data Lenses and Camera"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed right-[10px] bottom-[10px] z-20 flex w-[180px] flex-col gap-1 rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 p-1.5"
    >
      <div className="flex items-center justify-between gap-1 px-0.5">
        <span className="text-[10px] font-semibold tracking-[0.06em] text-[#8B949E] uppercase">
          LENS
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleMood}
            title="Toggle Golden-Hour Dusk / Daylight (L)"
            className="font-mono-tabular flex h-[18px] cursor-pointer items-center gap-1 rounded-[2px] border border-[#2A313C] bg-transparent px-1.5 text-[9px] font-semibold text-[#F59E0B] uppercase outline-none hover:border-[#F59E0B]"
          >
            {lightingMood === 'DUSK' ? 'DAY L' : 'DUSK L'}
          </button>
          <button
            type="button"
            onClick={onResetCamera}
            title="Reset camera view (F)"
            className="font-mono-tabular flex h-[18px] cursor-pointer items-center gap-1 rounded-[2px] border border-[#2A313C] bg-transparent px-1.5 text-[9px] font-semibold text-[#8B949E] uppercase outline-none hover:border-[#4D5868] hover:text-[#E6EDF3]"
          >
            RST F
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1">
        {LENS_MODES.map((mode) => {
          const active = activeLens === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              onClick={() => onSelectLens(mode.id)}
              className={`font-mono-tabular h-[24px] cursor-pointer rounded-[2px] border bg-transparent text-[10px] font-semibold outline-none transition-colors ${
                active
                  ? 'border-[#F59E0B] bg-[#F59E0B]/12 text-[#E6EDF3]'
                  : 'border-[#2A313C] text-[#8B949E] hover:border-[#4D5868] hover:text-[#E6EDF3]'
              }`}
            >
              {mode.label}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
