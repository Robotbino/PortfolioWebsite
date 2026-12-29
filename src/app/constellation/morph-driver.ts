export interface MorphFrame {
  rendered: number;
  transit: number;
  fromIndex: number;
  toIndex: number;
  frac: number;
  eased: number;
}

/** The loop starts at Home, so Home's figure is the first. */
const HOME_INDEX = 0;

/**
 * How strongly the figure is drawn away from Home. Home is composed around
 * the figure and keeps it at full strength; every other destination runs copy
 * through the middle of the screen, where a full-strength star behind a word
 * competes with it. The same strength the stylesheets give the figure on
 * phones, where it is behind copy everywhere.
 */
export const OPACITY_AWAY_FROM_HOME = 0.55;

/**
 * The figure's opacity for one frame: 1 at Home, OPACITY_AWAY_FROM_HOME at
 * every other destination. In between it follows the morph's own easing, so
 * the figure dims as it becomes the next one and brightens as it returns.
 */
export function figureOpacity(frame: Pick<MorphFrame, 'fromIndex' | 'toIndex' | 'eased'>): number {
  let home = 0;
  if (frame.fromIndex === HOME_INDEX) {
    home = 1 - frame.eased;
  } else if (frame.toIndex === HOME_INDEX) {
    home = frame.eased;
  }
  return OPACITY_AWAY_FROM_HOME + (1 - OPACITY_AWAY_FROM_HOME) * home;
}

const easeInOutQuart = (t: number): number =>
  t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;

export class MorphDriver {
  private rendered = 0;
  private smoothedVel = 0;

  advance(target: number, count: number, reduceMotion: boolean): MorphFrame {
    let transit = 0;

    if (reduceMotion) {
      this.rendered = ((target % count) + count) % count;
    } else {
      let delta = target - this.rendered;
      delta -= count * Math.round(delta / count);
      const step = delta * 0.12;
      this.rendered = (((this.rendered + step) % count) + count) % count;

      this.smoothedVel += (Math.abs(step) - this.smoothedVel) * 0.2;
      transit = Math.min(0.75, this.smoothedVel * 6);
    }

    const base = this.rendered;
    let fromIndex: number;
    let toIndex: number;
    let frac: number;

    if (reduceMotion) {
      fromIndex = toIndex = Math.round(base) % count;
      frac = 0;
    } else {
      fromIndex = Math.floor(base);
      toIndex = (fromIndex + 1) % count;
      frac = base - fromIndex;
    }

    const eased = frac < 1e-4 ? 0 : easeInOutQuart(frac);

    return { rendered: this.rendered, transit, fromIndex, toIndex, frac, eased };
  }
}
