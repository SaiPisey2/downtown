import { describe, expect, it } from 'vitest';
import { caseList, cases } from '../../cases';
import { realSeconds } from '../../cases/time';
import { TUTORIAL_CASE } from '../../game/flow';
import { readFileSync } from 'node:fs';
import { TITLE_LENGTH, briefingEyebrow, titleLengthLine, typicalLength, writeUpBy } from './briefingText';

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
  it('the title\'s range covers every case card, and the README says the same', () => {
    for (const c of caseList) {
      expect(c.card!.minutes[0], c.id).toBeGreaterThanOrEqual(TITLE_LENGTH.from);
      expect(c.card!.minutes[1], c.id).toBeLessThanOrEqual(TITLE_LENGTH.to);
      // and no card promises more than its case's real time limit
      expect(c.card!.minutes[1] * 60, c.id).toBeLessThanOrEqual(realSeconds(c, c.maxTicks));
    }
    // the title is no wider than the cards need
    expect(Math.min(...caseList.map((c) => c.card!.minutes[0]))).toBe(TITLE_LENGTH.from);
    expect(Math.max(...caseList.map((c) => c.card!.minutes[1]))).toBe(TITLE_LENGTH.to);
    expect(titleLengthLine()).toBe('Most cases take two to seven minutes.');
    const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
    expect(readme).toContain('most cases take two to seven minutes');
    expect(readme.match(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten) to (?:one|two|three|four|five|six|seven|eight|nine|ten) minutes/g)).toEqual(['two to seven minutes']);
  });

  it('writes the source\'s possessive for a name that ends in s', () => {
    expect(writeUpBy('Cloudflare')).toBe('Cloudflare’s write-up');
    expect(writeUpBy('Amazon Web Services')).toBe('Amazon Web Services’ write-up');
  });

  it('words the figures plainly', () => {
    expect(typicalLength({ teaser: 'x', minutes: [2, 6] })).toBe('most runs take 2 to 6 minutes');
    expect(typicalLength({ teaser: 'x', minutes: [1, 1] })).toBe('most runs take about 1 minute');
  });
});
