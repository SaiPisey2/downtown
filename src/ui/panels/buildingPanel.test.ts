import { describe, expect, it } from 'vitest';
import { cases } from '../../cases';
import { HISTORY } from '../../game/loop';
import { graphNote } from './BuildingPanel';

describe('graphNote', () => {
  it('says how much real time a graph holds, from the case speed', () => {
    expect(HISTORY).toBe(120);
    expect(graphNote(cases['edge-rule']!)).toBe('The last 30 s, 4 points a second.');
    expect(graphNote({ ticksPerSecond: 10 })).toBe('The last 12 s, 10 points a second.');
    expect(graphNote({ ticksPerSecond: 1 })).toBe('The last 2 min, 1 point a second.');
  });
});
