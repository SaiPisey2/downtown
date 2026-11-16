import { create } from 'zustand';

export type ToastKind = 'clue' | 'hint' | 'info' | 'warn';

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  text: string;
  /** on a clue: the clue toasts it replaced, each with the count it carried; 0 on any other kind */
  more: number;
}

/** The newest unsolicited line from a character the player is not looking at. */
export interface ChatPreview {
  id: number;
  castId: string;
  text: string;
}

/** Interface state that is not part of the game: which dock is open, the confirm dialog, toasts, the chat dock. */
export interface UiState {
  /** a city-wide view shown in the right dock in place of the building panel */
  overlay: 'changes' | 'notebook' | 'settings' | null;
  /** the action waiting for Confirm, and the control to give focus back to */
  confirm: { actionId: string; returnTo: HTMLElement | null } | null;
  /** plain-words refusal shown under an action, by action id */
  refusals: Record<string, string>;
  /** the toast in the corner: at most one, a new one replaces it */
  toasts: Toast[];
  /** the left chat dock is expanded */
  chatOpen: boolean;
  /** whose thread the chat dock shows */
  chatWith: string | null;
  /** lines not yet seen, by character */
  unread: Record<string, number>;
  preview: ChatPreview | null;
  openOverlay(o: UiState['overlay']): void;
  askConfirm(actionId: string, returnTo: HTMLElement | null): void;
  closeConfirm(): void;
  refuse(actionId: string, text: string | null): void;
  toast(kind: ToastKind, title: string, text: string): void;
  dismiss(id: number): void;
  openChat(open: boolean): void;
  chatTo(castId: string): void;
  /** a character said something: unread unless their thread is on screen; `preview` shows it briefly */
  noteLine(castId: string, text: string, preview: boolean): void;
  dismissPreview(id: number): void;
  reset(): void;
}

let nextToast = 1;
let nextPreview = 1;
/** How long a toast stays up. */
export const TOAST_MS = 5000;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** toasts waiting behind a hint, which nothing but another hint replaces while it shows; oldest first */
let waiting: Omit<Toast, 'id' | 'more'>[] = [];
/** How long a refusal stays under its action. */
const REFUSAL_MS = 6000;
const refusalTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Marks `castId`'s thread read when it is on screen. */
const readIfShown = (s: Pick<UiState, 'chatOpen' | 'chatWith' | 'unread' | 'preview'>): Partial<UiState> => {
  if (!s.chatOpen || s.chatWith === null) return {};
  const unread = { ...s.unread };
  delete unread[s.chatWith];
  return { unread, preview: s.preview?.castId === s.chatWith ? null : s.preview };
};

export const useUi = create<UiState>()((set, get) => ({
  overlay: null,
  confirm: null,
  refusals: {},
  toasts: [],
  chatOpen: false,
  chatWith: null,
  unread: {},
  preview: null,
  openOverlay(o) {
    set({ overlay: o });
  },
  askConfirm(actionId, returnTo) {
    set({ confirm: { actionId, returnTo } });
  },
  closeConfirm() {
    set({ confirm: null });
  },
  refuse(actionId, text) {
    const drop = () =>
      set((s) => {
        const refusals = { ...s.refusals };
        delete refusals[actionId];
        return { refusals };
      });
    clearTimeout(refusalTimers.get(actionId));
    if (text === null) return drop();
    set((s) => ({ refusals: { ...s.refusals, [actionId]: text } }));
    refusalTimers.set(actionId, setTimeout(drop, REFUSAL_MS));
  },
  toast(kind, title, text) {
    const cur = get().toasts[0];
    // a hint was paid for: it keeps its time, and what comes meanwhile waits
    if (cur?.kind === 'hint' && kind !== 'hint') {
      waiting.push({ kind, title, text });
      return;
    }
    const more = kind === 'clue' && cur?.kind === 'clue' ? 1 + cur.more : 0;
    const id = nextToast++;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => get().dismiss(id), TOAST_MS);
    set({ toasts: [{ id, kind, title, text, more }] });
  },
  dismiss(id) {
    const cur = get().toasts[0];
    if (cur?.id !== id) return;
    clearTimeout(toastTimer);
    toastTimer = undefined;
    set({ toasts: [] });
    // the newest waiting toast shows next; a clue counts the waiting clues it stands in for
    const next = waiting.pop();
    const behind = waiting;
    waiting = [];
    if (!next) return;
    const nid = nextToast++;
    const more = next.kind === 'clue' ? behind.filter((t) => t.kind === 'clue').length : 0;
    toastTimer = setTimeout(() => get().dismiss(nid), TOAST_MS);
    set({ toasts: [{ ...next, id: nid, more }] });
  },
  openChat(open) {
    set((s) => ({ chatOpen: open, ...readIfShown({ ...s, chatOpen: open }) }));
  },
  chatTo(castId) {
    set((s) => ({ chatWith: castId, ...readIfShown({ ...s, chatWith: castId }) }));
  },
  noteLine(castId, text, preview) {
    set((s) => {
      if (s.chatOpen && s.chatWith === castId) return {};
      return {
        unread: { ...s.unread, [castId]: (s.unread[castId] ?? 0) + 1 },
        preview: preview ? { id: nextPreview++, castId, text } : s.preview,
      };
    });
  },
  dismissPreview(id) {
    set((s) => (s.preview?.id === id ? { preview: null } : {}));
  },
  reset() {
    for (const t of refusalTimers.values()) clearTimeout(t);
    refusalTimers.clear();
    clearTimeout(toastTimer);
    toastTimer = undefined;
    waiting = [];
    set({ overlay: null, confirm: null, refusals: {}, toasts: [], chatOpen: false, chatWith: null, unread: {}, preview: null });
  },
}));
