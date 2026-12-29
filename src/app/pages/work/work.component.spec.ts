import { CUSTOM_ELEMENTS_SCHEMA, WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WorkComponent } from './work.component';
import { PROJECTS } from './work-data';
import { FramePulseService } from '../../core/frame-pulse.service';
import { InViewCallback, InViewportService } from '../../core/in-viewport.service';
import { MotionSettingsService } from '../../core/motion-settings.service';
import { NavTransitionService } from '../../core/nav-transition.service';

type Tick = (now: number, dt: number) => void;

/** One frame at 60Hz, the rate the showcase's smoothing is tuned at. */
const FRAME = 1000 / 60;
/** Long enough for every ease to land on its target in one step. */
const SETTLE = 60_000;

/**
 * A stage one card wide with room either side, and the cards a fixed step
 * apart: the first card rests centred at the start of the pin and the last at
 * its end, whatever the number of projects.
 */
const STAGE_WIDTH = 1000;
const STAGE_HEIGHT = 640;
const CARD_WIDTH = 600;
const CARD_STEP = 700;
const GUTTER = (STAGE_WIDTH - CARD_WIDTH) / 2;
const LAST = PROJECTS.length - 1;
const TRACK_WIDTH = GUTTER + LAST * CARD_STEP + CARD_WIDTH + GUTTER;
/** How far the track slides, and the scroll distance the pin spends on it. */
const TRAVEL = TRACK_WIDTH - STAGE_WIDTH;
const PIN = Math.round(TRAVEL * 1.2);

/**
 * The showcase is a scroll-driven state machine written imperatively on the
 * shared tick. A headless run has neither layout worth trusting nor a frame
 * loop, so these specs pin the geometry, drive the tick by hand and read what
 * the component wrote: the class that arms the stylesheet, the track's
 * position, and the numbers each card's pose is built from.
 */
describe('WorkComponent', () => {
  let tick: Tick | null;
  let teleport: (() => void) | null;
  let watchers: Map<Element, InViewCallback>;
  let reducedMotion: WritableSignal<boolean>;
  let finePointer: WritableSignal<boolean>;
  let wide: boolean;
  /** Where the top of the pinned region sits in the viewport. */
  let pinTop: number;

  function build(options: { wide?: boolean } = {}): ComponentFixture<WorkComponent> {
    tick = null;
    teleport = null;
    watchers = new Map();
    reducedMotion = signal(false);
    finePointer = signal(true);
    wide = options.wide ?? true;
    pinTop = 0;
    spyOn(window, 'matchMedia').and.callFake(
      (query: string) =>
        ({
          media: query,
          get matches() {
            return wide;
          },
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    TestBed.configureTestingModule({
      imports: [WorkComponent],
      providers: [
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
          useValue: { reducedMotion, finePointer, coarsePointer: signal(false) },
        },
        {
          provide: InViewportService,
          useValue: {
            observe: (target: Element, _options: IntersectionObserverInit, cb: InViewCallback) => {
              watchers.set(target, cb);
              return () => watchers.delete(target);
            },
          },
        },
        {
          provide: NavTransitionService,
          useValue: {
            onTeleport: (fn: () => void) => {
              teleport = fn;
              return () => {
                if (teleport === fn) {
                  teleport = null;
                }
              };
            },
          },
        },
      ],
    });
    // The children draw their own figures and have their own specs; here they
    // are left as unknown elements so only this component's work is on the page.
    TestBed.overrideComponent(WorkComponent, {
      set: { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const fixture = TestBed.createComponent(WorkComponent);
    fixture.detectChanges();
    return fixture;
  }

  const hostOf = (fixture: ComponentFixture<WorkComponent>) => fixture.nativeElement as HTMLElement;
  const viewportOf = (host: HTMLElement) => host.querySelector<HTMLElement>('.projects-viewport')!;
  const stageOf = (host: HTMLElement) => host.querySelector<HTMLElement>('.projects-stage')!;
  const trackOf = (host: HTMLElement) => host.querySelector<HTMLElement>('.projects-container')!;
  const cardsOf = (host: HTMLElement) =>
    Array.from(host.querySelectorAll<HTMLElement>('.project-card'));
  const offsetsOf = (host: HTMLElement) =>
    cardsOf(host).map((card) => Number(card.style.getPropertyValue('--card-offset')));
  /** How far the track has slid, in pixels (negative is leftward). */
  const slideOf = (host: HTMLElement) =>
    Number(/translate3d\((-?[\d.]+)px/.exec(trackOf(host).style.transform)?.[1]);

  /** Pin the layout the showcase measures, then have it measure again. */
  function layOut(host: HTMLElement): void {
    const pin = (el: Element, name: string, value: number) =>
      Object.defineProperty(el, name, { configurable: true, value });
    pin(stageOf(host), 'clientWidth', STAGE_WIDTH);
    pin(stageOf(host), 'offsetHeight', STAGE_HEIGHT);
    pin(trackOf(host), 'scrollWidth', TRACK_WIDTH);
    cardsOf(host).forEach((card, i) => {
      pin(card, 'offsetLeft', GUTTER + i * CARD_STEP);
      pin(card, 'offsetWidth', CARD_WIDTH);
    });
    spyOn(viewportOf(host), 'getBoundingClientRect').and.callFake(
      () => new DOMRect(0, pinTop, STAGE_WIDTH, STAGE_HEIGHT + PIN),
    );
    window.dispatchEvent(new Event('resize'));
  }

  /** Scroll so the pin is `progress` (0…1) of the way through its travel. */
  function scrollPinTo(progress: number): void {
    pinTop = -progress * PIN;
  }

  function armed(): { fixture: ComponentFixture<WorkComponent>; host: HTMLElement } {
    const fixture = build();
    const host = hostOf(fixture);
    layOut(host);
    return { fixture, host };
  }

  it('leaves the cards as a vertical stack on a narrow screen', () => {
    const host = hostOf(build({ wide: false }));

    expect(host.classList.contains('showcase-on')).toBeFalse();
    expect(tick).toBeNull();
    expect(viewportOf(host).style.height).toBe('');
  });

  it('leaves the cards as a vertical stack under reduced motion', () => {
    const fixture = build({ wide: false });
    reducedMotion.set(true);
    wide = true;
    window.dispatchEvent(new Event('resize'));

    expect(hostOf(fixture).classList.contains('showcase-on')).toBeFalse();
    expect(tick).toBeNull();
  });

  it('arms the showcase on a wide screen and gives the pin its scroll distance', () => {
    const { host } = armed();

    expect(host.classList.contains('showcase-on')).toBeTrue();
    expect(tick).not.toBeNull();
    // The stage stays pinned for 1.2x the distance the track has to slide.
    expect(viewportOf(host).style.height).toBe(`${STAGE_HEIGHT + PIN}px`);
  });

  it('eases the track toward the scroll, 12% of the way per 60Hz frame', () => {
    const { host } = armed();
    scrollPinTo(1);

    tick!(0, FRAME);

    expect(slideOf(host)).toBeCloseTo(-TRAVEL * 0.12, 2);
    expect(stageOf(host).style.getPropertyValue('--showcase-progress')).toBe('1.0000');
  });

  it('centres the first card at the start of the pin and the last at its end', () => {
    const { host } = armed();
    const readout = host.querySelector('.showcase-counter-current')!;

    scrollPinTo(0);
    tick!(0, SETTLE);
    expect(offsetsOf(host)).toEqual([0, ...Array(LAST).fill(1)]);
    expect(readout.textContent).toBe('01');

    scrollPinTo(1);
    tick!(0, SETTLE);
    expect(offsetsOf(host)).toEqual([...Array(LAST).fill(-1), 0]);
    expect(readout.textContent).toBe(`0${PROJECTS.length}`);
    expect(slideOf(host)).toBeCloseTo(-TRAVEL, 2);
  });

  it('holds the track still before the pin starts and after it ends', () => {
    const { host } = armed();

    scrollPinTo(-0.5);
    tick!(0, SETTLE);
    expect(stageOf(host).style.getPropertyValue('--showcase-progress')).toBe('0.0000');

    scrollPinTo(1.5);
    tick!(0, SETTLE);
    expect(stageOf(host).style.getPropertyValue('--showcase-progress')).toBe('1.0000');
    expect(slideOf(host)).toBeCloseTo(-TRAVEL, 2);
  });

  it('lands on the exact position after a nav jump, with no catch-up slide', () => {
    const { host } = armed();
    scrollPinTo(1 / LAST);

    expect(teleport).not.toBeNull();
    teleport!();

    expect(slideOf(host)).toBeCloseTo(-CARD_STEP, 2);
    expect(offsetsOf(host).slice(0, 2)).toEqual([-1, 0]);
    expect(host.querySelector('.showcase-counter-current')!.textContent).toBe('02');
  });

  it('writes nothing for a card whose rounded pose has not changed', () => {
    const { host } = armed();
    tick!(0, SETTLE);
    const card = cardsOf(host)[0];
    const setProperty = spyOn(card.style, 'setProperty').and.callThrough();

    tick!(SETTLE, FRAME);
    tick!(SETTLE + FRAME, FRAME);

    expect(setProperty).not.toHaveBeenCalled();
  });

  it('lifts and turns the card under a mouse, and settles it when the mouse leaves', () => {
    const { host } = armed();
    const card = cardsOf(host)[0];
    spyOn(card, 'getBoundingClientRect').and.returnValue(new DOMRect(100, 100, 600, 400));
    const over = (type: string, pointerType: string) =>
      card
        .querySelector('.project-title')!
        .dispatchEvent(
          new PointerEvent(type, { bubbles: true, clientX: 550, clientY: 200, pointerType }),
        );

    over('pointermove', 'mouse');
    tick!(0, SETTLE);
    expect(card.style.getPropertyValue('--card-lift')).toBe('1.000');
    expect(card.style.getPropertyValue('--pointer-x')).toBe('0.500');
    expect(card.style.getPropertyValue('--pointer-y')).toBe('-0.500');

    trackOf(host).dispatchEvent(new PointerEvent('pointerleave'));
    tick!(SETTLE, SETTLE);
    expect(card.style.getPropertyValue('--card-lift')).toBe('0.000');
    expect(card.style.getPropertyValue('--pointer-x')).toBe('0.000');

    // A tap has no hover to follow.
    over('pointerover', 'touch');
    tick!(2 * SETTLE, SETTLE);
    expect(card.style.getPropertyValue('--card-lift')).toBe('0.000');
  });

  it('scrolls an off-frame card into the pin when one of its links takes focus', () => {
    const { host } = armed();
    // A quarter of the way through: the pinned region's top is above the viewport's.
    scrollPinTo(0.25);
    const scrollTo = spyOn(window, 'scrollTo');
    const link = cardsOf(host)[LAST].querySelector('a')!;

    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    // The last card is framed at the end of the pin, the other three quarters on.
    const call = scrollTo.calls.mostRecent().args[0] as unknown as ScrollToOptions;
    expect(call.top).toBe(window.scrollY + 0.75 * PIN);
    expect(call.behavior).toBe('smooth');
  });

  it('does not scroll again for a card that is already framed', () => {
    const { host } = armed();
    scrollPinTo(1);
    const scrollTo = spyOn(window, 'scrollTo');
    const link = cardsOf(host)[LAST].querySelector('a')!;

    link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('takes the showcase down, to the last style, when reduced motion is turned on', () => {
    const { fixture, host } = armed();
    scrollPinTo(0.5);
    tick!(0, SETTLE);

    reducedMotion.set(true);
    fixture.detectChanges();

    expect(host.classList.contains('showcase-on')).toBeFalse();
    expect(tick).toBeNull();
    expect(trackOf(host).style.transform).toBe('');
    expect(viewportOf(host).style.height).toBe('');
    expect(stageOf(host).style.getPropertyValue('--showcase-progress')).toBe('');
    for (const card of cardsOf(host)) {
      for (const name of ['--card-offset', '--card-lift', '--pointer-x', '--pointer-y']) {
        expect(card.style.getPropertyValue(name)).toBe('');
      }
    }

    reducedMotion.set(false);
    fixture.detectChanges();
    expect(host.classList.contains('showcase-on')).toBeTrue();
    expect(tick).not.toBeNull();
  });

  it('takes the showcase down when the window narrows past the breakpoint', () => {
    const { host } = armed();

    wide = false;
    window.dispatchEvent(new Event('resize'));

    expect(host.classList.contains('showcase-on')).toBeFalse();
    expect(tick).toBeNull();
  });

  it('pauses the looping decorations while they are off screen', () => {
    const host = hostOf(build());
    const points = host.querySelector('.role-points')!;
    const hint = host.querySelector('.showcase-hint')!;

    watchers.get(points)!(false);
    watchers.get(hint)!(false);
    expect(points.classList.contains('is-offscreen')).toBeTrue();
    expect(hint.classList.contains('is-offscreen')).toBeTrue();

    watchers.get(points)!(true);
    expect(points.classList.contains('is-offscreen')).toBeFalse();
  });

  it('follows a hovered position line only where there is a mouse to hover with', () => {
    const fixture = build();
    const work = fixture.componentInstance;

    work.pickPosition(1);
    expect(work.picked()).toBe(1);
    work.pickPosition(null);
    expect(work.picked()).toBeNull();

    finePointer.set(false);
    work.pickPosition(1);
    expect(work.picked()).toBeNull();
  });

  it('lights the hovered line, or else the one the figure is touring', () => {
    const work = build().componentInstance;

    work.touring.set(2);
    expect(work.lit()).toBe(2);
    work.pickPosition(0);
    expect(work.lit()).toBe(0);
  });

  it('gives a technology its mark, or a generic glyph where it has none', () => {
    const work = build().componentInstance;

    expect(work.techIcon('Angular')).toBe('angular');
    expect(work.techIcon('Spring Boot')).toBe('leaf');
    expect(work.techIcon('SCSS')).toBe('code');
  });

  it('lets go of the frame loop, the jump listener and its observers on destroy', () => {
    const { fixture, host } = armed();
    expect(watchers.size).toBeGreaterThan(0);

    fixture.destroy();

    expect(tick).toBeNull();
    expect(teleport).toBeNull();
    expect(watchers.size).toBe(0);
    // A resize after the component is gone must not arm anything.
    window.dispatchEvent(new Event('resize'));
    expect(host.classList.contains('showcase-on')).toBeTrue();
    expect(tick).toBeNull();
  });
});
