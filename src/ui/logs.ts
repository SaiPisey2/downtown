import type { CaseFile } from '../cases';
import { evalCond, makeRng } from '../sim';
import type { NodeId, Snapshot } from '../sim';
import { clock } from '../cases/time';

const MAX_LINES = 8;
/** Ticks that share one pick of lines, so the log does not reshuffle every second. */
const BUCKET = 4;

/** FNV-1a over a string, for a seed that depends on the run, the building and the time. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h | 0;
}

/**
 * Up to eight log lines for a building, oldest first, drawn from the rules
 * whose `when` holds now. The pick depends on the run seed, the building and
 * a bucket of ticks; the timestamps are real time from the start of the run,
 * counting back one second a line from now, so the same snapshot always reads
 * the same.
 */
export function logLines(c: CaseFile, node: NodeId, snap: Snapshot, seed: number): string[] {
  const pool = (c.signals.logs[node] ?? []).filter((r) => evalCond(r.when, snap)).flatMap((r) => r.lines);
  if (pool.length === 0) return [];
  const rng = makeRng(hash(`${seed}|${node}|${Math.floor(snap.tick / BUCKET)}`));
  const tps = c.ticksPerSecond;
  // never a stamp before the run began: early on there are fewer seconds to fill
  const count = Math.min(MAX_LINES, Math.max(1, Math.floor(snap.tick / tps) + 1), 5 + rng.int(MAX_LINES - 4));
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const at = snap.tick - (count - 1 - i) * tps;
    out.push(`${clock(c, at)} ${pool[rng.int(pool.length)]!}`);
  }
  return out;
}
