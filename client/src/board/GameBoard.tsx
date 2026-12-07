import { motion, AnimatePresence } from 'framer-motion';
import {
  Building2,
  Compass,
  Landmark,
  Lock,
  Sparkles,
  Train,
  Zap,
  ShieldAlert,
  Trees,
  Receipt,
  Crown,
} from 'lucide-react';
import {
  BOARD_SPACES,
  COLOR_GROUPS,
  type BoardSpace,
  type GameState,
} from '@boulevard/engine';
import { TokenIcon } from '../components/BrandAndTokens';

function getGridCoords(index: number): { col: number; row: number; side: 'bottom' | 'left' | 'top' | 'right' | 'corner' } {
  if (index === 0) return { col: 11, row: 11, side: 'corner' };
  if (index > 0 && index < 10) return { col: 11 - index, row: 11, side: 'bottom' };
  if (index === 10) return { col: 1, row: 11, side: 'corner' };
  if (index > 10 && index < 20) return { col: 1, row: 11 - (index - 10), side: 'left' };
  if (index === 20) return { col: 1, row: 1, side: 'corner' };
  if (index > 20 && index < 30) return { col: 1 + (index - 20), row: 1, side: 'top' };
  if (index === 30) return { col: 11, row: 1, side: 'corner' };
  return { col: 11, row: 1 + (index - 30), side: 'right' };
}

function DieFace({ value, rolling }: { value: number; rolling: boolean }) {
  const pips: Record<number, number[]> = {
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
  };
  const active = pips[value] ?? pips[1];

  return (
    <motion.div
      animate={rolling ? { rotate: [0, 180, 360], scale: [1, 1.12, 1] } : { rotate: 0, scale: 1 }}
      transition={{ duration: 0.42, ease: 'easeOut' }}
      className="grid h-12 w-12 grid-cols-3 grid-rows-3 gap-1 rounded-xl border border-brass-400/50 bg-ivory-50 p-2 shadow-lg sm:h-14 sm:w-14"
      aria-label={`Die showing ${value}`}
    >
      {Array.from({ length: 9 }, (_, i) => (
        <span
          key={i}
          className={`m-auto h-2 w-2 rounded-full ${
            active.includes(i) ? 'bg-table-950' : 'bg-transparent'
          }`}
        />
      ))}
    </motion.div>
  );
}

function SpaceTypeIcon({ space }: { space: BoardSpace }) {
  switch (space.type) {
    case 'start':
      return <Compass className="h-4 w-4 text-emerald-400" />;
    case 'detention':
      return <Lock className="h-4 w-4 text-amber-400" />;
    case 'commons':
      return <Trees className="h-4 w-4 text-emerald-300" />;
    case 'go_to_detention':
      return <ShieldAlert className="h-4 w-4 text-rose-400" />;
    case 'transit':
      return <Train className="h-3.5 w-3.5 text-ivory-200/80" />;
    case 'utility':
      return <Zap className="h-3.5 w-3.5 text-brass-400" />;
    case 'fortune':
      return <Sparkles className="h-3.5 w-3.5 text-amber-400" />;
    case 'civic':
      return <Landmark className="h-3.5 w-3.5 text-sky-400" />;
    case 'tax':
      return <Receipt className="h-3.5 w-3.5 text-rose-300" />;
    default:
      return null;
  }
}

export interface GameBoardProps {
  state: GameState;
  selectedSpaceIndex: number | null;
  onSelectSpace: (index: number) => void;
  diceRolling: boolean;
  boardTheme?: string;
  myPlayerId?: string;
  onBuyProperty?: () => void;
  onDeclineProperty?: () => void;
}

export function GameBoard({
  state,
  selectedSpaceIndex,
  onSelectSpace,
  diceRolling,
  boardTheme = 'classic-emerald',
  myPlayerId,
  onBuyProperty,
  onDeclineProperty,
}: GameBoardProps) {
  const currentPlayer = state.players[state.currentPlayerIndex];
  const pendingSpace =
    state.phase === 'AWAITING_BUY_DECISION' && state.pendingBuySpaceIndex !== null
      ? BOARD_SPACES[state.pendingBuySpaceIndex]
      : null;
  const isMyBuyDecision = Boolean(
    pendingSpace && myPlayerId && currentPlayer?.id === myPlayerId,
  );

  const centerBg =
    boardTheme === 'midnight-brass'
      ? 'bg-gradient-to-br from-[#0B1220] via-[#111A2E] to-[#0B1220]'
      : boardTheme === 'royal-ivory'
        ? 'bg-gradient-to-br from-[#1C2623] via-[#22302C] to-[#17211E]'
        : 'bg-gradient-to-br from-table-900 via-table-850 to-table-950';

  return (
    <div
      className="relative mx-auto aspect-square w-full max-w-[min(100%,calc(100dvh-165px))] select-none rounded-2xl border border-brass-500/35 bg-table-950 p-1 shadow-board sm:p-1.5"
      data-testid="boulevard-board"
    >
      <div
        className="grid h-full w-full gap-[1.5px] bg-brass-500/20"
        style={{
          gridTemplateColumns: '1.35fr repeat(9, minmax(0, 1fr)) 1.35fr',
          gridTemplateRows: '1.35fr repeat(9, minmax(0, 1fr)) 1.35fr',
        }}
      >
        {BOARD_SPACES.map((space) => {
          const { col, row, side } = getGridCoords(space.index);
          const prop = state.properties[space.index];
          const owner = prop?.ownerId
            ? state.players.find((p) => p.id === prop.ownerId)
            : null;
          const colorMeta = space.colorGroup ? COLOR_GROUPS[space.colorGroup] : null;
          const playersHere = state.players.filter(
            (p) => !p.bankrupt && p.position === space.index,
          );
          const isSelected = selectedSpaceIndex === space.index;
          const isActiveLanding = currentPlayer && !currentPlayer.bankrupt && currentPlayer.position === space.index;

          const colorBandPosition =
            side === 'bottom'
              ? 'top-0 left-0 right-0 h-[22%]'
              : side === 'top'
                ? 'bottom-0 left-0 right-0 h-[22%]'
                : side === 'left'
                  ? 'top-0 bottom-0 right-0 w-[22%]'
                  : side === 'right'
                    ? 'top-0 bottom-0 left-0 w-[22%]'
                    : '';

          return (
            <button
              key={space.index}
              type="button"
              onClick={() => onSelectSpace(space.index)}
              data-testid={`board-space-${space.index}`}
              style={{ gridColumn: col, gridRow: row }}
              className={`group relative flex flex-col items-center justify-between overflow-hidden bg-table-900/95 p-0.5 text-center transition-colors hover:bg-table-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brass-400 sm:p-1 ${
                prop?.mortgaged ? 'mortgaged-stripes' : ''
              } ${isSelected ? 'z-20 ring-2 ring-brass-400' : ''} ${
                isActiveLanding && !isSelected ? 'z-10 ring-1 ring-emerald-400/80' : ''
              }`}
              title={`${space.name}${space.price ? ` ($${space.price})` : ''}`}
            >
              {/* Color group bar */}
              {colorMeta && (
                <div
                  className={`absolute ${colorBandPosition} flex items-center justify-center gap-0.5`}
                  style={{ backgroundColor: colorMeta.hex }}
                >
                  {prop && prop.houses > 0 && prop.houses < 5 && (
                    <div className="flex flex-wrap items-center justify-center gap-[1.5px] px-0.5">
                      {Array.from({ length: prop.houses }).map((_, i) => (
                        <span
                          key={i}
                          className="h-1.5 w-1.5 rounded-[1px] bg-ivory-50 shadow-sm ring-1 ring-black/40 sm:h-2 sm:w-2"
                        />
                      ))}
                    </div>
                  )}
                  {prop && prop.houses === 5 && (
                    <Crown className="h-2.5 w-2.5 text-amber-200 drop-shadow sm:h-3 sm:w-3" />
                  )}
                </div>
              )}

              {/* Owner accent indicator */}
              {owner && (
                <span
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px]"
                  style={{ backgroundColor: owner.color }}
                />
              )}

              {/* Content */}
              <div
                className={`flex h-full w-full flex-col items-center justify-center px-0.5 ${
                  side === 'bottom' && colorMeta
                    ? 'pt-[24%]'
                    : side === 'top' && colorMeta
                      ? 'pb-[24%]'
                      : side === 'left' && colorMeta
                        ? 'pr-[24%]'
                        : side === 'right' && colorMeta
                          ? 'pl-[24%]'
                          : ''
                }`}
              >
                {!colorMeta && <SpaceTypeIcon space={space} />}
                <span className="line-clamp-2 text-[7px] font-semibold leading-[1.08] tracking-tight text-ivory-100 sm:text-[8.5px] lg:text-[9.5px]">
                  {space.shortName}
                </span>
                {space.price && (
                  <span className="mt-0.5 font-mono text-[6.5px] font-semibold text-brass-300/90 tabular-nums sm:text-[8px]">
                    ${space.price}
                  </span>
                )}
                {space.taxAmount && (
                  <span className="mt-0.5 font-mono text-[6.5px] font-semibold text-rose-300 tabular-nums sm:text-[8px]">
                    -${space.taxAmount}
                  </span>
                )}
                {prop?.mortgaged && (
                  <span className="mt-0.5 rounded bg-rose-950/90 px-1 text-[5.5px] font-bold uppercase tracking-wider text-rose-300 sm:text-[6.5px]">
                    MTG
                  </span>
                )}
              </div>

              {/* Player Tokens on this space */}
              {playersHere.length > 0 && (
                <div className="pointer-events-none absolute inset-0 z-10 flex flex-wrap items-center justify-center gap-0.5 p-0.5">
                  {playersHere.map((p) => (
                    <motion.div
                      key={p.id}
                      layoutId={`token-${p.id}`}
                      transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                      className={`rounded-full shadow-md ${
                        p.id === currentPlayer?.id ? 'ring-2 ring-ivory-50' : ''
                      }`}
                    >
                      <TokenIcon
                        token={p.token}
                        color={p.color}
                        size={playersHere.length > 2 ? 16 : 20}
                      />
                    </motion.div>
                  ))}
                </div>
              )}
            </button>
          );
        })}

        {/* CENTER TABLETOP AREA */}
        <div
          className={`table-grid-bg relative flex flex-col items-center justify-between overflow-hidden p-3 sm:p-5 ${centerBg}`}
          style={{ gridColumn: '2 / 11', gridRow: '2 / 11' }}
        >
          {/* Top bar: Bank Reserves & Commons Pot */}
          <div className="flex w-full items-center justify-between gap-2 text-[10px] text-ivory-200/75 sm:text-xs">
            <div className="flex items-center gap-2 rounded-lg border border-brass-500/20 bg-table-950/75 px-2.5 py-1 font-mono tabular-nums">
              <Building2 className="h-3.5 w-3.5 text-emerald-400" />
              <span>Houses: {state.housesAvailable}/{state.ruleset.housesTotal}</span>
              <span className="text-brass-500/40">|</span>
              <Crown className="h-3.5 w-3.5 text-brass-400" />
              <span>Hotels: {state.hotelsAvailable}/{state.ruleset.hotelsTotal}</span>
            </div>
            <div className="hidden rounded-lg border border-brass-500/20 bg-table-950/75 px-2.5 py-1 font-mono tabular-nums sm:block">
              Turn #{state.turnNumber}
            </div>
          </div>

          {/* Center Emblem + Animated Dice + Contextual Spotlight */}
          <div className="flex w-full max-w-sm flex-col items-center justify-center gap-3 text-center">
            <div className="flex flex-col items-center">
              <span className="font-display text-xl font-bold tracking-[0.18em] text-brass-400/90 sm:text-2xl">
                BOULEVARD
              </span>
              <span className="text-[10px] uppercase tracking-[0.24em] text-ivory-200/50">
                {state.ruleset.preset === 'quick' ? 'Quick Exchange' : 'Classic Exchange'}
              </span>
            </div>

            {/* Dice display */}
            <div className="flex items-center gap-3">
              <DieFace value={state.lastDice?.die1 ?? 3} rolling={diceRolling} />
              <DieFace value={state.lastDice?.die2 ?? 5} rolling={diceRolling} />
            </div>

            {state.lastDice && (
              <div className="rounded-full border border-brass-500/30 bg-table-950/80 px-3 py-0.5 font-mono text-xs text-brass-300 tabular-nums">
                Rolled {state.lastDice.die1} + {state.lastDice.die2} = {state.lastDice.total}
                {state.lastDice.isDoubles ? ' • DOUBLES' : ''}
              </div>
            )}

            {/* Inline Buy Decision Spotlight */}
            <AnimatePresence mode="wait">
              {isMyBuyDecision && pendingSpace && (
                <motion.div
                  key={`buy-${pendingSpace.index}`}
                  initial={{ opacity: 0, y: 10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  className="w-full rounded-xl border border-brass-400/50 bg-table-950/95 p-3 shadow-xl"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-brass-400">
                    Unowned Deed Available
                  </p>
                  <p className="mt-0.5 font-display text-base font-bold text-ivory-50">
                    {pendingSpace.name}
                  </p>
                  <p className="font-mono text-sm text-emerald-400 tabular-nums">
                    List Price: ${pendingSpace.price}
                  </p>
                  <div className="mt-2.5 flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={onBuyProperty}
                      disabled={(currentPlayer?.cash ?? 0) < (pendingSpace.price ?? 0)}
                      data-testid="board-buy-btn"
                      className="rounded-lg bg-brass-500 px-3.5 py-2 text-xs font-bold text-table-950 transition hover:bg-brass-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Buy for ${pendingSpace.price}
                    </button>
                    <button
                      type="button"
                      onClick={onDeclineProperty}
                      data-testid="board-auction-btn"
                      className="rounded-lg border border-brass-500/40 bg-table-800 px-3 py-2 text-xs font-semibold text-ivory-100 transition hover:bg-table-700"
                    >
                      Send to Auction
                    </button>
                  </div>
                </motion.div>
              )}

              {!isMyBuyDecision && state.lastDrawnCard && Date.now() - state.lastDrawnCard.at < 12000 && (
                <motion.div
                  key={state.lastDrawnCard.card.id + state.lastDrawnCard.at}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="w-full rounded-xl border border-brass-500/35 bg-ivory-50 px-3 py-2.5 text-left text-table-950 shadow-lg"
                >
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-brass-600">
                    <span>
                      {state.lastDrawnCard.card.deck === 'fortune' ? 'Fortune Card' : 'Civic Fund'}
                    </span>
                    <Sparkles className="h-3.5 w-3.5" />
                  </div>
                  <p className="mt-0.5 font-display text-sm font-bold">
                    {state.lastDrawnCard.card.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-table-800">
                    {state.lastDrawnCard.card.description}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Latest event ticker at bottom of center cavity */}
          <div className="w-full truncate rounded-lg border border-brass-500/15 bg-table-950/75 px-3 py-1.5 text-center text-[11px] text-ivory-200/85">
            {state.events[state.events.length - 1]?.message ?? 'Match ready.'}
          </div>
        </div>
      </div>
    </div>
  );
}
