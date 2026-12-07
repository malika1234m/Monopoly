import type { CSSProperties } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowUpRight, Building2, Crown, Gift, LockKeyhole, Receipt, ShieldAlert,
  Sparkles, TrainFront, Trees, Zap, type LucideIcon,
} from 'lucide-react';
import { BOARD_SPACES, type GameState, type SpaceType } from '@monopoly/engine';
import { TokenIcon } from '../components/BrandAndTokens';
import { PROPERTY_THEMES } from '../lib/propertyThemes';
import { DiceTray } from './DiceTray';
import './board.css';

const SPACE_STYLES: Record<SpaceType, { accent: string; icon?: LucideIcon }> = {
  street: { accent: '#b4a0ff' },
  start: { accent: '#8befa8', icon: ArrowUpRight },
  detention: { accent: '#e9b369', icon: LockKeyhole },
  commons: { accent: '#5fe2bc', icon: Trees },
  go_to_detention: { accent: '#ff829c', icon: ShieldAlert },
  transit: { accent: '#a2b8f3', icon: TrainFront },
  utility: { accent: '#47e8ed', icon: Zap },
  fortune: { accent: '#f6a2ff', icon: Sparkles },
  civic: { accent: '#ffcc73', icon: Gift },
  tax: { accent: '#ff9cb5', icon: Receipt },
};

function getGridCoords(index: number) {
  if (index <= 10) return { col: 11 - index, row: 11, side: 'bottom' };
  if (index <= 20) return { col: 1, row: 21 - index, side: 'left' };
  if (index <= 30) return { col: index - 19, row: 1, side: 'top' };
  return { col: 11, row: index - 29, side: 'right' };
}

export interface GameBoardProps {
  state: GameState;
  selectedSpaceIndex: number | null;
  onSelectSpace: (index: number) => void;
  rollAnimationId?: string;
  rollPending: boolean;
  canRoll: boolean;
  onRoll: () => void;
  boardTheme: string;
  myPlayerId?: string;
  onBuyProperty: () => void;
  onDeclineProperty: () => void;
}

export function GameBoard({
  state,
  selectedSpaceIndex,
  onSelectSpace,
  rollAnimationId,
  rollPending,
  canRoll,
  onRoll,
  boardTheme,
  myPlayerId,
  onBuyProperty,
  onDeclineProperty,
}: GameBoardProps) {
  const currentPlayer = state.players[state.currentPlayerIndex];
  const isMyTurn = currentPlayer.id === myPlayerId;
  const pendingSpace =
    isMyTurn && state.phase === 'AWAITING_BUY_DECISION' && state.pendingBuySpaceIndex !== null
      ? BOARD_SPACES[state.pendingBuySpaceIndex]
      : null;
  const pendingTheme = pendingSpace?.colorGroup ? PROPERTY_THEMES[pendingSpace.colorGroup] : null;
  const recentCard = state.lastDrawnCard && Date.now() - state.lastDrawnCard.at < 12000
    ? state.lastDrawnCard
    : null;

  return (
    <div className="game-board" data-theme={boardTheme} data-testid="monopoly-board">
      <div className="game-board-grid">
        {BOARD_SPACES.map((space) => {
          const { col, row, side } = getGridCoords(space.index);
          const property = state.properties[space.index];
          const owner = state.players.find((player) => player.id === property?.ownerId);
          const playersHere = state.players.filter((player) => !player.bankrupt && player.position === space.index);
          const theme = space.colorGroup ? PROPERTY_THEMES[space.colorGroup] : null;
          const { accent, icon: SpaceIcon } = SPACE_STYLES[space.type];
          const isCorner = space.index % 10 === 0;
          const isSelected = selectedSpaceIndex === space.index;
          const isActive = !currentPlayer.bankrupt && currentPlayer.position === space.index;
          const price = space.price !== undefined ? `$${space.price}` : space.taxAmount ? `−$${space.taxAmount}` : '';

          return (
            <button
              key={space.index}
              type="button"
              onClick={() => onSelectSpace(space.index)}
              data-testid={`board-space-${space.index}`}
              data-side={side}
              data-corner={isCorner}
              data-kind={space.type}
              data-active={isActive}
              data-mortgaged={property?.mortgaged || undefined}
              aria-pressed={isSelected}
              aria-label={[
                space.name, theme?.country, price, owner && `Owned by ${owner.name}`,
                property?.mortgaged && 'Mortgaged',
              ].filter(Boolean).join(', ')}
              title={theme ? `${space.name} · ${theme.country}` : space.name}
              style={{
                gridColumn: col,
                gridRow: row,
                '--space-accent': theme?.accent ?? accent,
                '--space-shade': theme?.shade,
              } as CSSProperties}
              className="board-space"
            >
              <span className="board-space-label">
                {theme && <img className="board-space-flag" src={theme.flag} alt="" />}
                {SpaceIcon && <SpaceIcon className="board-space-icon" aria-hidden="true" />}
                <span className="board-space-name">{space.shortName}</span>
                {price && <span className="board-space-price">{price}</span>}
              </span>
              {owner && <span className="board-ownership" style={{ background: owner.color }} aria-hidden="true" />}
              {property?.mortgaged && <span className="board-mortgage" aria-hidden="true">M</span>}
              {!!property?.houses && (
                <span className="board-buildings" aria-label={property.houses === 5 ? 'Hotel' : `${property.houses} houses`}>
                  {property.houses === 5
                    ? <Crown aria-hidden="true" />
                    : Array.from({ length: property.houses }, (_, index) => <i key={index} />)}
                </span>
              )}
              {playersHere.length > 0 && (
                <span
                  className="board-tokens"
                  data-crowded={playersHere.length > 4}
                  aria-hidden="true"
                >
                  {playersHere.map((player) => (
                    <motion.span
                      key={player.id}
                      layoutId={`token-${player.id}`}
                      transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                      className="board-token"
                    >
                      <TokenIcon token={player.token} color={player.color} />
                    </motion.span>
                  ))}
                </span>
              )}
            </button>
          );
        })}

        <div className="board-center">
          <div className="board-center-meta">
            <span>Turn {state.turnNumber}</span>
            <div className="board-bank" aria-label="Bank reserves">
              <Building2 aria-hidden="true" />
              <span>Houses {state.housesAvailable}/{state.ruleset.housesTotal}</span>
              <Crown aria-hidden="true" />
              <span>Hotels {state.hotelsAvailable}/{state.ruleset.hotelsTotal}</span>
            </div>
          </div>

          <div className="board-center-content">
            <span className="board-wordmark">Monopoly</span>
            <DiceTray
              roll={state.lastDice}
              animationId={rollAnimationId}
              canRoll={canRoll}
              rollPending={rollPending}
              inDetention={isMyTurn && currentPlayer.inDetention}
              onRoll={onRoll}
            />
            <div className="board-turn">
              <TokenIcon token={currentPlayer.token} color={currentPlayer.color} size={20} />
              <span>
                {state.phase === 'GAME_OVER' ? 'Match complete' : isMyTurn ? 'Your turn' : `${currentPlayer.name}’s turn`}
              </span>
            </div>
            <AnimatePresence mode="wait">
              {pendingSpace ? (
                <motion.div
                  key={`buy-${pendingSpace.index}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="board-spotlight"
                >
                  <p className="board-spotlight-title board-spotlight-property">
                    {pendingTheme && <img src={pendingTheme.flag} alt={pendingTheme.country} />}
                    {pendingSpace.name}
                  </p>
                  <div className="board-spotlight-actions">
                    <button
                      type="button"
                      onClick={onBuyProperty}
                      disabled={currentPlayer.cash < (pendingSpace.price ?? 0)}
                      data-testid="board-buy-btn"
                    >
                      Buy for ${pendingSpace.price}
                    </button>
                    <button type="button" onClick={onDeclineProperty} data-testid="board-auction-btn">
                      Auction
                    </button>
                  </div>
                </motion.div>
              ) : recentCard && (
                <motion.div
                  key={recentCard.card.id + recentCard.at}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="board-spotlight board-card"
                >
                  <p className="board-spotlight-title">{recentCard.card.title}</p>
                  <p>{recentCard.card.description}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <p className="board-latest-event" title={state.events.at(-1)?.message}>
            {state.events.at(-1)?.message ?? 'Match ready.'}
          </p>
        </div>
      </div>
    </div>
  );
}
