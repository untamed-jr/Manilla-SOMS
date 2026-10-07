/** Stands in for a screen that a later step builds. */
import { usePageTitle } from '../usePageTitle.ts';

export function Placeholder({ title }: { title: string }) {
  usePageTitle(title);
  return (
    <>
      <h1>{title}</h1>
      <p>Coming in the next step</p>
    </>
  );
}
