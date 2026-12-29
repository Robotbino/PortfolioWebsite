import { MorphDriver, MorphFrame, OPACITY_AWAY_FROM_HOME, figureOpacity } from './morph-driver';

/** One frame on a 60Hz display, in milliseconds: the rate the driver's shares are stated for. */
const FRAME = 1000 / 60;

describe('MorphDriver', () => {
  let driver: MorphDriver;

  beforeEach(() => {
    driver = new MorphDriver();
  });

  describe('reduce-motion', () => {
    it('snaps to the target with no inertia', () => {
      const frame = driver.advance(2, 4, true, FRAME);
      expect(frame.rendered).toBe(2);
      expect(frame.fromIndex).toBe(2);
      expect(frame.toIndex).toBe(2);
      expect(frame.frac).toBe(0);
      expect(frame.eased).toBe(0);
      expect(frame.transit).toBe(0);
    });

    it('wraps the target into [0, count)', () => {
      const frame = driver.advance(5, 4, true, FRAME);
      expect(frame.rendered).toBe(1);
      expect(frame.fromIndex).toBe(1);
    });
  });

  describe('inertia', () => {
    it('eases toward the target rather than jumping', () => {
      // From 0 to target 1, shortest path is forward — rendered should move
      // toward 1 but not reach it in one frame.
      const frame = driver.advance(1, 4, false, FRAME);
      expect(frame.rendered).toBeGreaterThan(0);
      expect(frame.rendered).toBeLessThan(1);
    });

    it('converges on the target over many frames', () => {
      for (let i = 0; i < 200; i++) {
        driver.advance(2, 4, false, FRAME);
      }
      const frame = driver.advance(2, 4, false, FRAME);
      expect(frame.rendered).toBeCloseTo(2, 2);
    });
  });

  describe('shortest path across the loop seam', () => {
    it('goes forward from near-count to 0 via the short path', () => {
      // Seed the driver near the end of the loop.
      for (let i = 0; i < 200; i++) {
        driver.advance(3.9, 4, false, FRAME);
      }
      // Now target wraps to 0 — the short path is forward (3.9 → 0),
      // not backward (3.9 → 3 → 2 → 1 → 0).
      const frame = driver.advance(0.1, 4, false, FRAME);
      // rendered should have moved past 3.9 toward 4/0, not dropped toward 0.
      expect(frame.rendered).toBeGreaterThan(3.5);
    });
  });

  describe('transit (settle factor)', () => {
    it('is zero at rest', () => {
      for (let i = 0; i < 200; i++) {
        driver.advance(1, 4, false, FRAME);
      }
      const frame = driver.advance(1, 4, false, FRAME);
      expect(frame.transit).toBeCloseTo(0, 2);
    });

    it('rises during fast scrolling', () => {
      driver.advance(0, 4, false, FRAME);
      const frame = driver.advance(3, 4, false, FRAME);
      expect(frame.transit).toBeGreaterThan(0);
    });

    it('is capped at 0.75', () => {
      // Huge jump to max out transit.
      driver.advance(0, 100, false, FRAME);
      const frame = driver.advance(50, 100, false, FRAME);
      expect(frame.transit).toBeLessThanOrEqual(0.75);
    });
  });

  describe('figure selection and easing', () => {
    it('selects correct from/to indices', () => {
      for (let i = 0; i < 200; i++) {
        driver.advance(1.5, 4, false, FRAME);
      }
      const frame = driver.advance(1.5, 4, false, FRAME);
      expect(frame.fromIndex).toBe(1);
      expect(frame.toIndex).toBe(2);
    });

    it('wraps toIndex at the cycle boundary', () => {
      for (let i = 0; i < 200; i++) {
        driver.advance(3.5, 4, false, FRAME);
      }
      const frame = driver.advance(3.5, 4, false, FRAME);
      expect(frame.fromIndex).toBe(3);
      expect(frame.toIndex).toBe(0);
    });

    it('applies easeInOutQuart to the fraction', () => {
      // Drive to a known midpoint where frac ≈ 0.5.
      for (let i = 0; i < 400; i++) {
        driver.advance(1.5, 4, false, FRAME);
      }
      const frame = driver.advance(1.5, 4, false, FRAME);
      // easeInOutQuart(0.5) = 0.5, but at any frac the eased value should
      // differ from the raw frac (unless frac is exactly 0 or 0.5).
      expect(frame.eased).toBeGreaterThanOrEqual(0);
      expect(frame.eased).toBeLessThanOrEqual(1);
    });

    it('eases on a quartic in-out curve: slow away, fast through the middle, slow home', () => {
      const easedAt = (frac: number): number => {
        const placed = new MorphDriver();
        // The reduced-motion path puts the driver exactly where asked; a normal
        // step with nothing left to close then reads the curve at that point.
        placed.advance(1 + frac, 4, true, FRAME);
        return placed.advance(1 + frac, 4, false, FRAME).eased;
      };

      expect(easedAt(0.25)).toBeCloseTo(0.03125, 10);
      expect(easedAt(0.5)).toBeCloseTo(0.5, 10);
      expect(easedAt(0.75)).toBeCloseTo(0.96875, 10);
    });

    it('closes 12% of the remaining distance in a 60Hz frame and reports that speed as transit', () => {
      const frame = driver.advance(0.5, 4, false, FRAME);

      expect(frame.rendered).toBeCloseTo(0.06, 10);
      expect(frame.frac).toBeCloseTo(0.06, 10);
      // A fifth of the step feeds the smoothed speed, and transit is six times that.
      expect(frame.transit).toBeCloseTo(0.072, 10);
    });

    it('returns eased = 0 when frac is negligible', () => {
      for (let i = 0; i < 400; i++) {
        driver.advance(2, 4, false, FRAME);
      }
      const frame = driver.advance(2, 4, false, FRAME);
      expect(frame.eased).toBe(0);
    });
  });
});

describe('MorphDriver at any refresh rate', () => {
  const RATES = [30, 60, 120, 144, 240];

  /**
   * Run a display at `hz` for `ms`, handing the driver the scroll position at
   * each frame's time, and return the last frame. `ms` is chosen to be a whole
   * number of frames at every rate, so each run ends at the same moment.
   */
  function run(hz: number, ms: number, targetAt: (t: number) => number): MorphFrame {
    const morph = new MorphDriver();
    const dt = 1000 / hz;
    let frame!: MorphFrame;
    for (let i = 1; i <= Math.round(ms / dt); i++) {
      frame = morph.advance(targetAt(i * dt), 5, false, dt);
    }
    return frame;
  }

  /** A nav jump: the scroll is one destination on from the first frame. */
  const jump = () => 1;
  /** A steady scroll of one destination a second. */
  const scroll = (t: number) => t / 1000;

  it('covers the same ground in the same time after a jump', () => {
    // Half a second is thirty 60Hz frames, each leaving 88% of the distance.
    const expected = 1 - Math.pow(0.88, 30);
    for (const hz of RATES) {
      expect(run(hz, 500, jump).rendered)
        .withContext(`${hz}Hz`)
        .toBeCloseTo(expected, 10);
    }
  });

  it('is as far through a jump after 100ms at 120Hz as at 60Hz, not twice as far', () => {
    const at60 = new MorphDriver();
    const at120 = new MorphDriver();
    let slow!: MorphFrame;
    let fast!: MorphFrame;
    for (let i = 0; i < 6; i++) {
      slow = at60.advance(1, 5, false, FRAME);
    }
    for (let i = 0; i < 12; i++) {
      fast = at120.advance(1, 5, false, FRAME / 2);
    }
    expect(fast.rendered).toBeCloseTo(slow.rendered, 10);
    expect(fast.rendered).toBeCloseTo(1 - Math.pow(0.88, 6), 10);
  });

  it('shrinks and dims the figure as much for the same jump', () => {
    const reference = run(60, 500, jump).transit;
    for (const hz of RATES) {
      expect(Math.abs(run(hz, 500, jump).transit - reference))
        .withContext(`${hz}Hz`)
        .toBeLessThan(0.005);
    }
  });

  it('reports the same speed for the same steady scroll', () => {
    // A destination a second is a sixtieth of one per 60Hz frame, times the gain of six.
    for (const hz of RATES) {
      expect(run(hz, 2000, scroll).transit)
        .withContext(`${hz}Hz`)
        .toBeCloseTo(0.1, 3);
    }
  });

  it('trails a steady scroll by about the same distance', () => {
    const reference = 2 - run(60, 2000, scroll).rendered;
    for (const hz of RATES) {
      expect(Math.abs(2 - run(hz, 2000, scroll).rendered - reference))
        .withContext(`${hz}Hz`)
        .toBeLessThan(0.01);
    }
  });

  it('lands one long frame where the short frames it stands for would have', () => {
    const long = new MorphDriver();
    const short = new MorphDriver();
    const dropped = long.advance(1, 5, false, FRAME * 3);
    short.advance(1, 5, false, FRAME);
    short.advance(1, 5, false, FRAME);
    const kept = short.advance(1, 5, false, FRAME);

    expect(dropped.rendered).toBeCloseTo(kept.rendered, 10);
  });

  it('counts a call with no time since the last as one 60Hz frame', () => {
    const frame = new MorphDriver().advance(0.5, 4, false, 0);

    expect(frame.rendered).toBeCloseTo(0.06, 10);
    expect(frame.transit).toBeCloseTo(0.072, 10);
  });
});

describe('figureOpacity', () => {
  const away = OPACITY_AWAY_FROM_HOME;

  it('is full at Home', () => {
    expect(figureOpacity({ fromIndex: 0, toIndex: 1, eased: 0 })).toBe(1);
  });

  it('is quieter at every other destination, and between two of them', () => {
    expect(figureOpacity({ fromIndex: 1, toIndex: 2, eased: 0 })).toBe(away);
    expect(figureOpacity({ fromIndex: 2, toIndex: 3, eased: 0.6 })).toBe(away);
  });

  it('dims with the morph on the way out of Home', () => {
    expect(figureOpacity({ fromIndex: 0, toIndex: 1, eased: 0.5 })).toBeCloseTo((1 + away) / 2, 6);
    expect(figureOpacity({ fromIndex: 0, toIndex: 1, eased: 1 })).toBeCloseTo(away, 6);
  });

  it('brightens again as the loop comes back round to Home', () => {
    expect(figureOpacity({ fromIndex: 4, toIndex: 0, eased: 0 })).toBe(away);
    expect(figureOpacity({ fromIndex: 4, toIndex: 0, eased: 0.5 })).toBeCloseTo((1 + away) / 2, 6);
    expect(figureOpacity({ fromIndex: 4, toIndex: 0, eased: 1 })).toBe(1);
  });

  it('follows the snapped figure under reduced motion', () => {
    const driver = new MorphDriver();
    expect(figureOpacity(driver.advance(0, 5, true, FRAME))).toBe(1);
    expect(figureOpacity(driver.advance(3, 5, true, FRAME))).toBe(away);
    // Past the last destination's midpoint the snapped figure is Home's again.
    expect(figureOpacity(driver.advance(4.6, 5, true, FRAME))).toBe(1);
  });
});
