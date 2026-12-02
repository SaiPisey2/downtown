import { describe, expect, it } from 'vitest';
import { cases } from '../../cases';
import { sparkLabel } from './Sparkline';

describe('sparkLabel', () => {
  const c = cases['edge-rule']!;
  it('names the span the graph holds in real time, as the footnote does, and the reading per real second', () => {
    const full = Array.from({ length: 120 }, () => 50);
    expect(sparkLabel(c, 'retryArrivals', full)).toBe('Retries in, last 30 s: 200 rps');
    expect(sparkLabel(c, 'saturation', [0.5, 0.97])).toBe('Saturation, last 1 s: 97 %');
  });
  it('says when there is nothing yet', () => {
    expect(sparkLabel(c, 'arrivals', [])).toBe('Requests in, last 0 s: no data yet');
  });
});
