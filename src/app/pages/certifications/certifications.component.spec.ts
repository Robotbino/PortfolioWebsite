import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CertificationsComponent } from './certifications.component';
import { CERTIFICATIONS } from './certifications-data';
import { CAMERA_PERSPECTIVE_PX } from '../../core/camera';
import { FramePulseService } from '../../core/frame-pulse.service';
import { MotionSettingsService } from '../../core/motion-settings.service';
import { InViewCallback, InViewportService } from '../../core/in-viewport.service';
import { NavTransitionService } from '../../core/nav-transition.service';
import { ScrollLockService } from '../../core/scroll-lock.service';
import { PageInertService } from '../../core/page-inert.service';
import { smoothingK } from '../../motion.math';
import { easeOutCubic } from './certifications.math';

type Tick = (now: number, dt: number) => void;

/**
 * The preview's motion is written imperatively on the shared tick, which a
 * headless run never advances on its own, so these specs drive the tick by
 * hand and read what it wrote. They pin down the parts the stylesheet depends
 * on: each certificate's own proportions reaching its face, the --turn the
 * sheen and the shadow read, and the spotlight opening at the right shape.
 * They also pin what the spotlight takes from the page while it is open and
 * that all of it is given back, whichever way it closes.
 */
describe('CertificationsComponent', () => {
  let tick: Tick | null;
  let watchers: Map<Element, InViewCallback>;
  /** What the site nav's click would call: any navigation closes the spotlight. */
  let navigate: (() => void) | null;
  let acquireLock: jasmine.Spy;
  let releaseLock: jasmine.Spy;
  let isolatePage: jasmine.Spy;
  let releasePage: jasmine.Spy;

  function build(
    options: { reducedMotion?: boolean } = {},
  ): ComponentFixture<CertificationsComponent> {
    tick = null;
    watchers = new Map();
    navigate = null;
    releaseLock = jasmine.createSpy('releaseLock');
    acquireLock = jasmine.createSpy('acquire').and.returnValue(releaseLock);
    releasePage = jasmine.createSpy('releasePage');
    isolatePage = jasmine.createSpy('isolate').and.returnValue(releasePage);
    TestBed.configureTestingModule({
      imports: [CertificationsComponent],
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
          useValue: {
            reducedMotion: signal(options.reducedMotion ?? false),
            finePointer: signal(true),
            coarsePointer: signal(false),
          },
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
            onNavigate: (fn: () => void) => {
              navigate = fn;
              return () => {
                if (navigate === fn) {
                  navigate = null;
                }
              };
            },
          },
        },
        { provide: ScrollLockService, useValue: { acquire: acquireLock } },
        { provide: PageInertService, useValue: { isolate: isolatePage } },
      ],
    });
    const fixture = TestBed.createComponent(CertificationsComponent);
    fixture.detectChanges();
    return fixture;
  }

  /** The section comes within reach of the viewport: the preview stacks mount. */
  function arm(fixture: ComponentFixture<CertificationsComponent>): void {
    const onChange = watchers.get(fixture.nativeElement);
    expect(onChange).toBeDefined();
    onChange!(true);
    fixture.detectChanges();
  }

  it('fits each certificate in the preview to its own proportions, out of the a11y tree', () => {
    const f = build();
    const host = f.nativeElement as HTMLElement;
    arm(f);

    const faces = Array.from(host.querySelectorAll<HTMLElement>('.certs-preview-face'));
    const shadows = Array.from(host.querySelectorAll<HTMLElement>('.certs-preview-shadow'));
    expect(faces.length).toBe(CERTIFICATIONS.length);
    expect(shadows.length).toBe(CERTIFICATIONS.length);
    CERTIFICATIONS.forEach((cert, i) => {
      const ratio = cert.width / cert.height;
      expect(Number(faces[i].style.getPropertyValue('--cert-ratio'))).toBeCloseTo(ratio, 6);
      expect(Number(shadows[i].style.getPropertyValue('--cert-ratio'))).toBeCloseTo(ratio, 6);
      expect(faces[i].querySelector('img')?.getAttribute('alt')).toBe('');
    });
    expect(host.querySelector('.certs-preview')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('mounts no preview under reduced motion, where it can never show', () => {
    const f = build({ reducedMotion: true });
    const host = f.nativeElement as HTMLElement;
    arm(f);

    expect(host.querySelectorAll('.certs-preview-face').length).toBe(0);
    expect(host.querySelectorAll('.certs-preview-shadow').length).toBe(0);
  });

  describe('the preview turn', () => {
    /**
     * Opens the preview on the first row and aims the tether `targetX` px from
     * where it appeared. The target is set past the tether's viewport clamp,
     * so the first frames are a fling of a known size whatever the width of
     * the test window.
     */
    function openPreview(targetX: number): { tilt: HTMLElement; turnWrites: () => number } {
      const f = build();
      const host = f.nativeElement as HTMLElement;
      const tilt = host.querySelector('.certs-preview-tilt') as HTMLElement;
      const setProperty = spyOn(tilt.style, 'setProperty').and.callThrough();
      f.componentInstance.onRowEnter(0);
      (f.componentInstance as unknown as { targetX: number }).targetX = targetX;
      expect(tick).not.toBeNull();
      return {
        tilt,
        turnWrites: () => setProperty.calls.allArgs().filter(([name]) => name === '--turn').length,
      };
    }

    it('turns 14deg at most, through the shared camera, and writes that as --turn 1', () => {
      const { tilt } = openPreview(5000);
      tick!(0, 16);

      expect(tilt.style.getPropertyValue('--turn')).toBe('1.000');
      expect(tilt.style.transform).toContain(`perspective(${CAMERA_PERSPECTIVE_PX}px)`);
      expect(tilt.style.transform).toContain('rotateY(14deg)');
      expect(tilt.style.transform).toContain('rotateZ(4.67deg)');
    });

    it('writes --turn -1 for a fling the other way', () => {
      const { tilt } = openPreview(-5000);
      tick!(0, 16);

      expect(tilt.style.getPropertyValue('--turn')).toBe('-1.000');
      expect(tilt.style.transform).toContain('rotateY(-14deg)');
    });

    it('skips the --turn write while the rounded value holds', () => {
      const { tilt, turnWrites } = openPreview(5000);
      tick!(0, 16);
      expect(turnWrites()).toBe(1);

      // Still pinned at the cap: the transform keeps being written, --turn not.
      tick!(16, 16);
      tick!(32, 16);
      expect(tilt.style.getPropertyValue('--turn')).toBe('1.000');
      expect(turnWrites()).toBe(1);
    });

    it('stays square to the viewer while the pointer is still', () => {
      const { tilt, turnWrites } = openPreview(0);
      tick!(0, 16);
      tick!(16, 16);

      expect(tilt.style.getPropertyValue('--turn')).toBe('0.000');
      expect(turnWrites()).toBe(1);
    });
  });

  it('opens the spotlight at the shape of the certificate it shows', () => {
    const f = build();
    const host = f.nativeElement as HTMLElement;
    const spotlight = host.querySelector('.certs-spotlight') as HTMLElement;
    const frame = host.querySelector('.certs-spotlight-frame') as HTMLElement;
    const cert = CERTIFICATIONS[1];

    host.querySelectorAll<HTMLButtonElement>('.certs-trigger')[1].click();

    expect(Number(spotlight.style.getPropertyValue('--cert-ratio'))).toBeCloseTo(
      cert.width / cert.height,
      6,
    );
    const img = frame.querySelector('.certs-spotlight-face > img') as HTMLImageElement;
    expect(img.getAttribute('alt')).toBe(cert.alt);

    f.destroy();
    expect(document.body.classList.contains('certs-spotlight-open')).toBeFalse();
  });

  it('folds the preview away and lets go of the frame loop when the pointer leaves the list', () => {
    const f = build();
    const host = f.nativeElement as HTMLElement;
    const preview = host.querySelector('.certs-preview') as HTMLElement;
    const settle = 60_000;

    f.componentInstance.onRowEnter(2);
    tick!(0, settle);
    expect(f.componentInstance.activeIndex()).toBe(2);
    expect(preview.classList.contains('is-on')).toBeTrue();
    expect(preview.style.opacity).toBe('1');

    f.componentInstance.onListLeave();
    expect(f.componentInstance.activeIndex()).toBe(-1);
    tick!(settle, settle);

    expect(preview.classList.contains('is-on')).toBeFalse();
    expect(preview.style.opacity).toBe('0');
    expect((host.querySelector('.certs-preview-mask') as HTMLElement).style.transform).toBe(
      'scaleY(1)',
    );
    expect(tick).toBeNull();
  });

  it('shows the preview for a row that takes keyboard focus', () => {
    const f = build();
    const host = f.nativeElement as HTMLElement;

    host.querySelectorAll<HTMLButtonElement>('.certs-trigger')[3].focus();

    expect(f.componentInstance.activeIndex()).toBe(3);
    expect(host.querySelector('.certs-preview')!.classList.contains('is-on')).toBeTrue();
  });

  describe('the spotlight', () => {
    /** Where the certificate's frame rests in the open dialog. */
    const REST = new DOMRect(100, 50, 600, 400);

    interface Stage {
      fixture: ComponentFixture<CertificationsComponent>;
      host: HTMLElement;
      root: HTMLElement;
      frame: HTMLElement;
      triggers: HTMLButtonElement[];
      verify: HTMLAnchorElement;
      closeButton: HTMLButtonElement;
    }

    function stage(): Stage {
      const fixture = build();
      const host = fixture.nativeElement as HTMLElement;
      const frame = host.querySelector('.certs-spotlight-frame') as HTMLElement;
      spyOn(frame, 'getBoundingClientRect').and.returnValue(REST);
      const triggers = Array.from(host.querySelectorAll<HTMLButtonElement>('.certs-trigger'));
      // The row thumbnail is the touch layout's; whether this browser lays it
      // out is not what these specs are about, so each one says.
      triggers.forEach((trigger) => showThumbnail(trigger, null));
      return {
        fixture,
        host,
        root: host.querySelector('.certs-spotlight') as HTMLElement,
        frame,
        triggers,
        verify: host.querySelector('.certs-spotlight-verify') as HTMLAnchorElement,
        closeButton: host.querySelector('.certs-spotlight-close') as HTMLButtonElement,
      };
    }

    /** Lay the row's thumbnail out at `rect`, or (null) leave it out of the layout. */
    function showThumbnail(trigger: HTMLElement, rect: DOMRect | null): void {
      const thumbnail = trigger.querySelector('.certs-thumb') as HTMLElement;
      Object.defineProperty(thumbnail, 'offsetParent', {
        configurable: true,
        value: rect ? trigger : null,
      });
      if (rect) {
        spyOn(thumbnail, 'getBoundingClientRect').and.returnValue(rect);
      }
    }

    /**
     * The pose the frame is placed in before it is let go to grow to rest. It
     * is set and cleared within one task, so it only ever exists in the record
     * of what was written to the element.
     */
    function startPoseDuring(frame: HTMLElement, act: () => void) {
      const observer = new MutationObserver(() => undefined);
      observer.observe(frame, {
        attributes: true,
        attributeFilter: ['style'],
        attributeOldValue: true,
      });
      act();
      const written = observer
        .takeRecords()
        .map((record) => record.oldValue ?? '')
        .filter((style) => style.includes('translate3d('));
      observer.disconnect();
      // The pose as it stood when the browser was made to commit it: the last
      // state that still had the transition switched off.
      const held = written.filter((style) => /transition:\s*none/.test(style));
      const posed = held[held.length - 1] ?? written[written.length - 1] ?? '';
      const numbers = (name: string): number[] =>
        (new RegExp(name + '\\(([^)]*)\\)').exec(posed)?.[1] ?? '')
          .split(',')
          .map((part) => parseFloat(part));
      const [tx, ty] = numbers('translate3d');
      const [sx, sy = sx] = numbers('scale');
      return {
        tx,
        ty,
        sx,
        sy,
        turn: numbers('rotateY')[0],
        roll: numbers('rotateZ')[0],
        lens: numbers('perspective')[0],
        heldStill: held.length > 0,
        invisible: /opacity:\s*0\b/.test(posed),
      };
    }

    beforeEach(() => jasmine.clock().install());
    afterEach(() => jasmine.clock().uninstall());

    it('fills the dialog from the certificate and takes hold of the page', () => {
      const { root, triggers, verify, closeButton, host } = stage();
      const cert = CERTIFICATIONS[1];

      triggers[1].click();

      expect(root.classList.contains('is-open')).toBeTrue();
      expect(root.getAttribute('aria-hidden')).toBe('false');
      expect(root.getAttribute('aria-label')).toBe(cert.title);
      expect(host.querySelector('.certs-spotlight-title')!.textContent).toBe(cert.title);
      expect(host.querySelector('.certs-spotlight-meta')!.textContent).toBe(cert.issuer);
      expect(verify.getAttribute('href')).toBe(cert.href);
      expect(verify.getAttribute('aria-label')).toBe(
        `Verify ${cert.title} certificate (opens in new tab)`,
      );
      expect(document.body.classList.contains('certs-spotlight-open')).toBeTrue();
      expect(acquireLock).toHaveBeenCalledTimes(1);
      expect(isolatePage).toHaveBeenCalledOnceWith(root);
      expect(document.activeElement).toBe(closeButton);
    });

    it('grows the certificate out of the centre when there is nothing on screen to grow from', () => {
      const { frame, triggers } = stage();

      const pose = startPoseDuring(frame, () => triggers[0].click());

      expect(pose.tx).toBe(0);
      expect(pose.ty).toBe(0);
      expect(pose.sx).toBeCloseTo(0.94, 4);
      expect(pose.sy).toBeCloseTo(0.94, 4);
      expect(pose.turn).toBe(0);
      expect(pose.invisible).toBeTrue();
      expect(pose.heldStill).toBeTrue();
      // Let go: nothing inline is left to fight the stylesheet's transition.
      expect(frame.style.transform).toBe('');
      expect(frame.style.opacity).toBe('');
      expect(frame.style.transition).toBe('');
    });

    it('grows it out of the row’s thumbnail where that is showing', () => {
      const { frame, triggers } = stage();
      showThumbnail(triggers[0], new DOMRect(20, 300, 72, 48));

      const pose = startPoseDuring(frame, () => triggers[0].click());

      // Centre to centre, and the thumbnail's size over the frame's.
      expect(pose.tx).toBeCloseTo(56 - 400, 2);
      expect(pose.ty).toBeCloseTo(324 - 250, 2);
      expect(pose.sx).toBeCloseTo(72 / 600, 4);
      expect(pose.sy).toBeCloseTo(48 / 400, 4);
      expect(pose.invisible).toBeFalse();
    });

    it('grows it out of the cursor preview, at the size and turn the preview was showing', () => {
      const { fixture, frame, triggers, host } = stage();
      const tilt = host.querySelector('.certs-preview-tilt') as HTMLElement;
      Object.defineProperty(tilt, 'offsetWidth', { configurable: true, value: 480 });
      Object.defineProperty(tilt, 'offsetHeight', { configurable: true, value: 320 });
      // One frame of a fling to the right: the preview has moved part of the
      // way, is turned to its limit and has only begun to open.
      const frameMs = 16;
      fixture.componentInstance.onRowEnter(0);
      (fixture.componentInstance as unknown as { targetX: number }).targetX = 5000;
      tick!(0, frameMs);
      const previewX = 5000 * smoothingK(frameMs, 0.16);
      const previewSize = 0.9 + 0.1 * easeOutCubic(smoothingK(frameMs, 0.14));

      const pose = startPoseDuring(frame, () => triggers[0].click());

      expect(pose.tx).toBeCloseTo(previewX - 400, 2);
      expect(pose.ty).toBeCloseTo(0 - 250, 2);
      expect(pose.sx).toBeCloseTo((480 * previewSize) / 600, 4);
      expect(pose.sy).toBeCloseTo((320 * previewSize) / 400, 4);
      expect(pose.turn).toBe(14);
      expect(pose.roll).toBeCloseTo(4.67, 2);
      expect(pose.lens).toBe(CAMERA_PERSPECTIVE_PX);
      expect(pose.invisible).toBeFalse();
      // The preview it grew from is dismissed.
      expect(fixture.componentInstance.activeIndex()).toBe(-1);
    });

    it('gives the page back when closed, then clears up after the fade', () => {
      const { root, frame, triggers, closeButton } = stage();
      triggers[2].click();

      closeButton.click();

      expect(root.classList.contains('is-open')).toBeFalse();
      expect(root.classList.contains('is-closing')).toBeTrue();
      expect(root.getAttribute('aria-hidden')).toBe('true');
      expect(document.body.classList.contains('certs-spotlight-open')).toBeFalse();
      expect(releaseLock).toHaveBeenCalledTimes(1);
      expect(releasePage).toHaveBeenCalledTimes(1);
      expect(frame.style.transform).toBe('scale(0.97)');
      expect(frame.style.opacity).toBe('0');

      // The fade the stylesheet runs is 320ms; nothing is cleared before it ends.
      jasmine.clock().tick(319);
      expect(root.classList.contains('is-closing')).toBeTrue();
      jasmine.clock().tick(1);
      expect(root.classList.contains('is-closing')).toBeFalse();
      expect(frame.style.transform).toBe('');
      expect(frame.style.opacity).toBe('');
    });

    it('puts focus back on the row it was opened from, without calling the preview up again', () => {
      const { host, triggers, closeButton } = stage();
      triggers[2].click();

      closeButton.click();

      expect(document.activeElement).toBe(triggers[2]);
      expect(host.querySelector('.certs-preview')!.classList.contains('is-on')).toBeFalse();
      expect(tick).toBeNull();

      // Only that one returning focus is ignored.
      triggers[2].blur();
      triggers[2].focus();
      expect(host.querySelector('.certs-preview')!.classList.contains('is-on')).toBeTrue();
    });

    it('closes on the scrim and on Escape from anywhere on the page', () => {
      const { host, root, triggers } = stage();

      triggers[0].click();
      (host.querySelector('.certs-spotlight-scrim') as HTMLElement).click();
      expect(root.classList.contains('is-open')).toBeFalse();

      triggers[0].click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(root.classList.contains('is-open')).toBeFalse();
      expect(releaseLock).toHaveBeenCalledTimes(2);
      expect(releasePage).toHaveBeenCalledTimes(2);
    });

    it('listens for Escape on the document only while it is open', () => {
      const { triggers, closeButton } = stage();
      const listen = spyOn(document, 'addEventListener').and.callThrough();
      const unlisten = spyOn(document, 'removeEventListener').and.callThrough();
      const keydownHandlers = (spy: jasmine.Spy) =>
        spy.calls
          .allArgs()
          .filter(([type]) => type === 'keydown')
          .map(([, handler]) => handler);

      triggers[0].click();
      const [onEscape] = keydownHandlers(listen);
      expect(onEscape).toBeDefined();
      expect(keydownHandlers(unlisten)).not.toContain(onEscape);

      closeButton.click();
      expect(keydownHandlers(unlisten)).toContain(onEscape);
    });

    it('keeps Tab between its two controls', () => {
      const { triggers, verify, closeButton } = stage();
      triggers[0].click();
      const tab = (from: HTMLElement, shiftKey: boolean): KeyboardEvent => {
        const event = new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey,
          bubbles: true,
          cancelable: true,
        });
        from.dispatchEvent(event);
        return event;
      };

      // Forward off the last control wraps to the first, and back again.
      expect(tab(closeButton, false).defaultPrevented).toBeTrue();
      expect(document.activeElement).toBe(verify);
      expect(tab(verify, true).defaultPrevented).toBeTrue();
      expect(document.activeElement).toBe(closeButton);

      // Between the two, the browser's own Tab is left alone.
      expect(tab(closeButton, true).defaultPrevented).toBeFalse();
    });

    it('closes when the visitor navigates away, leaving focus with the navigation', () => {
      const { root, triggers } = stage();
      triggers[1].click();

      expect(navigate).not.toBeNull();
      navigate!();

      expect(root.classList.contains('is-open')).toBeFalse();
      expect(releaseLock).toHaveBeenCalledTimes(1);
      expect(document.activeElement).not.toBe(triggers[1]);
    });

    it('opens again cleanly while the last close is still fading', () => {
      const { root, frame, triggers, closeButton } = stage();
      triggers[0].click();
      closeButton.click();
      jasmine.clock().tick(100);

      triggers[1].click();

      expect(root.classList.contains('is-open')).toBeTrue();
      expect(root.classList.contains('is-closing')).toBeFalse();
      // The first close's clean-up never runs against the reopened dialog.
      frame.style.opacity = '0.5';
      jasmine.clock().tick(400);
      expect(frame.style.opacity).toBe('0.5');
      expect(root.classList.contains('is-open')).toBeTrue();
    });

    it('gives the page back if it is destroyed while open', () => {
      const { fixture, triggers } = stage();
      triggers[0].click();

      fixture.destroy();

      expect(document.body.classList.contains('certs-spotlight-open')).toBeFalse();
      expect(releaseLock).toHaveBeenCalledTimes(1);
      expect(releasePage).toHaveBeenCalledTimes(1);
      expect(navigate).toBeNull();
      // Escape no longer reaches a component that is gone.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(releaseLock).toHaveBeenCalledTimes(1);
    });
  });
});
