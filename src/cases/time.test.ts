import { describe, expect, it } from 'vitest';
import { cases } from '../cases';
import { clock, realSeconds, spokenClock, span } from './time';

const four = { ticksPerSecond: 4 };
const ten = { ticksPerSecond: 10 };

describe('real time from ticks', () => {
  it('converts ticks to real seconds at the case speed', () => {
    expect(realSeconds(four, 0)).toBe(0);
    expect(realSeconds(four, 80)).toBe(20);
    expect(realSeconds(ten, 80)).toBe(8);
  });

  it('both cases run at four ticks a real second, as these tests assume', () => {
    expect(cases['edge-rule']!.ticksPerSecond).toBe(4);
    expect(cases['tutorial']!.ticksPerSecond).toBe(4);
  });
});

describe('span: a duration in plain words', () => {
  it('reads 0 ticks as 0 s', () => {
    expect(span(four, 0)).toBe('0 s');
  });
  it('never reads a non-zero span as 0 s: a part second rounds up', () => {
    expect(span(four, 1)).toBe('1 s');
    expect(span(four, 79)).toBe('20 s');
  });
  it('reads seconds, minutes and seconds, and whole minutes', () => {
    expect(span(four, 80)).toBe('20 s');
    expect(span(four, 300)).toBe('1 min 15 s');
    expect(span(four, 1200)).toBe('5 min');
  });
  it('follows the case speed', () => {
    expect(span(ten, 300)).toBe('30 s');
    expect(span(ten, 1200)).toBe('2 min');
  });
  it('treats a negative span as none', () => {
    expect(span(four, -5)).toBe('0 s');
  });
});

describe('clock: m:ss since the run began', () => {
  it('floors to the whole second', () => {
    expect(clock(four, 0)).toBe('0:00');
    expect(clock(four, 91)).toBe('0:22');
    expect(clock(four, 240)).toBe('1:00');
    expect(clock(four, 3600)).toBe('15:00');
  });
  it('follows the case speed', () => {
    expect(clock(ten, 91)).toBe('0:09');
    expect(clock(ten, 650)).toBe('1:05');
  });
  it('treats a negative time as the start', () => {
    expect(clock(four, -3)).toBe('0:00');
  });
  it('has a spoken form for screen readers', () => {
    expect(spokenClock(four, 91)).toBe('0 minutes 22 seconds');
    expect(spokenClock(four, 244)).toBe('1 minute 1 second');
  });
});
