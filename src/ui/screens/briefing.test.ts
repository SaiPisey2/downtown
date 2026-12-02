import { describe, expect, it } from 'vitest';
import { cases } from '../../cases';
import { realSeconds } from '../../cases/time';
import { MAIN_CASE, TUTORIAL_CASE } from '../../game/flow';
import { briefingEyebrow } from './briefingText';

/** The largest number of minutes a line names. */
const statedMinutes = (s: string) => Math.max(...[...s.matchAll(/(\d+) minutes?/g)].map((m) => Number(m[1])));

describe('briefing eyebrow', () => {
  it('never promises a tutorial longer than its real time limit', () => {
    const c = cases[TUTORIAL_CASE]!;
    const line = briefingEyebrow(true);
    expect(line).toMatch(/\d+ minutes?/);
    expect(statedMinutes(line) * 60).toBeLessThanOrEqual(realSeconds(c, c.maxTicks));
  });
  it('never promises a case longer than its real time limit', () => {
    const c = cases[MAIN_CASE]!;
    expect(statedMinutes(briefingEyebrow(false)) * 60).toBeLessThanOrEqual(realSeconds(c, c.maxTicks));
  });
});
