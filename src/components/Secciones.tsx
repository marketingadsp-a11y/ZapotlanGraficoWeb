import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useSettings } from '@/lib/SettingsContext';
import { resolveCategoryIcon } from '@/lib/constants';
import { dataCache } from '@/lib/dataCache';
import { Dock, DockItem, DockSeparator } from '@/components/motion/dock';
import { SPRING_LAYOUT, SPRING_PRESS } from '@/lib/ease';
import { Article } from '@/types';
import { cn } from '@/lib/utils';

interface SeccionesProps {
  currentCategory?: string;
  articles?: Article[];
}

interface SquareStyle {
  box: string;
  icon: string;
  activeBox: string;
  activeText: string;
}

interface DynamicSectionItem {
  name: string;
  key: string;
  views: number;
  count: number;
  score: number;
  isFeatured: boolean;
  isFlagshipExternal: boolean;
}

const MAX_DYNAMIC_ADDITIONS = 6;
const MAX_TOTAL_SECTIONS = 12;

function normalizeCategoryKey(name: string): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function isValidSectionCategory(rawName: string): boolean {
  const trimmed = (rawName || '').trim();
  if (!trimmed) return false;
  // Never turn hashtags (#ciudadguzman) or malformed tokens into section icons
  if (trimmed.startsWith('#')) return false;
  if (trimmed.includes('/') || trimmed.includes('?') || trimmed.includes('#')) return false;
  if (trimmed.length < 2 || trimmed.length > 32) return false;
  return true;
}

function isFlagshipFlipbookCategory(normKey: string): boolean {
  const compact = normKey.replace(/[\s\-_]/g, '');
  return (
    compact === 'losanfitriones' ||
    compact === 'periodico' ||
    compact === 'periodicos' ||
    compact === 'revista'
  );
}

function extractArticleCategories(article: Article): string[] {
  if (!article.categories) return [];
  if (Array.isArray(article.categories)) {
    return article.categories.map((c) => (typeof c === 'string' ? c.trim() : '')).filter(Boolean);
  }
  if (typeof article.categories === 'string') {
    return (article.categories as string)
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
  }
  return [];
}

// Flat minimalist vector square style (rounded-md = slight rounding, zero shadows, zero gradients)
function getSquareStyle(categoryName: string): SquareStyle {
  const clean = normalizeCategoryKey(categoryName);

  if (isFlagshipFlipbookCategory(clean)) {
    return {
      box: 'bg-slate-950 border-slate-950 group-hover:bg-slate-800 group-hover:border-slate-800',
      icon: 'text-[#FFF200]',
      activeBox: 'bg-slate-950 border-slate-950 text-[#FFF200]',
      activeText: 'text-slate-950',
    };
  }
  if (clean === 'facebook') {
    return {
      box: 'bg-white border-slate-200 group-hover:bg-[#1877F2] group-hover:border-[#1877F2]',
      icon: 'text-[#1877F2] group-hover:text-white',
      activeBox: 'bg-[#1877F2] border-[#1877F2] text-white',
      activeText: 'text-[#1877F2]',
    };
  }
  if (clean === 'videos' || clean === 'youtube' || clean === 'video') {
    return {
      box: 'bg-white border-slate-200 group-hover:bg-[#DC2626] group-hover:border-[#DC2626]',
      icon: 'text-[#DC2626] group-hover:text-white',
      activeBox: 'bg-[#DC2626] border-[#DC2626] text-white',
      activeText: 'text-[#DC2626]',
    };
  }
  if (clean === 'policiaca' || clean === 'seguridad' || clean === 'emergencias' || clean === 'alerta') {
    return {
      box: 'bg-white border-slate-200 group-hover:bg-[#ED1C24] group-hover:border-[#ED1C24]',
      icon: 'text-[#ED1C24] group-hover:text-white',
      activeBox: 'bg-[#ED1C24] border-[#ED1C24] text-white',
      activeText: 'text-[#ED1C24]',
    };
  }
  if (clean === 'noticias' || clean === 'general' || clean === 'local') {
    return {
      box: 'bg-white border-slate-200 group-hover:bg-[#00AEEF] group-hover:border-[#00AEEF]',
      icon: 'text-[#00AEEF] group-hover:text-white',
      activeBox: 'bg-[#00AEEF] border-[#00AEEF] text-white',
      activeText: 'text-[#0284C7]',
    };
  }

  return {
    box: 'bg-white border-slate-200 group-hover:bg-slate-900 group-hover:border-slate-900',
    icon: 'text-slate-700 group-hover:text-white',
    activeBox: 'bg-slate-900 border-slate-900 text-white',
    activeText: 'text-slate-900',
  };
}

export const getCategoryTargetUrl = (categoryName: string, customUrl?: string): string => {
  if (customUrl && customUrl.trim()) return customUrl;
  const trimmed = (categoryName || '').trim();
  const clean = trimmed.toLowerCase().replace(/[\s\-_]/g, '');
  if (clean === 'losanfitriones' || clean === 'revista' || clean === 'periodico' || clean === 'periodicos') {
    return '/losanfitriones';
  }
  if (clean === 'noticias') {
    return '/noticias';
  }
  return `/categoria/${encodeURIComponent(trimmed)}`;
};

export default function Secciones({ currentCategory, articles }: SeccionesProps) {
  const { settings, categories } = useSettings();
  const featured = settings.featuredCategories || [];
  const sourceArticles = articles && articles.length > 0 ? articles : dataCache.articles;
  const reduceMotion = useReducedMotion();

  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hasPlayedHintRef = useRef(false);
  const hintRafRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const [scrollMeta, setScrollMeta] = useState({
    canScroll: false,
    progress: 0,
    thumbRatio: 1,
  });

  // Dynamic ranking: pinned featured sections + top active categories by views (65%) and count (35%)
  // Zero extra Firestore reads (uses already-loaded articles or dataCache).
  const dynamicSections = useMemo<DynamicSectionItem[]>(() => {
    const dbNameByKey = new Map<string, string>();
    categories.forEach((c) => {
      if (c.name) dbNameByKey.set(normalizeCategoryKey(c.name), c.name.trim());
    });

    const statsByKey = new Map<string, { displayName: string; views: number; count: number }>();

    sourceArticles.forEach((art) => {
      const artViews = Math.max(0, Number(art.views) || 0);
      const artCats = extractArticleCategories(art);
      const seenInArticle = new Set<string>();

      artCats.forEach((rawCat) => {
        if (!isValidSectionCategory(rawCat)) return;
        const key = normalizeCategoryKey(rawCat);
        if (!key || seenInArticle.has(key)) return;
        seenInArticle.add(key);

        const existing = statsByKey.get(key);
        const preferredName = dbNameByKey.get(key) || rawCat;
        if (existing) {
          existing.views += artViews;
          existing.count += 1;
        } else {
          statsByKey.set(key, {
            displayName: preferredName,
            views: artViews,
            count: 1,
          });
        }
      });
    });

    let maxViews = 0;
    let maxCount = 0;
    statsByKey.forEach((s) => {
      if (s.views > maxViews) maxViews = s.views;
      if (s.count > maxCount) maxCount = s.count;
    });

    const calcScore = (views: number, count: number): number => {
      const vRatio = maxViews > 0 ? views / maxViews : 0;
      const cRatio = maxCount > 0 ? count / maxCount : 0;
      return vRatio * 0.65 + cRatio * 0.35;
    };

    const featuredKeys = new Map<string, number>();
    const itemsMap = new Map<string, DynamicSectionItem>();

    featured.forEach((name, idx) => {
      const cleanName = (name || '').trim();
      if (!isValidSectionCategory(cleanName)) return;
      const key = normalizeCategoryKey(cleanName);
      if (!key || itemsMap.has(key)) return;
      featuredKeys.set(key, idx);

      const stat = statsByKey.get(key);
      const views = stat?.views || 0;
      const count = stat?.count || 0;
      itemsMap.set(key, {
        name: dbNameByKey.get(key) || cleanName,
        key,
        views,
        count,
        score: calcScore(views, count),
        isFeatured: true,
        isFlagshipExternal: isFlagshipFlipbookCategory(key) && count === 0,
      });
    });

    const extraCandidates: DynamicSectionItem[] = [];
    statsByKey.forEach((stat, key) => {
      if (itemsMap.has(key)) return;
      if (stat.count <= 0) return;
      extraCandidates.push({
        name: stat.displayName,
        key,
        views: stat.views,
        count: stat.count,
        score: calcScore(stat.views, stat.count),
        isFeatured: false,
        isFlagshipExternal: false,
      });
    });

    extraCandidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.views !== a.views) return b.views - a.views;
      return b.count - a.count;
    });

    const allowedAdditions = Math.max(
      0,
      Math.min(MAX_DYNAMIC_ADDITIONS, MAX_TOTAL_SECTIONS - itemsMap.size)
    );
    extraCandidates.slice(0, allowedAdditions).forEach((item) => {
      itemsMap.set(item.key, item);
    });

    const allItems = Array.from(itemsMap.values());

    const anchoredFlagships = allItems
      .filter((item) => item.isFlagshipExternal)
      .sort((a, b) => (featuredKeys.get(a.key) ?? 99) - (featuredKeys.get(b.key) ?? 99));

    const dynamicRanked = allItems
      .filter((item) => !item.isFlagshipExternal)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.views !== a.views) return b.views - a.views;
        if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
        return (featuredKeys.get(a.key) ?? 99) - (featuredKeys.get(b.key) ?? 99);
      });

    return [...anchoredFlagships, ...dynamicRanked];
  }, [featured, categories, sourceArticles]);

  const updateScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 4) {
      setScrollMeta({ canScroll: false, progress: 0, thumbRatio: 1 });
      return;
    }
    const thumbRatio = Math.max(0.22, Math.min(0.85, el.clientWidth / el.scrollWidth));
    const progress = Math.max(0, Math.min(1, el.scrollLeft / maxScroll));
    setScrollMeta({ canScroll: true, progress, thumbRatio });
  }, []);

  const cancelHint = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    if (hintRafRef.current !== null) {
      window.cancelAnimationFrame(hintRafRef.current);
      hintRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (currentCategory) return;
    updateScrollMetrics();

    const onResize = () => updateScrollMetrics();
    window.addEventListener('resize', onResize);

    // One-shot gentle swipe nudge on mount so mobile users immediately see the rail scrolls
    const el = scrollRef.current;
    if (
      el &&
      !hasPlayedHintRef.current &&
      !reduceMotion &&
      window.innerWidth < 1024 &&
      el.scrollWidth > el.clientWidth + 12
    ) {
      hasPlayedHintRef.current = true;
      hintTimerRef.current = window.setTimeout(() => {
        const node = scrollRef.current;
        if (!node) return;
        const distance = Math.min(64, node.scrollWidth - node.clientWidth);
        const duration = 950;
        const startTime = performance.now();

        const step = (now: number) => {
          const t = Math.min(1, (now - startTime) / duration);
          const wave = Math.sin(t * Math.PI);
          node.scrollLeft = distance * wave;
          updateScrollMetrics();
          if (t < 1) {
            hintRafRef.current = window.requestAnimationFrame(step);
          } else {
            node.scrollLeft = 0;
            updateScrollMetrics();
            hintRafRef.current = null;
          }
        };

        hintRafRef.current = window.requestAnimationFrame(step);
      }, 650);
    }

    return () => {
      window.removeEventListener('resize', onResize);
      cancelHint();
    };
  }, [currentCategory, dynamicSections.length, updateScrollMetrics, cancelHint, reduceMotion]);

  if (!currentCategory && dynamicSections.length === 0) return null;

  return (
    <section className="w-full min-w-0">
      {currentCategory ? (
        (() => {
          const catDoc = categories.find(
            (c) => normalizeCategoryKey(c.name) === normalizeCategoryKey(currentCategory)
          );
          const Icon = resolveCategoryIcon(currentCategory, catDoc?.icon);
          const style = getSquareStyle(currentCategory);

          return (
            /* Flat @beui/dock with slightly rounded square geometry */
            <Dock
              size={44}
              className="isolate items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-2 py-2 pr-4 shadow-none backdrop-blur-none"
            >
              <DockItem className="rounded-md">
                <Link
                  to="/"
                  aria-label="Volver al inicio"
                  className="group flex h-full w-full items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700 transition-colors hover:border-slate-900 hover:bg-slate-900 hover:text-white active:scale-95"
                >
                  <ArrowLeft className="h-5 w-5 stroke-[2] transition-transform group-hover:-translate-x-0.5" />
                </Link>
              </DockItem>

              <DockSeparator className="mx-0 h-7 bg-slate-200" />

              <DockItem className="rounded-md">
                <div
                  className={cn(
                    'flex h-full w-full items-center justify-center rounded-md border',
                    style.activeBox
                  )}
                >
                  <Icon className="h-5 w-5 stroke-[2]" />
                </div>
              </DockItem>

              <div className="min-w-0 pl-0.5">
                <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400 leading-none">
                  Sección
                </p>
                <p className={cn('text-sm sm:text-base font-black tracking-tight truncate mt-0.5', style.activeText)}>
                  {currentCategory}
                </p>
              </div>
            </Dock>
          );
        })()
      ) : (
        <div className="space-y-2">
          {/* Minimal header row + animated swipe cue */}
          <div className="flex items-center justify-between px-1">
            <span className="text-[10px] font-black uppercase tracking-[0.22em] text-slate-400">
              Secciones
            </span>

            {scrollMeta.canScroll && (
              <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold uppercase tracking-wider text-slate-500 lg:hidden">
                Desliza
                <motion.span
                  animate={reduceMotion ? undefined : { x: [0, 3, 0] }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                  className="inline-flex text-[#00AEEF]"
                >
                  <ChevronRight className="h-3.5 w-3.5 stroke-[2.5]" />
                </motion.span>
              </span>
            )}
          </div>

          {/* Flat square vector icons with slight rounding (rounded-md) + @beui/dock spring motion */}
          <div
            ref={scrollRef}
            onScroll={updateScrollMetrics}
            onTouchStart={cancelHint}
            onPointerDown={cancelHint}
            onWheel={cancelHint}
            onMouseLeave={() => setHoveredKey(null)}
            className="-mx-3 px-3 overflow-x-auto pb-1.5 pt-0.5 no-scrollbar lg:mx-0 lg:px-0 lg:overflow-visible lg:pb-0 lg:pt-0"
          >
            <Dock
              size={52}
              className="isolate flex w-max min-w-full items-start gap-2 rounded-none border-0 bg-transparent px-0 py-0 shadow-none backdrop-blur-none lg:w-full lg:flex-wrap lg:justify-center lg:gap-x-3 lg:gap-y-3 lg:rounded-lg lg:border lg:border-slate-200 lg:bg-white lg:px-4 lg:py-3.5"
            >
              {dynamicSections.map((section, index) => {
                const catDoc = categories.find(
                  (c) => normalizeCategoryKey(c.name) === section.key
                );
                const Icon = resolveCategoryIcon(section.name, catDoc?.icon);
                const style = getSquareStyle(section.name);
                const targetUrl = getCategoryTargetUrl(section.name, catDoc?.customUrl);
                const isHovered = hoveredKey === section.key;
                const tooltipText =
                  section.count > 0
                    ? `${section.name} · ${section.views.toLocaleString('es-MX')} vistas · ${section.count} ${section.count === 1 ? 'nota' : 'notas'}`
                    : section.name;

                return (
                  <motion.div
                    key={section.key}
                    layout={!reduceMotion}
                    initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { ...SPRING_LAYOUT, delay: Math.min(index * 0.02, 0.16) }
                    }
                    onMouseEnter={() => setHoveredKey(section.key)}
                    onFocus={() => setHoveredKey(section.key)}
                    className="relative shrink-0"
                  >
                    {/* Shared @beui gliding square highlight behind hovered item on desktop */}
                    {isHovered && (
                      <motion.span
                        layoutId="secciones-square-pill"
                        transition={reduceMotion ? { duration: 0 } : SPRING_LAYOUT}
                        className="pointer-events-none absolute -inset-1 -z-10 hidden rounded-lg bg-slate-100 lg:block"
                        aria-hidden="true"
                      />
                    )}

                    <Link
                      to={targetUrl}
                      title={tooltipText}
                      className="group flex w-[68px] sm:w-[74px] lg:w-[80px] flex-col items-center gap-1.5 rounded-md py-0.5 select-none outline-none focus-visible:ring-2 focus-visible:ring-[#00AEEF]"
                    >
                      <motion.div
                        whileTap={reduceMotion ? undefined : { scale: 0.92 }}
                        transition={SPRING_PRESS}
                      >
                        <DockItem className="rounded-md">
                          <div
                            className={cn(
                              'flex h-full w-full items-center justify-center rounded-md border transition-colors duration-150',
                              style.box
                            )}
                          >
                            <Icon
                              className={cn(
                                'h-[23px] w-[23px] stroke-[1.9] transition-colors duration-150',
                                style.icon
                              )}
                            />
                          </div>
                        </DockItem>
                      </motion.div>

                      <span className="w-full px-0.5 text-center text-[10.5px] sm:text-[11px] font-semibold leading-[1.15] tracking-tight text-slate-700 group-hover:text-slate-950 line-clamp-2 transition-colors">
                        {section.name}
                      </span>
                    </Link>
                  </motion.div>
                );
              })}
              <div className="w-2 shrink-0 lg:hidden" aria-hidden="true" />
            </Dock>
          </div>

          {/* Flat live scroll progress line (mobile only, shown when scrollable) */}
          {scrollMeta.canScroll && (
            <div className="flex justify-center lg:hidden" aria-hidden="true">
              <div className="relative h-[3px] w-24 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="absolute top-0 bottom-0 rounded-full bg-[#00AEEF] transition-[left,width] duration-75 ease-out"
                  style={{
                    width: `${scrollMeta.thumbRatio * 100}%`,
                    left: `${scrollMeta.progress * (100 - scrollMeta.thumbRatio * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
