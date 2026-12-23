import type { SimAlert, SpeedMultiplier } from '../sim/types';

interface SimClockBarProps {
  tick: number;
  speed: SpeedMultiplier;
  alerts: readonly SimAlert[];
  saveStatus: string | null;
  soundEnabled: boolean;
  showHelp: boolean;
  onSetSpeed: (speed: SpeedMultiplier) => void;
  onCycleAlert: () => void;
  onSaveLocal: () => void;
  onExportJson: () => void;
  onImportJson: () => void;
  onResetSector: () => void;
  onToggleSound: () => void;
  onToggleHelp: () => void;
}

const SPEED_STEPS: ReadonlyArray<{ value: SpeedMultiplier; label: string; hint: string }> = [
  { value: 0, label: 'PAUSE', hint: 'Pause / Resume (Space)' },
  { value: 1, label: '1X', hint: 'Normal speed (Shift+1)' },
  { value: 2, label: '2X', hint: 'Double speed (Shift+2)' },
  { value: 5, label: '5X', hint: 'Fast speed (Shift+3)' },
];

const HOTKEY_ROWS: ReadonlyArray<readonly [string, string]> = [
  ['WASD / ARROWS', 'Pan camera'],
  ['Q / E', 'Snap yaw 90 deg'],
  ['SCROLL', 'Zoom to cursor'],
  ['R-DRAG / M-DRAG', 'Orbit / Pan'],
  ['F', 'Reset camera'],
  ['SPACE', 'Pause / Resume'],
  ['SHIFT + 1 / 2 / 3', 'Speed 1X / 2X / 5X'],
  ['1 - 6', 'Select build structure'],
  ['R', 'Rotate preview / unit'],
  ['X', 'Demolish (+50%)'],
  ['V / F1 - F4', 'Cycle / set Data-Lens'],
  ['ESC / R-CLICK', 'Cancel / Close panel'],
];

export function SimClockBar({
  tick,
  speed,
  alerts,
  saveStatus,
  soundEnabled,
  showHelp,
  onSetSpeed,
  onCycleAlert,
  onSaveLocal,
  onExportJson,
  onImportJson,
  onResetSector,
  onToggleSound,
  onToggleHelp,
}: SimClockBarProps) {
  const hasFault = alerts.some((a) => a.severity === 'FAULT');

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed top-[10px] right-[10px] z-20 flex flex-col items-end gap-1.5"
    >
      <div
        aria-label="Simulation Clock"
        className="flex h-[36px] items-center gap-1 rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 px-1.5"
      >
        <div className="flex h-full items-center gap-0.5">
          {SPEED_STEPS.map((btn) => {
            const active = speed === btn.value;
            return (
              <button
                key={btn.value}
                type="button"
                title={btn.hint}
                onClick={() => onSetSpeed(btn.value)}
                className={`font-mono-tabular relative flex h-[28px] cursor-pointer items-center justify-center rounded-[2px] border-0 border-b-2 bg-transparent px-1.5 text-[10px] font-semibold tracking-[0.04em] outline-none transition-colors ${
                  active
                    ? 'border-[#F59E0B] text-[#E6EDF3]'
                    : 'border-transparent text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {btn.value === 0 ? (
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                    {speed === 0 ? (
                      <polygon points="2,1 9,5 2,9" stroke="currentColor" strokeWidth="1.2" />
                    ) : (
                      <>
                        <rect x="2" y="1.5" width="2" height="7" stroke="currentColor" strokeWidth="1.2" />
                        <rect x="6" y="1.5" width="2" height="7" stroke="currentColor" strokeWidth="1.2" />
                      </>
                    )}
                  </svg>
                ) : (
                  btn.label
                )}
              </button>
            );
          })}
        </div>

        <div className="h-[18px] w-[1px] bg-[#2A313C]" />

        <div className="flex items-baseline gap-1 px-1">
          <span className="text-[10px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            TICK
          </span>
          <span className="font-mono-tabular min-w-[44px] text-right text-[11px] font-medium text-[#E6EDF3]">
            {String(tick).padStart(6, '0')}
          </span>
        </div>

        <div className="h-[18px] w-[1px] bg-[#2A313C]" />

        {/* Compact Save / Export / Import / Reset / Sound / Help controls */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="Save grid to localStorage"
            aria-label="Save local"
            onClick={onSaveLocal}
            className="flex h-[24px] w-[22px] cursor-pointer items-center justify-center rounded-[2px] border border-transparent bg-transparent text-[#8B949E] outline-none hover:border-[#2A313C] hover:text-[#E6EDF3]"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
              <path d="M2 2H8.5L10 3.5V10H2V2Z" />
              <rect x="4" y="2" width="3.5" height="2.5" />
              <rect x="3.5" y="6.5" width="5" height="3.5" />
            </svg>
          </button>
          <button
            type="button"
            title="Export blueprint .json"
            aria-label="Export JSON"
            onClick={onExportJson}
            className="flex h-[24px] w-[22px] cursor-pointer items-center justify-center rounded-[2px] border border-transparent bg-transparent text-[#8B949E] outline-none hover:border-[#2A313C] hover:text-[#E6EDF3]"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
              <path d="M6 2V8M6 8L3.5 5.5M6 8L8.5 5.5" />
              <path d="M2 9.5H10" />
            </svg>
          </button>
          <button
            type="button"
            title="Import blueprint .json"
            aria-label="Import JSON"
            onClick={onImportJson}
            className="flex h-[24px] w-[22px] cursor-pointer items-center justify-center rounded-[2px] border border-transparent bg-transparent text-[#8B949E] outline-none hover:border-[#2A313C] hover:text-[#E6EDF3]"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
              <path d="M6 8V2M6 2L3.5 4.5M6 2L8.5 4.5" />
              <path d="M2 9.5H10" />
            </svg>
          </button>
          <button
            type="button"
            title="Reset Starter Sector"
            aria-label="Reset Starter Sector"
            onClick={onResetSector}
            className="flex h-[24px] w-[22px] cursor-pointer items-center justify-center rounded-[2px] border border-transparent bg-transparent text-[#8B949E] outline-none hover:border-[#EF4444]/60 hover:text-[#EF4444]"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
              <path d="M9.5 6A3.5 3.5 0 1 1 8.4 3.4" />
              <path d="M9.5 2V4.2H7.3" />
            </svg>
          </button>
          <button
            type="button"
            title={soundEnabled ? 'Mute procedural audio' : 'Enable procedural audio'}
            aria-label="Toggle audio"
            onClick={onToggleSound}
            className={`flex h-[24px] w-[22px] cursor-pointer items-center justify-center rounded-[2px] border bg-transparent outline-none ${
              soundEnabled
                ? 'border-[#38BDF8] text-[#38BDF8]'
                : 'border-transparent text-[#8B949E] hover:border-[#2A313C] hover:text-[#E6EDF3]'
            }`}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
              <polygon points="2,4.5 4.2,4.5 6.8,2.5 6.8,9.5 4.2,7.5 2,7.5" />
              {soundEnabled ? (
                <path d="M8.5 4.2C9.3 5 9.3 7 8.5 7.8" />
              ) : (
                <path d="M8.4 4.4L10.6 7.6M10.6 4.4L8.4 7.6" />
              )}
            </svg>
          </button>
          <button
            type="button"
            title="Toggle hotkey cheat-sheet (?)"
            aria-label="Toggle hotkeys"
            onClick={onToggleHelp}
            className={`font-mono-tabular flex h-[24px] w-[22px] cursor-pointer items-center justify-center rounded-[2px] border bg-transparent text-[11px] font-semibold outline-none ${
              showHelp
                ? 'border-[#F59E0B] text-[#F59E0B]'
                : 'border-transparent text-[#8B949E] hover:border-[#2A313C] hover:text-[#E6EDF3]'
            }`}
          >
            ?
          </button>
        </div>

        {alerts.length > 0 && (
          <button
            type="button"
            onClick={onCycleAlert}
            title={alerts[0].message}
            className={`font-mono-tabular flex h-[24px] cursor-pointer items-center gap-1 rounded-[2px] border px-1.5 text-[10px] font-semibold uppercase outline-none ${
              hasFault
                ? 'border-[#EF4444] bg-[#EF4444]/15 text-[#EF4444]'
                : 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]'
            }`}
          >
            <span
              className="inline-block h-[5px] w-[5px]"
              style={{ backgroundColor: hasFault ? '#EF4444' : '#F59E0B' }}
            />
            {alerts.length} {alerts.length === 1 ? 'ALT' : 'ALTS'}
          </button>
        )}
      </div>

      {saveStatus && (
        <div className="font-mono-tabular rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 px-2 py-0.5 text-[9px] font-semibold text-[#10B981] uppercase">
          {saveStatus}
        </div>
      )}

      {showHelp && (
        <div
          aria-label="Hotkey Cheat Sheet"
          className="flex w-[240px] flex-col gap-1 rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 p-2.5"
        >
          <div className="flex items-center justify-between border-b border-[#2A313C] pb-1">
            <span className="text-[10px] font-semibold tracking-[0.06em] text-[#E6EDF3] uppercase">
              CONTROLS
            </span>
            <button
              type="button"
              onClick={onToggleHelp}
              className="font-mono-tabular cursor-pointer border-0 bg-transparent text-[9px] text-[#8B949E] hover:text-[#E6EDF3]"
            >
              ESC
            </button>
          </div>
          {HOTKEY_ROWS.map(([key, desc]) => (
            <div key={key} className="flex items-center justify-between gap-2 text-[10px]">
              <span className="font-mono-tabular font-semibold text-[#F59E0B]">{key}</span>
              <span className="text-[#8B949E]">{desc}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
