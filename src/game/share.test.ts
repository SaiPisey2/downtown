import { describe, expect, it } from 'vitest';
import { playScript } from '../../test/bot/bot';
import type { ScriptStep } from '../../test/bot/bot';
import { cases } from '../cases';
import { replay, score } from '../sim';
import type { PlayerInput } from '../sim';
import { MAX_INPUTS, MAX_LINK, decodeRun, encodeRun, sharedInputs } from './share';

const c = cases['edge-rule']!;

const INPUTS: PlayerInput[] = [
  { tick: 0, kind: 'observe', route: '' },
  { tick: 90, kind: 'update', id: 'investigating' },
  { tick: 140, kind: 'observe', route: 'graph:edge.saturation' },
  { tick: 140, kind: 'hint' },
  { tick: 160, kind: 'observe', route: 'changes' },
  { tick: 182, kind: 'act', id: 'filter_off' },
  { tick: 183, kind: 'act', id: 'filter_off' },
  { tick: 184, kind: 'act', id: 'no_such_action' },
];

/** base64url of UTF-8 text, as the encoder makes it */
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

describe('encodeRun / decodeRun', () => {
  it('round-trips, keeping rejected acts and empty observes exactly as recorded', () => {
    const data = encodeRun('edge-rule', c.version, 1907, INPUTS);
    expect(data).toMatch(/^[A-Za-z0-9_-]+$/);
    const r = decodeRun(data, cases);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.run).toEqual({
      v: 1,
      c: 'edge-rule',
      cv: 2,
      s: 1907,
      i: [
        [0, 'o', ''],
        [90, 'u', 'investigating'],
        [140, 'o', 'graph:edge.saturation'],
        [140, 'h'],
        [160, 'o', 'changes'],
        [182, 'a', 'filter_off'],
        [183, 'a', 'filter_off'],
        [184, 'a', 'no_such_action'],
      ],
    });
    expect(sharedInputs(r.run)).toEqual(INPUTS);
  });

  it('turns bad data into reasons and never throws', () => {
    const cases_: [string, string][] = [
      ['garbage text', 'not base64 at all!'],
      ['base64 of non-JSON', b64('hello, this is not json')],
      ['JSON with an extra field', b64(JSON.stringify({ v: 1, c: 'edge-rule', cv: 1, s: 1, i: [], extra: true }))],
      ['JSON with a wrong-typed field', b64(JSON.stringify({ v: 1, c: 'edge-rule', cv: '1', s: 1, i: [] }))],
    ];
    for (const [, data] of cases_) expect(decodeRun(data, cases)).toEqual({ ok: false, reason: 'malformed' });
    expect(decodeRun('A'.repeat(20_000), cases)).toEqual({ ok: false, reason: 'too_long' });
    expect(decodeRun(encodeRun('no-such-case', 1, 1, []), cases)).toEqual({ ok: false, reason: 'unknown_case' });
    const newer = { ...cases, 'edge-rule': { ...c, version: c.version + 1 } };
    expect(decodeRun(encodeRun('edge-rule', c.version, 1, []), newer)).toEqual({ ok: false, reason: 'old_version' });
  });

  it('refuses a link made against the released edge-rule (version 1) as made with an older version', () => {
    expect(c.version).toBe(2);
    const released = encodeRun('edge-rule', 1, 1907, [{ tick: 480, kind: 'act', id: 'filter_off' }]);
    expect(decodeRun(released, cases)).toEqual({ ok: false, reason: 'old_version' });
    // the tutorial did not change, so its links still play
    expect(decodeRun(encodeRun('tutorial', 1, 7, []), cases).ok).toBe(true);
  });

  it('rejects inputs that are out of order, negative, fractional, too long, too many, or of the wrong shape', () => {
    const bad = (i: unknown[]) => decodeRun(b64(JSON.stringify({ v: 1, c: 'edge-rule', cv: c.version, s: 1, i })), cases);
    const malformed = { ok: false, reason: 'malformed' };
    expect(bad([[5, 'h'], [4, 'h']])).toEqual(malformed);
    expect(bad([[-1, 'h']])).toEqual(malformed);
    expect(bad([[1.5, 'h']])).toEqual(malformed);
    expect(bad([[1, 'a', 'x'.repeat(81)]])).toEqual(malformed);
    expect(bad([[1, 'q', 'x']])).toEqual(malformed);
    expect(bad([[1, 'a']])).toEqual(malformed);
    expect(bad([[1, 'h', 'x']])).toEqual(malformed);
    // 2,001 inputs never fit in a link anyway; whichever check sees it first, it is refused
    expect(bad(Array.from({ length: MAX_INPUTS + 1 }, () => [1, 'h'])).ok).toBe(false);
    expect(bad([[1, 'a', 'x'.repeat(80)]]).ok).toBe(true);
    expect(decodeRun(b64('null'), cases)).toEqual(malformed);
    expect(decodeRun(b64(JSON.stringify({ v: 2, c: 'edge-rule', cv: 1, s: 1, i: [] })), cases)).toEqual(malformed);
    expect(decodeRun('', cases)).toEqual(malformed);
    expect(decodeRun('%%%', cases)).toEqual(malformed);
  });

  it('unknown ids inside inputs are harmless: the sim rejects or ignores them', () => {
    const r = decodeRun(encodeRun('edge-rule', c.version, 1907, [
      { tick: 1, kind: 'act', id: 'nope' },
      { tick: 2, kind: 'update', id: 'nope' },
      { tick: 3, kind: 'observe', route: 'ask:nobody:nothing' },
    ]), cases);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(() => replay(c, r.run.s, sharedInputs(r.run))).not.toThrow();
  });

  it('the second case: a run with an action that did not take encodes, decodes and replays to the same log and score', () => {
    const w = cases['wide-removal']!;
    const bot = playScript(w, [
      { at: 90, do: 'update', arg: 'investigating' },
      { at: 100, do: 'observe', arg: 'changes' },
      { at: 110, do: 'act', arg: 'restart_placement' },
      { at: 120, do: 'observe', arg: 'graph:index.errorRate' },
      { at: 125, do: 'act', arg: 'restore_capacity' },
      { at: 150, do: 'act', arg: 'restart_index' },
      { at: 200, do: 'observe', arg: 'ask:mara:status' },
      { at: 210, do: 'update', arg: 'cause_found' },
      { at: 560, do: 'act', arg: 'restart_placement' },
    ]);
    expect(bot.score.outcome).toBe('won');
    expect(bot.run.log.filter((e) => e.type === 'action_failed')).toHaveLength(1);
    const data = encodeRun(w.id, w.version, w.seed, bot.run.inputs);
    const r = decodeRun(data, cases);
    expect(r).toMatchObject({ ok: true, run: { c: 'wide-removal', cv: 1, s: w.seed } });
    if (!r.ok) return;
    const again = replay(cases[r.run.c]!, r.run.s, sharedInputs(r.run));
    expect(again.log).toEqual(bot.run.log);
    expect(score(w, again.log, again.snapshot)).toEqual(bot.score);
    // a link for a newer version of it is a case this version does not have
    expect(decodeRun(encodeRun(w.id, w.version + 1, w.seed, []), cases)).toEqual({ ok: false, reason: 'unknown_case' });
  });

  it('a replay of a decoded bot run reproduces the bot score', () => {
    const script: ScriptStep[] = [
      { at: 90, do: 'update', arg: 'investigating' },
      { at: 140, do: 'observe', arg: 'graph:edge.saturation' },
      { at: 160, do: 'observe', arg: 'changes' },
      { at: 182, do: 'act', arg: 'filter_off' },
      { at: 210, do: 'update', arg: 'cause_found' },
    ];
    const bot = playScript(c, script);
    expect(bot.score.outcome).toBe('won');
    const data = encodeRun(c.id, c.version, c.seed, bot.run.inputs);
    expect(data.length).toBeLessThan(MAX_LINK);
    const r = decodeRun(data, cases);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const again = replay(cases[r.run.c]!, r.run.s, sharedInputs(r.run));
    expect(score(c, again.log, again.snapshot)).toEqual(bot.score);
  });
});
