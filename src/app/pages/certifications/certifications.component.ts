import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  ViewChild,
  signal,
  inject,
} from '@angular/core';
import { FramePulseService } from '../../core/frame-pulse.service';
import { MotionSettingsService } from '../../core/motion-settings.service';
import { InViewportService } from '../../core/in-viewport.service';
import { NavTransitionService } from '../../core/nav-transition.service';
import { ScrollLockService } from '../../core/scroll-lock.service';
import { PageInertService } from '../../core/page-inert.service';
import { CAMERA_PERSPECTIVE_PX } from '../../core/camera';
import { smoothingK } from '../../motion.math';
import { CERTIFICATIONS, Certification } from './certifications-data';
import {
  CentredRect,
  easeOutCubic,
  flipFromCentre,
  maskScales,
  previewPose,
} from './certifications.math';
import { ScrollRevealDirective } from '../../scroll-reveal.directive';

/** Clear space, in CSS pixels, between the pointer and the preview beside it. */
const POINTER_GAP = 24;
/**
 * Per-frame easing at 60Hz (see smoothingK): the preview following its target,
 * the speed its turn is read from, and the shutter opening and closing.
 */
const FOLLOW_EASE = 0.16;
const SPEED_EASE = 0.1;
const OPEN_EASE = 0.14;
const CLOSE_EASE = 0.18;
/**
 * How long a closing spotlight stays in the page before it is cleared up. It
 * has to match the opacity fades on .certs-spotlight-scrim and
 * .certs-spotlight-frame in the stylesheet.
 */
const SPOTLIGHT_CLOSE_MS = 320;

/** Where the opening certificate grows from: a box on screen, or none, and the turn it starts with. */
interface GrowStart {
  box: CentredRect | null;
  turn: number;
  roll: number;
}

/**
 * Certifications — the loop's fifth destination. A typographic ledger (the
 * Experience index idiom) whose rows do two things: hovering a row tethers a
 * live preview of the certificate to the cursor, and clicking opens it full
 * size in the spotlight dialog (which the cursor preview FLIP-morphs into).
 * Each row keeps its Verify link to the issuer's public record.
 *
 * All per-frame motion is transform/opacity written imperatively on the shared
 * FramePulseService tick (outside Angular), so nothing here competes with the
 * WebGL aurora for frame budget; the math lives in certifications.math.ts.
 *
 * Fail-open: without hover + fine pointer (touch) or with reduced motion the
 * cursor tether never arms, and the spotlight (click or tap a row) carries the
 * full certificate instead. Where there is no hover the stylesheet also shows
 * a thumbnail in each row.
 */
@Component({
  selector: 'app-certifications',
  templateUrl: './certifications.component.html',
  styleUrl: './certifications.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ScrollRevealDirective],
})
export class CertificationsComponent implements AfterViewInit, OnDestroy {
  private zone = inject(NgZone);
  private pulse = inject(FramePulseService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private scrollLock = inject(ScrollLockService);
  private pageInert = inject(PageInertService);
  private motion = inject(MotionSettingsService);
  private inView = inject(InViewportService);
  private navTransition = inject(NavTransitionService);

  @ViewChild('preview') private previewRef?: ElementRef<HTMLElement>;
  @ViewChild('tilt') private tiltRef?: ElementRef<HTMLElement>;
  @ViewChild('mask') private maskRef?: ElementRef<HTMLElement>;
  @ViewChild('unmask') private unmaskRef?: ElementRef<HTMLElement>;
  @ViewChild('certList') private listRef?: ElementRef<HTMLElement>;
  @ViewChild('spotlight') private spotlightRef?: ElementRef<HTMLElement>;
  @ViewChild('spotFrame') private spotFrameRef?: ElementRef<HTMLElement>;
  @ViewChild('spotImg') private spotImgRef?: ElementRef<HTMLImageElement>;
  @ViewChild('spotTitle') private spotTitleRef?: ElementRef<HTMLElement>;
  @ViewChild('spotMeta') private spotMetaRef?: ElementRef<HTMLElement>;
  @ViewChild('spotVerify') private spotVerifyRef?: ElementRef<HTMLAnchorElement>;
  @ViewChild('spotClose') private spotCloseRef?: ElementRef<HTMLButtonElement>;

  readonly certifications: readonly Certification[] = CERTIFICATIONS;

  /** Renders the preview <img> stack only once the section approaches the
   *  viewport, so the five certificates never compete with LCP. */
  readonly armed = signal(false);
  readonly activeIndex = signal(-1);

  /**
   * Whether the cursor preview runs at all: a fine pointer that can hover, with
   * motion allowed. Public because the template gates the preview <img> stack on
   * it too — `@media (hover: none) { display: none }` hides the preview but does
   * NOT stop the browser fetching its images, and a touch visitor would download
   * every certificate for a preview that can never show. Assigned in
   * ngAfterViewInit, before the arm observer can fire, so a plain field is
   * enough — no signal needed.
   */
  previewEnabled = false;
  private armRelease?: () => void;
  private tickRelease: (() => void) | null = null;

  // Cursor tether state — targets set by events, rendered values by the tick.
  private targetX = 0;
  private targetY = 0;
  /** Foot of the persistent bar and its scrim in the viewport; -1 until first read. */
  private navBottom = -1;
  private x = 0;
  private y = 0;
  private vx = 0; // smoothed px/ms, drives the tilt
  /** The pose last written to the preview, so the spotlight can open from it. */
  private turn = 0;
  private roll = 0;
  /** The --turn last written to the tilt element, as written. */
  private turnText = '';
  /** The preview's scale: 0.9 with its shutter shut, growing to 1 as it opens. */
  private settle = 0.9;
  private targetOpen = 0;
  private progress = 0;
  private shown = false;

  // Spotlight state — the dialog is driven imperatively (no change detection).
  private spotTimer: number | null = null;
  private lastTrigger: HTMLElement | null = null;
  private suppressNextFocus = false;

  // Held while the spotlight is open; releasing it lets the shared lock go.
  private spotlockRelease: (() => void) | null = null;
  private spotInertRelease: (() => void) | null = null;

  // Nav clicks travel elsewhere — the spotlight must not stay covering the trip.
  private navRelease: (() => void) | null = null;

  /** Body flag styles.css keys off while the spotlight is open: the sticky nav
   *  (which paints above the page's stacking context, spotlight included) stops
   *  intercepting clicks over the dialog and its action cluster yields the
   *  top-right corner to the Close button. */
  private static readonly BODY_OPEN_CLASS = 'certs-spotlight-open';

  ngAfterViewInit(): void {
    const reduce = this.motion.reducedMotion();
    const hoverFine = this.motion.finePointer();
    this.previewEnabled = hoverFine && !reduce;

    // Any navigation away closes the spotlight (releasing its scroll lock) so the
    // journey can't end up hidden behind a stale modal. No focus restore: focus
    // belongs with the navigation, not the ledger row. Unreachable while the nav
    // is hidden by styles.css, but keeps the invariant true for a future
    // programmatic navigateTo().
    this.navRelease = this.navTransition.onNavigate(() =>
      this.closeSpotlight({ restoreFocus: false }),
    );

    // Arm (one-shot) when the section is within half a viewport: the preview
    // images start fetching before the first possible hover, not at page load.
    this.armRelease = this.inView.observe(
      this.host.nativeElement,
      { rootMargin: '50% 0px' },
      (visible) => {
        if (visible) {
          // The seam runs outside Angular; re-enter to write the signal.
          this.zone.run(() => this.armed.set(true));
          this.armRelease?.(); // one-shot
        }
      },
    );

    if (this.previewEnabled) {
      this.zone.runOutsideAngular(() => {
        this.host.nativeElement.addEventListener('pointermove', this.onPointerMove, {
          passive: true,
        });
      });
    }
  }

  onRowEnter(index: number): void {
    if (!this.previewEnabled) {
      return;
    }
    this.showPreview(index);
  }

  /** Keyboard path: pin the preview beside the focused row (no cursor to follow). */
  onRowFocus(index: number, event: FocusEvent): void {
    // Focus restored by a closing spotlight shouldn't instantly re-summon the
    // preview the user just dismissed.
    if (this.suppressNextFocus) {
      this.suppressNextFocus = false;
      return;
    }
    if (!this.previewEnabled) {
      return;
    }
    const row = event.currentTarget as HTMLElement;
    const rect = row.getBoundingClientRect(); // event-time read, never in the tick
    this.setTarget(rect.right, rect.top + rect.height / 2);
    this.showPreview(index);
  }

  onListLeave(): void {
    this.hidePreview();
  }

  onListFocusOut(event: FocusEvent): void {
    const list = this.listRef?.nativeElement;
    if (list && !list.contains(event.relatedTarget as Node | null)) {
      this.hidePreview();
    }
  }

  /**
   * Open the spotlight: fill the dialog, take hold of the page, then let the
   * certificate grow to its resting place from whatever was already showing it
   * (the cursor preview, or the row's thumbnail), so it appears to grow out of
   * the tease instead of popping in. All reads happen here at event time —
   * never in the tick. Not gated by `previewEnabled`: touch and reduced-motion
   * visitors reach the certificate this way.
   */
  openSpotlight(index: number, event: Event): void {
    const root = this.spotlightRef?.nativeElement;
    const frame = this.spotFrameRef?.nativeElement;
    const img = this.spotImgRef?.nativeElement;
    if (!root || !frame || !img) {
      return;
    }
    const trigger = event.currentTarget as HTMLElement;
    this.lastTrigger = trigger;

    // Reopening during a close animation: cancel the pending teardown.
    if (this.spotTimer !== null) {
      clearTimeout(this.spotTimer);
      this.spotTimer = null;
      root.classList.remove('is-closing');
    }

    this.fillSpotlight(root, img, this.certifications[index]);
    const start = this.growStart(trigger);
    this.hidePreview();

    root.classList.add('is-open');
    root.setAttribute('aria-hidden', 'false');
    this.holdPage(root);
    this.growToRest(frame, start);

    this.spotCloseRef?.nativeElement.focus();
  }

  /** Put one certificate into the dialog: its image, proportions, caption and Verify link. */
  private fillSpotlight(root: HTMLElement, img: HTMLImageElement, cert: Certification): void {
    img.src = cert.img;
    img.alt = cert.alt;
    // The face inside the frame takes the certificate's own proportions; the
    // frame keeps its 3:2 box whichever certificate opens, so the measure in
    // growToRest, and the FLIP from the preview's identical box, are
    // unaffected. Set on the dialog, not the frame, so the caption inherits it
    // too and can match the face's width.
    root.style.setProperty('--cert-ratio', String(cert.width / cert.height));
    if (this.spotTitleRef) {
      this.spotTitleRef.nativeElement.textContent = cert.title;
    }
    if (this.spotMetaRef) {
      this.spotMetaRef.nativeElement.textContent = cert.issuer;
    }
    if (this.spotVerifyRef) {
      const verify = this.spotVerifyRef.nativeElement;
      verify.href = cert.href;
      verify.setAttribute('aria-label', 'Verify ' + cert.title + ' certificate (opens in new tab)');
    }
    root.setAttribute('aria-label', cert.title);
  }

  /**
   * What the certificate grows out of: the cursor preview if it is up (its
   * untransformed centre and size, plus the turn it is showing), else the
   * thumbnail in the row that was pressed, flat. With neither on screen there
   * is no box, and growToRest grows it from the centre.
   */
  private growStart(trigger: HTMLElement): GrowStart {
    const tiltEl = this.tiltRef?.nativeElement;
    if (this.shown && tiltEl) {
      return {
        box: {
          cx: this.x,
          cy: this.y,
          w: tiltEl.offsetWidth * this.settle,
          h: tiltEl.offsetHeight * this.settle,
        },
        turn: this.turn,
        roll: this.roll,
      };
    }
    const chip = trigger.querySelector<HTMLElement>('.certs-thumb');
    if (chip && chip.offsetParent !== null) {
      const r = chip.getBoundingClientRect();
      return {
        box: { cx: r.x + r.width / 2, cy: r.y + r.height / 2, w: r.width, h: r.height },
        turn: 0,
        roll: 0,
      };
    }
    return { box: null, turn: 0, roll: 0 };
  }

  /**
   * Everything the open dialog takes from the page behind it: the body flag,
   * the scroll lock, the page's focusability, and Escape from anywhere.
   * releasePage gives all of it back.
   */
  private holdPage(root: HTMLElement): void {
    document.body.classList.add(CertificationsComponent.BODY_OPEN_CLASS);
    this.spotlockRelease = this.scrollLock.acquire();
    // Makes aria-modal true. The Tab wrap in onSpotlightKeydown only fires
    // while focus is already inside the dialog; clicking the (unfocusable)
    // certificate image drops focus to <body>, and without this the next Tab
    // would escape into the page behind.
    this.spotInertRelease = this.pageInert.isolate(root);
    this.zone.runOutsideAngular(() => {
      document.addEventListener('keydown', this.onSpotlightDocKeydown);
    });
  }

  /** Safe to call with nothing held, which is how ngOnDestroy uses it. */
  private releasePage(): void {
    document.body.classList.remove(CertificationsComponent.BODY_OPEN_CLASS);
    document.removeEventListener('keydown', this.onSpotlightDocKeydown);
    this.spotlockRelease?.();
    this.spotlockRelease = null;
    this.spotInertRelease?.();
    this.spotInertRelease = null;
  }

  /**
   * FLIP the frame from `start` to its resting place: measure it at rest, put
   * it on the start box with the transition off, then let go, and the
   * stylesheet's transition carries it back to identity (reduced motion
   * collapses that to an instant cut via the global rule). The statements are
   * order-sensitive: the start pose has to be committed by a layout read
   * before it is cleared, or the browser sees no change to animate.
   */
  private growToRest(frame: HTMLElement, start: GrowStart): void {
    frame.style.transition = 'none';
    frame.style.transform = 'none';
    const dstRect = frame.getBoundingClientRect();
    const dst = { x: dstRect.x, y: dstRect.y, w: dstRect.width, h: dstRect.height };
    const hasSource = !!start.box && start.box.w > 0 && start.box.h > 0;
    const from: CentredRect = hasSource
      ? start.box!
      : // No visible source (e.g. keyboard before any preview): grow from centre.
        { cx: dst.x + dst.w / 2, cy: dst.y + dst.h / 2, w: dst.w * 0.94, h: dst.h * 0.94 };
    const f = flipFromCentre(from, dst);
    // The start pose repeats the preview's own function list, and the resting
    // frame has no transform, so the browser interpolates function by function
    // (the turn unwinds as the frame grows) instead of decomposing a matrix.
    frame.style.transformOrigin = '50% 50%';
    frame.style.transform =
      `translate3d(${f.tx.toFixed(2)}px, ${f.ty.toFixed(2)}px, 0) ` +
      `perspective(${CAMERA_PERSPECTIVE_PX}px) ` +
      `rotateY(${start.turn.toFixed(2)}deg) rotateZ(${start.roll.toFixed(2)}deg) ` +
      `scale(${f.sx.toFixed(4)}, ${f.sy.toFixed(4)})`;
    if (!hasSource) {
      frame.style.opacity = '0';
    }
    void frame.offsetWidth; // commit the start state
    frame.style.transition = '';
    frame.style.transform = '';
    frame.style.opacity = '';
  }

  closeSpotlight(options: { restoreFocus?: boolean } = {}): void {
    const root = this.spotlightRef?.nativeElement;
    const frame = this.spotFrameRef?.nativeElement;
    if (!root || !root.classList.contains('is-open')) {
      return;
    }
    root.classList.remove('is-open');
    root.classList.add('is-closing');
    root.setAttribute('aria-hidden', 'true');
    if (frame) {
      frame.style.transformOrigin = '';
      frame.style.transform = 'scale(0.97)';
      frame.style.opacity = '0';
    }
    this.releasePage();

    // Let the exit fade finish before hiding, then clear the inline styles so
    // the next open starts clean.
    this.zone.runOutsideAngular(() => {
      this.spotTimer = window.setTimeout(() => {
        this.spotTimer = null;
        root.classList.remove('is-closing');
        if (frame) {
          frame.style.transform = '';
          frame.style.opacity = '';
        }
      }, SPOTLIGHT_CLOSE_MS);
    });

    // The page hasn't scrolled while locked, so the row is still in view —
    // preventScroll keeps the focus jump from nudging the viewport anyway.
    if (options.restoreFocus !== false) {
      this.suppressNextFocus = true;
      this.lastTrigger?.focus({ preventScroll: true });
    }
    this.lastTrigger = null;
  }

  /** Focus trap: Tab cycles between the Verify link and the Close button (the
   *  dialog's only two controls, in DOM order). */
  onSpotlightKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') {
      return;
    }
    const first = this.spotVerifyRef?.nativeElement;
    const last = this.spotCloseRef?.nativeElement;
    if (!first || !last) {
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /** Esc must work even if a click moved focus off the trapped controls. */
  private onSpotlightDocKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      this.zone.run(() => this.closeSpotlight());
    }
  };

  private showPreview(index: number): void {
    // Row switch while open: partially re-fire the shutter (a "blink") so the
    // new certificate gets its own reveal beat instead of a bare crossfade.
    if (this.shown && index !== this.activeIndex()) {
      this.progress = Math.min(this.progress, 0.6);
    }
    this.activeIndex.set(index);
    this.targetOpen = 1;
    if (!this.shown) {
      // First appearance: snap to the target so the preview doesn't fly in
      // from a stale corner.
      this.x = this.targetX;
      this.y = this.targetY;
      this.shown = true;
      this.previewRef?.nativeElement.classList.add('is-on');
    }
    this.ensureLoop();
  }

  /** Only sets the target: the tick closes the shutter and then lets the frame loop go. */
  private hidePreview(): void {
    this.activeIndex.set(-1);
    this.targetOpen = 0;
  }

  private onPointerMove = (event: PointerEvent): void => {
    // Beside the pointer, not under it: centred on the cursor, the preview
    // covers the row being pointed at and the ones either side of it. Near the
    // right edge the clamp below wins and the preview settles over the cursor.
    this.setTarget(event.clientX + this.previewHalfWidth() + POINTER_GAP, event.clientY);
  };

  /** Half the preview's width, from the same formula as the CSS (min(30rem, 36vw)). */
  private previewHalfWidth(): number {
    return Math.min(480, window.innerWidth * 0.36) / 2;
  }

  /**
   * Clamp the tether target so the (centre-anchored) preview never hangs off
   * the viewport or slides under the persistent bar, whose scrim would cut
   * its top off. Half-size is arithmetic (aspect 3/2); the foot of the bar's
   * scrim is the one DOM read, taken once — the bar does not resize at the
   * widths where the preview runs.
   */
  private setTarget(x: number, y: number): void {
    if (this.navBottom < 0) {
      // The scrim is the bar's ::before and reaches a little below the bar.
      const bar = document.querySelector('.navigation-bar');
      this.navBottom = bar
        ? Math.max(
            bar.getBoundingClientRect().bottom,
            parseFloat(getComputedStyle(bar, '::before').height) || 0,
          )
        : 0;
    }
    const halfW = this.previewHalfWidth();
    const halfH = (halfW * 2) / 3;
    const margin = 16;
    this.targetX = Math.max(halfW + margin, Math.min(window.innerWidth - halfW - margin, x));
    this.targetY = Math.max(
      this.navBottom + halfH + margin,
      Math.min(window.innerHeight - halfH - margin, y),
    );
  }

  private ensureLoop(): void {
    if (!this.tickRelease) {
      this.tickRelease = this.pulse.onTick(this.tick);
    }
  }

  /** Write-only: no layout reads; transforms, opacity and --turn only. */
  private tick = (_now: number, dt: number): void => {
    const preview = this.previewRef?.nativeElement;
    const tilt = this.tiltRef?.nativeElement;
    const mask = this.maskRef?.nativeElement;
    const unmask = this.unmaskRef?.nativeElement;
    if (!preview || !tilt || !mask || !unmask) {
      return;
    }

    const kPos = smoothingK(dt, FOLLOW_EASE);
    const prevX = this.x;
    this.x += (this.targetX - this.x) * kPos;
    this.y += (this.targetY - this.y) * kPos;

    // Velocity of the *rendered* position, so the tilt swings with the tether
    // (already smoothed) instead of jittering with raw pointer deltas.
    const instVx = dt > 0 ? (this.x - prevX) / dt : 0;
    this.vx += (instVx - this.vx) * smoothingK(dt, SPEED_EASE);

    const kOpen = smoothingK(dt, this.targetOpen === 1 ? OPEN_EASE : CLOSE_EASE);
    this.progress += (this.targetOpen - this.progress) * kOpen;

    const eased = easeOutCubic(this.progress);
    const { outer, inner } = maskScales(eased);
    // The preview turns through the same lens as the project drum: a fling
    // swings the leading edge back by up to 14deg, with a third of that as
    // roll (see previewPose).
    const pose = previewPose(this.vx);
    this.turn = pose.turn;
    this.roll = pose.roll;
    this.settle = 0.9 + 0.1 * eased;

    preview.style.transform = `translate3d(${this.x.toFixed(2)}px, ${this.y.toFixed(2)}px, 0)`;
    preview.style.opacity = Math.min(1, eased * 3).toFixed(3);
    tilt.style.transform =
      `translate(-50%, -50%) perspective(${CAMERA_PERSPECTIVE_PX}px) ` +
      `rotateY(${this.turn.toFixed(2)}deg) rotateZ(${this.roll.toFixed(2)}deg) ` +
      `scale(${this.settle.toFixed(3)})`;
    // The sheen and the shadow follow the turn through --turn. Every face and
    // shadow inherits it, so a write restyles the whole stack: write only when
    // the rounded value moves, and a preview held still costs nothing here.
    const turnText = pose.turnRatio.toFixed(3);
    if (turnText !== this.turnText) {
      this.turnText = turnText;
      tilt.style.setProperty('--turn', turnText);
    }
    mask.style.transform = `scaleY(${outer.toFixed(4)})`;
    unmask.style.transform = `scaleY(${inner.toFixed(4)})`;

    // Fully shut and idle: release the shared rAF so the loop costs nothing
    // between hovers (the aurora keeps its whole frame budget), and rest the
    // layers at identity — a dormant counter-scaled unmask would otherwise
    // hold an enormous composited layer for nothing.
    if (this.targetOpen === 0 && this.progress < 0.005) {
      this.progress = 0;
      this.shown = false;
      preview.classList.remove('is-on');
      preview.style.opacity = '0';
      mask.style.transform = 'scaleY(1)';
      unmask.style.transform = 'scaleY(1)';
      this.tickRelease?.();
      this.tickRelease = null;
    }
  };

  ngOnDestroy(): void {
    this.tickRelease?.();
    this.armRelease?.();
    this.navRelease?.();
    this.navRelease = null;
    this.host.nativeElement.removeEventListener('pointermove', this.onPointerMove);
    if (this.spotTimer !== null) {
      clearTimeout(this.spotTimer);
    }
    // If destroyed with the spotlight open, give the page back — otherwise it
    // stays locked and untabbable with no dialog on screen.
    this.releasePage();
  }
}
