import React, { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import {
  FoundryLogoSvg,
  GlyphColumnIcons,
  PlayTriangleSvg,
  ScrollHintArrowSvg,
  Section2ArrowSvg,
} from './components/SvgIcons';
import { ActiveModal, OverlayModals } from './components/OverlayModals';
import { BookingModal } from './components/BookingModal';
import { DetailPanel } from './components/DetailPanel';
import { PageScroll } from './components/PageScroll';
import { CamDebugOverlay, PerfHud, type CameraFallbackReason } from './components/DebugHud';
import { ASSETS, DetailItem, HERO_COPY, NAV_CHAPTERS, SECTION2_COPY } from './data/content';
import { CameraFrameCache } from './utils/cameraCache';
import {
  isCamDebugEnabled,
  isCameraDisabled,
  isConstrainedConnection,
  isExplicitLowTier,
  isPerfHudEnabled,
  markCameraTransitionPlayed,
  startFpsWatchdog,
} from './utils/quality';
import {
  buildSection2Keyframes,
  clamp,
  EASINGS,
  easeOutCubic,
  LETTER_DELAY_OFFSETS,
  SECTION2_IN_LAGS,
  SECTION2_OUT_LAGS,
} from './utils/transitions';

type SceneState = 'h1' | 's2';

const CAPTION_DELAYS = [730, 870, 970, 1000] as const;
const S2_SECTION_MAP: Record<string, string> = {
  forges: '#services',
  halls: '#barbers',
  relics: '#gallery',
  braziers: '#reviews',
  ashes: '#contacts',
};

export default function App() {
  const [sceneState, setSceneState] = useState<SceneState>('h1');
  const [isPre, setIsPre] = useState(true);
  const [isRm, setIsRm] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isScrollHintHidden, setIsScrollHintHidden] = useState(false);
  const [modal, setModal] = useState<ActiveModal>({ type: 'none' });
  const [detailState, setDetailState] = useState<{ items: DetailItem[]; index: number } | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingServiceId, setBookingServiceId] = useState<string | undefined>(undefined);
  const [moundsLoaded, setMoundsLoaded] = useState(false);
  const [perfHudEnabled] = useState(() => isPerfHudEnabled());
  const [camDebugEnabled] = useState(() => isCamDebugEnabled());

  const stageRef = useRef<HTMLElement | null>(null);
  const plateH1Ref = useRef<HTMLImageElement | null>(null);
  const plateS2Ref = useRef<HTMLImageElement | null>(null);
  const camCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fgRef = useRef<HTMLDivElement | null>(null);
  const wordRef = useRef<HTMLDivElement | null>(null);
  const moundLRef = useRef<HTMLImageElement | null>(null);
  const moundRRef = useRef<HTMLImageElement | null>(null);
  const navLinkRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const glyphsRef = useRef<HTMLDivElement | null>(null);
  const h1TitleSpanRef = useRef<HTMLSpanElement | null>(null);
  const h1BodySpanRef = useRef<HTMLSpanElement | null>(null);
  const videoCardRef = useRef<HTMLAnchorElement | null>(null);
  const letterRefs = useRef<Array<HTMLElement | null>>([]);
  const captionRowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const s2SectionRef = useRef<HTMLElement | null>(null);
  const s2TitleRef = useRef<HTMLHeadingElement | null>(null);
  const s2BodyRef = useRef<HTMLParagraphElement | null>(null);
  const s2ArrowRef = useRef<HTMLDivElement | null>(null);
  const s2CardRefs = useRef<Array<HTMLAnchorElement | null>>([]);

  const stateRef = useRef<SceneState>('h1');
  const lockedRef = useRef(true);
  const modalOpenRef = useRef(false);
  const detailTriggerRef = useRef<HTMLElement | null>(null);
  const skipDetailFocusRestoreRef = useRef(false);
  const reducedMotionRef = useRef(false);
  const runningAnimsRef = useRef<Animation[]>([]);
  const timersRef = useRef<number[]>([]);
  const camRafRef = useRef<number | null>(null);
  const camCleanupRef = useRef<(() => void) | null>(null);
  const cameraCacheRef = useRef<CameraFrameCache | null>(null);
  const camActiveRef = useRef(false);
  const fallbackReasonRef = useRef<CameraFallbackReason>(isExplicitLowTier() ? 'tier-low' : 'none');
  const s2KeyframesCacheRef = useRef<Map<string, Keyframe[]>>(new Map());

  const getCachedSection2Keyframes = useCallback((vh: number, reverse: boolean) => {
    const key = `${vh}-${reverse ? 1 : 0}`;
    let kf = s2KeyframesCacheRef.current.get(key);
    if (!kf) {
      kf = buildSection2Keyframes(vh, reverse);
      s2KeyframesCacheRef.current.set(key, kf);
    }
    return kf;
  }, []);

  useEffect(() => {
    const isModalOpen = modal.type !== 'none' || bookingOpen || detailState !== null;
    modalOpenRef.current = isModalOpen;
    document.documentElement.classList.toggle('has-modal', isModalOpen);
  }, [modal, bookingOpen, detailState]);

  const anim = useCallback(
    (el: Element | null | undefined, kf: Keyframe[], delay: number, duration: number, easing = 'linear') => {
      if (!el) return;
      runningAnimsRef.current.push(el.animate(kf, { delay, duration, easing, fill: 'both' }));
    },
    []
  );

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
    camCleanupRef.current?.();
    camCleanupRef.current = null;
    if (camRafRef.current !== null) {
      cancelAnimationFrame(camRafRef.current);
      camRafRef.current = null;
    }
    stageRef.current?.classList.remove('is-animating');
    camActiveRef.current = false;
  }, []);

  const cancelRunning = useCallback((commit = false) => {
    for (const a of runningAnimsRef.current) {
      if (commit && a.playState === 'running') {
        try {
          a.commitStyles();
        } catch {
          // Ignore uncommittable elements
        }
      }
      try {
        a.cancel();
      } catch {
        // Ignore
      }
    }
    runningAnimsRef.current = [];
  }, []);

  const commitAndCancelRunning = useCallback(() => {
    clearTimers();
    cancelRunning(true);
  }, [cancelRunning, clearTimers]);

  const clearInlineStyles = (els: Array<HTMLElement | null>) => {
    for (const el of els) {
      if (!el) continue;
      el.style.transform = '';
      el.style.opacity = '';
    }
  };

  const getS2Targets = () => [
    s2TitleRef.current,
    s2BodyRef.current,
    s2ArrowRef.current,
    s2CardRefs.current[0] ?? null,
    s2CardRefs.current[1] ?? null,
    s2CardRefs.current[2] ?? null,
  ];

  const runHeroEntrance = useCallback(
    (base: number, includeChrome: boolean) => {
      stageRef.current?.classList.add('is-animating');
      const { QOUT, COUT } = EASINGS;

      if (reducedMotionRef.current) {
        const targets: Array<HTMLElement | null> = [
          h1TitleSpanRef.current,
          h1BodySpanRef.current,
          videoCardRef.current,
          glyphsRef.current,
          ...letterRefs.current,
          ...captionRowRefs.current,
          ...(includeChrome ? [menuBtnRef.current] : []),
        ];
        targets.forEach((el) => anim(el, [{ opacity: 0 }, { opacity: 1 }], base, 150));
        return;
      }

      if (includeChrome) {
        anim(plateH1Ref.current, [{ transform: 'scale(1.3)' }, { transform: 'none' }], base, 1350, QOUT);
        navLinkRefs.current.forEach((link, idx) =>
          anim(link, [{ transform: 'translateY(-110%)' }, { transform: 'none' }], base + (idx + 1) * 100, 300, COUT)
        );
        anim(menuBtnRef.current, [{ opacity: 0 }, { opacity: 1 }], base + 530, 200);
        anim(
          glyphsRef.current,
          [{ opacity: 0, transform: 'translateX(10px)' }, { opacity: 1, transform: 'none' }],
          base + 600,
          400,
          COUT
        );
      }

      anim(moundRRef.current, [{ transform: 'translateX(45%)' }, { transform: 'none' }], base, 1700, QOUT);
      anim(moundLRef.current, [{ transform: 'translateX(-45%)' }, { transform: 'none' }], base + 40, 1700, QOUT);
      anim(h1TitleSpanRef.current, [{ transform: 'translateY(-100%)' }, { transform: 'none' }], base + 390, 950, COUT);
      anim(h1BodySpanRef.current, [{ transform: 'translateY(100%)' }, { transform: 'none' }], base + 450, 900, COUT);
      anim(videoCardRef.current, [{ opacity: 0 }, { opacity: 1 }], base + 570, 260);
      anim(videoCardRef.current?.querySelector('#play'), [{ opacity: 0 }, { opacity: 1 }], base + 970, 230);

      letterRefs.current.forEach((letter, idx) =>
        anim(
          letter,
          [{ opacity: 0, transform: 'translateY(0.06em)' }, { opacity: 1, transform: 'none' }],
          base + 630 + (LETTER_DELAY_OFFSETS[idx] ?? 0),
          450,
          COUT
        )
      );

      captionRowRefs.current.forEach((row, idx) =>
        anim(row, [{ transform: 'translateY(100%)' }, { transform: 'none' }], base + (CAPTION_DELAYS[idx] ?? 1000), 220, COUT)
      );
    },
    [anim]
  );

  const runCamera = useCallback(
    (forward: boolean, delay: number, duration: number) => {
      const stage = stageRef.current;
      const plateS2 = plateS2Ref.current;
      const cache = cameraCacheRef.current;

      const runCrossfade = (cfDelay: number, cfDuration: number) => {
        camActiveRef.current = false;
        anim(
          plateS2,
          [{ opacity: forward ? 0 : 1 }, { opacity: forward ? 1 : 0 }],
          cfDelay,
          cfDuration,
          EASINGS.COUT
        );
      };

      if (reducedMotionRef.current) {
        fallbackReasonRef.current = 'reduced-motion';
        return runCrossfade(delay, duration);
      }
      if (isCameraDisabled() || isConstrainedConnection()) {
        fallbackReasonRef.current = 'tier-low';
        return runCrossfade(delay, duration);
      }
      if (!cache) {
        fallbackReasonRef.current = 'no-cache';
        return runCrossfade(delay, duration);
      }

      void cache.preload(ASSETS.cameraVideo);

      let cancelled = false;
      let startTimer: number | null = null;
      let cleanupVis: (() => void) | null = null;

      camCleanupRef.current = () => {
        cancelled = true;
        camActiveRef.current = false;
        if (startTimer !== null) window.clearTimeout(startTimer);
        cleanupVis?.();
        cleanupVis = null;
      };

      const startFrameByFrame = (effDelay: number, effDuration: number) => {
        if (cancelled) return;
        fallbackReasonRef.current = 'none';

        const beginLoop = () => {
          if (cancelled) return;
          camActiveRef.current = true;
          cache.beginTransitionTracking();
          stage?.classList.add('cam-on');
          let startTime = performance.now();
          let hiddenAt: number | null = null;
          let finished = false;

          const finishCamera = () => {
            if (finished) return;
            finished = true;
            camActiveRef.current = false;
            camRafRef.current = null;
            cleanupVis?.();
            cleanupVis = null;
            markCameraTransitionPlayed();
            if (plateS2) plateS2.style.opacity = forward ? '1' : '0';
            if (!forward) stage?.classList.remove('cam-on');
            cache.releaseBitmapsExceptCurrent();
          };

          const tick = (now: number) => {
            if (finished || cancelled) return;
            if (document.hidden) {
              camRafRef.current = null;
              if (hiddenAt === null) hiddenAt = now;
              return;
            }
            const x = clamp((now - startTime) / effDuration, 0, 1);
            const eased = easeOutCubic(x);
            cache.scrub(forward ? eased : 1 - eased);
            if (x < 1) camRafRef.current = requestAnimationFrame(tick);
            else finishCamera();
          };

          const onVis = () => {
            if (finished || cancelled) return;
            if (document.hidden) {
              if (camRafRef.current !== null) cancelAnimationFrame(camRafRef.current);
              camRafRef.current = null;
              if (hiddenAt === null) hiddenAt = performance.now();
            } else if (hiddenAt !== null) {
              startTime += performance.now() - hiddenAt;
              hiddenAt = null;
              if (camRafRef.current === null) camRafRef.current = requestAnimationFrame(tick);
            }
          };

          cleanupVis = () => document.removeEventListener('visibilitychange', onVis);
          document.addEventListener('visibilitychange', onVis);
          camRafRef.current = requestAnimationFrame(tick);
        };

        if (effDelay <= 0) beginLoop();
        else {
          startTimer = window.setTimeout(() => {
            startTimer = null;
            beginLoop();
          }, effDelay);
          timersRef.current.push(startTimer);
        }
      };

      if (cache.isReady()) return startFrameByFrame(delay, duration);

      const invokedAt = performance.now();
      void cache.waitUntilReady(600).then((ready) => {
        if (cancelled) return;
        const elapsed = performance.now() - invokedAt;
        if (ready && cache.isReady()) {
          startFrameByFrame(
            Math.max(0, delay - elapsed),
            elapsed <= delay ? duration : Math.max(900, duration - (elapsed - delay))
          );
        } else {
          fallbackReasonRef.current = 'not-ready';
          runCrossfade(0, Math.max(400, duration - Math.max(0, elapsed - delay)));
        }
      });
    },
    [anim]
  );

  const transitionToSection2 = useCallback(() => {
    if (lockedRef.current || stateRef.current === 's2') return;
    lockedRef.current = true;
    const stage = stageRef.current;

    if (reducedMotionRef.current) {
      commitAndCancelRunning();
      stateRef.current = 's2';
      setSceneState('s2');
      stage?.classList.add('is-s2');
      anim(plateS2Ref.current, [{ opacity: 0 }, { opacity: 1 }], 0, 150);
      timersRef.current.push(
        window.setTimeout(() => {
          if (plateS2Ref.current) plateS2Ref.current.style.opacity = '1';
          lockedRef.current = false;
        }, 160)
      );
      return;
    }

    const fgRect = fgRef.current?.getBoundingClientRect();
    const wordRect = wordRef.current?.getBoundingClientRect();
    const dropDist = fgRect && wordRect ? Math.max(120, Math.round(fgRect.bottom - wordRect.top + 8)) : 400;

    commitAndCancelRunning();
    stage?.classList.remove('is-s2');
    stage?.classList.add('is-animating');

    const { CIN } = EASINGS;
    anim(h1TitleSpanRef.current, [{ transform: 'none' }, { transform: 'translateY(-100%)' }], 0, 280, CIN);
    anim(h1BodySpanRef.current, [{ transform: 'none' }, { transform: 'translateY(100%)' }], 50, 250, CIN);
    captionRowRefs.current.forEach((row, idx) =>
      anim(row, [{ transform: 'none' }, { transform: 'translateY(100%)' }], idx * 20, 260, CIN)
    );
    anim(videoCardRef.current, [{ opacity: 1 }, { opacity: 0 }], 350, 130);
    letterRefs.current.forEach((letter, idx) =>
      anim(letter, [{ transform: 'none' }, { transform: `translateY(${dropDist}px)` }], idx * 65, 450, CIN)
    );
    anim(moundLRef.current, [{ transform: 'none' }, { transform: 'translateX(-51%)' }], 20, 560, CIN);
    anim(moundRRef.current, [{ transform: 'none' }, { transform: 'translateX(51%)' }], 150, 450, CIN);

    const kfIn = getCachedSection2Keyframes(window.innerHeight, false);
    const inLags = [
      SECTION2_IN_LAGS.title,
      SECTION2_IN_LAGS.body,
      SECTION2_IN_LAGS.arrow,
      SECTION2_IN_LAGS.card1,
      SECTION2_IN_LAGS.card2,
      SECTION2_IN_LAGS.card3,
    ];
    getS2Targets().forEach((el, idx) => anim(el, kfIn, 180 + inLags[idx], 1800));

    runCamera(true, 550, 1700);

    timersRef.current.push(
      window.setTimeout(() => {
        stateRef.current = 's2';
        startTransition(() => setSceneState('s2'));
        stage?.classList.add('is-s2');
        stage?.classList.remove('cam-on', 'is-animating');
        if (plateS2Ref.current) plateS2Ref.current.style.opacity = '1';
        cancelRunning(false);
        clearInlineStyles(getS2Targets());
        lockedRef.current = false;
      }, 2300)
    );
  }, [anim, cancelRunning, commitAndCancelRunning, getCachedSection2Keyframes, runCamera]);

  const transitionToHero = useCallback(() => {
    if (lockedRef.current || stateRef.current === 'h1') return;
    lockedRef.current = true;

    window.scrollTo(0, 0);
    const stage = stageRef.current;
    stage?.style.setProperty('--page-progress', '0');
    stage?.classList.remove('is-scrolled');
    setIsScrolled(false);
    setIsScrollHintHidden(false);

    if (reducedMotionRef.current) {
      commitAndCancelRunning();
      stateRef.current = 'h1';
      setSceneState('h1');
      stage?.classList.remove('is-s2');
      if (s2SectionRef.current) s2SectionRef.current.style.opacity = '';
      anim(plateS2Ref.current, [{ opacity: 1 }, { opacity: 0 }], 0, 150);
      if (plateH1Ref.current) plateH1Ref.current.style.opacity = '1';
      timersRef.current.push(
        window.setTimeout(() => {
          if (plateS2Ref.current) plateS2Ref.current.style.opacity = '0';
          lockedRef.current = false;
        }, 160)
      );
      return;
    }

    commitAndCancelRunning();
    stage?.classList.remove('is-s2');
    stage?.classList.add('is-animating');
    if (s2SectionRef.current) s2SectionRef.current.style.opacity = '';
    stateRef.current = 'h1';
    startTransition(() => setSceneState('h1'));

    const kfOut = getCachedSection2Keyframes(window.innerHeight, true);
    const outLags = [
      SECTION2_OUT_LAGS.title,
      SECTION2_OUT_LAGS.body,
      SECTION2_OUT_LAGS.arrow,
      SECTION2_OUT_LAGS.card1,
      SECTION2_OUT_LAGS.card2,
      SECTION2_OUT_LAGS.card3,
    ];
    getS2Targets().forEach((el, idx) => anim(el, kfOut, outLags[idx], 1800));

    runCamera(false, 200, 1700);
    runHeroEntrance(800, false);

    timersRef.current.push(
      window.setTimeout(() => {
        if (plateS2Ref.current) plateS2Ref.current.style.opacity = '0';
        stage?.classList.remove('cam-on', 'is-animating');
        cancelRunning(false);
        clearInlineStyles([
          moundLRef.current,
          moundRRef.current,
          h1TitleSpanRef.current,
          h1BodySpanRef.current,
          videoCardRef.current,
          ...letterRefs.current,
          ...captionRowRefs.current,
          ...getS2Targets(),
        ]);
        lockedRef.current = false;
      }, 2300)
    );
  }, [anim, cancelRunning, commitAndCancelRunning, getCachedSection2Keyframes, runCamera, runHeroEntrance]);

  useEffect(() => {
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';
    const skipVideoPreload = isConstrainedConnection();

    reducedMotionRef.current = prefersReduced;
    setIsRm(prefersReduced);

    let disposed = false;
    let started = false;
    let stopWatchdog: () => void = () => undefined;
    let idleCallbackId: number | null = null;
    let idleTimeoutId: number | null = null;

    const cache = new CameraFrameCache();
    cache.attachCanvas(camCanvasRef.current);
    cameraCacheRef.current = cache;

    const decodeImg = (img: HTMLImageElement | null) =>
      img?.decode ? img.decode().catch(() => undefined) : Promise.resolve();

    const startPostHero = () => {
      if (disposed) return;
      stopWatchdog = startFpsWatchdog();
      void decodeImg(plateS2Ref.current);
      cache.allowPass2();
      if (prefersReduced || isExplicitLowTier() || skipVideoPreload) return;
      const trigger = () => !disposed && void cache.preload(ASSETS.cameraVideo);
      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleCallbackId = win.requestIdleCallback(trigger, { timeout: 1500 });
      } else {
        idleTimeoutId = window.setTimeout(trigger, 1500);
      }
    };

    const startIntro = () => {
      if (started || disposed) return;
      started = true;
      setMoundsLoaded(true);
      setIsPre(false);
      stageRef.current?.classList.remove('pre');

      if (prefersReduced || autostart) {
        lockedRef.current = false;
        const targetState = params.get('state');
        if (targetState === 's2' || targetState === 'page') {
          stateRef.current = 's2';
          setSceneState('s2');
          stageRef.current?.classList.add('is-s2');
          if (targetState === 'page') {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => window.scrollTo(0, window.innerHeight))
            );
          }
        }
        startPostHero();
        return;
      }

      runHeroEntrance(0, true);
      timersRef.current.push(
        window.setTimeout(() => {
          stageRef.current?.classList.remove('is-animating');
          lockedRef.current = false;
          startPostHero();
        }, 1450)
      );
    };

    if (prefersReduced || autostart) {
      startIntro();
    } else {
      const failsafe = window.setTimeout(startIntro, 800);
      decodeImg(plateH1Ref.current).then(() => {
        if (disposed || started) return;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            window.clearTimeout(failsafe);
            startIntro();
          })
        );
      });
    }

    return () => {
      disposed = true;
      stopWatchdog();
      if (idleCallbackId !== null) {
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(
          idleCallbackId
        );
      }
      if (idleTimeoutId !== null) window.clearTimeout(idleTimeoutId);
      clearTimers();
      cache.destroy();
      document.documentElement.classList.remove('has-modal');
    };
  }, [clearTimers, runHeroEntrance]);

  useEffect(() => {
    const root = document.documentElement;
    if (sceneState === 's2') {
      root.classList.remove('is-hero-locked');
      root.classList.add('is-scroll-unlocked');
    } else {
      root.classList.add('is-hero-locked');
      root.classList.remove('is-scroll-unlocked');
      stageRef.current?.style.setProperty('--page-progress', '0');
      stageRef.current?.classList.remove('is-scrolled');
      setIsScrolled(false);
      setIsScrollHintHidden(false);
    }
    return () => root.classList.remove('is-hero-locked', 'is-scroll-unlocked');
  }, [sceneState]);

  useEffect(() => {
    if (sceneState !== 's2') return;
    let rafId: number | null = null;
    let lastP = -1;
    let lastScrolled: boolean | null = null;
    let lastCovered: boolean | null = null;
    let lastNav: boolean | null = null;
    let lastHint: boolean | null = null;

    const syncScroll = () => {
      rafId = null;
      const y = window.scrollY;
      const vh = window.innerHeight || 1;
      const p = clamp(y / vh, 0, 1);
      const stage = stageRef.current;
      if (stage) {
        if (Math.abs(p - lastP) > 0.0005) {
          lastP = p;
          stage.style.setProperty('--page-progress', p.toFixed(4));
        }
        const scrolled = y > 2;
        if (scrolled !== lastScrolled) stage.classList.toggle('is-scrolled', (lastScrolled = scrolled));
        const covered = y >= vh + 8;
        if (covered !== lastCovered) stage.classList.toggle('is-page-covered', (lastCovered = covered));
      }
      const nav = y > 8;
      if (nav !== lastNav) setIsScrolled((lastNav = nav));
      const hint = y > 24;
      if (hint !== lastHint) setIsScrollHintHidden((lastHint = hint));
    };

    const onScroll = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(syncScroll);
    };

    syncScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      stageRef.current?.classList.remove('is-page-covered');
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [sceneState]);

  useEffect(() => {
    let touchStartY = 0;
    let touchStartScrollTop = 0;
    let touchMoved = false;

    const onWheel = (e: WheelEvent) => {
      if (modalOpenRef.current) return;
      if (stateRef.current === 's2') {
        if (window.scrollY <= 0 && e.deltaY < -4) {
          e.preventDefault();
          transitionToHero();
        }
        return;
      }
      e.preventDefault();
      if (e.deltaY > 4) transitionToSection2();
      else if (e.deltaY < -4) transitionToHero();
    };

    const onTouchStart = (e: TouchEvent) => {
      if (modalOpenRef.current || !e.touches.length) return;
      touchStartY = e.touches[0].clientY;
      touchStartScrollTop = window.scrollY;
      touchMoved = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (modalOpenRef.current || !e.touches.length) return;
      const dy = touchStartY - e.touches[0].clientY;
      if (stateRef.current === 's2') {
        if (!touchMoved && !lockedRef.current && dy < -36 && touchStartScrollTop <= 1 && window.scrollY <= 0) {
          touchMoved = true;
          transitionToHero();
        }
        return;
      }
      e.preventDefault();
      if (!touchMoved && Math.abs(dy) > 30) {
        touchMoved = true;
        if (dy > 0) transitionToSection2();
        else transitionToHero();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpenRef.current) return;
      if (stateRef.current === 's2') {
        if ((e.key === 'ArrowUp' || e.key === 'PageUp') && window.scrollY <= 0) {
          e.preventDefault();
          transitionToHero();
        }
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        transitionToSection2();
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        transitionToHero();
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [transitionToHero, transitionToSection2]);

  const handleJumpToState = useCallback(
    (target: SceneState) => {
      if (target === 'h1') return transitionToHero();
      if (stateRef.current === 's2') window.scrollTo({ top: 0, behavior: 'smooth' });
      else transitionToSection2();
    },
    [transitionToHero, transitionToSection2]
  );

  const handleOpenBookingModal = useCallback((serviceId?: string) => {
    setBookingServiceId(serviceId);
    setBookingOpen(true);
  }, []);

  const handleOpenDefaultBooking = useCallback(() => handleOpenBookingModal(), [handleOpenBookingModal]);
  const handleBackToS2 = useCallback(() => window.scrollTo({ top: 0, behavior: 'smooth' }), []);

  const handleOpenDetail = useCallback(
    (items: DetailItem[], index: number, triggerEl: HTMLElement | null) => {
      detailTriggerRef.current = triggerEl;
      skipDetailFocusRestoreRef.current = false;
      setDetailState({ items, index });
    },
    []
  );

  const handleBookFromDetail = useCallback(
    (item: DetailItem) => {
      skipDetailFocusRestoreRef.current = true;
      setDetailState(null);
      handleOpenBookingModal(item.bookingServiceId);
    },
    [handleOpenBookingModal]
  );

  const handleDetailExitComplete = useCallback(() => {
    if (!skipDetailFocusRestoreRef.current) detailTriggerRef.current?.focus({ preventScroll: true });
    skipDetailFocusRestoreRef.current = false;
  }, []);

  const stageClass = ['stage', isPre && 'pre', isRm && 'rm', sceneState === 's2' && 'is-s2']
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <main ref={stageRef} className={stageClass} data-testid="stage" data-state={sceneState}>
        <picture>
          <source type="image/avif" srcSet={ASSETS.heroPlateAvifSrcSet} sizes="100vw" />
          <img
            ref={plateH1Ref}
            className="plate plate-h1"
            src={ASSETS.heroPlate}
            srcSet={ASSETS.heroPlateSrcSet}
            sizes="100vw"
            width={1440}
            height={806}
            alt="Кам’яне подвір’я кузні з залізною брамою та жаровнями"
            loading="eager"
            fetchPriority="high"
            decoding="async"
          />
        </picture>

        <picture>
          <source type="image/avif" srcSet={ASSETS.section2PlateAvifSrcSet} sizes="100vw" />
          <img
            ref={plateS2Ref}
            className="plate plate-s2"
            src={ASSETS.section2Plate}
            srcSet={ASSETS.section2PlateSrcSet}
            sizes="100vw"
            width={1440}
            height={806}
            alt="Тричвертний ракурс подвір’я та глибинних залів кузні"
            loading="lazy"
            fetchPriority="low"
            decoding="async"
          />
        </picture>

        <canvas ref={camCanvasRef} className="cam" width={1280} height={720} aria-hidden="true" />
        <div className="shade" aria-hidden="true" />

        <div ref={fgRef} className="fg" aria-hidden="true">
          <div ref={wordRef} className="word">
            <span className="word-scale">
              {HERO_COPY.bigWordLetters.map((letter, idx) => (
                <i
                  key={idx}
                  ref={(el) => {
                    letterRefs.current[idx] = el;
                  }}
                >
                  {letter}
                </i>
              ))}
            </span>
          </div>

          <img
            ref={moundLRef}
            className="mounds mound-l"
            src={moundsLoaded ? ASSETS.moundsCutout : undefined}
            width={1344}
            height={752}
            decoding="async"
            fetchPriority="low"
            alt=""
          />
          <img
            ref={moundRRef}
            className="mounds mound-r"
            src={moundsLoaded ? ASSETS.moundsCutout : undefined}
            width={1344}
            height={752}
            decoding="async"
            fetchPriority="low"
            alt=""
          />
        </div>

        <div ref={glyphsRef} className="glyphs" aria-hidden="true">
          <GlyphColumnIcons />
        </div>

        <section className="h1" aria-label="Головний екран">
          <h1 className="h1-title">
            <span ref={h1TitleSpanRef}>{HERO_COPY.title}</span>
          </h1>
          <p className="h1-body">
            <span ref={h1BodySpanRef}>{HERO_COPY.body}</span>
          </p>

          <a
            ref={videoCardRef}
            href="#film"
            className="video-card"
            aria-label={HERO_COPY.videoAria}
            style={{ backgroundImage: `url("${ASSETS.cardSheet}")` }}
            onClick={(e) => {
              e.preventDefault();
              setModal({ type: 'film' });
            }}
          >
            <PlayTriangleSvg />
          </a>

          <div className="captions">
            {HERO_COPY.captions.map((cap, idx) => (
              <div key={cap.num} className={`cap cap-${idx + 1}`}>
                <div
                  ref={(el) => {
                    captionRowRefs.current[idx] = el;
                  }}
                  className="mi"
                >
                  <span className="cap-num">{cap.num}</span>
                  <span className="cap-txt">
                    {cap.line1}
                    <br />
                    {cap.line2}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section ref={s2SectionRef} className="s2" aria-label="Глибинні зали кузні">
          <h2 ref={s2TitleRef} className="s2-title s2-el">
            {SECTION2_COPY.titleLines[0]}
            <br />
            {SECTION2_COPY.titleLines[1]}
            <br />
            {SECTION2_COPY.titleLines[2]}
          </h2>

          <p ref={s2BodyRef} className="s2-body s2-el">
            {SECTION2_COPY.paragraph}
          </p>

          <div ref={s2ArrowRef} className="s2-arrow s2-el">
            <Section2ArrowSvg className="s2-arrow-svg" />
          </div>

          <button
            type="button"
            className={`scroll-hint${isScrollHintHidden ? ' is-hidden' : ''}`}
            tabIndex={sceneState === 's2' ? 0 : -1}
            onClick={() => window.scrollBy({ top: window.innerHeight * 0.9, behavior: 'smooth' })}
            aria-label="Гортати далі"
          >
            <span className="scroll-hint__dot" aria-hidden="true" />
            <span className="scroll-hint__label">Гортати далі</span>
            <ScrollHintArrowSvg />
          </button>

          <div className="s2-cards">
            {SECTION2_COPY.cards.map((card, idx) => (
              <a
                key={card.id}
                ref={(el) => {
                  s2CardRefs.current[idx] = el;
                }}
                href={`#${card.id}`}
                className="card s2-el"
                aria-label={card.alt}
                onClick={(e) => {
                  e.preventDefault();
                  handleOpenDetail(SECTION2_COPY.cards, idx, e.currentTarget);
                }}
              >
                <img
                  className="card-img"
                  src={card.image}
                  alt=""
                  width={card.width}
                  height={card.height}
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                  style={{ objectPosition: card.focus }}
                />
                <span className="card-grad" />
                <span className="card-label">{card.label}</span>
                <span className="card-cta" aria-hidden="true">
                  Детальніше
                  <span className="card-cta__arrow">↗</span>
                </span>
              </a>
            ))}
          </div>
        </section>
      </main>

      <header className={`nav${isScrolled ? ' is-scrolled' : ''}`}>
        <a
          href="#home"
          className="logo-link"
          aria-label={HERO_COPY.logoAria}
          onClick={(e) => {
            e.preventDefault();
            transitionToHero();
          }}
        >
          <FoundryLogoSvg />
        </a>

        <nav aria-label="Розділи кузні">
          <ul className="nav-links">
            {NAV_CHAPTERS.map((chapter, idx) => (
              <li key={chapter.id}>
                <a
                  ref={(el) => {
                    navLinkRefs.current[idx] = el;
                  }}
                  href={`#${chapter.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    if (stateRef.current === 's2' && window.scrollY > 10) {
                      const targetEl = document.querySelector(S2_SECTION_MAP[chapter.id] ?? '');
                      if (targetEl) {
                        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        return;
                      }
                    }
                    setModal({ type: 'chapter', chapter });
                  }}
                >
                  {chapter.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <button
          ref={menuBtnRef}
          type="button"
          className="menu-btn"
          aria-label={HERO_COPY.menuAria}
          onClick={() => setModal({ type: 'menu' })}
        >
          <span />
          <span />
        </button>
      </header>

      {sceneState === 's2' && (
        <PageScroll
          isScrolled={isScrolled}
          onBookClick={handleOpenDefaultBooking}
          onBackToS2={handleBackToS2}
          onOpenDetail={handleOpenDetail}
        />
      )}

      {perfHudEnabled && (
        <PerfHud getCameraActive={() => !isRm && Boolean(cameraCacheRef.current?.isCameraActive())} />
      )}

      {camDebugEnabled && (
        <CamDebugOverlay
          getState={() => ({
            cacheDebug: cameraCacheRef.current?.getDebugInfo() ?? null,
            camActive: camActiveRef.current,
            fallbackReason: fallbackReasonRef.current,
          })}
        />
      )}

      <OverlayModals
        modal={modal}
        currentState={sceneState}
        onClose={() => setModal({ type: 'none' })}
        onJumpToState={handleJumpToState}
      />

      <DetailPanel
        items={detailState?.items ?? []}
        activeIndex={detailState?.index ?? null}
        onChangeIndex={(nextIdx) =>
          setDetailState((prev) => (prev ? { ...prev, index: nextIdx } : null))
        }
        onClose={() => setDetailState(null)}
        onBook={handleBookFromDetail}
        onExitComplete={handleDetailExitComplete}
      />

      <BookingModal
        isOpen={bookingOpen}
        initialServiceId={bookingServiceId}
        onClose={() => setBookingOpen(false)}
      />
    </>
  );
}
