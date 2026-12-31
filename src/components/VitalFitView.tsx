import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  Dumbbell,
  Play,
  Activity,
  HeartPulse,
  Timer,
  Apple,
  Footprints,
  Search,
  ChevronRight,
  Eye,
  Calendar,
  X,
  ArrowUpRight,
  BicepsFlexed,
  RotateCcw,
} from 'lucide-react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Article, Category } from '@/types';
import { getSafeImageUrl, cn } from '@/lib/utils';
import { DEFAULT_VITALFIT_LOGO_URL } from '@/lib/constants';
import { Button } from '@/components/ui/button';
import { SPRING_LAYOUT, SPRING_PRESS } from '@/lib/ease';

interface VitalFitViewProps {
  articles: Article[];
  categoryMeta: Category | null;
  loading: boolean;
  logoUrl?: string;
}

interface WorkoutBucket {
  name: string;
  key: string;
  items: Article[];
  videoCount: number;
}

const AUTO_WORKOUT_RULES: { name: string; keywords: string[] }[] = [
  {
    name: 'Cardio & HIIT',
    keywords: ['cardio', 'hiit', 'quema', 'correr', 'running', 'saltar', 'burpee', 'resistencia', 'aerobico', 'aeróbico', 'spinning', 'bici', 'camina'],
  },
  {
    name: 'Pierna & Glúteo',
    keywords: ['pierna', 'gluteo', 'glúteo', 'sentadilla', 'squat', 'zancada', 'femoral', 'cuadricep', 'cuádricep', 'pantorrilla', 'hip thrust'],
  },
  {
    name: 'Tren Superior',
    keywords: ['brazo', 'pecho', 'espalda', 'hombro', 'bicep', 'bícep', 'tricep', 'trícep', 'lagartija', 'flexion', 'flexión', 'dominada', 'press', 'remo'],
  },
  {
    name: 'Core & Abdomen',
    keywords: ['abdomen', 'abdominal', 'core', 'plancha', 'crunch', 'oblicuo', 'cintura', 'abs'],
  },
  {
    name: 'Fuerza & Gym',
    keywords: ['fuerza', 'pesa', 'mancuerna', 'barra', 'gym', 'gimnasio', 'hipertrofia', 'musculo', 'músculo', 'full body', 'cuerpo completo', 'circuito', 'rutina'],
  },
  {
    name: 'Movilidad & Yoga',
    keywords: ['movilidad', 'estiramiento', 'yoga', 'pilates', 'flexibilidad', 'postura', 'calentamiento', 'recuperacion', 'recuperación', 'lesion', 'lesión'],
  },
  {
    name: 'Nutrición & Salud',
    keywords: ['nutricion', 'nutrición', 'dieta', 'proteina', 'proteína', 'comida', 'receta', 'hidratacion', 'hidratación', 'suplemento', 'descanso', 'sueno', 'sueño'],
  },
];

function normalizeKey(value: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function safeFormatDate(raw: any): string {
  if (!raw) return '';
  try {
    const d =
      typeof raw.toDate === 'function'
        ? raw.toDate()
        : typeof raw.seconds === 'number'
        ? new Date(raw.seconds * 1000)
        : new Date(raw);
    if (isNaN(d.getTime())) return '';
    return format(d, 'd MMM yyyy', { locale: es });
  } catch {
    return '';
  }
}

export function isVitalFitArticle(article: Pick<Article, 'categories'>): boolean {
  const cats = Array.isArray(article.categories)
    ? article.categories
    : typeof article.categories === 'string'
    ? (article.categories as string).split(',')
    : [];
  return cats.some(
    (c) => typeof c === 'string' && c.trim().toLowerCase().replace(/[\s\-_]/g, '') === 'vitalfit'
  );
}

export function getSectionIcon(sectionName: string) {
  const k = normalizeKey(sectionName);
  if (k.includes('cardio') || k.includes('hiit') || k.includes('quema')) return Activity;
  if (k.includes('pierna') || k.includes('gluteo') || k.includes('correr') || k.includes('running')) return Footprints;
  if (k.includes('superior') || k.includes('brazo') || k.includes('pecho') || k.includes('espalda') || k.includes('hombro')) return BicepsFlexed;
  if (k.includes('core') || k.includes('abdomen') || k.includes('abs')) return Timer;
  if (k.includes('movilidad') || k.includes('yoga') || k.includes('salud') || k.includes('estiramiento')) return HeartPulse;
  if (k.includes('nutricion') || k.includes('dieta') || k.includes('comida') || k.includes('proteina')) return Apple;
  return Dumbbell;
}

/**
 * Resolves workout section(s) for a VitalFIT article:
 * 1. Explicit subcategories assigned in Admin (highest priority).
 * 2. Automatic keyword classification from title, summary & tags so videos immediately organize into sections.
 */
export function resolveArticleSections(article: Article, officialSubcatNames: string[] = []): string[] {
  if (Array.isArray(article.subcategories) && article.subcategories.length > 0) {
    const cleanSubs = article.subcategories.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);
    if (cleanSubs.length > 0) {
      return cleanSubs.map((sub) => {
        const key = normalizeKey(sub);
        const matchOfficial = officialSubcatNames.find((o) => normalizeKey(o) === key);
        return matchOfficial || sub;
      });
    }
  }

  const haystack = normalizeKey(
    `${article.title || ''} ${article.summary || ''} ${(article.tags || []).join(' ')}`
  );

  for (const rule of AUTO_WORKOUT_RULES) {
    if (rule.keywords.some((kw) => haystack.includes(normalizeKey(kw)))) {
      return [rule.name];
    }
  }

  return ['Rutinas Generales'];
}

function WorkoutCard({
  article,
  sectionLabel,
  compact = false,
}: {
  article: Article;
  sectionLabel: string;
  compact?: boolean;
}) {
  const dateLabel = safeFormatDate(article.createdAt);
  const views = Math.max(0, Number(article.views) || 0);
  const hasVideo = Boolean(article.videoUrl);

  return (
    <Link
      to={`/nota/${article.slug}`}
      className={cn(
        'group flex flex-col h-full overflow-hidden rounded-lg bg-[#0B1F3A] border border-[#1A3B66] hover:border-[#F5C518] transition-colors active:scale-[0.985]',
        compact && 'w-[78vw] max-w-[300px] sm:w-auto sm:max-w-none shrink-0 snap-start'
      )}
    >
      {/* Thumbnail */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#061529]">
        <img
          src={getSafeImageUrl(article.imageUrl)}
          alt={article.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover opacity-90 transition-transform duration-500 group-hover:scale-105 group-hover:opacity-100"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1F3A]/90 via-[#0B1F3A]/15 to-transparent" />

        {hasVideo && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-md bg-[#C8102E] text-white transition-transform duration-200 group-hover:scale-110 group-hover:bg-[#F5C518] group-hover:text-[#062852]">
              <Play className="h-5 w-5 fill-current ml-0.5" />
            </span>
          </div>
        )}

        <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center rounded-sm bg-[#062852]/90 border border-[#F5C518]/45 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#F5C518] truncate max-w-[70%]">
            {sectionLabel}
          </span>
          {hasVideo && (
            <span className="inline-flex items-center rounded-sm bg-[#C8102E] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-white shrink-0">
              Video
            </span>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="flex flex-1 flex-col justify-between p-4 gap-3">
        <div className="space-y-1.5">
          <h3 className="text-[15px] sm:text-base font-black uppercase leading-[1.18] tracking-tight text-white group-hover:text-[#F5C518] transition-colors line-clamp-2 break-words">
            {article.title}
          </h3>
          {article.summary && (
            <p className="text-xs text-slate-300/85 line-clamp-2 leading-relaxed">
              {article.summary}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between pt-2.5 border-t border-[#1A3B66] text-[10px] font-bold uppercase tracking-wider text-slate-300/80">
          <div className="flex items-center gap-2.5 min-w-0">
            {dateLabel && (
              <span className="inline-flex items-center gap-1 truncate">
                <Calendar className="h-3 w-3 text-[#F5C518] shrink-0" />
                {dateLabel}
              </span>
            )}
            {views > 0 && (
              <span className="inline-flex items-center gap-1 shrink-0">
                <Eye className="h-3 w-3 text-slate-400" />
                {views.toLocaleString('es-MX')}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-0.5 text-[#F5C518] font-black shrink-0">
            Ver
            <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </div>
      </div>
    </Link>
  );
}

export default function VitalFitView({ articles, categoryMeta, loading, logoUrl }: VitalFitViewProps) {
  const [activeSection, setActiveSection] = useState<string>('Todas');
  const [onlyVideos, setOnlyVideos] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const resolvedLogoUrl = (logoUrl && logoUrl.trim()) || DEFAULT_VITALFIT_LOGO_URL;

  const officialSubcats = useMemo(
    () => (categoryMeta?.subcategories || []).map((s) => s.trim()).filter(Boolean),
    [categoryMeta]
  );

  // Build categorized buckets using official Admin subcategories + auto-detected workout sections
  const { buckets, articleSectionMap, totalVideos } = useMemo(() => {
    const map = new Map<string, WorkoutBucket>();
    const sectionByArtId = new Map<string, string>();
    let vidCount = 0;

    officialSubcats.forEach((name) => {
      const key = normalizeKey(name);
      if (key && !map.has(key)) {
        map.set(key, { name, key, items: [], videoCount: 0 });
      }
    });

    articles.forEach((art) => {
      if (art.videoUrl) vidCount += 1;
      const sections = resolveArticleSections(art, officialSubcats);
      sectionByArtId.set(art.id, sections[0]);

      sections.forEach((secName) => {
        const key = normalizeKey(secName);
        if (!key) return;
        const existing = map.get(key);
        if (existing) {
          existing.items.push(art);
          if (art.videoUrl) existing.videoCount += 1;
        } else {
          map.set(key, {
            name: secName,
            key,
            items: [art],
            videoCount: art.videoUrl ? 1 : 0,
          });
        }
      });
    });

    const populated = Array.from(map.values())
      .filter((b) => b.items.length > 0)
      .sort((a, b) => {
        const aOfficial = officialSubcats.some((o) => normalizeKey(o) === a.key);
        const bOfficial = officialSubcats.some((o) => normalizeKey(o) === b.key);
        if (aOfficial !== bOfficial) return aOfficial ? -1 : 1;
        return b.items.length - a.items.length;
      });

    return { buckets: populated, articleSectionMap: sectionByArtId, totalVideos: vidCount };
  }, [articles, officialSubcats]);

  const filteredArticles = useMemo(() => {
    const q = normalizeKey(searchQuery);
    const activeKey = normalizeKey(activeSection);

    return articles.filter((art) => {
      if (onlyVideos && !art.videoUrl) return false;

      if (activeSection !== 'Todas') {
        const targetBucket = buckets.find((b) => b.key === activeKey);
        if (!targetBucket || !targetBucket.items.some((item) => item.id === art.id)) {
          return false;
        }
      }

      if (q) {
        const haystack = normalizeKey(
          `${art.title || ''} ${art.summary || ''} ${(art.tags || []).join(' ')} ${articleSectionMap.get(art.id) || ''}`
        );
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [articles, activeSection, onlyVideos, searchQuery, buckets, articleSectionMap]);

  const isGroupedMode =
    activeSection === 'Todas' &&
    !searchQuery.trim() &&
    !onlyVideos &&
    buckets.length >= 2;

  const featuredRoutine =
    filteredArticles.find((a) => Boolean(a.videoUrl)) || filteredArticles[0] || null;

  const clearFilters = () => {
    setActiveSection('Todas');
    setOnlyVideos(false);
    setSearchQuery('');
  };

  return (
    <div className="space-y-6 sm:space-y-8 w-full min-w-0">
      {/* Unified Professional VitalFIT Masthead — no tags, no heavy stacked boxes */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {/* Precision top brand accent line: Royal Blue · Crimson · Gold */}
        <div className="flex h-[3px] w-full">
          <div className="flex-[2] bg-[#004C97]" />
          <div className="flex-1 bg-[#C8102E]" />
          <div className="flex-1 bg-[#F5C518]" />
        </div>

        {/* Main Header Row: Logo + Editorial Title & Hairline Metrics */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-4 lg:gap-8 px-2.5 py-5 sm:px-8 sm:py-7">
          {/* Official VitalFIT Logo — nearly full width on mobile, unchanged on desktop */}
          <div className="flex justify-center lg:justify-start shrink-0 w-full lg:w-auto">
            <img
              src={resolvedLogoUrl}
              alt="VitalFIT · Zapotlán Gráfico con Vania Alfaro"
              referrerPolicy="no-referrer"
              className="w-[96%] h-auto max-h-[220px] sm:w-[80%] sm:max-h-[200px] lg:w-auto lg:h-[116px] lg:max-w-[300px] lg:max-h-none object-contain"
            />
          </div>

          <div className="hidden lg:block h-16 w-px bg-slate-200 shrink-0" aria-hidden="true" />

          {/* Clean editorial heading + typographic metrics (zero tags / zero stat boxes) */}
          <div className="flex-1 min-w-0 text-center lg:text-left px-2.5 lg:px-0 space-y-2">
            <h1 className="text-xl sm:text-2xl lg:text-[1.75rem] font-black tracking-tight text-[#062852] leading-tight">
              Entrenamiento con Vania Alfaro
            </h1>

            {/* Quiet inline hairline stats */}
            <div className="pt-1 flex items-center justify-center lg:justify-start gap-4 sm:gap-5 text-xs text-slate-500">
              <span>
                <strong className="font-bold tabular-nums text-[#062852]">
                  {loading ? '—' : articles.length}
                </strong>{' '}
                {articles.length === 1 ? 'rutina' : 'rutinas'}
              </span>
              <span className="h-3 w-px bg-slate-200" aria-hidden="true" />
              <span>
                <strong className="font-bold tabular-nums text-[#062852]">
                  {loading ? '—' : totalVideos}
                </strong>{' '}
                {totalVideos === 1 ? 'video' : 'videos'}
              </span>
              <span className="h-3 w-px bg-slate-200" aria-hidden="true" />
              <span>
                <strong className="font-bold tabular-nums text-[#062852]">
                  {loading ? '—' : buckets.length}
                </strong>{' '}
                {buckets.length === 1 ? 'sección' : 'secciones'}
              </span>
            </div>
          </div>
        </div>

        {/* Minimal integrated toolbar: Search + clean segmented filter */}
        <div className="border-t border-slate-100 bg-slate-50/75 px-4 py-3 sm:px-8 flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar rutina, músculo o ejercicio..."
              className="w-full h-10 pl-10 pr-9 rounded-md border border-slate-200 bg-white text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#004C97] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Limpiar búsqueda"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Filtrar por tipo de contenido"
            className="inline-flex h-10 shrink-0 items-center rounded-md border border-slate-200 bg-white p-0.5 self-start sm:self-auto"
          >
            <button
              type="button"
              onClick={() => setOnlyVideos(false)}
              className={cn(
                'h-full rounded-[5px] px-3.5 text-[11px] font-bold tracking-tight transition-colors cursor-pointer',
                !onlyVideos
                  ? 'bg-[#004C97] text-white'
                  : 'text-slate-600 hover:text-[#062852]'
              )}
            >
              Todo
            </button>
            <button
              type="button"
              onClick={() => setOnlyVideos(true)}
              className={cn(
                'inline-flex h-full items-center gap-1.5 rounded-[5px] px-3.5 text-[11px] font-bold tracking-tight transition-colors cursor-pointer',
                onlyVideos
                  ? 'bg-[#004C97] text-white'
                  : 'text-slate-600 hover:text-[#062852]'
              )}
            >
              <Play className="h-3 w-3 fill-current" />
              Videos ({loading ? 0 : totalVideos})
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <div className="space-y-4 animate-pulse">
          <div className="flex gap-2 overflow-hidden">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-10 w-28 rounded-md bg-slate-200 shrink-0" />
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-72 rounded-lg bg-slate-200" />
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Swipeable Workout Section Filter Bar */}
          {buckets.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-[#062852]">
                  Secciones de entrenamiento
                </span>
                {buckets.length > 2 && (
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 sm:hidden">
                    Desliza ›
                  </span>
                )}
              </div>

              <div className="-mx-4 px-4 sm:mx-0 sm:px-0 flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  transition={SPRING_PRESS}
                  onClick={() => setActiveSection('Todas')}
                  className={cn(
                    'inline-flex h-10 shrink-0 items-center gap-2 rounded-md border px-3.5 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer',
                    activeSection === 'Todas'
                      ? 'border-[#004C97] bg-[#004C97] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-[#004C97] hover:text-[#004C97]'
                  )}
                >
                  <span>Todas</span>
                  <span
                    className={cn(
                      'rounded-sm px-1.5 py-0.5 font-mono text-[10px] leading-none',
                      activeSection === 'Todas' ? 'bg-[#F5C518] text-[#062852]' : 'bg-slate-100 text-slate-600'
                    )}
                  >
                    {articles.length}
                  </span>
                </motion.button>

                {buckets.map((bucket) => {
                  const Icon = getSectionIcon(bucket.name);
                  const isSelected = normalizeKey(activeSection) === bucket.key;

                  return (
                    <motion.button
                      key={bucket.key}
                      type="button"
                      layout
                      whileTap={{ scale: 0.95 }}
                      transition={SPRING_LAYOUT}
                      onClick={() => setActiveSection(bucket.name)}
                      className={cn(
                        'inline-flex h-10 shrink-0 items-center gap-2 rounded-md border px-3.5 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap',
                        isSelected
                          ? 'border-[#004C97] bg-[#004C97] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-[#004C97] hover:text-[#004C97]'
                      )}
                    >
                      <Icon className={cn('h-3.5 w-3.5 shrink-0 stroke-[2.2]', isSelected ? 'text-[#F5C518]' : 'text-[#004C97]')} />
                      <span>{bucket.name}</span>
                      <span
                        className={cn(
                          'rounded-sm px-1.5 py-0.5 font-mono text-[10px] leading-none',
                          isSelected ? 'bg-[#F5C518] text-[#062852]' : 'bg-slate-100 text-slate-600'
                        )}
                      >
                        {bucket.items.length}
                      </span>
                    </motion.button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Main Content */}
          {filteredArticles.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-14 px-6 text-center space-y-3">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-md bg-[#062852] text-[#F5C518]">
                <Dumbbell className="h-7 w-7" />
              </div>
              <p className="text-lg font-black uppercase tracking-tight text-[#062852]">
                {articles.length === 0 ? 'Próximamente nuevas rutinas' : 'Sin coincidencias'}
              </p>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                {articles.length === 0
                  ? 'Aún no hay videos o artículos publicados en VitalFIT.'
                  : 'Prueba otra sección o limpia los filtros de búsqueda.'}
              </p>
              {(activeSection !== 'Todas' || onlyVideos || searchQuery) && (
                <Button
                  type="button"
                  onClick={clearFilters}
                  className="mt-2 h-10 rounded-md bg-[#004C97] hover:bg-[#062852] text-white font-black uppercase text-[10px] tracking-widest px-5 cursor-pointer"
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  Ver todas las rutinas
                </Button>
              )}
            </div>
          ) : isGroupedMode ? (
            <div className="space-y-8 sm:space-y-10">
              {/* Featured Lead Workout Poster */}
              {featuredRoutine && (
                <Link
                  to={`/nota/${featuredRoutine.slug}`}
                  className="group relative block overflow-hidden rounded-xl bg-[#062852] border-2 border-[#004C97] hover:border-[#F5C518] transition-colors aspect-[4/3] sm:aspect-[21/9]"
                >
                  <img
                    src={getSafeImageUrl(featuredRoutine.imageUrl)}
                    alt={featuredRoutine.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover opacity-80 transition-transform duration-700 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#062852] via-[#062852]/50 to-transparent" />

                  <div className="absolute top-3.5 left-3.5 right-3.5 sm:top-5 sm:left-5 sm:right-5 flex items-center justify-between gap-2">
                    <span className="rounded-sm bg-[#F5C518] px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[#062852]">
                      Destacada · {articleSectionMap.get(featuredRoutine.id) || 'VitalFIT'}
                    </span>
                    {featuredRoutine.videoUrl && (
                      <span className="inline-flex items-center gap-1 rounded-sm bg-[#C8102E] px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-white">
                        <Play className="h-3 w-3 fill-white" />
                        Video
                      </span>
                    )}
                  </div>

                  <div className="absolute bottom-0 inset-x-0 p-5 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div className="space-y-1.5 max-w-2xl">
                      <h2 className="text-xl sm:text-3xl lg:text-4xl font-black uppercase leading-[1.08] tracking-tight text-white group-hover:text-[#F5C518] transition-colors line-clamp-2">
                        {featuredRoutine.title}
                      </h2>
                      {featuredRoutine.summary && (
                        <p className="hidden sm:block text-sm text-slate-200 line-clamp-2">
                          {featuredRoutine.summary}
                        </p>
                      )}
                    </div>
                    <span className="inline-flex self-start sm:self-auto items-center gap-1.5 rounded-md bg-[#C8102E] group-hover:bg-[#F5C518] px-4 py-2.5 text-[10px] font-black uppercase tracking-widest text-white group-hover:text-[#062852] shrink-0 transition-colors">
                      {featuredRoutine.videoUrl ? 'Ver rutina' : 'Abrir guía'}
                      <ArrowUpRight className="h-4 w-4" />
                    </span>
                  </div>
                </Link>
              )}

              {/* Grouped Shelves per Workout Section */}
              {buckets.map((bucket) => {
                const Icon = getSectionIcon(bucket.name);
                return (
                  <section key={bucket.key} className="space-y-3.5">
                    <div className="flex items-center justify-between gap-3 border-b-2 border-[#004C97] pb-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#004C97] text-[#F5C518] shrink-0">
                          <Icon className="h-4 w-4 stroke-[2.2]" />
                        </span>
                        <div className="min-w-0">
                          <h2 className="text-base sm:text-xl font-black uppercase tracking-tight text-[#062852] leading-none truncate">
                            {bucket.name}
                          </h2>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mt-0.5">
                            {bucket.items.length} {bucket.items.length === 1 ? 'rutina' : 'rutinas'}
                            {bucket.videoCount > 0 && ` · ${bucket.videoCount} en video`}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveSection(bucket.name)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#004C97] bg-white hover:bg-[#C8102E] hover:border-[#C8102E] hover:text-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#004C97] transition-colors shrink-0 cursor-pointer"
                      >
                        Ver sección
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Mobile horizontal snap rail, Desktop 3-column grid */}
                    <div className="-mx-4 px-4 flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-5 sm:overflow-visible">
                      {bucket.items.slice(0, 6).map((art) => (
                        <WorkoutCard
                          key={`${bucket.key}-${art.id}`}
                          article={art}
                          sectionLabel={bucket.name}
                          compact
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <p className="text-xs font-black uppercase tracking-wider text-[#062852]">
                  {activeSection === 'Todas' ? 'Resultados' : activeSection}{' '}
                  <span className="text-slate-400">({filteredArticles.length})</span>
                </p>
                {(activeSection !== 'Todas' || onlyVideos || searchQuery) && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-[10px] font-black uppercase tracking-wider text-[#C8102E] hover:text-[#062852] underline cursor-pointer"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>

              <div className="grid gap-4 sm:gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
                {filteredArticles.map((art) => (
                  <WorkoutCard
                    key={art.id}
                    article={art}
                    sectionLabel={
                      activeSection === 'Todas'
                        ? articleSectionMap.get(art.id) || 'VitalFIT'
                        : activeSection
                    }
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
