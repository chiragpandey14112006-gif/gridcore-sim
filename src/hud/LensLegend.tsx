import type { DataLensMode } from './types';

interface LensLegendProps {
  activeLens: DataLensMode;
}

const SWATCH_CONFIG: Record<
  Exclude<DataLensMode, 'STD'>,
  {
    title: string;
    stops: ReadonlyArray<{ color: string; label: string }>;
  }
> = {
  PWR: {
    title: 'POWER GRID (F2)',
    stops: [
      { color: '#10B981', label: '100% NOMINAL' },
      { color: '#F59E0B', label: 'DROOP / <99%' },
      { color: '#EF4444', label: 'OFFLINE / 0%' },
      { color: '#38BDF8', label: 'PYLON RADIUS' },
    ],
  },
  TEMP: {
    title: 'THERMAL C (F3)',
    stops: [
      { color: '#1E293B', label: '22 C AMBIENT' },
      { color: '#F59E0B', label: '60 C WARM' },
      { color: '#EF4444', label: '95+ C FAULT' },
    ],
  },
  FLOW: {
    title: 'LOGISTICS (F4)',
    stops: [
      { color: '#38BDF8', label: 'ACTIVE BELT' },
      { color: '#F59E0B', label: 'UNIT STALLED' },
      { color: '#EF4444', label: 'BELT JAMMED' },
    ],
  },
};

/** Compact 160px bottom-left discrete legend strip (zero gradients, hidden on STD). */
export function LensLegend({ activeLens }: LensLegendProps) {
  if (activeLens === 'STD') return null;
  const cfg = SWATCH_CONFIG[activeLens];

  return (
    <aside
      aria-label="Data Lens Legend"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed bottom-[10px] left-[10px] z-20 flex w-[160px] flex-col gap-1.5 rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 p-2"
    >
      <div className="border-b border-[#2A313C] pb-1 text-[10px] font-semibold tracking-[0.06em] text-[#E6EDF3] uppercase">
        {cfg.title}
      </div>
      <div className="flex flex-col gap-1">
        {cfg.stops.map((s) => (
          <div key={s.label} className="flex items-center gap-2">
            <span
              className="inline-block h-[8px] w-[14px] shrink-0 border border-[#2A313C]"
              style={{ backgroundColor: s.color }}
            />
            <span className="font-mono-tabular text-[9px] font-medium text-[#8B949E]">
              {s.label}
            </span>
          </div>
        ))}
      </div>
    </aside>
  );
}
