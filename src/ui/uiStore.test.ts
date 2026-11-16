import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_MS, useUi } from './uiStore';

const ui = () => useUi.getState();

beforeEach(() => {
  vi.useFakeTimers();
  ui().reset();
});
afterEach(() => vi.useRealTimers());

describe('ui store', () => {
  it('reset() cancels pending refusal timers, so an old timer cannot clear a newer refusal', () => {
    ui().refuse('rollback', 'That is already in progress');
    expect(vi.getTimerCount()).toBe(1);
    ui().reset();
    expect(ui().refusals).toEqual({});
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reset() closes the chat and forgets unread lines and previews', () => {
    ui().openChat(true);
    ui().chatTo('boss');
    ui().noteLine('netops', 'CPU is pinned.', true);
    expect(ui().unread).toEqual({ netops: 1 });
    expect(ui().preview).toMatchObject({ castId: 'netops', text: 'CPU is pinned.' });
    ui().reset();
    expect(ui()).toMatchObject({ chatOpen: false, chatWith: null, unread: {}, preview: null });
  });

  it('a line from the character on screen is neither unread nor previewed', () => {
    ui().openChat(true);
    ui().chatTo('netops');
    ui().noteLine('netops', 'CPU is pinned.', true);
    expect(ui().unread).toEqual({});
    expect(ui().preview).toBeNull();
    // opening a character's thread reads it
    ui().noteLine('boss', 'Any news?', true);
    expect(ui().unread).toEqual({ boss: 1 });
    ui().chatTo('boss');
    expect(ui().unread).toEqual({});
    expect(ui().preview).toBeNull();
  });

  it('a streamed answer counts as unread but is not previewed', () => {
    ui().noteLine('netops', '', false);
    expect(ui().unread).toEqual({ netops: 1 });
    expect(ui().preview).toBeNull();
  });

  describe('toasts: one at a time', () => {
    it('a new toast replaces the one showing, and a clue counts the clues it replaced', () => {
      ui().toast('clue', 'Clue found', 'one');
      expect(ui().toasts).toEqual([expect.objectContaining({ kind: 'clue', text: 'one', more: 0 })]);
      vi.advanceTimersByTime(1000);
      ui().toast('clue', 'Clue found', 'two');
      vi.advanceTimersByTime(1000);
      ui().toast('clue', 'Clue found', 'three');
      expect(ui().toasts).toHaveLength(1);
      expect(ui().toasts[0]).toMatchObject({ text: 'three', more: 2 });
    });

    it('each stays about five seconds, and a replacement starts its own five seconds', () => {
      ui().toast('clue', 'Clue found', 'one');
      vi.advanceTimersByTime(TOAST_MS - 1);
      expect(ui().toasts).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(ui().toasts).toEqual([]);

      ui().toast('clue', 'Clue found', 'two');
      vi.advanceTimersByTime(4000);
      ui().toast('clue', 'Clue found', 'three');
      // the first timer must not take the newer toast down early
      vi.advanceTimersByTime(TOAST_MS - 1);
      expect(ui().toasts).toEqual([expect.objectContaining({ text: 'three' })]);
      vi.advanceTimersByTime(1);
      expect(ui().toasts).toEqual([]);
      expect(TOAST_MS).toBeGreaterThanOrEqual(4000);
      expect(TOAST_MS).toBeLessThanOrEqual(6000);
    });

    it('counts only toasts it actually replaced: one that went by itself, or was dismissed, is not counted', () => {
      ui().toast('clue', 'Clue found', 'A');
      ui().toast('clue', 'Clue found', 'B');
      expect(ui().toasts[0]).toMatchObject({ text: 'B', more: 1 });
      // B times out; C replaces nothing, however soon it comes
      vi.advanceTimersByTime(TOAST_MS);
      ui().toast('clue', 'Clue found', 'C');
      expect(ui().toasts[0]).toMatchObject({ text: 'C', more: 0 });
      ui().dismiss(ui().toasts[0]!.id);
      ui().toast('clue', 'Clue found', 'D');
      expect(ui().toasts[0]).toMatchObject({ text: 'D', more: 0 });
    });

    it('only clue toasts carry a count', () => {
      ui().toast('info', '', 'one');
      ui().toast('info', '', 'two');
      expect(ui().toasts[0]).toMatchObject({ text: 'two', more: 0 });
      ui().toast('hint', 'Hint:', 'h1');
      ui().toast('hint', 'Hint:', 'h2');
      expect(ui().toasts[0]).toMatchObject({ text: 'h2', more: 0 });
    });

    it('a hint is never replaced by a clue or a notice while it shows: they wait behind it', () => {
      ui().toast('hint', 'Hint:', 'paid for');
      vi.advanceTimersByTime(1000);
      ui().toast('clue', 'Clue found', 'one');
      ui().toast('clue', 'Clue found', 'two');
      expect(ui().toasts).toEqual([expect.objectContaining({ kind: 'hint', text: 'paid for' })]);
      // the hint has its full time, then the newest waiting clue shows, counting the one behind it
      vi.advanceTimersByTime(TOAST_MS - 1000 - 1);
      expect(ui().toasts[0]).toMatchObject({ kind: 'hint' });
      vi.advanceTimersByTime(1);
      expect(ui().toasts).toEqual([expect.objectContaining({ kind: 'clue', text: 'two', more: 1 })]);
      vi.advanceTimersByTime(TOAST_MS);
      expect(ui().toasts).toEqual([]);
      // dismissing the hint by hand lets the waiting toast through at once
      ui().toast('hint', 'Hint:', 'again');
      ui().toast('info', '', 'No more hints');
      ui().dismiss(ui().toasts[0]!.id);
      expect(ui().toasts).toEqual([expect.objectContaining({ kind: 'info', text: 'No more hints', more: 0 })]);
    });

    it('reset() clears the toast, anything waiting, its timer and the count', () => {
      ui().toast('hint', 'Hint:', 'h');
      ui().toast('clue', 'Clue found', 'one');
      ui().reset();
      expect(ui().toasts).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(TOAST_MS * 2);
      expect(ui().toasts).toEqual([]);
      ui().toast('clue', 'Clue found', 'three');
      expect(ui().toasts[0]).toMatchObject({ more: 0 });
    });
  });
});
