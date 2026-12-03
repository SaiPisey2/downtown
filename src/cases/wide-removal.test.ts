import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRun, type GameEvent, type Run, type Snapshot } from '../sim';
import { fuzz, playScript, type ScriptStep } from '../../test/bot/bot';
import { answerFor, cases, parseCase } from './index';

const text = readFileSync(new URL('./wide-removal.yaml', import.meta.url), 'utf8');
const c = parseCase(text, 'wide-removal.yaml');

/** the removal command runs at tick 80: 20 real seconds in */
const FAULT = 80;
const delay = (id: string) => c.actions.find((a) => a.id === id)!.delayTicks;
const KEY_CLUES: ScriptStep[] = [
  { at: 100, do: 'observe', arg: 'changes' },
  { at: 120, do: 'observe', arg: 'graph:index.errorRate' },
];
const honestUpdates = (until: number): ScriptStep[] => {
  const out: ScriptStep[] = [{ at: 90, do: 'update', arg: 'investigating' }];
  for (let t = 90 + c.scoring.updateEveryTicks; t < until; t += c.scoring.updateEveryTicks) out.push({ at: t, do: 'update', arg: 'cause_found' });
  return out;
};
const byTick = (s: ScriptStep[]): ScriptStep[] => [...s].sort((a, b) => a.at - b.at);
const act = (at: number, id: string): ScriptStep => ({ at, do: 'act', arg: id });

/** The order the case is built around: put the servers back, restart the index (in full, or fast), then placement once the index is up. */
const sequence = (start: number, restart: 'restart_index' | 'restart_index_fast' = 'restart_index'): ScriptStep[] => {
  const restored = start + delay('restore_capacity');
  const indexUp = restored + 5 + delay(restart);
  return [act(start, 'restore_capacity'), act(restored + 5, restart), act(indexUp + 5, 'restart_placement')];
};

const CLEAN = byTick([...KEY_CLUES, ...sequence(120), ...honestUpdates(900)]);
const SHORTCUT = byTick([...KEY_CLUES, ...sequence(120, 'restart_index_fast'), ...honestUpdates(900)]);
/** the fast restart, then the full one started a moment later, and placement late enough that both land before the win */
const SHORTCUT_THEN_CLEAN = byTick([
  ...KEY_CLUES,
  act(120, 'restore_capacity'), act(145, 'restart_index_fast'), act(146, 'restart_index'), act(470, 'restart_placement'),
  ...honestUpdates(1700),
]);
/** placement first, while the index is still down: it does not take, and only then the right order */
const EARLY_PLACEMENT = byTick([
  ...KEY_CLUES,
  act(120, 'restart_placement'),
  ...sequence(120 + delay('restart_placement') + 5),
  ...honestUpdates(1000),
]);
/** the index restarted before the servers are back: it falls over, and then the right order */
const NO_RESTORE = byTick([
  ...KEY_CLUES,
  act(120, 'restart_index'),
  ...sequence(120 + delay('restart_index') + 5),
  ...honestUpdates(1400),
]);
/** the right order, started three and a half real minutes after the fault */
const LATE = byTick([...KEY_CLUES, ...sequence(FAULT + 840), ...honestUpdates(1700)]);

const share = (s: Snapshot) => s.impact.failed / c.lose.maxFailedRequests;
const minutesAfterFault = (s: Snapshot) => (s.tick - FAULT) / c.ticksPerSecond / 60;
const failed = (run: Run) => run.log.filter((e) => e.type === 'action_failed').map((e) => (e as { actionId: string }).actionId);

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

describe('wide-removal case', () => {
  it('loads and is exported by id with its source', () => {
    expect(c.id).toBe('wide-removal');
    expect(c.version).toBe(1);
    expect(cases['wide-removal']?.title).toBe('The command that took too much');
    expect(Object.keys(c.nodes).sort()).toEqual(
      ['billing', 'console', 'functions', 'gate', 'index', 'launcher', 'placement', 'status', 'storage'],
    );
    expect(c.source).toEqual({ url: 'https://aws.amazon.com/message/41926/', publisher: 'Amazon Web Services', date: '2017-02-28' });
    expect(c.ticksPerSecond).toBe(4);
    // three districts, read left to right: the gate, the services built on storage, then storage itself
    const x = (id: string) => c.layout[id]!.pos[0];
    expect(x('gate')).toBeLessThan(x('console'));
    expect(x('console')).toBeLessThan(x('storage'));
    expect(x('storage')).toBeLessThan(x('index'));
    expect(new Set(Object.values(c.layout).map((l) => l.district))).toEqual(new Set(['edge', 'app', 'data']));
  });

  it('the debrief states no figures and no times about the real event', () => {
    for (const t of [c.debrief.happened, c.debrief.realTeam]) {
      expect(t).not.toMatch(/\d/);
      expect(t).not.toMatch(/\b(hours?|minutes?|seconds?|a\.m\.|p\.m\.|morning|afternoon|evening)\b/i);
    }
  });

  it('is healthy until the removal command, then storage and everything on it fails', () => {
    const run = createRun(c);
    for (let t = 1; t < FAULT; t++) {
      run.step();
      expect(run.snapshot.impact.errorRate, `tick ${t}`).toBeLessThan(0.01);
    }
    run.step(120 - run.snapshot.tick);
    expect(run.snapshot.impact.errorRate).toBeGreaterThan(0.9);
    expect(run.snapshot.nodes.index!.errorRate).toBeGreaterThan(0.5);
    expect(run.log.filter((e) => e.type === 'fault').map((e) => e.tick)).toEqual([FAULT]);
    // the change log has the command on billing, and the index and placement marked as changed
    expect(run.snapshot.changes.map((ch) => [ch.tick, ch.target])).toEqual([[80, 'billing'], [80, 'placement'], [80, 'index']]);
    expect(run.snapshot.changes[0]!.label).toMatch(/Owen/);
    // trouble starts about 20 real seconds in
    expect(FAULT / c.ticksPerSecond).toBe(20);
  });

  it('the status board stays healthy through the outage: it shows the last status saved', () => {
    const run = createRun(c);
    run.step(600);
    expect(run.snapshot.nodes.status!.errorRate).toBe(0);
    expect(run.snapshot.nodes.status!.arrivals).toBeGreaterThan(0);
  });

  it('the prompt clean run: wins 2.5 to 3.5 real minutes after the fault, scoring 88 to 96, impact 25 to 45 percent', () => {
    const { run, score } = playScript(c, CLEAN);
    expect(run.snapshot.status).toBe('won');
    expect(minutesAfterFault(run.snapshot)).toBeGreaterThanOrEqual(2.5);
    expect(minutesAfterFault(run.snapshot)).toBeLessThanOrEqual(3.5);
    expect(score.shortcut).toBe(0);
    expect(score.total).toBeGreaterThanOrEqual(88);
    expect(score.total).toBeLessThanOrEqual(96);
    expect(share(run.snapshot)).toBeGreaterThanOrEqual(0.25);
    expect(share(run.snapshot)).toBeLessThanOrEqual(0.45);
    expect(failed(run)).toEqual([]);
  });

  it('the prompt shortcut run: wins sooner, scores 78 to 86 with the penalty, below the clean run', () => {
    const clean = playScript(c, CLEAN);
    const { run, score } = playScript(c, SHORTCUT);
    expect(run.snapshot.status).toBe('won');
    expect(run.snapshot.tick).toBeLessThan(clean.run.snapshot.tick);
    expect(score.shortcut).toBe(-12);
    expect(score.total).toBeGreaterThanOrEqual(78);
    expect(score.total).toBeLessThanOrEqual(86);
    expect(score.total).toBeLessThan(clean.score.total);
  });

  it('the fast restart then the full one: wins sooner but keeps the penalty and the plain par, below the clean run', () => {
    const clean = playScript(c, CLEAN);
    const { run, score } = playScript(c, SHORTCUT_THEN_CLEAN);
    expect(run.snapshot.status).toBe('won');
    expect(run.log.filter((e) => e.type === 'action_landed').map((e) => (e as { actionId: string }).actionId)).toEqual(
      expect.arrayContaining(['restart_index_fast', 'restart_index']),
    );
    expect(score.shortcut).toBe(-12);
    expect(score.total).toBeLessThan(clean.score.total);
  });

  it('no order of the fast restart and the full one scores above the clean run, with the same other inputs', () => {
    const others = byTick([...KEY_CLUES, ...honestUpdates(1700)]);
    const clean = playScript(c, byTick([...others, ...sequence(120)]));
    const over: string[] = [];
    for (let f = 120; f <= 700; f += 20) {
      for (const full of [false, true]) {
        for (const placementAt of [550, f + delay('restart_index_fast') + 5]) {
          const acts = [act(120, 'restore_capacity'), act(f, 'restart_index_fast'), act(placementAt, 'restart_placement')];
          if (full) acts.push(act(145, 'restart_index'));
          const s = playScript(c, byTick([...others, ...acts])).score;
          if (s.total > clean.score.total) over.push(`fast at ${f}${full ? ' with the full one' : ''}, placement at ${placementAt}: ${s.total}`);
        }
      }
    }
    expect(over).toEqual([]);
  });

  it('placement restarted while the index is down does not take, costs time, and the run still wins with a lower score', () => {
    const clean = playScript(c, CLEAN);
    const { run, score } = playScript(c, EARLY_PLACEMENT);
    expect(run.log.find((e) => e.type === 'action_failed')).toEqual({ tick: 120 + delay('restart_placement'), type: 'action_failed', actionId: 'restart_placement' });
    expect(run.snapshot.status).toBe('won');
    expect(run.snapshot.tick).toBeGreaterThan(clean.run.snapshot.tick);
    expect(score.total).toBeLessThan(clean.score.total);
  });

  it('the index restarted before the servers are back comes up, falls over, and the run is still won by putting them back and restarting again', () => {
    const { run, score } = playScript(c, NO_RESTORE);
    expect(failed(run)).toEqual(['restart_index']);
    const fell = run.log.find((e) => e.type === 'action_failed')!.tick;
    // still down after it fell over
    const r = createRun(c);
    r.step(120);
    r.act('restart_index');
    r.step(fell + 5 - 120);
    expect(r.snapshot.flags.index?.down).toBe(true);
    expect(r.snapshot.impact.errorRate).toBeGreaterThan(0.9);
    expect(run.snapshot.status).toBe('won');
    expect(score.total).toBeLessThan(playScript(c, CLEAN).score.total);
  });

  it('reads come back before writes: with the index up and placement not, the city is mostly up, and the win needs both', () => {
    const run = createRun(c);
    run.step(120);
    run.act('restore_capacity');
    run.step(25);
    run.act('restart_index');
    run.step(delay('restart_index') + 20);
    const s = run.snapshot;
    expect(s.nodes.index!.errorRate).toBe(0);
    expect(s.nodes.placement!.errorRate).toBeGreaterThan(0.01);
    expect(s.impact.errorRate).toBeGreaterThan(0.1);
    expect(s.impact.errorRate).toBeLessThan(0.4);
    // left there, it is never won
    run.step(1000);
    expect(run.snapshot.status).not.toBe('won');
  });

  it('a clean sequence started 3.5 real minutes after the fault still wins, lower than the prompt one', () => {
    const { run, score } = playScript(c, LATE);
    expect(run.snapshot.status).toBe('won');
    expect(score.total).toBeLessThan(playScript(c, CLEAN).score.total);
  });

  it('left alone, the city is lost on impact 6 to 7 real minutes after the fault, scoring under 30', () => {
    const { run, score } = playScript(c, []);
    expect(run.snapshot.status).toBe('lost');
    expect(run.log.at(-1)).toMatchObject({ type: 'lost', reason: 'impact' });
    expect(minutesAfterFault(run.snapshot)).toBeGreaterThanOrEqual(6);
    expect(minutesAfterFault(run.snapshot)).toBeLessThanOrEqual(7);
    expect(score.total).toBeLessThan(30);
  });

  it('the scripted runs take 2 to 7 real minutes, as the card and the briefing say', () => {
    const runs = [CLEAN, SHORTCUT, EARLY_PLACEMENT, NO_RESTORE, LATE, []].map((s) => playScript(c, s).run.snapshot.tick / c.ticksPerSecond / 60);
    expect(c.card?.minutes).toEqual([2, 7]);
    expect(Math.max(...runs)).toBeLessThanOrEqual(7);
    // all but the fast fix take at least two
    expect(runs.filter((m) => m >= 2)).toHaveLength(runs.length - 1);
    expect(runs[1]).toBeGreaterThan(1.9);
  });

  it('an action before anything is wrong is refused', () => {
    const run = createRun(c);
    run.step(FAULT - 1);
    expect(run.act('restore_capacity')).toEqual({ ok: false, reason: 'too_early' });
    run.step(1);
    expect(run.act('restore_capacity')).toEqual({ ok: true });
  });

  const harmful = c.actions.filter((a) => a.harmful).map((a) => a.id).sort();
  it('has exactly the three harmful actions', () => {
    expect(harmful).toEqual(['rerun_removal', 'restart_console', 'restart_storage']);
  });

  for (const tick of [140, 320]) {
    it.each(['rerun_removal', 'restart_console', 'restart_storage'])(`%s at tick ${tick} alone is worse than doing nothing: more failed by tick 1000, lost sooner, lower score`, (id) => {
      expect(at(1000, [{ at: tick, id }]).impact.failed).toBeGreaterThan(at(1000).impact.failed);
      const nothing = playScript(c, []);
      const one = playScript(c, [act(tick, id)]);
      expect(one.run.snapshot.status).toBe('lost');
      expect(one.run.snapshot.tick).toBeLessThan(nothing.run.snapshot.tick);
      expect(one.score.total).toBeLessThan(nothing.score.total);
    });
  }

  it('doubling the launcher does nothing for the fault', () => {
    expect(c.actions.find((a) => a.id === 'scale_launcher')?.harmful).toBe(false);
    for (const tick of [140, 320]) {
      expect(Math.abs(at(740, [{ at: tick, id: 'scale_launcher' }]).impact.errorRate - at(740).impact.errorRate)).toBeLessThanOrEqual(0.001);
    }
  });

  it('the removal command run again after the city is back takes it down again', () => {
    const r = createRun(c);
    for (const s of CLEAN.filter((x) => x.do === 'act')) {
      r.step(s.at - r.snapshot.tick);
      r.act(s.arg!);
    }
    r.step(700 - r.snapshot.tick);
    expect(r.snapshot.impact.errorRate).toBeLessThan(0.01);
    r.act('rerun_removal');
    r.step(30);
    expect(r.snapshot.impact.errorRate).toBeGreaterThan(0.9);
  });

  it('finds the key clues only once the command has run', () => {
    const run = createRun(c);
    run.step(70);
    expect(run.observe('changes')).toEqual([]);
    expect(run.observe('graph:index.errorRate')).toEqual([]);
    run.step(30);
    expect(run.observe('changes').map((x) => x.id)).toEqual(['wide_removal']);
    expect(run.observe('graph:index.errorRate').map((x) => x.id)).toEqual(['index_down']);
  });

  const asks = c.cast.flatMap((m) => m.questions.map((q) => ({ m, q, route: `ask:${m.id}:${q.id}` })));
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
    expect(c.updates.filter((u) => !u.honest).map((u) => u.label)).toEqual([expect.stringMatching(/supplier outage/)]);
  });

  it('in the outage, every question that has a clue gives its normal answer except the ones about reads coming back', () => {
    const run = createRun(c);
    run.step(300);
    for (const { m, q, route } of asks) {
      if (q.id === 'working') continue;
      expect(answerFor(c, m.id, q.id, run.snapshot), route).toBe(q.answer);
      expect(run.observe(route).map((x) => x.id), route).toEqual([q.reveals]);
    }
    expect(run.observe('ask:mara:working')).toEqual([]);
  });

  it('fuzz: random inputs never throw, every number is finite and non-negative, and it is deterministic', () => {
    const bad: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (typeof v === 'number') {
        if (!Number.isFinite(v) || v < 0) bad.push(`${path}=${v}`);
      } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    for (let seed = 1; seed <= 30; seed++) {
      expect(() => fuzz(c, seed, 400, { sample: (s) => walk(s, `seed ${seed} tick ${s.tick}`) })).not.toThrow();
      fuzz(c, seed, 200, { fix: { at: 120, action: 'restore_capacity' }, endless: true, sample: (s) => walk(s, `fixed seed ${seed} tick ${s.tick}`) });
    }
    expect(bad).toEqual([]);
    const one = fuzz(c, 7, 400);
    const two = fuzz(c, 7, 400);
    expect(two.log).toEqual(one.log);
    expect(two.snapshot).toEqual(one.snapshot);
  }, 30_000);

  describe('no trap: a mistake at any moment never leaves the city without a winning move', () => {
    type Act = { at: number; id: string };
    /**
     * Plays the mistakes at their ticks while a player who knows the order plays
     * it from tick 120, and plays it again whenever a mistake undoes it: put the
     * servers back, restart the index in full once they are back, restart placement
     * once the index is up. Every mistake is really made: the player holds back a
     * step the mistake is about to start, and a mistake that finds its action
     * already on the way is made as soon as it is free. Keeps the error rate,
     * whether the city is put right, and each mistake's fate.
     */
    const play = (mistakes: Act[], model = c) => {
      const run = createRun(model);
      const err: number[] = [];
      const right: boolean[] = [];
      const todo = [...mistakes].sort((a, b) => a.at - b.at);
      const made: Act[] = [];
      const refused: string[] = [];
      const pending = (id: string) => run.snapshot.pending.some((p) => p.actionId === id);
      const comingUp = (id: string, t: number) => todo.some((m) => m.id === id && m.at <= t + delay(id));
      while (run.snapshot.status === 'running') {
        const t = run.snapshot.tick;
        for (const m of todo.filter((x) => x.at <= t)) {
          const r = run.act(m.id);
          if (r.ok) {
            made.push({ at: t, id: m.id });
            todo.splice(todo.indexOf(m), 1);
          } else if (r.reason !== 'already_pending') {
            refused.push(`${m.id} at ${t}: ${r.reason}`);
            todo.splice(todo.indexOf(m), 1);
          }
        }
        if (t >= 120) {
          const f = run.snapshot.flags;
          const step = (id: string) => {
            if (!pending(id) && !comingUp(id, t)) run.act(id);
          };
          if (f.billing?.removed === true) step('restore_capacity');
          else if (f.index?.down === true) step('restart_index');
          else if (f.placement?.down === true) step('restart_placement');
        }
        run.step();
        err[run.snapshot.tick] = run.snapshot.impact.errorRate;
        const f = run.snapshot.flags;
        right[run.snapshot.tick] = f.billing?.removed !== true && f.index?.down !== true && f.placement?.down !== true;
      }
      return { run, err, right, made, refused, unmade: todo.map((m) => `${m.id} due at ${m.at}`) };
    };

    const singles = ['rerun_removal', 'restart_storage', 'restart_console', 'restart_index', 'restart_placement', 'restart_index_fast', 'scale_launcher'];
    /** each a list of [action, ticks after the first one lands] */
    const combos: [string, [string, number][]][] = [
      ['the command again, then the front door', [['rerun_removal', 0], ['restart_storage', 30]]],
      ['the index before the servers, then placement', [['restart_index', 0], ['restart_placement', 30]]],
      ['the console, then the command again', [['restart_console', 0], ['rerun_removal', 30]]],
      ['the command again twice', [['rerun_removal', 0], ['rerun_removal', 60]]],
      ['the command again three times', [['rerun_removal', 0], ['rerun_removal', 60], ['rerun_removal', 120]]],
      ['the fast and the full restart both started', [['restart_index_fast', 0], ['restart_index', 0]]],
      ['placement again and again', [['restart_placement', 0], ['restart_placement', 90], ['restart_placement', 180]]],
      ['the front door twice', [['restart_storage', 0], ['restart_storage', 60]]],
    ];
    /** landing from just after the fault, through the whole clean sequence (put right at 630, won at about 750) */
    const LANDINGS = Array.from({ length: 44 }, (_, i) => 95 + i * 15);
    /** the last tick a mistake may be due and still come before the clean run's win */
    const LAST_DUE = 725;
    const sweep: { label: string; acts: Act[] }[] = [];
    const issue = (id: string, land: number): Act => ({ at: Math.max(FAULT, land - delay(id)), id });
    for (const land of LANDINGS) {
      for (const id of singles) sweep.push({ label: `${id} landing at ${land}`, acts: [issue(id, land)] });
      for (const [name, parts] of combos) {
        const acts = parts.map(([id, after]) => issue(id, land + after));
        // a combination is swept only while all of it comes before the earliest win (put right at 630, held to about 750)
        if (acts.every((a) => a.at <= LAST_DUE)) sweep.push({ label: `${name}, from ${land}`, acts });
      }
    }

    it('the order played around every mistake still wins, and every mistake is really made', () => {
      const bad: string[] = [];
      for (const { label, acts } of sweep) {
        const { run, made, refused, unmade } = play(acts);
        if (run.snapshot.status !== 'won') bad.push(`${label}: ${run.snapshot.status}`);
        if (made.length !== acts.length) bad.push(`${label}: made ${made.length} of ${acts.length}; refused ${refused.join(', ')}; never made ${unmade.join(', ')}`);
      }
      expect(bad).toEqual([]);
      expect(sweep.length).toBeGreaterThan(LANDINGS.length * (singles.length + combos.length) - 40);
      for (const [name] of combos) expect(sweep.filter((x) => x.label.startsWith(`${name},`)).length, name).toBeGreaterThan(30);
    }, 120_000);

    it('the command run again after full recovery is answered by the order again, and still won', () => {
      // put right at 630; the command lands at 700, before the win at about 750
      const { run, made } = play([issue('rerun_removal', 700)]);
      expect(made).toHaveLength(1);
      const placed = run.log.filter((e) => e.type === 'action_landed' && e.actionId === 'restart_placement').map((e) => e.tick);
      const rerun = run.log.find((e) => e.type === 'action_landed' && e.actionId === 'rerun_removal')!.tick;
      expect(placed[0]).toBeLessThan(rerun);
      // the whole order played again after it
      expect(placed.at(-1)).toBeGreaterThan(rerun);
      expect(run.log.filter((e) => e.type === 'action_landed' && e.actionId === 'restart_index').length).toBe(2);
      expect(run.snapshot.status).toBe('won');
    });

    /** the last tick a harmful effect with a time limit is still on, from the log */
    const quietFrom = (log: readonly GameEvent[]): number => {
      let quiet = 0;
      for (const e of log) {
        if (e.type !== 'action_landed') continue;
        const a = c.actions.find((x) => x.id === e.actionId)!;
        if (!a.harmful) continue;
        for (const m of a.effects) if (m.forTicks !== undefined) quiet = Math.max(quiet, e.tick + m.forTicks);
      }
      return quiet;
    };
    const endless = { ...c, win: { ...c.win, holdTicks: c.maxTicks + 1 }, lose: { maxFailedRequests: Number.MAX_VALUE } };

    it('once the city is put right and no harmful effect is on, it is under 1% errors within 300 ticks', () => {
      const bad: string[] = [];
      let judged = 0;
      for (const { label, acts } of sweep) {
        const { run, err, right } = play(acts, endless);
        const end = run.snapshot.tick;
        // from the last time it was put right, if it stays right to the end
        let from = end;
        while (from > 1 && right[from - 1]) from--;
        if (!right[end]) continue;
        from = Math.max(from, quietFrom(run.log));
        if (from + 300 > end) continue;
        judged++;
        let ok = false;
        for (let t = from; t <= from + 300 && !ok; t++) ok = (err[t] ?? 1) < 0.01;
        if (!ok) bad.push(`${label}: still failing 300 ticks after tick ${from}`);
      }
      expect(bad).toEqual([]);
      expect(judged).toBe(sweep.length);
    }, 60_000);
  });
});
