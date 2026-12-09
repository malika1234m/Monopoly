import { Building2, Crown, DollarSign, ShieldOff, X } from 'lucide-react';
import {
  BOARD_SPACES,
  COLOR_GROUPS,
  canBuildOnSpace,
  canMortgageSpace,
  canSellBuildingOnSpace,
  canUnmortgageSpace,
  getUnmortgageCost,
  type GameState,
} from '@monopoly/engine';
import { PROPERTY_THEMES } from '../lib/propertyThemes';

interface DeedInspectorProps {
  state: GameState;
  spaceIndex: number;
  myPlayerId?: string;
  onClose?: () => void;
  onAction: (action: Record<string, unknown>) => void;
}

export function DeedInspector({
  state,
  spaceIndex,
  myPlayerId,
  onClose,
  onAction,
}: DeedInspectorProps) {
  const space = BOARD_SPACES[spaceIndex];
  const prop = state.properties[spaceIndex];
  const owner = prop?.ownerId ? state.players.find((p) => p.id === prop.ownerId) : null;
  const group = space.colorGroup ? COLOR_GROUPS[space.colorGroup] : null;
  const theme = space.colorGroup ? PROPERTY_THEMES[space.colorGroup] : null;
  const isMine = Boolean(myPlayerId && owner?.id === myPlayerId);

  const buildCheck = myPlayerId ? canBuildOnSpace(state, myPlayerId, spaceIndex) : { allowed: false };
  const sellCheck = myPlayerId ? canSellBuildingOnSpace(state, myPlayerId, spaceIndex) : { allowed: false };
  const mortgageCheck = myPlayerId ? canMortgageSpace(state, myPlayerId, spaceIndex) : { allowed: false };
  const unmortgageCheck = myPlayerId ? canUnmortgageSpace(state, myPlayerId, spaceIndex) : { allowed: false };

  return (
    <div className="rounded-xl border border-brass-500/35 bg-ivory-50 text-table-950 shadow-panel overflow-hidden">
      {/* Header band */}
      <div
        className="flex items-center justify-between gap-2 px-4 py-3 text-ivory-50"
        style={{
          backgroundColor: group ? group.hex : '#10201E',
          color: group ? group.textHex : '#F6F2E9',
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {theme && <img src={theme.flag} alt="" className="w-7 shrink-0 rounded-sm shadow-sm ring-1 ring-white/25" />}
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-ivory-100/85">
              {group && theme ? `${theme.country} · ${group.name}` : space.subtitle || space.type}
            </p>
            <h3 className="font-display text-lg font-bold leading-tight">{space.name}</h3>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-black/15"
            aria-label="Close deed inspector"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="space-y-3 p-4 text-xs">
        {prop ? (
          <>
            <div className="flex items-center justify-between border-b border-table-900/10 pb-2">
              <span className="text-table-700 font-medium">Owner</span>
              <span className="font-semibold">
                {owner ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: owner.color }} />
                    {owner.name}
                  </span>
                ) : (
                  <span className="text-emerald-700">Available from Bank</span>
                )}
              </span>
            </div>

            {prop.mortgaged && (
              <div className="rounded-lg bg-rose-100 px-3 py-1.5 font-semibold text-rose-800">
                Mortgaged — collects $0 rent. Unmortgage for ${getUnmortgageCost(state, spaceIndex)}.
              </div>
            )}

            {space.type === 'street' && space.rentLevels && (
              <div className="space-y-1 font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="font-sans text-table-700">Base Rent</span>
                  <span className="font-bold">${space.rentLevels[0]}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-table-700">Complete Group (2x)</span>
                  <span className="font-bold">${space.rentLevels[0] * 2}</span>
                </div>
                {[1, 2, 3, 4].map((h) => (
                  <div
                    key={h}
                    className={`flex justify-between rounded px-1.5 py-0.5 ${
                      prop.houses === h ? 'bg-emerald-100 font-bold text-emerald-900' : ''
                    }`}
                  >
                    <span className="font-sans text-table-700">
                      With {h} House{h > 1 ? 's' : ''}
                    </span>
                    <span>${space.rentLevels![h]}</span>
                  </div>
                ))}
                <div
                  className={`flex justify-between rounded px-1.5 py-0.5 ${
                    prop.houses === 5 ? 'bg-amber-100 font-bold text-amber-900' : ''
                  }`}
                >
                  <span className="font-sans font-semibold text-table-800">With Hotel</span>
                  <span className="font-bold">${space.rentLevels[5]}</span>
                </div>
              </div>
            )}

            {space.type === 'transit' && (
              <div className="space-y-1 font-mono tabular-nums">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="flex justify-between">
                    <span className="font-sans text-table-700">If {n} Transit Hubs owned</span>
                    <span className="font-bold">${25 * Math.pow(2, n - 1)}</span>
                  </div>
                ))}
              </div>
            )}

            {space.type === 'utility' && (
              <div className="space-y-1 text-table-800">
                <p>If 1 Utility is owned: rent is <strong>4x</strong> dice roll.</p>
                <p>If both Utilities are owned: rent is <strong>10x</strong> dice roll.</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 border-t border-table-900/10 pt-2 font-mono tabular-nums">
              <div className="rounded-lg bg-ivory-200/70 p-2">
                <div className="font-sans text-[10px] uppercase text-table-700">Purchase Price</div>
                <div className="text-sm font-bold">${space.price}</div>
              </div>
              <div className="rounded-lg bg-ivory-200/70 p-2">
                <div className="font-sans text-[10px] uppercase text-table-700">Mortgage Value</div>
                <div className="text-sm font-bold">${space.mortgageValue}</div>
              </div>
              {space.houseCost && (
                <div className="col-span-2 rounded-lg bg-ivory-200/70 p-2 flex justify-between items-center">
                  <span className="font-sans text-[10px] uppercase text-table-700">
                    Building Cost (House / Hotel)
                  </span>
                  <span className="text-sm font-bold">${space.houseCost} each</span>
                </div>
              )}
            </div>

            {isMine && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {space.type === 'street' && (
                  <>
                    <button
                      type="button"
                      disabled={!buildCheck.allowed}
                      title={buildCheck.reason}
                      onClick={() => onAction({ type: 'BUILD_HOUSE', spaceIndex })}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-2 font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {prop.houses === 4 ? <Crown className="h-3.5 w-3.5" /> : <Building2 className="h-3.5 w-3.5" />}
                      {prop.houses === 4 ? 'Upgrade Hotel' : 'Build House'}
                    </button>
                    <button
                      type="button"
                      disabled={!sellCheck.allowed}
                      title={sellCheck.reason}
                      onClick={() => onAction({ type: 'SELL_HOUSE', spaceIndex })}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-table-900/20 bg-white px-2.5 py-2 font-semibold text-table-900 transition hover:bg-ivory-200 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <DollarSign className="h-3.5 w-3.5" />
                      Sell Building
                    </button>
                  </>
                )}

                {!prop.mortgaged ? (
                  <button
                    type="button"
                    disabled={!mortgageCheck.allowed}
                    title={mortgageCheck.reason}
                    onClick={() => onAction({ type: 'MORTGAGE_PROPERTY', spaceIndex })}
                    className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 font-semibold text-rose-800 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ShieldOff className="h-3.5 w-3.5" />
                    Mortgage for +${space.mortgageValue}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!unmortgageCheck.allowed}
                    title={unmortgageCheck.reason}
                    onClick={() => onAction({ type: 'UNMORTGAGE_PROPERTY', spaceIndex })}
                    className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-brass-600 px-3 py-2 font-semibold text-white transition hover:bg-brass-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Unmortgage (-${getUnmortgageCost(state, spaceIndex)})
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-sm leading-relaxed text-table-800">
            {space.type === 'start' &&
              `Pass or land on Grand Start to collect your $${state.ruleset.startSalary} salary.`}
            {space.type === 'tax' &&
              `Mandatory municipal assessment of $${space.taxAmount} payable to the Bank.`}
            {space.type === 'detention' &&
              'Players passing through are Just Visiting. Detained players may roll doubles, pay $50 bail, or use a Release Pass.'}
            {space.type === 'go_to_detention' &&
              'Proceed directly to Detention without passing Grand Start or collecting salary.'}
            {space.type === 'commons' &&
              'A peaceful civic square to catch your breath between deals.'}
            {(space.type === 'fortune' || space.type === 'civic') &&
              'Draw the top card from the deck and immediately resolve its instructions.'}
          </p>
        )}
      </div>
    </div>
  );
}
