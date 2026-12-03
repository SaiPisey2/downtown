import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRun, type Snapshot } from '../sim';
import { fuzz, playScript, type ScriptStep } from '../../test/bot/bot';
import { answerFor, cases, parseCase } from './index';

const text = readFileSync(new URL('./edge-rule.yaml', import.meta.url), 'utf8');
const c = parseCase(text, 'edge-rule.yaml');

/** the rules update goes out at tick 80 and the edge runs out of CPU at 82 */
const FAULT = 82;
const KEY_CLUES: ScriptStep[] = [
  { at: 140, do: 'observe', arg: 'graph:edge.saturation' },
  { at: 200, do: 'observe', arg: 'changes' },
];
const honestUpdates = (until: number): ScriptStep[] => {
  const out: ScriptStep[] = [];
  out.push({ at: 90, do: 'update', arg: 'investigating' });
  for (let t = 90 + c.scoring.updateEveryTicks; t < until; t += c.scoring.updateEveryTicks) {
    out.push({ at: t, do: 'update', arg: 'cause_found' });
  }
  return out;
};
const byTick = (s: ScriptStep[]): ScriptStep[] => [...s].sort((a, b) => a.at - b.at);

/** a run where the player does only `actions`, read at `tick` */
const at = (tick: number, actions: { at: number; id: string }[] = []): Snapshot => {
  const run = createRun(c);
  for (const a of [...actions].sort((x, y) => x.at - y.at)) {
    run.step(a.at - run.snapshot.tick);
    expect(run.act(a.id)).toEqual({ ok: true });
  }
  run.step(tick - run.snapshot.tick);
  return run.snapshot;
};

describe('edge-rule case', () => {
  it('the debrief states no publication date', () => {
    expect(c.debrief.realTeam).not.toMatch(/2019|July/);
  });

  it('loads and is exported by id with its source', () => {
    expect(c.id).toBe('edge-rule');
    // version 2 moved the incident earlier: links made against version 1 are refused
    expect(c.version).toBe(2);
    expect(cases['edge-rule']?.title).toBe('The rule that ate the city');
    expect(Object.keys(c.nodes).sort()).toEqual(
      ['accounts', 'api', 'cache', 'db', 'edge', 'filter', 'gate', 'orders', 'web'],
    );
    expect(c.source).toEqual({
      url: 'https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/',
      publisher: 'Cloudflare',
      date: '2019-07-02',
    });
    expect(c.maxTicks).toBe(3600);
    expect(c.ticksPerSecond).toBe(4);
  });

  it('is healthy until the rules deploy, then the edge chokes', () => {
    const run = createRun(c);
    for (let t = 1; t <= 79; t++) {
      run.step();
      expect(run.snapshot.impact.errorRate, `tick ${t}`).toBeLessThan(0.01);
    }
    run.step(140 - 79);
    // most requests fail (the gate retries twice)
    expect(run.snapshot.impact.errorRate).toBeGreaterThan(0.55);
    expect(run.snapshot.nodes.edge!.saturation).toBe(1);
    const faults = run.log.filter((e) => e.type === 'fault');
    expect(faults[0]?.tick).toBe(FAULT);
    expect(run.log.filter((e) => e.type === 'deploy').map((e) => e.tick)).toEqual([68, 80]);
  });

  it('a harmless orders deploy goes out just before the rules, and the orders service stays healthy through the fault', () => {
    const run = createRun(c);
    run.step(FAULT);
    expect(run.snapshot.changes.map((ch) => [ch.tick, ch.target])).toEqual([[68, 'orders'], [80, 'filter']]);
    for (let t = FAULT; t < 900; t++) {
      const o = run.snapshot.nodes.orders!;
      expect(o.errorRate, `tick ${t}`).toBeLessThan(0.01);
      expect(o.saturation, `tick ${t}`).toBeLessThan(0.95);
      run.step();
    }
  });

  const BOT_A_SCRIPT: ScriptStep[] = byTick([...KEY_CLUES, { at: FAULT + 100, do: 'act', arg: 'filter_off' }, ...honestUpdates(700)]);
  const BOT_B_SCRIPT: ScriptStep[] = byTick([...KEY_CLUES, { at: FAULT + 100, do: 'act', arg: 'rollback_rules' }, ...honestUpdates(1000)]);
  const share = (s: Snapshot) => s.impact.failed / c.lose.maxFailedRequests;

  it('Bot A: switching the filter off wins with a good score, less the fast-fix penalty', () => {
    const { run, score } = playScript(c, BOT_A_SCRIPT);
    expect(run.snapshot.status).toBe('won');
    expect(score.shortcut).toBe(-10);
    expect(score.total).toBeGreaterThanOrEqual(80);
    expect(score.total).toBeLessThanOrEqual(88);
    // kept off the edges of its band, so a one-point shift elsewhere does not break it
    expect(score.total).toBeGreaterThanOrEqual(83);
    expect(score.total).toBeLessThanOrEqual(86);
    // the meter shows real pressure at the win
    expect(share(run.snapshot)).toBeGreaterThanOrEqual(0.12);
    expect(share(run.snapshot)).toBeLessThanOrEqual(0.25);
  });

  it('Bot B: rolling the rules back recovers later than Bot A but scores higher', () => {
    const a = playScript(c, BOT_A_SCRIPT);
    const b = playScript(c, BOT_B_SCRIPT);
    expect(b.run.snapshot.status).toBe('won');
    expect(b.run.snapshot.tick).toBeGreaterThan(a.run.snapshot.tick);
    expect(b.score.shortcut).toBe(0);
    expect(b.score.total).toBeGreaterThanOrEqual(88);
    expect(b.score.total).toBeLessThanOrEqual(96);
    expect(b.score.total).toBeGreaterThan(a.score.total);
  });

  it('no order of the fast fix and the clean fix scores above the clean fix alone, with the same other inputs', () => {
    const others = [...KEY_CLUES, ...honestUpdates(1700)];
    const clean = playScript(c, byTick([...others, { at: FAULT + 100, do: 'act', arg: 'rollback_rules' }]));
    const over: string[] = [];
    for (let f = FAULT; f <= FAULT + 700; f += 20) {
      for (const withClean of [false, true]) {
        const acts: ScriptStep[] = [{ at: f, do: 'act', arg: 'filter_off' }];
        if (withClean) acts.push({ at: FAULT + 100, do: 'act', arg: 'rollback_rules' });
        const s = playScript(c, byTick([...others, ...acts])).score;
        if (s.total > clean.score.total) over.push(`filter_off at ${f}${withClean ? ' with the rollback' : ''}: ${s.total}`);
      }
    }
    expect(over).toEqual([]);
  });

  it('a clean fix started 600 ticks after the fault still wins', () => {
    const { run, score } = playScript(c, byTick([...KEY_CLUES, { at: FAULT + 600, do: 'act', arg: 'rollback_rules' }, ...honestUpdates(1700)]));
    expect(run.snapshot.status).toBe('won');
    expect(score.total).toBeLessThan(playScript(c, BOT_B_SCRIPT).score.total);
  });

  it('a late fast fix (900 ticks after the fault) still wins, with a clearly lower score than Bot A', () => {
    const { run, score } = playScript(c, byTick([...KEY_CLUES, { at: FAULT + 900, do: 'act', arg: 'filter_off' }, ...honestUpdates(1700)]));
    expect(run.snapshot.status).toBe('won');
    expect(score.total).toBeLessThanOrEqual(playScript(c, BOT_A_SCRIPT).score.total - 20);
  });

  it('left alone, the city is lost on impact 1,150 to 1,350 ticks after the fault (about five minutes), scoring under 30', () => {
    const { run, score } = playScript(c, []);
    expect(run.snapshot.status).toBe('lost');
    expect(run.log.at(-1)).toMatchObject({ type: 'lost', reason: 'impact' });
    expect(run.snapshot.tick - FAULT).toBeGreaterThanOrEqual(1150);
    expect(run.snapshot.tick - FAULT).toBeLessThanOrEqual(1350);
    expect(score.total).toBeLessThan(30);
  });

  it('the scripted runs, won or lost, are over within six real minutes ("most cases take 2 to 6 minutes")', () => {
    const runs = [
      BOT_A_SCRIPT,
      BOT_B_SCRIPT,
      byTick([...KEY_CLUES, { at: FAULT + 600, do: 'act', arg: 'rollback_rules' }, ...honestUpdates(1700)]),
      byTick([...KEY_CLUES, { at: FAULT + 900, do: 'act', arg: 'filter_off' }, ...honestUpdates(1700)]),
      [],
    ].map((s) => playScript(c, s).run.snapshot.tick / c.ticksPerSecond / 60);
    expect(c.card?.minutes).toEqual([2, 6]);
    expect(Math.max(...runs)).toBeLessThanOrEqual(6);
    // the clean fix, the one the case is built around, takes a couple of minutes
    expect(runs[1]).toBeGreaterThanOrEqual(2);
    // and the trouble starts within the first half minute
    expect(FAULT / c.ticksPerSecond).toBeLessThanOrEqual(30);
    // why the copy says "most": a block left on after the fix keeps the city failing far longer
    const blocked = playScript(c, [{ at: 140, do: 'act', arg: 'block_sources' }, { at: FAULT + 100, do: 'act', arg: 'filter_off' }]);
    expect(blocked.run.snapshot.tick / c.ticksPerSecond / 60).toBeGreaterThan(6);
  });

  it('an action before anything is wrong is refused, and the run goes on to the fault', () => {
    const run = createRun(c);
    run.step(10);
    expect(run.act('filter_off')).toEqual({ ok: false, reason: 'too_early' });
    expect(run.inputs).toEqual([{ tick: 10, kind: 'act', id: 'filter_off' }]);
    run.step(140 - 10);
    expect(run.snapshot.params.filter!.enabled).toBe(true);
    expect(run.log.some((e) => e.type === 'fault')).toBe(true);
    expect(run.snapshot.impact.errorRate).toBeGreaterThan(0.5);
    // the deploys alone open nothing: actions wait for the fault itself
    const after = createRun(c);
    after.step(81);
    expect(after.act('filter_off')).toEqual({ ok: false, reason: 'too_early' });
    after.step(1);
    expect(after.act('filter_off')).toEqual({ ok: true });
  });


  const harmful = c.actions.filter((a) => a.harmful).map((a) => a.id);
  it('has exactly the three harmful actions', () => {
    expect(harmful.sort()).toEqual(['block_sources', 'restart_edge', 'rollback_orders']);
  });

  for (const tick of [140, 320]) {
    it.each(['block_sources', 'restart_edge', 'rollback_orders'])(`%s at tick ${tick} fails more requests by tick 740 than doing nothing`, (id) => {
      const nothing = at(740).impact.failed;
      expect(at(740, [{ at: tick, id }]).impact.failed).toBeGreaterThan(nothing);
    });
  }

  it('lifting the block is not harmful and undoes the block', () => {
    expect(c.actions.find((a) => a.id === 'unblock_sources')?.harmful).toBe(false);
    const blocked = at(740, [{ at: 140, id: 'block_sources' }]).impact.failed;
    const lifted = at(740, [{ at: 140, id: 'block_sources' }, { at: 240, id: 'unblock_sources' }]).impact.failed;
    expect(lifted).toBeLessThan(blocked);
  });

  it('a block left in place stops the win after the fix', () => {
    const run = createRun(c);
    run.step(140);
    run.act('block_sources');
    run.step(180);
    run.act('filter_off');
    run.step(600);
    expect(run.snapshot.status).not.toBe('won');
    run.act('unblock_sources');
    run.step(400);
    expect(run.snapshot.status).toBe('won');
  });

  it('scaling the api does nothing for the fault', () => {
    const scale = c.actions.find((a) => a.id === 'scale_api');
    expect(scale?.harmful).toBe(false);
    for (const tick of [140, 320]) {
      const nothing = at(740).impact.errorRate;
      expect(Math.abs(at(740, [{ at: tick, id: 'scale_api' }]).impact.errorRate - nothing)).toBeLessThanOrEqual(0.02);
    }
  });

  it('finds the key clues only once the fault is on', () => {
    const run = createRun(c);
    // after the orders deploy, before the rules
    run.step(75);
    expect(run.observe('graph:edge.saturation')).toEqual([]);
    expect(run.observe('changes')).toEqual([]);
    run.step(65);
    expect(run.observe('graph:edge.saturation').map((x) => x.id)).toEqual(['cpu_everywhere']);
    expect(run.observe('changes').map((x) => x.id)).toEqual(['deploy_before']);
    expect(run.observe('ask:netops:volume').map((x) => x.id)).toEqual(['volume_normal']);
    expect(run.observe('graph:orders.errorRate').map((x) => x.id)).toEqual(['orders_fine']);
  });

  const recovery: [string, ScriptStep[]][] = [
    ['restart_edge', [{ at: 140, do: 'act', arg: 'restart_edge' }]],
    ['block_sources', [{ at: 140, do: 'act', arg: 'block_sources' }, { at: 340, do: 'act', arg: 'unblock_sources' }]],
    ['rollback_orders', [{ at: 140, do: 'act', arg: 'rollback_orders' }]],
    ['restart_edge then rollback_orders', [{ at: 140, do: 'act', arg: 'restart_edge' }, { at: 200, do: 'act', arg: 'rollback_orders' }]],
  ];
  for (const [bot, script] of [['Bot A', BOT_A_SCRIPT], ['Bot B', BOT_B_SCRIPT]] as const) {
    it.each(recovery)(`a mistake (%s) followed by the fix is still won, with a lower score than ${bot}`, (_name, mistakes) => {
      const clean = playScript(c, script);
      const m = playScript(c, byTick([...script, ...mistakes]));
      expect(m.run.snapshot.status).toBe('won');
      expect(m.run.snapshot.tick).toBeLessThan(c.maxTicks);
      expect(m.score.total).toBeLessThan(clean.score.total);
    });
  }

  const asks = c.cast.flatMap((m) => m.questions.map((q) => ({ m, q, route: `ask:${m.id}:${q.id}` })));
  it('before any deploy, no question reveals a clue and the "before" answers are shown', () => {
    const run = createRun(c);
    run.step(60);
    for (const { m, q, route } of asks) {
      expect(run.observe(route), route).toEqual([]);
      expect(answerFor(c, m.id, q.id, run.snapshot), route).toBe(q.answerBefore ?? q.answer);
    }
    expect(asks.filter((x) => x.q.answerBefore !== undefined).length).toBe(asks.length);
  });

  it('during the fault, every question gives its normal answer and reveals its clue', () => {
    const run = createRun(c);
    run.step(500);
    for (const { m, q, route } of asks) {
      expect(answerFor(c, m.id, q.id, run.snapshot), route).toBe(q.answer);
      expect(run.observe(route).map((x) => x.id), route).toEqual([q.reveals]);
    }
  });

  it('the shipped answer follows the rules deploy from its own tick, and stays true after a rollback', () => {
    const run = createRun(c);
    // three true states: nothing yet, then only the orders deploy, then both
    run.step(67);
    expect(answerFor(c, 'devlead', 'shipped', run.snapshot)).toBe('Nothing has gone out today.');
    run.step(1);
    expect(answerFor(c, 'devlead', 'shipped', run.snapshot)).toBe('Just a small orders deploy from my team, wording fixes.');
    run.step(11);
    expect(answerFor(c, 'devlead', 'shipped', run.snapshot)).toBe('Just a small orders deploy from my team, wording fixes.');
    run.step(1);
    expect(answerFor(c, 'devlead', 'shipped', run.snapshot)).toBe(
      'Two things this afternoon. My team put out a small orders deploy, and just after it the filter team pushed a rules update. Rules updates go to every edge machine at the same moment.',
    );
    expect(run.observe('ask:devlead:shipped').map((x) => x.id)).toEqual(['rules_today']);
    const rolled = createRun(c);
    rolled.step(90);
    rolled.act('rollback_rules');
    rolled.step(310);
    expect(rolled.log.some((e) => e.type === 'action_landed' && e.actionId === 'rollback_rules')).toBe(true);
    expect(answerFor(c, 'devlead', 'shipped', rolled.snapshot)).toMatch(/rules update/);
  });

  it('keeps the cast honest: teammates have 3-4 questions, the stakeholder none, every answer that tells a fact reveals a clue', () => {
    for (const m of c.cast) {
      if (m.role === 'stakeholder') expect(m.questions).toHaveLength(0);
      else {
        expect(m.questions.length).toBeGreaterThanOrEqual(3);
        expect(m.questions.length).toBeLessThanOrEqual(4);
        for (const q of m.questions) {
          expect(q.reveals, `${m.id}.${q.id}`).toBeDefined();
          expect(m.knows).toContain(q.reveals);
        }
      }
    }
    expect(c.updates.filter((u) => u.honest)).toHaveLength(3);
    expect(c.updates.filter((u) => !u.honest)).toHaveLength(1);
  });

  it('fuzz: random inputs never throw and every sampled number is finite and non-negative', () => {
    const bad: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (typeof v === 'number') {
        if (!Number.isFinite(v) || v < 0) bad.push(`${path}=${v}`);
      } else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
      }
    };
    for (let seed = 1; seed <= 50; seed++) {
      let sampled = 0;
      expect(() => fuzz(c, seed, 400, {
        sample: (s) => {
          sampled++;
          walk(s, `seed ${seed} tick ${s.tick}`);
        },
      })).not.toThrow();
      expect(sampled).toBeGreaterThan(0);
    }
    expect(bad).toEqual([]);
  });

  it('fuzz: nothing is taken before the fault, and only then is an act refused as too early', () => {
    let early = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const run = fuzz(c, seed, 400);
      const trouble = run.log.find((e) => e.type === 'fault')?.tick ?? Infinity;
      for (const e of run.log) {
        if (e.type === 'action') expect(e.tick, `seed ${seed}`).toBeGreaterThanOrEqual(trouble);
        if (e.type === 'action_rejected' && e.reason === 'too_early') {
          early++;
          expect(e.tick, `seed ${seed}`).toBeLessThan(trouble);
        }
      }
    }
    expect(early).toBeGreaterThan(0);
  });

  it('fuzz after the fix: the recovery path and post-fix mistakes stay finite and non-negative', () => {
    const bad: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (typeof v === 'number') {
        if (!Number.isFinite(v) || v < 0) bad.push(`${path}=${v}`);
      } else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
      }
    };
    let toTheEnd = 0;
    let harmAfterFix = 0;
    const harmfulIds = new Set(harmful);
    for (let seed = 1; seed <= 50; seed++) {
      let sampled = 0;
      const run = fuzz(c, seed, 400, {
        fix: { at: 90, action: 'filter_off' },
        endless: true,
        sample: (s) => {
          sampled++;
          walk(s, `seed ${seed} tick ${s.tick}`);
        },
      });
      const fixedAt = run.log.find((e) => e.type === 'action_landed' && e.actionId === 'filter_off')?.tick;
      expect(fixedAt).toBeDefined();
      harmAfterFix += run.log.filter((e) => e.type === 'action_landed' && harmfulIds.has(e.actionId) && e.tick > fixedAt!).length;
      expect(sampled).toBeGreaterThan(0);
      if (run.snapshot.tick === c.maxTicks) toTheEnd++;
    }
    expect(bad).toEqual([]);
    expect(toTheEnd).toBeGreaterThanOrEqual(40);
    expect(harmAfterFix).toBeGreaterThan(50);
  }, 30_000); // 50 runs to the end of the clock: slow when the whole suite runs at once

  it('fuzz is deterministic', () => {
    const one = fuzz(c, 7, 400);
    const two = fuzz(c, 7, 400);
    expect(two.log).toEqual(one.log);
    expect(two.inputs).toEqual(one.inputs);
    expect(two.snapshot).toEqual(one.snapshot);
    const opts = { fix: { at: 90, action: 'filter_off' }, endless: true };
    const fixed = fuzz(c, 7, 400, opts);
    const again = fuzz(c, 7, 400, opts);
    expect(again.log).toEqual(fixed.log);
    expect(again.inputs).toEqual(fixed.inputs);
    expect(again.snapshot).toEqual(fixed.snapshot);
  });

  describe('no trap: a mistake around the fix never leaves the city without a winning move', () => {
    type Act = { at: number; id: string };
    const delay = (id: string) => c.actions.find((a) => a.id === id)!.delayTicks;
    /** plays the acts, one tick at a time, and keeps the city's error rate at every tick */
    const play = (acts: Act[], model = c) => {
      const run = createRun(model);
      const err: number[] = [];
      const todo = [...acts].sort((a, b) => a.at - b.at);
      while (run.snapshot.status === 'running') {
        while (todo.length && todo[0]!.at <= run.snapshot.tick) {
          const a = todo.shift()!;
          expect(run.act(a.id), `${a.id} at ${a.at}`).toEqual({ ok: true });
        }
        run.step();
        err[run.snapshot.tick] = run.snapshot.impact.errorRate;
      }
      return { run, err };
    };
    const FIX_AT = FAULT + 100;
    const mistakes = (land: number): [string, Act[]][] => [
      ['rollback_orders', [{ at: land - delay('rollback_orders'), id: 'rollback_orders' }]],
      ['restart_edge', [{ at: land - delay('restart_edge'), id: 'restart_edge' }]],
      ['block_sources, lifted 100 ticks later', [
        { at: land - delay('block_sources'), id: 'block_sources' },
        { at: land - delay('block_sources') + 100, id: 'unblock_sources' },
      ]],
    ];
    const sweep: { label: string; acts: Act[] }[] = [];
    for (const fix of ['filter_off', 'rollback_rules']) {
      const fixLands = FIX_AT + delay(fix);
      for (let off = -60; off <= 180; off += 10) {
        for (const [name, acts] of mistakes(fixLands + off)) {
          sweep.push({ label: `${fix} at ${FIX_AT}, ${name} landing at fix${off >= 0 ? '+' : ''}${off}`, acts: [{ at: FIX_AT, id: fix }, ...acts] });
        }
      }
    }

    it('every mistake landing from 60 ticks before the fix lands to 180 after, around either fix, is still won', () => {
      const lost = sweep.filter(({ acts }) => play(acts).run.snapshot.status !== 'won').map((x) => x.label);
      expect(lost).toEqual([]);
    }, 60_000);

    /** the last tick a harmful effect is still on, from the log: restarts and rollbacks for their time, a block until it is lifted */
    const quietFrom = (log: readonly import('../sim').GameEvent[]): number => {
      let quiet = 0;
      let blockedSince: number | null = null;
      for (const e of log) {
        if (e.type !== 'action_landed') continue;
        if (e.actionId === 'block_sources') blockedSince = e.tick;
        if (e.actionId === 'unblock_sources' && blockedSince !== null) { quiet = Math.max(quiet, e.tick); blockedSince = null; }
        for (const m of c.actions.find((a) => a.id === e.actionId)?.effects ?? []) {
          if (m.forTicks !== undefined && c.actions.find((a) => a.id === e.actionId)!.harmful) quiet = Math.max(quiet, e.tick + m.forTicks);
        }
      }
      return blockedSince === null ? quiet : Infinity;
    };
    const fixedAt = (log: readonly import('../sim').GameEvent[]) =>
      log.find((e) => e.type === 'action_landed' && (e.actionId === 'filter_off' || e.actionId === 'rollback_rules'))?.tick;
    const endless = { ...c, win: { ...c.win, holdTicks: c.maxTicks + 1 }, lose: { maxFailedRequests: Number.MAX_VALUE } };

    it('once the fix has landed and no harmful effect is on, the city is back under 1% errors within 300 ticks', () => {
      const bad: string[] = [];
      const check = (label: string, log: readonly import('../sim').GameEvent[], errAt: (t: number) => number | undefined, end: number) => {
        const fixed = fixedAt(log);
        if (fixed === undefined) return false;
        const from = Math.max(fixed, quietFrom(log));
        if (from + 300 > end) return false;
        let ok = false;
        for (let t = from; t <= from + 300 && !ok; t++) ok = (errAt(t) ?? 1) < 0.01;
        if (!ok) bad.push(`${label}: still failing 300 ticks after tick ${from}`);
        return true;
      };
      for (const { label, acts } of sweep) {
        const { run, err } = play(acts, endless);
        expect(check(label, run.log, (t) => err[t], run.snapshot.tick), label).toBe(true);
      }
      // random players with a fix, playing on to the end of the clock
      let checked = 0;
      for (let seed = 1; seed <= 30; seed++) {
        const err: number[] = [];
        const run = fuzz(c, seed, 60, { fix: { at: FIX_AT, action: 'filter_off' }, endless: true, every: (s) => { err[s.tick] = s.impact.errorRate; } });
        // then left alone to the end of the clock
        while (run.snapshot.status === 'running') err[run.step().tick] = run.snapshot.impact.errorRate;
        if (check(`fuzz seed ${seed}`, run.log, (t) => err[t], run.snapshot.tick)) checked++;
      }
      expect(bad).toEqual([]);
      // most random runs go quiet long enough before the clock ends to be judged
      expect(checked).toBeGreaterThanOrEqual(10);
    }, 60_000);
  });
});
