import axios from "axios";
import * as cheerio from "cheerio";

const FIRESTORE_PROJECT_ID = "zapotlan-grafico-web";
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents`;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

interface CandidateFrame {
  url: string;
  label: string;
  source: "youtube" | "facebook-graph" | "facebook-og";
  isPreferred?: boolean;
}

function setCorsHeaders(res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function parseBody(rawBody: any): any {
  if (!rawBody) return {};
  if (typeof rawBody === "string") {
    try {
      return JSON.parse(rawBody);
    } catch {
      return {};
    }
  }
  return rawBody;
}

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function extractYouTubeId(input?: string): string | null {
  const raw = String(input || "").trim();
  if (!raw) return null;
  if (/^[\w-]{11}$/.test(raw)) return raw;
  const match = raw.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|live\/|shorts\/))([\w-]{11})/
  );
  return match ? match[1] : null;
}

function extractFacebookVideoId(url?: string): string | null {
  const raw = String(url || "").trim();
  if (!raw) return null;
  const patterns = [
    /\/videos\/(?:[^/]+\/)?(\d{6,})/,
    /\/reels?\/(\d{6,})/,
    /[?&]v=(\d{6,})/,
    /[?&]video_id=(\d{6,})/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m) return m[1];
  }
  return null;
}

function isFacebookUrl(url?: string): boolean {
  const lower = String(url || "").toLowerCase();
  return lower.includes("facebook.com") || lower.includes("fb.watch") || lower.includes("fb.me");
}

async function getSiteConfigValue(field: string): Promise<string> {
  try {
    const res = await axios.get(`${FIRESTORE_BASE_URL}/config/site`, { timeout: 5000 });
    return String(res.data?.fields?.[field]?.stringValue || "").trim();
  } catch {
    return "";
  }
}

async function getImgbbApiKey(): Promise<string> {
  const envKey = (process.env.IMGBB_API_KEY || process.env.VITE_IMGBB_API_KEY || "").trim();
  if (envKey) return envKey;
  return getSiteConfigValue("imgbbApiKey");
}

async function getFacebookPageToken(): Promise<string> {
  const envKey = (process.env.FB_PAGE_ACCESS_TOKEN || process.env.FACEBOOK_PAGE_ACCESS_TOKEN || "").trim();
  if (envKey) return envKey;
  return getSiteConfigValue("facebookPageAccessToken");
}

async function fetchImageBuffer(url: string, timeoutMs = 10000): Promise<{ buf: Buffer; mime: string } | null> {
  if (!isSafeExternalHttpsUrl(url)) return null;
  try {
    const res = await axios.get(url, {
      headers: {
        "User-Agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
        Accept: "image/*,*/*;q=0.8",
      },
      responseType: "arraybuffer",
      timeout: timeoutMs,
      maxContentLength: MAX_UPLOAD_BYTES,
    });
    const buf = Buffer.from(res.data);
    if (buf.length < 2500) return null;
    const mime = String(res.headers?.["content-type"] || "image/jpeg").split(";")[0].trim();
    if (!mime.startsWith("image/")) return null;
    return { buf, mime };
  } catch {
    return null;
  }
}

async function uploadBufferToImgBB(
  buffer: Buffer,
  nameHint: string
): Promise<{ url?: string; error?: string }> {
  const apiKey = await getImgbbApiKey();
  if (!apiKey) return { error: "IMGBB_API_KEY no configurada en el servidor ni en Ajustes." };
  if (buffer.length > MAX_UPLOAD_BYTES) return { error: "La imagen excede 10 MB." };
  try {
    const form = new URLSearchParams();
    form.append("image", buffer.toString("base64"));
    const safeName = nameHint.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "portada";
    form.append("name", `cover-${safeName}-${Date.now()}`);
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
    return { error: res.data?.error?.message || "Respuesta inválida de ImgBB." };
  } catch (err: any) {
    return { error: err?.response?.data?.error?.message || err.message || "Error subiendo a ImgBB." };
  }
}

async function pickBestFrameWithGemini(
  candidates: CandidateFrame[],
  title: string
): Promise<{ url?: string; reason?: string; usedAi: boolean }> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || candidates.length === 0) return { usedAi: false };

  const subset = candidates.slice(0, 5);
  const downloaded = await Promise.all(
    subset.map(async (c, index) => {
      const img = await fetchImageBuffer(c.url, 7000);
      return img ? { index, candidate: c, img } : null;
    })
  );
  const valid = downloaded.filter((x): x is NonNullable<typeof x> => Boolean(x));
  if (valid.length === 0) return { usedAi: false };

  try {
    const { GoogleGenAI, Type } = await import("@google/genai");
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const parts: any[] = [
      {
        text: `Eres editor visual de un portal de noticias llamado "Zapotlán Gráfico".
Te muestro ${valid.length} posibles fotogramas de portada para el video titulado: "${title || "Video"}".
Elige el MEJOR fotograma (bestIndex de 0 a ${valid.length - 1}):
- DESCARTA fotogramas negros, muy oscuros, fundidos a negro, borrosos o vacíos.
- PRIORIZA fotogramas con personas visibles, buena iluminación, encuadre claro, acción o movimiento interesante.
- Responde en español en "reason" (máx 15 palabras).`,
      },
    ];

    valid.forEach((v, i) => {
      parts.push({ text: `Opción ${i} (${v.candidate.label}):` });
      parts.push({
        inlineData: {
          mimeType: v.img.mime,
          data: v.img.buf.toString("base64"),
        },
      });
    });

    const result = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: [{ role: "user", parts }],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            bestIndex: { type: Type.INTEGER },
            reason: { type: Type.STRING },
          },
          required: ["bestIndex", "reason"],
        },
      },
    });

    const parsed = JSON.parse(result.text || "{}");
    const idx = Number(parsed.bestIndex);
    if (Number.isInteger(idx) && idx >= 0 && idx < valid.length) {
      return {
        url: valid[idx].candidate.url,
        reason: String(parsed.reason || "Seleccionada por IA (mejor iluminación y presencia visual).").trim(),
        usedAi: true,
      };
    }
  } catch (err: any) {
    console.warn("[thumbnail-analyzer] Gemini vision failed:", err.message);
  }
  return { usedAi: false };
}

async function getYouTubeCandidates(videoId: string): Promise<CandidateFrame[]> {
  const defs: Array<{ url: string; label: string }> = [
    { url: `https://i.ytimg.com/vi/${videoId}/hq1.jpg`, label: "Fotograma 25%" },
    { url: `https://i.ytimg.com/vi/${videoId}/hq2.jpg`, label: "Fotograma 50%" },
    { url: `https://i.ytimg.com/vi/${videoId}/hq3.jpg`, label: "Fotograma 75%" },
    { url: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, label: "Portada HD" },
    { url: `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`, label: "Portada SD" },
    { url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, label: "Portada original" },
  ];

  const checked = await Promise.all(
    defs.map(async (d) => {
      try {
        const res = await axios.head(d.url, { timeout: 5000 });
        const len = Number(res.headers?.["content-length"] || 0);
        // YouTube returns a tiny gray 120x90 placeholder (~1KB) when maxresdefault/sddefault is missing
        if (res.status === 200 && (len === 0 || len > 2500)) {
          return { url: d.url, label: d.label, source: "youtube" as const };
        }
      } catch {
        // ignore missing frame variant
      }
      return null;
    })
  );

  return checked.filter((x): x is NonNullable<typeof x> => Boolean(x));
}

async function getFacebookCandidates(
  videoUrl: string,
  currentImageUrl?: string
): Promise<{ candidates: CandidateFrame[]; needsManualFrame: boolean; message?: string }> {
  let resolvedUrl = videoUrl;
  let fbVideoId = extractFacebookVideoId(videoUrl);
  const candidates: CandidateFrame[] = [];
  const seen = new Set<string>();
  if (currentImageUrl) seen.add(currentImageUrl);

  // Follow short links / fetch HTML so we always have resolved ID + OG fallback tags
  let scrapedHtml = "";
  if (isSafeExternalHttpsUrl(videoUrl)) {
    try {
      const res = await axios.get(videoUrl, {
        headers: {
          "User-Agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
          Accept: "text/html,*/*;q=0.8",
        },
        timeout: 8000,
        maxRedirects: 5,
      });
      resolvedUrl = res?.request?.res?.responseUrl || videoUrl;
      scrapedHtml = typeof res.data === "string" ? res.data : "";
      if (!fbVideoId) {
        fbVideoId = extractFacebookVideoId(resolvedUrl);
      }
    } catch (err: any) {
      console.warn("[thumbnail-analyzer] Facebook scrape failed:", err.message);
    }
  }

  // Try Meta Graph API /{videoId}/thumbnails if Page Access Token is configured
  const fbToken = await getFacebookPageToken();
  if (fbToken && fbVideoId) {
    try {
      const graphRes = await axios.get(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(fbVideoId)}/thumbnails`,
        {
          params: { access_token: fbToken, fields: "uri,width,height,is_preferred" },
          timeout: 8000,
        }
      );
      const rows = Array.isArray(graphRes.data?.data) ? graphRes.data.data : [];
      rows.slice(0, 6).forEach((row: any, idx: number) => {
        const uri = String(row?.uri || "").trim();
        if (uri && !seen.has(uri)) {
          seen.add(uri);
          candidates.push({
            url: uri,
            label: row?.is_preferred ? "Portada sugerida FB" : `Fotograma FB #${idx + 1}`,
            source: "facebook-graph",
            isPreferred: Boolean(row?.is_preferred),
          });
        }
      });
      if (candidates.length > 0) {
        return { candidates, needsManualFrame: false };
      }
    } catch (err: any) {
      console.warn(
        "[thumbnail-analyzer] Facebook Graph thumbnails failed:",
        err?.response?.data?.error?.message || err.message
      );
    }
  }

  // Check alternate OG/Twitter cover tags from scraped HTML
  if (scrapedHtml) {
    const $ = cheerio.load(scrapedHtml);
    const metaImgs = [
      { url: $('meta[property="og:image:secure_url"]').attr("content"), label: "Portada OG segura" },
      { url: $('meta[property="og:image"]').attr("content"), label: "Portada OG actual" },
      { url: $('meta[name="twitter:image"]').attr("content"), label: "Portada Twitter OG" },
    ];
    for (const m of metaImgs) {
      const clean = String(m.url || "").trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        candidates.push({ url: clean, label: m.label, source: "facebook-og" });
      }
    }
  }

  if (candidates.length > 0) {
    return {
      candidates,
      needsManualFrame: true,
      message:
        "Encontré la portada actual de Facebook; si también está oscura, reemplázala aquí mismo con Subir foto, Pegar URL o Sacar frame de video.",
    };
  }

  return {
    candidates: [],
    needsManualFrame: true,
    message:
      "Facebook no expone fotogramas internos sin un Token de Página (Graph API). Reemplázala aquí mismo con Subir foto, Pegar URL o Sacar frame de tu video MP4.",
  };
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = parseBody(req.body);
  const action = String(body?.action || "candidates").trim();

  if (action === "upload") {
    const nameHint = String(body?.name || "portada").trim();
    if (typeof body?.imageBase64 === "string" && body.imageBase64.trim()) {
      const raw = body.imageBase64.includes(";base64,")
        ? body.imageBase64.split(";base64,").pop()!
        : body.imageBase64;
      const buf = Buffer.from(raw, "base64");
      const uploaded = await uploadBufferToImgBB(buf, nameHint);
      if (!uploaded.url) return res.status(400).json({ error: uploaded.error });
      return res.status(200).json({ url: uploaded.url });
    }
    if (typeof body?.imageUrl === "string" && body.imageUrl.trim()) {
      const img = await fetchImageBuffer(body.imageUrl.trim(), 12000);
      if (!img) {
        return res.status(400).json({ error: "No se pudo descargar la imagen proporcionada." });
      }
      const uploaded = await uploadBufferToImgBB(img.buf, nameHint);
      if (!uploaded.url) return res.status(400).json({ error: uploaded.error });
      return res.status(200).json({ url: uploaded.url });
    }
    return res.status(400).json({ error: "Debes enviar imageBase64 o imageUrl." });
  }

  // action === "candidates"
  const videoUrl = String(body?.videoUrl || "").trim();
  const youtubeVideoId = String(body?.youtubeVideoId || "").trim();
  const currentImageUrl = String(body?.currentImageUrl || "").trim();
  const title = String(body?.title || "").trim();
  const useAi = body?.useAi !== false;

  const ytId = extractYouTubeId(youtubeVideoId) || extractYouTubeId(videoUrl);
  if (ytId) {
    const candidates = await getYouTubeCandidates(ytId);
    const aiPick = useAi
      ? await pickBestFrameWithGemini(candidates, title)
      : { usedAi: false };
    return res.status(200).json({
      source: "youtube",
      candidates,
      recommendedUrl: aiPick.url || null,
      reason: aiPick.reason || null,
      usedAi: aiPick.usedAi,
      needsManualFrame: candidates.length === 0,
    });
  }

  if (isFacebookUrl(videoUrl)) {
    const fb = await getFacebookCandidates(videoUrl, currentImageUrl);
    const aiPick =
      useAi && fb.candidates.length >= 2
        ? await pickBestFrameWithGemini(fb.candidates, title)
        : { usedAi: false };
    return res.status(200).json({
      source: "facebook",
      candidates: fb.candidates,
      recommendedUrl: aiPick.url || null,
      reason: aiPick.reason || null,
      usedAi: aiPick.usedAi,
      needsManualFrame: fb.needsManualFrame,
      message: fb.message || null,
    });
  }

  return res.status(200).json({
    source: "other",
    candidates: [],
    recommendedUrl: null,
    reason: null,
    usedAi: false,
    needsManualFrame: true,
    message: "Esta publicación no tiene un video de YouTube ni Facebook con fotogramas automáticos. Puedes subir una imagen manualmente.",
  });
}
