import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  deleteDoc,
  doc,
  addDoc,
  updateDoc,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/firebase';
import { Article } from '@/types';
import AdminLayout from '@/components/AdminLayout';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Edit,
  Trash2,
  Eye,
  ExternalLink,
  Plus,
  Search,
  MessageCircle,
  RefreshCw,
  Facebook,
  Youtube,
  X,
  Loader2,
  RotateCcw,
  ScanSearch,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutList,
  LayoutGrid,
  Copy,
  Play,
  RectangleHorizontal,
  RectangleVertical,
  AlertTriangle,
} from 'lucide-react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { toast } from 'sonner';
import { getSafeImageUrl, cn } from '@/lib/utils';
import { useSettings } from '@/lib/SettingsContext';
import { syncYouTubeVideosToArticles } from '@/lib/youtubeSync';
import { syncFacebookPostsToArticles, generateFacebookArticleSlug } from '@/lib/facebookSync';
import BlackCoverAnalyzer from '@/components/admin/BlackCoverAnalyzer';
import { AnimatePresence, motion } from 'motion/react';

const PAGE_SIZE = 25;

function getArticleDate(art: Article): Date {
  if (!art.createdAt) return new Date(0);
  if (typeof (art.createdAt as any).toDate === 'function') {
    const d = (art.createdAt as any).toDate();
    return isNaN(d.getTime()) ? new Date(0) : d;
  }
  if (typeof (art.createdAt as any).seconds === 'number') {
    return new Date((art.createdAt as any).seconds * 1000);
  }
  const d = new Date(art.createdAt as any);
  return isNaN(d.getTime()) ? new Date(0) : d;
}

function formatDateSafe(art: Article): string {
  const d = getArticleDate(art);
  if (d.getTime() <= 0) return '—';
  return format(d, 'd MMM yyyy', { locale: es });
}

function getArticleCategories(art: Article): string[] {
  if (Array.isArray(art.categories)) {
    return art.categories.filter((c) => typeof c === 'string' && c.trim());
  }
  if (typeof art.categories === 'string' && art.categories) {
    return (art.categories as string)
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
  }
  return [];
}

function getArticleSource(art: Article): {
  id: 'facebook' | 'whatsapp' | 'youtube' | 'standard';
  label: string;
  dot: string;
  text: string;
} {
  const cats = getArticleCategories(art).map((c) => c.toLowerCase());
  if (art.facebookPostId || cats.includes('facebook') || (art.videoUrl && art.videoUrl.includes('facebook.com'))) {
    return { id: 'facebook', label: 'Facebook', dot: 'bg-[#1877F2]', text: 'text-[#1877F2]' };
  }
  if (art.whatsappMessageId) {
    return { id: 'whatsapp', label: 'WhatsApp', dot: 'bg-emerald-500', text: 'text-emerald-700' };
  }
  if (art.youtubeVideoId || (art.videoUrl && /youtu/.test(art.videoUrl))) {
    return {
      id: 'youtube',
      label: art.isLiveStream ? 'En vivo YT' : 'YouTube',
      dot: 'bg-red-600',
      text: 'text-red-600',
    };
  }
  return { id: 'standard', label: 'Redacción', dot: 'bg-slate-400', text: 'text-slate-600' };
}

export default function ArticleList() {
  const { settings, categories } = useSettings();
  const [articles, setArticles] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);

  // Filter & view state
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'last7days' | 'thisMonth' | 'lastMonth' | 'custom'>('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [sortOrder, setSortOrder] = useState<'date_desc' | 'date_asc' | 'views_desc' | 'interactions_desc' | 'title_asc'>('date_desc');
  const [formatFilter, setFormatFilter] = useState<'all' | 'youtube' | 'facebook' | 'whatsapp' | 'standard'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [currentPage, setCurrentPage] = useState(1);

  // Selection & modals
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ mode: 'single'; article: Article } | { mode: 'bulk'; ids: string[] } | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Import / Sync menu
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const syncMenuRef = useRef<HTMLDivElement | null>(null);
  const [syncingYt, setSyncingYt] = useState(false);
  const [syncingFb, setSyncingFb] = useState(false);
  const [showFbImportModal, setShowFbImportModal] = useState(false);
  const [showCoverAnalyzer, setShowCoverAnalyzer] = useState(false);
  const [fbPostUrl, setFbPostUrl] = useState('');
  const [importingFbPost, setImportingFbPost] = useState(false);

  useEffect(() => {
    const q = query(collection(db, 'articles'), orderBy('createdAt', 'desc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        setArticles(snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as Article)));
        setLoading(false);
      },
      (err) => {
        console.warn('Articles snapshot error:', err.message);
        setLoading(false);
      }
    );
    return () => unsubscribe();
  }, []);

  // Close sync dropdown when clicking outside
  useEffect(() => {
    if (!syncMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (syncMenuRef.current && !syncMenuRef.current.contains(e.target as Node)) {
        setSyncMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [syncMenuOpen]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedCategory, dateFilter, customStartDate, customEndDate, formatFilter, sortOrder]);

  const handleSyncYouTube = async () => {
    setSyncMenuOpen(false);
    const ytUrl = settings.youtubeUrl || 'https://www.youtube.com/@ZapotlánGraficoMX';
    setSyncingYt(true);
    const toastId = toast.loading('Sincronizando videos y transmisiones de YouTube...');
    try {
      const result = await syncYouTubeVideosToArticles(ytUrl, true);
      if (result.success) {
        if (result.addedCount > 0) {
          toast.success(
            `Sincronización completa: ${result.addedCount === 1 ? '1 nuevo artículo' : `${result.addedCount} nuevos artículos`}.`,
            { id: toastId }
          );
        } else {
          toast.info(`Canal al día (${result.totalProcessed} verificados, 0 nuevos).`, { id: toastId });
        }
      } else {
        toast.error(result.error || 'Error al sincronizar con YouTube', { id: toastId });
      }
    } catch (err: any) {
      toast.error(err.message || 'Error inesperado', { id: toastId });
    } finally {
      setSyncingYt(false);
    }
  };

  const handleSyncFacebook = async () => {
    setSyncMenuOpen(false);
    const fbUrl = settings.facebookUrl || 'https://www.facebook.com/zapotlan.grafico';
    setSyncingFb(true);
    const toastId = toast.loading('Sincronizando publicaciones de Facebook...');
    try {
      const result = await syncFacebookPostsToArticles(fbUrl, true, settings.facebookPageAccessToken);
      if (result.success) {
        if (result.addedCount > 0) {
          toast.success(
            `Sincronización completa: ${result.addedCount === 1 ? '1 nueva nota en Facebook' : `${result.addedCount} nuevas notas en Facebook`}.`,
            { id: toastId }
          );
        } else {
          toast.info('Sección Facebook al día (sin nuevas publicaciones).', { id: toastId });
        }
      } else {
        toast.error(result.error || 'Error al sincronizar con Facebook', { id: toastId });
      }
    } catch (err: any) {
      toast.error(err.message || 'Error inesperado al sincronizar', { id: toastId });
    } finally {
      setSyncingFb(false);
    }
  };

  const handleImportSingleFacebookPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbPostUrl.trim()) {
      toast.error('Ingresa el enlace de la publicación de Facebook');
      return;
    }
    setImportingFbPost(true);
    const toastId = toast.loading('Extrayendo publicación de Facebook...');
    try {
      const res = await fetch('/api/import-fb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: fbPostUrl.trim() }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || 'No se pudo leer la publicación de Facebook.');
      }
      const data = await res.json();
      const hashId = Math.random().toString(36).substring(2, 8);
      const title = (data.title || 'Publicación de Facebook').trim();
      const slug = generateFacebookArticleSlug(title, hashId);
      const permalink = fbPostUrl.trim();
      const lowerUrl = String(data.videoUrl || permalink).toLowerCase();
      const defaultAspect: 'horizontal' | 'vertical' =
        lowerUrl.includes('/reel/') || lowerUrl.includes('/reels/') ? 'vertical' : 'horizontal';

      const newArticleData: Omit<Article, 'id'> = {
        title,
        summary: data.summary || (data.content ? data.content.slice(0, 160) : 'Publicación de Facebook'),
        content: `${data.content || ''}\n\n---\n[Ver publicación original en Facebook](${permalink})`,
        imageUrl: data.imageUrl || '',
        videoUrl: data.videoUrl || '',
        videoAspectRatio: data.videoAspectRatio || defaultAspect,
        categories: ['Facebook'],
        subcategories: ['Publicaciones'],
        tags: Array.isArray(data.tags) && data.tags.length > 0 ? data.tags : ['Facebook', 'Zapotlán Gráfico'],
        author: 'Facebook - Zapotlán Gráfico',
        createdAt: Timestamp.now(),
        views: 0,
        interactions: 0,
        slug,
        facebookPostId: hashId,
        metaDescription: data.summary ? data.summary.slice(0, 160) : title,
        ogTitle: title,
        ogDescription: data.summary ? data.summary.slice(0, 160) : title,
        ogImage: data.imageUrl || '',
      };

      await addDoc(collection(db, 'articles'), newArticleData);
      toast.success('Publicación agregada a la sección Facebook.', { id: toastId });
      setShowFbImportModal(false);
      setFbPostUrl('');
    } catch (err: any) {
      toast.error(`Error: ${err.message || 'No se pudo importar la publicación'}`, { id: toastId });
    } finally {
      setImportingFbPost(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.mode === 'single') {
        await deleteDoc(doc(db, 'articles', deleteTarget.article.id));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(deleteTarget.article.id);
          return next;
        });
        toast.success('Artículo eliminado.');
      } else {
        const batch = writeBatch(db);
        deleteTarget.ids.forEach((id) => batch.delete(doc(db, 'articles', id)));
        await batch.commit();
        setSelectedIds(new Set());
        toast.success(`${deleteTarget.ids.length} artículos eliminados.`);
      }
      setDeleteTarget(null);
    } catch (err: any) {
      toast.error(err.message || 'Error al eliminar.');
    } finally {
      setDeleting(false);
    }
  };

  const handleBulkVideoAspect = async (ratio: 'horizontal' | 'vertical') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      await Promise.all(
        ids.map((id) => updateDoc(doc(db, 'articles', id), { videoAspectRatio: ratio }))
      );
      toast.success(`${ids.length} notas actualizadas a video ${ratio}.`);
      setSelectedIds(new Set());
    } catch (err: any) {
      toast.error(err.message || 'No se pudo actualizar la orientación.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCopyLink = (slug: string) => {
    const url = `${window.location.origin}/nota/${slug}`;
    navigator.clipboard.writeText(url);
    toast.success('Enlace copiado al portapapeles.');
  };

  // Summary metrics
  const kpis = useMemo(() => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    let totalViews = 0;
    let videoCount = 0;
    let recentWeek = 0;
    let maxViews = 1;

    articles.forEach((art) => {
      const v = Number(art.views) || 0;
      totalViews += v;
      if (v > maxViews) maxViews = v;
      if (art.videoUrl || art.youtubeVideoId) videoCount += 1;
      if (getArticleDate(art).getTime() >= weekAgo) recentWeek += 1;
    });

    return { totalViews, videoCount, recentWeek, maxViews };
  }, [articles]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    categories.forEach((c) => c.name && set.add(c.name.trim()));
    articles.forEach((art) => getArticleCategories(art).forEach((c) => set.add(c)));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [categories, articles]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    let uncat = 0;
    articles.forEach((art) => {
      const cats = getArticleCategories(art);
      if (cats.length === 0) {
        uncat += 1;
      } else {
        cats.forEach((c) => {
          const k = c.toLowerCase();
          counts[k] = (counts[k] || 0) + 1;
        });
      }
    });
    return { counts, uncat };
  }, [articles]);

  const filteredArticles = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const endOfLastMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);

    return articles
      .filter((article) => {
        if (searchTerm.trim()) {
          const q = searchTerm.toLowerCase();
          const matchTitle = (article.title || '').toLowerCase().includes(q);
          const matchAuthor = (article.author || '').toLowerCase().includes(q);
          const matchTags = Array.isArray(article.tags) && article.tags.some((t) => t.toLowerCase().includes(q));
          const matchCat = getArticleCategories(article).some((c) => c.toLowerCase().includes(q));
          if (!matchTitle && !matchAuthor && !matchTags && !matchCat) return false;
        }

        if (selectedCategory !== 'all') {
          const cats = getArticleCategories(article);
          if (selectedCategory === '__uncategorized__') {
            const isUncat =
              cats.length === 0 ||
              cats.every((c) => c.toLowerCase() === 'general' || c.toLowerCase() === 'sin categoría');
            if (!isUncat) return false;
          } else {
            const target = selectedCategory.toLowerCase();
            if (!cats.some((c) => c.toLowerCase() === target)) return false;
          }
        }

        if (formatFilter !== 'all') {
          if (getArticleSource(article).id !== formatFilter) return false;
        }

        const artDate = getArticleDate(article);
        if (dateFilter === 'today' && artDate < startOfToday) return false;
        if (dateFilter === 'last7days' && artDate < sevenDaysAgo) return false;
        if (dateFilter === 'thisMonth' && artDate < startOfThisMonth) return false;
        if (dateFilter === 'lastMonth' && (artDate < startOfLastMonth || artDate > endOfLastMonth)) return false;
        if (dateFilter === 'custom') {
          if (customStartDate && artDate < new Date(`${customStartDate}T00:00:00`)) return false;
          if (customEndDate && artDate > new Date(`${customEndDate}T23:59:59`)) return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (sortOrder === 'date_asc') return getArticleDate(a).getTime() - getArticleDate(b).getTime();
        if (sortOrder === 'views_desc') return (b.views || 0) - (a.views || 0);
        if (sortOrder === 'interactions_desc') return (b.interactions || 0) - (a.interactions || 0);
        if (sortOrder === 'title_asc') return (a.title || '').localeCompare(b.title || '', 'es');
        return getArticleDate(b).getTime() - getArticleDate(a).getTime();
      });
  }, [articles, searchTerm, selectedCategory, formatFilter, dateFilter, customStartDate, customEndDate, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filteredArticles.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageItems = filteredArticles.slice(pageStart, pageStart + PAGE_SIZE);

  const allPageSelected = pageItems.length > 0 && pageItems.every((a) => selectedIds.has(a.id));

  const toggleSelectAllPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        pageItems.forEach((a) => next.delete(a.id));
      } else {
        pageItems.forEach((a) => next.add(a.id));
      }
      return next;
    });
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const hasActiveFilters =
    searchTerm !== '' ||
    selectedCategory !== 'all' ||
    dateFilter !== 'all' ||
    formatFilter !== 'all' ||
    sortOrder !== 'date_desc' ||
    customStartDate !== '' ||
    customEndDate !== '';

  const handleResetFilters = () => {
    setSearchTerm('');
    setSelectedCategory('all');
    setDateFilter('all');
    setFormatFilter('all');
    setSortOrder('date_desc');
    setCustomStartDate('');
    setCustomEndDate('');
  };

  const isSyncingAny = syncingFb || syncingYt;

  return (
    <AdminLayout>
      <div className="space-y-5 max-w-[1400px] mx-auto">
        {/* Executive Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h1 className="text-2xl font-black tracking-tight text-slate-900">Artículos</h1>
            <p className="text-xs text-slate-500">
              Gestión editorial, sincronización de fuentes y control de rendimiento.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Consolidated Import / Sync Menu */}
            <div className="relative" ref={syncMenuRef}>
              <Button
                type="button"
                variant="outline"
                disabled={isSyncingAny}
                onClick={() => setSyncMenuOpen((v) => !v)}
                className="h-9 rounded-lg border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {isSyncingAny ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-[#00AEEF]" />
                ) : (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5 text-slate-500" />
                )}
                {isSyncingAny ? 'Sincronizando...' : 'Importar / Sync'}
                <ChevronDown className="ml-1.5 h-3.5 w-3.5 text-slate-400" />
              </Button>

              {syncMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg z-30">
                  <button
                    type="button"
                    onClick={() => {
                      setSyncMenuOpen(false);
                      setShowFbImportModal(true);
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Facebook className="h-4 w-4 text-[#1877F2]" />
                    <span>Importar enlace de Facebook</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncFacebook}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <RefreshCw className="h-4 w-4 text-[#1877F2]" />
                    <span>Sincronizar página Facebook</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncYouTube}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Youtube className="h-4 w-4 text-red-600" />
                    <span>Sincronizar canal YouTube</span>
                  </button>
                </div>
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCoverAnalyzer(true)}
              className="h-9 rounded-lg border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ScanSearch className="mr-1.5 h-3.5 w-3.5 text-[#00AEEF]" />
              Revisar portadas
            </Button>

            <Link to="/admin/articulos/nuevo">
              <Button className="h-9 rounded-lg bg-slate-900 hover:bg-slate-800 px-4 text-xs font-semibold text-white cursor-pointer">
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Nueva nota
              </Button>
            </Link>
          </div>
        </header>

        {/* Minimal Hairline KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 rounded-xl border border-slate-200 bg-white">
          {[
            { label: 'Total publicadas', value: articles.length.toLocaleString('es-MX') },
            { label: 'Con video', value: kpis.videoCount.toLocaleString('es-MX') },
            { label: 'Vistas acumuladas', value: kpis.totalViews.toLocaleString('es-MX') },
            { label: 'Últimos 7 días', value: kpis.recentWeek.toLocaleString('es-MX') },
          ].map((stat, idx) => (
            <div
              key={stat.label}
              className={cn(
                'px-4 py-3.5 sm:px-5',
                idx % 2 === 1 && 'border-l border-slate-200/80 lg:border-l-0'
              )}
            >
              <p className="text-[11px] font-medium text-slate-500">{stat.label}</p>
              <p className="mt-0.5 text-xl font-black tabular-nums tracking-tight text-slate-900">
                {loading ? '—' : stat.value}
              </p>
            </div>
          ))}
        </div>

        {/* Main Workspace Card: Toolbar + Table / Grid + Pagination */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {/* Toolbar */}
          <div className="space-y-3 border-b border-slate-100 p-4">
            <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
              {/* Search */}
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Buscar por título, autor, categoría o etiqueta..."
                  className="h-9 rounded-lg border-slate-200 bg-slate-50/70 pl-9 pr-8 text-xs focus:bg-white"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
                {searchTerm && (
                  <button
                    type="button"
                    aria-label="Limpiar búsqueda"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Filters */}
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <select
                  aria-label="Filtrar por categoría"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:outline-none focus:border-[#00AEEF] cursor-pointer"
                >
                  <option value="all">Todas las categorías</option>
                  {availableCategories.map((catName) => {
                    const count = categoryCounts.counts[catName.toLowerCase()] || 0;
                    return (
                      <option key={catName} value={catName}>
                        {catName} ({count})
                      </option>
                    );
                  })}
                  {categoryCounts.uncat > 0 && (
                    <option value="__uncategorized__">
                      Sin categoría ({categoryCounts.uncat})
                    </option>
                  )}
                </select>

                <select
                  aria-label="Filtrar por origen"
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value as any)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:outline-none focus:border-[#00AEEF] cursor-pointer"
                >
                  <option value="all">Todos los orígenes</option>
                  <option value="standard">Redacción</option>
                  <option value="youtube">YouTube</option>
                  <option value="facebook">Facebook</option>
                  <option value="whatsapp">WhatsApp</option>
                </select>

                <select
                  aria-label="Filtrar por fecha"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as any)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:outline-none focus:border-[#00AEEF] cursor-pointer"
                >
                  <option value="all">Cualquier fecha</option>
                  <option value="today">Hoy</option>
                  <option value="last7days">Últimos 7 días</option>
                  <option value="thisMonth">Este mes</option>
                  <option value="lastMonth">Mes anterior</option>
                  <option value="custom">Rango personalizado</option>
                </select>

                <select
                  aria-label="Ordenar artículos"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as any)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:outline-none focus:border-[#00AEEF] cursor-pointer"
                >
                  <option value="date_desc">Más recientes</option>
                  <option value="date_asc">Más antiguos</option>
                  <option value="views_desc">Más vistas</option>
                  <option value="interactions_desc">Más interacciones</option>
                  <option value="title_asc">Título A–Z</option>
                </select>

                {/* View Mode Toggle */}
                <div className="hidden sm:inline-flex h-9 items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    aria-label="Vista tabla"
                    onClick={() => setViewMode('table')}
                    className={cn(
                      'flex h-full w-8 items-center justify-center rounded-md transition-colors cursor-pointer',
                      viewMode === 'table' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-400 hover:text-slate-700'
                    )}
                  >
                    <LayoutList className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Vista cuadrícula"
                    onClick={() => setViewMode('grid')}
                    className={cn(
                      'flex h-full w-8 items-center justify-center rounded-md transition-colors cursor-pointer',
                      viewMode === 'grid' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-400 hover:text-slate-700'
                    )}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Custom Date Range */}
            {dateFilter === 'custom' && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-slate-600">Rango:</span>
                <label className="flex items-center gap-1.5 text-slate-500">
                  Desde
                  <input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-slate-500">
                  Hasta
                  <input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800"
                  />
                </label>
              </div>
            )}

            {/* Active filters summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-slate-500">
                <span>
                  <strong className="font-semibold text-slate-900 tabular-nums">{filteredArticles.length}</strong>{' '}
                  {filteredArticles.length === 1 ? 'resultado' : 'resultados'}
                </span>
                {selectedCategory !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('all')}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    {selectedCategory === '__uncategorized__' ? 'Sin categoría' : selectedCategory}
                    <X className="h-3 w-3 text-slate-400" />
                  </button>
                )}
                {formatFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFormatFilter('all')}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer capitalize"
                  >
                    {formatFilter}
                    <X className="h-3 w-3 text-slate-400" />
                  </button>
                )}
                {dateFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setDateFilter('all')}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Filtro de fecha activo
                    <X className="h-3 w-3 text-slate-400" />
                  </button>
                )}
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restablecer
                </button>
              )}
            </div>
          </div>

          {/* Bulk Action Bar */}
          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-2.5 text-white text-xs">
              <span className="font-semibold tabular-nums">
                {selectedIds.size} {selectedIds.size === 1 ? 'seleccionado' : 'seleccionados'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={bulkBusy}
                  onClick={() => handleBulkVideoAspect('horizontal')}
                  className="h-7 rounded-md bg-white/10 hover:bg-white/20 px-2.5 text-[11px] font-medium text-white cursor-pointer"
                >
                  <RectangleHorizontal className="mr-1 h-3.5 w-3.5" />
                  Horizontal
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={bulkBusy}
                  onClick={() => handleBulkVideoAspect('vertical')}
                  className="h-7 rounded-md bg-white/10 hover:bg-white/20 px-2.5 text-[11px] font-medium text-white cursor-pointer"
                >
                  <RectangleVertical className="mr-1 h-3.5 w-3.5" />
                  Vertical
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={bulkBusy}
                  onClick={() => setDeleteTarget({ mode: 'bulk', ids: Array.from(selectedIds) })}
                  className="h-7 rounded-md bg-red-600 hover:bg-red-700 px-2.5 text-[11px] font-medium text-white cursor-pointer"
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" />
                  Eliminar
                </Button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="ml-1 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {/* Content */}
          {loading ? (
            <div className="divide-y divide-slate-100">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="flex items-center gap-4 px-5 py-4 animate-pulse">
                  <div className="h-4 w-4 rounded bg-slate-100" />
                  <div className="h-11 w-[72px] rounded-md bg-slate-100 shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-2/3 rounded bg-slate-100" />
                    <div className="h-2.5 w-1/3 rounded bg-slate-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredArticles.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900">Sin resultados para estos filtros</p>
              <p className="text-xs text-slate-500">Prueba ajustando la búsqueda o limpia los filtros activos.</p>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleResetFilters}
                  className="mt-2 h-8 rounded-lg text-xs cursor-pointer"
                >
                  Limpiar filtros
                </Button>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
              {pageItems.map((article) => {
                const src = getArticleSource(article);
                const cats = getArticleCategories(article);
                const isSelected = selectedIds.has(article.id);
                return (
                  <div
                    key={article.id}
                    className={cn(
                      'group flex flex-col overflow-hidden rounded-xl border bg-white transition-colors',
                      isSelected ? 'border-[#00AEEF] ring-1 ring-[#00AEEF]/30' : 'border-slate-200 hover:border-slate-300'
                    )}
                  >
                    <div className="relative aspect-[16/10] bg-slate-100 overflow-hidden">
                      <img
                        src={getSafeImageUrl(article.imageUrl)}
                        alt={article.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(article.id)}
                        aria-label={`Seleccionar ${article.title}`}
                        className="absolute top-2.5 left-2.5 h-4 w-4 rounded accent-[#00AEEF] cursor-pointer"
                      />
                      {article.videoUrl && (
                        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-slate-950/80 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                          <Play className="h-2.5 w-2.5 fill-white" />
                          {article.videoAspectRatio === 'vertical' ? '9:16' : '16:9'}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-1 flex-col justify-between p-3.5 gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                          <span className={cn('h-1.5 w-1.5 rounded-full', src.dot)} />
                          <span>{src.label}</span>
                          <span>·</span>
                          <span>{formatDateSafe(article)}</span>
                        </div>
                        <Link
                          to={`/admin/articulos/editar/${article.id}`}
                          className="block text-sm font-bold leading-snug text-slate-900 hover:text-[#00AEEF] line-clamp-2"
                        >
                          {article.title}
                        </Link>
                        {cats.length > 0 && (
                          <p className="text-[11px] text-slate-400 truncate">{cats.slice(0, 3).join(', ')}</p>
                        )}
                      </div>
                      <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
                        <span className="inline-flex items-center gap-1 font-medium tabular-nums text-slate-600">
                          <Eye className="h-3.5 w-3.5 text-slate-400" />
                          {(article.views || 0).toLocaleString('es-MX')}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopyLink(article.slug)}
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 cursor-pointer"
                            title="Copiar enlace"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <Link
                            to={`/nota/${article.slug}`}
                            target="_blank"
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:text-slate-900"
                            title="Ver publicada"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </Link>
                          <Link
                            to={`/admin/articulos/editar/${article.id}`}
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-sky-200 bg-sky-50 text-[#0284C7] hover:bg-[#00AEEF] hover:border-[#00AEEF] hover:text-white"
                            title="Editar"
                          >
                            <Edit className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ mode: 'single', article })}
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-red-200 bg-red-50 text-red-600 hover:bg-red-600 hover:border-red-600 hover:text-white cursor-pointer"
                            title="Eliminar"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              {/* Desktop Data Table */}
              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-slate-100 bg-slate-50/70 hover:bg-slate-50/70">
                      <TableHead className="w-10 pl-4">
                        <input
                          type="checkbox"
                          checked={allPageSelected}
                          onChange={toggleSelectAllPage}
                          aria-label="Seleccionar página"
                          className="h-4 w-4 rounded accent-[#00AEEF] cursor-pointer"
                        />
                      </TableHead>
                      <TableHead className="text-[11px] font-semibold text-slate-500">Publicación</TableHead>
                      <TableHead className="text-[11px] font-semibold text-slate-500">Categorías</TableHead>
                      <TableHead className="w-32 text-[11px] font-semibold text-slate-500">Fecha</TableHead>
                      <TableHead className="w-36 text-[11px] font-semibold text-slate-500">Rendimiento</TableHead>
                      <TableHead className="w-[152px] sticky right-0 z-10 border-l border-slate-100 bg-slate-50 pr-4 text-right text-[11px] font-semibold text-slate-600">
                        Acciones
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pageItems.map((article) => {
                      const src = getArticleSource(article);
                      const cats = getArticleCategories(article);
                      const views = Number(article.views) || 0;
                      const barPct = Math.min(100, Math.round((views / kpis.maxViews) * 100));
                      const isSelected = selectedIds.has(article.id);

                      return (
                        <TableRow
                          key={article.id}
                          className={cn(
                            'border-slate-100 transition-colors',
                            isSelected ? 'bg-sky-50/50 hover:bg-sky-50/70' : 'hover:bg-slate-50/70'
                          )}
                        >
                          <TableCell className="pl-4 align-middle">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectOne(article.id)}
                              aria-label={`Seleccionar ${article.title}`}
                              className="h-4 w-4 rounded accent-[#00AEEF] cursor-pointer"
                            />
                          </TableCell>
                          <TableCell className="py-3.5">
                            <div className="flex items-center gap-3.5 min-w-0">
                              <div className="relative h-11 w-[72px] shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100">
                                <img
                                  src={getSafeImageUrl(article.imageUrl)}
                                  alt=""
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                                {article.videoUrl && (
                                  <span className="absolute inset-0 flex items-center justify-center bg-slate-950/30">
                                    <Play className="h-3.5 w-3.5 text-white fill-white" />
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0 space-y-0.5">
                                <Link
                                  to={`/admin/articulos/editar/${article.id}`}
                                  className="block max-w-[240px] lg:max-w-[300px] xl:max-w-[420px] truncate text-[13px] font-bold text-slate-900 hover:text-[#00AEEF]"
                                  title={article.title}
                                >
                                  {article.title}
                                </Link>
                                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                                  <span className="inline-flex items-center gap-1 font-medium">
                                    <span className={cn('h-1.5 w-1.5 rounded-full', src.dot)} />
                                    {src.label}
                                  </span>
                                  {article.videoUrl && (
                                    <>
                                      <span className="text-slate-300">·</span>
                                      <span className="tabular-nums font-medium text-slate-500">
                                        {article.videoAspectRatio === 'vertical' ? '9:16' : '16:9'}
                                      </span>
                                    </>
                                  )}
                                  {article.author && (
                                    <>
                                      <span className="text-slate-300">·</span>
                                      <span className="truncate max-w-[160px]">{article.author}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="align-middle">
                            <div className="flex flex-wrap gap-1 max-w-[200px]">
                              {cats.slice(0, 2).map((cat) => (
                                <span
                                  key={cat}
                                  className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600"
                                >
                                  {cat}
                                </span>
                              ))}
                              {cats.length > 2 && (
                                <span className="inline-flex rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                                  +{cats.length - 2}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="align-middle whitespace-nowrap text-xs tabular-nums text-slate-600">
                            {formatDateSafe(article)}
                          </TableCell>
                          <TableCell className="align-middle">
                            <div className="space-y-1">
                              <div className="flex items-center gap-3 text-xs tabular-nums">
                                <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                                  <Eye className="h-3 w-3 text-slate-400" />
                                  {views.toLocaleString('es-MX')}
                                </span>
                                <span className="inline-flex items-center gap-1 text-slate-400">
                                  <MessageCircle className="h-3 w-3" />
                                  {article.interactions || 0}
                                </span>
                              </div>
                              <div className="h-1 w-24 overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className="h-full rounded-full bg-[#00AEEF]"
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                            </div>
                          </TableCell>
                          <TableCell
                            className={cn(
                              'sticky right-0 z-10 border-l border-slate-100 pr-4 align-middle text-right transition-colors',
                              isSelected ? 'bg-sky-50' : 'bg-white'
                            )}
                          >
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => handleCopyLink(article.slug)}
                                title="Copiar enlace"
                                aria-label="Copiar enlace"
                                className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-900 transition-colors cursor-pointer"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                              <Link
                                to={`/nota/${article.slug}`}
                                target="_blank"
                                title="Abrir nota publicada"
                                aria-label="Abrir nota publicada"
                                className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:text-slate-950 transition-colors"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                              <Link
                                to={`/admin/articulos/editar/${article.id}`}
                                title="Editar artículo"
                                aria-label="Editar artículo"
                                className="flex h-8 w-8 items-center justify-center rounded-md border border-sky-200 bg-sky-50 text-[#0284C7] hover:bg-[#00AEEF] hover:border-[#00AEEF] hover:text-white transition-colors"
                              >
                                <Edit className="h-3.5 w-3.5" />
                              </Link>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget({ mode: 'single', article })}
                                title="Eliminar artículo"
                                aria-label="Eliminar artículo"
                                className="flex h-8 w-8 items-center justify-center rounded-md border border-red-200 bg-red-50 text-red-600 hover:bg-red-600 hover:border-red-600 hover:text-white transition-colors cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile Native List */}
              <div className="md:hidden divide-y divide-slate-100">
                {pageItems.map((article) => {
                  const src = getArticleSource(article);
                  const isSelected = selectedIds.has(article.id);
                  return (
                    <div
                      key={article.id}
                      className={cn(
                        'flex items-start gap-3 p-3.5 transition-colors',
                        isSelected && 'bg-sky-50/50'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(article.id)}
                        aria-label={`Seleccionar ${article.title}`}
                        className="mt-1 h-4 w-4 shrink-0 rounded accent-[#00AEEF]"
                      />
                      <div className="relative h-14 w-20 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100">
                        <img
                          src={getSafeImageUrl(article.imageUrl)}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                        {article.videoUrl && (
                          <span className="absolute inset-0 flex items-center justify-center bg-slate-950/30">
                            <Play className="h-3.5 w-3.5 text-white fill-white" />
                          </span>
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-1">
                        <Link
                          to={`/admin/articulos/editar/${article.id}`}
                          className="block text-[13px] font-bold leading-snug text-slate-900 line-clamp-2"
                        >
                          {article.title}
                        </Link>
                        <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-slate-500">
                          <span className="inline-flex items-center gap-1 font-semibold">
                            <span className={cn('h-1.5 w-1.5 rounded-full', src.dot)} />
                            {src.label}
                          </span>
                          <span>{formatDateSafe(article)}</span>
                          <span className="tabular-nums">{(article.views || 0).toLocaleString('es-MX')} vistas</span>
                        </div>
                        <div className="flex items-center gap-1.5 pt-1.5">
                          <Link
                            to={`/admin/articulos/editar/${article.id}`}
                            aria-label="Editar artículo"
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-bold text-[#0284C7]"
                          >
                            <Edit className="h-3.5 w-3.5" />
                            Editar
                          </Link>
                          <Link
                            to={`/nota/${article.slug}`}
                            target="_blank"
                            aria-label="Ver nota"
                            className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => handleCopyLink(article.slug)}
                            aria-label="Copiar enlace"
                            className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ mode: 'single', article })}
                            aria-label="Eliminar artículo"
                            className="ml-auto flex h-8 w-8 items-center justify-center rounded-md border border-red-200 bg-red-50 text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Pagination Footer */}
          {!loading && filteredArticles.length > PAGE_SIZE && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 px-4 py-3 text-xs">
              <span className="text-slate-500 tabular-nums">
                Mostrando <strong className="text-slate-900">{pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filteredArticles.length)}</strong> de{' '}
                <strong className="text-slate-900">{filteredArticles.length}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="h-8 rounded-md px-2.5 text-xs cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5 mr-0.5" />
                  Anterior
                </Button>
                <span className="px-2 text-xs font-semibold tabular-nums text-slate-700">
                  {safePage} / {totalPages}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="h-8 rounded-md px-2.5 text-xs cursor-pointer"
                >
                  Siguiente
                  <ChevronRight className="h-3.5 w-3.5 ml-0.5" />
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal: Importar enlace de Facebook */}
      <AnimatePresence>
        {showFbImportModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
              onClick={() => !importingFbPost && setShowFbImportModal(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              className="relative z-10 w-full max-w-lg space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#1877F2]/10 text-[#1877F2]">
                    <Facebook className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900">Importar publicación de Facebook</h3>
                    <p className="text-xs text-slate-500">Se guarda en la sección Facebook.</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importingFbPost}
                  onClick={() => setShowFbImportModal(false)}
                  aria-label="Cerrar"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleImportSingleFacebookPost} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">URL de la publicación, video o Reel</label>
                  <Input
                    type="url"
                    placeholder="https://www.facebook.com/..."
                    value={fbPostUrl}
                    onChange={(e) => setFbPostUrl(e.target.value)}
                    disabled={importingFbPost}
                    className="h-10 rounded-lg border-slate-200 text-xs"
                    required
                  />
                </div>
                <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={importingFbPost}
                    onClick={() => setShowFbImportModal(false)}
                    className="h-9 rounded-lg text-xs cursor-pointer"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    disabled={importingFbPost || !fbPostUrl.trim()}
                    className="h-9 rounded-lg bg-[#1877F2] hover:bg-[#1465ce] px-4 text-xs font-semibold text-white cursor-pointer"
                  >
                    {importingFbPost ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Importando...
                      </>
                    ) : (
                      'Importar y publicar'
                    )}
                  </Button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Custom Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
              onClick={() => !deleting && setDeleteTarget(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              className="relative z-10 w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-2xl"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-black text-slate-900">
                    {deleteTarget.mode === 'single'
                      ? '¿Eliminar este artículo?'
                      : `¿Eliminar ${deleteTarget.ids.length} artículos?`}
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {deleteTarget.mode === 'single'
                      ? `Se eliminará permanentemente "${deleteTarget.article.title}". Esta acción no se puede deshacer.`
                      : 'Los artículos seleccionados se eliminarán permanentemente de Firestore.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  disabled={deleting}
                  onClick={() => setDeleteTarget(null)}
                  className="h-9 rounded-lg text-xs cursor-pointer"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={deleting}
                  onClick={confirmDelete}
                  className="h-9 rounded-lg bg-red-600 hover:bg-red-700 px-4 text-xs font-semibold text-white cursor-pointer"
                >
                  {deleting ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      Eliminando...
                    </>
                  ) : (
                    'Eliminar'
                  )}
                </Button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {showCoverAnalyzer && (
        <BlackCoverAnalyzer
          articles={articles}
          categories={categories.map((c) => c.name)}
          onClose={() => setShowCoverAnalyzer(false)}
        />
      )}
    </AdminLayout>
  );
}
