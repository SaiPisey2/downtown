import { afterEach, describe, expect, it, vi } from 'vitest';
import { cases } from '../../cases';
import type { Score } from '../../sim';
import { SCORE_PARTS, deductionLine, deductions, shareUrl, signed, timeLine } from './ResultCard';

afterEach(() => vi.unstubAllGlobals());

describe('shareUrl', () => {
  it('is built from the origin and path only: no query string travels into a shared link', () => {
    vi.stubGlobal('location', { origin: 'https://example.test', pathname: '/downtown/', search: '?test=1&flat=1', hash: '#r=old' });
    expect(shareUrl('abc')).toBe('https://example.test/downtown/#r=abc');
  });
});

describe('deductions', () => {
  const base: Score = {
    total: 87, detect: 15, recover: 33, traffic: 22, harm: 15, updates: 10, outcome: 'won', ticks: 621, hints: 0, shortcut: -8,
  };
  const parts = (s: Score) => SCORE_PARTS.reduce((a, p) => a + s[p.key], 0);

  it('names the fast-fix penalty, so the parts and the deductions add up to the total', () => {
    expect(deductions(base)).toEqual([{ name: 'Fast fix left a risk open', points: -8, says: expect.any(String) }]);
    expect(parts(base) + deductions(base).reduce((a, d) => a + d.points, 0)).toBe(base.total);
  });

  it('adds the hints, and says nothing for a clean run', () => {
    const hinted = { ...base, hints: 2, total: 81 };
    expect(deductions(hinted).map((d) => [d.name, d.points])).toEqual([['Fast fix left a risk open', -8], ['2 hints used', -6]]);
    expect(parts(hinted) + deductions(hinted).reduce((a, d) => a + d.points, 0)).toBe(hinted.total);
    expect(deductions({ ...base, shortcut: 0, total: 95 })).toEqual([]);
    expect(deductions({ ...base, shortcut: 0, hints: 1 }).map((d) => d.name)).toEqual(['1 hint used']);
  });

  it('names the shortcut in the case\'s own words when it has them, the first case keeping the default', () => {
    const w = cases['wide-removal']!;
    expect(deductions(base, w.scoring)).toEqual([{ name: 'Fast restart left the records unchecked', points: -8, says: w.scoring.shortcutSays }]);
    expect(w.scoring.shortcutSays).toMatch(/skipped the checks on its records/);
    expect(deductionLine(base, w.scoring)).toBe('Fast restart left the records unchecked: −8');
    const e = cases['edge-rule']!;
    expect(deductions(base, e.scoring)).toEqual([{ name: 'Fast fix left a risk open', points: -8, says: 'The city came back, but what caused the trouble is still in place' }]);
    expect(deductionLine(base, e.scoring)).toBe('Fast fix left a risk open: −8');
  });

  it('writes signed numbers with a real minus sign', () => {
    expect([signed(-8), signed(0), signed(3)]).toEqual(['−8', '0', '+3']);
  });
});

describe('deductionLine', () => {
  const lost = { total: 0, detect: 0, recover: 0, traffic: 0, harm: 15, updates: 0, shortcut: 0, outcome: 'lost' as const, ticks: 2121, hints: 9 };
  it('says the total never goes below 0 when the deductions would take it there', () => {
    expect(deductionLine(lost)).toBe('9 hints used: −27 (never below 0)');
  });
  it('adds no note when the parts and deductions already equal the total', () => {
    expect(deductionLine({ ...lost, hints: 2, total: 9 })).toBe('2 hints used: −6');
    expect(deductionLine({ ...lost, hints: 0, total: 15 })).toBe('');
  });
});

describe('timeLine', () => {
  const c = cases['edge-rule']!;
  const s = { total: 50, detect: 0, recover: 0, traffic: 0, harm: 15, updates: 0, shortcut: 0, hints: 0 };
  it('says in real time how long after the trouble began the city recovered', () => {
    // the trouble begins at tick 82; 539 ticks later at four a second is 134.75 s, shown as 2 min 15 s
    expect(timeLine(c, { ...s, outcome: 'won', ticks: 621 })).toBe('Recovered 2 min 15 s after the trouble began');
  });
  it('equals the difference of the two clock times the timeline shows, not a rounding of the raw span', () => {
    // the trouble at tick 82 shows 0:20 and a win at 523 shows 2:10: 110 s apart on screen,
    // though the raw 441 ticks (110.25 s) rounded up would say 1 min 51 s
    expect(timeLine(c, { ...s, outcome: 'won', ticks: 523 })).toBe('Recovered 1 min 50 s after the trouble began');
  });
  it('says in real time how long the city lasted', () => {
    // 2121 ticks is 530.25 s, which the clock shows as 8:50
    expect(timeLine(c, { ...s, outcome: 'lost', ticks: 2121 })).toBe('The city went down after 8 min 50 s');
  });
});
