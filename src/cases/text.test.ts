import { describe, expect, it } from 'vitest';
import { cases } from './index';
import type { CaseFile } from './index';

/** Every string a player can read in a case: anything with a space in it (ids, metrics and keys have none). */
function sentences(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') {
    if (/\s/.test(v.trim())) out.push(v);
  } else if (Array.isArray(v)) for (const x of v) sentences(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) sentences(x, out);
  return out;
}

/** The same strings with where each sits in the case, as a dotted path: `actions.1.risk`. */
function placed(v: unknown, at = '', out: { at: string; text: string }[] = []): { at: string; text: string }[] {
  if (typeof v === 'string') {
    if (/\s/.test(v.trim())) out.push({ at, text: v });
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) placed(x, at ? `${at}.${k}` : k, out);
  }
  return out;
}

/** A figure of time: a number or a counting word, then a unit of seconds, minutes or hours. Milliseconds are a request's own time, not the player's. */
const TIME_FIGURE =
  /\b(?:\d[\d,.]*\s*|(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|few|several|couple of)\s+)(?:s|secs?|seconds?|mins?|minutes?|hours?|hrs?)\b/gi;

/**
 * The only figures of time a case may state, each with where it may sit and why it is true.
 * The player sees real time (ticks / ticksPerSecond), so any figure about the game must hold in real seconds.
 */
const ALLOWED: Record<string, { at: string; figure: RegExp; holds(c: CaseFile): boolean }[]> = {
  'edge-rule': [
    // about the real incident in 2019, not the game
    { at: 'debrief.happened', figure: /^an hour$/i, holds: (c) => c.debrief.happened.includes('about half an hour') },
    // a busy teammate's way of speaking, not a delay the game keeps
    { at: 'lines.busy_netops', figure: /^a minute$/i, holds: (c) => c.lines.busy_netops!.startsWith('Give me a minute') },
  ],
  tutorial: [
    // the ledger is off for a few real seconds while it restarts
    {
      at: 'actions.1.risk',
      figure: /^few seconds$/i,
      holds: (c) => {
        const a = c.actions.find((x) => x.id === 'restart')!;
        const off = a.effects.find((e) => e.target === 'ledger' && e.set?.enabled === false)!;
        const secs = off.forTicks! / c.ticksPerSecond;
        return c.actions[1] === a && secs >= 2 && secs <= 10;
      },
    },
  ],
};

describe('case text', () => {
  it('finds the sentences it is meant to check', () => {
    const all = sentences(cases['edge-rule']);
    expect(all.length).toBeGreaterThan(40);
    expect(all.some((s) => s.includes('Rules update 412'))).toBe(true);
  });

  it('checks every case, the second one included', () => {
    expect(Object.keys(cases)).toEqual(['tutorial', 'edge-rule', 'wide-removal']);
    expect(sentences(cases['wide-removal']).some((s) => s.includes('status board'))).toBe(true);
  });

  it('finds figures of time where they are written', () => {
    expect('takes five minutes, or 75 s, or 2 min'.match(TIME_FIGURE)).toEqual(['five minutes', '75 s', '2 min']);
    expect('busy for 4000 ms, a few minutes later'.match(TIME_FIGURE)).toEqual(['few minutes']);
  });

  for (const [id, c] of Object.entries(cases)) {
    it(`${id}: no player-facing text says "tick", which is an engine word`, () => {
      expect(sentences(c).filter((s) => /\bticks?\b/i.test(s))).toEqual([]);
    });

    it(`${id}: every figure of time in the text is one that holds in real time`, () => {
      const allowed = ALLOWED[id] ?? [];
      const found = placed(c).flatMap(({ at, text }) => (text.match(TIME_FIGURE) ?? []).map((figure) => ({ at, figure })));
      const stray = found.filter((f) => !allowed.some((a) => a.at === f.at && a.figure.test(f.figure)));
      expect(stray).toEqual([]);
      for (const a of allowed) {
        expect(found.some((f) => f.at === a.at && a.figure.test(f.figure)), `${a.at} still says it`).toBe(true);
        expect(a.holds(c), a.at).toBe(true);
      }
    });
  }
});
