import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { ICONS, IconName } from './icons';

/**
 * One inline SVG glyph, sized and coloured by the surrounding text.
 *
 * The svg is `1em` square with `fill: currentColor`, so it styles the way an
 * icon-font glyph does: set `font-size` and `color` on this element and the
 * glyph follows. See docs/adr/0009-inline-svg-icons.md.
 *
 * The one text property that does NOT apply is `text-shadow` — a glyph drawn as
 * a path takes `filter: drop-shadow()` instead (see the About ledger's glow).
 */
@Component({
  selector: 'app-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg
    [attr.viewBox]="icon.viewBox"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    focusable="false"
  >
    <path [attr.d]="icon.path" />
  </svg>`,
  styles: [
    `
      :host {
        display: inline-block;
        /* Match the optical baseline an icon font sits on, so the glyph lines
           up with the text in any row it shares. */
        vertical-align: -0.125em;
        line-height: 1;
      }
      svg {
        display: block;
        width: 1em;
        height: 1em;
        fill: currentColor;
      }
    `,
  ],
})
export class IconComponent {
  /** Which glyph to draw. Compile-checked against the ICONS map. */
  @Input({ required: true }) name!: IconName;

  get icon(): { viewBox: string; path: string } {
    return ICONS[this.name];
  }
}
