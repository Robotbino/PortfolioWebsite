import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ConstellationComponent } from './constellation.component';
import { order } from './constellation.figures';
import { Constellation } from './constellation.model';
import { FramePulseService } from '../core/frame-pulse.service';
import { HeroParallaxService } from '../core/hero-parallax.service';
import { MotionSettingsService } from '../core/motion-settings.service';
import { ScrollLoopService } from '../scroll-loop.service';

type Tick = (now: number, dt: number) => void;

/** One frame on a 60Hz display, in milliseconds. */
const FRAME = 1000 / 60;

/**
 * The SVG drawing is what a visitor gets when WebGL is unavailable, and it is
 * written attribute by attribute on the shared tick. These specs drive that
 * tick by hand and read the SVG: where each star is put, which lines are
 * drawn and how strongly, and that a still picture is not rewritten.
 */
describe('ConstellationComponent', () => {
  let tick: Tick | null;
  let position: number;
  let reducedMotion: WritableSignal<boolean>;
  let parallaxHolds: number;

  beforeEach(() => {
    tick = null;
    position = 0;
    reducedMotion = signal(false);
    parallaxHolds = 0;
  });

  function build(options: { resume?: boolean } = {}): ComponentFixture<ConstellationComponent> {
    TestBed.configureTestingModule({
      imports: [ConstellationComponent],
      providers: [
        {
          provide: ScrollLoopService,
          useValue: { position: () => position, cycleLength: order.length },
        },
        {
          provide: FramePulseService,
          useValue: {
            onTick: (fn: Tick) => {
              tick = fn;
              return () => {
                if (tick === fn) {
                  tick = null;
                }
              };
            },
          },
        },
        {
          provide: MotionSettingsService,
          useValue: { reducedMotion, finePointer: signal(true), coarsePointer: signal(false) },
        },
        {
          provide: HeroParallaxService,
          useValue: {
            attach: () => {
              parallaxHolds++;
              return () => parallaxHolds--;
            },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ConstellationComponent);
    if (options.resume) {
      fixture.componentRef.setInput('resume', true);
    }
    fixture.detectChanges();
    return fixture;
  }

  const hostOf = (fixture: ComponentFixture<ConstellationComponent>) =>
    fixture.nativeElement as HTMLElement;
  const starsOf = (host: HTMLElement) => Array.from(host.querySelectorAll<SVGGElement>('g.star'));
  /** The outgoing figure's lines (layer 0) or the incoming figure's (layer 1). */
  const linesOf = (host: HTMLElement, layer: 0 | 1) =>
    Array.from(host.querySelectorAll('g.links')[layer].querySelectorAll<SVGLineElement>('line'));
  const placed = (x: number, y: number, scale = '1.000') =>
    `translate(${x.toFixed(2)},${y.toFixed(2)}) scale(${scale})`;
  const strengthOf = (host: HTMLElement) => host.style.getPropertyValue('--figure-opacity');

  /** Every star sits exactly on `figure`, with no drift. */
  function expectStillFigure(host: HTMLElement, figure: Constellation): void {
    starsOf(host).forEach((star, i) => {
      expect(star.getAttribute('transform')).toBe(placed(figure.stars[i].x, figure.stars[i].y));
    });
  }

  describe('under reduced motion', () => {
    beforeEach(() => reducedMotion.set(true));

    it('draws Home’s figure still, with its own lines and no others', () => {
      const host = hostOf(build());
      const home = order[0];

      expectStillFigure(host, home);
      const outgoing = linesOf(host, 0);
      home.links.forEach(({ a, b }, slot) => {
        expect(outgoing[slot].getAttribute('x1')).toBe(home.stars[a].x.toFixed(2));
        expect(outgoing[slot].getAttribute('y1')).toBe(home.stars[a].y.toFixed(2));
        expect(outgoing[slot].getAttribute('x2')).toBe(home.stars[b].x.toFixed(2));
        expect(outgoing[slot].getAttribute('y2')).toBe(home.stars[b].y.toFixed(2));
        expect(Number(outgoing[slot].style.opacity)).toBe(1);
      });
      // Slots this figure has no line for, and the whole incoming layer.
      outgoing.slice(home.links.length).forEach((line) => expect(line.style.opacity).toBe('0'));
      linesOf(host, 1).forEach((line) => expect(Number(line.style.opacity)).toBe(0));
      expect(strengthOf(host)).toBe('1.000');
    });

    it('follows the scroll one whole figure at a time, quieter away from Home', () => {
      const host = hostOf(build());

      position = 2;
      tick!(0, 16);

      expectStillFigure(host, order[2]);
      expect(strengthOf(host)).toBe('0.550');
    });

    it('rewrites nothing while the figure holds', () => {
      const host = hostOf(build());
      const star = starsOf(host)[0];
      const setAttribute = spyOn(star, 'setAttribute').and.callThrough();

      tick!(0, 16);
      tick!(16, 16);
      expect(setAttribute).not.toHaveBeenCalled();

      position = 1;
      tick!(32, 16);
      expect(setAttribute).toHaveBeenCalled();
    });
  });

  it('lets each star drift on its own slow orbit around its place', () => {
    const host = hostOf(build());
    const home = order[0];
    const seconds = 2;

    tick!(seconds * 1000, 16);

    // Half a radian a second across, four fifths of that up and down.
    starsOf(host).forEach((star, i) => {
      const s = home.stars[i];
      expect(star.getAttribute('transform')).toBe(
        placed(
          s.x + s.amp * Math.sin(seconds * 0.5 + s.phx),
          s.y + s.amp * Math.cos(seconds * 0.4 + s.phy),
        ),
      );
    });
  });

  it('draws the stars a little smaller, and cross-fades the lines, while a morph is moving', () => {
    const host = hostOf(build());

    // One 60Hz frame toward the next figure: 6% of the way, at a transit of 0.072.
    position = 0.5;
    tick!(0, FRAME);

    starsOf(host).forEach((star) => {
      expect(star.getAttribute('transform')).toMatch(/ scale\(0\.987\)$/);
    });
    // Both layers dim by half the transit; the outgoing one has 94% of what is left.
    expect(Number(linesOf(host, 0)[0].style.opacity)).toBeCloseTo(0.906, 3);
    expect(Number(linesOf(host, 1)[0].style.opacity)).toBeCloseTo(0.058, 3);
  });

  describe('a tenth of a second after the scroll moves on a destination', () => {
    const cadences: [hz: number, frames: number][] = [
      [30, 3],
      [60, 6],
      [120, 12],
    ];

    for (const [hz, frames] of cadences) {
      it(`is as far into the morph at ${hz}Hz as at any other rate`, () => {
        const host = hostOf(build());
        const dt = 1000 / hz;

        position = 1;
        for (let i = 1; i <= frames; i++) {
          tick!(i * dt, dt);
        }

        // 1 − 0.88⁶ of the way, 53.6%, which the easing curve draws as 62.8%
        // of the way from Home's full strength to 0.55.
        expect(strengthOf(host)).toBe('0.717');
      });
    }
  });

  it('starts on the reader’s figure when it takes over from the WebGL map', () => {
    position = 3;
    const host = hostOf(build({ resume: true }));

    tick!(0, 16);

    expect(host.classList.contains('resume')).toBeTrue();
    const figure = order[3];
    starsOf(host).forEach((star, i) => {
      const s = figure.stars[i];
      expect(star.getAttribute('transform')).toBe(
        placed(s.x + s.amp * Math.sin(s.phx), s.y + s.amp * Math.cos(s.phy)),
      );
    });
    expect(strengthOf(host)).toBe('0.550');
  });

  it('lets go of the frame loop and the parallax on destroy', () => {
    const fixture = build();
    expect(tick).not.toBeNull();
    expect(parallaxHolds).toBe(1);

    fixture.destroy();

    expect(tick).toBeNull();
    expect(parallaxHolds).toBe(0);
  });
});
