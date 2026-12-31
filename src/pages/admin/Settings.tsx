import React, { useEffect, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '@/firebase';
import { SiteSettings } from '@/types';
import AdminLayout from '@/components/AdminLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Save, Image as ImageIcon, Globe, Palette, ShieldCheck, User, Key, Bell, Clock, Facebook, Instagram, Twitter, Youtube, Video, Newspaper, X, Check, RefreshCw, Copy, MessageCircle, AlertTriangle, Cpu, Eye, EyeOff, Sparkles } from 'lucide-react';
import { DEFAULT_CATEGORIES, DEFAULT_VITALFIT_LOGO_URL } from '@/lib/constants';
import { Badge } from '@/components/ui/badge';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';
import { syncYouTubeVideosToArticles } from '@/lib/youtubeSync';
import { syncFacebookPostsToArticles } from '@/lib/facebookSync';

export default function Settings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncingYt, setSyncingYt] = useState(false);
  const [syncingFb, setSyncingFb] = useState(false);
  const [checkingWhapi, setCheckingWhapi] = useState(false);
  const [whapiStatus, setWhapiStatus] = useState<{
    whapiToken: boolean;
    webhookSecret: boolean;
    allowlist: boolean;
    allowedPhonesCount: number;
    allowedChatsCount: number;
    gemini: boolean;
    imgbb: boolean;
  } | null>(null);
  const [checkingMcp, setCheckingMcp] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<{
    mcpApiKey: boolean;
    gemini: boolean;
    imgbb: boolean;
    toolsCount: number;
  } | null>(null);
  const [generatedMcpKey, setGeneratedMcpKey] = useState('');
  const [showGeneratedMcpKey, setShowGeneratedMcpKey] = useState(false);
  const [showImgbbKey, setShowImgbbKey] = useState(false);

  const handleGenerateMcpKey = () => {
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const newKey = `zg_mcp_${hex}`;
    setGeneratedMcpKey(newKey);
    setShowGeneratedMcpKey(true);
    toast.success('API Key generada. Cópiala y agrégala en Vercel como MCP_API_KEY.');
  };
  const [settings, setSettings] = useState<SiteSettings>({
    logoUrl: '',
    vitalfitLogoUrl: DEFAULT_VITALFIT_LOGO_URL,
    siteName: 'Zapotlán Gráfico',
    showAuthor: true,
    splashEnabled: true,
    splashMode: 'interval',
    splashIntervalMinutes: 60,
    imgbbApiKey: '',
    subscriptionModalEnabled: false,
    subscriptionModalDelaySeconds: 5,
    subscriptionModalTitle: '¡Recibe Alertas de Noticias!',
    subscriptionModalDescription: 'Suscríbete GRATIS con tu número celular a nuestro canal de notificaciones y entérate antes que nadie de noticias y promociones locales.',
    subscriptionModalTriggerType: 'session',
    facebookUrl: '',
    instagramUrl: '',
    twitterUrl: '',
    youtubeUrl: '',
    tiktokUrl: '',
    featuredCategories: [],
    autoSyncYouTube: true,
    autoSyncFacebook: true
  });

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const docSnap = await getDoc(doc(db, 'config', 'site'));
        if (docSnap.exists()) {
          const data = docSnap.data() as SiteSettings;
          setSettings({
            ...data,
            vitalfitLogoUrl: data.vitalfitLogoUrl || DEFAULT_VITALFIT_LOGO_URL,
            splashEnabled: data.splashEnabled !== false,
            splashMode: data.splashMode === 'always' ? 'always' : 'interval',
            splashIntervalMinutes:
              typeof data.splashIntervalMinutes === 'number' && data.splashIntervalMinutes >= 1
                ? data.splashIntervalMinutes
                : 60,
            imgbbApiKey: data.imgbbApiKey || '',
            subscriptionModalEnabled: data.subscriptionModalEnabled ?? false,
            subscriptionModalDelaySeconds: data.subscriptionModalDelaySeconds ?? 5,
            subscriptionModalTitle: data.subscriptionModalTitle || '',
            subscriptionModalDescription: data.subscriptionModalDescription || '',
            subscriptionModalTriggerType: data.subscriptionModalTriggerType || 'session',
            facebookUrl: data.facebookUrl || '',
            instagramUrl: data.instagramUrl || '',
            twitterUrl: data.twitterUrl || '',
            youtubeUrl: data.youtubeUrl || '',
            tiktokUrl: data.tiktokUrl || '',
            featuredCategories: data.featuredCategories || [],
            autoSyncYouTube: data.autoSyncYouTube !== false,
            autoSyncFacebook: data.autoSyncFacebook !== false,
            facebookPageAccessToken: data.facebookPageAccessToken || ''
          });
        }
      } catch (error) {
        console.error("Error fetching settings:", error);
      } finally {
        setLoading(false);
      }
    };
    fetchSettings();
  }, []);

  const handleSyncYouTubeNow = async () => {
    if (!settings.youtubeUrl) {
      toast.error('Por favor ingresa primero la URL de tu canal de YouTube');
      return;
    }
    setSyncingYt(true);
    const toastId = toast.loading('Sincronizando videos y transmisiones de YouTube...');
    try {
      const result = await syncYouTubeVideosToArticles(settings.youtubeUrl, true);
      if (result.success) {
        if (result.addedCount > 0) {
          toast.success(`¡Sincronización exitosa! Se ${result.addedCount === 1 ? 'creó 1 nuevo artículo' : `crearon ${result.addedCount} nuevos artículos`}.`, { id: toastId });
        } else {
          toast.info(`Canal al día (${result.totalProcessed} videos verificados, 0 nuevos).`, { id: toastId });
        }
      } else {
        toast.error(result.error || 'Error al conectar con YouTube', { id: toastId });
      }
    } catch (err: any) {
      toast.error(err.message || 'Error inesperado al sincronizar', { id: toastId });
    } finally {
      setSyncingYt(false);
    }
  };

  const handleSyncFacebookNow = async () => {
    if (!settings.facebookUrl) {
      toast.error('Por favor ingresa primero el enlace a tu página de Facebook');
      return;
    }
    setSyncingFb(true);
    const toastId = toast.loading('Sincronizando publicaciones de Facebook...');
    try {
      const result = await syncFacebookPostsToArticles(settings.facebookUrl, true, settings.facebookPageAccessToken);
      if (result.success) {
        if (result.addedCount > 0) {
          toast.success(`¡Sincronización exitosa! Se ${result.addedCount === 1 ? 'publicó 1 nueva nota en Facebook' : `publicaron ${result.addedCount} nuevas notas en Facebook`}.`, { id: toastId });
        } else {
          toast.info('Sección Facebook al día (sin publicaciones nuevas).', { id: toastId });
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

  const handleCheckWhapiStatus = async () => {
    setCheckingWhapi(true);
    try {
      const res = await fetch('/api/webhook-whapi');
      const data = await res.json();
      if (!res.ok || !data?.configured) {
        throw new Error(data?.message || 'No se pudo consultar el endpoint');
      }
      setWhapiStatus(data.configured);
      toast.success('Estado de Whapi.cloud actualizado');
    } catch (err: any) {
      toast.error(err.message || 'Error al verificar Whapi.cloud');
    } finally {
      setCheckingWhapi(false);
    }
  };

  const handleCheckMcpStatus = async () => {
    setCheckingMcp(true);
    try {
      const res = await fetch('/api/mcp');
      const data = await res.json();
      if (!res.ok || !data?.configured) {
        throw new Error(data?.message || 'No se pudo consultar el servidor MCP');
      }
      setMcpStatus({
        ...data.configured,
        toolsCount: data.toolsCount || 0,
      });
      toast.success('Estado del conector MCP actualizado');
    } catch (err: any) {
      toast.error(err.message || 'Error al verificar MCP');
    } finally {
      setCheckingMcp(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await setDoc(doc(db, 'config', 'site'), settings, { merge: true });
      toast.success('Ajustes guardados correctamente');
    } catch (error) {
      toast.error('Error al guardar los ajustes');
      console.error(error);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <AdminLayout>
        <div className="flex h-96 items-center justify-center">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-[#00AEEF] border-t-transparent"></div>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="mx-auto max-w-3xl space-y-8">
        <div className="space-y-1">
          <h1 className="text-3xl font-black tracking-tighter uppercase text-slate-900">Ajustes del Sitio</h1>
          <p className="text-sm font-medium text-slate-500">Configura la identidad visual y parámetros globales de tu plataforma.</p>
        </div>

        <form onSubmit={handleSave} className="space-y-8">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex items-center gap-4">
                  <div className="h-12 w-12 rounded-2xl bg-[#00AEEF]/10 flex items-center justify-center text-[#00AEEF]">
                    <Globe className="h-6 w-6" />
                  </div>
                  <div>
                    <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Identidad Visual</CardTitle>
                    <CardDescription className="text-xs font-medium text-slate-400">Nombre y logo principal del sitio.</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-8 space-y-8">
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Nombre del Proyecto</label>
                  <Input 
                    value={settings.siteName}
                    onChange={(e) => setSettings(prev => ({ ...prev, siteName: e.target.value }))}
                    className="h-14 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white text-lg font-black tracking-tight transition-colors"
                    placeholder="Ej. Zapotlán Gráfico"
                    required
                  />
                </div>

                <div className="space-y-4">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">URL del Logotipo</label>
                    <div className="relative">
                      <ImageIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                      <Input 
                        value={settings.logoUrl}
                        onChange={(e) => setSettings(prev => ({ ...prev, logoUrl: e.target.value }))}
                        placeholder="https://ejemplo.com/logo.png"
                        className="h-14 pl-12 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white transition-colors"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-100">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-xl bg-white flex items-center justify-center text-slate-400 shadow-sm">
                        <User className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-xs font-black uppercase tracking-widest text-slate-900">Mostrar Autor</p>
                        <p className="text-[10px] font-medium text-slate-400">¿Quieres que el nombre del autor aparezca en las notas?</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSettings(prev => ({ ...prev, showAuthor: !prev.showAuthor }))}
                      className={cn(
                        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                        settings.showAuthor ? "bg-[#00AEEF]" : "bg-slate-200"
                      )}
                    >
                      <span
                        className={cn(
                          "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                          settings.showAuthor ? "translate-x-5" : "translate-x-0"
                        )}
                      />
                    </button>
                  </div>
                  
                  {settings.logoUrl && (
                    <div className="relative group">
                      <div className="absolute inset-0 bg-gradient-to-br from-[#00AEEF]/5 to-[#ED1C24]/5 rounded-[2rem] blur-xl opacity-50 group-hover:opacity-100 transition-opacity" />
                      <div className="relative flex flex-col items-center justify-center rounded-[2rem] border-2 border-dashed border-slate-100 p-12 bg-white/50 backdrop-blur-sm">
                        <img 
                          src={settings.logoUrl} 
                          alt="Logo Preview" 
                          className="max-h-32 object-contain drop-shadow-2xl"
                          referrerPolicy="no-referrer"
                        />
                        <p className="mt-4 text-[10px] font-black uppercase tracking-widest text-slate-300">Vista Previa del Logo</p>
                      </div>
                    </div>
                  )}

                  {/* Logotipo de la sección VitalFIT */}
                  <div className="p-5 rounded-2xl bg-slate-50 border border-slate-100 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="text-xs font-black uppercase tracking-widest text-slate-900">
                          Logotipo de VitalFIT
                        </p>
                        <p className="text-[10px] font-medium text-slate-400">
                          Se muestra siempre en la parte superior de la sección /categoria/VITALfit.
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            vitalfitLogoUrl: DEFAULT_VITALFIT_LOGO_URL,
                          }))
                        }
                        className="h-8 rounded-lg border-slate-200 bg-white text-[10px] font-bold uppercase tracking-wider text-slate-600 hover:text-slate-900 shrink-0"
                      >
                        Restaurar oficial
                      </Button>
                    </div>

                    <div className="relative">
                      <ImageIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                      <Input
                        value={settings.vitalfitLogoUrl || ''}
                        onChange={(e) =>
                          setSettings((prev) => ({
                            ...prev,
                            vitalfitLogoUrl: e.target.value,
                          }))
                        }
                        placeholder={DEFAULT_VITALFIT_LOGO_URL}
                        className="h-12 pl-12 rounded-xl border-slate-200 bg-white text-xs"
                      />
                    </div>

                    <div className="flex items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white p-5">
                      <img
                        src={settings.vitalfitLogoUrl || DEFAULT_VITALFIT_LOGO_URL}
                        alt="Vista previa VitalFIT"
                        className="max-h-24 w-auto object-contain"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  </div>

                  {/* Animación de inicio con logotipo */}
                  <div className="p-5 rounded-2xl bg-slate-50 border border-slate-100 space-y-4">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-xl bg-white flex items-center justify-center text-[#00AEEF] shadow-sm shrink-0">
                          <Sparkles className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-black uppercase tracking-widest text-slate-900">Animación de Inicio (Logo)</p>
                          <p className="text-[10px] font-medium text-slate-400">
                            Pantalla blanca con el logo al centro que vuela a su lugar tras 1.5 s.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setSettings((prev) => ({
                            ...prev,
                            splashEnabled: prev.splashEnabled === false ? true : false,
                          }))
                        }
                        className={cn(
                          "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                          settings.splashEnabled !== false ? "bg-[#00AEEF]" : "bg-slate-200"
                        )}
                        aria-label="Activar o desactivar animación de inicio"
                      >
                        <span
                          className={cn(
                            "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                            settings.splashEnabled !== false ? "translate-x-5" : "translate-x-0"
                          )}
                        />
                      </button>
                    </div>

                    <div
                      className={cn(
                        "space-y-4 pt-3 border-t border-slate-200/70 transition-opacity",
                        settings.splashEnabled === false && "opacity-40 pointer-events-none select-none"
                      )}
                    >
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">
                          Frecuencia de Aparición
                        </label>
                        <div className="flex gap-2 bg-white p-1 rounded-2xl border border-slate-200/80 h-12 items-center">
                          {[
                            { id: 'interval', label: 'Cada cierto tiempo' },
                            { id: 'always', label: 'Siempre' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setSettings((prev) => ({
                                  ...prev,
                                  splashMode: opt.id as 'interval' | 'always',
                                }))
                              }
                              className={cn(
                                "flex-1 text-[10px] font-black uppercase tracking-wider h-9 rounded-xl transition-all cursor-pointer",
                                (settings.splashMode || 'interval') === opt.id
                                  ? "bg-slate-900 text-white shadow-sm"
                                  : "text-slate-400 hover:text-slate-700"
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {(settings.splashMode || 'interval') === 'interval' && (
                        <div className="space-y-2.5">
                          <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-1">
                            Intervalo mínimo entre visitas (minutos)
                          </label>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              { label: '15 min', value: 15 },
                              { label: '30 min', value: 30 },
                              { label: '1 hora', value: 60 },
                              { label: '6 horas', value: 360 },
                              { label: '24 horas', value: 1440 },
                            ].map((preset) => (
                              <button
                                key={preset.value}
                                type="button"
                                onClick={() =>
                                  setSettings((prev) => ({
                                    ...prev,
                                    splashIntervalMinutes: preset.value,
                                  }))
                                }
                                className={cn(
                                  "px-3 py-1.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer",
                                  (settings.splashIntervalMinutes ?? 60) === preset.value
                                    ? "bg-[#00AEEF] border-[#00AEEF] text-white"
                                    : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                                )}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          <div className="relative max-w-[220px]">
                            <Clock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                            <Input
                              type="number"
                              min={1}
                              max={10080}
                              value={settings.splashIntervalMinutes ?? 60}
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                setSettings((prev) => ({
                                  ...prev,
                                  splashIntervalMinutes: Number.isFinite(parsed)
                                    ? Math.max(1, Math.min(10080, parsed))
                                    : 60,
                                }));
                              }}
                              className="h-11 pl-10 rounded-xl border-slate-200 bg-white text-xs font-black"
                            />
                          </div>
                        </div>
                      )}

                      <p className="text-[10px] text-slate-400 font-medium leading-relaxed">
                        {(settings.splashMode || 'interval') === 'always'
                          ? 'La animación se mostrará cada vez que un visitante abra o recargue la página pública.'
                          : `Cada usuario volverá a ver la animación solo después de ${settings.splashIntervalMinutes ?? 60} minuto(s) desde su última visita.`}
                      </p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* ImgBB Integration Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex items-center gap-4">
                  <div className="h-12 w-12 rounded-2xl bg-[#00AEEF]/10 flex items-center justify-center text-[#00AEEF]">
                    <Key className="h-6 w-6" />
                  </div>
                  <div>
                    <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Integración de Imágenes (ImgBB)</CardTitle>
                    <CardDescription className="text-xs font-medium text-slate-400">Configura tu API Key para subir imágenes directamente desde el editor de artículos.</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-8 space-y-4">
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">API Key de ImgBB</label>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Key className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                      <Input 
                        type={showImgbbKey ? 'text' : 'password'}
                        value={settings.imgbbApiKey || ''}
                        onChange={(e) => setSettings(prev => ({ ...prev, imgbbApiKey: e.target.value }))}
                        placeholder="Ingresa tu API Key de ImgBB..."
                        className="h-14 pl-12 pr-12 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white text-xs font-mono transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowImgbbKey((v) => !v)}
                        className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        title={showImgbbKey ? 'Ocultar API Key' : 'Mostrar API Key'}
                        aria-label={showImgbbKey ? 'Ocultar API Key de ImgBB' : 'Mostrar API Key de ImgBB'}
                      >
                        {showImgbbKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {settings.imgbbApiKey && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          navigator.clipboard.writeText(settings.imgbbApiKey || '');
                          toast.success('API Key de ImgBB copiada');
                        }}
                        className="h-14 rounded-2xl border-slate-200 bg-white hover:bg-slate-100 text-[10px] font-black uppercase tracking-wider px-4 shrink-0"
                      >
                        <Copy className="mr-1.5 h-3.5 w-3.5" />
                        Copiar
                      </Button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-400 font-medium leading-relaxed pl-2">
                    Si no tienes una, regístrate de forma gratuita en <a href="https://api.imgbb.com/" target="_blank" rel="noopener noreferrer" className="text-[#00AEEF] underline font-bold hover:text-[#00AEEF]/80">api.imgbb.com</a> para obtener una clave de API. Las imágenes cargadas se almacenarán en tu cuenta de ImgBB.
                  </p>
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* WhatsApp (Whapi.cloud) Integration Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="h-12 w-12 rounded-2xl bg-emerald-500/10 flex items-center justify-center text-emerald-600">
                      <MessageCircle className="h-6 w-6" />
                    </div>
                    <div>
                      <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Publicación por WhatsApp (Whapi.cloud)</CardTitle>
                      <CardDescription className="text-xs font-medium text-slate-400">Envía texto o imágenes con pie de foto desde WhatsApp para publicarlos con IA como artículos.</CardDescription>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={checkingWhapi}
                    onClick={handleCheckWhapiStatus}
                    className="h-10 rounded-xl border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-700 font-black uppercase text-[10px] tracking-wider px-4 shadow-sm shrink-0"
                  >
                    <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", checkingWhapi && "animate-spin")} />
                    {checkingWhapi ? 'Verificando...' : 'Verificar estado'}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-8 space-y-5">
                <div className="p-4 bg-emerald-50/60 rounded-2xl border border-emerald-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-wider text-emerald-900">URL del Webhook para Whapi.cloud</p>
                    <p className="text-[11px] font-mono text-emerald-800 truncate select-all">
                      {typeof window !== 'undefined' ? `${window.location.origin}/api/webhook-whapi` : '/api/webhook-whapi'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const url = `${window.location.origin}/api/webhook-whapi`;
                      navigator.clipboard.writeText(url);
                      toast.success('URL del Webhook de WhatsApp copiada');
                    }}
                    className="h-8 rounded-lg text-emerald-700 hover:text-emerald-900 hover:bg-emerald-100 text-[10px] font-black uppercase tracking-wider shrink-0"
                  >
                    <Copy className="mr-1 h-3.5 w-3.5" />
                    Copiar URL
                  </Button>
                </div>

                {whapiStatus && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {[
                      { label: 'Token Whapi', ok: whapiStatus.whapiToken, required: true, hint: 'WHAPI_API_TOKEN' },
                      {
                        label: `Lista blanca (${whapiStatus.allowedPhonesCount} tel / ${whapiStatus.allowedChatsCount} grupos)`,
                        ok: whapiStatus.allowlist,
                        required: true,
                        hint: 'WHAPI_ALLOWED_PHONES / CHATS',
                      },
                      { label: 'Secreto Webhook', ok: whapiStatus.webhookSecret, required: false, hint: 'WHAPI_WEBHOOK_SECRET' },
                      { label: 'Gemini AI', ok: whapiStatus.gemini, required: false, hint: 'GEMINI_API_KEY' },
                      { label: 'ImgBB (imágenes)', ok: whapiStatus.imgbb, required: false, hint: 'IMGBB_API_KEY' },
                    ].map((item) => (
                      <div
                        key={item.hint}
                        className={cn(
                          "flex items-start gap-2.5 p-3 rounded-xl border text-[11px]",
                          item.ok
                            ? "bg-emerald-50/50 border-emerald-200 text-emerald-900"
                            : item.required
                              ? "bg-red-50/60 border-red-200 text-red-900"
                              : "bg-amber-50/60 border-amber-200 text-amber-900"
                        )}
                      >
                        {item.ok ? (
                          <Check className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
                        ) : (
                          <AlertTriangle className={cn("h-4 w-4 shrink-0 mt-0.5", item.required ? "text-red-500" : "text-amber-500")} />
                        )}
                        <div className="min-w-0">
                          <p className="font-bold leading-tight">{item.label}</p>
                          <p className="text-[9px] font-mono opacity-75 truncate">{item.hint}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="text-[11px] text-slate-500 leading-relaxed space-y-1.5 pl-1">
                  <p>
                    Por seguridad, las credenciales se configuran en variables de entorno del servidor (<span className="font-mono text-slate-700">.env.local</span> o Vercel Environment Variables), no en ajustes públicos del sitio.
                  </p>
                  <p>
                    En el panel de Whapi.cloud, activa el webhook apuntando a la URL superior para el evento <span className="font-mono text-slate-700">messages.post</span> y agrega opcionalmente el encabezado <span className="font-mono text-slate-700">X-Whapi-Secret</span>.
                  </p>
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* MCP Connector (AI Agents) Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.07 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="h-12 w-12 rounded-2xl bg-violet-500/10 flex items-center justify-center text-violet-600">
                      <Cpu className="h-6 w-6" />
                    </div>
                    <div>
                      <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Conector MCP (Agentes IA)</CardTitle>
                      <CardDescription className="text-xs font-medium text-slate-400">Permite que agentes IA publiquen notas completas, importen desde Facebook o YouTube y gestionen artículos.</CardDescription>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={checkingMcp}
                    onClick={handleCheckMcpStatus}
                    className="h-10 rounded-xl border-violet-200 bg-white hover:bg-violet-50 text-violet-700 font-black uppercase text-[10px] tracking-wider px-4 shadow-sm shrink-0"
                  >
                    <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", checkingMcp && "animate-spin")} />
                    {checkingMcp ? 'Verificando...' : 'Verificar estado'}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-8 space-y-5">
                <div className="p-4 bg-violet-50/60 rounded-2xl border border-violet-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-wider text-violet-900">Endpoint MCP (Streamable HTTP)</p>
                    <p className="text-[11px] font-mono text-violet-800 truncate select-all">
                      {typeof window !== 'undefined' ? `${window.location.origin}/api/mcp` : '/api/mcp'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const url = `${window.location.origin}/api/mcp`;
                      navigator.clipboard.writeText(url);
                      toast.success('URL del servidor MCP copiada');
                    }}
                    className="h-8 rounded-lg text-violet-700 hover:text-violet-900 hover:bg-violet-100 text-[10px] font-black uppercase tracking-wider shrink-0"
                  >
                    <Copy className="mr-1 h-3.5 w-3.5" />
                    Copiar URL
                  </Button>
                </div>

                {mcpStatus && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { label: 'API Key MCP', ok: mcpStatus.mcpApiKey, required: true, hint: 'MCP_API_KEY' },
                      { label: 'Gemini AI', ok: mcpStatus.gemini, required: false, hint: 'GEMINI_API_KEY' },
                      { label: 'ImgBB (imágenes)', ok: mcpStatus.imgbb, required: false, hint: 'IMGBB_API_KEY' },
                    ].map((item) => (
                      <div
                        key={item.hint}
                        className={cn(
                          "flex items-start gap-2.5 p-3 rounded-xl border text-[11px]",
                          item.ok
                            ? "bg-emerald-50/50 border-emerald-200 text-emerald-900"
                            : item.required
                              ? "bg-red-50/60 border-red-200 text-red-900"
                              : "bg-amber-50/60 border-amber-200 text-amber-900"
                        )}
                      >
                        {item.ok ? (
                          <Check className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
                        ) : (
                          <AlertTriangle className={cn("h-4 w-4 shrink-0 mt-0.5", item.required ? "text-red-500" : "text-amber-500")} />
                        )}
                        <div className="min-w-0">
                          <p className="font-bold leading-tight">{item.label}</p>
                          <p className="text-[9px] font-mono opacity-75 truncate">{item.hint}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Generador seguro de API Key (solo en memoria del navegador) */}
                <div className="p-5 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                        <Key className="h-3.5 w-3.5 text-violet-600" />
                        Generador de API Key MCP
                      </p>
                      <p className="text-[10px] text-slate-500 font-medium">
                        Se genera con aleatoriedad criptográfica (256 bits) solo en tu navegador; no se guarda en la base de datos pública.
                      </p>
                    </div>
                    <Button
                      type="button"
                      onClick={handleGenerateMcpKey}
                      className="h-9 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-black uppercase text-[10px] tracking-wider px-4 shadow-sm shrink-0"
                    >
                      <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                      {generatedMcpKey ? 'Regenerar clave' : 'Generar API Key'}
                    </Button>
                  </div>

                  {generatedMcpKey && (
                    <div className="space-y-3 pt-1">
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <Input
                            type={showGeneratedMcpKey ? 'text' : 'password'}
                            value={generatedMcpKey}
                            readOnly
                            className="h-11 pr-10 rounded-xl border-violet-200 bg-white font-mono text-[11px] text-slate-800 select-all"
                          />
                          <button
                            type="button"
                            onClick={() => setShowGeneratedMcpKey((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                            title={showGeneratedMcpKey ? 'Ocultar clave' : 'Mostrar clave'}
                          >
                            {showGeneratedMcpKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            navigator.clipboard.writeText(generatedMcpKey);
                            toast.success('API Key copiada');
                          }}
                          className="h-11 rounded-xl border-slate-200 bg-white hover:bg-slate-100 text-[10px] font-black uppercase tracking-wider px-3 shrink-0"
                        >
                          <Copy className="mr-1.5 h-3.5 w-3.5" />
                          Copiar clave
                        </Button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            navigator.clipboard.writeText(`MCP_API_KEY=${generatedMcpKey}`);
                            toast.success('Variable MCP_API_KEY lista para pegar en Vercel');
                          }}
                          className="h-8 rounded-lg border-violet-200 bg-white hover:bg-violet-50 text-violet-700 text-[10px] font-black uppercase tracking-wider"
                        >
                          <Copy className="mr-1 h-3 w-3" />
                          Copiar para Vercel (.env)
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const mcpUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/mcp` : 'https://www.zapotlangrafico.com/api/mcp';
                            const config = JSON.stringify(
                              {
                                mcpServers: {
                                  'zapotlan-grafico': {
                                    url: mcpUrl,
                                    headers: {
                                      Authorization: `Bearer ${generatedMcpKey}`,
                                    },
                                  },
                                },
                              },
                              null,
                              2
                            );
                            navigator.clipboard.writeText(config);
                            toast.success('Configuración JSON MCP copiada');
                          }}
                          className="h-8 rounded-lg border-violet-200 bg-white hover:bg-violet-50 text-violet-700 text-[10px] font-black uppercase tracking-wider"
                        >
                          <Copy className="mr-1 h-3 w-3" />
                          Copiar JSON del cliente
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    'publish_article',
                    'import_facebook_article',
                    'import_youtube_article',
                    'sync_youtube_channel',
                    'list_categories',
                    'list_recent_articles',
                    'update_article',
                    'delete_article',
                  ].map((tool) => (
                    <span
                      key={tool}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-mono text-[10px] font-bold"
                    >
                      {tool}
                    </span>
                  ))}
                </div>

                <div className="text-[11px] text-slate-500 leading-relaxed space-y-1.5 pl-1">
                  <p>
                    Configura <span className="font-mono text-slate-700">MCP_API_KEY</span> en Vercel Environment Variables (tipo Secret) y autentica tu cliente MCP con el encabezado <span className="font-mono text-slate-700">Authorization: Bearer &lt;MCP_API_KEY&gt;</span> (o <span className="font-mono text-slate-700">X-API-Key</span> / <span className="font-mono text-slate-700">?apiKey=</span>).
                  </p>
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* Modal de Suscripción Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.08 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className="h-12 w-12 rounded-2xl bg-[#00AEEF]/10 flex items-center justify-center text-[#00AEEF]">
                      <Bell className="h-6 w-6" />
                    </div>
                    <div>
                      <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Modal de Suscripción (Promociones & Alertas)</CardTitle>
                      <CardDescription className="text-xs font-medium text-slate-400">Configura la visibilidad del diálogo de captación de celular para tus lectores.</CardDescription>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettings(prev => ({ ...prev, subscriptionModalEnabled: !prev.subscriptionModalEnabled }))}
                    className={cn(
                      "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                      settings.subscriptionModalEnabled ? "bg-[#00AEEF]" : "bg-slate-200"
                    )}
                  >
                    <span
                      className={cn(
                        "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                        settings.subscriptionModalEnabled ? "translate-x-5" : "translate-x-0"
                      )}
                    />
                  </button>
                </div>
              </CardHeader>
              <CardContent className={cn("p-8 space-y-6 transition-all duration-300", !settings.subscriptionModalEnabled && "opacity-40 select-none pointer-events-none")}>
                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Título del Diálogo</label>
                    <Input 
                      value={settings.subscriptionModalTitle || ''}
                      onChange={(e) => setSettings(prev => ({ ...prev, subscriptionModalTitle: e.target.value }))}
                      className="h-14 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white text-xs font-bold transition-colors"
                      placeholder="Ej. ¡Únete a nuestro canal!"
                      disabled={!settings.subscriptionModalEnabled}
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Frecuencia / Criterio de Activación</label>
                    <div className="flex gap-2 bg-slate-50 p-1 rounded-2xl border border-slate-100 h-14 items-center">
                      {[
                        { id: 'session', label: '1 vez por Sesión' },
                        { id: 'always', label: 'Siempre' },
                        { id: 'timer', label: 'Por Tiempo' },
                      ].map((trigger) => (
                        <button
                          key={trigger.id}
                          type="button"
                          onClick={() => setSettings(prev => ({ ...prev, subscriptionModalTriggerType: trigger.id as any }))}
                          disabled={!settings.subscriptionModalEnabled}
                          className={cn(
                            "flex-1 text-[9px] font-black uppercase tracking-widest h-10 rounded-xl transition-all",
                            settings.subscriptionModalTriggerType === trigger.id 
                              ? "bg-slate-900 text-white shadow-md font-bold" 
                              : "text-slate-400 hover:text-slate-700"
                          )}
                        >
                          {trigger.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Texto de Invitación / Descripción</label>
                  <textarea 
                    value={settings.subscriptionModalDescription || ''}
                    onChange={(e) => setSettings(prev => ({ ...prev, subscriptionModalDescription: e.target.value }))}
                    className="min-h-[80px] w-full p-4 rounded-2xl border border-slate-100 bg-slate-50 focus:bg-white text-xs font-medium transition-colors outline-none focus:ring-1 focus:ring-slate-300 resize-none leading-relaxed"
                    placeholder="Escribe el texto persuasivo para convencer a tus lectores..."
                    disabled={!settings.subscriptionModalEnabled}
                  />
                </div>

                {settings.subscriptionModalTriggerType === 'timer' && (
                  <motion.div 
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    className="space-y-2"
                  >
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Segundos de Retardo al Entrar</label>
                    <div className="relative">
                      <Clock className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-300" />
                      <Input 
                        type="number"
                        min="1"
                        max="300"
                        value={settings.subscriptionModalDelaySeconds || 5}
                        onChange={(e) => setSettings(prev => ({ ...prev, subscriptionModalDelaySeconds: parseInt(e.target.value) || 5 }))}
                        className="h-14 pl-12 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white text-xs font-black transition-colors"
                        disabled={!settings.subscriptionModalEnabled}
                      />
                    </div>
                    <p className="text-[9px] text-slate-400 font-medium pl-2">
                      La ventana de suscripción emergerá automáticamente tras transcurrir este número de segundos en la navegación de un usuario regular.
                    </p>
                  </motion.div>
                )}
              </CardContent>
            </Card>
          </motion.div>

          {/* Redes Sociales Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex items-center gap-4">
                  <div className="h-12 w-12 rounded-2xl bg-[#00AEEF]/10 flex items-center justify-center text-[#00AEEF]">
                    <Globe className="h-6 w-6" />
                  </div>
                  <div>
                    <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Redes Sociales</CardTitle>
                    <CardDescription className="text-xs font-medium text-slate-400">Configura los enlaces a tus perfiles oficiales.</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-8 space-y-6">
                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-4 md:col-span-2 p-5 rounded-3xl bg-blue-50/40 border border-blue-100">
                    <div className="space-y-2">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Facebook (Página Oficial)</label>
                      <div className="relative">
                        <Facebook className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#1877F2]" />
                        <Input 
                          value={settings.facebookUrl || ''}
                          onChange={(e) => setSettings(prev => ({ ...prev, facebookUrl: e.target.value }))}
                          className="h-14 pl-12 rounded-2xl border-slate-200 bg-white focus:bg-white text-xs transition-colors"
                          placeholder="https://facebook.com/zapotlan.grafico"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">
                          Token de Acceso de Página de Facebook (Graph API - Opcional)
                        </label>
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest bg-slate-100 px-2 py-0.5 rounded-full">Para sync masivo</span>
                      </div>
                      <Input 
                        type="password"
                        value={settings.facebookPageAccessToken || ''}
                        onChange={(e) => setSettings(prev => ({ ...prev, facebookPageAccessToken: e.target.value }))}
                        className="h-12 rounded-xl border-slate-200 bg-white focus:bg-white text-xs font-mono transition-colors"
                        placeholder="EAA... (Token de Meta Developers)"
                      />
                      <p className="text-[9px] text-slate-400 font-medium ml-2">
                        Si cuentas con un token de Meta Graph API para tu página, ingrésalo aquí para sincronizar automáticamente todo el historial de publicaciones como artículos.
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-blue-200/50">
                      <div className="space-y-0.5">
                        <p className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 text-blue-600" />
                          Auto-sincronizar publicaciones en sección "Facebook"
                        </p>
                        <p className="text-[10px] text-slate-500 font-medium leading-relaxed">
                          Cada publicación de Facebook se crea como artículo y se publica <strong>exclusivamente</strong> en la sección Facebook sin mezclarse con las noticias generales.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => setSettings(prev => ({ ...prev, autoSyncFacebook: prev.autoSyncFacebook === false ? true : false }))}
                          className={cn(
                            "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                            settings.autoSyncFacebook !== false ? "bg-[#1877F2]" : "bg-slate-200"
                          )}
                          title="Activar o desactivar la sincronización de Facebook"
                        >
                          <span
                            className={cn(
                              "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                              settings.autoSyncFacebook !== false ? "translate-x-5" : "translate-x-0"
                            )}
                          />
                        </button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={syncingFb || !settings.facebookUrl}
                          onClick={handleSyncFacebookNow}
                          className="h-10 rounded-xl border-blue-200 bg-white hover:bg-blue-50 text-[#1877F2] font-black uppercase text-[10px] tracking-wider px-4 shadow-sm"
                        >
                          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", syncingFb && "animate-spin")} />
                          {syncingFb ? 'Sincronizando...' : 'Sincronizar ahora'}
                        </Button>
                      </div>
                    </div>

                    {/* Webhook URL Helper */}
                    <div className="p-3 bg-white/80 rounded-2xl border border-blue-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-[10px] font-black uppercase tracking-wider text-slate-700">Webhook de Conexión en Tiempo Real</p>
                        <p className="text-[11px] font-mono text-slate-500 truncate select-all">
                          {typeof window !== 'undefined' ? `${window.location.origin}/api/webhook-facebook` : '/api/webhook-facebook'}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const url = `${window.location.origin}/api/webhook-facebook`;
                          navigator.clipboard.writeText(url);
                          toast.success('URL del Webhook copiada al portapapeles');
                        }}
                        className="h-8 rounded-lg text-slate-600 hover:text-[#1877F2] hover:bg-blue-50 text-[10px] font-black uppercase tracking-wider shrink-0"
                      >
                        <Copy className="mr-1 h-3.5 w-3.5" />
                        Copiar URL
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Instagram</label>
                    <div className="relative">
                      <Instagram className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#E1306C]" />
                      <Input 
                        value={settings.instagramUrl || ''}
                        onChange={(e) => setSettings(prev => ({ ...prev, instagramUrl: e.target.value }))}
                        className="h-14 pl-12 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white text-xs transition-colors"
                        placeholder="https://instagram.com/tuperfil"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">Twitter / X</label>
                    <div className="relative">
                      <Twitter className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#1DA1F2]" />
                      <Input 
                        value={settings.twitterUrl || ''}
                        onChange={(e) => setSettings(prev => ({ ...prev, twitterUrl: e.target.value }))}
                        className="h-14 pl-12 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white text-xs transition-colors"
                        placeholder="https://twitter.com/tuusuario"
                      />
                    </div>
                  </div>

                  <div className="space-y-4 md:col-span-2 p-5 rounded-3xl bg-slate-50 border border-slate-100">
                    <div className="space-y-2">
                      <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">YouTube (Canal Oficial)</label>
                      <div className="relative">
                        <Youtube className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#FF0000]" />
                        <Input 
                          value={settings.youtubeUrl || ''}
                          onChange={(e) => setSettings(prev => ({ ...prev, youtubeUrl: e.target.value }))}
                          className="h-14 pl-12 rounded-2xl border-slate-200 bg-white focus:bg-white text-xs transition-colors"
                          placeholder="https://youtube.com/@ZapotlánGraficoMX"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-slate-200/70">
                      <div className="space-y-0.5">
                        <p className="text-xs font-black uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 text-green-600" />
                          Auto-publicar videos de YouTube como artículos
                        </p>
                        <p className="text-[10px] text-slate-500 font-medium leading-relaxed">
                          Al activarlo, cada nuevo video o transmisión en vivo de YouTube se publica automáticamente como artículo en <strong>Noticias</strong>, con reproductor y notas.
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => setSettings(prev => ({ ...prev, autoSyncYouTube: prev.autoSyncYouTube === false ? true : false }))}
                          className={cn(
                            "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                            settings.autoSyncYouTube !== false ? "bg-red-600" : "bg-slate-200"
                          )}
                          title="Activar o desactivar la publicación automática"
                        >
                          <span
                            className={cn(
                              "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                              settings.autoSyncYouTube !== false ? "translate-x-5" : "translate-x-0"
                            )}
                          />
                        </button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={syncingYt || !settings.youtubeUrl}
                          onClick={handleSyncYouTubeNow}
                          className="h-10 rounded-xl border-red-200 bg-white hover:bg-red-50 text-red-600 font-black uppercase text-[10px] tracking-wider px-4 shadow-sm"
                        >
                          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", syncingYt && "animate-spin")} />
                          {syncingYt ? 'Sincronizando...' : 'Sincronizar ahora'}
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 ml-2">TikTok</label>
                    <div className="relative">
                      <Video className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-900" />
                      <Input 
                        value={settings.tiktokUrl || ''}
                        onChange={(e) => setSettings(prev => ({ ...prev, tiktokUrl: e.target.value }))}
                        className="h-14 pl-12 rounded-2xl border-slate-100 bg-slate-50 focus:bg-white text-xs transition-colors"
                        placeholder="https://tiktok.com/@tuusuario"
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* Featured Categories Card */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex items-center gap-4">
                  <div className="h-12 w-12 rounded-2xl bg-[#ED1C24]/10 flex items-center justify-center text-[#ED1C24]">
                    <Newspaper className="h-6 w-6" />
                  </div>
                  <div>
                    <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Sección de Secciones (Home)</CardTitle>
                    <CardDescription className="text-xs font-medium text-slate-400">Selecciona hasta 15 categorías para mostrar en la cuadrícula de la página principal.</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-8 space-y-6">
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                  {DEFAULT_CATEGORIES.map((cat) => {
                    const isSelected = settings.featuredCategories?.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          const current = settings.featuredCategories || [];
                          if (isSelected) {
                            setSettings(prev => ({ 
                              ...prev, 
                              featuredCategories: current.filter(c => c !== cat) 
                            }));
                          } else if (current.length < 15) {
                            setSettings(prev => ({ 
                              ...prev, 
                              featuredCategories: [...current, cat] 
                            }));
                          } else {
                            toast.error('Puedes seleccionar un máximo de 15 categorías');
                          }
                        }}
                        className={cn(
                          "flex items-center justify-between px-4 py-3 rounded-2xl border transition-all text-left",
                          isSelected 
                            ? "bg-[#00AEEF] border-[#00AEEF] text-white shadow-md shadow-[#00AEEF]/20" 
                            : "bg-slate-50 border-slate-100 text-slate-600 hover:border-slate-300"
                        )}
                      >
                        <span className="text-[10px] font-black uppercase tracking-widest">{cat}</span>
                        {isSelected && <Check className="h-4 w-4" />}
                      </button>
                    );
                  })}
                </div>
                
                <div className="p-4 bg-slate-50 rounded-[2rem] border border-slate-100">
                  <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-3 px-2">Categorías Seleccionadas ({settings.featuredCategories?.length || 0}/15)</h4>
                  <div className="flex flex-wrap gap-2">
                    {settings.featuredCategories?.map((cat) => (
                      <Badge 
                        key={cat} 
                        className="bg-white border-slate-200 text-slate-900 px-3 py-1 text-[10px] font-black uppercase tracking-widest rounded-full flex items-center gap-2 group"
                      >
                        {cat}
                        <button 
                          type="button" 
                          onClick={() => setSettings(prev => ({ ...prev, featuredCategories: prev.featuredCategories?.filter(c => c !== cat) }))}
                          className="text-slate-400 hover:text-red-500 transition-colors"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                    {(!settings.featuredCategories || settings.featuredCategories.length === 0) && (
                      <p className="text-[10px] font-medium text-slate-400 italic px-2">No has seleccionado ninguna categoría aún.</p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* Brand Colors Info */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
          >
            <Card className="border-none shadow-sm bg-white rounded-[2.5rem] overflow-hidden">
              <CardHeader className="border-b border-slate-50 p-8">
                <div className="flex items-center gap-4">
                  <div className="h-12 w-12 rounded-2xl bg-[#ED1C24]/10 flex items-center justify-center text-[#ED1C24]">
                    <Palette className="h-6 w-6" />
                  </div>
                  <div>
                    <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-900">Paleta de Marca</CardTitle>
                    <CardDescription className="text-xs font-medium text-slate-400">Colores corporativos aplicados al sistema.</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-8">
                <div className="grid grid-cols-3 gap-4">
                  {[
                    { name: 'Azul Brand', hex: '#00AEEF', bg: 'bg-[#00AEEF]' },
                    { name: 'Rojo Brand', hex: '#ED1C24', bg: 'bg-[#ED1C24]' },
                    { name: 'Amarillo Brand', hex: '#FFF200', bg: 'bg-[#FFF200]' },
                  ].map((color) => (
                    <div key={color.name} className="space-y-2">
                      <div className={cn("h-16 rounded-2xl shadow-inner", color.bg)} />
                      <div className="px-1">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-900">{color.name}</p>
                        <p className="text-[10px] font-mono text-slate-400 uppercase">{color.hex}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </motion.div>

          <div className="flex items-center justify-between pt-4">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-300">
              <ShieldCheck className="h-4 w-4" />
              Configuración Protegida
            </div>
            <Button 
              type="submit" 
              disabled={saving}
              className="h-14 rounded-full bg-[#00AEEF] hover:bg-[#00AEEF]/90 text-white font-black uppercase tracking-widest px-10 shadow-lg shadow-[#00AEEF]/20 transition-all active:scale-95"
            >
              <Save className="mr-2 h-4 w-4" />
              {saving ? 'Guardando...' : 'Guardar Cambios'}
            </Button>
          </div>
        </form>
      </div>
    </AdminLayout>
  );
}

