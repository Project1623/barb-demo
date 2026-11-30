import React, { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import {
  FoundryLogoSvg,
  GlyphColumnIcons,
  PlayTriangleSvg,
  Section2ArrowSvg,
} from './components/SvgIcons';
import { ActiveModal, OverlayModals } from './components/OverlayModals';
import { BookingModal } from './components/BookingModal';
import { DetailPanel } from './components/DetailPanel';
import { PageScroll } from './components/PageScroll';
import { PerfHud } from './components/PerfHud';
import {
  CamDebugOverlay,
  type CameraFallbackReason,
} from './components/CamDebugOverlay';
import {
  ASSETS,
  DetailItem,
  HERO_COPY,
  NAV_CHAPTERS,
  SECTION2_COPY,
} from './data/content';
import { CameraFrameCache } from './utils/cameraCache';
import {
  getTier,
  isCamDebugEnabled,
  isCameraDisabled,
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

export default function App() {
  const [sceneState, setSceneState] = useState<SceneState>('h1');
  const [isPre, setIsPre] = useState<boolean>(true);
  const [isRm, setIsRm] = useState<boolean>(false);
  const [isScrolled, setIsScrolled] = useState<boolean>(false);
  const [isScrollHintHidden, setIsScrollHintHidden] = useState<boolean>(false);
  const [modal, setModal] = useState<ActiveModal>({ type: 'none' });
  const [detailState, setDetailState] = useState<{
    items: DetailItem[];
    index: number;
  } | null>(null);
  const [bookingOpen, setBookingOpen] = useState<boolean>(false);
  const [bookingServiceId, setBookingServiceId] = useState<string | undefined>(undefined);
  const [moundsLoaded, setMoundsLoaded] = useState<boolean>(false);
  const [perfHudEnabled] = useState<boolean>(() => isPerfHudEnabled());
  const [camDebugEnabled] = useState<boolean>(() => isCamDebugEnabled());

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
  const lockedRef = useRef<boolean>(true);
  const modalOpenRef = useRef<boolean>(false);
  const detailTriggerRef = useRef<HTMLElement | null>(null);
  const skipDetailFocusRestoreRef = useRef<boolean>(false);
  const reducedMotionRef = useRef<boolean>(false);
  const runningAnimsRef = useRef<Animation[]>([]);
  const timersRef = useRef<number[]>([]);
  const camRafRef = useRef<number | null>(null);
  const camCleanupRef = useRef<(() => void) | null>(null);
  const cameraCacheRef = useRef<CameraFrameCache | null>(null);
  const camActiveRef = useRef<boolean>(false);
  const fallbackReasonRef = useRef<CameraFallbackReason>(
    isExplicitLowTier() ? 'tier-low' : 'none'
  );
  const s2KeyframesCacheRef = useRef<Map<string, Keyframe[]>>(new Map());

  const getCachedSection2Keyframes = useCallback((vh: number, reverse: boolean) => {
    const key = `${vh}-${reverse ? 1 : 0}`;
    let keyframes = s2KeyframesCacheRef.current.get(key);
    if (!keyframes) {
      keyframes = buildSection2Keyframes(vh, reverse);
      s2KeyframesCacheRef.current.set(key, keyframes);
    }
    return keyframes;
  }, []);

  useEffect(() => {
    const isModalOpen =
      modal.type !== 'none' ||
      bookingOpen ||
      detailState !== null;
    modalOpenRef.current = isModalOpen;
    document.documentElement.classList.toggle('has-modal', isModalOpen);
  }, [modal, bookingOpen, detailState]);

  const trackAnim = useCallback((anim: Animation | undefined) => {
    if (!anim) return;
    runningAnimsRef.current.push(anim);
  }, []);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
    if (camCleanupRef.current) {
      camCleanupRef.current();
      camCleanupRef.current = null;
    }
    if (camRafRef.current !== null) {
      cancelAnimationFrame(camRafRef.current);
      camRafRef.current = null;
    }
    stageRef.current?.classList.remove('is-animating');
    camActiveRef.current = false;
  }, []);

  const commitAndCancelRunning = useCallback(() => {
    clearTimers();
    for (const anim of runningAnimsRef.current) {
      if (anim.playState === 'running') {
        try {
          anim.commitStyles();
        } catch {
          // Ignore if element/animation cannot commit
        }
      }
      try {
        anim.cancel();
      } catch {
        // Ignore
      }
    }
    runningAnimsRef.current = [];
  }, [clearTimers]);

  const clearElementInlineAnimations = useCallback((els: Array<HTMLElement | null>) => {
    for (const el of els) {
      if (!el) continue;
      el.style.transform = '';
      el.style.opacity = '';
    }
  }, []);

  const runHeroEntrance = useCallback(
    (baseOffsetMs: number, includeGlobalChrome: boolean) => {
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
        ];
        if (includeGlobalChrome && menuBtnRef.current) {
          targets.push(menuBtnRef.current);
        }
        for (const el of targets) {
          if (!el) continue;
          trackAnim(
            el.animate([{ opacity: 0 }, { opacity: 1 }], {
              delay: baseOffsetMs,
              duration: 150,
              easing: 'linear',
              fill: 'both',
            })
          );
        }
        return;
      }

      if (includeGlobalChrome && plateH1Ref.current) {
        trackAnim(
          plateH1Ref.current.animate(
            [{ transform: 'scale(1.3)' }, { transform: 'none' }],
            { delay: baseOffsetMs, duration: 1350, easing: QOUT, fill: 'both' }
          )
        );
      }

      if (moundRRef.current) {
        trackAnim(
          moundRRef.current.animate(
            [{ transform: 'translateX(45%)' }, { transform: 'none' }],
            { delay: baseOffsetMs, duration: 1700, easing: QOUT, fill: 'both' }
          )
        );
      }

      if (moundLRef.current) {
        trackAnim(
          moundLRef.current.animate(
            [{ transform: 'translateX(-45%)' }, { transform: 'none' }],
            {
              delay: baseOffsetMs + 40,
              duration: 1700,
              easing: QOUT,
              fill: 'both',
            }
          )
        );
      }

      if (includeGlobalChrome) {
        navLinkRefs.current.forEach((link, idx) => {
          if (!link) return;
          trackAnim(
            link.animate(
              [{ transform: 'translateY(-110%)' }, { transform: 'none' }],
              {
                delay: baseOffsetMs + (idx + 1) * 100,
                duration: 300,
                easing: COUT,
                fill: 'both',
              }
            )
          );
        });

        if (menuBtnRef.current) {
          trackAnim(
            menuBtnRef.current.animate([{ opacity: 0 }, { opacity: 1 }], {
              delay: baseOffsetMs + 530,
              duration: 200,
              easing: 'linear',
              fill: 'both',
            })
          );
        }

        if (glyphsRef.current) {
          trackAnim(
            glyphsRef.current.animate(
              [
                { opacity: 0, transform: 'translateX(10px)' },
                { opacity: 1, transform: 'none' },
              ],
              {
                delay: baseOffsetMs + 600,
                duration: 400,
                easing: COUT,
                fill: 'both',
              }
            )
          );
        }
      }

      if (h1TitleSpanRef.current) {
        trackAnim(
          h1TitleSpanRef.current.animate(
            [{ transform: 'translateY(-100%)' }, { transform: 'none' }],
            {
              delay: baseOffsetMs + 390,
              duration: 950,
              easing: COUT,
              fill: 'both',
            }
          )
        );
      }

      if (h1BodySpanRef.current) {
        trackAnim(
          h1BodySpanRef.current.animate(
            [{ transform: 'translateY(100%)' }, { transform: 'none' }],
            {
              delay: baseOffsetMs + 450,
              duration: 900,
              easing: COUT,
              fill: 'both',
            }
          )
        );
      }

      if (videoCardRef.current) {
        trackAnim(
          videoCardRef.current.animate([{ opacity: 0 }, { opacity: 1 }], {
            delay: baseOffsetMs + 570,
            duration: 260,
            easing: 'linear',
            fill: 'both',
          })
        );
      }

      letterRefs.current.forEach((letter, idx) => {
        if (!letter) return;
        const offset = LETTER_DELAY_OFFSETS[idx] ?? 0;
        trackAnim(
          letter.animate(
            [
              { opacity: 0, transform: 'translateY(0.06em)' },
              { opacity: 1, transform: 'none' },
            ],
            {
              delay: baseOffsetMs + 630 + offset,
              duration: 450,
              easing: COUT,
              fill: 'both',
            }
          )
        );
      });

      const playEl = videoCardRef.current?.querySelector('#play');
      if (playEl) {
        trackAnim(
          playEl.animate([{ opacity: 0 }, { opacity: 1 }], {
            delay: baseOffsetMs + 970,
            duration: 230,
            easing: 'linear',
            fill: 'both',
          })
        );
      }

      const capDelays = [730, 870, 970, 1000];
      captionRowRefs.current.forEach((row, idx) => {
        if (!row) return;
        trackAnim(
          row.animate(
            [{ transform: 'translateY(100%)' }, { transform: 'none' }],
            {
              delay: baseOffsetMs + (capDelays[idx] ?? 1000),
              duration: 220,
              easing: COUT,
              fill: 'both',
            }
          )
        );
      });
    },
    [trackAnim]
  );

  const runCamera = useCallback(
    (forward: boolean, delay: number, duration: number) => {
      const stage = stageRef.current;
      const plateS2 = plateS2Ref.current;
      const cache = cameraCacheRef.current;

      const runCrossfade = (cfDelay: number, cfDuration: number) => {
        camActiveRef.current = false;
        if (plateS2) {
          trackAnim(
            plateS2.animate(
              [{ opacity: forward ? 0 : 1 }, { opacity: forward ? 1 : 0 }],
              {
                delay: cfDelay,
                duration: cfDuration,
                easing: EASINGS.COUT,
                fill: 'both',
              }
            )
          );
        }
      };

      if (reducedMotionRef.current) {
        fallbackReasonRef.current = 'reduced-motion';
        runCrossfade(delay, duration);
        return;
      }

      if (isCameraDisabled()) {
        fallbackReasonRef.current = 'tier-low';
        runCrossfade(delay, duration);
        return;
      }

      if (!cache) {
        fallbackReasonRef.current = 'no-cache';
        runCrossfade(delay, duration);
        return;
      }

      const navConn = (
        navigator as Navigator & {
          connection?: { saveData?: boolean; effectiveType?: string };
        }
      ).connection;
      const skipVideoPreload =
        Boolean(navConn?.saveData) ||
        navConn?.effectiveType === '2g' ||
        navConn?.effectiveType === 'slow-2g';

      if (skipVideoPreload) {
        fallbackReasonRef.current = 'tier-low';
        runCrossfade(delay, duration);
        return;
      }

      // Ensure video load starts if user scrolls before post-intro idle callback runs
      void cache.preload(ASSETS.cameraVideo);

      let cancelled = false;
      let startTimer: number | null = null;
      let cleanupVisFn: (() => void) | null = null;

      camCleanupRef.current = () => {
        cancelled = true;
        camActiveRef.current = false;
        if (startTimer !== null) {
          window.clearTimeout(startTimer);
          startTimer = null;
        }
        if (cleanupVisFn) {
          cleanupVisFn();
          cleanupVisFn = null;
        }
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
            if (cleanupVisFn) {
              cleanupVisFn();
              cleanupVisFn = null;
            }
            markCameraTransitionPlayed();
            if (plateS2) {
              plateS2.style.opacity = forward ? '1' : '0';
            }
            if (!forward) {
              stage?.classList.remove('cam-on');
            }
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
            const p = forward ? eased : 1 - eased;
            cache.scrub(p);

            if (x < 1) {
              camRafRef.current = requestAnimationFrame(tick);
            } else {
              finishCamera();
            }
          };

          const onVisibility = () => {
            if (finished || cancelled) return;
            if (document.hidden) {
              if (camRafRef.current !== null) {
                cancelAnimationFrame(camRafRef.current);
                camRafRef.current = null;
              }
              if (hiddenAt === null) hiddenAt = performance.now();
            } else if (hiddenAt !== null) {
              startTime += performance.now() - hiddenAt;
              hiddenAt = null;
              if (camRafRef.current === null) {
                camRafRef.current = requestAnimationFrame(tick);
              }
            }
          };

          cleanupVisFn = () => {
            document.removeEventListener('visibilitychange', onVisibility);
          };

          document.addEventListener('visibilitychange', onVisibility);
          camRafRef.current = requestAnimationFrame(tick);
        };

        if (effDelay <= 0) {
          beginLoop();
        } else {
          startTimer = window.setTimeout(() => {
            startTimer = null;
            beginLoop();
          }, effDelay);
          timersRef.current.push(startTimer);
        }
      };

      if (cache.isReady()) {
        startFrameByFrame(delay, duration);
        return;
      }

      const invokedAt = performance.now();
      void cache.waitUntilReady(600).then((ready) => {
        if (cancelled) return;
        const elapsed = performance.now() - invokedAt;
        if (ready && cache.isReady()) {
          const remainingDelay = Math.max(0, delay - elapsed);
          const effectiveDuration =
            elapsed <= delay
              ? duration
              : Math.max(900, duration - (elapsed - delay));
          startFrameByFrame(remainingDelay, effectiveDuration);
        } else {
          fallbackReasonRef.current = 'not-ready';
          const effectiveCrossfadeDur = Math.max(
            400,
            duration - Math.max(0, elapsed - delay)
          );
          runCrossfade(0, effectiveCrossfadeDur);
        }
      });
    },
    [trackAnim]
  );

  const transitionToSection2 = useCallback(() => {
    if (lockedRef.current || stateRef.current === 's2') return;
    lockedRef.current = true;

    if (reducedMotionRef.current) {
      commitAndCancelRunning();
      const stage = stageRef.current;
      stateRef.current = 's2';
      setSceneState('s2');
      stage?.classList.add('is-s2');
      if (plateS2Ref.current) {
        trackAnim(
          plateS2Ref.current.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 150,
            easing: 'linear',
            fill: 'both',
          })
        );
      }
      const done = window.setTimeout(() => {
        if (plateS2Ref.current) plateS2Ref.current.style.opacity = '1';
        lockedRef.current = false;
      }, 160);
      timersRef.current.push(done);
      return;
    }

    const fgRect = fgRef.current?.getBoundingClientRect();
    const wordRect = wordRef.current?.getBoundingClientRect();
    const dropDist =
      fgRect && wordRect ? Math.max(120, Math.round(fgRect.bottom - wordRect.top + 8)) : 400;

    commitAndCancelRunning();
    const stage = stageRef.current;
    stage?.classList.remove('is-s2');
    stage?.classList.add('is-animating');

    // Hero out
    if (h1TitleSpanRef.current) {
      trackAnim(
        h1TitleSpanRef.current.animate(
          [{ transform: 'none' }, { transform: 'translateY(-100%)' }],
          { delay: 0, duration: 280, easing: EASINGS.CIN, fill: 'both' }
        )
      );
    }

    if (h1BodySpanRef.current) {
      trackAnim(
        h1BodySpanRef.current.animate(
          [{ transform: 'none' }, { transform: 'translateY(100%)' }],
          { delay: 50, duration: 250, easing: EASINGS.CIN, fill: 'both' }
        )
      );
    }

    captionRowRefs.current.forEach((row, idx) => {
      if (!row) return;
      trackAnim(
        row.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], {
          delay: idx * 20,
          duration: 260,
          easing: EASINGS.CIN,
          fill: 'both',
        })
      );
    });

    if (videoCardRef.current) {
      trackAnim(
        videoCardRef.current.animate([{ opacity: 1 }, { opacity: 0 }], {
          delay: 350,
          duration: 130,
          easing: 'linear',
          fill: 'both',
        })
      );
    }

    letterRefs.current.forEach((letter, idx) => {
      if (!letter) return;
      trackAnim(
        letter.animate(
          [{ transform: 'none' }, { transform: `translateY(${dropDist}px)` }],
          {
            delay: idx * 65,
            duration: 450,
            easing: EASINGS.CIN,
            fill: 'both',
          }
        )
      );
    });

    if (moundLRef.current) {
      trackAnim(
        moundLRef.current.animate(
          [{ transform: 'none' }, { transform: 'translateX(-51%)' }],
          { delay: 20, duration: 560, easing: EASINGS.CIN, fill: 'both' }
        )
      );
    }

    if (moundRRef.current) {
      trackAnim(
        moundRRef.current.animate(
          [{ transform: 'none' }, { transform: 'translateX(51%)' }],
          { delay: 150, duration: 450, easing: EASINGS.CIN, fill: 'both' }
        )
      );
    }

    // Section 2 in (55-keyframe curve)
    const keyframes = getCachedSection2Keyframes(window.innerHeight, false);
    const s2Items: Array<{ el: HTMLElement | null; lag: number }> = [
      { el: s2TitleRef.current, lag: SECTION2_IN_LAGS.title },
      { el: s2BodyRef.current, lag: SECTION2_IN_LAGS.body },
      { el: s2ArrowRef.current, lag: SECTION2_IN_LAGS.arrow },
      { el: s2CardRefs.current[0] ?? null, lag: SECTION2_IN_LAGS.card1 },
      { el: s2CardRefs.current[1] ?? null, lag: SECTION2_IN_LAGS.card2 },
      { el: s2CardRefs.current[2] ?? null, lag: SECTION2_IN_LAGS.card3 },
    ];

    for (const item of s2Items) {
      if (!item.el) continue;
      trackAnim(
        item.el.animate(keyframes, {
          delay: 180 + item.lag,
          duration: 1800,
          easing: 'linear',
          fill: 'both',
        })
      );
    }

    // Camera forward
    runCamera(true, 550, 1700);

    const finishTimer = window.setTimeout(() => {
      stateRef.current = 's2';
      startTransition(() => {
        setSceneState('s2');
      });
      stage?.classList.add('is-s2');
      stage?.classList.remove('cam-on', 'is-animating');
      if (plateS2Ref.current) {
        plateS2Ref.current.style.opacity = '1';
      }
      for (const anim of runningAnimsRef.current) {
        try {
          anim.cancel();
        } catch {
          // Ignore
        }
      }
      runningAnimsRef.current = [];
      clearElementInlineAnimations([
        s2TitleRef.current,
        s2BodyRef.current,
        s2ArrowRef.current,
        ...s2CardRefs.current,
      ]);
      lockedRef.current = false;
    }, 2300);

    timersRef.current.push(finishTimer);
  }, [
    clearElementInlineAnimations,
    commitAndCancelRunning,
    getCachedSection2Keyframes,
    runCamera,
    trackAnim,
  ]);

  const transitionToHero = useCallback(() => {
    if (lockedRef.current || stateRef.current === 'h1') return;
    lockedRef.current = true;

    window.scrollTo(0, 0);
    const stage = stageRef.current;
    if (stage) {
      stage.style.setProperty('--page-progress', '0');
      stage.classList.remove('is-scrolled');
    }
    setIsScrolled(false);
    setIsScrollHintHidden(false);

    if (reducedMotionRef.current) {
      commitAndCancelRunning();
      stateRef.current = 'h1';
      setSceneState('h1');
      stage?.classList.remove('is-s2');
      if (s2SectionRef.current) {
        s2SectionRef.current.style.opacity = '';
      }
      if (plateS2Ref.current) {
        trackAnim(
          plateS2Ref.current.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 150,
            easing: 'linear',
            fill: 'both',
          })
        );
      }
      if (plateH1Ref.current) {
        plateH1Ref.current.style.opacity = '1';
      }
      const done = window.setTimeout(() => {
        if (plateS2Ref.current) plateS2Ref.current.style.opacity = '0';
        lockedRef.current = false;
      }, 160);
      timersRef.current.push(done);
      return;
    }

    commitAndCancelRunning();
    stage?.classList.remove('is-s2');
    stage?.classList.add('is-animating');
    if (s2SectionRef.current) {
      s2SectionRef.current.style.opacity = '';
    }
    stateRef.current = 'h1';
    startTransition(() => {
      setSceneState('h1');
    });

    // Section 2 out (mirrored 55-keyframe curve)
    const keyframesOut = getCachedSection2Keyframes(window.innerHeight, true);
    const s2ItemsOut: Array<{ el: HTMLElement | null; lag: number }> = [
      { el: s2TitleRef.current, lag: SECTION2_OUT_LAGS.title },
      { el: s2BodyRef.current, lag: SECTION2_OUT_LAGS.body },
      { el: s2ArrowRef.current, lag: SECTION2_OUT_LAGS.arrow },
      { el: s2CardRefs.current[0] ?? null, lag: SECTION2_OUT_LAGS.card1 },
      { el: s2CardRefs.current[1] ?? null, lag: SECTION2_OUT_LAGS.card2 },
      { el: s2CardRefs.current[2] ?? null, lag: SECTION2_OUT_LAGS.card3 },
    ];

    for (const item of s2ItemsOut) {
      if (!item.el) continue;
      trackAnim(
        item.el.animate(keyframesOut, {
          delay: item.lag,
          duration: 1800,
          easing: 'linear',
          fill: 'both',
        })
      );
    }

    // Camera backwards
    runCamera(false, 200, 1700);

    // Replay hero entrance with 800ms base offset (without nav, menu, glyphs, scene zoom)
    runHeroEntrance(800, false);

    const finishTimer = window.setTimeout(() => {
      if (plateS2Ref.current) {
        plateS2Ref.current.style.opacity = '0';
      }
      stage?.classList.remove('cam-on', 'is-animating');
      for (const anim of runningAnimsRef.current) {
        try {
          anim.cancel();
        } catch {
          // Ignore
        }
      }
      runningAnimsRef.current = [];
      clearElementInlineAnimations([
        moundLRef.current,
        moundRRef.current,
        h1TitleSpanRef.current,
        h1BodySpanRef.current,
        videoCardRef.current,
        ...letterRefs.current,
        ...captionRowRefs.current,
        s2TitleRef.current,
        s2BodyRef.current,
        s2ArrowRef.current,
        ...s2CardRefs.current,
      ]);
      lockedRef.current = false;
    }, 2300);

    timersRef.current.push(finishTimer);
  }, [
    clearElementInlineAnimations,
    commitAndCancelRunning,
    getCachedSection2Keyframes,
    runCamera,
    runHeroEntrance,
    trackAnim,
  ]);

  // Initial load sequence + deferred mounds/video preload + post-intro watchdog
  useEffect(() => {
    const prefersReduced =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    const navConn = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    const skipVideoPreload =
      Boolean(navConn?.saveData) ||
      navConn?.effectiveType === '2g' ||
      navConn?.effectiveType === 'slow-2g';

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

    const scheduleVideoPreload = () => {
      if (disposed || prefersReduced || isExplicitLowTier() || skipVideoPreload) {
        return;
      }
      const triggerPreload = () => {
        if (!disposed) {
          void cache.preload(ASSETS.cameraVideo);
        }
      };
      const win = window as Window & {
        requestIdleCallback?: (
          cb: () => void,
          opts?: { timeout: number }
        ) => number;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleCallbackId = win.requestIdleCallback(triggerPreload, { timeout: 1500 });
      } else {
        idleTimeoutId = window.setTimeout(triggerPreload, 1500);
      }
    };

    const startPostHeroWatchdog = () => {
      if (disposed) return;
      stopWatchdog = startFpsWatchdog();
      void decodeImg(plateS2Ref.current);
      cache.allowPass2();
      scheduleVideoPreload();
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
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                window.scrollTo(0, window.innerHeight);
              });
            });
          }
        }
        startPostHeroWatchdog();
        return;
      }

      runHeroEntrance(0, true);

      const unlockTimer = window.setTimeout(() => {
        stageRef.current?.classList.remove('is-animating');
        lockedRef.current = false;
        startPostHeroWatchdog();
      }, 1450);
      timersRef.current.push(unlockTimer);
    };

    if (prefersReduced || autostart) {
      startIntro();
    } else {
      const heroDecode = decodeImg(plateH1Ref.current);
      const failsafe = window.setTimeout(startIntro, 800);

      heroDecode.then(() => {
        if (disposed || started) return;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            window.clearTimeout(failsafe);
            startIntro();
          });
        });
      });
    }

    return () => {
      disposed = true;
      stopWatchdog();
      if (idleCallbackId !== null) {
        const win = window as Window & {
          cancelIdleCallback?: (id: number) => void;
        };
        win.cancelIdleCallback?.(idleCallbackId);
      }
      if (idleTimeoutId !== null) {
        window.clearTimeout(idleTimeoutId);
      }
      clearTimers();
      cache.destroy();
      document.documentElement.classList.remove('has-modal');
    };
  }, [clearTimers, runHeroEntrance]);

  // Lock document scroll in h1, unlock native scroll in s2
  useEffect(() => {
    const root = document.documentElement;
    if (sceneState === 's2') {
      root.classList.remove('is-hero-locked');
      root.classList.add('is-scroll-unlocked');
    } else {
      root.classList.add('is-hero-locked');
      root.classList.remove('is-scroll-unlocked');
      if (stageRef.current) {
        stageRef.current.style.setProperty('--page-progress', '0');
        stageRef.current.classList.remove('is-scrolled');
      }
      setIsScrolled(false);
      setIsScrollHintHidden(false);
    }

    return () => {
      root.classList.remove('is-hero-locked', 'is-scroll-unlocked');
    };
  }, [sceneState]);

  // Scroll-linked s2 fade & fixed nav backdrop via requestAnimationFrame
  useEffect(() => {
    if (sceneState !== 's2') return;

    let rafId: number | null = null;
    let lastProgress = -1;
    let lastStageScrolled: boolean | null = null;
    let lastStageCovered: boolean | null = null;
    let lastNavScrolled: boolean | null = null;
    let lastHintHidden: boolean | null = null;

    const syncScroll = () => {
      rafId = null;
      const y = window.scrollY;
      const vh = window.innerHeight || 1;
      const p = Math.min(1, Math.max(0, y / vh));
      const stage = stageRef.current;
      if (stage) {
        if (Math.abs(p - lastProgress) > 0.0005) {
          lastProgress = p;
          stage.style.setProperty('--page-progress', p.toFixed(4));
        }
        const stageScrolled = y > 2;
        if (stageScrolled !== lastStageScrolled) {
          lastStageScrolled = stageScrolled;
          stage.classList.toggle('is-scrolled', stageScrolled);
        }
        const stageCovered = y >= vh + 8;
        if (stageCovered !== lastStageCovered) {
          lastStageCovered = stageCovered;
          stage.classList.toggle('is-page-covered', stageCovered);
        }
      }
      const navScrolled = y > 8;
      if (navScrolled !== lastNavScrolled) {
        lastNavScrolled = navScrolled;
        setIsScrolled(navScrolled);
      }
      const hintHidden = y > 24;
      if (hintHidden !== lastHintHidden) {
        lastHintHidden = hintHidden;
        setIsScrollHintHidden(hintHidden);
      }
    };

    const onScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(syncScroll);
      }
    };

    syncScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      stageRef.current?.classList.remove('is-page-covered');
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [sceneState]);

  // Wheel, touch, and keyboard triggers for h1 <-> s2; native scroll inside s2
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
      if (Math.abs(e.deltaY) <= 4) return;
      if (e.deltaY > 4) {
        transitionToSection2();
      } else if (e.deltaY < -4) {
        transitionToHero();
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (modalOpenRef.current || e.touches.length === 0) return;
      touchStartY = e.touches[0].clientY;
      touchStartScrollTop = window.scrollY;
      touchMoved = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (modalOpenRef.current || e.touches.length === 0) return;

      if (stateRef.current === 's2') {
        if (touchMoved || lockedRef.current) return;
        const dy = touchStartY - e.touches[0].clientY;
        if (dy < -36 && touchStartScrollTop <= 1 && window.scrollY <= 0) {
          touchMoved = true;
          transitionToHero();
        }
        return;
      }

      e.preventDefault();
      if (touchMoved) return;
      const dy = touchStartY - e.touches[0].clientY;
      if (Math.abs(dy) > 30) {
        touchMoved = true;
        if (dy > 0) {
          transitionToSection2();
        } else {
          transitionToHero();
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpenRef.current) return;

      if (stateRef.current === 's2') {
        if (
          (e.key === 'ArrowUp' || e.key === 'PageUp') &&
          window.scrollY <= 0
        ) {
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
    (target: 'h1' | 's2') => {
      if (target === 's2') {
        if (stateRef.current === 's2') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          transitionToSection2();
        }
      } else {
        transitionToHero();
      }
    },
    [transitionToHero, transitionToSection2]
  );

  const handleOpenBookingModal = useCallback((serviceId?: string) => {
    setBookingServiceId(serviceId);
    setBookingOpen(true);
  }, []);

  const handleOpenDefaultBooking = useCallback(() => {
    handleOpenBookingModal();
  }, [handleOpenBookingModal]);

  const handleBackToS2 = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenDetail = useCallback(
    (items: DetailItem[], index: number, triggerEl: HTMLElement | null) => {
      detailTriggerRef.current = triggerEl;
      skipDetailFocusRestoreRef.current = false;
      setDetailState({ items, index });
    },
    []
  );

  const handleCloseDetail = useCallback(() => {
    setDetailState(null);
  }, []);

  const handleBookFromDetail = useCallback(
    (item: DetailItem) => {
      skipDetailFocusRestoreRef.current = true;
      setDetailState(null);
      handleOpenBookingModal(item.bookingServiceId);
    },
    [handleOpenBookingModal]
  );

  const handleDetailExitComplete = useCallback(() => {
    if (!skipDetailFocusRestoreRef.current) {
      detailTriggerRef.current?.focus({ preventScroll: true });
    }
    skipDetailFocusRestoreRef.current = false;
  }, []);

  const stageClass = [
    'stage',
    isPre ? 'pre' : '',
    isRm ? 'rm' : '',
    sceneState === 's2' ? 'is-s2' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <main
        ref={stageRef}
        className={stageClass}
        data-testid="stage"
        data-state={sceneState}
      >
        <picture>
          <source
            type="image/avif"
            srcSet={ASSETS.heroPlateAvifSrcSet}
            sizes="100vw"
          />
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
          <source
            type="image/avif"
            srcSet={ASSETS.section2PlateAvifSrcSet}
            sizes="100vw"
          />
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

        <canvas
          ref={camCanvasRef}
          className="cam"
          width={1280}
          height={720}
          aria-hidden="true"
        />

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
            onClick={() =>
              window.scrollBy({
                top: window.innerHeight * 0.9,
                behavior: 'smooth',
              })
            }
            aria-label="Гортати далі"
          >
            <span className="scroll-hint__dot" aria-hidden="true" />
            <span className="scroll-hint__label">Гортати далі</span>
            <svg
              className="scroll-hint__arrow"
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M6 1.5v8M2.5 6.5 6 10l3.5-3.5"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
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
                      const sectionMap: Record<string, string> = {
                        forges: '#services',
                        halls: '#barbers',
                        relics: '#gallery',
                        braziers: '#reviews',
                        ashes: '#contacts',
                      };
                      const selector = sectionMap[chapter.id];
                      const targetEl = selector
                        ? (document.querySelector(selector) as HTMLElement | null)
                        : null;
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
        <PerfHud
          getCameraActive={() =>
            !isRm && Boolean(cameraCacheRef.current?.isCameraActive())
          }
        />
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
        onSelectChapter={(chapter) => setModal({ type: 'chapter', chapter })}
      />

      <DetailPanel
        items={detailState?.items ?? []}
        activeIndex={detailState?.index ?? null}
        onChangeIndex={(nextIdx) =>
          setDetailState((prev) => (prev ? { ...prev, index: nextIdx } : null))
        }
        onClose={handleCloseDetail}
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
