import { describe, expect, it } from 'vitest';
import { cases } from '../cases';
import { createRun } from '../sim';
import type { NodeView } from '../sim';
import { STATUS_WORD, buildingHealth, formatValue } from './metrics';

const view = (v: Partial<NodeView>): NodeView => ({
  arrivals: 100, served: 100, queue: 0, dropped: 0, latencyMs: 5, errorRate: 0, saturation: 0.4, retryArrivals: 0, ...v,
});

describe('building status', () => {
  it('reads ok, strained or failing from the error rate and saturation', () => {
    expect(STATUS_WORD[buildingHealth(view({}))]).toBe('ok');
    expect(STATUS_WORD[buildingHealth(view({ saturation: 0.9 }))]).toBe('strained');
    expect(STATUS_WORD[buildingHealth(view({ errorRate: 0.02 }))]).toBe('strained');
    // full but keeping up (nothing waiting, nothing turned away) is strained, not failing
    expect(STATUS_WORD[buildingHealth(view({ saturation: 0.99 }))]).toBe('strained');
    expect(STATUS_WORD[buildingHealth(view({ saturation: 1, queue: 40 }))]).toBe('failing');
    expect(STATUS_WORD[buildingHealth(view({ saturation: 1, dropped: 5 }))]).toBe('failing');
    expect(STATUS_WORD[buildingHealth(view({ errorRate: 0.3 }))]).toBe('failing');
    expect(STATUS_WORD[buildingHealth(undefined)]).toBe('ok');
  });
});

describe('a healthy day', () => {
  it.each(Object.keys(cases))('in %s, every building reads Healthy until the first trouble', (id) => {
    const c = cases[id]!;
    const firstTrouble = Math.min(...c.timeline.filter((e) => e.kind !== 'message').map((e) => e.at));
    const run = createRun(c);
    for (let t = 1; t < firstTrouble; t++) {
      run.step();
      for (const [node, v] of Object.entries(run.snapshot.nodes)) expect(buildingHealth(v), `${node} at tick ${t}`).toBe('ok');
    }
  });
});

describe('formatValue', () => {
  const four = { ticksPerSecond: 4 };
  it('shows a rate per real second: the simulation counts per tick', () => {
    expect(formatValue(four, 'arrivals', 2000)).toBe('8,000');
    expect(formatValue(four, 'retryArrivals', 12.4)).toBe('50');
    expect(formatValue({ ticksPerSecond: 10 }, 'served', 3)).toBe('30');
  });
  it('leaves counts, times and fractions as they are', () => {
    expect(formatValue(four, 'queue', 120)).toBe('120');
    expect(formatValue(four, 'latencyMs', 40)).toBe('40');
    expect(formatValue(four, 'errorRate', 0.25)).toBe('25');
  });
});
