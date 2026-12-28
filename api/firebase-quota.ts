import crypto from "crypto";
import axios from "axios";

const DEFAULT_PROJECT_ID = "zapotlan-grafico-web";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const MONITORING_SCOPE = "https://www.googleapis.com/auth/monitoring.read";

interface ServiceAccountCreds {
  clientEmail: string;
  privateKey: string;
  projectId: string;
}

interface QuotaBucket {
  hourLabel: string;
  timestamp: string;
  value: number;
}

function getServiceAccountCreds(): ServiceAccountCreds | null {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "").trim();
  if (rawJson) {
    try {
      // Support raw JSON or base64-encoded JSON
      const jsonText = rawJson.startsWith("{") ? rawJson : Buffer.from(rawJson, "base64").toString("utf8");
      const parsed = JSON.parse(jsonText);
      if (parsed?.client_email && parsed?.private_key) {
        return {
          clientEmail: String(parsed.client_email).trim(),
          privateKey: String(parsed.private_key).replace(/\\n/g, "\n"),
          projectId: String(parsed.project_id || process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim(),
        };
      }
    } catch (err: any) {
      console.warn("[Quota] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:", err.message);
      return null;
    }
  }

  const clientEmail = (process.env.GOOGLE_CLIENT_EMAIL || "").trim();
  const privateKey = (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (clientEmail && privateKey) {
    return {
      clientEmail,
      privateKey,
      projectId: (process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim(),
    };
  }

  return null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function getGoogleAccessToken(creds: ServiceAccountCreds): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: MONITORING_SCOPE,
      aud: TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const form = new URLSearchParams();
  form.append("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer");
  form.append("assertion", assertion);

  const res = await axios.post(TOKEN_URL, form.toString(), {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    timeout: 10000,
  });

  if (!res.data?.access_token) {
    throw new Error("No access_token returned by Google OAuth");
  }
  return String(res.data.access_token);
}

/**
 * Computes the UTC Date corresponding to a given local wall-clock date/time in America/Los_Angeles
 * (Firebase Spark daily quotas reset at midnight Pacific Time).
 */
function zonedMidnightToUtc(dateParts: { year: number; month: number; day: number }, timeZone = "America/Los_Angeles"): Date {
  // Initial UTC guess at 08:00Z (around midnight PST/PDT), then refine using actual offset.
  const utcGuess = new Date(Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day, 8, 0, 0));
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const partsMap = Object.fromEntries(
    formatter.formatToParts(utcGuess).map((p) => [p.type, p.value])
  );
  const localAsUtc = Date.UTC(
    Number(partsMap.year),
    Number(partsMap.month) - 1,
    Number(partsMap.day),
    Number(partsMap.hour) % 24,
    Number(partsMap.minute),
    Number(partsMap.second)
  );
  const offsetMs = localAsUtc - utcGuess.getTime();
  return new Date(Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day, 0, 0, 0) - offsetMs);
}

export function getPacificQuotaWindow(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const partsMap = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, p.value])
  );
  const year = Number(partsMap.year);
  const month = Number(partsMap.month);
  const day = Number(partsMap.day);

  const startUtc = zonedMidnightToUtc({ year, month, day });
  const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
  const nextResetUtc = zonedMidnightToUtc({
    year: nextDate.getUTCFullYear(),
    month: nextDate.getUTCMonth() + 1,
    day: nextDate.getUTCDate(),
  });

  return {
    startTime: startUtc.toISOString(),
    endTime: now.toISOString(),
    nextResetAt: nextResetUtc.toISOString(),
  };
}

async function fetchMetricToday(
  projectId: string,
  accessToken: string,
  metricType: string,
  startTime: string,
  endTime: string
): Promise<{ total: number; hourly: QuotaBucket[] }> {
  const url = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries`;
  const res = await axios.get(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    params: {
      filter: `metric.type="${metricType}"`,
      "interval.startTime": startTime,
      "interval.endTime": endTime,
      "aggregation.alignmentPeriod": "3600s",
      "aggregation.perSeriesAligner": "ALIGN_SUM",
      "aggregation.crossSeriesReducer": "REDUCE_SUM",
    },
    timeout: 10000,
  });

  const series = Array.isArray(res.data?.timeSeries) ? res.data.timeSeries : [];
  let total = 0;
  const bucketMap = new Map<string, number>();

  for (const ts of series) {
    const points = Array.isArray(ts?.points) ? ts.points : [];
    for (const pt of points) {
      const val = Number(pt?.value?.int64Value ?? pt?.value?.doubleValue ?? 0);
      if (!Number.isFinite(val)) continue;
      total += val;
      const endIso = String(pt?.interval?.endTime || "");
      if (endIso) {
        bucketMap.set(endIso, (bucketMap.get(endIso) || 0) + val);
      }
    }
  }

  const labelFormatter = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const hourly: QuotaBucket[] = Array.from(bucketMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([timestamp, value]) => ({
      timestamp,
      hourLabel: labelFormatter.format(new Date(timestamp)),
      value: Math.round(value),
    }));

  return { total: Math.round(total), hourly };
}

async function probeFirestoreStatus(projectId: string): Promise<"ok" | "quota_exceeded" | "error"> {
  try {
    await axios.get(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/config/site?mask.fieldPaths=siteName`,
      { timeout: 4000 }
    );
    return "ok";
  } catch (err: any) {
    if (err?.response?.status === 429) return "quota_exceeded";
    return "error";
  }
}

export default async function handler(req: any, res: any) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const limits = {
    reads: Math.max(Number(process.env.FIREBASE_DAILY_READ_LIMIT) || 50000, 1),
    writes: Math.max(Number(process.env.FIREBASE_DAILY_WRITE_LIMIT) || 20000, 1),
    deletes: Math.max(Number(process.env.FIREBASE_DAILY_DELETE_LIMIT) || 20000, 1),
  };

  const creds = getServiceAccountCreds();
  const projectId = creds?.projectId || (process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
  const window = getPacificQuotaWindow();

  const firestoreStatus = await probeFirestoreStatus(projectId);

  if (!creds) {
    return res.status(200).json({
      configured: false,
      projectId,
      firestoreStatus,
      limits,
      window,
      message:
        "Agrega FIREBASE_SERVICE_ACCOUNT_JSON (rol Monitoring Viewer) en Vercel para ver el conteo exacto diario de lecturas, escrituras y eliminaciones.",
    });
  }

  try {
    const accessToken = await getGoogleAccessToken(creds);
    const [reads, writes, deletes] = await Promise.all([
      fetchMetricToday(
        projectId,
        accessToken,
        "firestore.googleapis.com/document/read_count",
        window.startTime,
        window.endTime
      ),
      fetchMetricToday(
        projectId,
        accessToken,
        "firestore.googleapis.com/document/write_count",
        window.startTime,
        window.endTime
      ),
      fetchMetricToday(
        projectId,
        accessToken,
        "firestore.googleapis.com/document/delete_count",
        window.startTime,
        window.endTime
      ),
    ]);

    return res.status(200).json({
      configured: true,
      projectId,
      firestoreStatus,
      limits,
      window,
      usage: {
        reads: reads.total,
        writes: writes.total,
        deletes: deletes.total,
      },
      hourlyReads: reads.hourly,
      hourlyWrites: writes.hourly,
      updatedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    const detail = err?.response?.data?.error?.message || err?.message || "No se pudo consultar Cloud Monitoring";
    console.error("[Quota] Cloud Monitoring error:", detail);
    return res.status(200).json({
      configured: true,
      projectId,
      firestoreStatus,
      limits,
      window,
      error: detail,
    });
  }
}
