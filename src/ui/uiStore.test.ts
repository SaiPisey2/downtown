import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_MS, TOAST_RECENT_MS, useUi } from './uiStore';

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
    it('a new toast replaces the one showing, counting the clues it replaced in the last few seconds', () => {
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
      ui().toast('hint', 'Hint:', 'three');
      // the first timer must not take the newer toast down early
      vi.advanceTimersByTime(TOAST_MS - 1);
      expect(ui().toasts).toEqual([expect.objectContaining({ text: 'three' })]);
      vi.advanceTimersByTime(1);
      expect(ui().toasts).toEqual([]);
      expect(TOAST_MS).toBeGreaterThanOrEqual(4000);
      expect(TOAST_MS).toBeLessThanOrEqual(6000);
    });

    it('only toasts still showing, and replaced within the last few seconds, are counted', () => {
      ui().toast('clue', 'Clue found', 'one');
      // gone by itself before the next: nothing was missed
      vi.advanceTimersByTime(TOAST_MS + 10);
      ui().toast('clue', 'Clue found', 'two');
      expect(ui().toasts[0]).toMatchObject({ text: 'two', more: 0 });
      // dismissed by hand: read, not missed
      ui().dismiss(ui().toasts[0]!.id);
      ui().toast('clue', 'Clue found', 'three');
      expect(ui().toasts[0]).toMatchObject({ more: 0 });
      ui().toast('clue', 'Clue found', 'four');
      expect(ui().toasts[0]).toMatchObject({ more: 1 });
      vi.advanceTimersByTime(TOAST_MS - 1000);
      ui().toast('clue', 'Clue found', 'five');
      expect(ui().toasts[0]).toMatchObject({ text: 'five', more: 2 });
      // "three" was replaced longer ago than the window: it no longer counts
      vi.advanceTimersByTime(TOAST_RECENT_MS - (TOAST_MS - 1000) + 500);
      expect(ui().toasts).toHaveLength(1);
      ui().toast('clue', 'Clue found', 'six');
      expect(ui().toasts[0]).toMatchObject({ text: 'six', more: 2 });
    });

    it('counts only toasts of its own kind, so a hint never claims clues in the notebook', () => {
      ui().toast('clue', 'Clue found', 'one');
      ui().toast('hint', 'Hint:', 'two');
      expect(ui().toasts).toEqual([expect.objectContaining({ kind: 'hint', more: 0 })]);
      ui().toast('clue', 'Clue found', 'three');
      expect(ui().toasts).toEqual([expect.objectContaining({ kind: 'clue', more: 1 })]);
    });

    it('reset() clears the toast, its timer and the count', () => {
      ui().toast('clue', 'Clue found', 'one');
      ui().toast('clue', 'Clue found', 'two');
      ui().reset();
      expect(ui().toasts).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
      ui().toast('clue', 'Clue found', 'three');
      expect(ui().toasts[0]).toMatchObject({ more: 0 });
    });
  });
});
