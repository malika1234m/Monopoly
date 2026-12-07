import {
  BOARD_SPACES,
  COLOR_GROUPS,
  TRANSIT_SPACES,
  UTILITY_SPACES,
  getSpace,
  isPurchasableSpace,
} from './board.js';
import type { ColorGroup, GameState, PlayerState, PropertyState, RNG } from './types.js';

export class SeededRNG implements RNG {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }
  nextInt(min: number, max: number): number {
    // Mulberry32 PRNG
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const rand = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return min + Math.floor(rand * (max - min + 1));
  }
}

export function shuffleArray<T>(items: readonly T[], rng: RNG): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.nextInt(0, i);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function ownsCompleteColorGroup(
  state: GameState,
  playerId: string,
  colorGroup: ColorGroup,
): boolean {
  const groupSpaces = COLOR_GROUPS[colorGroup].spaces;
  return groupSpaces.every((idx) => state.properties[idx]?.ownerId === playerId);
}

export function colorGroupHasMortgagedProperty(
  state: GameState,
  colorGroup: ColorGroup,
): boolean {
  const groupSpaces = COLOR_GROUPS[colorGroup].spaces;
  return groupSpaces.some((idx) => state.properties[idx]?.mortgaged);
}

export function colorGroupHasBuildings(
  state: GameState,
  colorGroup: ColorGroup,
): boolean {
  const groupSpaces = COLOR_GROUPS[colorGroup].spaces;
  return groupSpaces.some((idx) => (state.properties[idx]?.houses ?? 0) > 0);
}

/**
 * Computes exact official classic rent for a property space.
 * - Mortgaged properties always charge 0 rent.
 * - Street rent:
 *   - 0 houses + owns complete color group => 2x base rent (even if another street in group is mortgaged, per official classic rules).
 *   - 1..4 houses or 5 (hotel) => rentLevels[houses].
 * - Transit hub: 25 * 2^(ownedCount - 1) across all transit hubs owned by same owner (excluding mortgaged hubs? Official rules count owned non-mortgaged or owned; standard official ruling counts owned railroads, and if the landed one is mortgaged rent is 0). Let's check: official rules say "mortgaged properties collect no rent", and for railroads the landed railroad must be unmortgaged; count is unmortgaged or total owned — let's use total unmortgaged owned transit hubs? Actually official Hasbro FAQ: mortgaged railroads still count toward total owned, OR only unmortgaged? Wait: Hasbro Classic 2008+ rulebook says "You cannot collect rent on a mortgaged property"; if you own 2 railroads and 1 is mortgaged, landing on the unmortgaged one pays $50 (both owned). Let's follow official rule: count all transit hubs owned by owner!
 * - Utility: 4x diceTotal for 1 utility owned, 10x diceTotal for 2 utilities owned.
 * - Optional overrideMultiplier (e.g. Fortune card: 2x transit rent, or 10x dice for utility).
 */
export function calculateRent(
  state: GameState,
  spaceIndex: number,
  diceTotal: number,
  override?: { transitMultiplier?: number; utilityMultiplier?: number },
): number {
  const space = getSpace(spaceIndex);
  const prop = state.properties[spaceIndex];
  if (!prop || !prop.ownerId || prop.mortgaged) return 0;

  const owner = state.players.find((p) => p.id === prop.ownerId);
  if (!owner || owner.bankrupt) return 0;

  if (space.type === 'street' && space.rentLevels && space.colorGroup) {
    if (prop.houses > 0) {
      return space.rentLevels[Math.min(5, prop.houses)];
    }
    const base = space.rentLevels[0];
    const hasMonopoly = ownsCompleteColorGroup(state, prop.ownerId, space.colorGroup);
    return hasMonopoly ? base * 2 : base;
  }

  if (space.type === 'transit') {
    const ownedCount = TRANSIT_SPACES.filter(
      (idx) => state.properties[idx]?.ownerId === prop.ownerId,
    ).length;
    if (ownedCount <= 0) return 0;
    const baseRent = 25 * Math.pow(2, ownedCount - 1);
    return baseRent * (override?.transitMultiplier ?? 1);
  }

  if (space.type === 'utility') {
    const ownedCount = UTILITY_SPACES.filter(
      (idx) => state.properties[idx]?.ownerId === prop.ownerId,
    ).length;
    if (ownedCount <= 0) return 0;
    const multiplier =
      override?.utilityMultiplier ?? (ownedCount >= 2 ? 10 : 4);
    return diceTotal * multiplier;
  }

  return 0;
}

export function getUnmortgageCost(state: GameState, spaceIndex: number): number {
  const space = getSpace(spaceIndex);
  const mv = space.mortgageValue ?? 0;
  return mv + Math.ceil(mv * state.ruleset.mortgageInterestRate);
}

export function getMortgageTransferFee(state: GameState, spaceIndex: number): number {
  const space = getSpace(spaceIndex);
  const mv = space.mortgageValue ?? 0;
  return Math.ceil(mv * state.ruleset.mortgageInterestRate);
}

export function canBuildOnSpace(
  state: GameState,
  playerId: string,
  spaceIndex: number,
): { allowed: boolean; reason?: string } {
  const space = getSpace(spaceIndex);
  if (space.type !== 'street' || !space.colorGroup || !space.houseCost) {
    return { allowed: false, reason: 'Only street properties can be developed.' };
  }
  const prop = state.properties[spaceIndex];
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return { allowed: false, reason: 'Invalid player.' };
  if (!prop || prop.ownerId !== playerId) {
    return { allowed: false, reason: 'You do not own this property.' };
  }
  if (!ownsCompleteColorGroup(state, playerId, space.colorGroup)) {
    return { allowed: false, reason: 'You must own all properties in this color group.' };
  }
  if (colorGroupHasMortgagedProperty(state, space.colorGroup)) {
    return { allowed: false, reason: 'Cannot build while any property in this group is mortgaged.' };
  }
  if (prop.houses >= 5) {
    return { allowed: false, reason: 'This property already has a hotel.' };
  }
  if (player.cash < space.houseCost) {
    return { allowed: false, reason: `Insufficient funds (need $${space.houseCost}).` };
  }

  // Even building rule
  if (state.ruleset.evenBuildingRequired) {
    const groupSpaces = COLOR_GROUPS[space.colorGroup].spaces;
    const minHouses = Math.min(...groupSpaces.map((idx) => state.properties[idx].houses));
    if (prop.houses > minHouses) {
      return { allowed: false, reason: 'Must build evenly across the color group.' };
    }
  }

  // Bank supply limit check
  if (prop.houses === 4) {
    if (state.hotelsAvailable < 1) {
      return { allowed: false, reason: 'Bank has no hotels remaining.' };
    }
  } else {
    if (state.housesAvailable < 1) {
      return { allowed: false, reason: 'Bank has no houses remaining.' };
    }
  }

  return { allowed: true };
}

export function canSellBuildingOnSpace(
  state: GameState,
  playerId: string,
  spaceIndex: number,
): { allowed: boolean; reason?: string; housesReturnedToBank?: number; hotelsReturnedToBank?: number; downgradeTo?: number } {
  const space = getSpace(spaceIndex);
  if (space.type !== 'street' || !space.colorGroup || !space.houseCost) {
    return { allowed: false, reason: 'Property cannot have buildings.' };
  }
  const prop = state.properties[spaceIndex];
  if (!prop || prop.ownerId !== playerId) {
    return { allowed: false, reason: 'You do not own this property.' };
  }
  if (prop.houses <= 0) {
    return { allowed: false, reason: 'No buildings to sell on this property.' };
  }

  // Even selling rule
  if (state.ruleset.evenBuildingRequired) {
    const groupSpaces = COLOR_GROUPS[space.colorGroup].spaces;
    const maxHouses = Math.max(...groupSpaces.map((idx) => state.properties[idx].houses));
    if (prop.houses < maxHouses) {
      return { allowed: false, reason: 'Must sell buildings evenly across the color group.' };
    }
  }

  // Hotel downgrade rule: replacing 1 hotel with 4 houses requires 4 houses in Bank!
  if (prop.houses === 5) {
    if (state.housesAvailable >= 4) {
      return {
        allowed: true,
        downgradeTo: 4,
        hotelsReturnedToBank: 1,
        housesReturnedToBank: -4, // 4 houses taken from bank to replace hotel
      };
    }
    // Official rule: if bank lacks 4 houses to replace a hotel, player may only break down
    // directly to the number of houses the bank can supply (still respecting evenness or full demolition).
    // Here we allow selling the hotel directly down to state.housesAvailable (0..3) and refunding all demolished levels!
    return {
      allowed: true,
      downgradeTo: state.housesAvailable,
      hotelsReturnedToBank: 1,
      housesReturnedToBank: -state.housesAvailable,
    };
  }

  return {
    allowed: true,
    downgradeTo: prop.houses - 1,
    hotelsReturnedToBank: 0,
    housesReturnedToBank: 1,
  };
}

export function canMortgageSpace(
  state: GameState,
  playerId: string,
  spaceIndex: number,
): { allowed: boolean; reason?: string } {
  const space = getSpace(spaceIndex);
  if (!isPurchasableSpace(space)) {
    return { allowed: false, reason: 'This space cannot be mortgaged.' };
  }
  const prop = state.properties[spaceIndex];
  if (!prop || prop.ownerId !== playerId) {
    return { allowed: false, reason: 'You do not own this property.' };
  }
  if (prop.mortgaged) {
    return { allowed: false, reason: 'Property is already mortgaged.' };
  }
  if (space.colorGroup && colorGroupHasBuildings(state, space.colorGroup)) {
    return {
      allowed: false,
      reason: 'Sell all buildings in this color group before mortgaging.',
    };
  }
  return { allowed: true };
}

export function canUnmortgageSpace(
  state: GameState,
  playerId: string,
  spaceIndex: number,
): { allowed: boolean; reason?: string; cost?: number } {
  const space = getSpace(spaceIndex);
  const prop = state.properties[spaceIndex];
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return { allowed: false, reason: 'Invalid player.' };
  if (!prop || prop.ownerId !== playerId) {
    return { allowed: false, reason: 'You do not own this property.' };
  }
  if (!prop.mortgaged) {
    return { allowed: false, reason: 'Property is not mortgaged.' };
  }
  const cost = getUnmortgageCost(state, spaceIndex);
  if (player.cash < cost) {
    return { allowed: false, reason: `Insufficient funds (need $${cost}).`, cost };
  }
  return { allowed: true, cost };
}

export function getPlayerProperties(state: GameState, playerId: string): PropertyState[] {
  return Object.values(state.properties).filter((p) => p.ownerId === playerId);
}

/**
 * Maximum cash a player could raise on their own by selling all buildings (at 50%)
 * and mortgaging all unmortgaged properties.
 */
export function calculateMaxLiquidatableCash(state: GameState, playerId: string): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.bankrupt) return 0;
  let total = player.cash;
  for (const prop of getPlayerProperties(state, playerId)) {
    const space = getSpace(prop.spaceIndex);
    if (prop.houses > 0 && space.houseCost) {
      total += prop.houses * Math.floor(space.houseCost / 2);
    }
    if (!prop.mortgaged && space.mortgageValue) {
      total += space.mortgageValue;
    }
  }
  return total;
}

/**
 * Total net worth for rankings & game-over statistics:
 * cash + property purchase value (or mortgage value if mortgaged) + full building value.
 */
export function calculateNetWorth(state: GameState, playerId: string): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return 0;
  if (player.bankrupt) return 0;
  let worth = player.cash;
  for (const prop of getPlayerProperties(state, playerId)) {
    const space = getSpace(prop.spaceIndex);
    worth += prop.mortgaged ? (space.mortgageValue ?? 0) : (space.price ?? 0);
    if (prop.houses > 0 && space.houseCost) {
      worth += prop.houses * space.houseCost;
    }
  }
  return worth;
}

export function countPlayerBuildings(
  state: GameState,
  playerId: string,
): { houses: number; hotels: number } {
  let houses = 0;
  let hotels = 0;
  for (const prop of getPlayerProperties(state, playerId)) {
    if (prop.houses === 5) hotels += 1;
    else houses += prop.houses;
  }
  return { houses, hotels };
}

export function findNearestSpaceOfType(
  fromIndex: number,
  targetType: 'transit' | 'utility',
): { spaceIndex: number; passedStart: boolean } {
  const list = targetType === 'transit' ? TRANSIT_SPACES : UTILITY_SPACES;
  for (const idx of list) {
    if (idx > fromIndex) {
      return { spaceIndex: idx, passedStart: false };
    }
  }
  return { spaceIndex: list[0], passedStart: true };
}

export function getActivePlayers(state: GameState): PlayerState[] {
  return state.players.filter((p) => !p.bankrupt);
}

export function createInitialProperties(): Record<number, PropertyState> {
  const props: Record<number, PropertyState> = {};
  for (const space of BOARD_SPACES) {
    if (isPurchasableSpace(space)) {
      props[space.index] = {
        spaceIndex: space.index,
        ownerId: null,
        houses: 0,
        mortgaged: false,
      };
    }
  }
  return props;
}
