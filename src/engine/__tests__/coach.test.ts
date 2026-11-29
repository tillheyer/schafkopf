import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  GameState,
  adviseBid,
  adviseCard,
  applyAction,
  chooseAction,
  createRng,
  dealGame,
  judgeBid,
  judgeCardAction,
  legalBids,
  legalCards,
  newMatch,
  tipText,
} from '../index';

const fast = (seed: number) => ({ samples: 8, rng: createRng(seed) });

describe('Trainingsmodus', () => {
  it('bewertet Ansagen und Karten eines ganzen Spiels', () => {
    let judged = 0;
    for (let seed = 1; seed <= 6; seed++) {
      let s: GameState = dealGame(newMatch(DEFAULT_RULES), createRng(seed * 13));
      let steps = 0;
      while (s.phase !== 'finished') {
        const a = chooseAction(s, s.turn);
        if (s.turn === 0 && s.phase === 'bidding' && a.type === 'bid') {
          const adv = adviseBid(s, 0, a.contract, fast(seed));
          expect(adv.best === null || legalBids(s, 0).some((b) => JSON.stringify(b) === JSON.stringify(adv.best))).toBe(true);
          const fb = judgeBid(adv, s, 0, a.contract);
          expect(fb.title.length).toBeGreaterThan(5);
          expect(tipText(adv).length).toBeGreaterThan(5);
          judged++;
        }
        if (s.turn === 0 && s.phase === 'playing') {
          const adv = adviseCard(s, 0, fast(seed + steps));
          expect(adv.cards).toEqual(legalCards(s, 0));
          expect(adv.cards).toContain(adv.best);
          const fb = judgeCardAction(adv, s, 0, a);
          if (fb && fb.cost !== null) expect(fb.cost).toBeGreaterThanOrEqual(0);
          if (a.type === 'play' && a.card === adv.best && adv.cards.length > 1) expect(fb!.grade).toBe('top');
          judged++;
        }
        s = applyAction(s, a);
        if (++steps > 120) throw new Error('Endlosschleife');
      }
    }
    expect(judged).toBeGreaterThan(10);
  });

  it('MEGAs eigene Karte kostet nichts, eine schlechtere kostet etwas', () => {
    let worse = 0;
    for (let seed = 1; seed <= 20; seed++) {
      let s: GameState = dealGame(newMatch(DEFAULT_RULES), createRng(seed * 7));
      while (s.phase !== 'finished' && !(s.phase === 'playing' && s.turn === 0 && legalCards(s, 0).length > 2)) {
        s = applyAction(s, chooseAction(s, s.turn));
      }
      if (s.phase === 'finished') continue;
      const adv = adviseCard(s, 0, fast(seed));
      const i = adv.values.indexOf(Math.min(...adv.values));
      const card = adv.cards[i];
      if (card === adv.best) continue;
      const fb = judgeCardAction(adv, s, 0, { type: 'play', player: 0, card })!;
      expect(fb.cost!).toBeGreaterThanOrEqual(0);
      if (fb.cost! > 0.5) worse++;
    }
    expect(worse).toBeGreaterThan(0);
  });
});
