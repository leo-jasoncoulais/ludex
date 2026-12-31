/* --------------------------------------------------------------------------
   Keeping the ring when a list changes under it.

   Rows of the activity screens come and go on their own: an install finishes,
   a history entry is removed, the last page of notifications arrives. The
   screen names every focusable in reading order; these helpers say which one
   inherits the ring when the one that had it is gone.
   -------------------------------------------------------------------------- */

/**
 * One focusable of the screen, in reading order. `key` is `section:name`
 * (`hero:toggle`, `queue:job_7`, `history:job_3`, `tools:clear`).
 */
export interface FocusEntry {
  key: string;
  /** The job this control acts on, when it acts on one. */
  jobId: string | null;
}

/** Where the ring was, remembered so it can be put back when the list changes. */
export interface FocusMark extends FocusEntry {
  section: string;
  /** Position among the entries of its section. */
  sectionIndex: number;
  /** Position in the whole list. */
  index: number;
}

export function sectionOf(key: string): string {
  const at = key.indexOf(":");
  return at < 0 ? key : key.slice(0, at);
}

export function markFocus(entries: readonly FocusEntry[], key: string): FocusMark | null {
  const index = entries.findIndex((entry) => entry.key === key);
  if (index < 0) return null;
  const section = sectionOf(key);
  const sectionIndex = entries.slice(0, index).filter((entry) => sectionOf(entry.key) === section).length;
  return { ...entries[index], section, sectionIndex, index };
}

/** Sections whose rows are the same live job: the ring follows a job between them. */
const LIVE_SECTIONS: ReadonlySet<string> = new Set(["hero", "queue"]);

/**
 * The control that should hold the ring after the list changed under it.
 *
 * - Still there, still about the same job: nothing moves.
 * - The job went from the queue to the hero or back (it started, it was
 *   paused): the ring follows it, so a second press acts on the same game.
 * - The hero changed job (the old one finished or was cancelled): the first
 *   button of the new one.
 * - The row is gone (finished, cancelled, removed): the row that took its
 *   place in the same section, else the one just above where it was.
 */
export function resolveFocus(entries: readonly FocusEntry[], mark: FocusMark | null): string | null {
  if (entries.length === 0) return null;
  if (!mark) return entries[0].key;
  const same = entries.find((entry) => entry.key === mark.key);
  if (same && same.jobId === mark.jobId) return same.key;

  if (mark.jobId !== null && LIVE_SECTIONS.has(mark.section)) {
    const moved = entries.find((entry) => entry.jobId === mark.jobId && LIVE_SECTIONS.has(sectionOf(entry.key)));
    if (moved) return moved.key;
  }
  // The hero now shows another job: start over on its first button, never on
  // whatever happens to sit where the old job's Cancel was.
  if (same) return entries.find((entry) => sectionOf(entry.key) === mark.section)?.key ?? same.key;

  const section = entries.filter((entry) => sectionOf(entry.key) === mark.section);
  if (section.length > 0) return section[Math.min(mark.sectionIndex, section.length - 1)].key;
  return entries[Math.max(0, Math.min(mark.index, entries.length) - 1)].key;
}

export function sameMark(left: FocusMark | null, right: FocusMark | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.key === right.key &&
    left.jobId === right.jobId &&
    left.index === right.index &&
    left.sectionIndex === right.sectionIndex
  );
}
