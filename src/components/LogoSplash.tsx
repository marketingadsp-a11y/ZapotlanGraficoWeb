import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { useSettings } from '@/lib/SettingsContext';
import { EASE_OUT } from '@/lib/ease';

const STORAGE_KEY = 'zg_splash_last_seen_at';
const CONFIG_CACHE_KEY = 'zg_splash_config_cache';
const DEFAULT_INTERVAL_MINUTES = 60;
const HOLD_DURATION_MS = 1500;
const FLY_DURATION_SEC = 0.65;

interface SplashConfig {
  enabled: boolean;
  mode: 'interval' | 'always';
  intervalMinutes: number;
}

interface FlyTarget {
  x: number;
  y: number;
  scale: number;
}

function readCachedConfig(): SplashConfig {
  try {
    const raw = window.localStorage.getItem(CONFIG_CACHE_KEY);
    if (!raw) {
      return { enabled: true, mode: 'interval', intervalMinutes: DEFAULT_INTERVAL_MINUTES };
    }
    const parsed = JSON.parse(raw) as Partial<SplashConfig>;
    return {
      enabled: parsed.enabled !== false,
      mode: parsed.mode === 'always' ? 'always' : 'interval',
      intervalMinutes:
        typeof parsed.intervalMinutes === 'number' && parsed.intervalMinutes >= 1
          ? parsed.intervalMinutes
          : DEFAULT_INTERVAL_MINUTES,
    };
  } catch {
    return { enabled: true, mode: 'interval', intervalMinutes: DEFAULT_INTERVAL_MINUTES };
  }
}

function writeCachedConfig(config: SplashConfig): void {
  try {
    window.localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

function shouldShowSplash(config: SplashConfig): boolean {
  if (!config.enabled) return false;
  if (config.mode === 'always') return true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return true;
    const lastSeen = Number(raw);
    if (!Number.isFinite(lastSeen) || lastSeen <= 0) return true;
    const cooldownMs = Math.max(1, config.intervalMinutes) * 60 * 1000;
    return Date.now() - lastSeen >= cooldownMs;
  } catch {
    return false;
  }
}

function markSplashSeen(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

function findVisibleHeaderLogo(): HTMLElement | null {
  const candidates = document.querySelectorAll<HTMLElement>('[data-site-logo]');
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    if (
      rect.width > 12 &&
      rect.height > 12 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      Number(style.opacity) > 0.1
    ) {
      return el;
    }
  }
  return null;
}

export default function LogoSplash() {
  const { settings, loading } = useSettings();
  const { pathname } = useLocation();
  const reduceMotion = useReducedMotion();

  const isAdminRoute = pathname.startsWith('/admin');
  const [phase, setPhase] = useState<'idle' | 'hold' | 'fly' | 'done'>(() => {
    if (typeof window === 'undefined') return 'done';
    if (window.location.pathname.startsWith('/admin')) return 'done';
    const initialConfig = readCachedConfig();
    return shouldShowSplash(initialConfig) ? 'hold' : 'done';
  });
  const [settingsReady, setSettingsReady] = useState(false);
  const [flyTarget, setFlyTarget] = useState<FlyTarget | null>(null);
  const logoRef = useRef<HTMLDivElement | null>(null);
  const hasMarkedRef = useRef(false);

  // Sync admin splash settings into local cache for instant zero-flash startup on next visit
  useEffect(() => {
    if (loading) return;
    const liveConfig: SplashConfig = {
      enabled: settings.splashEnabled !== false,
      mode: settings.splashMode === 'always' ? 'always' : 'interval',
      intervalMinutes:
        typeof settings.splashIntervalMinutes === 'number' && settings.splashIntervalMinutes >= 1
          ? settings.splashIntervalMinutes
          : DEFAULT_INTERVAL_MINUTES,
    };
    writeCachedConfig(liveConfig);

    // If admin turned splash off while we are still holding on first visit, dismiss immediately
    if (!liveConfig.enabled && phase === 'hold') {
      setPhase('done');
    }
  }, [loading, settings.splashEnabled, settings.splashMode, settings.splashIntervalMinutes, phase]);

  // Mark seen once the splash starts and lock body scroll during hold phase
  useEffect(() => {
    if (isAdminRoute || phase === 'done' || phase === 'idle') return;
    if (!hasMarkedRef.current) {
      hasMarkedRef.current = true;
      markSplashSeen();
    }

    if (phase === 'hold') {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [phase, isAdminRoute]);

  // Wait briefly for settings so the real logo image is shown (capped at 900ms)
  useEffect(() => {
    if (phase !== 'hold' || settingsReady) return;
    if (!loading) {
      setSettingsReady(true);
      return;
    }
    const cap = window.setTimeout(() => setSettingsReady(true), 900);
    return () => window.clearTimeout(cap);
  }, [phase, loading, settingsReady]);

  // After 1.5s centered hold, measure real header logo and fly directly to it
  useEffect(() => {
    if (phase !== 'hold' || !settingsReady || isAdminRoute) return;

    const timer = window.setTimeout(() => {
      if (reduceMotion) {
        setFlyTarget(null);
        setPhase('fly');
        return;
      }

      const targetEl = findVisibleHeaderLogo();
      const logoEl = logoRef.current;

      if (targetEl && logoEl) {
        const innerEl = (logoEl.firstElementChild as HTMLElement | null) ?? logoEl;
        const startRect = innerEl.getBoundingClientRect();
        const endRect = targetEl.getBoundingClientRect();
        const startCx = startRect.left + startRect.width / 2;
        const startCy = startRect.top + startRect.height / 2;
        const endCx = endRect.left + endRect.width / 2;
        const endCy = endRect.top + endRect.height / 2;

        const scaleX = startRect.width > 0 ? endRect.width / startRect.width : 0.45;
        const scaleY = startRect.height > 0 ? endRect.height / startRect.height : 0.45;
        const scale = Math.max(0.2, Math.min(1, Math.min(scaleX, scaleY)));

        setFlyTarget({
          x: endCx - startCx,
          y: endCy - startCy,
          scale,
        });
      } else {
        setFlyTarget(null);
      }

      setPhase('fly');
    }, HOLD_DURATION_MS);

    return () => window.clearTimeout(timer);
  }, [phase, settingsReady, isAdminRoute, reduceMotion]);

  if (isAdminRoute || phase === 'done' || phase === 'idle') return null;

  const isFlying = phase === 'fly';

  return (
    <motion.div
      aria-hidden="true"
      initial={{ opacity: 1 }}
      animate={{ opacity: isFlying ? 0 : 1 }}
      transition={{
        duration: reduceMotion ? 0.35 : FLY_DURATION_SEC,
        delay: isFlying && !reduceMotion ? 0.08 : 0,
        ease: EASE_OUT,
      }}
      onAnimationComplete={() => {
        if (isFlying) setPhase('done');
      }}
      className={`fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-white ${
        isFlying ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
    >
      {/* Subtle concentric lagoon ripples radiating behind the centered logo */}
      <motion.div
        aria-hidden="true"
        animate={{ opacity: isFlying ? 0 : 1 }}
        transition={{ duration: reduceMotion ? 0.25 : 0.4, ease: EASE_OUT }}
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        {[0, 0.55].map((delay) => (
          <motion.span
            key={delay}
            initial={{ scale: 0.55, opacity: 0 }}
            animate={
              reduceMotion
                ? { scale: 1, opacity: 0.12 }
                : { scale: [0.55, 1.9], opacity: [0, 0.22, 0] }
            }
            transition={
              reduceMotion
                ? { duration: 0.3 }
                : {
                    duration: 2.2,
                    delay,
                    repeat: Infinity,
                    ease: 'easeOut',
                  }
            }
            className="absolute h-48 w-48 sm:h-64 sm:w-64 rounded-full border border-[#00AEEF]"
          />
        ))}
      </motion.div>

      {/* Laguna de Zapotlán & Ciudad Guzmán layered horizon waves */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, y: 20 }}
        animate={{
          opacity: isFlying ? 0 : 1,
          y: isFlying ? 32 : 0,
        }}
        transition={{
          duration: isFlying ? (reduceMotion ? 0.28 : 0.5) : 0.6,
          ease: EASE_OUT,
        }}
        className="pointer-events-none fixed inset-x-0 bottom-0 h-[34vh] min-h-[190px] max-h-[300px] overflow-hidden"
      >
        {/* Soft minimalist silhouette evoking the mountains framing Laguna de Zapotlán */}
        <svg
          viewBox="0 0 1440 220"
          preserveAspectRatio="none"
          className="absolute inset-x-0 bottom-[26%] h-[74%] w-full"
        >
          <path
            d="M0,220 L0,168 L135,142 L265,156 L420,108 L535,134 L690,82 L805,126 L965,102 L1110,148 L1275,120 L1440,158 L1440,220 Z"
            fill="#0284C7"
            fillOpacity="0.06"
          />
        </svg>

        {/* Wave 1 — Back calm lagoon swell */}
        <motion.svg
          viewBox="0 0 2880 220"
          preserveAspectRatio="none"
          animate={reduceMotion ? undefined : { x: ['0%', '-50%'] }}
          transition={{ duration: 14, repeat: Infinity, ease: 'linear' }}
          className="absolute bottom-0 left-0 h-[78%] w-[200%]"
        >
          <path
            d="M0,100 C240,55 480,145 720,100 C960,55 1200,145 1440,100 C1680,55 1920,145 2160,100 C2400,55 2640,145 2880,100 L2880,220 L0,220 Z"
            fill="#00AEEF"
            fillOpacity="0.12"
          />
        </motion.svg>

        {/* Wave 2 — Mid counter-current */}
        <motion.svg
          viewBox="0 0 2880 220"
          preserveAspectRatio="none"
          animate={reduceMotion ? undefined : { x: ['-50%', '0%'] }}
          transition={{ duration: 10.5, repeat: Infinity, ease: 'linear' }}
          className="absolute bottom-0 left-0 h-[70%] w-[200%]"
        >
          <path
            d="M0,126 C180,162 540,90 720,126 C900,162 1260,90 1440,126 C1620,162 1980,90 2160,126 C2340,162 2700,90 2880,126 L2880,220 L0,220 Z"
            fill="#0284C7"
            fillOpacity="0.16"
          />
        </motion.svg>

        {/* Wave 3 — Foreground lagoon crest */}
        <motion.svg
          viewBox="0 0 2880 220"
          preserveAspectRatio="none"
          animate={reduceMotion ? undefined : { x: ['0%', '-50%'] }}
          transition={{ duration: 7.5, repeat: Infinity, ease: 'linear' }}
          className="absolute bottom-0 left-0 h-[62%] w-[200%]"
        >
          <path
            d="M0,152 C240,180 480,124 720,152 C960,180 1200,124 1440,152 C1680,180 1920,124 2160,152 C2400,180 2640,124 2880,152 L2880,220 L0,220 Z"
            fill="#00AEEF"
            fillOpacity="0.22"
          />
          <path
            d="M0,152 C240,180 480,124 720,152 C960,180 1200,124 1440,152 C1680,180 1920,124 2160,152 C2400,180 2640,124 2880,152"
            fill="none"
            stroke="#00AEEF"
            strokeOpacity="0.35"
            strokeWidth="2"
          />
        </motion.svg>
      </motion.div>

      <motion.div
        ref={logoRef}
        initial={reduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.92 }}
        animate={
          isFlying
            ? flyTarget
              ? {
                  x: flyTarget.x,
                  y: flyTarget.y,
                  scale: flyTarget.scale,
                  opacity: 1,
                }
              : { opacity: 0, scale: 0.85 }
            : { x: 0, y: 0, scale: 1, opacity: 1 }
        }
        transition={{
          duration: isFlying ? (reduceMotion ? 0.3 : FLY_DURATION_SEC) : 0.38,
          ease: EASE_OUT,
        }}
        className="relative z-10 flex items-center justify-center px-6"
      >
        {settings.logoUrl ? (
          <img
            src={settings.logoUrl}
            alt={settings.siteName || 'Zapotlán Gráfico'}
            className="h-24 sm:h-32 md:h-36 w-auto max-w-[82vw] sm:max-w-[420px] object-contain"
          />
        ) : settingsReady ? (
          <div className="flex flex-col items-center">
            <span className="text-4xl sm:text-5xl md:text-6xl font-black tracking-tighter leading-none">
              <span className="text-[#00AEEF]">ZAPOTLÁN</span>
              <span className="text-[#ED1C24]">GRÁFICO</span>
            </span>
            <span className="mt-2 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.45em] text-slate-400">
              Periodismo con Identidad
            </span>
          </div>
        ) : null}
      </motion.div>
    </motion.div>
  );
}
