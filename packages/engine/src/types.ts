export type ColorGroup =
  | 'brown'
  | 'sky'
  | 'magenta'
  | 'amber'
  | 'crimson'
  | 'gold'
  | 'emerald'
  | 'sapphire';

export type SpaceType =
  | 'start'
  | 'street'
  | 'transit'
  | 'utility'
  | 'fortune'
  | 'civic'
  | 'tax'
  | 'detention'
  | 'commons'
  | 'go_to_detention';

export type TokenId =
  | 'compass'
  | 'crown'
  | 'anchor'
  | 'falcon'
  | 'zeppelin'
  | 'keystone'
  | 'diamond'
  | 'locomotive';

export type AIDifficulty = 'easy' | 'medium' | 'hard';

export type DeckType = 'fortune' | 'civic';

export interface BoardSpace {
  index: number;
  id: string;
  name: string;
  shortName: string;
  type: SpaceType;
  colorGroup?: ColorGroup;
  price?: number;
  mortgageValue?: number;
  houseCost?: number;
  /** [base, 1 house, 2 houses, 3 houses, 4 houses, hotel] */
  rentLevels?: [number, number, number, number, number, number];
  taxAmount?: number;
  subtitle?: string;
}

export type CardEffect =
  | { kind: 'collect'; amount: number }
  | { kind: 'pay'; amount: number }
  | { kind: 'move_to'; spaceIndex: number; collectStartIfPassed: boolean }
  | { kind: 'move_nearest'; targetType: 'transit' | 'utility'; rentMultiplier: number }
  | { kind: 'move_relative'; delta: number }
  | { kind: 'go_to_detention' }
  | { kind: 'get_out_free' }
  | { kind: 'repairs'; perHouse: number; perHotel: number }
  | { kind: 'collect_each_player'; amount: number }
  | { kind: 'pay_each_player'; amount: number };

export interface EventCard {
  id: string;
  deck: DeckType;
  title: string;
  description: string;
  effect: CardEffect;
}

export interface RulesetConfig {
  preset: 'classic' | 'quick';
  startingCash: number;
  startSalary: number;
  landOnStartBonus: number;
  minPlayers: number;
  maxPlayers: number;
  housesTotal: number;
  hotelsTotal: number;
  detentionBail: number;
  maxDetentionTurns: number;
  freeParkingPot: boolean;
  auctionsEnabled: boolean;
  evenBuildingRequired: boolean;
  mortgageInterestRate: number;
  turnTimeLimitSec: number;
  auctionInitialDurationSec: number;
  auctionExtendDurationSec: number;
}

export const CLASSIC_RULESET: RulesetConfig = {
  preset: 'classic',
  startingCash: 1500,
  startSalary: 200,
  landOnStartBonus: 0,
  minPlayers: 2,
  maxPlayers: 8,
  housesTotal: 32,
  hotelsTotal: 12,
  detentionBail: 50,
  maxDetentionTurns: 3,
  freeParkingPot: false,
  auctionsEnabled: true,
  evenBuildingRequired: true,
  mortgageInterestRate: 0.1,
  turnTimeLimitSec: 60,
  auctionInitialDurationSec: 18,
  auctionExtendDurationSec: 8,
};

export const QUICK_RULESET: RulesetConfig = {
  ...CLASSIC_RULESET,
  preset: 'quick',
  maxPlayers: 4,
  turnTimeLimitSec: 35,
  auctionInitialDurationSec: 12,
  auctionExtendDurationSec: 6,
};

export interface PropertyState {
  spaceIndex: number;
  ownerId: string | null;
  /** 0 = unimproved, 1..4 = houses, 5 = hotel */
  houses: number;
  mortgaged: boolean;
}

export interface PlayerStats {
  turnsTaken: number;
  propertiesBought: number;
  auctionsWon: number;
  tradesCompleted: number;
  rentCollected: number;
  rentPaid: number;
  housesBuilt: number;
  highestCash: number;
}

export interface PlayerState {
  id: string;
  userId: string;
  name: string;
  avatar: string;
  token: TokenId;
  color: string;
  isAI: boolean;
  aiDifficulty?: AIDifficulty;
  isConnected: boolean;
  disconnectedAt: number | null;
  aiTakeover: boolean;
  cash: number;
  position: number;
  inDetention: boolean;
  detentionTurns: number;
  getOutOfDetentionCards: DeckType[];
  bankrupt: boolean;
  bankruptcyRank: number | null;
  stats: PlayerStats;
}

export type TurnPhase =
  | 'AWAITING_ROLL'
  | 'AWAITING_BUY_DECISION'
  | 'AUCTION'
  | 'DEBT_RESOLUTION'
  | 'AWAITING_END_TURN'
  | 'GAME_OVER';

export interface AuctionBid {
  playerId: string;
  amount: number;
  at: number;
}

export interface AuctionState {
  id: string;
  spaceIndex: number;
  triggeredBy: string | 'bank_bankruptcy';
  currentBid: number;
  highestBidderId: string | null;
  eligiblePlayerIds: string[];
  passedPlayerIds: string[];
  startedAt: number;
  endsAt: number;
  bidHistory: AuctionBid[];
  resumePhaseAfter: TurnPhase;
}

export interface TradeOffer {
  id: string;
  proposerId: string;
  recipientId: string;
  offerCash: number;
  offerProperties: number[];
  offerJailCards: number;
  requestCash: number;
  requestProperties: number[];
  requestJailCards: number;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled';
  createdAt: number;
}

export interface PendingDebt {
  debtorId: string;
  creditorId: string | 'bank';
  amount: number;
  reason: string;
  resumePhase: TurnPhase;
  /** If owed to multiple players (e.g. Chairman / Board fee), remaining queue */
  queuedDebts?: Array<{ creditorId: string | 'bank'; amount: number; reason: string }>;
}

export interface DiceRoll {
  die1: number;
  die2: number;
  total: number;
  isDoubles: boolean;
}

export interface GameEvent {
  id: string;
  at: number;
  type:
    | 'GAME_STARTED'
    | 'DICE_ROLLED'
    | 'PLAYER_MOVED'
    | 'START_SALARY'
    | 'PROPERTY_BOUGHT'
    | 'AUCTION_STARTED'
    | 'AUCTION_BID'
    | 'AUCTION_PASS'
    | 'AUCTION_WON'
    | 'AUCTION_NO_BIDS'
    | 'RENT_PAID'
    | 'TAX_PAID'
    | 'CARD_DRAWN'
    | 'BUILDING_BUILT'
    | 'BUILDING_SOLD'
    | 'PROPERTY_MORTGAGED'
    | 'PROPERTY_UNMORTGAGED'
    | 'TRADE_PROPOSED'
    | 'TRADE_ACCEPTED'
    | 'TRADE_REJECTED'
    | 'TRADE_CANCELLED'
    | 'SENT_TO_DETENTION'
    | 'RELEASED_FROM_DETENTION'
    | 'DEBT_REQUIRED'
    | 'DEBT_SETTLED'
    | 'PLAYER_BANKRUPT'
    | 'TURN_ENDED'
    | 'GAME_OVER'
    | 'SYSTEM';
  actorId?: string;
  targetId?: string;
  spaceIndex?: number;
  amount?: number;
  message: string;
  meta?: Record<string, unknown>;
}

export interface FinalRanking {
  rank: number;
  playerId: string;
  userId: string;
  name: string;
  token: TokenId;
  netWorth: number;
  cash: number;
  propertiesOwned: number;
  bankrupt: boolean;
  stats: PlayerStats;
}

export interface GameState {
  matchId: string;
  mode: 'online' | 'friends_public' | 'ai' | 'quick';
  ruleset: RulesetConfig;
  turnNumber: number;
  currentPlayerIndex: number;
  phase: TurnPhase;
  consecutiveDoubles: number;
  canRollAgain: boolean;
  lastDice: DiceRoll | null;
  pendingBuySpaceIndex: number | null;
  lastDrawnCard: { card: EventCard; playerId: string; at: number } | null;
  players: PlayerState[];
  properties: Record<number, PropertyState>;
  housesAvailable: number;
  hotelsAvailable: number;
  commonsPot: number;
  fortuneDeck: string[];
  civicDeck: string[];
  auction: AuctionState | null;
  pendingBankAuctionSpaces: number[];
  pendingDebt: PendingDebt | null;
  trades: TradeOffer[];
  events: GameEvent[];
  winnerId: string | null;
  rankings: FinalRanking[];
  startedAt: number;
  endedAt: number | null;
  turnDeadlineAt: number | null;
  version: number;
}

export interface PlayerSetupInput {
  id: string;
  userId: string;
  name: string;
  avatar?: string;
  token: TokenId;
  isAI?: boolean;
  aiDifficulty?: AIDifficulty;
}

export interface RNG {
  /** Returns integer in [min, max] inclusive */
  nextInt(min: number, max: number): number;
}

export type GameAction =
  | { type: 'ROLL_DICE'; playerId: string }
  | { type: 'BUY_PROPERTY'; playerId: string }
  | { type: 'DECLINE_PROPERTY'; playerId: string }
  | { type: 'PLACE_BID'; playerId: string; amount: number }
  | { type: 'PASS_AUCTION'; playerId: string }
  | { type: 'FINALIZE_AUCTION'; force?: boolean }
  | { type: 'BUILD_HOUSE'; playerId: string; spaceIndex: number }
  | { type: 'SELL_HOUSE'; playerId: string; spaceIndex: number }
  | { type: 'MORTGAGE_PROPERTY'; playerId: string; spaceIndex: number }
  | { type: 'UNMORTGAGE_PROPERTY'; playerId: string; spaceIndex: number }
  | { type: 'PAY_DETENTION_BAIL'; playerId: string }
  | { type: 'USE_DETENTION_CARD'; playerId: string }
  | {
      type: 'PROPOSE_TRADE';
      playerId: string;
      recipientId: string;
      offerCash: number;
      offerProperties: number[];
      offerJailCards: number;
      requestCash: number;
      requestProperties: number[];
      requestJailCards: number;
    }
  | { type: 'ACCEPT_TRADE'; playerId: string; tradeId: string }
  | { type: 'REJECT_TRADE'; playerId: string; tradeId: string }
  | { type: 'CANCEL_TRADE'; playerId: string; tradeId: string }
  | { type: 'PAY_DEBT'; playerId: string }
  | { type: 'DECLARE_BANKRUPTCY'; playerId: string }
  | { type: 'END_TURN'; playerId: string };

export interface ActionResult {
  ok: boolean;
  error?: string;
  state: GameState;
  newEvents: GameEvent[];
}
