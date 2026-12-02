/**
 * Every time and duration the player sees, in real time. A case works in
 * ticks and plays `ticksPerSecond` of them each real second, so one second on
 * screen is one second on the player's wall clock.
 */

/** Anything that knows its speed: a case, or a stand-in for one in a test. */
export interface Paced {
  ticksPerSecond: number;
}

/** Ticks as real seconds at the case's speed. */
export function realSeconds(c: Paced, ticks: number): number {
  return ticks / c.ticksPerSecond;
}

/** A rate per tick as a rate per real second: what a reading in "rps" means on screen. */
export function perSecond(c: Paced, ratePerTick: number): number {
  return ratePerTick * c.ticksPerSecond;
}

/** Whole real seconds since the run began, never below zero: the clock floors. */
function wholeSeconds(c: Paced, ticks: number): number {
  return Math.max(0, Math.floor(realSeconds(c, ticks)));
}

/** A moment of the run as m:ss from its start, floored to the second: "0:22", "1:00", "15:00". */
export function clock(c: Paced, ticks: number): string {
  const t = wholeSeconds(c, ticks);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** The same moment for a screen reader: "0 minutes 22 seconds". */
export function spokenClock(c: Paced, ticks: number): string {
  const t = wholeSeconds(c, ticks);
  const m = Math.floor(t / 60);
  const s = t % 60;
  return `${m} minute${m === 1 ? '' : 's'} ${s} second${s === 1 ? '' : 's'}`;
}

/**
 * A span of ticks as real time in plain words: "20 s", "1 min 15 s", "5 min".
 * A part second rounds up, so a span that is not zero never reads "0 s" and a
 * countdown reaches "1 s" before it lands.
 */
export function span(c: Paced, ticks: number): string {
  return words(Math.max(0, Math.ceil(realSeconds(c, ticks))));
}

/** Whole seconds in plain words. */
function words(t: number): string {
  if (t < 60) return `${t} s`;
  const m = Math.floor(t / 60);
  const s = t % 60;
  return s ? `${m} min ${s} s` : `${m} min`;
}

/**
 * The span between two moments as the clock showed them: each floored to the
 * second, then subtracted, so it always equals the difference of the two m:ss
 * times on screen.
 */
export function elapsedBetween(c: Paced, fromTicks: number, toTicks: number): string {
  return words(Math.max(0, wholeSeconds(c, toTicks) - wholeSeconds(c, fromTicks)));
}
