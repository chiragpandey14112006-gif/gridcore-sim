import { TICK_HZ, type SimTelemetry } from '../sim/types';

interface TopTelemetryBarProps {
  telemetry: SimTelemetry;
  onResetBreaker: () => void;
}

function fmtSec(ticks: number): string {
  const s = Math.floor(ticks / TICK_HZ);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function TopTelemetryBar({ telemetry, onResetBreaker }: TopTelemetryBarProps) {
  const loadPct =
    telemetry.totalSupplyMW > 0
      ? (telemetry.totalDemandMW / telemetry.totalSupplyMW) * 100
      : telemetry.totalDemandMW > 0
        ? 100
        : 0;

  const pwrColor =
    telemetry.blackout || telemetry.brownout || loadPct > 100
      ? '#EF4444'
      : loadPct >= 90
        ? '#F59E0B'
        : '#E6EDF3';

  const freqColor =
    telemetry.gridFrequencyHz < 49.0
      ? '#EF4444'
      : telemetry.gridFrequencyHz < 49.85
        ? '#F59E0B'
        : '#10B981';

  const c = telemetry.contract;
  const pct = Math.min(100, Math.round((c.stableTicks / Math.max(1, c.requiredStableTicks)) * 100));

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed top-[10px] left-[10px] z-20 flex flex-col items-start gap-1.5"
    >
      <header
        aria-label="Macro Telemetry"
        className="flex h-[36px] items-center rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 px-2"
      >
        <div className="flex items-center gap-1.5 border-r border-[#2A313C] pr-2.5">
          <span className="inline-block h-[6px] w-[6px] bg-[#F59E0B]" />
          <span className="text-[11px] font-semibold tracking-[0.08em] text-[#E6EDF3] uppercase">
            GRIDCORE
          </span>
        </div>

        <div className="flex items-baseline gap-1.5 border-r border-[#2A313C] px-2.5">
          <span className="text-[10px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            PWR
          </span>
          <span
            className="font-mono-tabular min-w-[102px] text-right text-[12px] font-medium"
            style={{ color: pwrColor }}
          >
            {telemetry.totalSupplyMW.toFixed(1)}/{telemetry.totalDemandMW.toFixed(1)} MW
          </span>
        </div>

        <div className="flex items-baseline gap-1.5 border-r border-[#2A313C] px-2.5">
          <span className="text-[10px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            FREQ
          </span>
          <span
            className="font-mono-tabular min-w-[64px] text-right text-[12px] font-medium"
            style={{ color: freqColor }}
          >
            {telemetry.gridFrequencyHz.toFixed(2)} Hz
          </span>
        </div>

        <div className="flex items-baseline gap-1.5 border-r border-[#2A313C] px-2.5">
          <span className="text-[10px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            FLOW
          </span>
          <span className="font-mono-tabular min-w-[76px] text-right text-[12px] font-medium text-[#38BDF8]">
            {telemetry.refinedThroughputPerMin.toFixed(1)} /min
          </span>
        </div>

        <div className="flex items-baseline gap-1.5 pl-2.5 pr-1">
          <span className="text-[10px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            CREDITS
          </span>
          <span className="font-mono-tabular min-w-[54px] text-right text-[12px] font-medium text-[#E6EDF3]">
            ${Math.round(telemetry.credits).toLocaleString('en-US')}
          </span>
        </div>
      </header>

      {/* Compact Regional Contract Objective Strip (or Blackout Recovery Banner) */}
      {telemetry.blackout ? (
        <div className="flex h-[26px] items-center gap-2.5 rounded-[2px] border border-[#EF4444] bg-[#0D1015]/88 px-2.5">
          <span className="inline-block h-[6px] w-[6px] bg-[#EF4444]" />
          <span className="font-mono-tabular text-[10px] font-semibold text-[#EF4444] uppercase">
            BLACKOUT TRIPPED — SHED LOAD &amp; RESET
          </span>
          <button
            type="button"
            onClick={onResetBreaker}
            className="font-mono-tabular h-[18px] cursor-pointer rounded-[2px] border border-[#EF4444] bg-[#EF4444]/15 px-1.5 text-[9px] font-semibold text-[#E6EDF3] uppercase hover:bg-[#EF4444]/30"
          >
            RESET BREAKER
          </button>
        </div>
      ) : (
        <div className="relative flex h-[24px] items-center gap-2 overflow-hidden rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 px-2">
          <span className="font-mono-tabular text-[9px] font-semibold tracking-[0.05em] text-[#F59E0B] uppercase">
            T{c.tier}
          </span>
          <span className="text-[9px] font-medium tracking-[0.04em] text-[#8B949E] uppercase">
            {c.label}
          </span>
          <span className="h-[10px] w-[1px] bg-[#2A313C]" />
          <span className="font-mono-tabular text-[10px] font-medium text-[#E6EDF3]">
            EXPORT {c.targetMW} MW
          </span>
          <span className="h-[10px] w-[1px] bg-[#2A313C]" />
          <span
            className="font-mono-tabular text-[10px] font-medium"
            style={{ color: c.delivering ? '#10B981' : '#F59E0B' }}
          >
            {fmtSec(c.stableTicks)}/{fmtSec(c.requiredStableTicks)}
          </span>
          <span className="font-mono-tabular text-[9px] text-[#8B949E]">
            +{c.rewardCreditsPerSec}/S
          </span>
          {/* 2px bottom contract progress hairline (solid amber, zero gradient) */}
          <div className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#222831]">
            <div
              className="h-full"
              style={{
                width: `${pct}%`,
                backgroundColor: c.delivering ? '#F59E0B' : '#EF4444',
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
