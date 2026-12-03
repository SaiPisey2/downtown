import type { CaseFile } from '../../cases';

/** What the title says about the length of a case: it must cover every case card's range, as a test checks. */
export const TITLE_LENGTH = { from: 2, to: 7 } as const;
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "Most cases take two to seven minutes." */
export const titleLengthLine = (): string => `Most cases take ${WORDS[TITLE_LENGTH.from]} to ${WORDS[TITLE_LENGTH.to]} minutes.`;

/** The source line's possessive: "Cloudflare’s write-up", "Amazon Web Services’ write-up". */
export function writeUpBy(publisher: string): string {
  return /s$/i.test(publisher) ? `${publisher}’ write-up` : `${publisher}’s write-up`;
}

/** How long most runs of a case take in real time, from its card: "most runs take 2 to 6 minutes". */
export function typicalLength(card: NonNullable<CaseFile['card']>): string {
  const [a, b] = card.minutes;
  return a === b ? `most runs take about ${a} minute${a === 1 ? '' : 's'}` : `most runs take ${a} to ${b} minutes`;
}

/** The line above the briefing's title: what kind of case it is and about how long it takes in real time. */
export function briefingEyebrow(c: Pick<CaseFile, 'card'>, tutorial: boolean): string {
  // the tutorial stops at 2 min 30 s; a case's own figures come from its bot runs, on its card
  if (tutorial || !c.card) return 'Tutorial · about 2 minutes';
  return `Your case · ${typicalLength(c.card)}`;
}
