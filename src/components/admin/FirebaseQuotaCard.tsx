import React, { useEffect, useState, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Activity,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Clock,
  Database,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
} from 'recharts';
import { cn } from '@/lib/utils';

interface HourlyPoint {
  timestamp: string;
  hourLabel: string;
  value: number;
}

interface QuotaResponse {
  configured: boolean;
  projectId: string;
  firestoreStatus: 'ok' | 'quota_exceeded' | 'error';
  limits: {
    reads: number;
    writes: number;
    deletes: number;
  };
  window: {
    startTime: string;
    endTime: string;
    nextResetAt: string;
  };
  usage?: {
    reads: number;
    writes: number;
    deletes: number;
  };
  hourlyReads?: HourlyPoint[];
  hourlyWrites?: HourlyPoint[];
  updatedAt?: string;
  message?: string;
  error?: string;
}

function formatCountdown(nextResetIso?: string): string {
  if (!nextResetIso) return '';
  const diffMs = new Date(nextResetIso).getTime() - Date.now();
  if (diffMs <= 0) return 'Reiniciándose ahora';
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}

function getBarColor(pct: number): { bar: string; text: string; bg: string } {
  if (pct >= 90) {
    return { bar: 'bg-red-500', text: 'text-red-600', bg: 'bg-red-50 border-red-200' };
  }
  if (pct >= 70) {
    return { bar: 'bg-amber-500', text: 'text-amber-600', bg: 'bg-amber-50 border-amber-200' };
  }
  return { bar: 'bg-emerald-500', text: 'text-emerald-600', bg: 'bg-emerald-50 border-emerald-200' };
}

export default function FirebaseQuotaCard() {
  const [data, setData] = useState<QuotaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchQuota = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await fetch('/api/firebase-quota');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as QuotaResponse;
      setData(json);
    } catch (err: any) {
      console.warn('Error fetching Firebase quota:', err?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchQuota(false);
  }, [fetchQuota]);

  const metrics = data?.usage
    ? [
        { label: 'Lecturas hoy', used: data.usage.reads, limit: data.limits.reads },
        { label: 'Escrituras hoy', used: data.usage.writes, limit: data.limits.writes },
        { label: 'Eliminaciones hoy', used: data.usage.deletes, limit: data.limits.deletes },
      ]
    : [];

  const chartData = React.useMemo(() => {
    const readsMap = new Map((data?.hourlyReads || []).map((p) => [p.hourLabel, p.value]));
    const writesMap = new Map((data?.hourlyWrites || []).map((p) => [p.hourLabel, p.value]));
    const labels = Array.from(new Set([...readsMap.keys(), ...writesMap.keys()]));
    return labels.map((hour) => ({
      hour,
      lecturas: readsMap.get(hour) || 0,
      escrituras: writesMap.get(hour) || 0,
    }));
  }, [data?.hourlyReads, data?.hourlyWrites]);

  const projectId = data?.projectId || 'zapotlan-grafico-web';
  const firebaseUsageUrl = `https://console.firebase.google.com/project/${projectId}/firestore/usage`;

  return (
    <Card className="border-none shadow-sm bg-white rounded-[2rem] overflow-hidden">
      <CardHeader className="border-b border-slate-50 pb-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-[#00AEEF]/10 flex items-center justify-center text-[#00AEEF]">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-900">
                Cuota Diaria de Firebase Firestore
                {data?.firestoreStatus === 'ok' && (
                  <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-black uppercase">
                    <CheckCircle2 className="mr-1 h-3 w-3" /> Operativo
                  </Badge>
                )}
                {data?.firestoreStatus === 'quota_exceeded' && (
                  <Badge className="bg-red-50 text-red-700 border border-red-200 text-[9px] font-black uppercase">
                    <AlertTriangle className="mr-1 h-3 w-3" /> Límite 429 alcanzado
                  </Badge>
                )}
              </CardTitle>
              <CardDescription className="text-xs font-medium text-slate-400">
                Ventana diaria en hora del Pacífico (reinicio automático
                {data?.window?.nextResetAt ? ` en ${formatCountdown(data.window.nextResetAt)}` : ''}).
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={firebaseUsageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[10px] font-black uppercase tracking-wider text-slate-600 hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Consola Firebase
            </a>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => fetchQuota(true)}
              className="h-9 rounded-xl border-[#00AEEF]/30 text-[#00AEEF] hover:bg-[#00AEEF]/10 text-[10px] font-black uppercase tracking-wider"
            >
              <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', refreshing && 'animate-spin')} />
              Actualizar
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-6 space-y-6">
        {loading ? (
          <div className="flex h-28 items-center justify-center">
            <div className="h-7 w-7 animate-spin rounded-full border-4 border-[#00AEEF] border-t-transparent" />
          </div>
        ) : data?.configured && data?.usage ? (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              {metrics.map((m) => {
                const pct = Math.min(Math.round((m.used / m.limit) * 100), 100);
                const rawPct = ((m.used / m.limit) * 100).toFixed(1);
                const colors = getBarColor(pct);
                return (
                  <div key={m.label} className={cn('rounded-2xl border p-4 space-y-3', colors.bg)}>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-600">
                        {m.label}
                      </span>
                      <span className={cn('text-xs font-black', colors.text)}>{rawPct}%</span>
                    </div>
                    <div className="text-xl font-black tracking-tight text-slate-900">
                      {m.used.toLocaleString('es-MX')}
                      <span className="text-xs font-bold text-slate-400">
                        {' '}
                        / {m.limit.toLocaleString('es-MX')}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/90">
                      <div
                        className={cn('h-full rounded-full transition-all duration-500', colors.bar)}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {chartData.length > 0 && (
              <div className="space-y-2 pt-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5 text-[#00AEEF]" />
                  Actividad por hora (hoy)
                </p>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 5, right: 8, left: -16, bottom: 0 }}>
                      <XAxis dataKey="hour" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid #e2e8f0',
                          fontSize: '11px',
                          fontWeight: 700,
                        }}
                      />
                      <Bar dataKey="lecturas" name="Lecturas" fill="#00AEEF" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="escrituras" name="Escrituras" fill="#ED1C24" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400 font-medium pt-1">
              <span className="flex items-center gap-1">
                <Clock className="h-3 w-3" />
                Métricas oficiales de Google Cloud Monitoring (puede tener ~2–5 min de retraso).
              </span>
              {data.updatedAt && (
                <span>
                  Actualizado:{' '}
                  {new Date(data.updatedAt).toLocaleTimeString('es-MX', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5 space-y-2.5 text-xs text-amber-900">
            <div className="flex items-center gap-2 font-black uppercase tracking-wider text-[11px]">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              {data?.error
                ? 'Error al consultar Google Cloud Monitoring'
                : 'Falta conectar la cuenta de servicio para ver conteos exactos'}
            </div>
            <p className="text-[11px] leading-relaxed text-amber-800">
              {data?.error ||
                'El estado operativo en vivo sí se está comprobando sin consumir cuota de usuarios. Para ver las barras exactas de lecturas, escrituras y eliminaciones del día, agrega la variable FIREBASE_SERVICE_ACCOUNT_JSON en Vercel (una Service Account de Google Cloud con el rol Monitoring Viewer).'}
            </p>
            {!data?.configured && (
              <p className="text-[10px] font-mono text-amber-900/80">
                Vercel → Settings → Environment Variables → FIREBASE_SERVICE_ACCOUNT_JSON (Secret) → Redeploy
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
