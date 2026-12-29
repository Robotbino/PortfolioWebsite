/**
 * The star-map's destinations — the single source of truth for the looping
 * cycle's list: which stops exist, their order, their labels, and which
 * constellation figure each shows. The nav links, the constellation `order`
 * and the loop's active-destination answer all derive from this one list, so
 * their ids and order cannot drift apart. See docs/adr/0007.
 *
 * The shell is the exception: each destination's `<section>` is written by
 * hand in app.component.html, because each mounts a different component. Its
 * ids and order have to match this list, which app.component.spec.ts checks.
 *
 * Deliberately imports nothing from the constellation: the figure key is a plain
 * string union so the dependency runs one way (constellation.figures consumes
 * THIS to build its order). `destinations.spec.ts` guards that every key here
 * resolves to a real figure, so the loose type can't silently drift.
 *
 * Not modelled here (explicit template exceptions, by design): the `#projects`
 * sub-anchor inside Work, and the desktop bar omitting Home (the logo is Home).
 * Those two one-offs stay hand-written in the nav template.
 */

/** A constellation figure key — must resolve in `byDestination` (spec-guarded). */
export type DestinationFigure = 'home' | 'work' | 'about' | 'certifications' | 'contact';

export interface Destination {
  /** DOM id of the section and the target of its nav-link `href`. */
  id: string;
  /** Visible nav-link text (not always the capitalised id — Work is "Experience"). */
  label: string;
  figure: DestinationFigure;
}

/** In scroll order — the index is the destination's position in the loop. */
export const DESTINATIONS: readonly Destination[] = [
  { id: 'dest-home', label: 'Home', figure: 'home' },
  { id: 'dest-work', label: 'Experience', figure: 'work' },
  { id: 'dest-about', label: 'About', figure: 'about' },
  { id: 'dest-certifications', label: 'Certifications', figure: 'certifications' },
  { id: 'dest-contact', label: 'Contact', figure: 'contact' },
];
