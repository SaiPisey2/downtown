import { describe, expect, it } from 'vitest';
import { caseList, cases } from '../../cases';
import { realSeconds } from '../../cases/time';
import { TUTORIAL_CASE } from '../../game/flow';
import { briefingEyebrow, typicalLength } from './briefingText';

/** The largest number of minutes a line names. */
const statedMinutes = (s: string) => Math.max(...[...s.matchAll(/(\d+) minutes?/g)].map((m) => Number(m[1])));

describe('briefing eyebrow', () => {
  it('never promises a tutorial longer than its real time limit', () => {
    const c = cases[TUTORIAL_CASE]!;
    const line = briefingEyebrow(c, true);
    expect(line).toMatch(/\d+ minutes?/);
    expect(statedMinutes(line) * 60).toBeLessThanOrEqual(realSeconds(c, c.maxTicks));
  });
  it.each(caseList.map((c) => c.id))('never promises %s longer than its real time limit, and says what its card says', (id) => {
    const c = cases[id]!;
    const line = briefingEyebrow(c, false);
    expect(line).toBe(`Your case · ${typicalLength(c.card!)}`);
    expect(line).toMatch(new RegExp(`${c.card!.minutes[0]} to ${c.card!.minutes[1]} minutes$`));
    expect(statedMinutes(line) * 60).toBeLessThanOrEqual(realSeconds(c, c.maxTicks));
  });
  it('words the figures plainly', () => {
    expect(typicalLength({ teaser: 'x', minutes: [2, 6] })).toBe('most runs take 2 to 6 minutes');
    expect(typicalLength({ teaser: 'x', minutes: [1, 1] })).toBe('most runs take about 1 minute');
  });
});
