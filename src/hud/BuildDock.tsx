import { STRUCTURE_SPECS, type BuildTool, type StructureType } from '../sim/types';
import type { HoverPlacementStatus } from './types';

interface BuildDockProps {
  activeTool: BuildTool;
  hoverStatus: HoverPlacementStatus | null;
  onSelectTool: (tool: BuildTool) => void;
}

const SLOTS: ReadonlyArray<{
  id: StructureType;
  keyBadge: string;
  shortLabel: string;
  accent: string;
}> = [
  { id: 'EXTRACTOR', keyBadge: '1', shortLabel: 'EXTRACT', accent: '#F59E0B' },
  { id: 'CONVEYOR', keyBadge: '2', shortLabel: 'BELT', accent: '#8B949E' },
  { id: 'REFINERY', keyBadge: '3', shortLabel: 'REFINE', accent: '#F59E0B' },
  { id: 'REACTOR', keyBadge: '4', shortLabel: 'REACTOR', accent: '#F59E0B' },
  { id: 'COOLER', keyBadge: '5', shortLabel: 'COOLER', accent: '#38BDF8' },
  { id: 'SUBSTATION', keyBadge: '6', shortLabel: 'PYLON', accent: '#38BDF8' },
];

function SchematicIcon({ tool }: { tool: StructureType | 'REMOVE' }) {
  switch (tool) {
    case 'EXTRACTOR':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
          <rect x="2.5" y="10.5" width="11" height="3" />
          <path d="M4.5 10.5V4H11.5V10.5" />
          <path d="M8 4.5V10.5M6.2 7H9.8M6.8 8.8H9.2" />
        </svg>
      );
    case 'CONVEYOR':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
          <rect x="2" y="5" width="12" height="6" />
          <path d="M5.5 6.5L7.5 8L5.5 9.5" />
          <path d="M9.5 6.5L11.5 8L9.5 9.5" />
        </svg>
      );
    case 'REFINERY':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
          <rect x="2.5" y="9" width="11" height="4.5" />
          <rect x="4" y="3" width="3" height="6" />
          <rect x="9" y="3" width="3" height="6" />
          <path d="M7 6H9" />
        </svg>
      );
    case 'REACTOR':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
          <polygon points="5,2.5 11,2.5 13.5,5 13.5,11 11,13.5 5,13.5 2.5,11 2.5,5" />
          <circle cx="8" cy="8" r="2.6" />
        </svg>
      );
    case 'COOLER':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
          <rect x="2.5" y="2.5" width="11" height="11" />
          <circle cx="8" cy="8" r="3.6" />
          <path d="M8 4.6V11.4M4.6 8H11.4" />
        </svg>
      );
    case 'SUBSTATION':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
          <path d="M8 2L4.5 13.5M8 2L11.5 13.5" />
          <path d="M4 5.5H12M5.5 9.5H10.5M3 13.5H13" />
        </svg>
      );
    case 'REMOVE':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
          <path d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5" />
        </svg>
      );
  }
}

export function BuildDock({ activeTool, hoverStatus, onSelectTool }: BuildDockProps) {
  const isPlacing = activeTool !== 'SELECT';
  const isRemove = activeTool === 'REMOVE';
  const showBlocked = isPlacing && hoverStatus && !hoverStatus.valid && hoverStatus.reason.length > 0;

  return (
    <div
      aria-label="Build Dock"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed bottom-[10px] left-1/2 z-20 -translate-x-1/2"
    >
      <nav className="relative flex h-[56px] items-center gap-1 rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 px-1.5">
        {SLOTS.map((slot) => {
          const spec = STRUCTURE_SPECS[slot.id];
          const active = activeTool === slot.id;
          return (
            <button
              key={slot.id}
              type="button"
              title={`${spec.label} ($${spec.buildCost})`}
              onClick={() => onSelectTool(active ? 'SELECT' : slot.id)}
              className={`relative flex h-[44px] w-[62px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[2px] border bg-transparent outline-none transition-colors ${
                active
                  ? 'border-[#F59E0B] bg-[#F59E0B]/10 text-[#E6EDF3]'
                  : 'border-[#2A313C] text-[#E6EDF3]/85 hover:border-[#4D5868] hover:text-[#E6EDF3]'
              }`}
            >
              <span className="font-mono-tabular absolute top-[2px] left-[3px] text-[9px] leading-none font-semibold text-[#A3AEB9]">
                {slot.keyBadge}
              </span>
              <span style={{ color: active ? slot.accent : undefined }}>
                <SchematicIcon tool={slot.id} />
              </span>
              <span className="text-[9px] leading-none font-semibold tracking-[0.04em] uppercase">
                {slot.shortLabel}
              </span>
              <span className="font-mono-tabular text-[9px] leading-none text-[#8B949E]">
                ${spec.buildCost}
              </span>
            </button>
          );
        })}

        <div className="mx-0.5 h-[34px] w-[1px] bg-[#2A313C]" />

        <button
          type="button"
          title="Demolish structure (50% refund) — X"
          onClick={() => onSelectTool(isRemove ? 'SELECT' : 'REMOVE')}
          className={`relative flex h-[44px] w-[62px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[2px] border bg-transparent outline-none transition-colors ${
            isRemove
              ? 'border-[#EF4444] bg-[#EF4444]/15 text-[#EF4444]'
              : 'border-[#2A313C] text-[#8B949E] hover:border-[#EF4444]/60 hover:text-[#EF4444]'
          }`}
        >
          <span className="font-mono-tabular absolute top-[2px] left-[3px] text-[9px] leading-none font-semibold text-[#A3AEB9]">
            X
          </span>
          <SchematicIcon tool="REMOVE" />
          <span className="text-[9px] leading-none font-semibold tracking-[0.04em] uppercase">
            REMOVE
          </span>
          <span className="font-mono-tabular text-[9px] leading-none text-[#8B949E]">
            +50%
          </span>
        </button>

        {isPlacing && (
          <div className="absolute bottom-[calc(100%+6px)] left-1/2 flex h-[24px] -translate-x-1/2 items-center gap-2.5 rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 px-2.5">
            <span className="font-mono-tabular text-[10px] font-medium whitespace-nowrap text-[#8B949E]">
              {isRemove
                ? 'CLICK: DEMOLISH (+50%) | ESC: CANCEL'
                : activeTool === 'CONVEYOR'
                  ? 'DRAG: PAINT BELTS | R: ROTATE | ESC: CANCEL'
                  : 'R: ROTATE | ESC: CANCEL'}
            </span>
            <span className="h-[10px] w-[1px] bg-[#2A313C]" />
            {isRemove ? (
              hoverStatus && hoverStatus.valid ? (
                <span className="font-mono-tabular text-[10px] font-semibold whitespace-nowrap text-[#EF4444] uppercase">
                  [{hoverStatus.x}, {hoverStatus.y}] REFUND +${hoverStatus.cost}
                </span>
              ) : (
                <span className="font-mono-tabular text-[10px] font-medium whitespace-nowrap text-[#8B949E] uppercase">
                  {hoverStatus ? hoverStatus.reason : 'SELECT STRUCTURE'}
                </span>
              )
            ) : showBlocked ? (
              <span className="font-mono-tabular text-[10px] font-semibold whitespace-nowrap text-[#EF4444] uppercase">
                {hoverStatus.reason}
              </span>
            ) : (
              <span className="font-mono-tabular text-[10px] font-medium whitespace-nowrap text-[#10B981] uppercase">
                {hoverStatus
                  ? `[${hoverStatus.x}, ${hoverStatus.y}] READY`
                  : 'SELECT TILE'}
              </span>
            )}
          </div>
        )}
      </nav>
    </div>
  );
}
