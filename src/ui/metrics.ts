import { perSecond } from '../cases/time';
import type { Paced } from '../cases/time';
import type { NodeView } from '../sim';

export type Health = 'ok' | 'warn' | 'bad';

interface MetricMeta {
  label: string;
  unit: string;
  /** values are fractions shown as percentages, on a fixed 0..1 scale */
  fraction?: boolean;
  /** values are counted per tick and shown per real second */
  rate?: boolean;
  health(v: number): Health;
}

const rate = (label: string, health: (v: number) => Health = () => 'ok'): MetricMeta => ({ label, unit: 'rps', rate: true, health });

export const METRICS: Record<keyof NodeView, MetricMeta> = {
  arrivals: rate('Requests in'),
  served: rate('Served'),
  dropped: rate('Turned away', (v) => (v > 0.5 ? 'bad' : 'ok')),
  retryArrivals: rate('Retries in', (v) => (v > 0.5 ? 'warn' : 'ok')),
  queue: { label: 'Waiting', unit: 'queued', health: (v) => (v > 0.5 ? 'warn' : 'ok') },
  latencyMs: { label: 'Response time', unit: 'ms', health: (v) => (v > 1000 ? 'bad' : v > 300 ? 'warn' : 'ok') },
  errorRate: { label: 'Errors', unit: '%', fraction: true, health: (v) => (v > 0.05 ? 'bad' : v > 0.01 ? 'warn' : 'ok') },
  saturation: { label: 'Saturation', unit: '%', fraction: true, health: (v) => (v >= 0.95 ? 'bad' : v > 0.8 ? 'warn' : 'ok') },
};

const whole = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

/**
 * The number part of a reading, without its unit. The simulation counts
 * requests per tick; a rate is shown per real second, as its unit "rps" says.
 * Health still reads the raw values.
 */
export function formatValue(c: Paced, metric: keyof NodeView, v: number): string {
  const meta = METRICS[metric];
  if (meta.fraction) return whole.format(v * 100);
  if (meta.rate) return whole.format(perSecond(c, v));
  return whole.format(v);
}

/** How a building is doing, in one word. Full alone is strained; full and falling behind (a queue) is failing. */
export function buildingHealth(v: NodeView | undefined): Health {
  if (!v) return 'ok';
  if (v.errorRate > 0.05 || v.dropped > 0.5 || (v.saturation >= 0.99 && v.queue > 0.5)) return 'bad';
  if (v.saturation > 0.8 || v.retryArrivals > 0.5 || v.queue > 0.5 || v.errorRate > 0.01) return 'warn';
  return 'ok';
}

export const HEALTH_WORD: Record<Health, string> = { ok: 'Healthy', warn: 'Strained', bad: 'Failing' };

/** The short status word a building's tile shows on the flat board. */
export const STATUS_WORD: Record<Health, 'ok' | 'strained' | 'failing'> = { ok: 'ok', warn: 'strained', bad: 'failing' };
