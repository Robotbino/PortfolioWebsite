import { REFERENCE_FRAME_MS, smoothingK } from '../motion.math';

/** Where the morph is on one frame, and how to draw it. */
export interface MorphFrame {
  /** The loop position being drawn, 0…count: the scroll's position, eased. */
  rendered: number;
  /** How fast the morph is moving, 0 at rest up to TRANSIT_MAX. Both drawings shrink and dim by it. */
  transit: number;
  /** The figure being left and the one being approached. The same figure under reduced motion. */
  fromIndex: number;
  toIndex: number;
  /** How far from one to the other, 0…1, as scrolled. The line layers cross-fade on this. */
  frac: number;
  /** `frac` through the easing curve. The stars are placed on this. */
  eased: number;
}

/**
 * How a frame's motion is drawn. Both drawings of the figure read these (the
 * WebGL scene in star-map.scene.ts and the SVG in constellation.component.ts),
 * so a visitor who is handed from one to the other sees the same movement.
 */
export const FIGURE_MOTION = {
  /** Each star's idle orbit about its place, in radians a second: across, and up and down. */
  driftRateX: 0.5,
  driftRateY: 0.4,
  /** Share of a star's size, and of the lines' ink, lost per unit of transit. */
  transitShrink: 0.18,
  transitLinkDim: 0.5,
} as const;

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

/** `x` brought into 0…count, for a loop of `count` destinations. */
const wrap = (x: number, count: number): number => ((x % count) + count) % count;

/** Share of the distance still to go that one 60Hz frame closes. */
const STEP_SHARE = 0.12;
/**
 * Transit is the morph's speed, in destinations per 60Hz frame, smoothed by
 * this share a 60Hz frame, times a gain, up to a ceiling.
 */
const SPEED_SMOOTHING = 0.2;
const TRANSIT_GAIN = 6;
const TRANSIT_MAX = 0.75;
/** Closer to a figure than this counts as on it, so a resting figure is drawn exactly. */
const AT_REST = 1e-4;

/**
 * Eases the drawn position toward the scrolled one, the short way round the
 * loop, and reports each frame as a MorphFrame.
 *
 * `advance` is called once per animation frame with the time since the last
 * call. The shares above go through smoothingK, so the morph covers the same
 * ground in the same time whatever the display's refresh rate.
 */
export class MorphDriver {
  private rendered = 0;
  private smoothedVel = 0;

  /** `dt` is the time since the last call, in milliseconds. */
  advance(target: number, count: number, reduceMotion: boolean, dt: number): MorphFrame {
    if (reduceMotion) {
      // No easing and no in-between: straight to the nearest whole figure.
      this.rendered = wrap(target, count);
      const index = Math.round(this.rendered) % count;
      return {
        rendered: this.rendered,
        transit: 0,
        fromIndex: index,
        toIndex: index,
        frac: 0,
        eased: 0,
      };
    }

    let delta = target - this.rendered;
    // The short way round: from just before the seam to just after it is a
    // small step forward, not a whole loop back.
    delta -= count * Math.round(delta / count);
    const step = delta * smoothingK(dt, STEP_SHARE);
    this.rendered = wrap(this.rendered + step, count);

    // A call with no time since the last (the first, and the first after the
    // tab was hidden) counts as one 60Hz frame, as it does in smoothingK.
    const frames = dt > 0 ? dt / REFERENCE_FRAME_MS : 1;
    const speed = Math.abs(step) / frames;
    this.smoothedVel += (speed - this.smoothedVel) * smoothingK(dt, SPEED_SMOOTHING);
    const transit = Math.min(TRANSIT_MAX, this.smoothedVel * TRANSIT_GAIN);

    const fromIndex = Math.floor(this.rendered);
    const toIndex = (fromIndex + 1) % count;
    const frac = this.rendered - fromIndex;
    const eased = frac < AT_REST ? 0 : easeInOutQuart(frac);

    return { rendered: this.rendered, transit, fromIndex, toIndex, frac, eased };
  }
}
