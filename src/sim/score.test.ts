import { describe, expect, it } from 'vitest';
import { createRun, score } from './index';
import type { Run, Score } from './index';
import { testModel } from './testmodel';

const finish = (r: Run): Score => {
  r.step(1000);
  return score(testModel(), r.log, r.snapshot);
};

const perfect = (extra?: (r: Run) => void): Run => {
  const r = createRun(testModel());
  r.step(11);
  r.observe('graph:edge.saturation');
  r.act('rollback_rules');
  r.step(1);
  r.update('honest');
  extra?.(r);
  return r;
};

describe('score', () => {
  it('rewards perfect scripted play', () => {
    const s = finish(perfect());
    expect(s.outcome).toBe('won');
    expect(s.total).toBeGreaterThanOrEqual(90);
    expect(s.detect).toBe(15);
    expect(s.harm).toBe(15);
    expect(s.updates).toBe(10);
    expect(s.hints).toBe(0);
  });

  it('scores doing nothing as a loss with no recovery', () => {
    const r = createRun(testModel());
    const s = finish(r);
    expect(s.outcome).toBe('lost');
    expect(s.recover).toBe(0);
    expect(s.detect).toBe(0);
    expect(s.traffic).toBe(0);
    expect(s.updates).toBe(0);
    expect(s.total).toBeLessThan(30);
  });

  it('takes exactly 5 per landed harmful action', () => {
    const base = finish(perfect());
    const harmed = finish(perfect((r) => r.act('restart_db')));
    expect(harmed.harm).toBe(base.harm - 5);
    expect(harmed.total).toBe(base.total - 5);
  });

  it('takes exactly 3 per hint that returned a clue, nothing for an empty hint', () => {
    const base = finish(perfect());
    const hinted = finish(perfect((r) => r.hint()));
    expect(hinted.hints).toBe(1);
    expect(hinted.total).toBe(base.total - 3);
    const empty = finish(perfect((r) => { for (let i = 0; i < 6; i++) r.hint(); }));
    expect(empty.hints).toBe(3); // chg, log, old; the rest returned null
    expect(empty.total).toBe(base.total - 9);
  });

  it('keeps every field an integer within range', () => {
    for (const r of [perfect(), createRun(testModel()), perfect((x) => { x.act('restart_db'); x.hint(); })]) {
      const s = finish(r);
      const max = { total: 100, detect: 15, recover: 35, traffic: 25, harm: 15, updates: 10 };
      for (const [k, hi] of Object.entries(max)) {
        const v = s[k as keyof typeof max];
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(hi);
      }
    }
  });

  describe('a fast fix against the clean one', () => {
    const scoring = {
      detectParTicks: 20, recoverParTicks: 60, updateEveryTicks: 20,
      cleanFixAction: 'rollback_rules', shortcutActions: ['quick_fix'], shortcutPenalty: 8,
    };
    const m = testModel({ scoring });
    const play = (moves: (r: Run) => void, model = m): Score => {
      const r = createRun(model);
      r.step(11);
      r.observe('graph:edge.saturation');
      r.update('honest');
      moves(r);
      r.step(1000);
      return score(model, r.log, r.snapshot);
    };
    const sum = (s: Score) => s.detect + s.recover + s.traffic + s.harm + s.updates;

    it('a won run fixed only the fast way loses the shortcut penalty, shown as its own part', () => {
      const s = play((r) => r.act('quick_fix'));
      expect(s.outcome).toBe('won');
      expect(s.shortcut).toBe(-8);
      expect(s.total).toBe(sum(s) - 8);
      const plain = play((r) => r.act('quick_fix'), testModel());
      expect(plain.shortcut).toBe(0);
      expect(plain.total).toBe(s.total + 8);
    });

    describe('the four orders of the clean fix and the shortcut', () => {
      // held long enough for a slow clean fix to land before the win; the fault is at 10, the par 60, the clean fix takes 10
      const held = testModel({ scoring, win: { ...testModel().win, holdTicks: 20 } });
      const recoverWith = (s: Score, par: number) => Math.round(35 * Math.min(1, Math.max(0, 2 - (s.ticks - 10) / par)));
      const clean = play((r) => r.act('rollback_rules'), held);
      const shortcut = play((r) => r.act('quick_fix'), held);
      // the fast fix lands at 12, the clean one at 21
      const shortcutThenClean = play((r) => {
        r.act('rollback_rules');
        r.act('quick_fix');
      }, held);
      // the clean fix lands at 21, the fast fix after it, at 26
      const cleanThenShortcut = play((r) => {
        r.act('rollback_rules');
        r.step(14);
        r.act('quick_fix');
      }, held);
      const landedAt = (moves: (r: Run) => void, id: string) => {
        const r = createRun(held);
        r.step(11);
        moves(r);
        r.step(1000);
        return r.log.find((e) => e.type === 'action_landed' && e.actionId === id)?.tick;
      };

      it('clean only: no penalty, and the clean fix\'s delay is added to the par', () => {
        expect(clean.outcome).toBe('won');
        expect(clean.shortcut).toBe(0);
        expect(clean.recover).toBe(recoverWith(clean, 70));
      });
      it('shortcut only: the penalty, and the plain par', () => {
        expect(shortcut.outcome).toBe('won');
        expect(shortcut.shortcut).toBe(-8);
        expect(shortcut.recover).toBe(recoverWith(shortcut, 60));
      });
      it('shortcut then clean: the risk was taken, so the penalty stays and the par is not extended', () => {
        expect(landedAt((r) => { r.act('rollback_rules'); r.act('quick_fix'); }, 'quick_fix')).toBe(12);
        expect(landedAt((r) => { r.act('rollback_rules'); r.act('quick_fix'); }, 'rollback_rules')).toBe(21);
        expect(shortcutThenClean.outcome).toBe('won');
        expect(shortcutThenClean.shortcut).toBe(-8);
        expect(shortcutThenClean.recover).toBe(recoverWith(shortcutThenClean, 60));
        expect(shortcutThenClean.total).toBeLessThanOrEqual(clean.total);
      });
      it('clean then shortcut: the clean fix was already in, so no penalty and the par is extended', () => {
        expect(landedAt((r) => { r.act('rollback_rules'); r.step(14); r.act('quick_fix'); }, 'quick_fix')).toBe(26);
        expect(cleanThenShortcut.outcome).toBe('won');
        expect(cleanThenShortcut.shortcut).toBe(0);
        expect(cleanThenShortcut.recover).toBe(recoverWith(cleanThenShortcut, 70));
      });
      it('no penalty with no shortcut taken', () => {
        expect(play((r) => r.act('rollback_rules')).shortcut).toBe(0);
      });
    });

    it('no penalty on a lost run', () => {
      const lost = testModel({ scoring, maxTicks: 30, win: { ...testModel().win, holdTicks: 100 } });
      const s = play((r) => r.act('quick_fix'), lost);
      expect(s.outcome).toBe('lost');
      expect(s.shortcut).toBe(0);
    });

    it("the clean fix's own delay is added to the recovery par, so it is not punished for it", () => {
      const tight = { ...scoring, recoverParTicks: 20 };
      const late = (r: Run) => {
        r.step(29);
        r.act('rollback_rules');
      };
      const without = play(late, testModel({ scoring: { ...tight, cleanFixAction: undefined } }));
      const withClean = play(late, testModel({ scoring: tight }));
      expect(without.outcome).toBe('won');
      // won about 46 ticks after the fault: 35 x (2 - 46/20) is 0; with the par at 20 + 10, 35 x (2 - 46/30) is 16
      expect(without.recover).toBe(0);
      expect(withClean.recover).toBeGreaterThan(10);
      expect(withClean.recover).toBe(Math.round(35 * Math.min(1, Math.max(0, 2 - (withClean.ticks - 10) / 30))));
    });

    it('the total stays an integer from 0 to 100, the penalty floored at 0', () => {
      const harsh = testModel({ scoring: { ...scoring, shortcutPenalty: 1000 } });
      const s = play((r) => r.act('quick_fix'), harsh);
      expect(s.total).toBe(0);
      expect(s.shortcut).toBe(-1000);
      for (const x of [s, play((r) => r.act('quick_fix')), play((r) => r.act('rollback_rules'))]) {
        expect(Number.isInteger(x.total) && Number.isInteger(x.shortcut)).toBe(true);
        expect(x.total).toBeGreaterThanOrEqual(0);
        expect(x.total).toBeLessThanOrEqual(100);
      }
    });
  });

  it('gives full updates credit when no window has completed', () => {
    const m = testModel({ maxTicks: 25 });
    const r = createRun(m);
    r.step(1000);
    expect(score(m, r.log, r.snapshot).updates).toBe(10);
  });

  it('gives no updates credit for dishonest updates', () => {
    const m = testModel({ maxTicks: 100, lose: { maxFailedRequests: 1e9 } });
    const r = createRun(m);
    r.step(12);
    r.update('spin');
    r.step(1000);
    expect(score(m, r.log, r.snapshot).updates).toBe(0);
    const h = createRun(m);
    h.step(12);
    h.update('honest');
    h.step(1000);
    expect(score(m, h.log, h.snapshot).updates).toBe(3); // 1 of 4 windows = 2.5, rounded
  });
});
