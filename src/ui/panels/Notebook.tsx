import { cases } from '../../cases';
import { useGame } from '../../game/store';
import { clock } from '../../cases/time';
import { CloseButton } from './ChangeLog';

/**
 * The clues found so far, in the order they were found, then the hints used.
 * Both come from the run's log, so a replay shows them too.
 */
export function Notebook({ onClose }: { onClose(): void }) {
  const caseId = useGame((s) => s.caseId);
  const log = useGame((s) => s.log);
  const c = caseId ? cases[caseId] : undefined;
  const found = log.flatMap((e) => (e.type === 'clue' ? [e] : []));
  const hints = log.flatMap((e) => (e.type === 'hint' && e.clueId !== null ? [{ tick: e.tick, clueId: e.clueId }] : []));
  const clueText = (id: string) => c?.clues.find((x) => x.id === id)?.text ?? id;
  if (!c) return null;
  return (
    <aside className="dock" aria-label="Notebook">
      <header className="dock-head">
        <div>
          <p className="eyebrow">What you know</p>
          <h2>Notebook</h2>
        </div>
        <CloseButton label="Close notebook" onClose={onClose} />
      </header>
      <div className="dock-body">
        {found.length === 0 ? (
          <p className="empty">
            Nothing yet. Clues turn up when you watch a graph for a moment, read a log or check what changed.
          </p>
        ) : (
          <ol className="notes">
            {found.map((e) => (
              <li key={e.clueId} className="note">
                <time>{clock(c, e.tick)}</time>
                <p>{clueText(e.clueId)}</p>
              </li>
            ))}
          </ol>
        )}
        {hints.length > 0 && (
          <>
            <h3 className="notes-head" id="notebook-hints">
              Hints
            </h3>
            <ol className="notes" aria-labelledby="notebook-hints">
              {hints.map((h) => (
                <li key={`${h.tick}:${h.clueId}`} className="note note-hint">
                  <time>{clock(c, h.tick)}</time>
                  <p>{clueText(h.clueId)}</p>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </aside>
  );
}
