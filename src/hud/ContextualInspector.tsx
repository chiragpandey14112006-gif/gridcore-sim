import { DIR_LABELS, type OperationalState, type SelectedStructureSnapshot } from './types';

interface ContextualInspectorProps {
  snapshot: SelectedStructureSnapshot | null;
  onTogglePower: (x: number, y: number, enabled: boolean) => void;
  onRotate: (x: number, y: number) => void;
  onDemolish: (x: number, y: number) => void;
  onClose: () => void;
}

const STATE_COLOR: Record<OperationalState, string> = {
  NOMINAL: '#10B981',
  BROWNOUT: '#F59E0B',
  OVERHEAT: '#EF4444',
  STALLED: '#F59E0B',
  DISABLED: '#8B949E',
};

export function ContextualInspector({
  snapshot,
  onTogglePower,
  onRotate,
  onDemolish,
  onClose,
}: ContextualInspectorProps) {
  if (!snapshot) return null;

  const badgeColor = STATE_COLOR[snapshot.state];
  const tempColor =
    snapshot.temperatureC > 105
      ? '#EF4444'
      : snapshot.temperatureC > 85
        ? '#F59E0B'
        : '#E6EDF3';

  return (
    <aside
      aria-label="Structure Inspector"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className="fixed top-1/2 right-[10px] z-20 flex w-[272px] -translate-y-1/2 flex-col gap-2.5 rounded-[2px] border border-[#2A313C] bg-[#0D1015]/88 p-3"
    >
      {/* Header */}
      <div className="flex items-start justify-between border-b border-[#2A313C] pb-2">
        <div className="flex flex-col gap-0.5">
          <span className="text-[12px] font-semibold tracking-[0.04em] text-[#E6EDF3] uppercase">
            {snapshot.label}
          </span>
          <span className="font-mono-tabular text-[10px] text-[#8B949E]">
            [{snapshot.x}, {snapshot.y}] · DIR {DIR_LABELS[snapshot.direction]} · ID #{snapshot.id}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close Inspector (Esc)"
          className="font-mono-tabular flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-[2px] border border-[#2A313C] bg-transparent text-[10px] text-[#8B949E] hover:border-[#4D5868] hover:text-[#E6EDF3]"
        >
          X
        </button>
      </div>

      {/* Status Row */}
      <div className="flex items-center justify-between">
        <span
          className="font-mono-tabular inline-flex h-[20px] items-center gap-1.5 rounded-[2px] border px-1.5 text-[10px] font-semibold uppercase"
          style={{ borderColor: badgeColor, color: badgeColor }}
        >
          <span className="inline-block h-[5px] w-[5px]" style={{ backgroundColor: badgeColor }} />
          {snapshot.state}
        </span>
        <span className="font-mono-tabular text-[10px] text-[#8B949E] uppercase">
          {snapshot.connected ? 'GRID LINKED' : 'ISOLATED'}
        </span>
      </div>

      {/* Telemetry Grid */}
      <div className="grid grid-cols-2 gap-1.5">
        <div className="flex flex-col gap-0.5 rounded-[2px] border border-[#2A313C] bg-[#161A20]/70 px-2 py-1.5">
          <span className="text-[9px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            {snapshot.isGenerator ? 'OUTPUT' : 'POWER DRAW'}
          </span>
          <span
            className="font-mono-tabular text-[12px] font-semibold"
            style={{ color: snapshot.isGenerator ? '#F59E0B' : '#E6EDF3' }}
          >
            {snapshot.isGenerator ? '+' : '-'}
            {snapshot.powerMW.toFixed(1)} MW
          </span>
        </div>

        <div className="flex flex-col gap-0.5 rounded-[2px] border border-[#2A313C] bg-[#161A20]/70 px-2 py-1.5">
          <span className="text-[9px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            LOCAL TEMP
          </span>
          <span
            className="font-mono-tabular text-[12px] font-semibold"
            style={{ color: tempColor }}
          >
            {snapshot.temperatureC.toFixed(1)} C
          </span>
        </div>

        <div className="flex flex-col gap-0.5 rounded-[2px] border border-[#2A313C] bg-[#161A20]/70 px-2 py-1.5">
          <span className="text-[9px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
            EFFICIENCY
          </span>
          <span className="font-mono-tabular text-[12px] font-semibold text-[#38BDF8]">
            {snapshot.efficiencyPct}%
          </span>
        </div>

        {snapshot.type === 'SUBSTATION' ? (
          <div className="flex flex-col gap-0.5 rounded-[2px] border border-[#2A313C] bg-[#161A20]/70 px-2 py-1.5">
            <span className="text-[9px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
              RADIUS
            </span>
            <span className="font-mono-tabular text-[12px] font-semibold text-[#E6EDF3]">
              5 TILES
            </span>
          </div>
        ) : snapshot.type === 'COOLER' ? (
          <div className="flex flex-col gap-0.5 rounded-[2px] border border-[#2A313C] bg-[#161A20]/70 px-2 py-1.5">
            <span className="text-[9px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
              COOLING
            </span>
            <span className="font-mono-tabular text-[12px] font-semibold text-[#38BDF8]">
              -2.6 C/tick
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5 rounded-[2px] border border-[#2A313C] bg-[#161A20]/70 px-2 py-1.5">
            <span className="text-[9px] font-medium tracking-[0.06em] text-[#8B949E] uppercase">
              PRODUCED
            </span>
            <span className="font-mono-tabular text-[12px] font-semibold text-[#E6EDF3]">
              {snapshot.totalProduced}
            </span>
          </div>
        )}
      </div>

      {/* Buffers / Fuel bars */}
      {(snapshot.inputCap > 0 || snapshot.outputCap > 0 || snapshot.fuelPct !== null) && (
        <div className="flex flex-col gap-1.5 border-t border-[#2A313C] pt-2">
          {snapshot.inputCap > 0 && (
            <div className="flex items-center justify-between text-[10px]">
              <span className="tracking-[0.05em] text-[#8B949E] uppercase">INPUT BUFFER</span>
              <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                {snapshot.inputCount} / {snapshot.inputCap}
              </span>
            </div>
          )}
          {snapshot.outputCap > 0 && (
            <div className="flex items-center justify-between text-[10px]">
              <span className="tracking-[0.05em] text-[#8B949E] uppercase">OUTPUT BUFFER</span>
              <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                {snapshot.outputCount} / {snapshot.outputCap}
              </span>
            </div>
          )}
          {snapshot.fuelPct !== null && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="tracking-[0.05em] text-[#8B949E] uppercase">ACTIVE FUEL ROD</span>
                <span className="font-mono-tabular font-semibold text-[#F59E0B]">
                  {snapshot.fuelPct}%
                </span>
              </div>
              <div className="h-[4px] w-full bg-[#222831]">
                <div
                  className="h-full bg-[#F59E0B]"
                  style={{ width: `${snapshot.fuelPct}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Action Footer */}
      <div className="flex gap-1 border-t border-[#2A313C] pt-2">
        <button
          type="button"
          onClick={() => onTogglePower(snapshot.x, snapshot.y, !snapshot.enabled)}
          className={`flex-1 cursor-pointer rounded-[2px] border px-2 py-1.5 text-[10px] font-semibold tracking-[0.04em] uppercase ${
            snapshot.enabled
              ? 'border-[#2A313C] bg-transparent text-[#E6EDF3] hover:border-[#F59E0B]'
              : 'border-[#10B981] bg-[#10B981]/12 text-[#10B981]'
          }`}
        >
          {snapshot.enabled ? 'POWER OFF' : 'POWER ON'}
        </button>
        <button
          type="button"
          onClick={() => onRotate(snapshot.x, snapshot.y)}
          title="Rotate (R)"
          className="cursor-pointer rounded-[2px] border border-[#2A313C] bg-transparent px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.04em] text-[#E6EDF3] uppercase hover:border-[#4D5868]"
        >
          ROTATE
        </button>
        <button
          type="button"
          onClick={() => onDemolish(snapshot.x, snapshot.y)}
          title="Demolish (50% refund)"
          className="cursor-pointer rounded-[2px] border border-[#EF4444]/60 bg-transparent px-2 py-1.5 text-[10px] font-semibold tracking-[0.04em] text-[#EF4444] uppercase hover:bg-[#EF4444]/15"
        >
          DEL
        </button>
      </div>
    </aside>
  );
}
