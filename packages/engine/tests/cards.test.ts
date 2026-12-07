import { describe, expect, it } from 'vitest';
import {
  SeededRNG,
  applyAction,
  calculateMaxLiquidatableCash,
  createGame,
  type GameState,
  type RNG,
} from '../src/index.js';

class FixedRNG implements RNG {
  private q: number[];
  constructor(values: number[]) {
    this.q = [...values];
  }
  nextInt(min: number, max: number): number {
    const v = this.q.shift() ?? min;
    return Math.max(min, Math.min(max, v));
  }
}

function makeGame(playersCount = 3): GameState {
  const tokens = ['compass', 'crown', 'anchor', 'falcon'] as const;
  return createGame({
    matchId: 'cards-test',
    mode: 'online',
    players: Array.from({ length: playersCount }, (_, i) => ({
      id: `p${i + 1}`,
      userId: `u${i + 1}`,
      name: `P${i + 1}`,
      token: tokens[i],
    })),
    rng: new SeededRNG(9),
    now: 1000,
    randomizeFirstPlayer: false,
  });
}

describe('@boulevard/engine — Event Cards & Debt Recovery', () => {
  it('applies Fortune move_nearest transit with 2x rent override', () => {
    const state = makeGame(2);
    state.properties[15].ownerId = 'p2';
    state.properties[25].ownerId = 'p2'; // 2 hubs -> normal $50, Fortune 2x -> $100
    state.fortuneDeck = ['fortune-05']; // Express Commute
    state.players[0].position = 4;
    const res = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2])); // lands on 7 (Fortune)
    expect(res.ok).toBe(true);
    expect(res.state.players[0].position).toBe(15);
    expect(res.state.players[0].cash).toBe(1400);
    expect(res.state.players[1].cash).toBe(1600);
  });

  it('applies Fortune move_nearest utility with fresh roll and 10x rent', () => {
    const state = makeGame(2);
    state.properties[12].ownerId = 'p2';
    state.fortuneDeck = ['fortune-04']; // Clean Energy Inspection
    state.players[0].position = 4;
    // First roll [1,2]=3 lands on 7; utility assessment roll [4,5]=9 -> 9*10=$90
    const res = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2, 4, 5]));
    expect(res.ok).toBe(true);
    expect(res.state.players[0].position).toBe(12);
    expect(res.state.players[0].cash).toBe(1410);
    expect(res.state.players[1].cash).toBe(1590);
  });

  it('applies move_relative -3 spaces and resolves landed tax space', () => {
    const state = makeGame(2);
    state.fortuneDeck = ['fortune-09']; // Detour Advisory (-3)
    state.players[0].position = 4;
    // Lands on 7 (Fortune) -> moves back 3 to 4 (Wealth Assessment -$200)
    const res = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]));
    expect(res.ok).toBe(true);
    expect(res.state.players[0].position).toBe(4);
    expect(res.state.players[0].cash).toBe(1300);
  });

  it('applies Civic repairs ($40/house, $115/hotel) and Fortune pay_each_player ($50)', () => {
    const state = makeGame(3);
    state.properties[1].ownerId = 'p1';
    state.properties[3].ownerId = 'p1';
    state.properties[1].houses = 2; // 2 houses
    state.properties[3].houses = 5; // 1 hotel -> 2*40 + 1*115 = $195
    state.civicDeck = ['civic-15'];
    state.players[0].position = 0;
    const r1 = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 1])); // lands on 2 (Civic)
    expect(r1.ok).toBe(true);
    expect(r1.state.players[0].cash).toBe(1500 - 195);

    // Next roll (doubles!) lands on 7 (Fortune): pay_each_player $50 -> pays $50 to p2 and $50 to p3
    r1.state.fortuneDeck = ['fortune-15'];
    const r2 = applyAction(r1.state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([2, 3]));
    expect(r2.ok).toBe(true);
    expect(r2.state.players[0].cash).toBe(1500 - 195 - 100);
    expect(r2.state.players[1].cash).toBe(1550);
    expect(r2.state.players[2].cash).toBe(1550);
  });

  it('allows player in DEBT_RESOLUTION to mortgage property, pay debt, and survive', () => {
    const state = makeGame(2);
    state.players[0].position = 1;
    state.players[0].cash = 50;
    state.properties[39].ownerId = 'p1'; // Imperial Summit mortgage = $200
    expect(calculateMaxLiquidatableCash(state, 'p1')).toBe(250);

    // Lands on 4 (Wealth Assessment $200) -> owes $200, only has $50
    const hit = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]));
    expect(hit.state.phase).toBe('DEBT_RESOLUTION');

    // Mortgage Imperial Summit -> +$200 -> cash $250
    const mort = applyAction(hit.state, { type: 'MORTGAGE_PROPERTY', playerId: 'p1', spaceIndex: 39 }, new SeededRNG(1));
    expect(mort.ok).toBe(true);
    expect(mort.state.players[0].cash).toBe(250);

    // Pay debt -> cash $50, back to AWAITING_END_TURN!
    const paid = applyAction(mort.state, { type: 'PAY_DEBT', playerId: 'p1' }, new SeededRNG(1));
    expect(paid.ok).toBe(true);
    expect(paid.state.phase).toBe('AWAITING_END_TURN');
    expect(paid.state.players[0].cash).toBe(50);
    expect(paid.state.players[0].bankrupt).toBe(false);
  });
});
