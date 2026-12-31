import crypto from "crypto";
import axios from "axios";
import * as cheerio from "cheerio";

const FIRESTORE_PROJECT_ID = "zapotlan-grafico-web";
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents`;
const DEFAULT_SITE_URL = "https://www.zapotlangrafico.com";
const DEFAULT_YT_CHANNEL_URL = "https://www.youtube.com/@ZapotlánGraficoMX";

const SERVER_INFO = {
  name: "zapotlan-grafico-mcp",
  version: "1.0.0",
};

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const FALLBACK_CATEGORIES = [
  "General",
  "Noticias",
  "Cultura",
  "Deportes",
  "VITALfit",
  "Salud",
  "Educación",
  "Opinión",
  "Reportajes",
  "Tecnología",
  "Entretenimiento",
  "Negocios",
  "Local",
  "Policiaca",
  "Clima",
  "Videos",
  "Facebook",
];

// ============================================================
// Auth & CORS helpers
// ============================================================

function setCorsHeaders(res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Authorization, X-API-Key, Mcp-Session-Id, MCP-Protocol-Version"
  );
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, MCP-Protocol-Version");
}

function safeCompare(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function extractApiKey(req: any): string {
  const headers = req?.headers || {};
  const authHeader = headers["authorization"] || headers["Authorization"];
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const apiKeyHeader = headers["x-api-key"] || headers["X-API-Key"];
  if (typeof apiKeyHeader === "string" && apiKeyHeader.trim()) {
    return apiKeyHeader.trim();
  }
  const queryKey = req?.query?.apiKey || req?.query?.token;
  if (typeof queryKey === "string" && queryKey.trim()) {
    return queryKey.trim();
  }
  return "";
}

function getSiteUrl(): string {
  const raw = process.env.PUBLIC_SITE_URL || process.env.APP_URL || DEFAULT_SITE_URL;
  return raw.trim().replace(/\/+$/, "");
}

function cleanSlugBase(text: string, fallback = "articulo"): string {
  const cleaned = (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 65) || fallback;
}

function shortHash(value: string, len = 6): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, len);
}

function toFirestoreStringArray(items: string[]) {
  return {
    arrayValue: {
      values: items.map((item) => ({ stringValue: String(item) })),
    },
  };
}

function fromFirestoreStringArray(field: any): string[] {
  const values = field?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  return values.map((v: any) => String(v?.stringValue ?? "")).filter(Boolean);
}

function parseBody(rawBody: any): any {
  if (!rawBody) return null;
  if (typeof rawBody === "string") {
    try {
      return JSON.parse(rawBody);
    } catch {
      return null;
    }
  }
  return rawBody;
}

/**
 * Parses an ISO 8601 date/datetime string into a Firestore-safe UTC ISO string.
 * For date-only inputs ("YYYY-MM-DD"), anchors at 12:00:00Z so America/Mexico_City (UTC-6)
 * renders the exact intended calendar date without shifting to the previous day.
 */
function parsePublishedAtIso(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string") {
    throw new Error("publishedAt debe ser una cadena ISO 8601 válida (ej. '2025-03-24' o '2025-03-24T18:00:00Z').");
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T12:00:00.000Z` : trimmed;
  const parsedMs = Date.parse(candidate);
  if (isNaN(parsedMs)) {
    throw new Error(`publishedAt inválido: "${trimmed}". Usa formato ISO 8601 (ej. '2025-03-24' o '2025-03-24T18:00:00Z').`);
  }
  return new Date(parsedMs).toISOString();
}

function normalizeVideoAspectRatio(raw: unknown): "horizontal" | "vertical" | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const val = String(raw).trim().toLowerCase();
  if (val === "horizontal" || val === "16:9") return "horizontal";
  if (val === "vertical" || val === "9:16") return "vertical";
  throw new Error(`videoAspectRatio inválido: "${String(raw)}". Usa "horizontal" o "vertical".`);
}

// ============================================================
// Firestore, ImgBB & Gemini helpers
// ============================================================

async function fetchSiteCategories(): Promise<string[]> {
  try {
    const res = await axios.get(`${FIRESTORE_BASE_URL}/categories?pageSize=100`, { timeout: 5000 });
    const docs = res.data?.documents;
    if (Array.isArray(docs) && docs.length > 0) {
      const names = docs
        .map((d: any) => d?.fields?.name?.stringValue?.trim())
        .filter((n: string | undefined): n is string => Boolean(n));
      if (names.length > 0) return names;
    }
  } catch (err: any) {
    console.warn("[MCP] Could not fetch categories:", err.message);
  }
  return FALLBACK_CATEGORIES;
}

function formatUpstreamError(err: any): string {
  const status = err?.response?.status;
  const apiMsg = err?.response?.data?.error?.message || "";
  if (status === 429 || String(apiMsg).toLowerCase().includes("quota exceeded")) {
    return "Cuota diaria de Firebase Firestore excedida (HTTP 429 RESOURCE_EXHAUSTED). Espera el reinicio diario o cambia el proyecto Firebase al plan Blaze.";
  }
  return apiMsg || err?.message || "Error interno";
}

async function getImgbbApiKey(): Promise<string> {
  const envKey = (process.env.IMGBB_API_KEY || process.env.VITE_IMGBB_API_KEY || "").trim();
  if (envKey) return envKey;
  try {
    const res = await axios.get(`${FIRESTORE_BASE_URL}/config/site`, { timeout: 5000 });
    const siteKey = res.data?.fields?.imgbbApiKey?.stringValue?.trim();
    if (siteKey) return siteKey;
  } catch (err: any) {
    console.warn("[MCP] Could not read imgbbApiKey from config/site:", err?.response?.status || err.message);
  }
  return "";
}

async function checkFirestoreQuotaStatus(): Promise<"ok" | "quota_exceeded" | "error"> {
  try {
    await axios.get(`${FIRESTORE_BASE_URL}/config/site?mask.fieldPaths=siteName`, { timeout: 4000 });
    return "ok";
  } catch (err: any) {
    if (err?.response?.status === 429) return "quota_exceeded";
    return "error";
  }
}

async function uploadBufferToImgBB(
  buffer: Buffer,
  nameHint: string
): Promise<{ url?: string; error?: string }> {
  const apiKey = await getImgbbApiKey();
  if (!apiKey) return { error: "IMGBB_API_KEY no configurada" };
  try {
    const form = new URLSearchParams();
    form.append("image", buffer.toString("base64"));
    const safeName = nameHint.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "mcp";
    form.append("name", `mcp-${safeName}-${Date.now()}`);
    const res = await axios.post(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
      form.toString(),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 20000,
      }
    );
    if (res.data?.success && res.data?.data?.url) {
      return { url: res.data.data.url };
    }
    return { error: res.data?.error?.message || "Respuesta inválida de ImgBB" };
  } catch (err: any) {
    return { error: err?.response?.data?.error?.message || err.message || "Error subiendo a ImgBB" };
  }
}

async function downloadExternalImage(imageUrl: string): Promise<Buffer | null> {
  if (!imageUrl) return null;
  try {
    const res = await axios.get(imageUrl, {
      headers: {
        "User-Agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        Accept: "image/*,*/*;q=0.8",
      },
      responseType: "arraybuffer",
      timeout: 12000,
      maxContentLength: 20 * 1024 * 1024,
    });
    return res.data ? Buffer.from(res.data) : null;
  } catch (err: any) {
    console.warn("[MCP] Could not download external image:", err?.response?.status || err.message);
    return null;
  }
}

async function queryArticleByField(fieldPath: string, value: string): Promise<any | null> {
  try {
    const res = await axios.post(
      `${FIRESTORE_BASE_URL}:runQuery`,
      {
        structuredQuery: {
          from: [{ collectionId: "articles" }],
          where: {
            fieldFilter: {
              field: { fieldPath },
              op: "EQUAL",
              value: { stringValue: value },
            },
          },
          limit: 1,
        },
      },
      { timeout: 6000 }
    );
    return Array.isArray(res.data) && res.data[0]?.document ? res.data[0].document : null;
  } catch (err: any) {
    console.warn(`[MCP] Query by ${fieldPath} failed:`, err.message);
    return null;
  }
}

async function getArticleDocByIdOrSlug(id?: string, slug?: string): Promise<any | null> {
  if (id && id.trim()) {
    try {
      const res = await axios.get(
        `${FIRESTORE_BASE_URL}/articles/${encodeURIComponent(id.trim())}`,
        { timeout: 6000 }
      );
      if (res.data?.name) return res.data;
    } catch (err: any) {
      if (err?.response?.status !== 404) {
        console.warn("[MCP] Get article by id failed:", err.message);
      }
    }
  }
  if (slug && slug.trim()) {
    return queryArticleByField("slug", slug.trim());
  }
  return null;
}

function docNameToId(docName: string): string {
  const parts = String(docName || "").split("/");
  return parts[parts.length - 1] || "";
}

function serializeArticleDoc(doc: any) {
  const f = doc?.fields || {};
  const slug = f.slug?.stringValue || "";
  const id = docNameToId(doc?.name);
  return {
    id,
    title: f.title?.stringValue || "",
    summary: f.summary?.stringValue || "",
    slug,
    url: slug ? `${getSiteUrl()}/nota/${slug}` : "",
    categories: fromFirestoreStringArray(f.categories),
    tags: fromFirestoreStringArray(f.tags),
    author: f.author?.stringValue || "",
    imageUrl: f.imageUrl?.stringValue || "",
    videoUrl: f.videoUrl?.stringValue || "",
    videoAspectRatio: f.videoAspectRatio?.stringValue || "",
    youtubeVideoId: f.youtubeVideoId?.stringValue || "",
    facebookPostId: f.facebookPostId?.stringValue || "",
    createdAt: f.createdAt?.timestampValue || "",
    publishedAt: f.createdAt?.timestampValue || "",
    views: Number(f.views?.integerValue || 0),
    interactions: Number(f.interactions?.integerValue || 0),
    source: f.source?.stringValue || (f.whatsappMessageId ? "whatsapp" : f.youtubeVideoId ? "youtube" : f.facebookPostId ? "facebook" : "web"),
  };
}

async function formatWithGemini(
  rawText: string,
  availableCategories: string[],
  context?: string
): Promise<{
  title?: string;
  summary?: string;
  content?: string;
  categories?: string[];
  subcategories?: string[];
  tags?: string[];
  metaDescription?: string;
  usedAi: boolean;
}> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return { usedAi: false };

  try {
    const { GoogleGenAI, Type } = await import("@google/genai");
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const categoryListStr = availableCategories.join(", ");
    const prompt = `Eres editor jefe del medio digital "Zapotlán Gráfico" (Ciudad Guzmán / Zapotlán el Grande, Jalisco).
Convierte el siguiente contenido en una nota periodística lista para publicar.

REGLAS ESTRICTAS:
- Responde en español natural y periodístico.
- NO inventes datos, fechas, nombres, cifras ni declaraciones no presentes en el texto.
- Redacta "content" en Markdown limpio con párrafos separados.
- En "categories" elige 1 o 2 categorías ÚNICAMENTE de: [${categoryListStr}].
- En "tags" incluye 3 a 6 etiquetas cortas sin #.
- En "metaDescription" escribe máximo 155 caracteres.

Contenido:
"""
${rawText}
"""
${context ? `\nContexto adicional:\n${context}\n` : ""}`;

    const result = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            content: { type: Type.STRING },
            summary: { type: Type.STRING },
            categories: { type: Type.ARRAY, items: { type: Type.STRING } },
            subcategories: { type: Type.ARRAY, items: { type: Type.STRING } },
            tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            metaDescription: { type: Type.STRING },
          },
          required: ["title", "content", "summary"],
        },
      },
    });

    const parsed = JSON.parse(result.text || "{}");
    const allowedLower = new Map(availableCategories.map((c) => [c.toLowerCase(), c]));
    const validCategories: string[] = Array.isArray(parsed.categories)
      ? Array.from(
          new Set<string>(
            parsed.categories
              .map((c: any) => allowedLower.get(String(c || "").trim().toLowerCase()))
              .filter((c: string | undefined): c is string => Boolean(c))
          )
        ).slice(0, 2)
      : [];

    return {
      title: typeof parsed.title === "string" ? parsed.title.trim() : undefined,
      content: typeof parsed.content === "string" ? parsed.content.trim() : undefined,
      summary: typeof parsed.summary === "string" ? parsed.summary.trim() : undefined,
      categories: validCategories.length > 0 ? validCategories : undefined,
      subcategories: Array.isArray(parsed.subcategories)
        ? parsed.subcategories.map((s: any) => String(s || "").trim()).filter(Boolean).slice(0, 3)
        : undefined,
      tags: Array.isArray(parsed.tags)
        ? parsed.tags.map((t: any) => String(t || "").replace(/^#+/, "").trim()).filter(Boolean).slice(0, 6)
        : undefined,
      metaDescription:
        typeof parsed.metaDescription === "string" ? parsed.metaDescription.trim().slice(0, 155) : undefined,
      usedAi: true,
    };
  } catch (err: any) {
    console.warn("[MCP] Gemini formatting failed:", err.message);
    return { usedAi: false };
  }
}

async function createArticleDoc(params: {
  title: string;
  summary: string;
  content: string;
  categories: string[];
  subcategories?: string[];
  tags?: string[];
  author: string;
  imageUrl?: string;
  imageUrls?: string[];
  videoUrl?: string;
  videoAspectRatio?: "horizontal" | "vertical";
  slug: string;
  metaDescription?: string;
  createdAtIso?: string;
  youtubeVideoId?: string;
  isLiveStream?: boolean;
  facebookPostId?: string;
  source?: string;
  documentId?: string;
}) {
  const imageUrls = Array.isArray(params.imageUrls) ? params.imageUrls.filter(Boolean) : [];
  const mainImage = params.imageUrl || imageUrls[0] || "";
  const extraImages = imageUrls.slice(1);
  const contentFinal =
    extraImages.length > 0 && !params.content.includes(extraImages[0])
      ? `${params.content.trim()}\n\n## Galería\n\n${extraImages
          .map((u, i) => `![Imagen ${i + 2} de ${params.title}](${u})`)
          .join("\n\n")}`
      : params.content;

  const metaDesc = (params.metaDescription || params.summary || params.title).slice(0, 160);
  const fields: Record<string, any> = {
    title: { stringValue: params.title },
    summary: { stringValue: params.summary },
    content: { stringValue: contentFinal },
    categories: toFirestoreStringArray(params.categories.length > 0 ? params.categories : ["General"]),
    subcategories: toFirestoreStringArray(params.subcategories || []),
    tags: toFirestoreStringArray(params.tags || ["Zapotlán Gráfico"]),
    author: { stringValue: params.author },
    createdAt: { timestampValue: params.createdAtIso || new Date().toISOString() },
    views: { integerValue: "0" },
    interactions: { integerValue: "0" },
    slug: { stringValue: params.slug },
    imageUrl: { stringValue: mainImage },
    metaDescription: { stringValue: metaDesc },
    ogTitle: { stringValue: params.title },
    ogDescription: { stringValue: metaDesc },
    ogImage: { stringValue: mainImage },
    source: { stringValue: params.source || "mcp" },
  };

  if (imageUrls.length > 0) fields.imageUrls = toFirestoreStringArray(imageUrls);
  if (params.videoUrl) {
    fields.videoUrl = { stringValue: params.videoUrl };
    fields.videoAspectRatio = { stringValue: params.videoAspectRatio || "horizontal" };
  }
  if (params.youtubeVideoId) fields.youtubeVideoId = { stringValue: params.youtubeVideoId };
  if (typeof params.isLiveStream === "boolean") fields.isLiveStream = { booleanValue: params.isLiveStream };
  if (params.facebookPostId) fields.facebookPostId = { stringValue: params.facebookPostId };

  const targetUrl = params.documentId
    ? `${FIRESTORE_BASE_URL}/articles?documentId=${encodeURIComponent(params.documentId)}`
    : `${FIRESTORE_BASE_URL}/articles`;

  const res = await axios.post(targetUrl, { fields }, { timeout: 10000 });
  return serializeArticleDoc(res.data);
}

// ============================================================
// Facebook & YouTube scraper helpers
// ============================================================

function isFacebookVideoUrl(urlStr: string): boolean {
  const lower = (urlStr || "").toLowerCase();
  return (
    lower.includes("facebook.com/watch") ||
    lower.includes("/videos/") ||
    lower.includes("/reel/") ||
    lower.includes("/reels/") ||
    lower.includes("fb.watch") ||
    lower.includes("facebook.com/share/v")
  );
}

function isGenericFacebookText(text: string): boolean {
  const clean = (text || "").trim().toLowerCase();
  if (!clean) return true;
  const blocked = [
    "facebook",
    "log into facebook",
    "log in to facebook",
    "inicia sesión en facebook",
    "iniciar sesión en facebook",
    "inicia sesión o regístrate",
    "log in or sign up to view",
    "see posts, photos and more on facebook",
    "ver publicaciones, fotos y mucho más en facebook",
    "content isn't available",
    "este contenido no está disponible",
  ];
  return blocked.some((p) => clean === p || clean.startsWith("log in or sign up") || clean.startsWith("inicia sesión o regístrate"));
}

function cleanFacebookTitle(title: string): string {
  const cleaned = (title || "")
    .replace(/\s*\|\s*Facebook\s*$/i, "")
    .replace(/\s*-\s*Facebook\s*$/i, "")
    .replace(/\s+on Facebook\s*$/i, "")
    .trim();
  return isGenericFacebookText(cleaned) ? "" : cleaned;
}

function getImageDimensions(buf: Buffer | null): { width: number; height: number } | null {
  if (!buf || buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
  }
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buf.length >= 30) {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
    if (chunk === "VP8 " && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === "VP8L" && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

function resolveAspectRatio(params: {
  explicit?: string;
  videoDims?: { width: number; height: number } | null;
  imageDims?: { width: number; height: number } | null;
  url: string;
}): "horizontal" | "vertical" {
  const explicitNormalized = normalizeVideoAspectRatio(params.explicit);
  if (explicitNormalized) {
    return explicitNormalized;
  }
  // Real video stream metadata dimensions take priority when available
  if (params.videoDims && params.videoDims.width > 0 && params.videoDims.height > 0) {
    return params.videoDims.height > params.videoDims.width ? "vertical" : "horizontal";
  }
  const lower = (params.url || "").toLowerCase();
  // Facebook /videos/ and /watch are horizontal; never let a cropped portrait thumbnail flip them vertical
  if (lower.includes("/videos/") || lower.includes("/watch")) {
    return "horizontal";
  }
  // Facebook /reel/ and YouTube /shorts/ default to vertical, unless the cover image is strictly landscape
  if (lower.includes("/reel/") || lower.includes("/reels/") || lower.includes("/shorts/")) {
    if (params.imageDims && params.imageDims.width > params.imageDims.height && params.imageDims.height > 0) {
      return "horizontal";
    }
    return "vertical";
  }
  if (params.imageDims && params.imageDims.width > 0 && params.imageDims.height > 0) {
    return params.imageDims.height > params.imageDims.width ? "vertical" : "horizontal";
  }
  return "horizontal";
}

async function scrapeFacebookPost(url: string) {
  let isVideo = isFacebookVideoUrl(url);
  let finalUrl = url;
  let title = "";
  let description = "";
  let imageUrl = "";
  let metaVideoDims: { width: number; height: number } | null = null;
  let metaImageDims: { width: number; height: number } | null = null;

  try {
    const res = await axios.get(url, {
      headers: {
        "User-Agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
      },
      timeout: 10000,
      maxRedirects: 5,
    });
    finalUrl = res?.request?.res?.responseUrl || url;
    if (isFacebookVideoUrl(finalUrl)) {
      isVideo = true;
    }
    const $ = cheerio.load(typeof res.data === "string" ? res.data : "");
    const rawTitle =
      $('meta[property="og:title"]').attr("content") ||
      $('meta[name="twitter:title"]').attr("content") ||
      $("title").text() ||
      "";
    const rawDesc =
      $('meta[property="og:description"]').attr("content") ||
      $('meta[name="description"]').attr("content") ||
      $('meta[name="twitter:description"]').attr("content") ||
      "";
    const rawImg =
      $('meta[property="og:image"]').attr("content") ||
      $('meta[name="twitter:image"]').attr("content") ||
      "";

    const vw = Number($('meta[property="og:video:width"]').attr("content") || 0);
    const vh = Number($('meta[property="og:video:height"]').attr("content") || 0);
    if (vw > 0 && vh > 0) metaVideoDims = { width: vw, height: vh };

    const iw = Number($('meta[property="og:image:width"]').attr("content") || 0);
    const ih = Number($('meta[property="og:image:height"]').attr("content") || 0);
    if (iw > 0 && ih > 0) metaImageDims = { width: iw, height: ih };

    title = cleanFacebookTitle(rawTitle);
    description = isGenericFacebookText(rawDesc) ? "" : rawDesc.trim();
    imageUrl = rawImg.trim();
  } catch (err: any) {
    console.warn("[MCP] Facebook scrape failed:", err.message);
  }

  const videoAspectRatio = isVideo
    ? resolveAspectRatio({
        videoDims: metaVideoDims,
        imageDims: metaImageDims,
        url: finalUrl || url,
      })
    : undefined;

  return { title, description, imageUrl, finalUrl, isVideo, videoAspectRatio, metaVideoDims, metaImageDims };
}

function extractYouTubeId(input: string): string | null {
  const raw = (input || "").trim();
  if (/^[\w-]{11}$/.test(raw)) return raw;
  const match = raw.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|live\/|shorts\/))([\w-]{11})/
  );
  return match ? match[1] : null;
}

function extractExactYouTubeDate(html: string): string | undefined {
  if (!html) return undefined;
  const candidates = [
    html.match(/"startTimestamp":"([^"]+)"/)?.[1],
    html.match(/"publishDate":"([^"]+)"/)?.[1],
    html.match(/"uploadDate":"([^"]+)"/)?.[1],
    html.match(/itemprop="datePublished"\s+content="([^"]+)"/)?.[1],
    html.match(/itemprop="uploadDate"\s+content="([^"]+)"/)?.[1],
  ];
  for (const c of candidates) {
    if (c && !isNaN(Date.parse(c))) {
      return new Date(Date.parse(c)).toISOString();
    }
  }
  return undefined;
}

async function fetchYouTubeVideoMeta(videoUrl: string, videoId: string) {
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  let title = "";
  let description = "";
  let thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  let authorName = "";
  let publishedAt: string | undefined;
  const isShort = videoUrl.toLowerCase().includes("/shorts/");
  let isLive = videoUrl.toLowerCase().includes("/live/");

  try {
    const oembedRes = await axios.get(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
      { timeout: 6000 }
    );
    if (oembedRes.data) {
      title = String(oembedRes.data.title || "").trim();
      authorName = String(oembedRes.data.author_name || "").trim();
      if (oembedRes.data.thumbnail_url) thumbnail = String(oembedRes.data.thumbnail_url);
    }
  } catch (err: any) {
    console.warn("[MCP] YouTube oEmbed failed:", err.message);
  }

  try {
    const htmlRes = await axios.get(canonicalUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
      },
      timeout: 8000,
    });
    const rawHtml = typeof htmlRes.data === "string" ? htmlRes.data : "";
    const $ = cheerio.load(rawHtml);
    if (!title) {
      title = ($('meta[property="og:title"]').attr("content") || $("title").text() || "")
        .replace(/\s*-\s*YouTube\s*$/i, "")
        .trim();
    }
    const ogDesc = $('meta[property="og:description"]').attr("content") || $('meta[name="description"]').attr("content") || "";
    description = ogDesc.trim();
    const ogImg = $('meta[property="og:image"]').attr("content") || "";
    if (ogImg) thumbnail = ogImg.trim();
    publishedAt = extractExactYouTubeDate(rawHtml);
    if (rawHtml.includes('"isLiveContent":true')) {
      isLive = true;
    }
  } catch (err: any) {
    console.warn("[MCP] YouTube HTML metadata fetch failed:", err.message);
  }

  return {
    videoId,
    canonicalUrl,
    title: title || `Video reportaje ${videoId}`,
    description,
    thumbnail,
    authorName,
    publishedAt,
    isShort,
    isLive,
  };
}

async function fetchYouTubeChannelVideos(channelUrl: string) {
  let rawUrl = channelUrl.trim();
  try {
    rawUrl = decodeURIComponent(rawUrl);
  } catch {
    // ignore decode error
  }
  if (rawUrl.startsWith("@")) {
    rawUrl = `https://www.youtube.com/${rawUrl}`;
  } else if (!rawUrl.toLowerCase().includes("youtube.com")) {
    rawUrl = `https://www.youtube.com/@${rawUrl}`;
  } else if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
    rawUrl = `https://${rawUrl}`;
  }
  const cleanUrl = rawUrl.replace(/\/+$/, "").replace(/\/(videos|streams)$/, "");
  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
  };

  const parseHtml = (html: string, isStreamDefault: boolean) => {
    const videos: Array<{
      id: string;
      title: string;
      videoUrl: string;
      published: string;
      thumbnail: string;
      isLiveStream: boolean;
    }> = [];
    const seen = new Set<string>();
    const match = html.match(/var ytInitialData = ({.*?});<\/script>/s) || html.match(/ytInitialData\s*=\s*({.+?});/s);
    if (!match) return videos;
    try {
      const data = JSON.parse(match[1]);
      const traverse = (node: any) => {
        if (!node || typeof node !== "object") return;
        if (node.lockupViewModel?.contentId) {
          const id = node.lockupViewModel.contentId;
          if (!seen.has(id)) {
            seen.add(id);
            const title =
              node.lockupViewModel.metadata?.lockupMetadataViewModel?.title?.content ||
              node.lockupViewModel.rendererContext?.accessibilityContext?.label ||
              "";
            const parts =
              node.lockupViewModel.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts || [];
            const published = parts.map((p: any) => p.text?.content).filter(Boolean).join(" • ") || "";
            const isLive = published.toLowerCase().includes("transmitido") || published.toLowerCase().includes("en vivo") || isStreamDefault;
            const thumbs = node.lockupViewModel.contentImage?.thumbnailViewModel?.image?.sources || [];
            const thumbnail = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
            videos.push({ id, title, videoUrl: `https://www.youtube.com/watch?v=${id}`, published, thumbnail, isLiveStream: isLive });
          }
        }
        if (node.videoRenderer?.videoId) {
          const id = node.videoRenderer.videoId;
          if (!seen.has(id)) {
            seen.add(id);
            const title =
              node.videoRenderer.title?.runs?.map((r: any) => r.text).join("") ||
              node.videoRenderer.title?.simpleText ||
              "";
            const published = node.videoRenderer.publishedTimeText?.simpleText || "";
            const isLive = published.toLowerCase().includes("transmitido") || isStreamDefault;
            const thumbs = node.videoRenderer.thumbnail?.thumbnails || [];
            const thumbnail = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
            videos.push({ id, title, videoUrl: `https://www.youtube.com/watch?v=${id}`, published, thumbnail, isLiveStream: isLive });
          }
        }
        for (const key of Object.keys(node)) traverse(node[key]);
      };
      traverse(data);
    } catch (err: any) {
      console.warn("[MCP] ytInitialData parse error:", err.message);
    }
    return videos;
  };

  const [videosRes, streamsRes] = await Promise.allSettled([
    axios.get(encodeURI(`${cleanUrl}/videos`), { headers, timeout: 10000 }),
    axios.get(encodeURI(`${cleanUrl}/streams`), { headers, timeout: 10000 }),
  ]);

  const seenIds = new Set<string>();
  const combined: Array<{
    id: string;
    title: string;
    videoUrl: string;
    published: string;
    thumbnail: string;
    isLiveStream: boolean;
  }> = [];

  for (const [res, isStream] of [
    [videosRes, false],
    [streamsRes, true],
  ] as const) {
    if (res.status === "fulfilled" && typeof res.value.data === "string") {
      for (const v of parseHtml(res.value.data, isStream)) {
        if (!seenIds.has(v.id)) {
          seenIds.add(v.id);
          combined.push(v);
        }
      }
    }
  }

  return combined;
}

// ============================================================
// MCP Tool Definitions
// ============================================================

const MCP_TOOLS = [
  {
    name: "publish_article",
    description:
      "Publica un artículo completo en Zapotlán Gráfico (Firestore). Soporta texto en Markdown, imagen de portada (URL o base64), galería de imágenes, video de YouTube/Facebook, categorías, etiquetas y SEO.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Titular del artículo." },
        content: { type: "string", description: "Cuerpo completo del artículo en Markdown." },
        summary: { type: "string", description: "Resumen corto (1-2 oraciones). Si se omite, se genera del contenido." },
        categories: {
          type: "array",
          items: { type: "string" },
          description: "Categorías del artículo (usa list_categories para ver las disponibles). Por defecto ['General'].",
        },
        subcategories: { type: "array", items: { type: "string" }, description: "Subcategorías opcionales." },
        tags: { type: "array", items: { type: "string" }, description: "Etiquetas sin el símbolo #." },
        author: { type: "string", description: "Autor. Por defecto 'Redacción - Zapotlán Gráfico'." },
        imageUrl: { type: "string", description: "URL de la imagen principal de portada." },
        imageBase64: { type: "string", description: "Imagen de portada en base64 (se sube automáticamente a ImgBB)." },
        galleryUrls: {
          type: "array",
          items: { type: "string" },
          description: "URLs adicionales de galería que se anexarán bajo '## Galería'.",
        },
        uploadImagesToImgbb: {
          type: "boolean",
          description: "Si es true, descarga imageUrl/galleryUrls y las resube de forma permanente a ImgBB.",
        },
        videoUrl: { type: "string", description: "URL opcional de video (YouTube o Facebook)." },
        videoAspectRatio: {
          type: "string",
          enum: ["horizontal", "vertical"],
          description: "Orientación del video. Se autodetecta para Reels/Shorts.",
        },
        publishedAt: {
          type: "string",
          description: "Fecha original de publicación opcional en ISO 8601 (ej. '2025-03-24' o '2025-03-24T18:00:00Z'). Se guarda en createdAt.",
        },
        metaDescription: { type: "string", description: "Descripción SEO opcional (máx 155 caracteres)." },
        slug: { type: "string", description: "Slug personalizado opcional." },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "import_facebook_article",
    description:
      "Importa una publicación, video o Reel de Facebook por su enlace usando scraping de metadatos OG, resubida permanente de imagen a ImgBB y formato opcional con Gemini AI.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL completa de la publicación, video o Reel de Facebook." },
        customText: {
          type: "string",
          description: "Texto adicional o respaldo en caso de que Facebook bloquee la extracción automática.",
        },
        categories: {
          type: "array",
          items: { type: "string" },
          description: "Categorías opcionales para anular la sugerida por IA.",
        },
        author: { type: "string", description: "Autor opcional." },
        useAi: { type: "boolean", description: "Usar Gemini AI para redactar/categorizar si está configurado. Default true." },
        uploadImageToImgbb: { type: "boolean", description: "Resubir og:image a ImgBB. Default true." },
        videoAspectRatio: {
          type: "string",
          enum: ["horizontal", "vertical"],
          description: "Orientación opcional del video. Si se omite, se detecta automáticamente (/videos/ = horizontal, /reel/ = vertical, respetando dimensiones reales del video/portada).",
        },
        publishedAt: {
          type: "string",
          description: "Fecha original de publicación opcional en ISO 8601 (ej. '2025-03-24' o '2025-03-24T18:00:00Z'). Se guarda en createdAt.",
        },
        allowDuplicate: { type: "boolean", description: "Permitir republicar si ya existe una nota con ese enlace. Default false." },
      },
      required: ["url"],
    },
  },
  {
    name: "import_youtube_article",
    description:
      "Publica un artículo a partir de un video, Short o transmisión en vivo de YouTube (por URL o ID de 11 caracteres). Extrae título, miniatura y descripción automáticamente, evitando duplicados.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL de YouTube (watch, youtu.be, shorts, live) o ID de video de 11 caracteres." },
        customTitle: { type: "string", description: "Título personalizado opcional." },
        customText: { type: "string", description: "Notas o cuerpo adicional para la redacción del artículo." },
        categories: {
          type: "array",
          items: { type: "string" },
          description: "Categorías opcionales. Por defecto ['Noticias', 'Videos'].",
        },
        author: { type: "string", description: "Autor opcional." },
        isLiveStream: { type: "boolean", description: "Marcar explícitamente como transmisión en vivo." },
        useAi: { type: "boolean", description: "Usar Gemini AI si está configurado. Default true." },
      },
      required: ["url"],
    },
  },
  {
    name: "sync_youtube_channel",
    description:
      "Sincroniza los videos y transmisiones en vivo más recientes de un canal de YouTube hacia los artículos de Zapotlán Gráfico, omitiendo los que ya existen.",
    inputSchema: {
      type: "object",
      properties: {
        channelUrl: {
          type: "string",
          description: "URL o @handle del canal de YouTube. Si se omite, usa config/site.youtubeUrl.",
        },
        limit: {
          type: "number",
          description: "Máximo de videos nuevos a publicar en esta ejecución (1 a 15). Default 5.",
        },
      },
    },
  },
  {
    name: "list_categories",
    description: "Lista las categorías editoriales disponibles en Zapotlán Gráfico.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_recent_articles",
    description: "Lista los artículos más recientes del sitio para consultar lo publicado o evitar duplicados.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Cantidad de artículos a devolver (1 a 30). Default 10." },
        category: { type: "string", description: "Filtrar opcionalmente por nombre de categoría." },
      },
    },
  },
  {
    name: "update_article",
    description: "Actualiza campos de un artículo existente identificado por id o slug.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID del documento en Firestore." },
        slug: { type: "string", description: "Slug actual del artículo (si no conoces el id)." },
        title: { type: "string" },
        summary: { type: "string" },
        content: { type: "string" },
        categories: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        imageUrl: { type: "string" },
        videoUrl: { type: "string" },
        videoAspectRatio: {
          type: "string",
          enum: ["horizontal", "vertical"],
          description: "Orientación del video ('horizontal' o 'vertical').",
        },
        publishedAt: {
          type: "string",
          description: "Fecha original de publicación en ISO 8601 (ej. '2025-03-24' o '2025-03-24T18:00:00Z'). Actualiza createdAt.",
        },
        author: { type: "string" },
        metaDescription: { type: "string" },
      },
    },
  },
  {
    name: "delete_article",
    description: "Elimina un artículo existente por id o slug. Requiere confirm: true.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID del documento en Firestore." },
        slug: { type: "string", description: "Slug del artículo." },
        confirm: { type: "boolean", description: "Debe ser true para confirmar la eliminación." },
      },
      required: ["confirm"],
    },
  },
];

// ============================================================
// Tool execution handlers
// ============================================================

async function executeTool(name: string, args: any) {
  switch (name) {
    case "list_categories": {
      const categories = await fetchSiteCategories();
      return { categories, count: categories.length };
    }

    case "list_recent_articles": {
      const maxItems = Math.min(Math.max(Number(args?.limit) || 10, 1), 30);
      const categoryFilter = typeof args?.category === "string" ? args.category.trim().toLowerCase() : "";
      const queryBody: any = {
        structuredQuery: {
          from: [{ collectionId: "articles" }],
          orderBy: [{ field: { fieldPath: "createdAt" }, direction: "DESCENDING" }],
          limit: categoryFilter ? 60 : maxItems,
        },
      };
      const res = await axios.post(`${FIRESTORE_BASE_URL}:runQuery`, queryBody, { timeout: 8000 });
      let items = Array.isArray(res.data)
        ? res.data.filter((r: any) => r?.document).map((r: any) => serializeArticleDoc(r.document))
        : [];
      if (categoryFilter) {
        items = items
          .filter((a) => a.categories.some((c) => c.toLowerCase() === categoryFilter))
          .slice(0, maxItems);
      }
      return { articles: items, count: items.length };
    }

    case "publish_article": {
      const title = String(args?.title || "").trim();
      const content = String(args?.content || "").trim();
      if (!title || !content) {
        throw new Error("Los campos 'title' y 'content' son obligatorios.");
      }

      const plainSummary = content.replace(/[#*_`>\[\]()]/g, " ").replace(/\s+/g, " ").trim();
      const summary =
        String(args?.summary || "").trim() ||
        (plainSummary.length > 160 ? `${plainSummary.slice(0, 157).trim()}...` : plainSummary);
      const categories = Array.isArray(args?.categories) && args.categories.length > 0
        ? args.categories.map((c: any) => String(c || "").trim()).filter(Boolean)
        : ["General"];
      const subcategories = Array.isArray(args?.subcategories)
        ? args.subcategories.map((s: any) => String(s || "").trim()).filter(Boolean)
        : [];
      const tags = Array.isArray(args?.tags) && args.tags.length > 0
        ? args.tags.map((t: any) => String(t || "").replace(/^#+/, "").trim()).filter(Boolean)
        : ["Zapotlán Gráfico"];
      const author = String(args?.author || "").trim() || "Redacción - Zapotlán Gráfico";

      const uploadImages = Boolean(args?.uploadImagesToImgbb);
      const imageUrls: string[] = [];

      if (typeof args?.imageBase64 === "string" && args.imageBase64.trim()) {
        const cleanB64 = args.imageBase64.includes(";base64,")
          ? args.imageBase64.split(";base64,").pop()!
          : args.imageBase64;
        const uploaded = await uploadBufferToImgBB(Buffer.from(cleanB64, "base64"), title);
        if (!uploaded.url) {
          throw new Error(`No se pudo subir imageBase64 a ImgBB: ${uploaded.error}`);
        }
        imageUrls.push(uploaded.url);
      } else if (typeof args?.imageUrl === "string" && args.imageUrl.trim()) {
        const rawUrl = args.imageUrl.trim();
        if (uploadImages) {
          const buf = await downloadExternalImage(rawUrl);
          if (buf) {
            const uploaded = await uploadBufferToImgBB(buf, title);
            imageUrls.push(uploaded.url || rawUrl);
          } else {
            imageUrls.push(rawUrl);
          }
        } else {
          imageUrls.push(rawUrl);
        }
      }

      if (Array.isArray(args?.galleryUrls)) {
        for (const raw of args.galleryUrls) {
          const u = String(raw || "").trim();
          if (!u) continue;
          if (uploadImages) {
            const buf = await downloadExternalImage(u);
            if (buf) {
              const uploaded = await uploadBufferToImgBB(buf, `${title}-gal`);
              imageUrls.push(uploaded.url || u);
              continue;
            }
          }
          imageUrls.push(u);
        }
      }

      const videoUrl = typeof args?.videoUrl === "string" ? args.videoUrl.trim() : "";
      const explicitAspect = normalizeVideoAspectRatio(args?.videoAspectRatio);
      const detectedAspect: "horizontal" | "vertical" = videoUrl
        ? resolveAspectRatio({ explicit: explicitAspect, url: videoUrl })
        : "horizontal";
      const createdAtIso = parsePublishedAtIso(args?.publishedAt);

      const slug = args?.slug
        ? cleanSlugBase(String(args.slug), "articulo")
        : `${cleanSlugBase(title)}-${shortHash(`${title}-${Date.now()}`, 5)}`;

      const created = await createArticleDoc({
        title,
        summary,
        content,
        categories,
        subcategories,
        tags,
        author,
        imageUrl: imageUrls[0] || "",
        imageUrls,
        videoUrl: videoUrl || undefined,
        videoAspectRatio: videoUrl ? detectedAspect : undefined,
        slug,
        metaDescription: args?.metaDescription ? String(args.metaDescription).trim() : summary,
        createdAtIso,
        source: "mcp",
      });

      return { published: true, article: created };
    }

    case "import_facebook_article": {
      const url = String(args?.url || "").trim();
      if (!url) throw new Error("El campo 'url' es obligatorio.");
      const fbHash = shortHash(url, 8);
      const allowDup = Boolean(args?.allowDuplicate);

      if (!allowDup) {
        const existing = await queryArticleByField("facebookPostId", `mcp-fb-${fbHash}`);
        if (existing) {
          return {
            published: false,
            duplicate: true,
            article: serializeArticleDoc(existing),
            message: "Esta publicación de Facebook ya había sido importada.",
          };
        }
      }

      const scraped = await scrapeFacebookPost(url);
      const customText = String(args?.customText || "").trim();
      if (!scraped.title && !scraped.description && customText.length < 5 && !scraped.isVideo) {
        throw new Error(
          "Facebook bloqueó la extracción automática de este enlace. Vuelve a intentar enviando 'customText' con el texto de la publicación."
        );
      }

      const parts: string[] = [];
      if (scraped.title) parts.push(scraped.title);
      if (scraped.description && scraped.description !== scraped.title) parts.push(scraped.description);
      if (customText && !parts.some((p) => p.includes(customText))) parts.push(customText);
      const rawText = parts.join("\n\n").trim() || "Publicación compartida desde Facebook";

      const siteCategories = await fetchSiteCategories();
      const useAi = args?.useAi !== false;
      const aiData = useAi
        ? await formatWithGemini(
            rawText,
            siteCategories,
            `URL de Facebook: ${url}\nTítulo OG: ${scraped.title}\nDescripción OG: ${scraped.description}`
          )
        : { usedAi: false };

      const title = aiData.title || scraped.title || customText.split(/\r?\n/)[0].slice(0, 110) || "Publicación de Facebook";
      const body = aiData.content || scraped.description || customText || title;
      const content = body.includes(url)
        ? body
        : `${body.trim()}\n\n---\n[Ver publicación original en Facebook](${url})`;
      const summary =
        aiData.summary ||
        (scraped.description || customText || title).replace(/\s+/g, " ").trim().slice(0, 160);
      const categories =
        Array.isArray(args?.categories) && args.categories.length > 0
          ? args.categories.map((c: any) => String(c || "").trim()).filter(Boolean)
          : aiData.categories || ["General"];
      const tags = aiData.tags || ["Facebook", "Zapotlán Gráfico"];

      let imageUrl = "";
      let imageUploaded = false;
      let downloadedImageDims: { width: number; height: number } | null = null;
      if (scraped.imageUrl) {
        const shouldDownload = args?.uploadImageToImgbb !== false || scraped.isVideo;
        if (shouldDownload) {
          const buf = await downloadExternalImage(scraped.imageUrl);
          if (buf) {
            downloadedImageDims = getImageDimensions(buf);
            if (args?.uploadImageToImgbb !== false) {
              const uploaded = await uploadBufferToImgBB(buf, `fb-${fbHash}`);
              if (uploaded.url) {
                imageUrl = uploaded.url;
                imageUploaded = true;
              } else {
                imageUrl = scraped.imageUrl;
              }
            } else {
              imageUrl = scraped.imageUrl;
            }
          } else {
            imageUrl = scraped.imageUrl;
          }
        } else {
          imageUrl = scraped.imageUrl;
        }
      }

      const resolvedVideoAspectRatio = scraped.isVideo
        ? resolveAspectRatio({
            explicit: args?.videoAspectRatio,
            videoDims: scraped.metaVideoDims,
            imageDims: downloadedImageDims || scraped.metaImageDims,
            url: scraped.finalUrl || url,
          })
        : undefined;

      const createdAtIso = parsePublishedAtIso(args?.publishedAt);
      const slug = `${cleanSlugBase(title, "publicacion-facebook")}-fb-${fbHash.slice(0, 6)}`;
      const created = await createArticleDoc({
        title,
        summary,
        content,
        categories,
        subcategories: aiData.subcategories || [],
        tags,
        author: String(args?.author || "").trim() || "Redacción - Zapotlán Gráfico",
        imageUrl,
        imageUrls: imageUrl ? [imageUrl] : [],
        videoUrl: scraped.isVideo ? scraped.finalUrl || url : undefined,
        videoAspectRatio: resolvedVideoAspectRatio,
        slug,
        metaDescription: aiData.metaDescription || summary,
        createdAtIso,
        facebookPostId: `mcp-fb-${fbHash}`,
        source: "mcp-facebook",
      });

      return {
        published: true,
        usedAi: aiData.usedAi,
        imageUploaded,
        scrapedTitle: scraped.title,
        article: created,
      };
    }

    case "import_youtube_article": {
      const inputUrl = String(args?.url || "").trim();
      const videoId = extractYouTubeId(inputUrl);
      if (!videoId) {
        throw new Error("No se encontró un ID de video de YouTube válido en 'url'.");
      }

      const existing = await queryArticleByField("youtubeVideoId", videoId);
      if (existing) {
        return {
          published: false,
          duplicate: true,
          article: serializeArticleDoc(existing),
          message: "Este video de YouTube ya está publicado.",
        };
      }

      const meta = await fetchYouTubeVideoMeta(inputUrl, videoId);
      const isLive = typeof args?.isLiveStream === "boolean" ? args.isLiveStream : meta.isLive;
      const customText = String(args?.customText || "").trim();
      const customTitle = String(args?.customTitle || "").trim();

      const rawText = [customTitle || meta.title, meta.description, customText]
        .filter(Boolean)
        .join("\n\n");

      const siteCategories = await fetchSiteCategories();
      const useAi = args?.useAi !== false && Boolean(meta.description || customText);
      const aiData = useAi
        ? await formatWithGemini(
            rawText,
            siteCategories,
            `Video de YouTube: ${meta.canonicalUrl}\nCanal: ${meta.authorName}\nEn vivo: ${isLive}`
          )
        : { usedAi: false };

      const title = customTitle || aiData.title || meta.title;
      const summary =
        aiData.summary ||
        (isLive
          ? `🔴 Transmisión en vivo de Zapotlán Gráfico: ${title}`
          : `Video reportaje y cobertura informativa de Zapotlán Gráfico: ${title}`);

      const defaultBody = `${
        isLive
          ? "🔴 **Transmisión especial en vivo emitida por Zapotlán Gráfico.**"
          : "**Reportaje especial y cobertura informativa en video de Zapotlán Gráfico.**"
      }\n\n${meta.description || customText || "Te compartimos la cobertura audiovisual de este acontecimiento en Zapotlán el Grande y el sur de Jalisco."}\n\n[Ver en el canal oficial de YouTube](${meta.canonicalUrl})`;

      const body = aiData.content
        ? aiData.content.includes(meta.canonicalUrl)
          ? aiData.content
          : `${aiData.content.trim()}\n\n[Ver en YouTube](${meta.canonicalUrl})`
        : defaultBody;

      const categories =
        Array.isArray(args?.categories) && args.categories.length > 0
          ? args.categories.map((c: any) => String(c || "").trim()).filter(Boolean)
          : Array.from(new Set([...(aiData.categories || ["Noticias"]), "Videos"]));
      const tags = aiData.tags || ["Zapotlán Gráfico", "Noticias", isLive ? "En Vivo" : "Video", "Jalisco"];
      const slug = `${cleanSlugBase(title, "video-reportaje")}-${videoId.slice(0, 8).toLowerCase()}`;

      const created = await createArticleDoc({
        title,
        summary,
        content: body,
        categories,
        subcategories: [isLive ? "En vivo" : "Reportajes"],
        tags,
        author: String(args?.author || "").trim() || meta.authorName || "Redacción Zapotlán Gráfico",
        imageUrl: meta.thumbnail,
        imageUrls: meta.thumbnail ? [meta.thumbnail] : [],
        videoUrl: meta.canonicalUrl,
        videoAspectRatio: meta.isShort ? "vertical" : "horizontal",
        slug,
        metaDescription: aiData.metaDescription || summary,
        createdAtIso: meta.publishedAt,
        youtubeVideoId: videoId,
        isLiveStream: isLive,
        source: "mcp-youtube",
      });

      return {
        published: true,
        usedAi: aiData.usedAi,
        article: created,
      };
    }

    case "sync_youtube_channel": {
      let channelUrl = String(args?.channelUrl || "").trim();
      if (!channelUrl) {
        try {
          const siteRes = await axios.get(`${FIRESTORE_BASE_URL}/config/site`, { timeout: 5000 });
          channelUrl = siteRes.data?.fields?.youtubeUrl?.stringValue?.trim() || "";
        } catch {
          // ignore
        }
      }
      channelUrl = channelUrl || DEFAULT_YT_CHANNEL_URL;
      const maxNew = Math.min(Math.max(Number(args?.limit) || 5, 1), 15);

      const videos = await fetchYouTubeChannelVideos(channelUrl);
      const publishedArticles: any[] = [];
      let skippedCount = 0;

      for (const v of videos) {
        if (publishedArticles.length >= maxNew) break;
        const existing = await queryArticleByField("youtubeVideoId", v.id);
        if (existing) {
          skippedCount++;
          continue;
        }
        const summary = v.isLiveStream
          ? `🔴 Transmisión en vivo de Zapotlán Gráfico: ${v.title}`
          : `Video reportaje y cobertura informativa de Zapotlán Gráfico: ${v.title}`;
        const content = `${
          v.isLiveStream
            ? "🔴 **Transmisión especial en vivo emitida por Zapotlán Gráfico.**"
            : "**Reportaje especial y cobertura informativa en video de Zapotlán Gráfico.**"
        }\n\nTe compartimos la cobertura audiovisual de este acontecimiento ocurrido en Zapotlán el Grande y municipios del sur de Jalisco.\n\n[Ver en el canal oficial de YouTube de Zapotlán Gráfico](${v.videoUrl})`;

        const slug = `${cleanSlugBase(v.title, "video-reportaje")}-${v.id.slice(0, 8).toLowerCase()}`;
        const meta = await fetchYouTubeVideoMeta(v.videoUrl, v.id);
        const created = await createArticleDoc({
          title: v.title.trim() || `Video ${v.id}`,
          summary,
          content,
          categories: ["Noticias", "Videos"],
          subcategories: [v.isLiveStream ? "En vivo" : "Reportajes"],
          tags: ["Zapotlán Gráfico", "Noticias", v.isLiveStream ? "En Vivo" : "Video", "Jalisco"],
          author: "Redacción Zapotlán Gráfico",
          imageUrl: v.thumbnail,
          imageUrls: v.thumbnail ? [v.thumbnail] : [],
          videoUrl: v.videoUrl,
          videoAspectRatio: "horizontal",
          slug,
          metaDescription: summary,
          createdAtIso: meta.publishedAt,
          youtubeVideoId: v.id,
          isLiveStream: v.isLiveStream,
          source: "mcp-youtube-sync",
        });
        publishedArticles.push(created);
      }

      return {
        channelUrl,
        totalFound: videos.length,
        addedCount: publishedArticles.length,
        skippedCount,
        publishedArticles,
      };
    }

    case "update_article": {
      const existing = await getArticleDocByIdOrSlug(args?.id, args?.slug);
      if (!existing) {
        throw new Error("No se encontró el artículo con ese id o slug.");
      }
      const docId = docNameToId(existing.name);
      const fields: Record<string, any> = {};
      const maskPaths: string[] = [];

      const setString = (key: string, val: any) => {
        if (typeof val === "string") {
          fields[key] = { stringValue: val };
          maskPaths.push(key);
        }
      };
      const setArray = (key: string, val: any) => {
        if (Array.isArray(val)) {
          fields[key] = toFirestoreStringArray(val.map((x) => String(x || "").trim()).filter(Boolean));
          maskPaths.push(key);
        }
      };

      setString("title", args?.title);
      setString("summary", args?.summary);
      setString("content", args?.content);
      setString("imageUrl", args?.imageUrl);
      setString("videoUrl", args?.videoUrl);
      setString("author", args?.author);
      setString("metaDescription", args?.metaDescription);
      setArray("categories", args?.categories);
      setArray("tags", args?.tags);

      const normalizedAspect = normalizeVideoAspectRatio(args?.videoAspectRatio);
      if (normalizedAspect) {
        fields.videoAspectRatio = { stringValue: normalizedAspect };
        maskPaths.push("videoAspectRatio");
      }

      const parsedPublishedAt = parsePublishedAtIso(args?.publishedAt);
      if (parsedPublishedAt) {
        fields.createdAt = { timestampValue: parsedPublishedAt };
        maskPaths.push("createdAt");
      }

      if (maskPaths.length === 0) {
        throw new Error("No se proporcionaron campos para actualizar.");
      }

      if (fields.title) {
        fields.ogTitle = fields.title;
        maskPaths.push("ogTitle");
      }
      if (fields.metaDescription) {
        fields.ogDescription = fields.metaDescription;
        maskPaths.push("ogDescription");
      }
      if (fields.imageUrl) {
        fields.ogImage = fields.imageUrl;
        maskPaths.push("ogImage");
      }

      fields.updatedAt = { timestampValue: new Date().toISOString() };
      maskPaths.push("updatedAt");

      const maskQuery = maskPaths.map((p) => `updateMask.fieldPaths=${encodeURIComponent(p)}`).join("&");
      const res = await axios.patch(
        `${FIRESTORE_BASE_URL}/articles/${encodeURIComponent(docId)}?${maskQuery}`,
        { fields },
        { timeout: 10000 }
      );
      return { updated: true, article: serializeArticleDoc(res.data) };
    }

    case "delete_article": {
      if (args?.confirm !== true) {
        throw new Error("Para eliminar un artículo debes enviar confirm: true.");
      }
      const existing = await getArticleDocByIdOrSlug(args?.id, args?.slug);
      if (!existing) {
        throw new Error("No se encontró el artículo con ese id o slug.");
      }
      const docId = docNameToId(existing.name);
      await axios.delete(`${FIRESTORE_BASE_URL}/articles/${encodeURIComponent(docId)}`, { timeout: 10000 });
      return { deleted: true, id: docId, title: existing.fields?.title?.stringValue || "" };
    }

    default:
      throw new Error(`Herramienta MCP desconocida: ${name}`);
  }
}

// ============================================================
// JSON-RPC 2.0 Streamable HTTP MCP handler
// ============================================================

async function handleRpcMessage(msg: any): Promise<any | null> {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    return {
      jsonrpc: "2.0",
      id: msg?.id ?? null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = msg.id;
  const method = String(msg.method || "");
  const params = msg.params || {};

  // Notifications (no id) require no JSON-RPC response body.
  if (!hasId) {
    return null;
  }

  try {
    if (method === "initialize") {
      const requestedVersion = String(params?.protocolVersion || "");
      const negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
        ? requestedVersion
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions:
            "Conector MCP oficial de Zapotlán Gráfico. Usa list_categories antes de publicar con publish_article si necesitas validar categorías. También puedes importar notas desde enlaces de Facebook (import_facebook_article), videos/shorts/lives de YouTube (import_youtube_article) o sincronizar el canal de YouTube (sync_youtube_channel).",
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (method === "tools/call") {
      const toolName = String(params?.name || "");
      const toolArgs = params?.arguments || {};
      try {
        const result = await executeTool(toolName, toolArgs);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            isError: false,
          },
        };
      } catch (toolErr: any) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `Error: ${formatUpstreamError(toolErr)}` }],
            isError: true,
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err: any) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: err?.message || "Internal error" },
    };
  }
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method === "DELETE") {
    return res.status(200).json({ ok: true });
  }

  if (req.method === "GET") {
    const accept = String(req?.headers?.accept || "");
    if (accept.includes("text/event-stream")) {
      return res.status(405).json({ error: "SSE GET stream not supported in stateless mode" });
    }
    const [imgbbKey, firestoreStatus] = await Promise.all([
      getImgbbApiKey(),
      checkFirestoreQuotaStatus(),
    ]);
    return res.status(200).json({
      status: firestoreStatus === "quota_exceeded" ? "degraded" : "online",
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      transport: "streamable-http",
      authRequired: true,
      toolsCount: MCP_TOOLS.length,
      tools: MCP_TOOLS.map((t) => t.name),
      firestoreStatus,
      configured: {
        mcpApiKey: Boolean((process.env.MCP_API_KEY || "").trim()),
        gemini: Boolean((process.env.GEMINI_API_KEY || "").trim()),
        imgbb: Boolean(imgbbKey),
      },
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const expectedKey = (process.env.MCP_API_KEY || "").trim();
  if (!expectedKey) {
    return res.status(503).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32000,
        message: "MCP_API_KEY is not configured in server environment variables.",
      },
    });
  }

  const providedKey = extractApiKey(req);
  if (!providedKey || !safeCompare(providedKey, expectedKey)) {
    return res.status(401).json({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message: "Unauthorized: invalid or missing MCP_API_KEY.",
      },
    });
  }

  const payload = parseBody(req.body);
  if (!payload) {
    return res.status(400).json({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error: expected valid JSON body." },
    });
  }

  if (Array.isArray(payload)) {
    const responses: any[] = [];
    for (const item of payload) {
      const r = await handleRpcMessage(item);
      if (r !== null) responses.push(r);
    }
    if (responses.length === 0) {
      return res.status(202).end();
    }
    return res.status(200).json(responses);
  }

  const response = await handleRpcMessage(payload);
  if (response === null) {
    return res.status(202).end();
  }
  return res.status(200).json(response);
}
