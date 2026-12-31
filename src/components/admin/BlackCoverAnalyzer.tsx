import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/firebase';
import { Article } from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { cn, getSafeImageUrl } from '@/lib/utils';
import { DEFAULT_VITALFIT_LOGO_URL } from '@/lib/constants';
import { useSettings } from '@/lib/SettingsContext';
import { toast } from 'sonner';
import {
  X,
  ScanSearch,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Upload,
  ExternalLink,
  Edit,
  Loader2,
  ImageOff,
  Check,
  RefreshCw,
  Link2,
  Film,
  Dumbbell,
} from 'lucide-react';

interface BlackCoverAnalyzerProps {
  articles: Article[];
  categories: string[];
  onClose: () => void;
}

interface ImageMetrics {
  meanLuma: number;
  darkPct: number;
  stdDev: number;
  edgeScore: number;
  score: number;
  isFlagged: boolean;
  reason: string;
}

interface CandidateFrame {
  url: string;
  label: string;
  source: 'youtube' | 'facebook-graph' | 'facebook-og' | 'local-video' | 'gallery';
  isPreferred?: boolean;
  metrics?: ImageMetrics | null;
  isRecommended?: boolean;
}

interface FlaggedEntry {
  article: Article;
  metrics: ImageMetrics;
  status: 'idle' | 'loading' | 'ready' | 'saving' | 'fixed' | 'error';
  candidates: CandidateFrame[];
  recommendedUrl: string | null;
  aiReason: string | null;
  usedAi: boolean;
  needsManualFrame: boolean;
  message: string | null;
  newImageUrl?: string;
}

function toCorsAnalyzableUrl(rawUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  if (
    clean.startsWith('data:') ||
    clean.includes('i.ytimg.com') ||
    clean.includes('img.youtube.com') ||
    clean.includes('i.ibb.co')
  ) {
    return clean;
  }
  return `https://images.weserv.nl/?url=${encodeURIComponent(clean)}&output=jpg&w=160`;
}

function computeCanvasMetrics(ctx: CanvasRenderingContext2D, w: number, h: number): ImageMetrics {
  const { data } = ctx.getImageData(0, 0, w, h);
  const total = w * h;
  const lumas = new Float32Array(total);
  let sum = 0;
  let darkCount = 0;

  for (let i = 0; i < total; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumas[i] = luma;
    sum += luma;
    if (luma < 28) darkCount++;
  }

  const meanLuma = sum / total;
  const darkPct = (darkCount / total) * 100;

  let varianceSum = 0;
  let edgeSum = 0;
  let edgeCount = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const diff = lumas[idx] - meanLuma;
      varianceSum += diff * diff;
      if (x + 1 < w) {
        edgeSum += Math.abs(lumas[idx] - lumas[idx + 1]);
        edgeCount++;
      }
      if (y + 1 < h) {
        edgeSum += Math.abs(lumas[idx] - lumas[idx + w]);
        edgeCount++;
      }
    }
  }

  const stdDev = Math.sqrt(varianceSum / total);
  const edgeScore = edgeCount > 0 ? edgeSum / edgeCount : 0;

  let isFlagged = false;
  let reason = '';
  if (darkPct >= 70) {
    isFlagged = true;
    reason = `Muy oscura (${Math.round(darkPct)}% negro)`;
  } else if (meanLuma < 36) {
    isFlagged = true;
    reason = `Brillo muy bajo (${Math.round(meanLuma)}/255)`;
  } else if (meanLuma < 52 && stdDev < 22) {
    isFlagged = true;
    reason = 'Escena oscura y sin contraste';
  } else if (stdDev < 12) {
    isFlagged = true;
    reason = 'Fotograma plano / sin detalle';
  }

  const score = Math.round(
    Math.min(meanLuma, 140) * 0.28 + stdDev * 0.85 + edgeScore * 1.5 - darkPct * 1.15
  );

  return { meanLuma, darkPct, stdDev, edgeScore, score, isFlagged, reason };
}

function analyzeImagePixels(url: string): Promise<ImageMetrics | null> {
  return new Promise((resolve) => {
    const corsUrl = toCorsAnalyzableUrl(url);
    if (!corsUrl) {
      resolve(null);
      return;
    }

    const img = new Image();
    if (!corsUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    const timeout = window.setTimeout(() => {
      img.src = '';
      resolve(null);
    }, 6500);

    img.onload = () => {
      window.clearTimeout(timeout);
      try {
        const w = 64;
        const h = 36;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(computeCanvasMetrics(ctx, w, h));
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };

    img.src = corsUrl;
  });
}

/**
 * Extracts 6 candidate frames directly in the browser from a user-selected video file (.mp4/.mov/.webm),
 * scoring brightness/contrast/detail so the editor can pick a bright frame with people/action in 1 click.
 */
async function extractFramesFromVideoFile(file: File): Promise<CandidateFrame[]> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(() => reject(new Error('Tiempo agotado al leer el video.')), 10000);
      video.onloadedmetadata = () => {
        window.clearTimeout(t);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(t);
        reject(new Error('Formato de video no soportado por el navegador.'));
      };
    });

    const duration = Number(video.duration) || 0;
    if (duration <= 0) throw new Error('No se pudo leer la duración del video.');

    const fractions = [0.15, 0.3, 0.45, 0.6, 0.75, 0.85];
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const maxW = 960;
    const scale = vw > maxW ? maxW / vw : 1;
    const cw = Math.max(160, Math.round(vw * scale));
    const ch = Math.max(90, Math.round(vh * scale));

    const captureCanvas = document.createElement('canvas');
    captureCanvas.width = cw;
    captureCanvas.height = ch;
    const captureCtx = captureCanvas.getContext('2d');

    const metricCanvas = document.createElement('canvas');
    metricCanvas.width = 64;
    metricCanvas.height = 36;
    const metricCtx = metricCanvas.getContext('2d');
    if (!captureCtx || !metricCtx) return [];

    const results: CandidateFrame[] = [];
    for (const frac of fractions) {
      const targetTime = Math.max(0.2, Math.min(duration - 0.2, duration * frac));
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(() => resolve(), 3500);
        video.onseeked = () => {
          window.clearTimeout(t);
          resolve();
        };
        video.currentTime = targetTime;
      });
      captureCtx.drawImage(video, 0, 0, cw, ch);
      metricCtx.drawImage(video, 0, 0, 64, 36);
      const metrics = computeCanvasMetrics(metricCtx, 64, 36);
      const dataUrl = captureCanvas.toDataURL('image/jpeg', 0.88);
      results.push({
        url: dataUrl,
        label: `Video ${Math.round(frac * 100)}% (${Math.floor(targetTime)}s)`,
        source: 'local-video',
        metrics,
      });
    }

    results.sort((a, b) => (b.metrics?.score ?? -999) - (a.metrics?.score ?? -999));
    if (results[0] && isGoodReplacement(results[0].metrics)) {
      results[0].isRecommended = true;
    }
    return results;
  } finally {
    video.src = '';
    URL.revokeObjectURL(objectUrl);
  }
}

function isGoodReplacement(metrics?: ImageMetrics | null): boolean {
  if (!metrics) return false;
  return !metrics.isFlagged && metrics.meanLuma >= 38 && metrics.darkPct < 60 && metrics.stdDev >= 16;
}

function isVitalFitArticle(article: Article): boolean {
  const cats = Array.isArray(article.categories)
    ? article.categories
    : typeof article.categories === 'string'
    ? (article.categories as string).split(',')
    : [];
  return cats.some(
    (c) => typeof c === 'string' && c.trim().toLowerCase().replace(/[\s\-_]/g, '') === 'vitalfit'
  );
}

export default function BlackCoverAnalyzer({
  articles,
  categories,
  onClose,
}: BlackCoverAnalyzerProps) {
  const { settings } = useSettings();
  const [onlyVideos, setOnlyVideos] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [scanning, setScanning] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [scanTotal, setScanTotal] = useState(0);
  const [unverifiableCount, setUnverifiableCount] = useState(0);
  const [hasScanned, setHasScanned] = useState(false);
  const [entries, setEntries] = useState<FlaggedEntry[]>([]);
  const [searchingAll, setSearchingAll] = useState(false);
  const [fixingAll, setFixingAll] = useState(false);
  const [pasteTargetId, setPasteTargetId] = useState<string | null>(null);
  const [pasteUrlValue, setPasteUrlValue] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetIdRef = useRef<string | null>(null);

  const vitalfitLogo = (settings.vitalfitLogoUrl && settings.vitalfitLogoUrl.trim()) || DEFAULT_VITALFIT_LOGO_URL;

  const pool = useMemo(() => {
    return articles.filter((art) => {
      if (onlyVideos && !art.videoUrl && !art.youtubeVideoId) return false;
      if (selectedCategory !== 'all') {
        const target = selectedCategory.toLowerCase();
        const cats = Array.isArray(art.categories)
          ? art.categories
          : typeof art.categories === 'string'
          ? (art.categories as string).split(',')
          : [];
        if (!cats.some((c) => typeof c === 'string' && c.trim().toLowerCase() === target)) {
          return false;
        }
      }
      return true;
    });
  }, [articles, onlyVideos, selectedCategory]);

  const handleScan = async () => {
    setScanning(true);
    setHasScanned(false);
    setEntries([]);
    setScannedCount(0);
    setUnverifiableCount(0);
    setScanTotal(pool.length);

    const flagged: FlaggedEntry[] = [];
    let unreadable = 0;
    const BATCH = 6;

    for (let i = 0; i < pool.length; i += BATCH) {
      const slice = pool.slice(i, i + BATCH);
      const results = await Promise.all(
        slice.map(async (article) => {
          if (!article.imageUrl || !article.imageUrl.trim()) {
            return {
              article,
              metrics: {
                meanLuma: 0,
                darkPct: 100,
                stdDev: 0,
                edgeScore: 0,
                score: -100,
                isFlagged: true,
                reason: 'Sin imagen de portada',
              },
            };
          }
          const metrics = await analyzeImagePixels(article.imageUrl);
          return { article, metrics };
        })
      );

      for (const r of results) {
        if (!r.metrics) {
          unreadable += 1;
        } else if (r.metrics.isFlagged) {
          const galleryCandidates: CandidateFrame[] = Array.isArray(r.article.imageUrls)
            ? r.article.imageUrls
                .filter((u) => u && u !== r.article.imageUrl)
                .slice(0, 4)
                .map((u, idx) => ({
                  url: u,
                  label: `Galería #${idx + 1}`,
                  source: 'gallery' as const,
                }))
            : [];

          flagged.push({
            article: r.article,
            metrics: r.metrics,
            status: 'idle',
            candidates: galleryCandidates,
            recommendedUrl: null,
            aiReason: null,
            usedAi: false,
            needsManualFrame: false,
            message: null,
          });
        }
      }
      setScannedCount(Math.min(i + BATCH, pool.length));
      setUnverifiableCount(unreadable);
    }

    setEntries(flagged);
    setHasScanned(true);
    setScanning(false);

    if (flagged.length === 0) {
      toast.success(`Listo: no se detectaron portadas negras en ${pool.length} notas.`);
    } else {
      toast.info(`Se detectaron ${flagged.length} portadas oscuras. Usa "Reemplazar" en cada una.`);
    }
  };

  const fetchCandidatesForEntry = async (articleId: string) => {
    const entry = entries.find((e) => e.article.id === articleId);
    if (!entry) return;

    setEntries((prev) =>
      prev.map((e) => (e.article.id === articleId ? { ...e, status: 'loading', message: null } : e))
    );

    try {
      const res = await fetch('/api/thumbnail-analyzer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'candidates',
          videoUrl: entry.article.videoUrl || '',
          youtubeVideoId: entry.article.youtubeVideoId || '',
          currentImageUrl: entry.article.imageUrl || '',
          title: entry.article.title || '',
          useAi: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Error al analizar fotogramas');

      const rawCandidates: CandidateFrame[] = Array.isArray(data.candidates) ? data.candidates : [];
      const existingGallery = entry.candidates.filter((c) => c.source === 'gallery');
      const combined = [...rawCandidates, ...existingGallery];

      const scored = await Promise.all(
        combined.map(async (c) => {
          const metrics = await analyzeImagePixels(c.url);
          return {
            ...c,
            metrics,
            isRecommended: Boolean(data.recommendedUrl && c.url === data.recommendedUrl),
          };
        })
      );

      scored.sort((a, b) => {
        if (a.isRecommended !== b.isRecommended) return a.isRecommended ? -1 : 1;
        return (b.metrics?.score ?? -999) - (a.metrics?.score ?? -999);
      });

      const bestAuto =
        scored.find((c) => c.isRecommended && isGoodReplacement(c.metrics)) ||
        scored.find((c) => isGoodReplacement(c.metrics)) ||
        null;

      setEntries((prev) =>
        prev.map((e) =>
          e.article.id === articleId
            ? {
                ...e,
                status: 'ready',
                candidates: scored,
                recommendedUrl: bestAuto?.url || data.recommendedUrl || null,
                aiReason: data.reason || null,
                usedAi: Boolean(data.usedAi),
                needsManualFrame: Boolean(data.needsManualFrame),
                message: data.message || null,
              }
            : e
        )
      );
    } catch (err: any) {
      setEntries((prev) =>
        prev.map((e) =>
          e.article.id === articleId
            ? { ...e, status: 'error', message: err.message || 'No se pudieron obtener fotogramas.' }
            : e
        )
      );
    }
  };

  const handleSearchAll = async () => {
    const targets = entries.filter((e) => e.status === 'idle' || e.status === 'error');
    if (targets.length === 0) return;
    setSearchingAll(true);
    for (const target of targets) {
      await fetchCandidatesForEntry(target.article.id);
    }
    setSearchingAll(false);
  };

  const saveCoverUrlDirect = async (articleId: string, finalUrl: string, label?: string): Promise<boolean> => {
    setEntries((prev) =>
      prev.map((e) => (e.article.id === articleId ? { ...e, status: 'saving' } : e))
    );
    try {
      await updateDoc(doc(db, 'articles', articleId), {
        imageUrl: finalUrl,
        ogImage: finalUrl,
      });
      setEntries((prev) =>
        prev.map((e) =>
          e.article.id === articleId
            ? {
                ...e,
                status: 'fixed',
                newImageUrl: finalUrl,
                message: label || 'Portada reemplazada correctamente.',
              }
            : e
        )
      );
      return true;
    } catch (err: any) {
      setEntries((prev) =>
        prev.map((e) =>
          e.article.id === articleId
            ? { ...e, status: 'ready', message: err.message || 'Error al guardar portada.' }
            : e
        )
      );
      toast.error(err.message || 'Error al actualizar portada');
      return false;
    }
  };

  const applyCandidate = async (articleId: string, candidate: CandidateFrame): Promise<boolean> => {
    const entry = entries.find((e) => e.article.id === articleId);
    if (!entry) return false;

    if (candidate.source === 'youtube' || candidate.source === 'gallery') {
      return saveCoverUrlDirect(articleId, candidate.url);
    }

    setEntries((prev) =>
      prev.map((e) => (e.article.id === articleId ? { ...e, status: 'saving' } : e))
    );

    try {
      const payload =
        candidate.source === 'local-video'
          ? { action: 'upload', imageBase64: candidate.url, name: entry.article.slug || entry.article.id }
          : { action: 'upload', imageUrl: candidate.url, name: entry.article.slug || entry.article.id };

      const upRes = await fetch('/api/thumbnail-analyzer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const upData = await upRes.json();
      if (!upRes.ok || !upData.url) {
        throw new Error(upData?.error || 'No se pudo subir el fotograma a ImgBB.');
      }

      return saveCoverUrlDirect(articleId, upData.url, 'Nueva portada guardada en ImgBB.');
    } catch (err: any) {
      setEntries((prev) =>
        prev.map((e) =>
          e.article.id === articleId
            ? { ...e, status: 'ready', message: err.message || 'Error al guardar portada.' }
            : e
        )
      );
      toast.error(err.message || 'Error al actualizar portada');
      return false;
    }
  };

  const handleAutoFixAll = async () => {
    const fixable = entries.filter(
      (e) => e.status === 'ready' && e.candidates.some((c) => isGoodReplacement(c.metrics))
    );
    if (fixable.length === 0) return;

    setFixingAll(true);
    let okCount = 0;
    for (const item of fixable) {
      const pick =
        item.candidates.find((c) => c.isRecommended && isGoodReplacement(c.metrics)) ||
        item.candidates.find((c) => isGoodReplacement(c.metrics));
      if (pick) {
        const ok = await applyCandidate(item.article.id, pick);
        if (ok) okCount += 1;
      }
    }
    setFixingAll(false);
    toast.success(`Se actualizaron ${okCount} portadas automáticamente.`);
  };

  const handleManualFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = uploadTargetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;

    const entry = entries.find((item) => item.article.id === targetId);
    if (!entry) return;

    setEntries((prev) =>
      prev.map((item) => (item.article.id === targetId ? { ...item, status: 'saving' } : item))
    );

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
        reader.readAsDataURL(file);
      });

      const upRes = await fetch('/api/thumbnail-analyzer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upload',
          imageBase64: dataUrl,
          name: entry.article.slug || entry.article.id,
        }),
      });
      const upData = await upRes.json();
      if (!upRes.ok || !upData.url) {
        throw new Error(upData?.error || 'Error subiendo la imagen a ImgBB.');
      }

      await saveCoverUrlDirect(targetId, upData.url, 'Nueva portada guardada en ImgBB.');
      toast.success('Portada reemplazada correctamente.');
    } catch (err: any) {
      setEntries((prev) =>
        prev.map((item) =>
          item.article.id === targetId
            ? { ...item, status: 'ready', message: err.message || 'No se pudo subir la imagen.' }
            : item
        )
      );
      toast.error(err.message || 'Error al subir la portada.');
    }
  };

  const handleVideoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = uploadTargetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;

    setEntries((prev) =>
      prev.map((item) => (item.article.id === targetId ? { ...item, status: 'loading', message: 'Extrayendo fotogramas del video...' } : item))
    );

    try {
      const frames = await extractFramesFromVideoFile(file);
      if (frames.length === 0) throw new Error('No se pudieron extraer fotogramas de este video.');
      setEntries((prev) =>
        prev.map((item) =>
          item.article.id === targetId
            ? {
                ...item,
                status: 'ready',
                candidates: [...frames, ...item.candidates.filter((c) => c.source !== 'local-video')],
                message: 'Elige el mejor fotograma extraído de tu video; se subirá automáticamente a ImgBB.',
              }
            : item
        )
      );
      toast.success(`Se extrajeron ${frames.length} fotogramas del video.`);
    } catch (err: any) {
      setEntries((prev) =>
        prev.map((item) =>
          item.article.id === targetId
            ? { ...item, status: 'ready', message: err.message || 'No se pudo procesar el video.' }
            : item
        )
      );
      toast.error(err.message || 'Error al leer el video');
    }
  };

  const handlePasteUrlSave = async (articleId: string) => {
    const url = pasteUrlValue.trim();
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      toast.error('Ingresa una URL de imagen válida (https://...).');
      return;
    }
    const entry = entries.find((e) => e.article.id === articleId);
    if (!entry) return;

    setEntries((prev) =>
      prev.map((e) => (e.article.id === articleId ? { ...e, status: 'saving' } : e))
    );

    try {
      // Try persisting to ImgBB first; if URL is already on i.ibb.co save directly
      let finalUrl = url;
      if (!url.includes('i.ibb.co')) {
        const upRes = await fetch('/api/thumbnail-analyzer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'upload',
            imageUrl: url,
            name: entry.article.slug || entry.article.id,
          }),
        });
        const upData = await upRes.json();
        if (upRes.ok && upData.url) {
          finalUrl = upData.url;
        }
      }

      const ok = await saveCoverUrlDirect(articleId, finalUrl, 'Portada reemplazada desde URL.');
      if (ok) {
        setPasteTargetId(null);
        setPasteUrlValue('');
        toast.success('Portada reemplazada correctamente.');
      }
    } catch (err: any) {
      setEntries((prev) =>
        prev.map((e) =>
          e.article.id === articleId
            ? { ...e, status: 'ready', message: err.message || 'No se pudo guardar la URL.' }
            : e
        )
      );
      toast.error(err.message || 'Error al reemplazar la portada.');
    }
  };

  const fixableCount = entries.filter(
    (e) => e.status === 'ready' && e.candidates.some((c) => isGoodReplacement(c.metrics))
  ).length;
  const fixedCount = entries.filter((e) => e.status === 'fixed').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={onClose} />

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleManualFileSelected}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleVideoFileSelected}
      />

      <div className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-5 sm:p-6">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-black uppercase tracking-tight text-slate-900">
              <ScanSearch className="h-5 w-5 text-[#00AEEF]" />
              Analizador y reemplazo de portadas oscuras
            </h2>
            <p className="text-xs text-slate-500 max-w-xl leading-relaxed">
              Detecta portadas en negro y reemplázalas al instante con fotogramas de YouTube/Facebook, sacando un frame de tu MP4, subiendo una captura o pegando una URL (todo se guarda permanente en ImgBB).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar analizador"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-100 bg-slate-50/70 px-5 py-3.5 sm:px-6">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setOnlyVideos(true)}
              className={cn(
                'rounded-md px-3 py-1.5 text-[10px] font-black uppercase tracking-wider cursor-pointer transition-colors',
                onlyVideos ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-900'
              )}
            >
              Solo videos
            </button>
            <button
              type="button"
              onClick={() => setOnlyVideos(false)}
              className={cn(
                'rounded-md px-3 py-1.5 text-[10px] font-black uppercase tracking-wider cursor-pointer transition-colors',
                !onlyVideos ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-900'
              )}
            >
              Todas las notas
            </button>
          </div>

          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700"
          >
            <option value="all">Todas las categorías ({articles.length})</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <Button
            type="button"
            disabled={scanning || pool.length === 0}
            onClick={handleScan}
            className="ml-auto h-9 rounded-lg bg-[#00AEEF] hover:bg-[#0284C7] text-white text-[10px] font-black uppercase tracking-wider px-4 cursor-pointer"
          >
            {scanning ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Escaneando {scannedCount}/{scanTotal}
              </>
            ) : (
              <>
                <ScanSearch className="mr-1.5 h-3.5 w-3.5" />
                Escanear ({pool.length})
              </>
            )}
          </Button>
        </div>

        {/* Summary & batch actions when flagged */}
        {hasScanned && entries.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-100 bg-amber-50/70 px-5 py-3 sm:px-6 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-amber-900 font-bold">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <span>{entries.length} portadas detectadas</span>
              {fixedCount > 0 && (
                <Badge className="bg-emerald-600 text-white border-none text-[10px]">
                  {fixedCount} corregidas
                </Badge>
              )}
              {unverifiableCount > 0 && (
                <span className="text-[10px] font-medium text-amber-800/80">
                  ({unverifiableCount} no verificables por CORS)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={searchingAll}
                onClick={handleSearchAll}
                className="h-8 rounded-lg border-slate-300 bg-white text-[10px] font-black uppercase tracking-wider cursor-pointer"
              >
                {searchingAll ? (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="mr-1 h-3 w-3 text-[#00AEEF]" />
                )}
                Buscar fotogramas
              </Button>
              {fixableCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={fixingAll}
                  onClick={handleAutoFixAll}
                  className="h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black uppercase tracking-wider cursor-pointer"
                >
                  {fixingAll ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="mr-1 h-3 w-3" />
                  )}
                  Auto-corregir ({fixableCount})
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {!hasScanned && !scanning && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 py-14 px-6 text-center space-y-2">
              <ImageOff className="mx-auto h-9 w-9 text-slate-300" />
              <p className="text-sm font-black uppercase tracking-tight text-slate-800">
                Listo para revisar {pool.length} publicaciones
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                El análisis corre en tu navegador usando 0 lecturas extra a Firestore.
              </p>
            </div>
          )}

          {scanning && (
            <div className="space-y-3 py-10">
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-[#00AEEF] transition-all duration-150"
                  style={{ width: `${scanTotal > 0 ? (scannedCount / scanTotal) * 100 : 0}%` }}
                />
              </div>
              <p className="text-center text-xs font-bold text-slate-500">
                Analizando brillo y detalle de {scannedCount} de {scanTotal} portadas...
              </p>
            </div>
          )}

          {hasScanned && entries.length === 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 py-12 px-6 text-center space-y-2">
              <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600" />
              <p className="text-sm font-black uppercase tracking-tight text-emerald-950">
                No se encontraron portadas en negro
              </p>
              <p className="text-xs text-emerald-800/80">
                Se revisaron {scannedCount} notas ({unverifiableCount} no verificables por restricciones externas).
              </p>
            </div>
          )}

          {entries.map((entry) => {
            const { article, metrics } = entry;
            const isVitalFit = isVitalFitArticle(article);
            const showPaste = pasteTargetId === article.id;

            return (
              <div
                key={article.id}
                className={cn(
                  'rounded-xl border p-4 space-y-3 transition-colors',
                  entry.status === 'fixed'
                    ? 'border-emerald-200 bg-emerald-50/40'
                    : 'border-slate-200 bg-white'
                )}
              >
                <div className="flex flex-col sm:flex-row gap-3.5 items-start">
                  <div className="relative h-20 w-32 shrink-0 overflow-hidden rounded-lg bg-slate-900 border border-slate-200">
                    <img
                      src={getSafeImageUrl(entry.newImageUrl || article.imageUrl)}
                      alt={article.title}
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <span
                      className={cn(
                        'absolute bottom-1 left-1 rounded-sm px-1.5 py-0.5 text-[8px] font-black uppercase',
                        entry.status === 'fixed'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-red-600 text-white'
                      )}
                    >
                      {entry.status === 'fixed' ? 'Reemplazada' : `${Math.round(metrics.darkPct)}% oscuro`}
                    </span>
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <p className="text-sm font-black leading-snug text-slate-900 line-clamp-2">
                      {article.title}
                    </p>
                    <p className={cn('text-[11px] font-semibold', entry.status === 'fixed' ? 'text-emerald-700' : 'text-red-600')}>
                      {entry.status === 'fixed'
                        ? entry.message || 'Portada actualizada en Firestore'
                        : metrics.reason}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {entry.status !== 'fixed' && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={entry.status === 'saving'}
                            onClick={() => {
                              uploadTargetIdRef.current = article.id;
                              fileInputRef.current?.click();
                            }}
                            className="h-7 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold px-2.5 cursor-pointer"
                          >
                            <Upload className="mr-1 h-3 w-3" />
                            Subir foto
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={entry.status === 'loading' || entry.status === 'saving'}
                            onClick={() => {
                              uploadTargetIdRef.current = article.id;
                              videoInputRef.current?.click();
                            }}
                            className="h-7 rounded-md text-[10px] font-bold px-2.5 cursor-pointer"
                          >
                            <Film className="mr-1 h-3 w-3 text-[#00AEEF]" />
                            Sacar frame MP4
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={entry.status === 'saving'}
                            onClick={() => {
                              setPasteTargetId(showPaste ? null : article.id);
                              setPasteUrlValue('');
                            }}
                            className="h-7 rounded-md text-[10px] font-bold px-2.5 cursor-pointer"
                          >
                            <Link2 className="mr-1 h-3 w-3" />
                            Pegar URL
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={entry.status === 'loading' || entry.status === 'saving'}
                            onClick={() => fetchCandidatesForEntry(article.id)}
                            className="h-7 rounded-md text-[10px] font-bold px-2.5 cursor-pointer"
                          >
                            {entry.status === 'loading' ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCw className="mr-1 h-3 w-3" />
                            )}
                            Buscar fotogramas
                          </Button>
                          {isVitalFit && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={entry.status === 'saving'}
                              onClick={() =>
                                saveCoverUrlDirect(article.id, vitalfitLogo, 'Reemplazada con portada oficial VitalFIT.')
                              }
                              className="h-7 rounded-md border-[#004C97]/40 text-[#004C97] hover:bg-[#004C97] hover:text-white text-[10px] font-bold px-2.5 cursor-pointer"
                            >
                              <Dumbbell className="mr-1 h-3 w-3" />
                              Usar logo VitalFIT
                            </Button>
                          )}
                        </>
                      )}
                      {article.videoUrl && (
                        <a
                          href={article.videoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[10px] font-bold text-slate-600 hover:text-slate-900"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Abrir video
                        </a>
                      )}
                      <Link
                        to={`/admin/articulos/editar/${article.id}`}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[10px] font-bold text-slate-600 hover:text-slate-900"
                      >
                        <Edit className="h-3 w-3" />
                        Editar
                      </Link>
                    </div>
                  </div>
                </div>

                {/* Inline URL replacement input */}
                {showPaste && entry.status !== 'fixed' && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <Input
                      type="url"
                      value={pasteUrlValue}
                      onChange={(e) => setPasteUrlValue(e.target.value)}
                      placeholder="https://... pega la URL de la nueva imagen"
                      className="h-9 flex-1 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={entry.status === 'saving'}
                      onClick={() => handlePasteUrlSave(article.id)}
                      className="h-9 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black uppercase tracking-wider px-4 cursor-pointer"
                    >
                      {entry.status === 'saving' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        'Guardar portada'
                      )}
                    </Button>
                  </div>
                )}

                {entry.aiReason && entry.status !== 'fixed' && (
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-sky-800 bg-sky-50 border border-sky-100 rounded-lg px-3 py-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-[#00AEEF] shrink-0" />
                    IA: {entry.aiReason}
                  </p>
                )}

                {entry.message && entry.status !== 'fixed' && (
                  <p className="text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
                    {entry.message}
                  </p>
                )}

                {entry.candidates.length > 0 && entry.status !== 'fixed' && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-1">
                    {entry.candidates.map((cand) => {
                      const good = isGoodReplacement(cand.metrics);
                      return (
                        <button
                          key={`${cand.source}-${cand.label}-${cand.url.slice(-24)}`}
                          type="button"
                          disabled={entry.status === 'saving'}
                          onClick={() => applyCandidate(article.id, cand)}
                          className={cn(
                            'group flex flex-col overflow-hidden rounded-lg border text-left transition-colors cursor-pointer',
                            cand.isRecommended
                              ? 'border-[#00AEEF] ring-1 ring-[#00AEEF]/30'
                              : good
                              ? 'border-emerald-200 hover:border-emerald-500'
                              : 'border-slate-200 opacity-75 hover:opacity-100'
                          )}
                        >
                          <div className="relative aspect-video bg-slate-900 overflow-hidden">
                            <img
                              src={cand.url.startsWith('data:') ? cand.url : getSafeImageUrl(cand.url)}
                              alt={cand.label}
                              className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                              referrerPolicy="no-referrer"
                            />
                            {cand.isRecommended && (
                              <span className="absolute top-1 left-1 rounded-sm bg-[#00AEEF] px-1.5 py-0.5 text-[8px] font-black uppercase text-white">
                                Recomendada
                              </span>
                            )}
                          </div>
                          <div className="p-2 space-y-0.5 bg-white">
                            <p className="text-[10px] font-bold text-slate-900 truncate">{cand.label}</p>
                            <p className={cn('text-[9px] font-semibold', good ? 'text-emerald-600' : 'text-red-500')}>
                              {cand.metrics
                                ? `${Math.round(cand.metrics.darkPct)}% osc · luz ${Math.round(cand.metrics.meanLuma)}`
                                : 'Clic para usar'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
