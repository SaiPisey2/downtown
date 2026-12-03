import type { CaseFile } from '../cases';
import type { GameEvent, TimelineEvent } from '../sim';

export type ChangeTag = NonNullable<TimelineEvent['tag']>;

/** The word for a change the player did not make, as the change log, the Changes tab and the debrief show it. */
export const TAG_WORD: Record<ChangeTag, string> = { deploy: 'Deploy', command: 'Command', change: 'Change' };

/** What a change from the case's timeline is called: the tag of the deploy at that tick, on that building, with that label; 'deploy' when it has none. */
export function changeTag(c: Pick<CaseFile, 'timeline'>, ch: { tick: number; target: string; label: string }): ChangeTag {
  const ev = c.timeline.find((e) => e.kind === 'deploy' && e.at === ch.tick && e.target === ch.target && (e.label ?? '') === ch.label);
  return ev?.tag ?? 'deploy';
}

export interface TimelineEntry {
  tick: number;
  kind: 'fault' | 'deploy' | 'clue' | 'action' | 'landed' | 'failed' | 'update' | 'hint' | 'won' | 'lost';
  text: string;
  /** on a deploy: what the case calls it (a deploy, a command, a change) */
  tag?: ChangeTag;
}

/**
 * The run told in plain words, oldest first: the fault, deploys, clues found,
 * actions taken, landed or not taken, status updates, hints, and how it ended. Messages
 * and refused actions are left out. Ids the case does not know are shown as they are.
 */
export function timeline(c: CaseFile, log: readonly GameEvent[]): TimelineEntry[] {
  const action = (id: string) => c.actions.find((a) => a.id === id)?.label ?? id;
  const out: TimelineEntry[] = [];
  for (const e of log) {
    const at = (kind: TimelineEntry['kind'], text: string) => out.push({ tick: e.tick, kind, text });
    switch (e.type) {
      case 'deploy': {
        const tag = changeTag(c, { tick: e.tick, target: e.target, label: e.label });
        out.push({ tick: e.tick, kind: 'deploy', text: `${TAG_WORD[tag]}: ${e.label}`, tag });
        break;
      }
      case 'fault': at('fault', `The fault begins: ${e.label}`); break;
      case 'clue': at('clue', `Clue found: ${c.clues.find((x) => x.id === e.clueId)?.text ?? e.clueId}`); break;
      case 'action': at('action', `You started: ${action(e.actionId)}`); break;
      case 'action_landed': at('landed', `Landed: ${action(e.actionId)}`); break;
      case 'action_failed': {
        const def = c.actions.find((a) => a.id === e.actionId);
        const why = def?.failKey ? c.lines[def.failKey] : undefined;
        at('failed', `Did not take: ${action(e.actionId)}${why ? `. ${why}` : ''}`);
        break;
      }
      case 'update': {
        const u = c.updates.find((x) => x.id === e.id);
        at('update', `You told the boss: ${u?.label ?? e.id}${u && !u.honest ? ' (not the whole truth)' : ''}`);
        break;
      }
      case 'hint':
        at('hint', e.clueId === null ? 'You asked for a hint; there was nothing left to show' : 'You used a hint (−3 points)');
        break;
      case 'won': at('won', 'The city recovered'); break;
      case 'lost': at('lost', e.reason === 'clock' ? 'The time limit ran out' : 'Too many customers saw errors'); break;
      default: break;
    }
  }
  return out;
}

/** The tick the trouble starts, as scoring counts it: the first fault, else the first deploy. */
export function faultTick(c: CaseFile): number {
  return (c.timeline.find((e) => e.kind === 'modify') ?? c.timeline.find((e) => e.kind === 'deploy'))?.at ?? 0;
}
