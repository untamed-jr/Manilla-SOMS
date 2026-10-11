// How a part of a long scan is named. Only an Other document can be saved in parts (owner's decision, Plan 2).

/** The longest "What is it?" label (80) minus the room the part number takes (", part 9 of 9"). */
export const MAX_PART_LABEL_LENGTH = 80 - ', part 9 of 9'.length;

/** "Statement, part 1 of 2": the label, trimmed, followed by the part number. */
export function partLabel(label: string, part: { index: number; of: number }): string {
  return `${label.trim()}, part ${part.index} of ${part.of}`;
}
