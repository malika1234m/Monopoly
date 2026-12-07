import {
  AVAILABLE_TOKENS,
  BOARD_SIZE,
  BOARD_SPACES,
  COLOR_GROUPS,
  DETENTION_INDEX,
  getSpace,
} from './board.js';
import { CARD_BY_ID, CIVIC_CARDS, FORTUNE_CARDS } from './cards.js';
import {
  calculateMaxLiquidatableCash,
  calculateNetWorth,
  calculateRent,
  canBuildOnSpace,
  canMortgageSpace,
  canSellBuildingOnSpace,
  canUnmortgageSpace,
  colorGroupHasBuildings,
  countPlayerBuildings,
  createInitialProperties,
  findNearestSpaceOfType,
  getActivePlayers,
  getMortgageTransferFee,
  getPlayerProperties,
  getUnmortgageCost,
  shuffleArray,
} from './rules.js';
import {
  CLASSIC_RULESET,
  type ActionResult,
  type AuctionState,
  type FinalRanking,
  type GameAction,
  type GameEvent,
  type GameState,
  type PlayerSetupInput,
  type PlayerState,
  type RNG,
  type RulesetConfig,
  type TradeOffer,
  type TurnPhase,
} from './types.js';

let eventCounter = 0;
function makeEventId(matchId: string, version: number): string {
  eventCounter = (eventCounter + 1) % 1_000_000;
  return `${matchId}-v${version}-${eventCounter}`;
}

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

function pushEvent(
  state: GameState,
  newEvents: GameEvent[],
  now: number,
  event: Omit<GameEvent, 'id' | 'at'>,
): void {
  const full: GameEvent = {
    id: makeEventId(state.matchId, state.version),
    at: now,
    ...event,
  };
  state.events.push(full);
  if (state.events.length > 250) {
    state.events.splice(0, state.events.length - 250);
  }
  newEvents.push(full);
}

function getPlayer(state: GameState, playerId: string): PlayerState | undefined {
  return state.players.find((p) => p.id === playerId);
}

function getCurrentPlayer(state: GameState): PlayerState {
  return state.players[state.currentPlayerIndex];
}

function updateHighestCash(player: PlayerState): void {
  if (player.cash > player.stats.highestCash) {
    player.stats.highestCash = player.cash;
  }
}

export interface CreateGameOptions {
  matchId: string;
  mode: GameState['mode'];
  players: PlayerSetupInput[];
  ruleset?: Partial<RulesetConfig>;
  rng: RNG;
  now?: number;
  randomizeFirstPlayer?: boolean;
}

export function createGame(options: CreateGameOptions): GameState {
  const now = options.now ?? Date.now();
  const ruleset: RulesetConfig = { ...CLASSIC_RULESET, ...options.ruleset };

  if (options.players.length < ruleset.minPlayers || options.players.length > ruleset.maxPlayers) {
    throw new Error(
      `Player count must be between ${ruleset.minPlayers} and ${ruleset.maxPlayers}.`,
    );
  }

  const usedTokens = new Set<string>();
  const players: PlayerState[] = options.players.map((p, idx) => {
    let token = p.token;
    if (usedTokens.has(token)) {
      const fallback = AVAILABLE_TOKENS.find((t) => !usedTokens.has(t.id));
      if (!fallback) throw new Error('Not enough unique tokens available.');
      token = fallback.id;
    }
    usedTokens.add(token);
    const tokenMeta = AVAILABLE_TOKENS.find((t) => t.id === token) ?? AVAILABLE_TOKENS[idx % AVAILABLE_TOKENS.length];

    return {
      id: p.id,
      userId: p.userId,
      name: p.name,
      avatar: p.avatar ?? tokenMeta.id,
      token,
      color: tokenMeta.color,
      isAI: Boolean(p.isAI),
      aiDifficulty: p.isAI ? (p.aiDifficulty ?? 'medium') : undefined,
      isConnected: true,
      disconnectedAt: null,
      aiTakeover: false,
      cash: ruleset.startingCash,
      position: 0,
      inDetention: false,
      detentionTurns: 0,
      getOutOfDetentionCards: [],
      bankrupt: false,
      bankruptcyRank: null,
      stats: {
        turnsTaken: 0,
        propertiesBought: 0,
        auctionsWon: 0,
        tradesCompleted: 0,
        rentCollected: 0,
        rentPaid: 0,
        housesBuilt: 0,
        highestCash: ruleset.startingCash,
      },
    };
  });

  const firstIndex =
    options.randomizeFirstPlayer === false
      ? 0
      : options.rng.nextInt(0, players.length - 1);

  const state: GameState = {
    matchId: options.matchId,
    mode: options.mode,
    ruleset,
    turnNumber: 1,
    currentPlayerIndex: firstIndex,
    phase: 'AWAITING_ROLL',
    consecutiveDoubles: 0,
    canRollAgain: false,
    lastDice: null,
    pendingBuySpaceIndex: null,
    lastDrawnCard: null,
    players,
    properties: createInitialProperties(),
    housesAvailable: ruleset.housesTotal,
    hotelsAvailable: ruleset.hotelsTotal,
    commonsPot: 0,
    fortuneDeck: shuffleArray(FORTUNE_CARDS.map((c) => c.id), options.rng),
    civicDeck: shuffleArray(CIVIC_CARDS.map((c) => c.id), options.rng),
    auction: null,
    pendingBankAuctionSpaces: [],
    pendingDebt: null,
    trades: [],
    events: [],
    winnerId: null,
    rankings: [],
    startedAt: now,
    endedAt: null,
    turnDeadlineAt: now + ruleset.turnTimeLimitSec * 1000,
    version: 1,
  };

  pushEvent(state, [], now, {
    type: 'GAME_STARTED',
    actorId: players[firstIndex].id,
    message: `Match started with ${players.length} players. ${players[firstIndex].name} rolls first.`,
  });

  return state;
}

function nextPhaseAfterLanding(state: GameState): TurnPhase {
  return state.canRollAgain && !getCurrentPlayer(state).inDetention
    ? 'AWAITING_ROLL'
    : 'AWAITING_END_TURN';
}

function sendToDetention(
  state: GameState,
  player: PlayerState,
  reason: string,
  newEvents: GameEvent[],
  now: number,
): void {
  player.position = DETENTION_INDEX;
  player.inDetention = true;
  player.detentionTurns = 0;
  state.consecutiveDoubles = 0;
  state.canRollAgain = false;
  state.pendingBuySpaceIndex = null;
  state.phase = 'AWAITING_END_TURN';
  pushEvent(state, newEvents, now, {
    type: 'SENT_TO_DETENTION',
    actorId: player.id,
    spaceIndex: DETENTION_INDEX,
    message: `${player.name} was sent to Detention (${reason}).`,
  });
}

function chargePlayer(
  state: GameState,
  debtor: PlayerState,
  creditorId: string | 'bank',
  amount: number,
  reason: string,
  resumePhase: TurnPhase,
  newEvents: GameEvent[],
  now: number,
  queuedDebts?: Array<{ creditorId: string | 'bank'; amount: number; reason: string }>,
): void {
  if (amount <= 0) {
    state.phase = resumePhase;
    return;
  }

  if (debtor.cash >= amount) {
    debtor.cash -= amount;
    if (creditorId === 'bank') {
      if (state.ruleset.freeParkingPot && reason.toLowerCase().includes('tax')) {
        state.commonsPot += amount;
      }
    } else {
      const creditor = getPlayer(state, creditorId);
      if (creditor && !creditor.bankrupt) {
        creditor.cash += amount;
        updateHighestCash(creditor);
        if (reason.toLowerCase().includes('rent')) {
          creditor.stats.rentCollected += amount;
          debtor.stats.rentPaid += amount;
        }
      }
    }

    pushEvent(state, newEvents, now, {
      type: reason.toLowerCase().includes('rent')
        ? 'RENT_PAID'
        : reason.toLowerCase().includes('tax') || reason.toLowerCase().includes('levy')
          ? 'TAX_PAID'
          : 'DEBT_SETTLED',
      actorId: debtor.id,
      targetId: creditorId === 'bank' ? undefined : creditorId,
      amount,
      message:
        creditorId === 'bank'
          ? `${debtor.name} paid $${amount} to the Bank (${reason}).`
          : `${debtor.name} paid $${amount} to ${getPlayer(state, creditorId)?.name ?? 'player'} (${reason}).`,
    });

    if (queuedDebts && queuedDebts.length > 0) {
      const [next, ...rest] = queuedDebts;
      chargePlayer(
        state,
        debtor,
        next.creditorId,
        next.amount,
        next.reason,
        resumePhase,
        newEvents,
        now,
        rest,
      );
      return;
    }

    state.phase = resumePhase;
    return;
  }

  // Insufficient cash: enter DEBT_RESOLUTION so player can liquidate or declare bankruptcy
  state.pendingDebt = {
    debtorId: debtor.id,
    creditorId,
    amount,
    reason,
    resumePhase,
    queuedDebts,
  };
  state.phase = 'DEBT_RESOLUTION';
  const maxLiquid = calculateMaxLiquidatableCash(state, debtor.id);
  pushEvent(state, newEvents, now, {
    type: 'DEBT_REQUIRED',
    actorId: debtor.id,
    targetId: creditorId === 'bank' ? undefined : creditorId,
    amount,
    message: `${debtor.name} owes $${amount} (${reason}) and must raise $${amount - debtor.cash}.${
      maxLiquid < amount ? ' Liquidation alone cannot cover this debt.' : ''
    }`,
  });
}

function startAuction(
  state: GameState,
  spaceIndex: number,
  triggeredBy: string | 'bank_bankruptcy',
  resumePhaseAfter: TurnPhase,
  newEvents: GameEvent[],
  now: number,
): void {
  const eligible = getActivePlayers(state).map((p) => p.id);
  const space = getSpace(spaceIndex);
  const auction: AuctionState = {
    id: `auc-${state.matchId}-${state.version}-${spaceIndex}`,
    spaceIndex,
    triggeredBy,
    currentBid: 0,
    highestBidderId: null,
    eligiblePlayerIds: eligible,
    passedPlayerIds: [],
    startedAt: now,
    endsAt: now + state.ruleset.auctionInitialDurationSec * 1000,
    bidHistory: [],
    resumePhaseAfter,
  };
  state.auction = auction;
  state.pendingBuySpaceIndex = null;
  state.phase = 'AUCTION';

  pushEvent(state, newEvents, now, {
    type: 'AUCTION_STARTED',
    spaceIndex,
    message: `Live auction started for ${space.name} (list price $${space.price}).`,
  });
}

function movePlayerTo(
  state: GameState,
  player: PlayerState,
  targetSpaceIndex: number,
  collectStartIfPassed: boolean,
  newEvents: GameEvent[],
  now: number,
): void {
  const oldPos = player.position;
  const normalizedTarget = ((targetSpaceIndex % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  const passedStart =
    collectStartIfPassed && (normalizedTarget < oldPos || normalizedTarget === 0);

  player.position = normalizedTarget;
  const space = getSpace(normalizedTarget);

  pushEvent(state, newEvents, now, {
    type: 'PLAYER_MOVED',
    actorId: player.id,
    spaceIndex: normalizedTarget,
    message: `${player.name} moved to ${space.name}.`,
    meta: { from: oldPos, to: normalizedTarget },
  });

  if (passedStart) {
    const salary =
      state.ruleset.startSalary +
      (normalizedTarget === 0 ? state.ruleset.landOnStartBonus : 0);
    player.cash += salary;
    updateHighestCash(player);
    pushEvent(state, newEvents, now, {
      type: 'START_SALARY',
      actorId: player.id,
      amount: salary,
      spaceIndex: 0,
      message: `${player.name} collected $${salary} passing Grand Start.`,
    });
  }
}

function resolveLanding(
  state: GameState,
  player: PlayerState,
  diceTotal: number,
  rng: RNG,
  newEvents: GameEvent[],
  now: number,
  rentOverride?: { transitMultiplier?: number; utilityMultiplier?: number },
): void {
  const space = getSpace(player.position);

  switch (space.type) {
    case 'start':
    case 'detention': {
      state.phase = nextPhaseAfterLanding(state);
      return;
    }

    case 'commons': {
      if (state.ruleset.freeParkingPot && state.commonsPot > 0) {
        const pot = state.commonsPot;
        state.commonsPot = 0;
        player.cash += pot;
        updateHighestCash(player);
        pushEvent(state, newEvents, now, {
          type: 'SYSTEM',
          actorId: player.id,
          amount: pot,
          spaceIndex: space.index,
          message: `${player.name} collected $${pot} from City Commons.`,
        });
      }
      state.phase = nextPhaseAfterLanding(state);
      return;
    }

    case 'go_to_detention': {
      sendToDetention(state, player, 'landed on Go to Detention', newEvents, now);
      return;
    }

    case 'tax': {
      const amount = space.taxAmount ?? 100;
      chargePlayer(
        state,
        player,
        'bank',
        amount,
        space.name,
        nextPhaseAfterLanding(state),
        newEvents,
        now,
      );
      return;
    }

    case 'fortune':
    case 'civic': {
      drawAndApplyCard(state, player, space.type, diceTotal, rng, newEvents, now);
      return;
    }

    case 'street':
    case 'transit':
    case 'utility': {
      const prop = state.properties[space.index];
      if (!prop.ownerId) {
        state.pendingBuySpaceIndex = space.index;
        state.phase = 'AWAITING_BUY_DECISION';
        return;
      }
      if (prop.ownerId === player.id || prop.mortgaged) {
        state.phase = nextPhaseAfterLanding(state);
        return;
      }
      const rent = calculateRent(state, space.index, diceTotal, rentOverride);
      if (rent > 0) {
        chargePlayer(
          state,
          player,
          prop.ownerId,
          rent,
          `Rent for ${space.name}`,
          nextPhaseAfterLanding(state),
          newEvents,
          now,
        );
      } else {
        state.phase = nextPhaseAfterLanding(state);
      }
      return;
    }
  }
}

function drawAndApplyCard(
  state: GameState,
  player: PlayerState,
  deckType: 'fortune' | 'civic',
  diceTotal: number,
  rng: RNG,
  newEvents: GameEvent[],
  now: number,
): void {
  const deck = deckType === 'fortune' ? state.fortuneDeck : state.civicDeck;
  if (deck.length === 0) {
    const refill = (deckType === 'fortune' ? FORTUNE_CARDS : CIVIC_CARDS)
      .filter((c) => c.effect.kind !== 'get_out_free')
      .map((c) => c.id);
    deck.push(...shuffleArray(refill, rng));
  }

  const cardId = deck.shift()!;
  const card = CARD_BY_ID[cardId];
  if (card.effect.kind !== 'get_out_free') {
    deck.push(cardId);
  }

  state.lastDrawnCard = { card, playerId: player.id, at: now };
  pushEvent(state, newEvents, now, {
    type: 'CARD_DRAWN',
    actorId: player.id,
    spaceIndex: player.position,
    message: `${player.name} drew ${deckType === 'fortune' ? 'Fortune' : 'Civic Fund'}: "${card.title}" — ${card.description}`,
    meta: { cardId: card.id, deck: deckType, title: card.title },
  });

  const effect = card.effect;
  switch (effect.kind) {
    case 'collect': {
      player.cash += effect.amount;
      updateHighestCash(player);
      state.phase = nextPhaseAfterLanding(state);
      return;
    }
    case 'pay': {
      chargePlayer(
        state,
        player,
        'bank',
        effect.amount,
        card.title,
        nextPhaseAfterLanding(state),
        newEvents,
        now,
      );
      return;
    }
    case 'get_out_free': {
      player.getOutOfDetentionCards.push(deckType);
      state.phase = nextPhaseAfterLanding(state);
      return;
    }
    case 'go_to_detention': {
      sendToDetention(state, player, card.title, newEvents, now);
      return;
    }
    case 'move_to': {
      movePlayerTo(state, player, effect.spaceIndex, effect.collectStartIfPassed, newEvents, now);
      resolveLanding(state, player, diceTotal, rng, newEvents, now);
      return;
    }
    case 'move_relative': {
      const target = (player.position + effect.delta + BOARD_SIZE) % BOARD_SIZE;
      // Moving backward does not collect Start salary
      movePlayerTo(state, player, target, false, newEvents, now);
      resolveLanding(state, player, diceTotal, rng, newEvents, now);
      return;
    }
    case 'move_nearest': {
      const { spaceIndex, passedStart } = findNearestSpaceOfType(
        player.position,
        effect.targetType,
      );
      movePlayerTo(state, player, spaceIndex, passedStart, newEvents, now);
      if (effect.targetType === 'utility') {
        const prop = state.properties[spaceIndex];
        if (prop.ownerId && prop.ownerId !== player.id && !prop.mortgaged) {
          const d1 = rng.nextInt(1, 6);
          const d2 = rng.nextInt(1, 6);
          const specialRoll = d1 + d2;
          pushEvent(state, newEvents, now, {
            type: 'DICE_ROLLED',
            actorId: player.id,
            message: `${player.name} rolled ${d1} + ${d2} = ${specialRoll} for Utility assessment.`,
            meta: { die1: d1, die2: d2, special: true },
          });
          resolveLanding(state, player, specialRoll, rng, newEvents, now, {
            utilityMultiplier: effect.rentMultiplier,
          });
          return;
        }
        resolveLanding(state, player, diceTotal, rng, newEvents, now);
        return;
      } else {
        resolveLanding(state, player, diceTotal, rng, newEvents, now, {
          transitMultiplier: effect.rentMultiplier,
        });
        return;
      }
    }
    case 'repairs': {
      const { houses, hotels } = countPlayerBuildings(state, player.id);
      const total = houses * effect.perHouse + hotels * effect.perHotel;
      if (total > 0) {
        chargePlayer(
          state,
          player,
          'bank',
          total,
          `${card.title} (${houses} houses, ${hotels} hotels)`,
          nextPhaseAfterLanding(state),
          newEvents,
          now,
        );
      } else {
        state.phase = nextPhaseAfterLanding(state);
      }
      return;
    }
    case 'pay_each_player': {
      const others = getActivePlayers(state).filter((p) => p.id !== player.id);
      if (others.length === 0) {
        state.phase = nextPhaseAfterLanding(state);
        return;
      }
      const debts = others.map((o) => ({
        creditorId: o.id as string | 'bank',
        amount: effect.amount,
        reason: card.title,
      }));
      const [first, ...rest] = debts;
      chargePlayer(
        state,
        player,
        first.creditorId,
        first.amount,
        first.reason,
        nextPhaseAfterLanding(state),
        newEvents,
        now,
        rest,
      );
      return;
    }
    case 'collect_each_player': {
      const others = getActivePlayers(state).filter((p) => p.id !== player.id);
      let totalCollected = 0;
      for (const other of others) {
        const payable = Math.min(other.cash, effect.amount);
        other.cash -= payable;
        player.cash += payable;
        totalCollected += payable;
      }
      updateHighestCash(player);
      if (totalCollected > 0) {
        pushEvent(state, newEvents, now, {
          type: 'SYSTEM',
          actorId: player.id,
          amount: totalCollected,
          message: `${player.name} collected $${totalCollected} across all players (${card.title}).`,
        });
      }
      state.phase = nextPhaseAfterLanding(state);
      return;
    }
  }
}

function advanceToNextActivePlayer(state: GameState, newEvents: GameEvent[], now: number): void {
  const active = getActivePlayers(state);
  if (active.length <= 1) {
    finishGame(state, newEvents, now);
    return;
  }

  let nextIdx = state.currentPlayerIndex;
  for (let i = 0; i < state.players.length; i++) {
    nextIdx = (nextIdx + 1) % state.players.length;
    if (!state.players[nextIdx].bankrupt) {
      break;
    }
  }

  state.currentPlayerIndex = nextIdx;
  state.turnNumber += 1;
  state.consecutiveDoubles = 0;
  state.canRollAgain = false;
  state.pendingBuySpaceIndex = null;
  state.phase = 'AWAITING_ROLL';
  state.turnDeadlineAt = now + state.ruleset.turnTimeLimitSec * 1000;
}

function computeRankings(state: GameState): FinalRanking[] {
  const list = state.players.map((p) => ({
    rank: 1,
    playerId: p.id,
    userId: p.userId,
    name: p.name,
    token: p.token,
    netWorth: calculateNetWorth(state, p.id),
    cash: p.cash,
    propertiesOwned: getPlayerProperties(state, p.id).length,
    bankrupt: p.bankrupt,
    bankruptcyRank: p.bankruptcyRank,
    stats: { ...p.stats },
  }));

  list.sort((a, b) => {
    if (a.bankrupt !== b.bankrupt) return a.bankrupt ? 1 : -1;
    if (!a.bankrupt && !b.bankrupt) {
      return b.netWorth - a.netWorth;
    }
    return (a.bankruptcyRank ?? 99) - (b.bankruptcyRank ?? 99);
  });

  return list.map((item, idx) => ({
    rank: idx + 1,
    playerId: item.playerId,
    userId: item.userId,
    name: item.name,
    token: item.token,
    netWorth: item.netWorth,
    cash: item.cash,
    propertiesOwned: item.propertiesOwned,
    bankrupt: item.bankrupt,
    stats: item.stats,
  }));
}

function finishGame(state: GameState, newEvents: GameEvent[], now: number): void {
  state.phase = 'GAME_OVER';
  state.endedAt = now;
  state.turnDeadlineAt = null;
  state.auction = null;
  state.pendingDebt = null;
  state.pendingBuySpaceIndex = null;
  state.rankings = computeRankings(state);
  state.winnerId = state.rankings[0]?.playerId ?? null;

  const winner = state.players.find((p) => p.id === state.winnerId);
  pushEvent(state, newEvents, now, {
    type: 'GAME_OVER',
    actorId: state.winnerId ?? undefined,
    message: winner
      ? `${winner.name} wins the match with $${state.rankings[0].netWorth} net worth!`
      : 'Match concluded.',
  });
}

function settleAuction(state: GameState, newEvents: GameEvent[], now: number): void {
  const auction = state.auction;
  if (!auction) return;
  const space = getSpace(auction.spaceIndex);
  const prop = state.properties[auction.spaceIndex];

  if (auction.highestBidderId && auction.currentBid > 0) {
    const winner = getPlayer(state, auction.highestBidderId);
    if (winner && !winner.bankrupt && winner.cash >= auction.currentBid) {
      winner.cash -= auction.currentBid;
      prop.ownerId = winner.id;
      prop.mortgaged = false;
      prop.houses = 0;
      winner.stats.propertiesBought += 1;
      winner.stats.auctionsWon += 1;

      pushEvent(state, newEvents, now, {
        type: 'AUCTION_WON',
        actorId: winner.id,
        spaceIndex: space.index,
        amount: auction.currentBid,
        message: `${winner.name} won the auction for ${space.name} at $${auction.currentBid}!`,
      });
    }
  } else {
    pushEvent(state, newEvents, now, {
      type: 'AUCTION_NO_BIDS',
      spaceIndex: space.index,
      message: `No bids placed for ${space.name}. Property remains with the Bank.`,
    });
  }

  const resumePhase = auction.resumePhaseAfter;
  state.auction = null;

  if (state.pendingBankAuctionSpaces.length > 0) {
    const nextSpace = state.pendingBankAuctionSpaces.shift()!;
    startAuction(state, nextSpace, 'bank_bankruptcy', resumePhase, newEvents, now);
    return;
  }

  if (getCurrentPlayer(state).bankrupt) {
    advanceToNextActivePlayer(state, newEvents, now);
    return;
  }

  state.phase = resumePhase;
  state.turnDeadlineAt = now + state.ruleset.turnTimeLimitSec * 1000;
}

function validateTradeContent(
  state: GameState,
  proposer: PlayerState,
  recipient: PlayerState,
  offerCash: number,
  offerProperties: number[],
  offerJailCards: number,
  requestCash: number,
  requestProperties: number[],
  requestJailCards: number,
): string | null {
  if (proposer.id === recipient.id) return 'Cannot trade with yourself.';
  if (proposer.bankrupt || recipient.bankrupt) return 'Cannot trade with a bankrupt player.';

  if (!Number.isInteger(offerCash) || offerCash < 0 || !Number.isInteger(requestCash) || requestCash < 0) {
    return 'Cash amounts must be non-negative whole numbers.';
  }
  if (!Number.isInteger(offerJailCards) || offerJailCards < 0 || !Number.isInteger(requestJailCards) || requestJailCards < 0) {
    return 'Card counts must be non-negative whole numbers.';
  }

  const hasAnyAsset =
    offerCash > 0 ||
    offerProperties.length > 0 ||
    offerJailCards > 0 ||
    requestCash > 0 ||
    requestProperties.length > 0 ||
    requestJailCards > 0;
  if (!hasAnyAsset) return 'Trade must include at least one asset.';

  if (proposer.cash < offerCash) return 'Proposer does not have enough cash.';
  if (recipient.cash < requestCash) return 'Recipient does not have enough cash.';
  if (proposer.getOutOfDetentionCards.length < offerJailCards) {
    return 'Proposer does not hold enough Get Out of Detention cards.';
  }
  if (recipient.getOutOfDetentionCards.length < requestJailCards) {
    return 'Recipient does not hold enough Get Out of Detention cards.';
  }

  const offerSet = new Set(offerProperties);
  const reqSet = new Set(requestProperties);
  if (offerSet.size !== offerProperties.length || reqSet.size !== requestProperties.length) {
    return 'Duplicate properties in trade offer.';
  }

  let recipientMortgageFees = 0;
  for (const idx of offerProperties) {
    const prop = state.properties[idx];
    const space = getSpace(idx);
    if (!prop || prop.ownerId !== proposer.id) {
      return `Proposer does not own ${space.name}.`;
    }
    if (space.colorGroup && colorGroupHasBuildings(state, space.colorGroup)) {
      return `Must sell all buildings in ${COLOR_GROUPS[space.colorGroup].name} before trading ${space.name}.`;
    }
    if (prop.mortgaged) {
      recipientMortgageFees += getMortgageTransferFee(state, idx);
    }
  }

  let proposerMortgageFees = 0;
  for (const idx of requestProperties) {
    const prop = state.properties[idx];
    const space = getSpace(idx);
    if (!prop || prop.ownerId !== recipient.id) {
      return `Recipient does not own ${space.name}.`;
    }
    if (space.colorGroup && colorGroupHasBuildings(state, space.colorGroup)) {
      return `Must sell all buildings in ${COLOR_GROUPS[space.colorGroup].name} before trading ${space.name}.`;
    }
    if (prop.mortgaged) {
      proposerMortgageFees += getMortgageTransferFee(state, idx);
    }
  }

  // Check post-trade cash can cover mandatory 10% mortgage transfer fees
  if (proposer.cash - offerCash + requestCash < proposerMortgageFees) {
    return `Proposer needs $${proposerMortgageFees} to cover mortgaged property transfer fees.`;
  }
  if (recipient.cash - requestCash + offerCash < recipientMortgageFees) {
    return `Recipient needs $${recipientMortgageFees} to cover mortgaged property transfer fees.`;
  }

  return null;
}

export function applyAction(
  prevState: GameState,
  action: GameAction,
  rng: RNG,
  now = Date.now(),
): ActionResult {
  const state = cloneState(prevState);
  const newEvents: GameEvent[] = [];

  const fail = (error: string): ActionResult => ({
    ok: false,
    error,
    state: prevState,
    newEvents: [],
  });

  if (state.phase === 'GAME_OVER') {
    return fail('This match has already ended.');
  }

  state.version += 1;

  switch (action.type) {
    case 'ROLL_DICE': {
      const current = getCurrentPlayer(state);
      if (state.phase !== 'AWAITING_ROLL') return fail('Cannot roll dice right now.');
      if (action.playerId !== current.id) return fail('It is not your turn.');

      const die1 = rng.nextInt(1, 6);
      const die2 = rng.nextInt(1, 6);
      const total = die1 + die2;
      const isDoubles = die1 === die2;
      state.lastDice = { die1, die2, total, isDoubles };
      current.stats.turnsTaken += 1;

      pushEvent(state, newEvents, now, {
        type: 'DICE_ROLLED',
        actorId: current.id,
        message: `${current.name} rolled ${die1} + ${die2} = ${total}${isDoubles ? ' (Doubles!)' : ''}.`,
        meta: { die1, die2, total, isDoubles },
      });

      // Detention roll handling
      if (current.inDetention) {
        if (isDoubles) {
          current.inDetention = false;
          current.detentionTurns = 0;
          state.canRollAgain = false; // Official rule: no extra roll on doubles out of Detention
          pushEvent(state, newEvents, now, {
            type: 'RELEASED_FROM_DETENTION',
            actorId: current.id,
            message: `${current.name} rolled doubles and was released from Detention!`,
          });
          movePlayerTo(state, current, current.position + total, true, newEvents, now);
          resolveLanding(state, current, total, rng, newEvents, now);
          return { ok: true, state, newEvents };
        }

        current.detentionTurns += 1;
        if (current.detentionTurns >= state.ruleset.maxDetentionTurns) {
          current.inDetention = false;
          current.detentionTurns = 0;
          state.canRollAgain = false;
          const bail = state.ruleset.detentionBail;
          pushEvent(state, newEvents, now, {
            type: 'RELEASED_FROM_DETENTION',
            actorId: current.id,
            amount: bail,
            message: `${current.name} completed 3 turns in Detention and must pay $${bail} bail.`,
          });
          if (current.cash >= bail) {
            current.cash -= bail;
            movePlayerTo(state, current, current.position + total, true, newEvents, now);
            resolveLanding(state, current, total, rng, newEvents, now);
          } else {
            // Move out and resolve mandatory bail debt
            movePlayerTo(state, current, current.position + total, true, newEvents, now);
            chargePlayer(
              state,
              current,
              'bank',
              bail,
              'Mandatory Detention bail',
              'AWAITING_END_TURN',
              newEvents,
              now,
            );
          }
          return { ok: true, state, newEvents };
        }

        state.canRollAgain = false;
        state.phase = 'AWAITING_END_TURN';
        return { ok: true, state, newEvents };
      }

      // Standard movement
      if (isDoubles) {
        state.consecutiveDoubles += 1;
        if (state.consecutiveDoubles >= 3) {
          sendToDetention(state, current, 'rolled three consecutive doubles', newEvents, now);
          return { ok: true, state, newEvents };
        }
        state.canRollAgain = true;
      } else {
        state.consecutiveDoubles = 0;
        state.canRollAgain = false;
      }

      movePlayerTo(state, current, current.position + total, true, newEvents, now);
      resolveLanding(state, current, total, rng, newEvents, now);
      return { ok: true, state, newEvents };
    }

    case 'PAY_DETENTION_BAIL': {
      const current = getCurrentPlayer(state);
      if (state.phase !== 'AWAITING_ROLL') return fail('Bail can only be paid before rolling.');
      if (action.playerId !== current.id) return fail('It is not your turn.');
      if (!current.inDetention) return fail('You are not in Detention.');
      const bail = state.ruleset.detentionBail;
      if (current.cash < bail) return fail(`Insufficient funds to pay $${bail} bail.`);

      current.cash -= bail;
      current.inDetention = false;
      current.detentionTurns = 0;
      pushEvent(state, newEvents, now, {
        type: 'RELEASED_FROM_DETENTION',
        actorId: current.id,
        amount: bail,
        message: `${current.name} paid $${bail} bail and left Detention.`,
      });
      return { ok: true, state, newEvents };
    }

    case 'USE_DETENTION_CARD': {
      const current = getCurrentPlayer(state);
      if (state.phase !== 'AWAITING_ROLL') return fail('Release pass can only be used before rolling.');
      if (action.playerId !== current.id) return fail('It is not your turn.');
      if (!current.inDetention) return fail('You are not in Detention.');
      if (current.getOutOfDetentionCards.length === 0) {
        return fail('You do not have a Get Out of Detention pass.');
      }

      const deckType = current.getOutOfDetentionCards.shift()!;
      const cardId = deckType === 'fortune' ? 'fortune-08' : 'civic-05';
      if (deckType === 'fortune') state.fortuneDeck.push(cardId);
      else state.civicDeck.push(cardId);

      current.inDetention = false;
      current.detentionTurns = 0;
      pushEvent(state, newEvents, now, {
        type: 'RELEASED_FROM_DETENTION',
        actorId: current.id,
        message: `${current.name} used a Release Pass to leave Detention free of charge.`,
      });
      return { ok: true, state, newEvents };
    }

    case 'BUY_PROPERTY': {
      const current = getCurrentPlayer(state);
      if (state.phase !== 'AWAITING_BUY_DECISION' || state.pendingBuySpaceIndex === null) {
        return fail('No property available to buy right now.');
      }
      if (action.playerId !== current.id) return fail('It is not your turn.');

      const space = getSpace(state.pendingBuySpaceIndex);
      const prop = state.properties[space.index];
      if (!prop || prop.ownerId !== null || !space.price) {
        return fail('Property is not available for purchase.');
      }
      if (current.cash < space.price) {
        return fail(`Insufficient cash to purchase ${space.name} ($${space.price}).`);
      }

      current.cash -= space.price;
      prop.ownerId = current.id;
      prop.mortgaged = false;
      prop.houses = 0;
      current.stats.propertiesBought += 1;
      state.pendingBuySpaceIndex = null;
      state.phase = nextPhaseAfterLanding(state);

      pushEvent(state, newEvents, now, {
        type: 'PROPERTY_BOUGHT',
        actorId: current.id,
        spaceIndex: space.index,
        amount: space.price,
        message: `${current.name} purchased ${space.name} for $${space.price}.`,
      });
      return { ok: true, state, newEvents };
    }

    case 'DECLINE_PROPERTY': {
      const current = getCurrentPlayer(state);
      if (state.phase !== 'AWAITING_BUY_DECISION' || state.pendingBuySpaceIndex === null) {
        return fail('No property decision pending.');
      }
      if (action.playerId !== current.id) return fail('It is not your turn.');

      const spaceIndex = state.pendingBuySpaceIndex;
      const resumePhase = nextPhaseAfterLanding(state);
      if (state.ruleset.auctionsEnabled) {
        startAuction(state, spaceIndex, current.id, resumePhase, newEvents, now);
      } else {
        state.pendingBuySpaceIndex = null;
        state.phase = resumePhase;
      }
      return { ok: true, state, newEvents };
    }

    case 'PLACE_BID': {
      if (state.phase !== 'AUCTION' || !state.auction) {
        return fail('No auction is currently active.');
      }
      const auction = state.auction;
      const player = getPlayer(state, action.playerId);
      if (!player || player.bankrupt) return fail('Invalid bidder.');
      if (!auction.eligiblePlayerIds.includes(player.id)) {
        return fail('You are not eligible for this auction.');
      }
      if (auction.passedPlayerIds.includes(player.id)) {
        return fail('You have already passed on this auction.');
      }
      if (auction.highestBidderId === player.id) {
        return fail('You are already the highest bidder.');
      }
      if (!Number.isInteger(action.amount) || action.amount < 1) {
        return fail('Bid must be a positive whole dollar amount.');
      }
      if (action.amount <= auction.currentBid) {
        return fail(`Bid must exceed current bid of $${auction.currentBid}.`);
      }
      if (player.cash < action.amount) {
        return fail(`Insufficient cash for bid of $${action.amount}.`);
      }

      auction.currentBid = action.amount;
      auction.highestBidderId = player.id;
      auction.bidHistory.push({ playerId: player.id, amount: action.amount, at: now });

      const minEnd = now + state.ruleset.auctionExtendDurationSec * 1000;
      if (auction.endsAt < minEnd) {
        auction.endsAt = minEnd;
      }

      pushEvent(state, newEvents, now, {
        type: 'AUCTION_BID',
        actorId: player.id,
        spaceIndex: auction.spaceIndex,
        amount: action.amount,
        message: `${player.name} bid $${action.amount} on ${getSpace(auction.spaceIndex).name}.`,
      });

      // If all other eligible players already passed, settle immediately
      const remainingCompetitors = auction.eligiblePlayerIds.filter(
        (id) => id !== player.id && !auction.passedPlayerIds.includes(id),
      );
      if (remainingCompetitors.length === 0) {
        settleAuction(state, newEvents, now);
      }

      return { ok: true, state, newEvents };
    }

    case 'PASS_AUCTION': {
      if (state.phase !== 'AUCTION' || !state.auction) {
        return fail('No auction is currently active.');
      }
      const auction = state.auction;
      const player = getPlayer(state, action.playerId);
      if (!player || !auction.eligiblePlayerIds.includes(player.id)) {
        return fail('You are not eligible for this auction.');
      }
      if (auction.highestBidderId === player.id) {
        return fail('Highest bidder cannot pass.');
      }
      if (!auction.passedPlayerIds.includes(player.id)) {
        auction.passedPlayerIds.push(player.id);
        pushEvent(state, newEvents, now, {
          type: 'AUCTION_PASS',
          actorId: player.id,
          spaceIndex: auction.spaceIndex,
          message: `${player.name} passed on ${getSpace(auction.spaceIndex).name}.`,
        });
      }

      const activeBidders = auction.eligiblePlayerIds.filter(
        (id) => !auction.passedPlayerIds.includes(id),
      );
      if (
        activeBidders.length === 0 ||
        (activeBidders.length === 1 && auction.highestBidderId === activeBidders[0])
      ) {
        settleAuction(state, newEvents, now);
      }

      return { ok: true, state, newEvents };
    }

    case 'FINALIZE_AUCTION': {
      if (state.phase !== 'AUCTION' || !state.auction) {
        return fail('No auction to finalize.');
      }
      if (!action.force && now < state.auction.endsAt) {
        return fail('Auction timer has not expired yet.');
      }
      settleAuction(state, newEvents, now);
      return { ok: true, state, newEvents };
    }

    case 'BUILD_HOUSE': {
      if (state.phase === 'AUCTION') {
        return fail('Cannot build during an active auction.');
      }
      const current = getCurrentPlayer(state);
      if (action.playerId !== current.id) {
        return fail('You can only build on your own turn.');
      }
      if (state.phase === 'DEBT_RESOLUTION') {
        return fail('Resolve your outstanding debt before building.');
      }

      const check = canBuildOnSpace(state, action.playerId, action.spaceIndex);
      if (!check.allowed) return fail(check.reason ?? 'Cannot build here.');

      const space = getSpace(action.spaceIndex);
      const prop = state.properties[action.spaceIndex];
      const player = getPlayer(state, action.playerId)!;
      const cost = space.houseCost!;

      player.cash -= cost;
      if (prop.houses === 4) {
        prop.houses = 5;
        state.hotelsAvailable -= 1;
        state.housesAvailable += 4;
      } else {
        prop.houses += 1;
        state.housesAvailable -= 1;
      }
      player.stats.housesBuilt += 1;

      pushEvent(state, newEvents, now, {
        type: 'BUILDING_BUILT',
        actorId: player.id,
        spaceIndex: space.index,
        amount: cost,
        message:
          prop.houses === 5
            ? `${player.name} upgraded ${space.name} to a Hotel for $${cost}.`
            : `${player.name} built house #${prop.houses} on ${space.name} for $${cost}.`,
      });
      return { ok: true, state, newEvents };
    }

    case 'SELL_HOUSE': {
      if (state.phase === 'AUCTION') {
        return fail('Cannot sell buildings during an active auction.');
      }
      const allowedActor =
        state.phase === 'DEBT_RESOLUTION'
          ? state.pendingDebt?.debtorId
          : getCurrentPlayer(state).id;
      if (action.playerId !== allowedActor) {
        return fail('You can only sell buildings on your turn or when resolving debt.');
      }

      const check = canSellBuildingOnSpace(state, action.playerId, action.spaceIndex);
      if (!check.allowed) return fail(check.reason ?? 'Cannot sell building here.');

      const space = getSpace(action.spaceIndex);
      const prop = state.properties[action.spaceIndex];
      const player = getPlayer(state, action.playerId)!;
      const oldLevel = prop.houses;
      const newLevel = check.downgradeTo!;
      const levelsSold = oldLevel - newLevel;
      const refund = levelsSold * Math.floor(space.houseCost! / 2);

      prop.houses = newLevel;
      state.hotelsAvailable += check.hotelsReturnedToBank ?? 0;
      state.housesAvailable += check.housesReturnedToBank ?? 0;
      player.cash += refund;
      updateHighestCash(player);

      pushEvent(state, newEvents, now, {
        type: 'BUILDING_SOLD',
        actorId: player.id,
        spaceIndex: space.index,
        amount: refund,
        message: `${player.name} sold building(s) on ${space.name} for $${refund}.`,
      });
      return { ok: true, state, newEvents };
    }

    case 'MORTGAGE_PROPERTY': {
      if (state.phase === 'AUCTION') {
        return fail('Cannot mortgage during an active auction.');
      }
      const allowedActor =
        state.phase === 'DEBT_RESOLUTION'
          ? state.pendingDebt?.debtorId
          : getCurrentPlayer(state).id;
      if (action.playerId !== allowedActor) {
        return fail('You can only mortgage properties on your turn or when resolving debt.');
      }

      const check = canMortgageSpace(state, action.playerId, action.spaceIndex);
      if (!check.allowed) return fail(check.reason ?? 'Cannot mortgage property.');

      const space = getSpace(action.spaceIndex);
      const prop = state.properties[action.spaceIndex];
      const player = getPlayer(state, action.playerId)!;
      const value = space.mortgageValue!;

      prop.mortgaged = true;
      player.cash += value;
      updateHighestCash(player);

      pushEvent(state, newEvents, now, {
        type: 'PROPERTY_MORTGAGED',
        actorId: player.id,
        spaceIndex: space.index,
        amount: value,
        message: `${player.name} mortgaged ${space.name} for $${value}.`,
      });
      return { ok: true, state, newEvents };
    }

    case 'UNMORTGAGE_PROPERTY': {
      if (state.phase === 'AUCTION' || state.phase === 'DEBT_RESOLUTION') {
        return fail('Cannot unmortgage properties right now.');
      }
      if (action.playerId !== getCurrentPlayer(state).id) {
        return fail('You can only unmortgage properties on your turn.');
      }

      const check = canUnmortgageSpace(state, action.playerId, action.spaceIndex);
      if (!check.allowed) return fail(check.reason ?? 'Cannot unmortgage property.');

      const space = getSpace(action.spaceIndex);
      const prop = state.properties[action.spaceIndex];
      const player = getPlayer(state, action.playerId)!;
      const cost = getUnmortgageCost(state, space.index);

      player.cash -= cost;
      prop.mortgaged = false;

      pushEvent(state, newEvents, now, {
        type: 'PROPERTY_UNMORTGAGED',
        actorId: player.id,
        spaceIndex: space.index,
        amount: cost,
        message: `${player.name} unmortgaged ${space.name} for $${cost}.`,
      });
      return { ok: true, state, newEvents };
    }

    case 'PROPOSE_TRADE': {
      if (state.phase === 'AUCTION') {
        return fail('Cannot propose trades during an auction.');
      }
      const proposer = getPlayer(state, action.playerId);
      const recipient = getPlayer(state, action.recipientId);
      if (!proposer || !recipient) return fail('Invalid trade participants.');

      const pendingByProposer = state.trades.filter(
        (t) => t.proposerId === proposer.id && t.status === 'pending',
      );
      if (pendingByProposer.length >= 3) {
        return fail('Maximum 3 pending trade proposals allowed at once.');
      }

      const err = validateTradeContent(
        state,
        proposer,
        recipient,
        action.offerCash,
        action.offerProperties,
        action.offerJailCards,
        action.requestCash,
        action.requestProperties,
        action.requestJailCards,
      );
      if (err) return fail(err);

      const trade: TradeOffer = {
        id: `trd-${state.matchId}-${state.version}-${state.trades.length + 1}`,
        proposerId: proposer.id,
        recipientId: recipient.id,
        offerCash: action.offerCash,
        offerProperties: [...action.offerProperties],
        offerJailCards: action.offerJailCards,
        requestCash: action.requestCash,
        requestProperties: [...action.requestProperties],
        requestJailCards: action.requestJailCards,
        status: 'pending',
        createdAt: now,
      };
      state.trades.push(trade);

      pushEvent(state, newEvents, now, {
        type: 'TRADE_PROPOSED',
        actorId: proposer.id,
        targetId: recipient.id,
        message: `${proposer.name} proposed a trade to ${recipient.name}.`,
        meta: { tradeId: trade.id },
      });
      return { ok: true, state, newEvents };
    }

    case 'ACCEPT_TRADE': {
      const trade = state.trades.find((t) => t.id === action.tradeId);
      if (!trade || trade.status !== 'pending') {
        return fail('Trade offer is no longer active.');
      }
      if (trade.recipientId !== action.playerId) {
        return fail('Only the recipient can accept this trade.');
      }
      const proposer = getPlayer(state, trade.proposerId)!;
      const recipient = getPlayer(state, trade.recipientId)!;

      const err = validateTradeContent(
        state,
        proposer,
        recipient,
        trade.offerCash,
        trade.offerProperties,
        trade.offerJailCards,
        trade.requestCash,
        trade.requestProperties,
        trade.requestJailCards,
      );
      if (err) {
        trade.status = 'cancelled';
        return fail(`Trade is no longer valid: ${err}`);
      }

      // Atomic transfer
      proposer.cash = proposer.cash - trade.offerCash + trade.requestCash;
      recipient.cash = recipient.cash - trade.requestCash + trade.offerCash;

      for (const idx of trade.offerProperties) {
        state.properties[idx].ownerId = recipient.id;
        if (state.properties[idx].mortgaged) {
          recipient.cash -= getMortgageTransferFee(state, idx);
        }
      }
      for (const idx of trade.requestProperties) {
        state.properties[idx].ownerId = proposer.id;
        if (state.properties[idx].mortgaged) {
          proposer.cash -= getMortgageTransferFee(state, idx);
        }
      }

      for (let i = 0; i < trade.offerJailCards; i++) {
        const card = proposer.getOutOfDetentionCards.shift()!;
        recipient.getOutOfDetentionCards.push(card);
      }
      for (let i = 0; i < trade.requestJailCards; i++) {
        const card = recipient.getOutOfDetentionCards.shift()!;
        proposer.getOutOfDetentionCards.push(card);
      }

      updateHighestCash(proposer);
      updateHighestCash(recipient);
      proposer.stats.tradesCompleted += 1;
      recipient.stats.tradesCompleted += 1;
      trade.status = 'accepted';

      // Cancel any other pending trades touching transferred properties
      const movedProps = new Set([...trade.offerProperties, ...trade.requestProperties]);
      for (const other of state.trades) {
        if (other.id !== trade.id && other.status === 'pending') {
          const touches =
            other.offerProperties.some((p) => movedProps.has(p)) ||
            other.requestProperties.some((p) => movedProps.has(p));
          if (touches) other.status = 'cancelled';
        }
      }

      pushEvent(state, newEvents, now, {
        type: 'TRADE_ACCEPTED',
        actorId: recipient.id,
        targetId: proposer.id,
        message: `${recipient.name} accepted ${proposer.name}'s trade deal!`,
        meta: { tradeId: trade.id },
      });
      return { ok: true, state, newEvents };
    }

    case 'REJECT_TRADE': {
      const trade = state.trades.find((t) => t.id === action.tradeId);
      if (!trade || trade.status !== 'pending') return fail('Trade offer not found.');
      if (trade.recipientId !== action.playerId) return fail('Only the recipient can reject.');
      trade.status = 'rejected';
      const recipient = getPlayer(state, trade.recipientId)!;
      const proposer = getPlayer(state, trade.proposerId)!;
      pushEvent(state, newEvents, now, {
        type: 'TRADE_REJECTED',
        actorId: recipient.id,
        targetId: proposer.id,
        message: `${recipient.name} declined ${proposer.name}'s trade proposal.`,
        meta: { tradeId: trade.id },
      });
      return { ok: true, state, newEvents };
    }

    case 'CANCEL_TRADE': {
      const trade = state.trades.find((t) => t.id === action.tradeId);
      if (!trade || trade.status !== 'pending') return fail('Trade offer not found.');
      if (trade.proposerId !== action.playerId) return fail('Only the proposer can cancel.');
      trade.status = 'cancelled';
      const proposer = getPlayer(state, trade.proposerId)!;
      pushEvent(state, newEvents, now, {
        type: 'TRADE_CANCELLED',
        actorId: proposer.id,
        message: `${proposer.name} cancelled their trade proposal.`,
        meta: { tradeId: trade.id },
      });
      return { ok: true, state, newEvents };
    }

    case 'PAY_DEBT': {
      if (state.phase !== 'DEBT_RESOLUTION' || !state.pendingDebt) {
        return fail('No outstanding debt to pay.');
      }
      if (action.playerId !== state.pendingDebt.debtorId) {
        return fail('Only the debtor can pay this debt.');
      }
      const debtor = getPlayer(state, state.pendingDebt.debtorId)!;
      if (debtor.cash < state.pendingDebt.amount) {
        return fail(`You still need $${state.pendingDebt.amount - debtor.cash} more to pay this debt.`);
      }

      const debt = state.pendingDebt;
      state.pendingDebt = null;
      chargePlayer(
        state,
        debtor,
        debt.creditorId,
        debt.amount,
        debt.reason,
        debt.resumePhase,
        newEvents,
        now,
        debt.queuedDebts,
      );
      return { ok: true, state, newEvents };
    }

    case 'DECLARE_BANKRUPTCY': {
      const player = getPlayer(state, action.playerId);
      if (!player || player.bankrupt) return fail('Invalid player.');
      const isDebtor =
        state.phase === 'DEBT_RESOLUTION' && state.pendingDebt?.debtorId === player.id;
      const isOwnTurn = getCurrentPlayer(state).id === player.id && state.phase !== 'AUCTION';
      if (!isDebtor && !isOwnTurn) {
        return fail('You can only declare bankruptcy during your turn or when unable to pay a debt.');
      }

      const creditorId: string | 'bank' = isDebtor ? state.pendingDebt!.creditorId : 'bank';
      const resumePhase: TurnPhase = isDebtor ? state.pendingDebt!.resumePhase : 'AWAITING_END_TURN';
      state.pendingDebt = null;

      // Cancel all trades involving this player
      for (const t of state.trades) {
        if (t.status === 'pending' && (t.proposerId === player.id || t.recipientId === player.id)) {
          t.status = 'cancelled';
        }
      }

      const activeBefore = getActivePlayers(state).length;
      player.bankrupt = true;
      player.bankruptcyRank = activeBefore;

      // Liquidate buildings back to bank
      let buildingProceeds = 0;
      const ownedProps = getPlayerProperties(state, player.id);
      for (const prop of ownedProps) {
        const space = getSpace(prop.spaceIndex);
        if (prop.houses > 0 && space.houseCost) {
          if (prop.houses === 5) {
            state.hotelsAvailable += 1;
          } else {
            state.housesAvailable += prop.houses;
          }
          buildingProceeds += prop.houses * Math.floor(space.houseCost / 2);
          prop.houses = 0;
        }
      }

      const totalCashRemaining = player.cash + buildingProceeds;
      player.cash = 0;

      if (creditorId !== 'bank') {
        const creditor = getPlayer(state, creditorId);
        if (creditor && !creditor.bankrupt) {
          creditor.cash += totalCashRemaining;
          for (const prop of ownedProps) {
            prop.ownerId = creditor.id;
            if (prop.mortgaged) {
              const fee = getMortgageTransferFee(state, prop.spaceIndex);
              if (creditor.cash >= fee) {
                creditor.cash -= fee;
              }
            }
          }
          creditor.getOutOfDetentionCards.push(...player.getOutOfDetentionCards);
          player.getOutOfDetentionCards = [];
          updateHighestCash(creditor);

          pushEvent(state, newEvents, now, {
            type: 'PLAYER_BANKRUPT',
            actorId: player.id,
            targetId: creditor.id,
            message: `${player.name} declared bankruptcy! All assets ($${totalCashRemaining} and ${ownedProps.length} properties) transferred to ${creditor.name}.`,
          });
        }
      } else {
        // Owed to Bank: return jail cards to decks, unmortgage & queue properties for bank auction
        for (const deckType of player.getOutOfDetentionCards) {
          if (deckType === 'fortune') state.fortuneDeck.push('fortune-08');
          else state.civicDeck.push('civic-05');
        }
        player.getOutOfDetentionCards = [];

        const auctionSpaces: number[] = [];
        for (const prop of ownedProps) {
          prop.ownerId = null;
          prop.mortgaged = false;
          prop.houses = 0;
          auctionSpaces.push(prop.spaceIndex);
        }

        pushEvent(state, newEvents, now, {
          type: 'PLAYER_BANKRUPT',
          actorId: player.id,
          message: `${player.name} declared bankruptcy to the Bank! ${
            auctionSpaces.length > 0
              ? `${auctionSpaces.length} properties returned to the Bank for auction.`
              : ''
          }`,
        });

        const remaining = getActivePlayers(state);
        if (remaining.length <= 1) {
          finishGame(state, newEvents, now);
          return { ok: true, state, newEvents };
        }

        if (auctionSpaces.length > 0 && state.ruleset.auctionsEnabled) {
          const [firstSpace, ...restSpaces] = auctionSpaces;
          state.pendingBankAuctionSpaces.push(...restSpaces);
          startAuction(state, firstSpace, 'bank_bankruptcy', resumePhase, newEvents, now);
          return { ok: true, state, newEvents };
        }
      }

      const remaining = getActivePlayers(state);
      if (remaining.length <= 1) {
        finishGame(state, newEvents, now);
        return { ok: true, state, newEvents };
      }

      if (getCurrentPlayer(state).id === player.id) {
        advanceToNextActivePlayer(state, newEvents, now);
      } else {
        state.phase = resumePhase;
      }
      return { ok: true, state, newEvents };
    }

    case 'END_TURN': {
      const current = getCurrentPlayer(state);
      if (state.phase !== 'AWAITING_END_TURN') return fail('Cannot end turn yet.');
      if (action.playerId !== current.id) return fail('It is not your turn.');

      pushEvent(state, newEvents, now, {
        type: 'TURN_ENDED',
        actorId: current.id,
        message: `${current.name} ended their turn.`,
      });
      advanceToNextActivePlayer(state, newEvents, now);
      return { ok: true, state, newEvents };
    }
  }
}

export function getPublicBoardMetadata() {
  return {
    spaces: BOARD_SPACES,
    colorGroups: COLOR_GROUPS,
    tokens: AVAILABLE_TOKENS,
  };
}
