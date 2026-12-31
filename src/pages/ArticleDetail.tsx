import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { collection, query, where, getDocs, doc, updateDoc, increment, addDoc, Timestamp } from 'firebase/firestore';
import { db } from '@/firebase';
import { Article } from '@/types';
import PublicLayout from '@/components/Layout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import ReactMarkdown from 'react-markdown';
import { Share2, MessageCircle, Eye, Facebook, Twitter, Link as LinkIcon, ArrowLeft, Calendar } from 'lucide-react';
import { toast } from 'sonner';
import { motion } from 'motion/react';
import { getSafeImageUrl, cn } from '@/lib/utils';
import { useSettings } from '@/lib/SettingsContext';
import { dataCache } from '@/lib/dataCache';
import Secciones from '@/components/Secciones';
import PromoAd from '@/components/PromoAd';
import { isVitalFitArticle, resolveArticleSections, getSectionIcon } from '@/components/VitalFitView';

export default function ArticleDetail() {
  const { settings } = useSettings();
  const { slug } = useParams();
  
  // Try to find the article in the local dataCache first for instant hydration!
  const initialArticleValue = slug ? (dataCache.articles.find(a => a.slug === slug) || null) : null;
  
  const [article, setArticle] = useState<Article | null>(initialArticleValue);
  const [loading, setLoading] = useState(!initialArticleValue);

  useEffect(() => {
    const fetchArticle = async () => {
      if (!slug) return;
      
      const cached = dataCache.articles.find(a => a.slug === slug);
      if (cached) {
        setArticle(cached);
        setLoading(false);
      }
      
      const q = query(collection(db, 'articles'), where('slug', '==', slug));
      const snapshot = await getDocs(q);
      
      if (!snapshot.empty) {
        const data = { id: snapshot.docs[0].id, ...snapshot.docs[0].data() } as Article;
        setArticle(data);
        
        // Increment views
        const articleRef = doc(db, 'articles', data.id);
        await updateDoc(articleRef, { views: increment(1) });

        // Log activity
        await addDoc(collection(db, 'activity'), {
          type: 'view',
          articleId: data.id,
          timestamp: Timestamp.now(),
          userId: 'anonymous'
        });
      }
      setLoading(false);
    };

    fetchArticle();
  }, [slug]);

  useEffect(() => {
    if (!article) return;

    const previousTitle = document.title;
    document.title = `${article.title} | ${settings.siteName || 'Zapotlán Gráfico'}`;

    const updateMetaTag = (selector: string, attributeName: string, attributeValue: string, contentValue: string) => {
      let element = document.querySelector(selector);
      if (!element) {
        element = document.createElement('meta');
        element.setAttribute(attributeName, attributeValue);
        document.head.appendChild(element);
      }
      element.setAttribute('content', contentValue || '');
    };

    const finalDescription = article.metaDescription || article.summary || '';
    const finalOgTitle = article.ogTitle || article.title || '';
    const finalOgDescription = article.ogDescription || finalDescription;
    const finalOgImage = article.ogImage || article.imageUrl || '';

    updateMetaTag('meta[name="description"]', 'name', 'description', finalDescription);
    updateMetaTag('meta[property="og:title"]', 'property', 'og:title', finalOgTitle);
    updateMetaTag('meta[property="og:description"]', 'property', 'og:description', finalOgDescription);
    updateMetaTag('meta[property="og:image"]', 'property', 'og:image', finalOgImage);
    updateMetaTag('meta[property="og:url"]', 'property', 'og:url', window.location.href);
    updateMetaTag('meta[property="og:type"]', 'property', 'og:type', 'article');

    // Twitter
    updateMetaTag('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
    updateMetaTag('meta[name="twitter:title"]', 'name', 'twitter:title', finalOgTitle);
    updateMetaTag('meta[name="twitter:description"]', 'name', 'twitter:description', finalOgDescription);
    updateMetaTag('meta[name="twitter:image"]', 'name', 'twitter:image', finalOgImage);

    return () => {
      document.title = previousTitle;
    };
  }, [article, settings]);

  const handleShare = async (platform: string) => {
    if (!article) return;
    const url = window.location.href;
    
    if (platform === 'copy') {
      await navigator.clipboard.writeText(url);
      toast.success('Enlace copiado al portapapeles');
      return;
    }

    const encodedUrl = encodeURIComponent(url);
    const encodedTitle = encodeURIComponent(article.title || settings.siteName);
    const shareUrl =
      platform === 'facebook'
        ? `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`
        : platform === 'twitter'
          ? `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}`
          : '';

    if (shareUrl) {
      window.open(shareUrl, '_blank', 'noopener,noreferrer');
    }

    try {
      await addDoc(collection(db, 'activity'), {
        type: 'share',
        articleId: article.id,
        timestamp: Timestamp.now(),
        userId: 'anonymous'
      });
    } catch (err) {
      console.warn('Could not log share activity:', err);
    }
  };

  if (loading) {
    return (
      <PublicLayout>
        <div className="flex h-[60vh] items-center justify-center">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-[#00AEEF] border-t-transparent"></div>
        </div>
      </PublicLayout>
    );
  }

  if (!article) {
    return (
      <PublicLayout>
        <div className="flex h-[60vh] flex-col items-center justify-center space-y-6">
          <div className="text-8xl font-black text-slate-200">404</div>
          <h1 className="text-2xl font-black uppercase tracking-tighter">Nota no encontrada</h1>
          <Link to="/">
            <Button className="rounded-full bg-[#00AEEF] hover:bg-[#00AEEF]/90 px-8">
              <ArrowLeft className="mr-2 h-4 w-4" /> Volver al inicio
            </Button>
          </Link>
        </div>
      </PublicLayout>
    );
  }

  const isVitalFit = isVitalFitArticle(article);
  const vitalFitTrainingType = isVitalFit ? resolveArticleSections(article)[0] : '';
  const VitalFitIcon = isVitalFit ? getSectionIcon(vitalFitTrainingType) : null;

  const headerBlock = (
    <div className={cn('space-y-5', isVitalFit ? 'space-y-4' : 'space-y-6')}>
      {!isVitalFit && (
        <div className="flex flex-wrap items-center gap-3">
          {article.categories?.map((cat) => (
            <Badge
              key={cat}
              className="bg-[#ED1C24] text-white border-none px-4 py-1 text-[10px] font-black uppercase tracking-widest"
            >
              {cat}
            </Badge>
          ))}
        </div>
      )}

      <h1
        className={cn(
          'font-black leading-[1.1] tracking-tighter',
          isVitalFit
            ? 'text-2xl sm:text-4xl lg:text-5xl text-[#062852]'
            : 'text-4xl sm:text-5xl lg:text-6xl text-slate-900'
        )}
      >
        {article.title}
      </h1>

      {article.summary && (
        <p
          className={cn(
            'font-medium text-slate-600 leading-relaxed border-l-4 pl-5',
            isVitalFit ? 'text-base sm:text-lg border-[#F5C518]' : 'text-xl text-slate-500 border-[#FFF200] pl-6'
          )}
        >
          {article.summary}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-5 sm:gap-6 py-3.5 border-y border-slate-100 text-[10px] font-black uppercase tracking-widest text-slate-400">
        {settings.showAuthor !== false && (
          <div className="flex items-center gap-2">
            <div
              className={cn(
                'h-8 w-8 rounded-full flex items-center justify-center text-white font-black',
                isVitalFit ? 'bg-[#004C97]' : 'bg-[#00AEEF]'
              )}
            >
              {(article.author || 'Z')[0]}
            </div>
            <span className="text-slate-900">{article.author || 'Redacción'}</span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <Calendar className={cn('h-4 w-4', isVitalFit ? 'text-[#C8102E]' : 'text-[#ED1C24]')} />
          <span>
            {article.createdAt && typeof (article.createdAt as any).toDate === 'function'
              ? format((article.createdAt as any).toDate(), "d 'de' MMMM, yyyy", { locale: es })
              : ''}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Eye className={cn('h-4 w-4', isVitalFit ? 'text-[#004C97]' : 'text-[#00AEEF]')} />
          <span>{article.views} vistas</span>
        </div>
      </div>
    </div>
  );

  const mediaBlock = (
    <div
      className={cn(
        'relative overflow-hidden bg-slate-900 transition-all duration-300',
        isVitalFit ? 'rounded-xl shadow-lg' : 'rounded-[2.5rem] shadow-2xl',
        article.videoUrl && article.videoAspectRatio === 'vertical'
          ? 'aspect-[9/16] max-w-sm mx-auto w-full border border-slate-800'
          : 'w-full'
      )}
    >
      {article.videoUrl ? (
        <div
          className={cn(
            'w-full h-full',
            article.videoAspectRatio === 'vertical' ? '' : 'aspect-video'
          )}
        >
          <iframe
            title={article.title || 'Video del artículo'}
            src={(() => {
              const raw = article.videoUrl || '';
              if (raw.includes('facebook.com') || raw.includes('fb.watch') || raw.includes('fb.me')) {
                return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(raw)}&show_text=0&autoplay=true&muted=true`;
              }
              const ytMatch = raw.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|live\/|shorts\/))([\w-]{11})/);
              if (ytMatch) {
                return `https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1&mute=1&playsinline=1&rel=0`;
              }
              try {
                const parsed = new URL(raw);
                return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? raw : 'about:blank';
              } catch {
                return 'about:blank';
              }
            })()}
            className="h-full w-full border-0 animate-fade-in"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
          ></iframe>
        </div>
      ) : (
        <img
          src={getSafeImageUrl(article.imageUrl)}
          alt={article.title}
          className="w-full object-cover"
          referrerPolicy="no-referrer"
        />
      )}
    </div>
  );

  return (
    <PublicLayout>
      <div className={cn('container mx-auto px-4 space-y-6', isVitalFit ? 'py-4 sm:py-6' : 'py-8 space-y-8')}>
        {/* Secciones Bar */}
        <div className="mx-auto max-w-4xl">
          <Secciones currentCategory={isVitalFit ? 'VITALfit' : article.categories?.[0] || 'General'} />
        </div>

        <motion.article
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className={cn('mx-auto max-w-4xl', isVitalFit ? 'space-y-6' : 'space-y-10')}
        >
          {isVitalFit ? (
            <>
              {/* Video-first VitalFIT layout: Training Type -> Video -> Title & Description */}
              <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="flex h-[3px] w-full">
                  <div className="flex-[2] bg-[#004C97]" />
                  <div className="flex-1 bg-[#C8102E]" />
                  <div className="flex-1 bg-[#F5C518]" />
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#004C97] text-[#F5C518]">
                      {VitalFitIcon && <VitalFitIcon className="h-4 w-4 stroke-[2.2]" />}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400 leading-none">
                        Tipo de entrenamiento
                      </p>
                      <p className="mt-0.5 text-sm sm:text-base font-black uppercase tracking-tight text-[#062852] truncate">
                        {vitalFitTrainingType}
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/categoria/VITALfit"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#062852] hover:border-[#004C97] hover:text-[#004C97] transition-colors"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    VitalFIT
                  </Link>
                </div>
              </div>

              {mediaBlock}
              {headerBlock}
            </>
          ) : (
            <>
              {headerBlock}
              {mediaBlock}
            </>
          )}

          {/* Content Body */}
          <div className="grid gap-12 lg:grid-cols-[1fr_240px]">
            <div className="prose prose-slate prose-lg max-w-none 
              prose-headings:font-black prose-headings:tracking-tighter prose-headings:uppercase
              prose-p:leading-relaxed prose-p:text-slate-600 prose-p:font-medium
              prose-strong:text-slate-900 prose-strong:font-black
              prose-a:text-[#00AEEF] prose-a:no-underline hover:prose-a:underline
              prose-img:rounded-3xl prose-img:shadow-xl">
              <ReactMarkdown>{article.content}</ReactMarkdown>

              {/* Banner de Publicidad Interna en la nota */}
              <PromoAd type="horizontal" className="my-8" />

              {article.tags && article.tags.length > 0 && (
                <div className="mt-12 flex flex-wrap gap-2.5 pt-6 border-t border-slate-100">
                  {article.tags.map(tag => (
                    <span 
                      key={tag} 
                      className="inline-flex items-center text-[10px] font-black uppercase tracking-wider text-[#00AEEF] bg-[#00AEEF]/5 hover:bg-[#00AEEF]/10 px-3.5 py-1.5 rounded-full transition-all"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Sticky Sidebar Actions */}
            <aside className="hidden lg:block">
              <div className="sticky top-32 space-y-6">
                <PromoAd type="square" className="w-full" />
                <div className="flex flex-col gap-3">
                  <Button 
                    variant="outline" 
                    size="icon" 
                    className="h-14 w-14 rounded-2xl border-slate-200 text-[#1877F2] hover:bg-[#1877F2] hover:text-white hover:border-[#1877F2] transition-all shadow-sm"
                    onClick={() => handleShare('facebook')}
                    title="Compartir en Facebook"
                  >
                    <Facebook className="h-6 w-6" />
                  </Button>
                  <Button 
                    variant="outline" 
                    size="icon" 
                    className="h-14 w-14 rounded-2xl border-slate-200 text-[#1DA1F2] hover:bg-[#1DA1F2] hover:text-white hover:border-[#1DA1F2] transition-all shadow-sm"
                    onClick={() => handleShare('twitter')}
                    title="Compartir en Twitter / X"
                  >
                    <Twitter className="h-6 w-6" />
                  </Button>
                  <Button 
                    variant="outline" 
                    size="icon" 
                    className="h-14 w-14 rounded-2xl border-slate-200 text-slate-700 hover:bg-slate-900 hover:text-white hover:border-slate-900 transition-all shadow-sm"
                    onClick={() => handleShare('copy')}
                    title="Copiar enlace"
                  >
                    <LinkIcon className="h-6 w-6" />
                  </Button>
                </div>
                <div className="h-px bg-slate-100" />
                <div className="flex flex-col items-center gap-1 text-[10px] font-black uppercase tracking-widest text-slate-400">
                  <MessageCircle className="h-6 w-6 text-[#00AEEF]" />
                  <span>{article.interactions}</span>
                </div>
              </div>
            </aside>
          </div>

          {/* Mobile Actions */}
          <div className="flex items-center justify-center gap-6 border-t border-slate-100 py-10 lg:hidden">
            <Button variant="ghost" size="icon" className="h-12 w-12 rounded-full bg-slate-100 hover:bg-[#1877F2]/10" onClick={() => handleShare('facebook')}>
              <Facebook className="h-5 w-5 text-[#1877F2]" />
            </Button>
            <Button variant="ghost" size="icon" className="h-12 w-12 rounded-full bg-slate-100 hover:bg-[#1DA1F2]/10" onClick={() => handleShare('twitter')}>
              <Twitter className="h-5 w-5 text-[#1DA1F2]" />
            </Button>
            <Button variant="ghost" size="icon" className="h-12 w-12 rounded-full bg-slate-100 hover:bg-slate-200" onClick={() => handleShare('copy')}>
              <LinkIcon className="h-5 w-5 text-slate-700" />
            </Button>
          </div>
        </motion.article>
      </div>
    </PublicLayout>
  );
}
