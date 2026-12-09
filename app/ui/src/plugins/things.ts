// The calm rules' limits for the owner's things (plugin-ui.md 4.6), for both sides of the island.

/** At most six things in one layout, for everyone. */
export const MAX_THINGS = 6;
/** Home shows four; the rest are one click away in Your things. */
export const HOME_THINGS = 4;

/** Your things' voice line: all in hand, or how many of the owner's things could not be shown. */
export function thingsLine(count: number, off: number, sir: string): string {
  if (off === 0) return `All in hand${sir}.`;
  if (off >= count) return `Your things could not be shown just now${sir}.`;
  return `${off === 1 ? "One" : off} of your things could not be shown just now${sir}; the rest are in hand.`;
}
