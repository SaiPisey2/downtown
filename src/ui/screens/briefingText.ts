/** The line above the briefing's title: what kind of case it is and about how long it takes in real time. */
export function briefingEyebrow(tutorial: boolean): string {
  // the tutorial stops at 2 min 30 s; most runs of the main case end between 2 and 6 minutes
  return tutorial ? 'Tutorial · about 2 minutes' : 'Your case · most take 2 to 6 minutes';
}
