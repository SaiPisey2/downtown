import { useUi } from '../uiStore';
import type { Toast } from '../uiStore';

function Item({ t }: { t: Toast }) {
  const dismiss = useUi((s) => s.dismiss);
  // clues this one replaced are all in the notebook; other kinds carry no count
  const more = t.kind === 'clue' && t.more > 0 ? `· ${t.more} more in the notebook` : '';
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
 * One short note at a time in the corner: a clue found, a hint, a notice. A new
 * note replaces the one showing, except that a hint keeps its time and the rest
 * wait behind it (the store times each out). A clue says how many clues it
 * replaced; used hints are also kept in the notebook.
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
