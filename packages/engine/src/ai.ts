import { COLOR_GROUPS, getSpace } from './board.js';
import {
  calculateMaxLiquidatableCash,
  canBuildOnSpace,
  canMortgageSpace,
  canSellBuildingOnSpace,
  canUnmortgageSpace,
  colorGroupHasBuildings,
  getPlayerProperties,
  ownsCompleteColorGroup,
} from './rules.js';
import type { AIDifficulty, ColorGroup, GameAction, GameState, PlayerState, TradeOffer } from './types.js';

function getDifficultyParams(difficulty: AIDifficulty = 'medium') {
  switch (difficulty) {
    case 'easy':
      return { reserveCash: 350, maxBidRatio: 0.85, buildReserve: 400, tradeWillingness: 0.75 };
    case 'hard':
      return { reserveCash: 150, maxBidRatio: 1.35, buildReserve: 180, tradeWillingness: 1.15 };
    case 'medium':
    default:
      return { reserveCash: 220, maxBidRatio: 1.1, buildReserve: 260, tradeWillingness: 0.95 };
  }
}

/**
 * Computes strategic valuation of a property space for a specific player.
 * Values completing a monopoly or blocking an opponent's monopoly significantly higher.
 */
export function evaluatePropertyValue(
  state: GameState,
  playerId: string,
  spaceIndex: number,
  difficulty: AIDifficulty = 'medium',
): number {
  const space = getSpace(spaceIndex);
  const basePrice = space.price ?? 100;
  const params = getDifficultyParams(difficulty);
  let multiplier = params.maxBidRatio;

  if (space.colorGroup) {
    const groupSpaces = COLOR_GROUPS[space.colorGroup].spaces;
    const ownedByMe = groupSpaces.filter(
      (idx) => state.properties[idx]?.ownerId === playerId,
    ).length;
    const ownedByOthers = groupSpaces.filter(
      (idx) => state.properties[idx]?.ownerId && state.properties[idx]?.ownerId !== playerId,
    );

    if (ownedByMe === groupSpaces.length - 1) {
      multiplier += 0.55; // Completes monopoly!
    } else if (ownedByMe > 0) {
      multiplier += 0.2;
    }

    // Check if an opponent holds all other properties in this group
    const opponentCounts = new Map<string, number>();
    for (const idx of ownedByOthers) {
      const owner = state.properties[idx].ownerId!;
      opponentCounts.set(owner, (opponentCounts.get(owner) ?? 0) + 1);
    }
    for (const count of opponentCounts.values()) {
      if (count === groupSpaces.length - 1 && difficulty !== 'easy') {
        multiplier += 0.35; // Blocking opponent monopoly
      }
    }

    // Orange & Red groups statistically have the highest ROI in classic rules
    if (space.colorGroup === 'amber' || space.colorGroup === 'crimson') {
      multiplier += difficulty === 'hard' ? 0.15 : 0.05;
    }
  } else if (space.type === 'transit') {
    const ownedTransits = [5, 15, 25, 35].filter(
      (idx) => state.properties[idx]?.ownerId === playerId,
    ).length;
    multiplier += ownedTransits * 0.18;
  }

  return Math.round(basePrice * multiplier);
}

/**
 * Evaluates a pending trade offer directed at an AI player.
 */
export function evaluateIncomingTrade(
  state: GameState,
  trade: TradeOffer,
  aiPlayer: PlayerState,
): 'ACCEPT' | 'REJECT' {
  const diff = aiPlayer.aiDifficulty ?? 'medium';
  const params = getDifficultyParams(diff);

  let incomingValue = trade.offerCash + trade.offerJailCards * 45;
  for (const idx of trade.offerProperties) {
    const prop = state.properties[idx];
    const v = evaluatePropertyValue(state, aiPlayer.id, idx, diff);
    incomingValue += prop.mortgaged ? Math.round(v * 0.55) : v;
  }

  let outgoingValue = trade.requestCash + trade.requestJailCards * 50;
  for (const idx of trade.requestProperties) {
    const space = getSpace(idx);
    const prop = state.properties[idx];
    let v = evaluatePropertyValue(state, aiPlayer.id, idx, diff);
    // Avoid giving away a property that completes an opponent's monopoly unless richly paid
    if (space.colorGroup) {
      const groupSpaces = COLOR_GROUPS[space.colorGroup].spaces;
      const proposerHas = groupSpaces.filter(
        (i) => state.properties[i]?.ownerId === trade.proposerId,
      ).length;
      if (proposerHas === groupSpaces.length - 1) {
        v = Math.round(v * (diff === 'hard' ? 1.65 : 1.35));
      }
    }
    outgoingValue += prop.mortgaged ? Math.round(v * 0.6) : v;
  }

  return incomingValue >= outgoingValue * params.tradeWillingness ? 'ACCEPT' : 'REJECT';
}

/**
 * Picks the next valid deterministic action for an AI-controlled player (or disconnected human under AI takeover).
 * Returns null if the AI does not need to act right now.
 */
export function chooseAIAction(state: GameState, playerId: string): GameAction | null {
  if (state.phase === 'GAME_OVER') return null;
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return null;

  const diff = player.aiDifficulty ?? 'medium';
  const params = getDifficultyParams(diff);

  // 1. Always respond to incoming pending trade offers
  const incomingTrade = state.trades.find(
    (t) => t.status === 'pending' && t.recipientId === player.id,
  );
  if (incomingTrade) {
    const decision = evaluateIncomingTrade(state, incomingTrade, player);
    return decision === 'ACCEPT'
      ? { type: 'ACCEPT_TRADE', playerId: player.id, tradeId: incomingTrade.id }
      : { type: 'REJECT_TRADE', playerId: player.id, tradeId: incomingTrade.id };
  }

  // 2. Active Auction participation
  if (state.phase === 'AUCTION' && state.auction) {
    const auction = state.auction;
    if (
      !auction.eligiblePlayerIds.includes(player.id) ||
      auction.passedPlayerIds.includes(player.id) ||
      auction.highestBidderId === player.id
    ) {
      return null;
    }

    const valuation = evaluatePropertyValue(state, player.id, auction.spaceIndex, diff);
    const maxAffordable = Math.max(0, player.cash - Math.floor(params.reserveCash * 0.4));
    const maxWilling = Math.min(valuation, maxAffordable);
    const increment = auction.currentBid < 50 ? 10 : auction.currentBid < 150 ? 15 : 25;
    const nextBid = Math.max(1, auction.currentBid + increment);

    if (nextBid <= maxWilling && nextBid <= player.cash) {
      return { type: 'PLACE_BID', playerId: player.id, amount: nextBid };
    }
    const minBid = auction.currentBid + 1;
    if (minBid <= maxWilling && minBid <= player.cash) {
      return { type: 'PLACE_BID', playerId: player.id, amount: minBid };
    }
    return { type: 'PASS_AUCTION', playerId: player.id };
  }

  // 3. Debt Resolution if this player is the debtor
  if (state.phase === 'DEBT_RESOLUTION' && state.pendingDebt) {
    if (state.pendingDebt.debtorId !== player.id) return null;
    if (player.cash >= state.pendingDebt.amount) {
      return { type: 'PAY_DEBT', playerId: player.id };
    }

    const maxPossible = calculateMaxLiquidatableCash(state, player.id);
    if (maxPossible < state.pendingDebt.amount) {
      return { type: 'DECLARE_BANKRUPTCY', playerId: player.id };
    }

    // Try mortgaging unimproved non-monopoly properties first
    const owned = getPlayerProperties(state, player.id);
    const mortgageCandidates = owned
      .filter((p) => !p.mortgaged && canMortgageSpace(state, player.id, p.spaceIndex).allowed)
      .sort((a, b) => (getSpace(a.spaceIndex).price ?? 0) - (getSpace(b.spaceIndex).price ?? 0));
    if (mortgageCandidates.length > 0) {
      return { type: 'MORTGAGE_PROPERTY', playerId: player.id, spaceIndex: mortgageCandidates[0].spaceIndex };
    }

    // Otherwise sell buildings
    const sellCandidates = owned
      .filter((p) => p.houses > 0 && canSellBuildingOnSpace(state, player.id, p.spaceIndex).allowed)
      .sort((a, b) => b.houses - a.houses);
    if (sellCandidates.length > 0) {
      return { type: 'SELL_HOUSE', playerId: player.id, spaceIndex: sellCandidates[0].spaceIndex };
    }

    return { type: 'DECLARE_BANKRUPTCY', playerId: player.id };
  }

  // Remaining phases only apply to the current turn player
  const current = state.players[state.currentPlayerIndex];
  if (current.id !== player.id) return null;

  // 4. Awaiting Buy Decision
  if (state.phase === 'AWAITING_BUY_DECISION' && state.pendingBuySpaceIndex !== null) {
    const space = getSpace(state.pendingBuySpaceIndex);
    const price = space.price ?? 0;
    const valuation = evaluatePropertyValue(state, player.id, space.index, diff);
    const shouldBuy =
      player.cash >= price &&
      (player.cash - price >= params.reserveCash || valuation >= price * 1.25 || state.turnNumber <= 12);
    return shouldBuy
      ? { type: 'BUY_PROPERTY', playerId: player.id }
      : { type: 'DECLINE_PROPERTY', playerId: player.id };
  }

  // 5. Awaiting Roll (including Detention choices)
  if (state.phase === 'AWAITING_ROLL') {
    if (player.inDetention) {
      if (player.getOutOfDetentionCards.length > 0) {
        return { type: 'USE_DETENTION_CARD', playerId: player.id };
      }
      // Early game: pay bail to keep buying unowned properties; late game: stay safe unless rich
      const unownedCount = Object.values(state.properties).filter((p) => p.ownerId === null).length;
      if (
        (unownedCount > 8 || diff === 'easy') &&
        player.cash >= state.ruleset.detentionBail + params.reserveCash
      ) {
        return { type: 'PAY_DETENTION_BAIL', playerId: player.id };
      }
    }
    return { type: 'ROLL_DICE', playerId: player.id };
  }

  // 6. Awaiting End Turn: unmortgage, build houses on monopolies, or propose strategic trade
  if (state.phase === 'AWAITING_END_TURN') {
    const owned = getPlayerProperties(state, player.id);

    // Unmortgage if plenty of cash
    for (const prop of owned) {
      if (prop.mortgaged) {
        const check = canUnmortgageSpace(state, player.id, prop.spaceIndex);
        if (check.allowed && player.cash - (check.cost ?? 0) >= params.buildReserve) {
          return { type: 'UNMORTGAGE_PROPERTY', playerId: player.id, spaceIndex: prop.spaceIndex };
        }
      }
    }

    // Build on owned monopolies (prefer higher ROI groups first)
    const buildable = owned
      .filter((p) => canBuildOnSpace(state, player.id, p.spaceIndex).allowed)
      .sort((a, b) => (getSpace(b.spaceIndex).houseCost ?? 0) - (getSpace(a.spaceIndex).houseCost ?? 0));

    for (const prop of buildable) {
      const cost = getSpace(prop.spaceIndex).houseCost ?? 0;
      if (player.cash - cost >= params.buildReserve) {
        return { type: 'BUILD_HOUSE', playerId: player.id, spaceIndex: prop.spaceIndex };
      }
    }

    // Occasionally propose a monopoly-completing trade (max once per few turns, medium/hard)
    if (diff !== 'easy' && state.turnNumber % 4 === 0) {
      const myPending = state.trades.some(
        (t) => t.proposerId === player.id && t.status === 'pending',
      );
      if (!myPending) {
        const proposal = findStrategicTradeProposal(state, player);
        if (proposal) return proposal;
      }
    }

    return { type: 'END_TURN', playerId: player.id };
  }

  return null;
}

function findStrategicTradeProposal(state: GameState, ai: PlayerState): GameAction | null {
  const groups = Object.keys(COLOR_GROUPS) as ColorGroup[];
  for (const group of groups) {
    if (ownsCompleteColorGroup(state, ai.id, group)) continue;
    if (colorGroupHasBuildings(state, group)) continue;
    const spaces = COLOR_GROUPS[group].spaces;
    const myCount = spaces.filter((idx) => state.properties[idx]?.ownerId === ai.id).length;
    if (myCount !== spaces.length - 1) continue;

    const missingIdx = spaces.find((idx) => state.properties[idx]?.ownerId !== ai.id);
    if (missingIdx === undefined) continue;
    const targetOwnerId = state.properties[missingIdx]?.ownerId;
    if (!targetOwnerId || targetOwnerId === ai.id) continue;

    const targetOwner = state.players.find((p) => p.id === targetOwnerId);
    if (!targetOwner || targetOwner.bankrupt) continue;

    const missingSpace = getSpace(missingIdx);
    const offerCash = Math.round((missingSpace.price ?? 100) * 1.4);
    if (ai.cash >= offerCash + 200) {
      return {
        type: 'PROPOSE_TRADE',
        playerId: ai.id,
        recipientId: targetOwner.id,
        offerCash,
        offerProperties: [],
        offerJailCards: 0,
        requestCash: 0,
        requestProperties: [missingIdx],
        requestJailCards: 0,
      };
    }
  }
  return null;
}
