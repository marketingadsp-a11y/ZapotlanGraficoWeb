import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, Search, Facebook, Twitter, Instagram, Newspaper, X, ChevronRight, Bell, Globe, Youtube, Video, ExternalLink, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { useSettings } from '@/lib/SettingsContext';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence, useScroll, useTransform, useReducedMotion } from 'motion/react';
import { DEFAULT_NAV_MENU, DEFAULT_VITALFIT_LOGO_URL, CATEGORY_ICON_MAP, resolveCategoryIcon } from '@/lib/constants';
import { EASE_DRAWER, SPRING_LAYOUT, SPRING_PRESS } from '@/lib/ease';
import { NavMenuItem } from '@/types';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  const { settings, categories: dbCategories } = useSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const [isScrolled, setIsScrolled] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [isSearchExpanded, setIsSearchExpanded] = React.useState(false);
  const [headerSearchQuery, setHeaderSearchQuery] = React.useState('');
  const reduceMotion = useReducedMotion();
  const { scrollY } = useScroll();
  
  const headerHeight = useTransform(scrollY, [0, 50], [80, 64]);
  const headerBg = useTransform(
    scrollY,
    [0, 50],
    ["rgba(255, 255, 255, 1)", "rgba(255, 255, 255, 0.8)"]
  );

  React.useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const mainNav = React.useMemo<NavMenuItem[]>(() => {
    const list = (settings.navigationMenu && Array.isArray(settings.navigationMenu) && settings.navigationMenu.length > 0)
      ? settings.navigationMenu
      : DEFAULT_NAV_MENU;
    return [...list]
      .filter(item => item.isActive !== false)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [settings.navigationMenu]);

  const displayCategories = React.useMemo(() => {
    const filterValid = (name: string) => {
      const clean = name.trim();
      const compact = clean.toLowerCase().replace(/[\s\-_]/g, '');
      return (
        clean.length >= 2 &&
        clean.length <= 32 &&
        !clean.startsWith('#') &&
        !clean.includes('/') &&
        !clean.includes('?') &&
        compact !== 'vitalfit' // Featured prominently in its own spotlight card above
      );
    };
    if (dbCategories && dbCategories.length > 0) {
      return dbCategories.map((c) => (c.name || '').trim()).filter(filterValid).slice(0, 8);
    }
    return ['Local', 'General', 'Deportes', 'Cultura', 'Policiaca'];
  }, [dbCategories]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-slate-900 selection:bg-brand-blue/20 selection:text-brand-blue overflow-x-hidden w-full">
      {/* Top Bar - Editorial info strip on desktop */}
      <div className="hidden lg:block bg-slate-950 py-1.5 text-center border-b border-white/5">
        <div className="container mx-auto px-4 flex justify-between items-center max-w-7xl">
          <div className="flex items-center gap-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">
            <span className="flex items-center gap-1.5">
              <Globe className="h-3 w-3 text-[#00AEEF]" />
              Zapotlán el Grande, Jalisco
            </span>
            <span className="h-1 w-1 rounded-full bg-slate-700" />
            <span>{format(new Date(), "EEEE, d 'de' MMMM, yyyy", { locale: es })}</span>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/admin/login" className="text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-white transition-colors">
              Acceso Staff
            </Link>
          </div>
        </div>
      </div>

      {/* Desktop Brand Masthead — generous breathing room so the logo truly stands out */}
      <div className="hidden lg:block bg-white border-b border-slate-100">
        <div className="container mx-auto px-4 max-w-7xl py-5 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-slate-400 min-w-[200px]">
            <span className="h-2 w-2 rounded-full bg-[#ED1C24]" />
            <span>Edición Digital</span>
          </div>

          <Link to="/" className="flex items-center justify-center group">
            {settings.logoUrl ? (
              <img
                data-site-logo
                src={settings.logoUrl}
                alt={settings.siteName}
                className="h-[68px] xl:h-[78px] w-auto max-w-[340px] object-contain transition-transform duration-300 group-hover:scale-[1.03]"
              />
            ) : (
              <div data-site-logo className="flex flex-col items-center">
                <span className="text-4xl xl:text-5xl font-black tracking-tighter leading-none">
                  <span className="text-brand-blue">ZAPOTLÁN</span>
                  <span className="text-brand-red">GRÁFICO</span>
                </span>
                <span className="text-[8px] font-black uppercase tracking-[0.5em] text-slate-400 mt-1.5">
                  Periodismo con Identidad
                </span>
              </div>
            )}
          </Link>

          <div className="flex items-center justify-end gap-1.5 min-w-[200px]">
            {settings.facebookUrl && (
              <a href={settings.facebookUrl} target="_blank" rel="noopener noreferrer" title="Facebook">
                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl bg-slate-50 border border-slate-100 text-[#1877F2] hover:bg-[#1877F2] hover:text-white hover:border-[#1877F2] transition-all">
                  <Facebook className="h-4 w-4" />
                </Button>
              </a>
            )}
            {settings.instagramUrl && (
              <a href={settings.instagramUrl} target="_blank" rel="noopener noreferrer" title="Instagram">
                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl bg-slate-50 border border-slate-100 text-[#E1306C] hover:bg-[#E1306C] hover:text-white hover:border-[#E1306C] transition-all">
                  <Instagram className="h-4 w-4" />
                </Button>
              </a>
            )}
            {settings.twitterUrl && (
              <a href={settings.twitterUrl} target="_blank" rel="noopener noreferrer" title="Twitter / X">
                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl bg-slate-50 border border-slate-100 text-[#1DA1F2] hover:bg-[#1DA1F2] hover:text-white hover:border-[#1DA1F2] transition-all">
                  <Twitter className="h-4 w-4" />
                </Button>
              </a>
            )}
            {settings.youtubeUrl && (
              <a href={settings.youtubeUrl} target="_blank" rel="noopener noreferrer" title="YouTube">
                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl bg-slate-50 border border-slate-100 text-[#FF0000] hover:bg-[#FF0000] hover:text-white hover:border-[#FF0000] transition-all">
                  <Youtube className="h-4 w-4" />
                </Button>
              </a>
            )}
            {settings.tiktokUrl && (
              <a href={settings.tiktokUrl} target="_blank" rel="noopener noreferrer" title="TikTok">
                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl bg-slate-50 border border-slate-100 text-slate-800 hover:bg-slate-900 hover:text-white hover:border-slate-900 transition-all">
                  <Video className="h-4 w-4" />
                </Button>
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Sticky Header — Prominent centered logo on mobile, sleek nav + compact logo on desktop */}
      <header
        className={cn(
          "sticky top-0 z-50 w-full transition-all duration-300 bg-white/95 backdrop-blur-md",
          isScrolled
            ? "shadow-[0_10px_30px_rgba(15,23,42,0.08)]"
            : "shadow-[0_2px_12px_rgba(15,23,42,0.04)]"
        )}
      >
        <div className="container mx-auto px-3 sm:px-4 max-w-7xl relative">
          <div
            className={cn(
              "grid grid-cols-[44px_1fr_44px] lg:flex lg:items-center lg:justify-between gap-2 transition-all duration-300",
              isScrolled ? "h-[64px] lg:h-[60px]" : "h-[76px] lg:h-[62px]"
            )}
          >
            {/* Mobile Menu Trigger & Redesigned Editorial Drawer */}
            <div className="lg:hidden flex items-center justify-start">
              <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
                <SheetTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Abrir menú"
                      className="h-10 w-10 rounded-md bg-slate-50 border border-slate-200 hover:bg-slate-100 transition-colors"
                    >
                      <Menu className="h-5 w-5 text-slate-800" />
                    </Button>
                  }
                />
                <SheetContent side="left" className="w-[300px] sm:w-[320px] p-0 border-r border-slate-200 bg-white">
                  <div className="flex flex-col h-full">
                    {/* Drawer Brand Header — centered logo */}
                    <motion.div
                      key={mobileMenuOpen ? 'hdr-open' : 'hdr-closed'}
                      initial={reduceMotion ? false : { opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.26, ease: EASE_DRAWER }}
                      className="flex flex-col items-center text-center px-5 pt-6 pb-4 bg-white"
                    >
                      <Link
                        to="/"
                        onClick={() => setMobileMenuOpen(false)}
                        className="inline-flex items-center justify-center"
                      >
                        {settings.logoUrl ? (
                          <img
                            src={settings.logoUrl}
                            alt={settings.siteName}
                            className="h-12 w-auto max-w-[220px] object-contain"
                          />
                        ) : (
                          <span className="text-xl font-black tracking-tighter leading-none">
                            <span className="text-brand-blue">ZAPOTLÁN</span>
                            <span className="text-brand-red">GRÁFICO</span>
                          </span>
                        )}
                      </Link>
                      <p className="mt-2 flex items-center justify-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <Globe className="h-3 w-3 text-[#00AEEF] shrink-0" />
                        <span className="truncate">
                          Ciudad Guzmán · {format(new Date(), "d MMM yyyy", { locale: es })}
                        </span>
                      </p>
                    </motion.div>

                    {/* Matching animated tricolor ribbon */}
                    <div className="h-[4px] w-full shrink-0 animate-tricolor-ribbon" aria-hidden="true" />

                    {/* Scrollable Drawer Body */}
                    <nav className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
                      {/* Embedded Quick Search (16px avoids iOS Safari zoom) */}
                      <motion.form
                        key={mobileMenuOpen ? 'srch-open' : 'srch-closed'}
                        initial={reduceMotion ? false : { opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.24, delay: 0.05, ease: EASE_DRAWER }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const q = headerSearchQuery.trim();
                          if (q) {
                            navigate(`/noticias?search=${encodeURIComponent(q)}`);
                            setMobileMenuOpen(false);
                          }
                        }}
                        className="relative"
                      >
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                        <input
                          type="search"
                          value={headerSearchQuery}
                          onChange={(e) => setHeaderSearchQuery(e.target.value)}
                          placeholder="Buscar noticias..."
                          aria-label="Buscar noticias"
                          className="w-full h-10 rounded-md border border-slate-200 bg-slate-50 pl-9 pr-3 text-base font-medium text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#00AEEF] focus:outline-none"
                        />
                      </motion.form>

                      {/* Primary Navigation — staggered slide-in from left */}
                      <div className="space-y-1">
                        <p className="px-2 pb-1 text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                          Menú
                        </p>
                        {mainNav.map((item, idx) => {
                          const isExternal = item.openInNewTab || item.path.startsWith('http://') || item.path.startsWith('https://');
                          const isSelected = !isExternal && (location.pathname === item.path || (item.path !== '/' && location.pathname.startsWith(item.path)));
                          const NavIcon =
                            item.icon === 'Globe'
                              ? Globe
                              : (item.icon && CATEGORY_ICON_MAP[item.icon]) || Newspaper;

                          const rowClasses = cn(
                            'group relative flex h-11 items-center justify-between gap-2.5 rounded-md px-3 text-[13px] font-bold tracking-tight transition-colors',
                            isSelected
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                          );

                          return (
                            <motion.div
                              key={`${item.id || item.path}-${mobileMenuOpen ? 'open' : 'closed'}`}
                              initial={reduceMotion ? false : { opacity: 0, x: -16 }}
                              animate={{ opacity: 1, x: 0 }}
                              whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                              transition={{
                                duration: 0.28,
                                delay: 0.08 + Math.min(idx * 0.04, 0.24),
                                ease: EASE_DRAWER,
                              }}
                            >
                              {isExternal ? (
                                <a
                                  href={item.path}
                                  target={item.openInNewTab ? "_blank" : undefined}
                                  rel={item.openInNewTab ? "noopener noreferrer" : undefined}
                                  onClick={() => setMobileMenuOpen(false)}
                                  className={rowClasses}
                                >
                                  <span className="flex items-center gap-2.5 min-w-0">
                                    <NavIcon className="h-4 w-4 shrink-0 text-slate-500" />
                                    <span className="truncate">{item.label}</span>
                                    {item.badge && (
                                      <span className="rounded-sm bg-[#ED1C24] px-1.5 py-0.5 text-[8px] font-black uppercase text-white">
                                        {item.badge}
                                      </span>
                                    )}
                                  </span>
                                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                </a>
                              ) : (
                                <Link
                                  to={item.path}
                                  onClick={() => setMobileMenuOpen(false)}
                                  className={rowClasses}
                                >
                                  {isSelected && (
                                    <motion.span
                                      layoutId="mobile-nav-indicator"
                                      transition={reduceMotion ? { duration: 0 } : SPRING_LAYOUT}
                                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-[#00AEEF]"
                                    />
                                  )}
                                  <span className="flex items-center gap-2.5 min-w-0">
                                    <NavIcon
                                      className={cn(
                                        'h-4 w-4 shrink-0',
                                        isSelected ? 'text-[#FFF200]' : 'text-slate-500 group-hover:text-slate-900'
                                      )}
                                    />
                                    <span className="truncate">{item.label}</span>
                                    {item.badge && (
                                      <span className="rounded-sm bg-[#ED1C24] px-1.5 py-0.5 text-[8px] font-black uppercase text-white">
                                        {item.badge}
                                      </span>
                                    )}
                                  </span>
                                  <ChevronRight
                                    className={cn(
                                      'h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5',
                                      isSelected ? 'text-slate-300' : 'text-slate-300'
                                    )}
                                  />
                                </Link>
                              )}
                            </motion.div>
                          );
                        })}
                      </div>

                      {/* Featured VitalFIT Spotlight Card */}
                      <motion.div
                        key={mobileMenuOpen ? 'vf-open' : 'vf-closed'}
                        initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                        transition={{ duration: 0.28, delay: 0.16, ease: EASE_DRAWER }}
                      >
                        <Link
                          to="/categoria/VITALfit"
                          onClick={() => setMobileMenuOpen(false)}
                          className="group block overflow-hidden rounded-lg border border-[#004C97]/30 bg-white hover:border-[#004C97] transition-colors"
                        >
                          <div className="flex h-[3px] w-full">
                            <div className="flex-[2] bg-[#004C97]" />
                            <div className="flex-1 bg-[#C8102E]" />
                            <div className="flex-1 bg-[#F5C518]" />
                          </div>
                          <div className="flex items-center justify-center bg-white px-4 py-2.5">
                            <img
                              src={(settings.vitalfitLogoUrl && settings.vitalfitLogoUrl.trim()) || DEFAULT_VITALFIT_LOGO_URL}
                              alt="VitalFIT con Vania Alfaro"
                              referrerPolicy="no-referrer"
                              className="h-14 w-auto max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          </div>
                          <div className="flex items-center justify-between bg-[#062852] px-3 py-2 text-[10px] font-black uppercase tracking-wider text-white">
                            <span>Rutinas y entrenamiento</span>
                            <ChevronRight className="h-3.5 w-3.5 text-[#F5C518] transition-transform group-hover:translate-x-0.5" />
                          </div>
                        </Link>
                      </motion.div>

                      {/* Flat Vector Sections Grid — subtle staggered pop-in */}
                      <div className="space-y-2 border-t border-slate-100 pt-4">
                        <p className="px-2 text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                          Secciones
                        </p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {displayCategories.map((cat, idx) => {
                            const catDoc = dbCategories.find(
                              (c) => (c.name || '').trim().toLowerCase() === cat.trim().toLowerCase()
                            );
                            const CatIcon = resolveCategoryIcon(cat, catDoc?.icon);
                            const clean = cat.trim().toLowerCase().replace(/[\s\-_]/g, '');
                            const catPath = catDoc?.customUrl?.trim()
                              ? catDoc.customUrl.trim()
                              : (clean === 'losanfitriones' || clean === 'revista' || clean === 'periodico' || clean === 'periodicos')
                              ? '/losanfitriones'
                              : clean === 'noticias'
                              ? '/noticias'
                              : `/categoria/${encodeURIComponent(cat)}`;
                            const isCatActive =
                              decodeURIComponent(location.pathname).toLowerCase() ===
                              decodeURIComponent(catPath).toLowerCase();

                            return (
                              <motion.div
                                key={`${cat}-${mobileMenuOpen ? 'open' : 'closed'}`}
                                initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.95 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                whileTap={reduceMotion ? undefined : { scale: 0.94 }}
                                transition={{
                                  duration: 0.24,
                                  delay: 0.16 + Math.min(idx * 0.03, 0.24),
                                  ease: EASE_DRAWER,
                                }}
                              >
                                <Link
                                  to={catPath}
                                  onClick={() => setMobileMenuOpen(false)}
                                  className={cn(
                                    'flex items-center gap-2 rounded-md border px-2.5 py-2.5 text-[11px] font-bold leading-tight transition-colors min-w-0',
                                    isCatActive
                                      ? 'border-[#00AEEF] bg-[#00AEEF]/10 text-[#0284C7]'
                                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:text-slate-950'
                                  )}
                                >
                                  <CatIcon
                                    className={cn(
                                      'h-3.5 w-3.5 shrink-0 stroke-[2]',
                                      clean === 'facebook'
                                        ? 'text-[#1877F2]'
                                        : clean === 'videos'
                                        ? 'text-[#DC2626]'
                                        : clean === 'policiaca'
                                        ? 'text-[#ED1C24]'
                                        : isCatActive
                                        ? 'text-[#0284C7]'
                                        : 'text-slate-500'
                                    )}
                                  />
                                  <span className="truncate">{cat}</span>
                                </Link>
                              </motion.div>
                            );
                          })}
                        </div>
                      </div>
                    </nav>

                    {/* Compact Footer: Social Links + Staff Access */}
                    <motion.div
                      key={mobileMenuOpen ? 'ftr-open' : 'ftr-closed'}
                      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.26, delay: 0.24, ease: EASE_DRAWER }}
                      className="mt-auto border-t border-slate-200/80 bg-slate-50 px-4 py-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-center gap-2">
                        {settings.facebookUrl && (
                          <motion.a
                            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
                            transition={SPRING_PRESS}
                            href={settings.facebookUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Facebook"
                            className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-[#1877F2] hover:border-[#1877F2] hover:bg-[#1877F2] hover:text-white transition-colors"
                          >
                            <Facebook className="h-4 w-4" />
                          </motion.a>
                        )}
                        {settings.instagramUrl && (
                          <motion.a
                            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
                            transition={SPRING_PRESS}
                            href={settings.instagramUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Instagram"
                            className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-[#E1306C] hover:border-[#E1306C] hover:bg-[#E1306C] hover:text-white transition-colors"
                          >
                            <Instagram className="h-4 w-4" />
                          </motion.a>
                        )}
                        {settings.twitterUrl && (
                          <motion.a
                            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
                            transition={SPRING_PRESS}
                            href={settings.twitterUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Twitter / X"
                            className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-[#1DA1F2] hover:border-[#1DA1F2] hover:bg-[#1DA1F2] hover:text-white transition-colors"
                          >
                            <Twitter className="h-4 w-4" />
                          </motion.a>
                        )}
                        {settings.youtubeUrl && (
                          <motion.a
                            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
                            transition={SPRING_PRESS}
                            href={settings.youtubeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="YouTube"
                            className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-[#FF0000] hover:border-[#FF0000] hover:bg-[#FF0000] hover:text-white transition-colors"
                          >
                            <Youtube className="h-4 w-4" />
                          </motion.a>
                        )}
                        {settings.tiktokUrl && (
                          <motion.a
                            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
                            transition={SPRING_PRESS}
                            href={settings.tiktokUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="TikTok"
                            className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-800 hover:border-slate-900 hover:bg-slate-900 hover:text-white transition-colors"
                          >
                            <Video className="h-4 w-4" />
                          </motion.a>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 text-[10px] font-semibold text-slate-400">
                        <span>© {new Date().getFullYear()} {settings.siteName}</span>
                        <Link
                          to="/admin/login"
                          onClick={() => setMobileMenuOpen(false)}
                          className="inline-flex items-center gap-1 font-bold text-slate-600 hover:text-slate-950"
                        >
                          <Lock className="h-3 w-3" />
                          Staff
                        </Link>
                      </div>
                    </motion.div>
                  </div>
                </SheetContent>
              </Sheet>
            </div>

            {/* Mobile Centered Logo + Desktop Scrolled Compact Logo */}
            <div className="flex items-center justify-center lg:justify-start min-w-0">
              <Link
                to="/"
                className={cn(
                  "flex items-center justify-center group transition-all duration-300",
                  !isScrolled && "lg:opacity-0 lg:pointer-events-none lg:w-0 lg:overflow-hidden"
                )}
              >
                {settings.logoUrl ? (
                  <img
                    data-site-logo
                    src={settings.logoUrl}
                    alt={settings.siteName}
                    className={cn(
                      "w-auto object-contain transition-all duration-300 group-hover:scale-[1.03]",
                      isScrolled
                        ? "h-10 max-w-[210px] lg:h-9 lg:max-w-[180px]"
                        : "h-[52px] sm:h-[56px] max-w-[230px] sm:max-w-[260px]"
                    )}
                  />
                ) : (
                  <div data-site-logo className="flex flex-col items-center">
                    <span
                      className={cn(
                        "font-black tracking-tighter leading-none transition-all duration-300 whitespace-nowrap",
                        isScrolled ? "text-xl lg:text-lg" : "text-2xl sm:text-[1.7rem]"
                      )}
                    >
                      <span className="text-brand-blue">ZAPOTLÁN</span>
                      <span className="text-brand-red">GRÁFICO</span>
                    </span>
                    {!isScrolled && (
                      <span className="text-[7px] font-black uppercase tracking-[0.4em] text-slate-400 mt-1 lg:hidden">
                        Periodismo con Identidad
                      </span>
                    )}
                  </div>
                )}
              </Link>
            </div>

            {/* Desktop Nav — clean centered bar when masthead is visible */}
            <nav className="hidden lg:flex items-center bg-slate-100/70 p-1 rounded-full border border-slate-200/70 mx-auto">
              {mainNav.map((item) => {
                const isExternal = item.openInNewTab || item.path.startsWith('http://') || item.path.startsWith('https://');
                const isSelected = !isExternal && (location.pathname === item.path || (item.path !== '/' && location.pathname.startsWith(item.path)));

                if (isExternal) {
                  return (
                    <a
                      key={item.id || item.path}
                      href={item.path}
                      target={item.openInNewTab ? "_blank" : undefined}
                      rel={item.openInNewTab ? "noopener noreferrer" : undefined}
                      className="relative px-5 py-2 text-[11px] font-black uppercase tracking-widest transition-all rounded-full text-slate-500 hover:text-slate-900 flex items-center gap-1.5"
                    >
                      <span className="relative z-10 flex items-center gap-1.5">
                        {item.label}
                        {item.badge && (
                          <span className="text-[8px] px-1.5 py-0.5 rounded-full bg-brand-red text-white font-black">
                            {item.badge}
                          </span>
                        )}
                        <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                      </span>
                    </a>
                  );
                }

                return (
                  <Link
                    key={item.id || item.path}
                    to={item.path}
                    className={cn(
                      "relative px-5 xl:px-6 py-2 text-[11px] font-black uppercase tracking-widest transition-all rounded-full flex items-center gap-1.5",
                      isSelected 
                        ? "text-white" 
                        : "text-slate-600 hover:text-slate-950"
                    )}
                  >
                    <span className="relative z-10 flex items-center gap-1.5">
                      {item.label}
                      {item.badge && (
                        <span className="text-[8px] px-1.5 py-0.5 rounded-full bg-brand-red text-white font-black">
                          {item.badge}
                        </span>
                      )}
                    </span>
                    {isSelected && (
                      <motion.div 
                        layoutId="nav-pill" 
                        className="absolute inset-0 bg-slate-900 rounded-full shadow-md shadow-slate-900/15"
                        transition={{ type: "spring", bounce: 0.2, duration: 0.5 }}
                      />
                    )}
                  </Link>
                );
              })}
            </nav>

            {/* Right Actions — Search button (overlay on mobile so logo never gets crushed) */}
            <div className="flex items-center justify-end gap-2">
              <div className="hidden lg:flex items-center">
                <AnimatePresence initial={false}>
                  {isSearchExpanded && (
                    <motion.form
                      initial={{ width: 0, opacity: 0 }}
                      animate={{ width: "auto", opacity: 1 }}
                      exit={{ width: 0, opacity: 0 }}
                      className="relative flex items-center overflow-hidden"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (headerSearchQuery.trim()) {
                          navigate(`/noticias?search=${encodeURIComponent(headerSearchQuery.trim())}`);
                        }
                      }}
                    >
                      <input
                        type="text"
                        placeholder="Buscar noticias..."
                        value={headerSearchQuery}
                        onChange={(e) => setHeaderSearchQuery(e.target.value)}
                        className="w-48 h-9 pl-3.5 pr-4 rounded-full border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#00AEEF]/40 transition-all mr-1.5"
                        autoFocus
                      />
                    </motion.form>
                  )}
                </AnimatePresence>
              </div>

              <Button
                variant="ghost"
                size="icon"
                aria-label="Buscar"
                className={cn(
                  "h-10 w-10 rounded-xl bg-slate-50 border border-slate-200/70 hover:bg-slate-100 text-slate-600",
                  isSearchExpanded && "text-[#00AEEF] border-[#00AEEF]/40 bg-[#00AEEF]/5"
                )}
                onClick={() => {
                  if (isSearchExpanded) {
                    if (headerSearchQuery.trim()) {
                      navigate(`/noticias?search=${encodeURIComponent(headerSearchQuery.trim())}`);
                    } else {
                      setIsSearchExpanded(false);
                    }
                  } else {
                    setIsSearchExpanded(true);
                  }
                }}
              >
                {isSearchExpanded ? (
                  <X
                    className="h-5 w-5 text-slate-500 hover:text-slate-700 cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsSearchExpanded(false);
                      setHeaderSearchQuery('');
                    }}
                  />
                ) : (
                  <Search className="h-5 w-5" />
                )}
              </Button>
            </div>
          </div>

          {/* Mobile Full-Width Search Overlay (keeps logo pristine until tapped) */}
          <AnimatePresence>
            {isSearchExpanded && (
              <motion.form
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (headerSearchQuery.trim()) {
                    navigate(`/noticias?search=${encodeURIComponent(headerSearchQuery.trim())}`);
                    setIsSearchExpanded(false);
                  }
                }}
                className="lg:hidden absolute inset-0 z-20 flex items-center gap-2 bg-white px-3"
              >
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="search"
                    placeholder="Buscar noticias en Zapotlán..."
                    value={headerSearchQuery}
                    onChange={(e) => setHeaderSearchQuery(e.target.value)}
                    autoFocus
                    className="w-full h-11 pl-10 pr-4 rounded-2xl border border-slate-200 bg-slate-50 text-base font-medium text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#00AEEF]/40"
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Cerrar búsqueda"
                  onClick={() => {
                    setIsSearchExpanded(false);
                    setHeaderSearchQuery('');
                  }}
                  className="h-10 w-10 rounded-xl bg-slate-100 text-slate-600 shrink-0"
                >
                  <X className="h-5 w-5" />
                </Button>
              </motion.form>
            )}
          </AnimatePresence>
        </div>

        {/* Animated Zapotlán Gráfico Tricolor Brand Ribbon */}
        <div className="h-[6px] w-full animate-tricolor-ribbon" aria-hidden="true" />
      </header>

      {/* Main Content */}
      <main className="min-h-[calc(100vh-400px)] overflow-x-hidden w-full">
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.4 }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Footer */}
      <footer className="bg-slate-900 pt-20 pb-10 text-white">
        <div className="container mx-auto px-4">
          <div className="grid gap-16 lg:grid-cols-[1.5fr_1fr_1fr]">
            <div className="space-y-8">
              <Link to="/" className="inline-block">
                {settings.logoUrl ? (
                  <img src={settings.logoUrl} alt="Logo" className="h-16 w-auto brightness-0 invert" />
                ) : (
                  <span className="text-3xl font-black tracking-tighter">ZAPOTLÁN GRÁFICO</span>
                )}
              </Link>
              <p className="max-w-md text-slate-400 leading-relaxed">
                Comprometidos con la verdad y la información veraz en la región sur de Jalisco. Tu voz local, ahora digital.
              </p>
              <div className="flex gap-4">
                {settings.facebookUrl && (
                  <a href={settings.facebookUrl} target="_blank" rel="noopener noreferrer" title="Facebook">
                    <Button variant="outline" size="icon" className="rounded-full border-[#1877F2]/40 bg-slate-800/60 text-[#1877F2] hover:bg-[#1877F2] hover:text-white hover:border-[#1877F2] transition-all shadow-sm">
                      <Facebook className="h-5 w-5" />
                    </Button>
                  </a>
                )}
                {settings.instagramUrl && (
                  <a href={settings.instagramUrl} target="_blank" rel="noopener noreferrer" title="Instagram">
                    <Button variant="outline" size="icon" className="rounded-full border-[#E1306C]/40 bg-slate-800/60 text-[#E1306C] hover:bg-[#E1306C] hover:text-white hover:border-[#E1306C] transition-all shadow-sm">
                      <Instagram className="h-5 w-5" />
                    </Button>
                  </a>
                )}
                {settings.twitterUrl && (
                  <a href={settings.twitterUrl} target="_blank" rel="noopener noreferrer" title="Twitter / X">
                    <Button variant="outline" size="icon" className="rounded-full border-[#1DA1F2]/40 bg-slate-800/60 text-[#1DA1F2] hover:bg-[#1DA1F2] hover:text-white hover:border-[#1DA1F2] transition-all shadow-sm">
                      <Twitter className="h-5 w-5" />
                    </Button>
                  </a>
                )}
                {settings.youtubeUrl && (
                  <a href={settings.youtubeUrl} target="_blank" rel="noopener noreferrer" title="YouTube">
                    <Button variant="outline" size="icon" className="rounded-full border-[#FF0000]/40 bg-slate-800/60 text-[#FF0000] hover:bg-[#FF0000] hover:text-white hover:border-[#FF0000] transition-all shadow-sm">
                      <Youtube className="h-5 w-5" />
                    </Button>
                  </a>
                )}
                {settings.tiktokUrl && (
                  <a href={settings.tiktokUrl} target="_blank" rel="noopener noreferrer" title="TikTok">
                    <Button variant="outline" size="icon" className="rounded-full border-slate-700 bg-slate-800/60 text-white hover:bg-white hover:text-black hover:border-white transition-all shadow-sm">
                      <Video className="h-5 w-5" />
                    </Button>
                  </a>
                )}
                {!settings.facebookUrl && !settings.twitterUrl && !settings.instagramUrl && !settings.youtubeUrl && !settings.tiktokUrl && (
                  <p className="text-slate-500 text-xs font-medium">No hay redes configuradas.</p>
                )}
              </div>
            </div>

            <div className="space-y-6">
              <h4 className="text-xs font-black uppercase tracking-widest text-[#FFF200]">Navegación</h4>
              <ul className="space-y-4">
                {mainNav.map((item) => {
                  const isExternal = item.openInNewTab || item.path.startsWith('http://') || item.path.startsWith('https://');
                  if (isExternal) {
                    return (
                      <li key={item.id || item.path}>
                        <a 
                          href={item.path} 
                          target={item.openInNewTab ? "_blank" : undefined}
                          rel={item.openInNewTab ? "noopener noreferrer" : undefined}
                          className="text-slate-400 hover:text-white transition-colors font-bold inline-flex items-center gap-1.5"
                        >
                          {item.label}
                          <ExternalLink className="h-3 w-3 opacity-60" />
                        </a>
                      </li>
                    );
                  }
                  return (
                    <li key={item.id || item.path}>
                      <Link to={item.path} className="text-slate-400 hover:text-white transition-colors font-bold">{item.label}</Link>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="space-y-6">
              <h4 className="text-xs font-black uppercase tracking-widest text-[#ED1C24]">Contacto</h4>
              <div className="space-y-4 text-slate-400">
                <p className="flex items-center gap-3">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#ED1C24]" />
                  Ciudad Guzmán, Jalisco
                </p>
                <p className="flex items-center gap-3">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00AEEF]" />
                  contacto@zapotlangrafico.com
                </p>
              </div>
            </div>
          </div>
          
          <div className="mt-20 pt-8 border-t border-slate-800 flex flex-col md:flex-row justify-between items-center gap-4 text-[10px] font-black uppercase tracking-widest text-slate-500">
            <span>© {new Date().getFullYear()} {settings.siteName}. Todos los derechos reservados.</span>
            <div className="flex gap-6">
              <Link to="/privacidad" className="hover:text-white">Privacidad</Link>
              <Link to="/terminos" className="hover:text-white">Términos</Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

