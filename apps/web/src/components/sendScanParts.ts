import { isConfirmQuestion } from './ConfirmFlow.tsx';

/** One file to send: a chosen file, a scan, or one part of a long scan. The key was made when it was chosen (never at Save). */
export type UploadPart = { file: File; uploadKey: string; scanPart?: { index: number; of: number } };

/**
 * Sends each part not yet confirmed saved, in order. `saved` holds the keys the server has confirmed, so after a failure
 * the next Save sends only what is left (a part whose reply was lost is sent again with its own key, and the server
 * answers with the document it already has). A question from the server is passed on untouched for the flow to ask;
 * any other failure after Part 1 was saved says so. `alreadySaved` is true when the server said so for every part sent.
 */
export async function sendScanParts(
  parts: readonly UploadPart[],
  saved: Set<string>,
  sendOne: (part: UploadPart) => Promise<{ alreadySaved?: true }>,
): Promise<{ alreadySaved: boolean }> {
  let sentNow = 0;
  let repeats = 0;
  for (const [i, part] of parts.entries()) {
    if (saved.has(part.uploadKey)) continue;
    try {
      const answer = await sendOne(part);
      saved.add(part.uploadKey);
      sentNow += 1;
      if (answer.alreadySaved) repeats += 1;
    } catch (e) {
      const earlier = parts.slice(0, i).filter((p) => saved.has(p.uploadKey));
      if (isConfirmQuestion(e) || earlier.length === 0 || !(e instanceof Error)) throw e;
      throw new Error(
        `Part ${earlier[0]!.scanPart?.index ?? 1} was saved. Part ${part.scanPart?.index ?? i + 1} was not saved: ${e.message}`,
      );
    }
  }
  return { alreadySaved: sentNow > 0 && repeats === sentNow };
}
