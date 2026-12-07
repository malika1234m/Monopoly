import { describe, expect, it } from 'vitest';
import {
  BOARD_SPACES,
  CIVIC_CARDS,
  COLOR_GROUPS,
  FORTUNE_CARDS,
  SeededRNG,
  applyAction,
  calculateRent,
  chooseAIAction,
  createGame,
  type GameState,
  type RNG,
} from '../src/index.js';

class FixedRNG implements RNG {
  private queue: number[];
  private fallback: SeededRNG;
  constructor(values: number[], seed = 42) {
    this.queue = [...values];
    this.fallback = new SeededRNG(seed);
  }
  nextInt(min: number, max: number): number {
    if (this.queue.length > 0) {
      const v = this.queue.shift()!;
      return Math.max(min, Math.min(max, v));
    }
    return this.fallback.nextInt(min, max);
  }
}

function makeStandardGame(playerCount = 3, seed = 100): GameState {
  const tokens = [
    'compass',
    'crown',
    'anchor',
    'falcon',
    'zeppelin',
    'keystone',
    'diamond',
    'locomotive',
  ] as const;
  const players = Array.from({ length: playerCount }, (_, i) => ({
    id: `p${i + 1}`,
    userId: `u${i + 1}`,
    name: `Player ${i + 1}`,
    token: tokens[i],
  }));
  return createGame({
    matchId: 'test-match',
    mode: 'online',
    players,
    rng: new SeededRNG(seed),
    now: 1_000_000,
    randomizeFirstPlayer: false,
  });
}

describe('@boulevard/engine — Board & Setup', () => {
  it('defines all 40 distinct board spaces and 16+16 original event cards', () => {
    expect(BOARD_SPACES).toHaveLength(40);
    expect(BOARD_SPACES.map((s) => s.index)).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(FORTUNE_CARDS).toHaveLength(16);
    expect(CIVIC_CARDS).toHaveLength(16);
  });

  it('supports 2 to 8 players with unique tokens, $1500 starting cash, 32 houses and 12 hotels', () => {
    const g2 = makeStandardGame(2);
    expect(g2.players).toHaveLength(2);
    expect(g2.players[0].cash).toBe(1500);
    expect(g2.housesAvailable).toBe(32);
    expect(g2.hotelsAvailable).toBe(12);

    const g8 = makeStandardGame(8);
    expect(g8.players).toHaveLength(8);
    const tokenSet = new Set(g8.players.map((p) => p.token));
    expect(tokenSet.size).toBe(8);

    expect(() => makeStandardGame(1)).toThrow();
    expect(() => makeStandardGame(9)).toThrow();
  });
});

describe('@boulevard/engine — Dice, Movement, Doubles, and Start Salary', () => {
  it('moves player accurately and awards $200 on passing Grand Start', () => {
    let state = makeStandardGame(2);
    state.players[0].position = 37; // Crown Spire
    const res = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([2, 3]), 2000);
    expect(res.ok).toBe(true);
    // 37 + 5 = 42 -> 2 (Civic Fund 1), passed Start
    expect(res.state.players[0].position).toBe(2);
    expect(res.newEvents.some((e) => e.type === 'START_SALARY' && e.amount === 200)).toBe(true);
  });

  it('grants extra roll on doubles and sends player to Detention on 3 consecutive doubles', () => {
    let state = makeStandardGame(2);
    // Roll 1: 2+2=4 (Wealth Assessment tax $200) -> doubles -> canRollAgain
    let r = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([2, 2]), 2000);
    expect(r.ok).toBe(true);
    expect(r.state.phase).toBe('AWAITING_ROLL');
    expect(r.state.consecutiveDoubles).toBe(1);
    expect(r.state.players[0].cash).toBe(1300);

    // Roll 2: 3+3=6 -> position 10 (Just Visiting) -> doubles -> canRollAgain
    r = applyAction(r.state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([3, 3]), 3000);
    expect(r.ok).toBe(true);
    expect(r.state.phase).toBe('AWAITING_ROLL');
    expect(r.state.consecutiveDoubles).toBe(2);

    // Roll 3: 4+4=8 -> 3rd doubles -> sent directly to Detention!
    r = applyAction(r.state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([4, 4]), 4000);
    expect(r.ok).toBe(true);
    expect(r.state.players[0].inDetention).toBe(true);
    expect(r.state.players[0].position).toBe(10);
    expect(r.state.phase).toBe('AWAITING_END_TURN');
  });

  it('sends player to Detention when landing on Go to Detention (30) without Start salary', () => {
    const state = makeStandardGame(2);
    state.players[0].position = 25;
    const r = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([2, 3]), 2000);
    expect(r.ok).toBe(true);
    expect(r.state.players[0].position).toBe(10);
    expect(r.state.players[0].inDetention).toBe(true);
    expect(r.state.players[0].cash).toBe(1500);
  });
});

describe('@boulevard/engine — Property Purchasing & Live Auctions', () => {
  it('allows buying unowned property and blocks purchase when cash is insufficient', () => {
    const state = makeStandardGame(2);
    const rolled = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]), 2000);
    // Position 3 = Lantern Lane ($60)
    expect(rolled.state.phase).toBe('AWAITING_BUY_DECISION');

    // Insufficient cash check
    const broke = structuredClone(rolled.state);
    broke.players[0].cash = 50;
    const failBuy = applyAction(broke, { type: 'BUY_PROPERTY', playerId: 'p1' }, new SeededRNG(1), 2500);
    expect(failBuy.ok).toBe(false);

    // Valid purchase
    const bought = applyAction(rolled.state, { type: 'BUY_PROPERTY', playerId: 'p1' }, new SeededRNG(1), 2500);
    expect(bought.ok).toBe(true);
    expect(bought.state.properties[3].ownerId).toBe('p1');
    expect(bought.state.players[0].cash).toBe(1440);
    expect(bought.state.phase).toBe('AWAITING_END_TURN');
  });

  it('triggers auction on decline, extends timer on late bid, validates cash, and settles winner', () => {
    const state = makeStandardGame(3);
    const rolled = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]), 10_000);
    const declined = applyAction(rolled.state, { type: 'DECLINE_PROPERTY', playerId: 'p1' }, new SeededRNG(1), 10_500);
    expect(declined.ok).toBe(true);
    expect(declined.state.phase).toBe('AUCTION');
    expect(declined.state.auction?.spaceIndex).toBe(3);

    // p2 bids $45
    const b1 = applyAction(declined.state, { type: 'PLACE_BID', playerId: 'p2', amount: 45 }, new SeededRNG(1), 15_000);
    expect(b1.ok).toBe(true);
    expect(b1.state.auction?.currentBid).toBe(45);
    expect(b1.state.auction?.highestBidderId).toBe('p2');

    // Invalid lower bid rejected
    const badBid = applyAction(b1.state, { type: 'PLACE_BID', playerId: 'p3', amount: 40 }, new SeededRNG(1), 16_000);
    expect(badBid.ok).toBe(false);

    // Late bid extends countdown
    const lateTime = b1.state.auction!.endsAt - 2000;
    const b2 = applyAction(b1.state, { type: 'PLACE_BID', playerId: 'p3', amount: 75 }, new SeededRNG(1), lateTime);
    expect(b2.ok).toBe(true);
    expect(b2.state.auction!.endsAt).toBe(lateTime + b2.state.ruleset.auctionExtendDurationSec * 1000);

    // p1 and p2 pass -> settles immediately to p3!
    const pass1 = applyAction(b2.state, { type: 'PASS_AUCTION', playerId: 'p1' }, new SeededRNG(1), lateTime + 500);
    expect(pass1.state.phase).toBe('AUCTION');
    const pass2 = applyAction(pass1.state, { type: 'PASS_AUCTION', playerId: 'p2' }, new SeededRNG(1), lateTime + 800);
    expect(pass2.ok).toBe(true);
    expect(pass2.state.phase).toBe('AWAITING_END_TURN');
    expect(pass2.state.properties[3].ownerId).toBe('p3');
    expect(pass2.state.players[2].cash).toBe(1425);
  });

  it('handles auctions with no bids cleanly leaving property unowned', () => {
    const state = makeStandardGame(2);
    const rolled = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]), 10_000);
    const auc = applyAction(rolled.state, { type: 'DECLINE_PROPERTY', playerId: 'p1' }, new SeededRNG(1), 10_500);
    const p1Pass = applyAction(auc.state, { type: 'PASS_AUCTION', playerId: 'p1' }, new SeededRNG(1), 11_000);
    const p2Pass = applyAction(p1Pass.state, { type: 'PASS_AUCTION', playerId: 'p2' }, new SeededRNG(1), 11_500);
    expect(p2Pass.ok).toBe(true);
    expect(p2Pass.state.phase).toBe('AWAITING_END_TURN');
    expect(p2Pass.state.properties[3].ownerId).toBeNull();
  });
});

describe('@boulevard/engine — Exhaustive Rent Calculations', () => {
  it('computes base street rent, monopoly double rent (even with sibling mortgaged), houses 1-4, and hotel', () => {
    const state = makeStandardGame(2);
    // Single ownership: Imperial Summit (39) base rent = 50
    state.properties[39].ownerId = 'p1';
    expect(calculateRent(state, 39, 7)).toBe(50);

    // Complete Sapphire group (37 & 39): unimproved rent doubles to 100
    state.properties[37].ownerId = 'p1';
    expect(calculateRent(state, 39, 7)).toBe(100);
    expect(calculateRent(state, 37, 7)).toBe(70);

    // Mortgaged sibling: 37 mortgaged -> 0 rent on 37, STILL 100 double rent on unmortgaged 39!
    state.properties[37].mortgaged = true;
    expect(calculateRent(state, 37, 7)).toBe(0);
    expect(calculateRent(state, 39, 7)).toBe(100);

    // Houses 1..4 and Hotel (5) on Imperial Summit
    state.properties[37].mortgaged = false;
    const expected = [100, 200, 600, 1400, 1700, 2000];
    for (let h = 0; h <= 5; h++) {
      state.properties[39].houses = h;
      expect(calculateRent(state, 39, 7)).toBe(expected[h]);
    }
  });

  it('computes Transit Hub rents for 1, 2, 3, and 4 hubs plus 2x card multiplier', () => {
    const state = makeStandardGame(2);
    const hubs = [5, 15, 25, 35];
    const expected = [25, 50, 100, 200];
    hubs.forEach((idx, i) => {
      state.properties[idx].ownerId = 'p1';
      expect(calculateRent(state, 5, 6)).toBe(expected[i]);
    });
    expect(calculateRent(state, 5, 6, { transitMultiplier: 2 })).toBe(400);
    state.properties[5].mortgaged = true;
    expect(calculateRent(state, 5, 6)).toBe(0);
  });

  it('computes Utility rents (4x for 1, 10x for 2, 10x Fortune override, 0 if mortgaged)', () => {
    const state = makeStandardGame(2);
    state.properties[12].ownerId = 'p1';
    expect(calculateRent(state, 12, 8)).toBe(32);
    expect(calculateRent(state, 12, 8, { utilityMultiplier: 10 })).toBe(80);
    state.properties[28].ownerId = 'p1';
    expect(calculateRent(state, 12, 9)).toBe(90);
    state.properties[12].mortgaged = true;
    expect(calculateRent(state, 12, 9)).toBe(0);
  });
});

describe('@boulevard/engine — Houses, Hotels, Even Building, Scarcity & Mortgages', () => {
  it('enforces complete group, no mortgaged properties in group, even building, 32/12 limits, and hotel downgrade', () => {
    let state = makeStandardGame(2);
    state.properties[1].ownerId = 'p1';
    // Cannot build without full brown group
    expect(applyAction(state, { type: 'BUILD_HOUSE', playerId: 'p1', spaceIndex: 1 }, new SeededRNG(1)).ok).toBe(false);

    state.properties[3].ownerId = 'p1';
    state.properties[3].mortgaged = true;
    // Cannot build while sibling mortgaged
    expect(applyAction(state, { type: 'BUILD_HOUSE', playerId: 'p1', spaceIndex: 1 }, new SeededRNG(1)).ok).toBe(false);

    state.properties[3].mortgaged = false;
    // Build 1 on space 1
    let r = applyAction(state, { type: 'BUILD_HOUSE', playerId: 'p1', spaceIndex: 1 }, new SeededRNG(1));
    expect(r.ok).toBe(true);
    expect(r.state.housesAvailable).toBe(31);

    // Even building blocks 2nd house on space 1 before space 3 has 1
    expect(applyAction(r.state, { type: 'BUILD_HOUSE', playerId: 'p1', spaceIndex: 1 }, new SeededRNG(1)).ok).toBe(false);

    // Build up both to 4 houses evenly, then upgrade space 1 to Hotel
    state = r.state;
    const buildOrder = [3, 1, 3, 1, 3, 1, 3, 1];
    for (const idx of buildOrder) {
      const step = applyAction(state, { type: 'BUILD_HOUSE', playerId: 'p1', spaceIndex: idx }, new SeededRNG(1));
      expect(step.ok).toBe(true);
      state = step.state;
    }
    expect(state.properties[1].houses).toBe(5); // Hotel!
    expect(state.properties[3].houses).toBe(4);
    expect(state.hotelsAvailable).toBe(11);
    expect(state.housesAvailable).toBe(32 - 4); // 4 houses on space 3; space 1's 4 returned to bank!

    // Even selling blocks selling from space 3 while space 1 has a hotel (5)
    expect(applyAction(state, { type: 'SELL_HOUSE', playerId: 'p1', spaceIndex: 3 }, new SeededRNG(1)).ok).toBe(false);

    // Hotel downgrade when bank has only 2 houses available -> downgrades straight to 2 houses and refunds 3 levels
    state.housesAvailable = 2;
    const cashBefore = state.players[0].cash;
    const sold = applyAction(state, { type: 'SELL_HOUSE', playerId: 'p1', spaceIndex: 1 }, new SeededRNG(1));
    expect(sold.ok).toBe(true);
    expect(sold.state.properties[1].houses).toBe(2);
    expect(sold.state.hotelsAvailable).toBe(12);
    expect(sold.state.housesAvailable).toBe(0);
    expect(sold.state.players[0].cash).toBe(cashBefore + 3 * 25);
  });

  it('mortgages at 50% and unmortgages at mortgage + 10% interest', () => {
    const state = makeStandardGame(2);
    state.properties[39].ownerId = 'p1'; // Imperial Summit: price $400, mortgage $200
    const m = applyAction(state, { type: 'MORTGAGE_PROPERTY', playerId: 'p1', spaceIndex: 39 }, new SeededRNG(1));
    expect(m.ok).toBe(true);
    expect(m.state.properties[39].mortgaged).toBe(true);
    expect(m.state.players[0].cash).toBe(1700);

    const u = applyAction(m.state, { type: 'UNMORTGAGE_PROPERTY', playerId: 'p1', spaceIndex: 39 }, new SeededRNG(1));
    expect(u.ok).toBe(true);
    expect(u.state.properties[39].mortgaged).toBe(false);
    expect(u.state.players[0].cash).toBe(1700 - 220); // $200 + 10% = $220
  });
});

describe('@boulevard/engine — Trading System', () => {
  it('executes atomic multi-asset trades, enforces 10% mortgaged transfer fee, and forbids trading groups with buildings', () => {
    const state = makeStandardGame(2);
    state.properties[1].ownerId = 'p1';
    state.properties[3].ownerId = 'p1';
    state.properties[1].houses = 1;
    state.properties[5].ownerId = 'p2';
    state.properties[5].mortgaged = true; // mortgage $100 -> $10 transfer fee
    state.players[0].getOutOfDetentionCards.push('fortune');

    // Trading space 1 while group has buildings must fail
    const blocked = applyAction(
      state,
      {
        type: 'PROPOSE_TRADE',
        playerId: 'p1',
        recipientId: 'p2',
        offerCash: 100,
        offerProperties: [1],
        offerJailCards: 0,
        requestCash: 0,
        requestProperties: [5],
        requestJailCards: 0,
      },
      new SeededRNG(1),
    );
    expect(blocked.ok).toBe(false);

    // Remove building and execute valid multi-asset trade
    state.properties[1].houses = 0;
    const proposed = applyAction(
      state,
      {
        type: 'PROPOSE_TRADE',
        playerId: 'p1',
        recipientId: 'p2',
        offerCash: 150,
        offerProperties: [1],
        offerJailCards: 1,
        requestCash: 0,
        requestProperties: [5],
        requestJailCards: 0,
      },
      new SeededRNG(1),
    );
    expect(proposed.ok).toBe(true);
    const tradeId = proposed.state.trades[0].id;

    const accepted = applyAction(
      proposed.state,
      { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId },
      new SeededRNG(1),
    );
    expect(accepted.ok).toBe(true);
    expect(accepted.state.properties[1].ownerId).toBe('p2');
    expect(accepted.state.properties[5].ownerId).toBe('p1');
    expect(accepted.state.players[1].getOutOfDetentionCards).toEqual(['fortune']);
    expect(accepted.state.players[0].cash).toBe(1500 - 150 - 10); // $10 transfer fee on mortgaged space 5
    expect(accepted.state.players[1].cash).toBe(1500 + 150);
  });
});

describe('@boulevard/engine — Detention (Jail) Mechanics', () => {
  it('supports paying bail, using a release card, escaping on doubles, and forced 3rd-turn release', () => {
    // 1. Pay bail
    const s1 = makeStandardGame(2);
    s1.players[0].inDetention = true;
    s1.players[0].position = 10;
    const paid = applyAction(s1, { type: 'PAY_DETENTION_BAIL', playerId: 'p1' }, new SeededRNG(1));
    expect(paid.ok).toBe(true);
    expect(paid.state.players[0].inDetention).toBe(false);
    expect(paid.state.players[0].cash).toBe(1450);

    // 2. Use card (returned to deck)
    const s2 = makeStandardGame(2);
    s2.players[0].inDetention = true;
    s2.players[0].position = 10;
    s2.players[0].getOutOfDetentionCards.push('civic');
    const deckBefore = s2.civicDeck.length;
    const used = applyAction(s2, { type: 'USE_DETENTION_CARD', playerId: 'p1' }, new SeededRNG(1));
    expect(used.ok).toBe(true);
    expect(used.state.players[0].inDetention).toBe(false);
    expect(used.state.civicDeck.length).toBe(deckBefore + 1);

    // 3. Escape on doubles (does NOT get extra doubles roll)
    const s3 = makeStandardGame(2);
    s3.players[0].inDetention = true;
    s3.players[0].position = 10;
    const esc = applyAction(s3, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([2, 2]));
    expect(esc.ok).toBe(true);
    expect(esc.state.players[0].inDetention).toBe(false);
    expect(esc.state.players[0].position).toBe(14);
    expect(esc.state.canRollAgain).toBe(false);

    // 4. 3rd failed roll forces $50 bail and movement
    const s4 = makeStandardGame(2);
    s4.players[0].inDetention = true;
    s4.players[0].position = 10;
    s4.players[0].detentionTurns = 2;
    const third = applyAction(s4, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]));
    expect(third.ok).toBe(true);
    expect(third.state.players[0].inDetention).toBe(false);
    expect(third.state.players[0].cash).toBe(1450);
    expect(third.state.players[0].position).toBe(13);
  });
});

describe('@boulevard/engine — Event Cards, Bankruptcy & Full AI Game', () => {
  it('handles debt resolution, liquidation recovery, bankruptcy to player, and bankruptcy to bank with auctions', () => {
    // Player owes $2000 hotel rent on Imperial Summit to p2 -> enters DEBT_RESOLUTION
    const state = makeStandardGame(3);
    state.properties[37].ownerId = 'p2';
    state.properties[39].ownerId = 'p2';
    state.properties[39].houses = 5; // $2000 rent
    state.properties[1].ownerId = 'p1';
    state.players[0].position = 36;
    state.players[0].cash = 100;

    const landed = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]));
    expect(landed.ok).toBe(true);
    expect(landed.state.phase).toBe('DEBT_RESOLUTION');
    expect(landed.state.pendingDebt?.amount).toBe(2000);

    // Bankruptcy to p2 transfers property 1 & remaining $100 to p2
    const bankrupt = applyAction(landed.state, { type: 'DECLARE_BANKRUPTCY', playerId: 'p1' }, new SeededRNG(1));
    expect(bankrupt.ok).toBe(true);
    expect(bankrupt.state.players[0].bankrupt).toBe(true);
    expect(bankrupt.state.properties[1].ownerId).toBe('p2');
    expect(bankrupt.state.players[1].cash).toBe(1600);

    // Now test bankruptcy to Bank -> unmortgages & starts bank auction for remaining 2 players!
    const bankState = makeStandardGame(3);
    bankState.players[0].position = 1;
    bankState.players[0].cash = 20;
    bankState.properties[6].ownerId = 'p1';
    bankState.properties[6].mortgaged = true;
    const taxHit = applyAction(bankState, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2])); // lands on 4 ($200 tax)
    expect(taxHit.state.phase).toBe('DEBT_RESOLUTION');

    const bankBroke = applyAction(taxHit.state, { type: 'DECLARE_BANKRUPTCY', playerId: 'p1' }, new SeededRNG(1));
    expect(bankBroke.ok).toBe(true);
    expect(bankBroke.state.phase).toBe('AUCTION');
    expect(bankBroke.state.auction?.spaceIndex).toBe(6);
    expect(bankBroke.state.properties[6].mortgaged).toBe(false);
    expect(bankBroke.state.properties[6].ownerId).toBeNull();
  });

  it('finishes game with accurate winner and rankings when 1 player remains', () => {
    const state = makeStandardGame(2);
    state.players[0].position = 1;
    state.players[0].cash = 10;
    const taxHit = applyAction(state, { type: 'ROLL_DICE', playerId: 'p1' }, new FixedRNG([1, 2]));
    const done = applyAction(taxHit.state, { type: 'DECLARE_BANKRUPTCY', playerId: 'p1' }, new SeededRNG(1));
    expect(done.ok).toBe(true);
    expect(done.state.phase).toBe('GAME_OVER');
    expect(done.state.winnerId).toBe('p2');
    expect(done.state.rankings[0].playerId).toBe('p2');
    expect(done.state.rankings[1].playerId).toBe('p1');
    expect(done.state.rankings[1].bankrupt).toBe(true);
  });

  it('runs a multi-player AI game cleanly for 300 actions without invalid moves', () => {
    const rng = new SeededRNG(777);
    let state = createGame({
      matchId: 'ai-sim',
      mode: 'ai',
      players: [
        { id: 'ai1', userId: 'ai1', name: 'Bot Alpha', token: 'compass', isAI: true, aiDifficulty: 'hard' },
        { id: 'ai2', userId: 'ai2', name: 'Bot Beta', token: 'crown', isAI: true, aiDifficulty: 'medium' },
        { id: 'ai3', userId: 'ai3', name: 'Bot Gamma', token: 'anchor', isAI: true, aiDifficulty: 'easy' },
        { id: 'ai4', userId: 'ai4', name: 'Bot Delta', token: 'falcon', isAI: true, aiDifficulty: 'hard' },
      ],
      rng,
      now: 1_000_000,
    });

    let steps = 0;
    while (state.phase !== 'GAME_OVER' && steps < 300) {
      let acted = false;
      for (const p of state.players) {
        if (p.bankrupt) continue;
        const action = chooseAIAction(state, p.id);
        if (action) {
          const res = applyAction(state, action, rng, 1_000_000 + steps * 500);
          expect(res.ok, `Action ${action.type} failed: ${res.error}`).toBe(true);
          state = res.state;
          acted = true;
          break;
        }
      }
      if (!acted && state.phase === 'AUCTION') {
        const fin = applyAction(state, { type: 'FINALIZE_AUCTION', force: true }, rng, 1_000_000 + steps * 500);
        expect(fin.ok).toBe(true);
        state = fin.state;
      }
      steps++;
    }

    expect(state.turnNumber).toBeGreaterThan(20);
    // Verify invariants: bank houses/hotels never negative and total conserved
    const housesOnBoard = Object.values(state.properties).reduce(
      (sum, p) => sum + (p.houses === 5 ? 0 : p.houses),
      0,
    );
    const hotelsOnBoard = Object.values(state.properties).reduce(
      (sum, p) => sum + (p.houses === 5 ? 1 : 0),
      0,
    );
    expect(state.housesAvailable + housesOnBoard).toBe(32);
    expect(state.hotelsAvailable + hotelsOnBoard).toBe(12);
    expect(COLOR_GROUPS.brown.spaces).toEqual([1, 3]);
  });
});
