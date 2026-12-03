import { describe, expect, it } from 'vitest';
import { createRun, replay, score } from './index';
import type { ActionDef, CaseModel } from './index';
import { testModel } from './testmodel';

/**
 * An action with `failsWhen` does nothing when it lands while that condition
 * holds (judged on the snapshot before the landing tick, like every other
 * condition): no effects, no clears, an `action_failed` event, and it can be
 * tried again.
 */
const guarded: ActionDef = {
  id: 'switch_db', target: 'db', label: 'Switch the db over', verb: 'switch',
  delayTicks: 5, effects: [{ target: 'db', flags: { switched: true } }], clears: ['old'],
  resolves: false, harmful: false, once: true,
  // refused while the edge still runs the bad rules
  failsWhen: { metric: 'edge.flag:rules', op: '==', value: 'v2' },
  failKey: 'switch_failed',
};

const model = (over: Partial<CaseModel> = {}): CaseModel => {
  const base = testModel();
  return {
    ...base,
    timeline: [
      ...base.timeline,
      { at: 1, kind: 'deploy', target: 'db', label: 'old db', modifier: { target: 'db', flags: { old: true } } },
    ],
    actions: [...base.actions, guarded],
    ...over,
  };
};

const types = (log: readonly { type: string }[]) => log.map((e) => e.type);

describe('failsWhen', () => {
  it('lands as a failure while the condition holds: no effects, no clears, an action_failed event', () => {
    const r = createRun(model());
    r.step(12);
    expect(r.act('switch_db')).toEqual({ ok: true });
    r.step(5);
    expect(r.snapshot.tick).toBe(17);
    expect(r.log.filter((e) => e.type === 'action_failed')).toEqual([{ tick: 17, type: 'action_failed', actionId: 'switch_db' }]);
    expect(r.log.some((e) => e.type === 'action_landed' && e.actionId === 'switch_db')).toBe(false);
    expect(r.snapshot.flags.db).toEqual({ old: true });
    expect(r.snapshot.pending).toEqual([]);
    // a failure is not a change to the city
    expect(r.snapshot.changes.some((ch) => ch.byPlayer)).toBe(false);
  });

  it('can be tried again after a failure, even when it is once, and then lands', () => {
    // a city that is never won, so the run is still going at the end
    const r = createRun(model({ win: { ...testModel().win, holdTicks: 1000 } }));
    r.step(12);
    r.act('switch_db');
    r.step(5);
    r.act('rollback_rules');
    r.step(10);
    expect(r.snapshot.flags.edge?.rules).toBeUndefined();
    expect(r.act('switch_db')).toEqual({ ok: true });
    r.step(5);
    expect(r.log.filter((e) => e.type === 'action_landed' && e.actionId === 'switch_db')).toHaveLength(1);
    expect(r.snapshot.flags.db).toEqual({ switched: true });
    // once it has landed, once holds
    expect(r.act('switch_db')).toEqual({ ok: false, reason: 'already_done' });
  });

  it('is judged on the snapshot before the landing tick', () => {
    // the rollback lands at 20 and clears the flag on that tick; the switch landing at 20 still sees the flag
    const same = createRun(model());
    same.step(10);
    same.act('rollback_rules');
    same.step(5);
    same.act('switch_db');
    same.step(5);
    expect(types(same.log.filter((e) => e.tick === 20))).toEqual(['action_landed', 'action_failed']);
    // landing one tick later, it sees the flag gone
    const later = createRun(model());
    later.step(10);
    later.act('rollback_rules');
    later.step(6);
    later.act('switch_db');
    later.step(5);
    expect(later.log.some((e) => e.type === 'action_landed' && e.actionId === 'switch_db')).toBe(true);
  });

  it('a failed clean fix does not count as landed for scoring', () => {
    const m = model({ scoring: { ...testModel().scoring, cleanFixAction: 'switch_db' } });
    const r = createRun(m);
    r.step(12);
    r.act('switch_db');
    r.act('quick_fix');
    r.step(200);
    expect(r.snapshot.status).toBe('won');
    const s = score(m, r.log, r.snapshot);
    const landed = createRun(m);
    landed.step(12);
    landed.act('quick_fix');
    landed.step(200);
    expect(s).toEqual(score(m, landed.log, landed.snapshot));
  });

  it('replays to the same log and score', () => {
    const r = createRun(model());
    r.step(12);
    r.act('switch_db');
    r.step(6);
    r.act('rollback_rules');
    r.step(12);
    r.act('switch_db');
    r.step(300);
    const again = replay(model(), r.seed, [...r.inputs]);
    expect(again.log).toEqual(r.log);
    expect(again.snapshot).toEqual(r.snapshot);
    expect(r.log.filter((e) => e.type === 'action_failed')).toHaveLength(1);
  });

  it('an action without failsWhen lands as before', () => {
    const r = createRun(model());
    r.step(12);
    r.act('rollback_rules');
    r.step(10);
    expect(r.log.filter((e) => e.type === 'action_landed').map((e) => e.tick)).toEqual([22]);
    expect(r.log.some((e) => e.type === 'action_failed')).toBe(false);
  });
});
