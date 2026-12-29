# The constellation is quieter away from Home

**Status:** accepted (2026-12-29). Extends
[ADR-0014](0014-star-map-in-webgl-and-one-camera.md) and
[ADR-0018](0018-star-map-by-hand.md).

## Context

The constellation is drawn in the middle of the viewport. Home is composed around it: the hero
type leans left to leave it clear. The other four _Destinations_ run copy through the middle of
the screen, so at rest the figure's stars and lines sit behind sentences, bullet points and table
rows. At full strength a star behind a word competes with it, and a star beside a bullet point
reads as a second bullet.

## Decision

- **Full strength at Home, 0.55 everywhere else.** The figure's stars, halos and lines are drawn
  at 0.55 of their strength at every _Destination_ but Home. `figureOpacity` in
  `constellation/morph-driver.ts` is the one rule; the WebGL scene and the SVG fallback both read
  it.
- **It follows the morph.** The change rides the morph's own easing, so the figure dims as it
  becomes the next one and brightens as the loop comes back round to Home. Reduced motion snaps
  it with the figure.
- **The star field keeps its strength.** It is faint already and does not gather behind copy.
- **A star the visitor rests on returns to full strength**, with the lines it holds. Lighting a
  star would otherwise leave it fainter than an unlit star at Home.
- **Phones are unchanged.** Below 600px the stylesheets already draw the figure at 0.55
  everywhere, Home included, because on a phone it is always behind copy. The two are one value
  and are never multiplied.

## Rejected

- **Dimming only the stars that sit behind text.** It needs the layout measured every frame, and
  a figure lit in some places and not others stops reading as one constellation.
- **Moving the figure clear of the copy at each Destination.** Its fixed place is what makes the
  morph read as one map, and no spot is clear in all five layouts.
- **Dimming the whole canvas, as on phones.** At wider sizes that takes the star field down too,
  and the field is not what competes with the copy.

## Consequences

- Home is the one place the figure is at full strength, so the clearance the hero type keeps
  around it still matters as before.
- `OPACITY_AWAY_FROM_HOME` and the `0.55` in the phone rules of the two stylesheets
  (`star-map.component.css`, `constellation.component.css`) are one value. Change them together.
- `StarMapComponent` reads the phone breakpoint so the figure is not dimmed twice.
