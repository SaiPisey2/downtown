import { useUi } from '../uiStore';
import type { Toast } from '../uiStore';

function Item({ t }: { t: Toast }) {
  const dismiss = useUi((s) => s.dismiss);
  // clues missed while this one replaced them are all in the notebook
  const more = t.more > 0 ? `· ${t.more} more${t.kind === 'clue' ? ' in the notebook' : ''}` : '';
  return (
    <div className={`toast toast-${t.kind}`} role="status">
      <div className="toast-text">
        {t.kind === 'clue' ? (
          <span className="toast-head">
            {t.title && <strong>{t.title}</strong>}
            {more && <span className="toast-more"> {more}</span>}
          </span>
        ) : (
          t.title && <strong>{t.title} </strong>
        )}
        {t.text}
        {t.kind !== 'clue' && more && <span className="toast-more"> {more}</span>}
      </div>
      <button type="button" className="btn-icon btn-small" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
        <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

/**
 * One short note at a time in the corner: a clue found, a hint, what an action
 * did. A new note replaces the one showing (the store times each out), and
 * says how many it replaced in the last few seconds.
 */
export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <Item key={t.id} t={t} />
      ))}
    </div>
  );
}
