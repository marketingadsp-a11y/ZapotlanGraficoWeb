import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, query, orderBy, limit, onSnapshot, addDoc, Timestamp } from 'firebase/firestore';
import { db } from '@/firebase';
import { Article } from '@/types';
import PublicLayout from '@/components/Layout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { motion, AnimatePresence } from 'motion/react';
import { getSafeImageUrl, cn } from '@/lib/utils';
import {
  Play,
  Clock,
  ChevronRight,
  ArrowUpRight,
  Sparkles,
  Mail,
  CheckCircle2,
  AlertCircle,
  BookOpen,
} from 'lucide-react';
import { useSettings } from '@/lib/SettingsContext';
import { dataCache } from '@/lib/dataCache';
import Secciones from '@/components/Secciones';
import PromoAd from '@/components/PromoAd';
import { toast } from 'sonner';

function safeToDate(raw: any): Date | null {
  if (!raw) return null;
  if (typeof raw.toDate === 'function') {
    const d = raw.toDate();
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw.seconds === 'number') {
    return new Date(raw.seconds * 1000);
  }
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function formatShortDate(raw: any): string {
  const d = safeToDate(raw);
  if (!d) return '';
  return format(d, 'd MMM', { locale: es });
}

function estimateReadingMinutes(content?: string, summary?: string): number {
  const text = `${summary || ''} ${content || ''}`.trim();
  if (!text) return 1;
  const words = text.split(/\s+/).length;
  return Math.max(1, Math.min(15, Math.round(words / 200)));
}

function getPrimaryCategory(article: Article): string {
  if (Array.isArray(article.categories) && article.categories.length > 0) {
    return article.categories[0] || 'General';
  }
  if (typeof article.categories === 'string' && article.categories) {
    return (article.categories as string).split(',')[0].trim() || 'General';
  }
  return 'General';
}

function HomeSkeleton() {
  return (
    <div className="container mx-auto px-3 sm:px-4 py-4 sm:py-8 space-y-5 sm:space-y-8 max-w-7xl animate-pulse">
      <div className="h-9 w-full rounded-full bg-slate-100" />
      <div className="grid gap-4 lg:gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8 h-[360px] sm:h-[440px] lg:h-[560px] rounded-3xl sm:rounded-[2rem] bg-slate-200/80" />
        <div className="lg:col-span-4 flex lg:flex-col gap-3 overflow-hidden">
          {[0, 1, 2].map((i) => (
            <div key={i} className="w-[78vw] lg:w-full shrink-0 h-24 rounded-2xl bg-slate-100" />
          ))}
        </div>
      </div>
      <div className="flex gap-2 overflow-hidden">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-9 w-20 rounded-full bg-slate-100 shrink-0" />
        ))}
      </div>
      <div className="space-y-3 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-6 sm:space-y-0">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 sm:h-64 rounded-2xl sm:rounded-3xl bg-slate-100" />
        ))}
      </div>
    </div>
  );
}

export default function Home() {
  const { settings } = useSettings();
  const [articles, setArticles] = useState<Article[]>(dataCache.articles);
  const [loading, setLoading] = useState(!dataCache.hasFetchedArticles);
  const [fetchError, setFetchError] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string>('Todas');

  // Working newsletter signup state
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterSending, setNewsletterSending] = useState(false);
  const [newsletterDone, setNewsletterDone] = useState(false);

  useEffect(() => {
    const q = query(
      collection(db, 'articles'),
      orderBy('createdAt', 'desc'),
      limit(24)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const docs = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Article));
        dataCache.articles = docs;
        dataCache.hasFetchedArticles = true;
        setArticles(docs);
        setFetchError(false);
        setLoading(false);
      },
      (err) => {
        console.warn('Error loading home articles:', err.message);
        setFetchError(true);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  // Exclude Facebook articles so they stay exclusively in their dedicated section
  const portalArticles = useMemo(
    () =>
      articles.filter((art) => {
        if (!art.categories) return true;
        if (Array.isArray(art.categories)) {
          return !art.categories.some((c) => typeof c === 'string' && c.trim().toLowerCase() === 'facebook');
        }
        if (typeof art.categories === 'string') {
          return !(art.categories as string).toLowerCase().includes('facebook');
        }
        return true;
      }),
    [articles]
  );

  const featured = portalArticles[0];
  const secondary = portalArticles.slice(1, 4);
  const recentPool = portalArticles.slice(4, 20);

  // Instant client-side category filter pills (0 extra Firestore reads)
  const availableFilterCats = useMemo(() => {
    const counts = new Map<string, number>();
    recentPool.forEach((art) => {
      const cat = getPrimaryCategory(art);
      counts.set(cat, (counts.get(cat) || 0) + 1);
    });
    const sorted = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name]) => name);
    return ['Todas', ...sorted];
  }, [recentPool]);

  const filteredRecent = useMemo(() => {
    if (activeCategory === 'Todas') return recentPool.slice(0, 12);
    return portalArticles
      .filter((art) => getPrimaryCategory(art).toLowerCase() === activeCategory.toLowerCase())
      .slice(0, 9);
  }, [activeCategory, recentPool, portalArticles]);

  const todayFormatted = useMemo(() => {
    try {
      const raw = format(new Date(), "EEEE, d 'de' MMMM", { locale: es });
      return raw.charAt(0).toUpperCase() + raw.slice(1);
    } catch {
      return '';
    }
  }, []);

  const handleNewsletterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newsletterEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      toast.error('Ingresa un correo electrónico válido.');
      return;
    }
    setNewsletterSending(true);
    try {
      await addDoc(collection(db, 'newsletter_emails'), {
        email: cleaned,
        createdAt: Timestamp.now(),
        source: 'home',
      });
      setNewsletterDone(true);
      setNewsletterEmail('');
      toast.success('¡Gracias por suscribirte a Zapotlán Gráfico!');
    } catch (err) {
      console.warn('Newsletter signup error:', err);
      toast.error('No se pudo registrar tu correo en este momento.');
    } finally {
      setNewsletterSending(false);
    }
  };

  if (loading) {
    return (
      <PublicLayout>
        <HomeSkeleton />
      </PublicLayout>
    );
  }

  return (
    <PublicLayout>
      <div className="container mx-auto px-3 sm:px-4 pt-3 pb-10 sm:py-8 space-y-6 sm:space-y-12 w-full max-w-7xl min-w-0">
        {/* Compact Mobile-First Live Bar */}
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="flex items-center justify-between gap-2.5 rounded-full border border-slate-200/80 bg-white/90 backdrop-blur-md pl-2 pr-4 py-1.5 shadow-xs"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#ED1C24] px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-white">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FFF200] animate-pulse" />
              Ahora
            </span>
            {featured ? (
              <Link
                to={`/nota/${featured.slug}`}
                className="truncate text-[11px] sm:text-xs font-bold text-slate-700 hover:text-[#00AEEF] transition-colors"
              >
                {featured.title}
              </Link>
            ) : (
              <span className="truncate text-[11px] font-semibold text-slate-500">
                Zapotlán el Grande y sur de Jalisco
              </span>
            )}
          </div>
          {todayFormatted && (
            <span className="hidden md:inline-flex shrink-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <Clock className="h-3 w-3 text-[#00AEEF]" />
              {todayFormatted}
            </span>
          )}
        </motion.div>

        {/* Secciones Bar */}
        <Secciones articles={articles} />

        {fetchError && portalArticles.length === 0 ? (
          <div className="rounded-3xl border border-amber-200 bg-amber-50/70 p-7 sm:p-12 text-center space-y-3">
            <AlertCircle className="mx-auto h-9 w-9 text-amber-500" />
            <h2 className="text-base sm:text-lg font-black uppercase tracking-tight text-slate-900">
              No pudimos cargar las noticias
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
              Ocurrió un problema temporal al conectar. Intenta de nuevo en unos segundos.
            </p>
            <Button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-2 h-11 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-black uppercase tracking-widest px-6"
            >
              Reintentar
            </Button>
          </div>
        ) : portalArticles.length === 0 ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center space-y-2">
            <BookOpen className="mx-auto h-9 w-9 text-slate-300" />
            <h2 className="text-base sm:text-lg font-black uppercase tracking-tight text-slate-900">
              Próximamente nuevas notas
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              Aún no hay publicaciones disponibles en la portada.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile-First Hero + Swipeable "En Portada" Carousel */}
            <section className="grid gap-4 sm:gap-5 lg:gap-6 lg:grid-cols-12 min-w-0 w-full items-stretch">
              {featured && (
                <motion.div
                  className="lg:col-span-8 group relative overflow-hidden rounded-[1.75rem] sm:rounded-[2rem] bg-slate-950 min-h-[360px] sm:min-h-[440px] lg:min-h-[550px] w-full min-w-0 shadow-lg shadow-slate-900/15"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, ease: 'easeOut' }}
                >
                  <Link
                    to={`/nota/${featured.slug}`}
                    className="block absolute inset-0 active:scale-[0.99] transition-transform"
                  >
                    <img
                      src={getSafeImageUrl(featured.imageUrl)}
                      alt={featured.title}
                      className="h-full w-full object-cover opacity-85 transition-transform duration-700 ease-out group-hover:scale-105"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/50 to-slate-950/15" />

                    {/* Top badges */}
                    <div className="absolute top-3.5 left-3.5 right-3.5 sm:top-6 sm:left-6 sm:right-6 flex items-center justify-between gap-2">
                      <Badge className="bg-[#ED1C24] text-white border-none px-3 py-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest shadow-md">
                        {getPrimaryCategory(featured)}
                      </Badge>
                      {featured.videoUrl && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-950/70 backdrop-blur-md border border-white/20 px-2.5 py-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-[#FFF200]">
                          <Play className="h-3 w-3 fill-[#FFF200]" />
                          Video
                        </span>
                      )}
                    </div>

                    {/* Hero copy — tuned for quick mobile reading */}
                    <div className="absolute bottom-0 left-0 right-0 p-5 sm:p-8 lg:p-11 space-y-2.5 sm:space-y-3.5 min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap text-[10px] font-bold uppercase tracking-wider text-white/80">
                        {formatShortDate(featured.createdAt) && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3 text-[#FFF200]" />
                            {formatShortDate(featured.createdAt)}
                          </span>
                        )}
                        <span>• {estimateReadingMinutes(featured.content, featured.summary)} min</span>
                        {settings.showAuthor !== false && featured.author && (
                          <span className="hidden sm:inline">• {featured.author}</span>
                        )}
                      </div>

                      <h1 className="text-[1.45rem] sm:text-4xl lg:text-[2.75rem] font-black text-white leading-[1.12] tracking-tight group-hover:text-[#FFF200] transition-colors break-words [overflow-wrap:anywhere] max-w-3xl">
                        {featured.title}
                      </h1>

                      <p className="text-slate-200/90 text-xs sm:text-sm lg:text-base line-clamp-2 max-w-2xl font-medium leading-relaxed break-words [overflow-wrap:anywhere]">
                        {featured.summary}
                      </p>

                      <div className="pt-0.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white text-slate-950 px-3.5 py-1.5 sm:px-4 sm:py-2 text-[10px] font-black uppercase tracking-widest shadow-md group-hover:bg-[#FFF200] transition-colors">
                          Leer portada
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </div>
                  </Link>
                </motion.div>
              )}

              {/* Mobile: Swipeable Horizontal Rail · Desktop: Ranked Vertical Editorial Stack */}
              <motion.aside
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.06, ease: 'easeOut' }}
                className="lg:col-span-4 flex flex-col lg:rounded-[2rem] lg:border lg:border-slate-200/80 lg:bg-white lg:shadow-sm lg:overflow-hidden min-w-0 w-full"
              >
                <div className="flex items-center justify-between px-1 pb-2.5 lg:px-6 lg:pt-5 lg:pb-4 lg:border-b lg:border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-[#00AEEF]" />
                    <h2 className="text-[11px] sm:text-xs font-black uppercase tracking-[0.2em] text-slate-900">
                      En Portada
                    </h2>
                  </div>
                  <Link
                    to="/losanfitriones"
                    className="inline-flex items-center gap-0.5 text-[10px] font-black uppercase tracking-wider text-[#00AEEF] hover:text-[#ED1C24] transition-colors"
                  >
                    Periódico
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {/* Horizontal snap scroll on mobile, vertical list on lg+ */}
                <div className="-mx-3 px-3 flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 no-scrollbar lg:mx-0 lg:px-0 lg:pb-0 lg:flex-1 lg:flex-col lg:gap-0 lg:overflow-visible lg:divide-y lg:divide-slate-100">
                  {secondary.map((article, i) => (
                    <Link
                      key={article.id}
                      to={`/nota/${article.slug}`}
                      className="group snap-start shrink-0 w-[80vw] max-w-[310px] lg:w-auto lg:max-w-none lg:flex-1 flex items-center gap-3 p-3.5 lg:p-5 rounded-2xl lg:rounded-none border border-slate-200/80 lg:border-none bg-white shadow-xs lg:shadow-none hover:bg-slate-50/90 active:scale-[0.98] lg:active:scale-100 transition-all min-w-0"
                    >
                      <span className="font-mono text-xl sm:text-2xl font-black text-[#00AEEF]/35 lg:text-slate-200 lg:group-hover:text-[#00AEEF]/50 transition-colors shrink-0 leading-none select-none">
                        0{i + 1}
                      </span>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[9px] font-black uppercase tracking-widest text-[#00AEEF]">
                            {getPrimaryCategory(article)}
                          </span>
                          {formatShortDate(article.createdAt) && (
                            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                              • {formatShortDate(article.createdAt)}
                            </span>
                          )}
                        </div>
                        <h3 className="text-[13px] sm:text-sm font-black leading-snug tracking-tight text-slate-900 group-hover:text-[#ED1C24] transition-colors line-clamp-2 break-words [overflow-wrap:anywhere]">
                          {article.title}
                        </h3>
                      </div>
                      <div className="relative h-16 w-16 sm:h-20 sm:w-20 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                        <img
                          src={getSafeImageUrl(article.imageUrl)}
                          alt={article.title}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
                          referrerPolicy="no-referrer"
                        />
                        {article.videoUrl && (
                          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/30">
                            <Play className="h-3.5 w-3.5 text-[#FFF200] fill-[#FFF200]" />
                          </div>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>

                <div className="hidden lg:block px-5 py-3.5 bg-slate-50/80 border-t border-slate-100">
                  <Link
                    to="/noticias"
                    className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-slate-600 hover:text-[#00AEEF] transition-colors"
                  >
                    <span>Explorar todas las noticias</span>
                    <ChevronRight className="h-4 w-4" />
                  </Link>
                </div>
              </motion.aside>
            </section>

            {/* Banner de Publicidad Interna */}
            <PromoAd type="horizontal" className="my-1" />

            {/* Latest News — Native Compact Feed on Mobile, Magazine Grid on Desktop */}
            <section className="space-y-4 sm:space-y-6 w-full min-w-0">
              <div className="flex items-end justify-between gap-3 border-b border-slate-200/80 pb-3 sm:pb-4">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-6 sm:h-8 w-1.5 bg-[#ED1C24] rounded-full shrink-0" />
                  <div className="min-w-0">
                    <h2 className="text-lg sm:text-3xl font-black uppercase tracking-tighter text-slate-900 leading-none truncate">
                      Últimas Noticias
                    </h2>
                    <p className="hidden sm:block text-[11px] font-semibold text-slate-400 mt-1">
                      Cobertura actualizada de Zapotlán y la región sur de Jalisco
                    </p>
                  </div>
                </div>

                <Link
                  to="/noticias"
                  className="group inline-flex items-center gap-1 text-[10px] sm:text-xs font-black uppercase tracking-widest text-[#00AEEF] hover:text-[#ED1C24] shrink-0 transition-colors py-1"
                >
                  <span>Ver todas</span>
                  <ChevronRight className="h-3.5 w-3.5 sm:h-4 sm:w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </div>

              {/* Edge-to-edge swipeable thumb-friendly category pills */}
              {availableFilterCats.length > 2 && (
                <div className="-mx-3 px-3 sm:mx-0 sm:px-0 flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {availableFilterCats.map((cat) => {
                    const isActive = activeCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveCategory(cat)}
                        className={cn(
                          'relative shrink-0 rounded-full min-h-[38px] px-4 py-2 text-[10px] sm:text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer active:scale-95',
                          isActive
                            ? 'text-white'
                            : 'bg-white border border-slate-200/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        )}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="home-category-pill"
                            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                            className="absolute inset-0 rounded-full bg-slate-900 shadow-sm"
                          />
                        )}
                        <span className="relative z-10">{cat}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Rhythmic Editorial Feed: Immersive Poster → 2-Up Visual Pair → Unified Newspaper Index */}
              <AnimatePresence mode="wait">
                {(() => {
                  const leadItem = filteredRecent[0];
                  const pairItems = filteredRecent.slice(1, 3);
                  const indexItems = filteredRecent.slice(3);

                  return (
                    <motion.div
                      key={activeCategory}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.2 }}
                      className="space-y-4 sm:space-y-6 w-full min-w-0"
                    >
                      {/* 1. Immersive Photo Poster Card */}
                      {leadItem && (
                        <motion.div
                          initial={{ opacity: 0, y: 12 }}
                          whileInView={{ opacity: 1, y: 0 }}
                          viewport={{ once: true, amount: 0.15 }}
                          transition={{ duration: 0.32 }}
                        >
                          <Link
                            to={`/nota/${leadItem.slug}`}
                            className="group relative block overflow-hidden rounded-[1.5rem] sm:rounded-[2rem] bg-slate-950 aspect-[4/3] sm:aspect-[21/9] shadow-md shadow-slate-900/10 active:scale-[0.99] transition-transform"
                          >
                            <img
                              src={getSafeImageUrl(leadItem.imageUrl)}
                              alt={leadItem.title}
                              loading="lazy"
                              className="h-full w-full object-cover opacity-90 transition-transform duration-700 ease-out group-hover:scale-105"
                              referrerPolicy="no-referrer"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/45 to-transparent" />

                            <div className="absolute top-3.5 left-3.5 right-3.5 sm:top-5 sm:left-5 sm:right-5 flex items-center justify-between gap-2">
                              <Badge className="bg-[#00AEEF] text-white border-none text-[9px] font-black uppercase tracking-widest px-3 py-1 shadow-sm">
                                {getPrimaryCategory(leadItem)}
                              </Badge>
                              {leadItem.videoUrl && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-950/75 backdrop-blur-md border border-white/20 px-2.5 py-1 text-[9px] font-black uppercase tracking-widest text-[#FFF200]">
                                  <Play className="h-3 w-3 fill-[#FFF200]" />
                                  Video
                                </span>
                              )}
                            </div>

                            <div className="absolute bottom-0 left-0 right-0 p-4 sm:p-7 lg:p-9 space-y-1.5 sm:space-y-2.5">
                              <div className="flex items-center gap-2 text-[9.5px] sm:text-[10px] font-bold uppercase tracking-wider text-white/80">
                                {formatShortDate(leadItem.createdAt) && (
                                  <span>{formatShortDate(leadItem.createdAt)}</span>
                                )}
                                <span>• {estimateReadingMinutes(leadItem.content, leadItem.summary)} min</span>
                              </div>
                              <h3 className="text-lg sm:text-2xl lg:text-3xl font-black text-white leading-[1.15] tracking-tight group-hover:text-[#FFF200] transition-colors line-clamp-2 max-w-3xl break-words [overflow-wrap:anywhere]">
                                {leadItem.title}
                              </h3>
                              <p className="hidden sm:block text-sm text-slate-200/90 line-clamp-2 max-w-2xl font-medium leading-relaxed">
                                {leadItem.summary}
                              </p>
                            </div>
                          </Link>
                        </motion.div>
                      )}

                      {/* 2. Side-by-Side 2-Up Visual Covers (even on mobile!) */}
                      {pairItems.length > 0 && (
                        <div className={cn('grid gap-3 sm:gap-5', pairItems.length === 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2')}>
                          {pairItems.map((article, i) => {
                            const primaryCat = getPrimaryCategory(article);
                            const dateStr = formatShortDate(article.createdAt);

                            return (
                              <motion.div
                                key={article.id}
                                initial={{ opacity: 0, y: 10 }}
                                whileInView={{ opacity: 1, y: 0 }}
                                viewport={{ once: true, amount: 0.12 }}
                                transition={{ delay: i * 0.05, duration: 0.28 }}
                                className="min-w-0"
                              >
                                <Link
                                  to={`/nota/${article.slug}`}
                                  className="group flex flex-col gap-2 sm:gap-2.5 h-full active:scale-[0.98] transition-transform"
                                >
                                  <div className="relative aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden rounded-2xl bg-slate-100 shadow-xs">
                                    <img
                                      src={getSafeImageUrl(article.imageUrl)}
                                      alt={article.title}
                                      loading="lazy"
                                      className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
                                      referrerPolicy="no-referrer"
                                    />
                                    {article.videoUrl && (
                                      <div className="absolute bottom-2 right-2 h-7 w-7 sm:h-9 sm:w-9 rounded-full bg-[#FFF200] flex items-center justify-center shadow-md">
                                        <Play className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-slate-950 fill-slate-950 ml-0.5" />
                                      </div>
                                    )}
                                  </div>
                                  <div className="space-y-1 px-0.5 min-w-0">
                                    <div className="flex items-center gap-1.5 text-[9px] sm:text-[10px] font-black uppercase tracking-wider min-w-0">
                                      <span className="text-[#ED1C24] truncate">{primaryCat}</span>
                                      {dateStr && (
                                        <span className="text-slate-400 font-bold shrink-0">• {dateStr}</span>
                                      )}
                                    </div>
                                    <h3 className="text-[13px] sm:text-base lg:text-lg font-black leading-[1.22] tracking-tight text-slate-900 group-hover:text-[#00AEEF] transition-colors line-clamp-3 sm:line-clamp-2 break-words [overflow-wrap:anywhere]">
                                      {article.title}
                                    </h3>
                                  </div>
                                </Link>
                              </motion.div>
                            );
                          })}
                        </div>
                      )}

                      {/* 3. Unified Editorial Newspaper Sheet (hairline dividers, left thumbnails, 2-col index on desktop) */}
                      {indexItems.length > 0 && (
                        <div className="rounded-3xl bg-white border border-slate-200/80 shadow-xs overflow-hidden divide-y divide-slate-100 lg:divide-y-0 lg:grid lg:grid-cols-2 lg:gap-x-8 lg:px-7 lg:py-3">
                          {indexItems.map((article, idx) => {
                            const primaryCat = getPrimaryCategory(article);
                            const dateStr = formatShortDate(article.createdAt);
                            const readMin = estimateReadingMinutes(article.content, article.summary);

                            return (
                              <motion.div
                                key={article.id}
                                initial={{ opacity: 0, y: 8 }}
                                whileInView={{ opacity: 1, y: 0 }}
                                viewport={{ once: true, amount: 0.1 }}
                                transition={{ delay: Math.min(idx * 0.025, 0.18), duration: 0.25 }}
                                className="lg:border-b lg:border-slate-100 lg:[&:nth-last-child(-n+2)]:border-b-0 min-w-0"
                              >
                                <Link
                                  to={`/nota/${article.slug}`}
                                  className="group flex items-center gap-3.5 sm:gap-4 p-3.5 sm:p-4 lg:px-0 lg:py-5 hover:bg-slate-50/70 lg:hover:bg-transparent active:bg-slate-50 transition-colors min-w-0"
                                >
                                  {/* Left crisp thumbnail */}
                                  <div className="relative h-[82px] w-[106px] sm:h-[94px] sm:w-[134px] shrink-0 overflow-hidden rounded-2xl bg-slate-100">
                                    <img
                                      src={getSafeImageUrl(article.imageUrl)}
                                      alt={article.title}
                                      loading="lazy"
                                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                                      referrerPolicy="no-referrer"
                                    />
                                    {article.videoUrl && (
                                      <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25">
                                        <span className="h-7 w-7 rounded-full bg-[#FFF200] flex items-center justify-center shadow">
                                          <Play className="h-3.5 w-3.5 text-slate-950 fill-slate-950 ml-0.5" />
                                        </span>
                                      </div>
                                    )}
                                  </div>

                                  {/* Editorial text block */}
                                  <div className="flex-1 min-w-0 space-y-1 sm:space-y-1.5">
                                    <div className="flex items-center gap-1.5 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-400 flex-wrap">
                                      <span className="inline-flex items-center gap-1 font-black text-[#00AEEF]">
                                        <span className="h-1.5 w-1.5 rounded-full bg-[#00AEEF]" />
                                        {primaryCat}
                                      </span>
                                      {dateStr && <span>• {dateStr}</span>}
                                      <span className="hidden sm:inline">• {readMin} min</span>
                                    </div>
                                    <h3 className="text-[13.5px] sm:text-[15.5px] font-black leading-[1.24] tracking-tight text-slate-900 group-hover:text-[#ED1C24] transition-colors line-clamp-3 sm:line-clamp-2 break-words [overflow-wrap:anywhere]">
                                      {article.title}
                                    </h3>
                                    <p className="hidden sm:block text-xs text-slate-500 line-clamp-1 font-medium">
                                      {article.summary}
                                    </p>
                                  </div>

                                  <ChevronRight className="h-4 w-4 text-slate-300 group-hover:text-[#ED1C24] group-hover:translate-x-0.5 transition-all shrink-0 hidden sm:block" />
                                </Link>
                              </motion.div>
                            );
                          })}
                        </div>
                      )}
                    </motion.div>
                  );
                })()}
              </AnimatePresence>

              {/* Mobile bottom CTA to full archive */}
              <div className="sm:hidden pt-1">
                <Link
                  to="/noticias"
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-[11px] font-black uppercase tracking-widest text-slate-800 shadow-2xs active:scale-[0.98] transition-transform"
                >
                  Ver todas las noticias
                  <ChevronRight className="h-4 w-4 text-[#00AEEF]" />
                </Link>
              </div>
            </section>
          </>
        )}

        {/* Mobile-First High-Contrast Editorial Newsletter CTA (Functional, 16px input avoids iOS zoom) */}
        <section className="relative overflow-hidden rounded-3xl sm:rounded-[3rem] bg-slate-950 p-6 sm:p-11 lg:p-16 text-white w-full min-w-0 shadow-xl shadow-slate-900/15">
          <div className="absolute -top-24 -right-24 h-64 w-64 rounded-full bg-[#00AEEF]/25 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 h-64 w-64 rounded-full bg-[#ED1C24]/25 blur-3xl pointer-events-none" />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-40 w-80 rounded-full bg-[#FFF200]/10 blur-3xl pointer-events-none" />

          <div className="relative grid lg:grid-cols-12 gap-6 lg:gap-12 items-center min-w-0">
            <div className="lg:col-span-7 space-y-3 sm:space-y-4 min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-[#FFF200]">
                <Sparkles className="h-3 w-3" />
                Boletín gratuito
              </span>
              <h2 className="text-2xl sm:text-4xl lg:text-5xl font-black leading-[1.1] tracking-tighter break-words">
                Las noticias de Zapotlán,{' '}
                <span className="text-[#00AEEF]">directo en tu correo</span>
              </h2>
              <p className="text-xs sm:text-base font-medium text-slate-300 max-w-xl leading-relaxed break-words">
                Recibe nuestras ediciones digitales y coberturas más importantes directo en tu celular.
              </p>
            </div>

            <div className="lg:col-span-5 min-w-0 w-full">
              {newsletterDone ? (
                <div className="flex items-center gap-3 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 p-4 text-emerald-200">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
                  <div className="text-xs sm:text-sm font-bold leading-snug">
                    ¡Listo! Ya quedaste suscrito al boletín de Zapotlán Gráfico.
                  </div>
                </div>
              ) : (
                <form onSubmit={handleNewsletterSubmit} className="space-y-2.5 sm:space-y-3">
                  <div className="relative">
                    <Mail className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type="email"
                      value={newsletterEmail}
                      onChange={(e) => setNewsletterEmail(e.target.value)}
                      placeholder="tu@correo.com"
                      aria-label="Tu correo electrónico"
                      required
                      className="w-full h-12 sm:h-14 rounded-2xl bg-white/10 border border-white/20 pl-11 pr-4 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#00AEEF] focus:border-transparent text-base sm:text-sm font-medium transition-all"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={newsletterSending}
                    className="w-full h-12 sm:h-14 rounded-2xl bg-[#ED1C24] hover:bg-[#ED1C24]/90 text-white font-black uppercase tracking-widest text-xs shadow-lg shadow-[#ED1C24]/25 transition-all active:scale-[0.98]"
                  >
                    {newsletterSending ? 'Registrando...' : 'Suscribirme ahora'}
                  </Button>
                </form>
              )}
            </div>
          </div>
        </section>
      </div>
    </PublicLayout>
  );
}
