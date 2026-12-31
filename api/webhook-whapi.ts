import crypto from "crypto";
import axios from "axios";
import * as cheerio from "cheerio";

const FIRESTORE_PROJECT_ID = "zapotlan-grafico-web";
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents`;
const WHAPI_BASE_URL = "https://gate.whapi.cloud";
const DEFAULT_SITE_URL = "https://www.zapotlangrafico.com";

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
];

const IGNORED_MESSAGE_TYPES = new Set([
  "reaction",
  "revoked",
  "ephemeral",
  "protocol",
  "poll_update",
  "call",
  "sticker",
  "system",
  "unknown",
  "action",
]);

interface WhapiMediaObject {
  id?: string;
  link?: string;
  mime_type?: string;
  caption?: string;
  file_name?: string;
  width?: number;
  height?: number;
}

interface WhapiAssociation {
  type?: string;
  target?: string;
}

interface WhapiAlbumMeta {
  expectedImageCount?: number;
  expectedVideoCount?: number;
  caption?: string;
}

interface WhapiMessage {
  id?: string;
  from_me?: boolean;
  type?: string;
  subtype?: string;
  chat_id?: string;
  timestamp?: number;
  source?: string;
  from?: string;
  from_name?: string;
  association?: WhapiAssociation;
  album?: WhapiAlbumMeta;
  text?: {
    body?: string;
    preview?: {
      title?: string;
      body?: string;
      canonical_url?: string;
      matched_text?: string;
    };
  };
  link_preview?: {
    body?: string;
    title?: string;
    url?: string;
    description?: string;
    preview?: string;
  };
  image?: WhapiMediaObject;
  video?: WhapiMediaObject;
  document?: WhapiMediaObject;
  audio?: WhapiMediaObject;
  voice?: WhapiMediaObject;
}

interface WhapiWebhookPayload {
  messages?: WhapiMessage[];
  event?: {
    type?: string;
    event?: string;
  };
  channel_id?: string;
}

interface FormattedArticle {
  title: string;
  summary: string;
  content: string;
  categories: string[];
  subcategories: string[];
  tags: string[];
  metaDescription: string;
  videoUrl?: string;
  videoAspectRatio?: "horizontal" | "vertical";
  usedAi: boolean;
}

interface ProcessResult {
  messageId: string;
  status: "published" | "duplicate" | "ignored" | "unauthorized" | "error";
  reason?: string;
  articleUrl?: string;
  slug?: string;
  imageUploaded?: boolean;
  imagesCount?: number;
}

const MAX_ALBUM_IMAGES = 15;
const ALBUM_POLL_INTERVAL_MS = 1500;
const ALBUM_MAX_POLLS = 6;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeFirestoreDocId(rawId: string): string {
  return `wa_${String(rawId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120)}`;
}

function parseCsvEnv(value?: string): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Strips WhatsApp JID suffixes and non-digit characters.
 * Normalizes Mexican mobile format (521XXXXXXXXXX -> 52XXXXXXXXXX) so both forms match.
 */
function normalizePhone(raw?: string): string {
  if (!raw) return "";
  const base = raw.split("@")[0].split(":")[0];
  const digits = base.replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("521")) {
    return `52${digits.slice(3)}`;
  }
  return digits;
}

function safeCompare(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function extractRequestSecret(req: any): string {
  const headers = req?.headers || {};
  const headerSecret =
    headers["x-whapi-secret"] ||
    headers["x-webhook-secret"] ||
    headers["X-Whapi-Secret"] ||
    headers["X-Webhook-Secret"];
  if (typeof headerSecret === "string" && headerSecret.trim()) {
    return headerSecret.trim();
  }

  const authHeader = headers["authorization"] || headers["Authorization"];
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }

  const querySecret = req?.query?.secret;
  if (typeof querySecret === "string" && querySecret.trim()) {
    return querySecret.trim();
  }

  return "";
}

function verifyWebhookSecret(req: any): boolean {
  const expected = (process.env.WHAPI_WEBHOOK_SECRET || "").trim();
  if (!expected) {
    console.error("[Whapi] WHAPI_WEBHOOK_SECRET is not configured — failing closed.");
    return false;
  }
  const received = extractRequestSecret(req);
  if (!received) return false;
  return safeCompare(received, expected);
}

function getAllowlistConfig() {
  const allowedPhones = parseCsvEnv(process.env.WHAPI_ALLOWED_PHONES)
    .map(normalizePhone)
    .filter(Boolean);
  const allowedChats = parseCsvEnv(process.env.WHAPI_ALLOWED_CHATS).map((c) => c.toLowerCase());
  return { allowedPhones, allowedChats };
}

function isAuthorizedMessage(msg: WhapiMessage): { allowed: boolean; reason?: string } {
  const { allowedPhones, allowedChats } = getAllowlistConfig();
  if (allowedPhones.length === 0 && allowedChats.length === 0) {
    return {
      allowed: false,
      reason: "No allowlist configured (set WHAPI_ALLOWED_PHONES or WHAPI_ALLOWED_CHATS)",
    };
  }

  const chatId = (msg.chat_id || "").trim().toLowerCase();
  if (chatId && allowedChats.includes(chatId)) {
    return { allowed: true };
  }

  // Group chats must be explicitly whitelisted in WHAPI_ALLOWED_CHATS
  // so messages sent by an authorized admin in unrelated groups never publish accidentally.
  const isGroup = chatId.endsWith("@g.us");
  if (isGroup) {
    return { allowed: false, reason: "Group chat not in WHAPI_ALLOWED_CHATS" };
  }

  // For direct chats, check sender phone (`from`) or chat_id phone portion.
  const senderPhone = normalizePhone(msg.from || msg.chat_id);
  if (senderPhone && allowedPhones.includes(senderPhone)) {
    return { allowed: true };
  }

  // Allow matching exact 10-digit Mexican number if configured without country code.
  if (senderPhone.length === 12 && senderPhone.startsWith("52")) {
    const local10 = senderPhone.slice(2);
    if (allowedPhones.includes(local10)) {
      return { allowed: true };
    }
  } else if (senderPhone.length === 10 && allowedPhones.includes(`52${senderPhone}`)) {
    return { allowed: true };
  }

  return { allowed: false, reason: "Sender/chat not in allowlist" };
}

function getSiteUrl(): string {
  const raw =
    process.env.PUBLIC_SITE_URL ||
    process.env.APP_URL ||
    DEFAULT_SITE_URL;
  return raw.trim().replace(/\/+$/, "");
}

function generateWhatsAppSlug(title: string, messageId: string): string {
  const clean = (title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = clean.slice(0, 60) || "nota-whatsapp";
  const sanitizedId = (messageId || "").replace(/[^a-zA-Z0-9]/g, "");
  const shortId = (sanitizedId.slice(-6) || Math.random().toString(36).slice(2, 8)).toLowerCase();
  return `${base}-wa-${shortId}`;
}

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>()]+/gi);
  return matches ? Array.from(new Set(matches)) : [];
}

function isFacebookUrl(urlStr: string): boolean {
  if (!urlStr) return false;
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return (
      host === "facebook.com" ||
      host.endsWith(".facebook.com") ||
      host === "fb.watch" ||
      host === "fb.me"
    );
  } catch {
    return false;
  }
}

function isFacebookVideoUrl(urlStr: string): boolean {
  if (!urlStr) return false;
  const lower = urlStr.toLowerCase();
  return (
    lower.includes("facebook.com/watch") ||
    lower.includes("facebook.com/videos") ||
    lower.includes("/reel/") ||
    lower.includes("/reels/") ||
    lower.includes("fb.watch") ||
    lower.includes("facebook.com/share/v")
  );
}

function isGenericFacebookText(text: string): boolean {
  const clean = (text || "").trim().toLowerCase();
  if (!clean) return true;
  const blockedPatterns = [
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
  return blockedPatterns.some((p) => clean === p || clean.startsWith("log in or sign up") || clean.startsWith("inicia sesión o regístrate"));
}

function cleanFacebookTitle(title: string): string {
  const cleaned = (title || "")
    .replace(/\s*\|\s*Facebook\s*$/i, "")
    .replace(/\s*-\s*Facebook\s*$/i, "")
    .replace(/\s+on Facebook\s*$/i, "")
    .trim();
  return isGenericFacebookText(cleaned) ? "" : cleaned;
}

interface ScrapedFacebookPost {
  title: string;
  description: string;
  imageUrl: string;
  finalUrl: string;
  isVideo: boolean;
  videoAspectRatio?: "horizontal" | "vertical";
  metaVideoDims?: { width: number; height: number } | null;
  metaImageDims?: { width: number; height: number } | null;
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

function resolveVideoAspectRatio(params: {
  videoDims?: { width: number; height: number } | null;
  imageDims?: { width: number; height: number } | null;
  url: string;
}): "horizontal" | "vertical" {
  if (params.videoDims && params.videoDims.width > 0 && params.videoDims.height > 0) {
    return params.videoDims.height > params.videoDims.width ? "vertical" : "horizontal";
  }
  if (params.imageDims && params.imageDims.width > 0 && params.imageDims.height > 0) {
    return params.imageDims.height > params.imageDims.width ? "vertical" : "horizontal";
  }
  const lower = (params.url || "").toLowerCase();
  return lower.includes("/reel/") || lower.includes("/reels/") || lower.includes("/shorts/")
    ? "vertical"
    : "horizontal";
}

async function scrapeFacebookPost(url: string): Promise<ScrapedFacebookPost> {
  const baseVideo = isFacebookVideoUrl(url);
  const result: ScrapedFacebookPost = {
    title: "",
    description: "",
    imageUrl: "",
    finalUrl: url,
    isVideo: baseVideo,
    metaVideoDims: null,
    metaImageDims: null,
  };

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

    const finalUrl = res?.request?.res?.responseUrl || url;
    result.finalUrl = finalUrl;
    if (isFacebookVideoUrl(finalUrl)) {
      result.isVideo = true;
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
    if (vw > 0 && vh > 0) result.metaVideoDims = { width: vw, height: vh };

    const iw = Number($('meta[property="og:image:width"]').attr("content") || 0);
    const ih = Number($('meta[property="og:image:height"]').attr("content") || 0);
    if (iw > 0 && ih > 0) result.metaImageDims = { width: iw, height: ih };

    result.title = cleanFacebookTitle(rawTitle);
    result.description = isGenericFacebookText(rawDesc) ? "" : rawDesc.trim();
    result.imageUrl = rawImg.trim();
  } catch (err: any) {
    console.warn("[Whapi] Facebook scrape failed, falling back to URL/preview:", err.message);
  }

  if (result.isVideo) {
    result.videoAspectRatio = resolveVideoAspectRatio({
      videoDims: result.metaVideoDims,
      imageDims: result.metaImageDims,
      url: result.finalUrl || url,
    });
  }

  return result;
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
    console.warn("[Whapi] Could not download external image:", err?.response?.status || err.message);
    return null;
  }
}

function detectVideoUrl(urls: string[]): { videoUrl?: string; aspectRatio?: "horizontal" | "vertical" } {
  for (const url of urls) {
    const lower = url.toLowerCase();
    const isYouTube =
      lower.includes("youtube.com/watch") ||
      lower.includes("youtu.be/") ||
      lower.includes("youtube.com/shorts/") ||
      lower.includes("youtube.com/live/");
    const isFacebookVideo = isFacebookVideoUrl(url);
    if (isYouTube || isFacebookVideo) {
      const isVertical =
        lower.includes("/shorts/") || lower.includes("/reel/") || lower.includes("/reels/");
      return { videoUrl: url, aspectRatio: isVertical ? "vertical" : "horizontal" };
    }
  }
  return {};
}

async function isWhatsAppMessageDuplicate(messageId: string): Promise<boolean> {
  try {
    const res = await axios.post(
      `${FIRESTORE_BASE_URL}:runQuery`,
      {
        structuredQuery: {
          from: [{ collectionId: "articles" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "whatsappMessageId" },
              op: "EQUAL",
              value: { stringValue: messageId },
            },
          },
          limit: 1,
        },
      },
      { timeout: 5000 }
    );
    return Array.isArray(res.data) && Boolean(res.data[0]?.document);
  } catch (err: any) {
    console.warn("[Whapi] Could not verify duplicate messageId:", err.message);
    return false;
  }
}

async function fetchSiteCategories(): Promise<string[]> {
  try {
    const res = await axios.get(`${FIRESTORE_BASE_URL}/categories?pageSize=100`, {
      timeout: 5000,
    });
    const docs = res.data?.documents;
    if (Array.isArray(docs) && docs.length > 0) {
      const names = docs
        .map((d: any) => d?.fields?.name?.stringValue?.trim())
        .filter((n: string | undefined): n is string => Boolean(n));
      if (names.length > 0) {
        const filtered = names.filter(
          (n) => n.toLowerCase() !== "facebook" && n.toLowerCase() !== "videos"
        );
        return filtered.length > 0 ? filtered : names;
      }
    }
  } catch (err: any) {
    console.warn("[Whapi] Could not load categories from Firestore:", err.message);
  }
  return FALLBACK_CATEGORIES;
}

function formatUpstreamError(err: any): string {
  const status = err?.response?.status;
  const apiMsg = err?.response?.data?.error?.message || "";
  if (status === 429 || String(apiMsg).toLowerCase().includes("quota exceeded")) {
    return "Cuota diaria de Firebase Firestore excedida (HTTP 429 RESOURCE_EXHAUSTED). Espera el reinicio diario o cambia Firebase al plan Blaze.";
  }
  return String(apiMsg || err?.message || "Error interno").slice(0, 180);
}

async function getImgbbApiKey(): Promise<string> {
  const envKey = (process.env.IMGBB_API_KEY || process.env.VITE_IMGBB_API_KEY || "").trim();
  if (envKey) return envKey;

  try {
    const res = await axios.get(`${FIRESTORE_BASE_URL}/config/site`, { timeout: 5000 });
    const siteKey = res.data?.fields?.imgbbApiKey?.stringValue?.trim();
    if (siteKey) return siteKey;
  } catch (err: any) {
    console.warn("[Whapi] Could not read imgbbApiKey from config/site:", err?.response?.status || err.message);
  }
  return "";
}

async function downloadWhapiImage(media: WhapiMediaObject): Promise<Buffer | null> {
  const token = (process.env.WHAPI_API_TOKEN || "").trim();

  if (media.id && token) {
    try {
      const res = await axios.get(`${WHAPI_BASE_URL}/media/${encodeURIComponent(media.id)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: media.mime_type || "*/*",
        },
        responseType: "arraybuffer",
        timeout: 15000,
        maxContentLength: 20 * 1024 * 1024,
      });
      if (res.data) {
        return Buffer.from(res.data);
      }
    } catch (err: any) {
      console.warn("[Whapi] Media download via /media/:id failed:", err?.response?.status || err.message);
    }
  }

  if (media.link) {
    try {
      const res = await axios.get(media.link, {
        responseType: "arraybuffer",
        timeout: 15000,
        maxContentLength: 20 * 1024 * 1024,
      });
      if (res.data) {
        return Buffer.from(res.data);
      }
    } catch (err: any) {
      console.warn("[Whapi] Media download via image.link failed:", err?.response?.status || err.message);
    }
  }

  return null;
}

async function uploadImageToImgBB(
  imageBuffer: Buffer,
  nameHint: string
): Promise<{ url?: string; error?: string }> {
  const apiKey = await getImgbbApiKey();
  if (!apiKey) {
    return { error: "IMGBB_API_KEY no configurada" };
  }

  try {
    const form = new URLSearchParams();
    form.append("image", imageBuffer.toString("base64"));
    const safeName = nameHint.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "whatsapp";
    form.append("name", `wa-${safeName}-${Date.now()}`);

    const res = await axios.post(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
      form.toString(),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 20000,
      }
    );

    const uploadedUrl = res.data?.data?.url;
    if (res.data?.success && uploadedUrl) {
      return { url: uploadedUrl };
    }
    return { error: res.data?.error?.message || "Respuesta inválida de ImgBB" };
  } catch (err: any) {
    return {
      error: err?.response?.data?.error?.message || err.message || "Error subiendo imagen a ImgBB",
    };
  }
}

function buildFallbackArticle(rawText: string, availableCategories: string[]): FormattedArticle {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const firstLine = (lines[0] || "Nota de Zapotlán Gráfico").replace(/^#+\s*/, "").replace(/\*/g, "").trim();
  const title = firstLine.length > 110 ? `${firstLine.slice(0, 107).trim()}...` : firstLine;
  const bodyLines = lines.length > 1 ? lines.slice(1).join("\n\n") : rawText.trim();
  const plainSummary = bodyLines.replace(/\s+/g, " ").trim();
  const summary =
    plainSummary.length > 160 ? `${plainSummary.slice(0, 157).trim()}...` : plainSummary || title;
  const defaultCategory = availableCategories.includes("General")
    ? "General"
    : availableCategories[0] || "General";
  const detectedVideo = detectVideoUrl(extractUrls(rawText));

  return {
    title,
    summary,
    content: bodyLines || rawText.trim(),
    categories: [defaultCategory],
    subcategories: [],
    tags: ["Zapotlán Gráfico"],
    metaDescription: summary.slice(0, 155),
    videoUrl: detectedVideo.videoUrl,
    videoAspectRatio: detectedVideo.aspectRatio,
    usedAi: false,
  };
}

async function formatWithGemini(
  rawText: string,
  availableCategories: string[],
  linkContext?: string
): Promise<FormattedArticle> {
  const fallback = buildFallbackArticle(rawText, availableCategories);
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    console.warn("[Whapi] GEMINI_API_KEY not set, using deterministic formatting.");
    return fallback;
  }

  try {
    const { GoogleGenAI, Type } = await import("@google/genai");
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const categoryListStr = availableCategories.join(", ");
    const prompt = `Eres editor jefe del medio digital "Zapotlán Gráfico" (Ciudad Guzmán / Zapotlán el Grande, Jalisco).
Convierte el siguiente mensaje enviado por WhatsApp por un miembro de la redacción en una nota periodística lista para publicar.

REGLAS ESTRICTAS:
- Responde siempre en español natural y periodístico.
- NO inventes datos, fechas, nombres, cifras ni declaraciones que no estén en el texto original.
- Conserva todos los hechos, citas textuales y enlaces relevantes del mensaje.
- Redacta "content" en Markdown limpio con párrafos bien separados (puedes usar subtítulos ## si la nota es larga y negritas moderadas).
- Para "categories", elige 1 o máximo 2 categorías ÚNICAMENTE de esta lista exacta: [${categoryListStr}]. Si ninguna encaja claramente, usa ["General"].
- Para "tags", incluye entre 3 y 6 etiquetas cortas sin el símbolo #.
- Para "metaDescription", escribe una descripción SEO de máximo 155 caracteres.
- Si detectas un enlace de video de YouTube o Facebook (watch/videos/reel/shorts/fb.watch), ponlo en "videoUrl".

Mensaje original de WhatsApp:
"""
${rawText}
"""
${linkContext ? `\nContexto del enlace detectado:\n${linkContext}\n` : ""}`;

    const result = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: "Titular periodístico claro y atractivo." },
            content: {
              type: Type.STRING,
              description: "Cuerpo completo de la nota en Markdown, fiel al mensaje original.",
            },
            summary: { type: Type.STRING, description: "Resumen ejecutivo de 1 o 2 oraciones." },
            categories: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "1 o 2 categorías seleccionadas exactamente de la lista provista.",
            },
            subcategories: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Subcategorías opcionales relevantes.",
            },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Etiquetas relevantes sin el símbolo #.",
            },
            metaDescription: {
              type: Type.STRING,
              description: "Descripción SEO de máximo 155 caracteres.",
            },
            videoUrl: {
              type: Type.STRING,
              description: "URL de video de YouTube o Facebook si existe en el mensaje.",
            },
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

    const detectedVideo = detectVideoUrl(extractUrls(rawText));
    const candidateVideoUrl =
      detectedVideo.videoUrl || (typeof parsed.videoUrl === "string" ? parsed.videoUrl.trim() : "");
    const videoInfo = candidateVideoUrl ? detectVideoUrl([candidateVideoUrl]) : {};

    const title = (typeof parsed.title === "string" && parsed.title.trim()) || fallback.title;
    const content = (typeof parsed.content === "string" && parsed.content.trim()) || fallback.content;
    const summary = (typeof parsed.summary === "string" && parsed.summary.trim()) || fallback.summary;
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags
          .map((t: any) => String(t || "").replace(/^#+/, "").trim())
          .filter(Boolean)
          .slice(0, 6)
      : fallback.tags;
    const subcategories = Array.isArray(parsed.subcategories)
      ? parsed.subcategories
          .map((s: any) => String(s || "").trim())
          .filter(Boolean)
          .slice(0, 3)
      : [];
    const metaDescription = (
      (typeof parsed.metaDescription === "string" && parsed.metaDescription.trim()) ||
      summary
    ).slice(0, 155);

    return {
      title,
      content,
      summary,
      categories: validCategories.length > 0 ? validCategories : fallback.categories,
      subcategories,
      tags: tags.length > 0 ? tags : fallback.tags,
      metaDescription,
      videoUrl: videoInfo.videoUrl || undefined,
      videoAspectRatio: videoInfo.aspectRatio || undefined,
      usedAi: true,
    };
  } catch (err: any) {
    console.warn("[Whapi] Gemini formatting failed, falling back to plain text:", err.message);
    return fallback;
  }
}

function toFirestoreStringArray(items: string[]) {
  return {
    arrayValue: {
      values: items.map((item) => ({ stringValue: item })),
    },
  };
}

async function fetchChatMessages(chatId: string, count = 40): Promise<WhapiMessage[]> {
  const token = (process.env.WHAPI_API_TOKEN || "").trim();
  if (!token || !chatId) return [];
  try {
    const res = await axios.get(
      `${WHAPI_BASE_URL}/messages/list/${encodeURIComponent(chatId)}?count=${count}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        timeout: 10000,
      }
    );
    return Array.isArray(res.data?.messages) ? res.data.messages : [];
  } catch (err: any) {
    console.warn("[Whapi] Could not list chat messages for album:", err?.response?.status || err.message);
    return [];
  }
}

/**
 * Waits briefly until all album images arrive in Whapi's message list,
 * preferring the higher-resolution `hd_image` variant when present,
 * and placing the captioned (lead) image first as the article cover.
 */
async function collectAlbumImages(
  chatId: string,
  albumId: string,
  leadMsg: WhapiMessage
): Promise<WhapiMediaObject[]> {
  const buildFromList = (allMsgs: WhapiMessage[]): { images: WhapiMediaObject[]; expected: number } => {
    const albumParent = allMsgs.find((m) => m.id === albumId && m.type === "album");
    const expected = albumParent?.album?.expectedImageCount || 0;

    // Map original photo id -> higher-res hd_image object when WhatsApp sent an HD variant.
    const hdByTarget = new Map<string, WhapiMediaObject>();
    for (const m of allMsgs) {
      if (m.association?.type === "hd_image" && m.association.target && m.image) {
        hdByTarget.set(m.association.target, m.image);
      }
    }

    const mediaMsgs = allMsgs
      .filter(
        (m) =>
          m.type === "image" &&
          m.image &&
          m.association?.type === "media_album" &&
          m.association.target === albumId
      )
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

    // Ensure the lead message is always included even if Whapi lags indexing it.
    if (leadMsg.id && leadMsg.image && !mediaMsgs.some((m) => m.id === leadMsg.id)) {
      mediaMsgs.unshift(leadMsg);
    }

    // Put the lead (captioned) image first as cover, then the rest in order.
    const ordered = [
      ...mediaMsgs.filter((m) => m.id === leadMsg.id),
      ...mediaMsgs.filter((m) => m.id !== leadMsg.id),
    ].slice(0, MAX_ALBUM_IMAGES);

    const seenIds = new Set<string>();
    const images: WhapiMediaObject[] = [];
    for (const m of ordered) {
      if (!m.id || seenIds.has(m.id)) continue;
      seenIds.add(m.id);
      const preferred = hdByTarget.get(m.id) || m.image;
      if (preferred) images.push(preferred);
    }

    return { images, expected };
  };

  let best: WhapiMediaObject[] = leadMsg.image ? [leadMsg.image] : [];
  let lastCount = 0;
  let stablePolls = 0;

  for (let attempt = 0; attempt < ALBUM_MAX_POLLS; attempt++) {
    const allMsgs = await fetchChatMessages(chatId, 40);
    if (allMsgs.length === 0) break;

    const { images, expected } = buildFromList(allMsgs);
    if (images.length >= best.length) {
      best = images;
    }

    if (expected > 0 && best.length >= Math.min(expected, MAX_ALBUM_IMAGES)) {
      // Wait one brief beat if HD upgrades might still be arriving? Actually if we already have all expected photos, proceed right away.
      break;
    }

    if (attempt > 0 && best.length === lastCount && best.length > 1) {
      stablePolls++;
      if (stablePolls >= 2) break;
    } else {
      stablePolls = 0;
    }
    lastCount = best.length;

    if (attempt < ALBUM_MAX_POLLS - 1) {
      await sleep(ALBUM_POLL_INTERVAL_MS);
    }
  }

  return best;
}

async function saveArticleToFirestore(params: {
  article: FormattedArticle;
  slug: string;
  imageUrl: string;
  imageUrls: string[];
  author: string;
  createdAtIso: string;
  whatsappMessageId: string;
  whatsappChatId: string;
  whatsappSender: string;
  documentId?: string;
}): Promise<{ created: boolean; data?: any }> {
  const {
    article,
    slug,
    imageUrl,
    imageUrls,
    author,
    createdAtIso,
    whatsappMessageId,
    whatsappChatId,
    whatsappSender,
    documentId,
  } = params;

  const extraImages = imageUrls.slice(1);
  const contentWithGallery =
    extraImages.length > 0
      ? `${article.content.trim()}\n\n## Galería\n\n${extraImages
          .map((url, idx) => `![Imagen ${idx + 2} de ${article.title}](${url})`)
          .join("\n\n")}`
      : article.content;

  const fields: Record<string, any> = {
    title: { stringValue: article.title },
    summary: { stringValue: article.summary },
    content: { stringValue: contentWithGallery },
    categories: toFirestoreStringArray(article.categories),
    subcategories: toFirestoreStringArray(article.subcategories),
    tags: toFirestoreStringArray(article.tags),
    author: { stringValue: author },
    createdAt: { timestampValue: createdAtIso },
    views: { integerValue: "0" },
    interactions: { integerValue: "0" },
    slug: { stringValue: slug },
    imageUrl: { stringValue: imageUrl || "" },
    metaDescription: { stringValue: article.metaDescription },
    ogTitle: { stringValue: article.title },
    ogDescription: { stringValue: article.metaDescription },
    ogImage: { stringValue: imageUrl || "" },
    whatsappMessageId: { stringValue: whatsappMessageId },
    whatsappChatId: { stringValue: whatsappChatId },
    whatsappSender: { stringValue: whatsappSender },
  };

  if (imageUrls.length > 0) {
    fields.imageUrls = toFirestoreStringArray(imageUrls);
  }

  if (article.videoUrl) {
    fields.videoUrl = { stringValue: article.videoUrl };
    fields.videoAspectRatio = { stringValue: article.videoAspectRatio || "horizontal" };
  }

  const targetUrl = documentId
    ? `${FIRESTORE_BASE_URL}/articles?documentId=${encodeURIComponent(documentId)}`
    : `${FIRESTORE_BASE_URL}/articles`;

  try {
    const res = await axios.post(targetUrl, { fields }, { timeout: 10000 });
    return { created: true, data: res.data };
  } catch (err: any) {
    // Atomic deduplication: if another concurrent webhook already created this documentId, treat as duplicate.
    if (documentId && err?.response?.status === 409) {
      return { created: false };
    }
    throw err;
  }
}

async function sendWhapiReply(to: string, body: string): Promise<boolean> {
  const token = (process.env.WHAPI_API_TOKEN || "").trim();
  if (!token || !to) {
    return false;
  }

  try {
    await axios.post(
      `${WHAPI_BASE_URL}/messages/text`,
      {
        to,
        body,
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        timeout: 10000,
      }
    );
    return true;
  } catch (err: any) {
    console.warn("[Whapi] Failed to send reply message:", err?.response?.data || err.message);
    return false;
  }
}

function extractMessageContent(msg: WhapiMessage): {
  rawText: string;
  linkUrl?: string;
  previewTitle?: string;
  previewDescription?: string;
  linkContext?: string;
  image?: WhapiMediaObject;
  unsupportedReason?: string;
} {
  const type = (msg.type || "").toLowerCase();

  if (type === "text") {
    const body = (msg.text?.body || "").trim();
    const preview = msg.text?.preview;
    const linkUrl = preview?.canonical_url || preview?.matched_text || extractUrls(body)[0];
    const previewTitle = (preview?.title || "").trim();
    const previewDescription = (preview?.body || "").trim();
    const linkContext =
      linkUrl || previewTitle
        ? `Título: ${previewTitle}\nURL: ${linkUrl || ""}\nResumen: ${previewDescription}`.trim()
        : undefined;
    return { rawText: body, linkUrl, previewTitle, previewDescription, linkContext };
  }

  if (type === "link_preview") {
    const lp = msg.link_preview;
    const body = (lp?.body || lp?.title || lp?.url || "").trim();
    const linkUrl = (lp?.url || extractUrls(body)[0] || "").trim() || undefined;
    const previewTitle = (lp?.title || "").trim();
    const previewDescription = (lp?.description || "").trim();
    const linkContext = lp
      ? `Título: ${previewTitle}\nURL: ${linkUrl || ""}\nResumen: ${previewDescription}`.trim()
      : undefined;
    return { rawText: body, linkUrl, previewTitle, previewDescription, linkContext };
  }

  if (type === "image") {
    const caption = (msg.image?.caption || "").trim();
    return { rawText: caption, image: msg.image };
  }

  if (type === "video") {
    const caption = (msg.video?.caption || "").trim();
    if (caption.length >= 5) {
      return { rawText: caption };
    }
    return {
      rawText: "",
      unsupportedReason:
        "Para publicar un video, envía el texto de la nota junto con el enlace de YouTube o Facebook (o añade una descripción al video).",
    };
  }

  if (type === "audio" || type === "voice" || type === "document") {
    return {
      rawText: "",
      unsupportedReason:
        "Por ahora solo puedo publicar mensajes de texto, enlaces o imágenes con pie de foto.",
    };
  }

  return { rawText: "" };
}

async function processSingleMessage(msg: WhapiMessage): Promise<ProcessResult> {
  const messageId = String(msg.id || "").trim();
  const chatId = String(msg.chat_id || "").trim();
  const msgType = (msg.type || "").toLowerCase();

  if (!messageId || !chatId) {
    return { messageId: messageId || "unknown", status: "ignored", reason: "Missing id or chat_id" };
  }

  if (msg.from_me) {
    return { messageId, status: "ignored", reason: "Outbound message (from_me)" };
  }

  if (IGNORED_MESSAGE_TYPES.has(msgType) || msgType === "album") {
    return { messageId, status: "ignored", reason: `Ignored message type: ${msgType}` };
  }

  // WhatsApp sends a separate `hd_image` message for every HD photo (duplicate of the original photo/caption).
  if (msg.association?.type === "hd_image") {
    return { messageId, status: "ignored", reason: "Ignored duplicate hd_image association" };
  }

  const authCheck = isAuthorizedMessage(msg);
  if (!authCheck.allowed) {
    console.log(`[Whapi] Ignoring unauthorized message ${messageId} from ${msg.from || chatId}: ${authCheck.reason}`);
    return { messageId, status: "unauthorized", reason: authCheck.reason };
  }

  const isAlbumMember = msg.association?.type === "media_album" && Boolean(msg.association.target);
  const albumId = isAlbumMember ? String(msg.association!.target) : "";
  const dedupKey = albumId || messageId;

  const isDup = await isWhatsAppMessageDuplicate(dedupKey);
  if (isDup) {
    return { messageId, status: "duplicate", reason: "Already published" };
  }

  const extracted = extractMessageContent(msg);
  if (extracted.unsupportedReason) {
    await sendWhapiReply(chatId, `⚠️ ${extracted.unsupportedReason}`);
    return { messageId, status: "ignored", reason: extracted.unsupportedReason };
  }

  if (!extracted.rawText || extracted.rawText.trim().length < 5) {
    if (extracted.image) {
      // Album sibling photos usually carry no caption; skip silently so we don't spam the chat.
      if (isAlbumMember) {
        return { messageId, status: "ignored", reason: "Album image without caption (handled with lead photo)" };
      }
      await sendWhapiReply(
        chatId,
        "⚠️ Recibí tu imagen sin texto. Por favor reenvía la imagen con el texto o pie de foto en el mismo mensaje para publicarla como artículo."
      );
      return { messageId, status: "ignored", reason: "Image without caption" };
    }
    return { messageId, status: "ignored", reason: "Text too short" };
  }

  try {
    const categories = await fetchSiteCategories();

    const detectedFbUrl =
      !extracted.image
        ? [extracted.linkUrl, ...extractUrls(extracted.rawText)].find(
            (u): u is string => Boolean(u && isFacebookUrl(u))
          )
        : undefined;

    let mediaItems: WhapiMediaObject[] = [];
    let scrapedFb: ScrapedFacebookPost | null = null;
    let textForArticle = extracted.rawText;
    let contextForArticle = extracted.linkContext;

    if (detectedFbUrl) {
      scrapedFb = await scrapeFacebookPost(detectedFbUrl);
      const userNote = extracted.rawText.replace(detectedFbUrl, "").trim();
      const previewTitleClean = cleanFacebookTitle(extracted.previewTitle || "");
      const previewDescClean = isGenericFacebookText(extracted.previewDescription || "")
        ? ""
        : (extracted.previewDescription || "").trim();

      const resolvedTitle = scrapedFb.title || previewTitleClean;
      const resolvedDesc = scrapedFb.description || previewDescClean;

      if (!resolvedTitle && !resolvedDesc && userNote.length < 5 && !scrapedFb.isVideo) {
        await sendWhapiReply(
          chatId,
          "⚠️ Facebook bloqueó el acceso automático a ese enlace y no incluiste texto. Por favor reenvía el enlace junto con la descripción de la publicación."
        );
        return { messageId, status: "ignored", reason: "Facebook link blocked without text" };
      }

      const parts: string[] = [];
      if (resolvedTitle) parts.push(resolvedTitle);
      if (resolvedDesc && resolvedDesc !== resolvedTitle) parts.push(resolvedDesc);
      if (userNote && !parts.some((p) => p.includes(userNote))) parts.push(userNote);
      textForArticle = parts.join("\n\n").trim() || "Publicación compartida desde Facebook";
      contextForArticle = [
        `URL de Facebook: ${detectedFbUrl}`,
        resolvedTitle ? `Título OG: ${resolvedTitle}` : "",
        resolvedDesc ? `Descripción OG: ${resolvedDesc}` : "",
        userNote ? `Nota del editor: ${userNote}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    } else if (extracted.image) {
      if (isAlbumMember && albumId) {
        mediaItems = await collectAlbumImages(chatId, albumId, msg);
      } else {
        mediaItems = [extracted.image];
      }
    }

    const imageUrls: string[] = [];
    let uploadedToImgbbCount = 0;
    let imgbbErrorSample = "";
    let downloadFailedCount = 0;

    let downloadedFbImageDims: { width: number; height: number } | null = null;
    if (detectedFbUrl && scrapedFb?.imageUrl) {
      const fbImgBuffer = await downloadExternalImage(scrapedFb.imageUrl);
      if (fbImgBuffer) {
        downloadedFbImageDims = getImageDimensions(fbImgBuffer);
        const uploadResult = await uploadImageToImgBB(fbImgBuffer, `${dedupKey}-fb`);
        if (uploadResult.url) {
          imageUrls.push(uploadResult.url);
          uploadedToImgbbCount++;
        } else {
          imgbbErrorSample = uploadResult.error || "";
          imageUrls.push(scrapedFb.imageUrl);
        }
      } else {
        imageUrls.push(scrapedFb.imageUrl);
      }
    } else if (mediaItems.length > 0) {
      const uploadResults = await Promise.allSettled(
        mediaItems.map(async (media, idx) => {
          const imageBuffer = await downloadWhapiImage(media);
          if (!imageBuffer) {
            return { ok: false as const, downloaded: false as const, fallbackLink: media.link };
          }
          const uploadResult = await uploadImageToImgBB(imageBuffer, `${dedupKey}-${idx + 1}`);
          if (uploadResult.url) {
            return { ok: true as const, url: uploadResult.url };
          }
          return {
            ok: false as const,
            downloaded: true as const,
            error: uploadResult.error,
            fallbackLink: media.link,
          };
        })
      );

      for (const r of uploadResults) {
        if (r.status === "fulfilled") {
          if (r.value.ok) {
            imageUrls.push(r.value.url);
            uploadedToImgbbCount++;
          } else {
            if (!r.value.downloaded) {
              downloadFailedCount++;
            } else if (r.value.error && !imgbbErrorSample) {
              imgbbErrorSample = r.value.error;
            }
            if (r.value.fallbackLink) {
              imageUrls.push(r.value.fallbackLink);
            }
          }
        } else {
          downloadFailedCount++;
        }
      }
    }

    const imageUrl = imageUrls[0] || "";
    const imageUploaded = uploadedToImgbbCount > 0;
    let imageNote = "";
    if (imgbbErrorSample) {
      imageNote = `\n⚠️ Algunas imágenes no se subieron a ImgBB (${imgbbErrorSample}).`;
    } else if (downloadFailedCount > 0) {
      imageNote = `\n⚠️ No se pudieron descargar ${downloadFailedCount} imagen(es) de Whapi (verifica WHAPI_API_TOKEN).`;
    }

    const formatted = await formatWithGemini(textForArticle, categories, contextForArticle);
    if (detectedFbUrl && scrapedFb) {
      if (scrapedFb.isVideo) {
        formatted.videoUrl = scrapedFb.finalUrl || detectedFbUrl;
        formatted.videoAspectRatio = resolveVideoAspectRatio({
          videoDims: scrapedFb.metaVideoDims,
          imageDims: downloadedFbImageDims || scrapedFb.metaImageDims,
          url: scrapedFb.finalUrl || detectedFbUrl,
        });
      }
      if (!formatted.content.includes(detectedFbUrl)) {
        formatted.content = `${formatted.content.trim()}\n\n---\n[Ver publicación original en Facebook](${detectedFbUrl})`;
      }
    }
    const slug = generateWhatsAppSlug(formatted.title, dedupKey);
    const defaultAuthor = (process.env.WHAPI_DEFAULT_AUTHOR || "").trim();
    const author = defaultAuthor || (msg.from_name?.trim() || "Redacción - Zapotlán Gráfico");
    const createdAtIso =
      typeof msg.timestamp === "number" && msg.timestamp > 0
        ? new Date(msg.timestamp * 1000).toISOString()
        : new Date().toISOString();

    const saved = await saveArticleToFirestore({
      article: formatted,
      slug,
      imageUrl,
      imageUrls,
      author,
      createdAtIso,
      whatsappMessageId: dedupKey,
      whatsappChatId: chatId,
      whatsappSender: normalizePhone(msg.from || chatId) || msg.from || "",
      documentId: makeFirestoreDocId(dedupKey),
    });

    if (!saved.created) {
      return { messageId, status: "duplicate", reason: "Already published" };
    }

    const articleUrl = `${getSiteUrl()}/nota/${slug}`;
    const aiNote = formatted.usedAi
      ? ""
      : "\nℹ️ Se publicó sin formato IA (verifica GEMINI_API_KEY).";
    const totalMedia = detectedFbUrl && scrapedFb?.imageUrl ? 1 : mediaItems.length;
    const imageStatus =
      totalMedia === 0
        ? "Sin imagen"
        : totalMedia === 1
          ? imageUploaded
            ? "Subida a ImgBB"
            : detectedFbUrl && scrapedFb?.imageUrl
              ? "Imagen OG de Facebook"
              : "Pendiente / sin subir"
          : `${uploadedToImgbbCount}/${totalMedia} subidas a ImgBB`;

    const replyLines = [
      "✅ *Artículo publicado en Zapotlán Gráfico*",
      "",
      `📰 *${formatted.title}*`,
      `🏷️ Categoría: ${formatted.categories.join(", ")}`,
      ...(detectedFbUrl ? ["📘 Origen: Importador de Facebook"] : []),
      `🖼️ ${totalMedia > 1 ? "Imágenes" : "Imagen"}: ${imageStatus}`,
      `🔗 ${articleUrl}`,
    ];
    if (aiNote) replyLines.push(aiNote.trim());
    if (imageNote) replyLines.push(imageNote.trim());

    await sendWhapiReply(chatId, replyLines.join("\n"));

    console.log(`[Whapi] Published article "${formatted.title}" (${slug}) with ${imageUrls.length} image(s) from ${chatId}`);
    return {
      messageId,
      status: "published",
      articleUrl,
      slug,
      imageUploaded,
      imagesCount: imageUrls.length,
    };
  } catch (err: any) {
    const friendlyError = formatUpstreamError(err);
    console.error(`[Whapi] Error publishing message ${messageId}:`, err?.response?.data || err.message);
    await sendWhapiReply(
      chatId,
      `❌ *No se pudo publicar el artículo*\nDetalle: ${friendlyError}`
    );
    return {
      messageId,
      status: "error",
      reason: friendlyError,
    };
  }
}

function parseBody(rawBody: any): WhapiWebhookPayload {
  if (!rawBody) return {};
  if (typeof rawBody === "string") {
    try {
      return JSON.parse(rawBody) as WhapiWebhookPayload;
    } catch {
      return {};
    }
  }
  return rawBody as WhapiWebhookPayload;
}

export default async function handler(req: any, res: any) {
  if (req.method === "GET") {
    try {
      const { allowedPhones, allowedChats } = getAllowlistConfig();
      const imgbbKey = await getImgbbApiKey();
      return res.status(200).json({
        status: "online",
        message: "Endpoint receptor de Webhooks de Whapi.cloud activo.",
        configured: {
          whapiToken: Boolean((process.env.WHAPI_API_TOKEN || "").trim()),
          webhookSecret: Boolean((process.env.WHAPI_WEBHOOK_SECRET || "").trim()),
          allowlist: allowedPhones.length > 0 || allowedChats.length > 0,
          allowedPhonesCount: allowedPhones.length,
          allowedChatsCount: allowedChats.length,
          gemini: Boolean((process.env.GEMINI_API_KEY || "").trim()),
          imgbb: Boolean(imgbbKey),
        },
      });
    } catch (err: any) {
      console.error("[Whapi] Status endpoint error:", err.message);
      return res.status(500).json({ status: "error", message: err.message });
    }
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!verifyWebhookSecret(req)) {
    console.warn("[Whapi] Rejected webhook request with invalid secret.");
    return res.status(401).json({ error: "Unauthorized: invalid webhook secret" });
  }

  try {
    const body = parseBody(req.body);

    if (body.event?.type && body.event.type !== "messages") {
      return res.status(200).json({
        success: true,
        ignored: true,
        reason: `Ignored event type: ${body.event.type}`,
      });
    }
    if (body.event?.event && body.event.event !== "post") {
      return res.status(200).json({
        success: true,
        ignored: true,
        reason: `Ignored event action: ${body.event.event}`,
      });
    }

    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length === 0) {
      return res.status(200).json({
        success: true,
        processedCount: 0,
        results: [],
        message: "No messages found in webhook payload",
      });
    }

    const results: ProcessResult[] = [];
    for (const msg of messages) {
      const result = await processSingleMessage(msg);
      results.push(result);
    }

    const publishedCount = results.filter((r) => r.status === "published").length;
    return res.status(200).json({
      success: true,
      processedCount: results.length,
      publishedCount,
      results,
    });
  } catch (err: any) {
    console.error("[Whapi] Webhook handler error:", err.message);
    return res.status(500).json({
      error: "Failed to process Whapi webhook",
      details: err.message,
    });
  }
}
