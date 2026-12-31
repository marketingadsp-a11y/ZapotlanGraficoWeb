import express from "express";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import path from "path";
import axios from "axios";
import * as cheerio from "cheerio";
import fs from "fs";
import whapiWebhookHandler from "./api/webhook-whapi";
import mcpHandler from "./api/mcp";
import firebaseQuotaHandler from "./api/firebase-quota";
import thumbnailAnalyzerHandler from "./api/thumbnail-analyzer";
import youtubeChannelHandler from "./api/youtube-channel-videos";

dotenv.config({ path: ".env.local" });
dotenv.config();

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  app.use(express.json({ limit: '100mb' }));
  app.use(express.urlencoded({ limit: '100mb', extended: true }));

  // Ensure uploads directory exists and is served statically
  const uploadsDir = path.join(process.cwd(), 'uploads');
  const audioUploadsDir = path.join(uploadsDir, 'audio');
  if (!fs.existsSync(audioUploadsDir)) {
    fs.mkdirSync(audioUploadsDir, { recursive: true });
  }
  app.use('/uploads', express.static(uploadsDir));

  // Audio Upload endpoint for Magazines / Flipbooks
  app.post("/api/upload-audio", async (req, res) => {
    try {
      const { filename, base64Data } = req.body;
      if (!base64Data) {
        return res.status(400).json({ error: "No audio data provided" });
      }
      const cleanBase64 = base64Data.includes(';base64,') 
        ? base64Data.split(';base64,').pop()! 
        : base64Data;
      const buffer = Buffer.from(cleanBase64, 'base64');
      const safeExt = path.extname(filename || 'audio.mp3').toLowerCase();
      const allowedAudioExts = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.aac', '.webm']);
      if (!allowedAudioExts.has(safeExt)) {
        return res.status(400).json({ error: "Unsupported audio file extension" });
      }
      const safeName = `${Date.now()}-${(filename || 'audio.mp3').replace(/[^a-zA-Z0-9.-]/g, '_')}`;
      const filePath = path.join(audioUploadsDir, safeName);
      fs.writeFileSync(filePath, buffer);
      const audioUrl = `/uploads/audio/${safeName}`;
      res.json({ success: true, url: audioUrl });
    } catch (err: any) {
      console.error("Audio upload error:", err);
      res.status(500).json({ error: "Failed to upload audio", message: err.message });
    }
  });

  // Audio Proxy endpoint for Google Drive (streaming)
  app.get("/api/audio-proxy", async (req, res) => {
    const { id, url } = req.query;
    let driveId = id as string;
    if (!driveId && url) {
      const match = String(url).match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || String(url).match(/[?&]id=([a-zA-Z0-9_-]+)/);
      if (match && match[1]) driveId = match[1];
    }

    if (!driveId || !/^[a-zA-Z0-9_-]{10,120}$/.test(driveId)) {
      return res.status(400).json({ error: "Missing or invalid driveId" });
    }

    const targetUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download`;
    try {
      const headers: Record<string, string> = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      };
      if (req.headers.range) {
        headers["Range"] = req.headers.range as string;
      }

      const driveRes = await axios.get(targetUrl, {
        headers,
        responseType: "stream",
        validateStatus: (s) => s >= 200 && s < 400,
        timeout: 25000,
      });

      res.status(driveRes.status);
      res.setHeader("Content-Type", driveRes.headers["content-type"] || "audio/mpeg");
      res.setHeader("Accept-Ranges", "bytes");
      if (driveRes.headers["content-length"]) res.setHeader("Content-Length", driveRes.headers["content-length"]);
      if (driveRes.headers["content-range"]) res.setHeader("Content-Range", driveRes.headers["content-range"]);
      driveRes.data.pipe(res);
    } catch (err: any) {
      console.error("Error streaming audio from Google Drive:", err?.message);
      if (!res.headersSent) {
        res.status(502).json({ error: "Failed to stream audio", message: err?.message });
      }
    }
  });

  // API Routes
  app.post("/api/import-fb", async (req, res) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: "URL is required" });

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "Configuration Error", message: "GEMINI_API_KEY is not set" });
      }

      let rawData = { imageUrl: "", description: "", title: "Facebook Post" };
      try {
        const headers = {
          'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5',
        };
        
        const scrapeResponse = await axios.get(url, { headers, timeout: 10000 });
        const $ = cheerio.load(scrapeResponse.data);
        
        rawData = {
          imageUrl: $('meta[property="og:image"]').attr('content') || "",
          description: $('meta[property="og:description"]').attr('content') || "",
          title: $('meta[property="og:title"]').attr('content') || $('title').text() || "Facebook Post"
        };
      } catch (scrapeError: any) {
        console.warn("Scraping failed:", scrapeError.message);
      }

      const { GoogleGenAI, Type } = await import("@google/genai");
      const ai = new GoogleGenAI({ 
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });
      
      const aiPrompt = `You are a professional news editor. I will provide you with raw data scraped from a Facebook URL: ${url}.
        Raw Data:
        - Title: ${rawData.title}
        - Description: ${rawData.description}
        Conform strictly to the JSON schema output.`;

      const result = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: aiPrompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: "Un titular profesional para la nota periodística." },
              content: { type: Type.STRING, description: "El contenido o cuerpo completo del artículo." },
              summary: { type: Type.STRING, description: "Un resumen ejecutivo de dos oraciones." },
              categories: { 
                type: Type.ARRAY, 
                items: { type: Type.STRING },
                description: "Lista de categorías sugeridas como Deportes, Comunidad, Cultura, Seguridad, Política." 
              },
              tags: { 
                type: Type.ARRAY, 
                items: { type: Type.STRING },
                description: "Etiquetas o hashtags relevantes sin el símbolo #." 
              },
              imageUrl: { type: Type.STRING, description: "La URL de la imagen principal si está disponible." },
              videoUrl: { type: Type.STRING, description: "La URL del video o reel de de Facebook si el post original es de video." }
            },
            required: ["title", "content", "summary"]
          }
        }
      });

      const parsedResult = JSON.parse(result.text || "{}");
      if (!parsedResult.imageUrl && rawData.imageUrl) parsedResult.imageUrl = rawData.imageUrl;

      // Detect if the URL is a Facebook Video or Reel
      const isFacebookVideoUrl = (urlStr: string): boolean => {
        if (!urlStr) return false;
        const lowerUrl = urlStr.toLowerCase();
        return (
          lowerUrl.includes('facebook.com/watch') ||
          lowerUrl.includes('facebook.com/videos') ||
          lowerUrl.includes('/reel/') ||
          lowerUrl.includes('fb.watch') ||
          lowerUrl.includes('facebook.com/share/v')
        );
      };

      if (isFacebookVideoUrl(url)) {
        parsedResult.videoUrl = url;
      }

      res.json(parsedResult);
    } catch (error: any) {
      res.status(500).json({ error: "Failed to import", message: error.message });
    }
  });

  app.post("/api/format-manual", async (req, res) => {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: "Text is required" });

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "Configuration Error", message: "GEMINI_API_KEY is not set" });
      }

      const { GoogleGenAI, Type } = await import("@google/genai");
      const ai = new GoogleGenAI({ 
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });
      
      const aiPrompt = `Format this Facebook post text into a professional news article JSON: "${text}"`;

      const result = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: aiPrompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: "Un titular profesional para la nota periodística." },
              content: { type: Type.STRING, description: "El contenido o cuerpo completo del artículo." },
              summary: { type: Type.STRING, description: "Un resumen ejecutivo de dos oraciones." },
              categories: { 
                type: Type.ARRAY, 
                items: { type: Type.STRING },
                description: "Lista de categorías sugeridas como Deportes, Comunidad, Cultura, Seguridad, Política." 
              },
              tags: { 
                type: Type.ARRAY, 
                items: { type: Type.STRING },
                description: "Etiquetas o hashtags relevantes sin el símbolo #." 
              },
              imageUrl: { type: Type.STRING, description: "La URL de la imagen principal si está disponible." },
              videoUrl: { type: Type.STRING, description: "La URL del video o reel de de Facebook si se detecta en el texto." }
            },
            required: ["title", "content", "summary"]
          }
        }
      });

      res.json(JSON.parse(result.text || "{}"));
    } catch (error: any) {
      res.status(500).json({ error: "Failed to format", message: error.message });
    }
  });

  // Helpers for Facebook Article Integration
  const generateFacebookSlug = (title: string, postId: string) => {
    const clean = title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const base = clean.slice(0, 60) || 'publicacion-facebook';
    const shortId = (postId || Math.random().toString(36).substring(2, 8)).slice(-6);
    return `${base}-fb-${shortId}`;
  };

  const isFacebookPostDuplicate = async (postId: string) => {
    try {
      const url = `https://firestore.googleapis.com/v1/projects/zapotlan-grafico-web/databases/(default)/documents:runQuery`;
      const query = {
        structuredQuery: {
          from: [{ collectionId: 'articles' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'facebookPostId' },
              op: 'EQUAL',
              value: { stringValue: postId }
            }
          },
          limit: 1
        }
      };
      const res = await axios.post(url, query, { timeout: 4000 });
      if (Array.isArray(res.data) && res.data[0]?.document) {
        return true;
      }
    } catch (err: any) {
      console.warn("Could not check duplicate facebookPostId:", err.message);
    }
    return false;
  };

  const saveFacebookArticleToFirestore = async (article: {
    title: string;
    summary: string;
    content: string;
    imageUrl?: string;
    videoUrl?: string;
    videoAspectRatio?: 'horizontal' | 'vertical';
    slug: string;
    facebookPostId: string;
    createdAt?: string;
  }) => {
    const url = `https://firestore.googleapis.com/v1/projects/zapotlan-grafico-web/databases/(default)/documents/articles`;
    const fields: any = {
      title: { stringValue: article.title },
      summary: { stringValue: article.summary },
      content: { stringValue: article.content },
      categories: {
        arrayValue: {
          values: [{ stringValue: 'Facebook' }]
        }
      },
      subcategories: {
        arrayValue: {
          values: [{ stringValue: 'Publicaciones' }]
        }
      },
      tags: {
        arrayValue: {
          values: [
            { stringValue: 'Facebook' },
            { stringValue: 'Zapotlán Gráfico' },
            { stringValue: 'Comunidad' }
          ]
        }
      },
      author: { stringValue: 'Facebook - Zapotlán Gráfico' },
      createdAt: { timestampValue: article.createdAt || new Date().toISOString() },
      views: { integerValue: '0' },
      interactions: { integerValue: '0' },
      slug: { stringValue: article.slug },
      facebookPostId: { stringValue: article.facebookPostId }
    };

    if (article.imageUrl) fields.imageUrl = { stringValue: article.imageUrl };
    if (article.videoUrl) fields.videoUrl = { stringValue: article.videoUrl };
    if (article.videoAspectRatio) fields.videoAspectRatio = { stringValue: article.videoAspectRatio };

    const res = await axios.post(url, { fields });
    return res.data;
  };

  // Whapi.cloud (WhatsApp -> Articles) Webhook endpoints
  app.get("/api/webhook-whapi", whapiWebhookHandler);
  app.post("/api/webhook-whapi", whapiWebhookHandler);

  // Remote Streamable HTTP MCP Server for AI Agents
  app.all("/api/mcp", mcpHandler);

  // Firebase Firestore daily quota monitoring endpoint (for Admin Dashboard)
  app.get("/api/firebase-quota", firebaseQuotaHandler);

  // Black/dark video cover analyzer & ImgBB uploader (for Admin Articles)
  app.post("/api/thumbnail-analyzer", thumbnailAnalyzerHandler);

  // Facebook Webhook Handshake for Meta for Developers / Zapier / Make
  app.get("/api/webhook-facebook", (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe') {
      console.log("[Facebook Webhook] Verified challenge received from Meta");
      return res.status(200).send(challenge);
    }
    res.json({
      status: "online",
      message: "Endpoint receptor de Webhooks de Facebook activo. Conéctalo desde Meta for Developers, Zapier, Make o RSS.app."
    });
  });

  // Facebook Webhook Receiver: Saves incoming posts into Firestore exclusively under 'Facebook' category
  app.post("/api/webhook-facebook", async (req, res) => {
    try {
      const body = req.body;
      let incomingItems: any[] = [];

      if (body.entry && Array.isArray(body.entry)) {
        // Meta Graph API Webhook format
        for (const entry of body.entry) {
          if (entry.changes && Array.isArray(entry.changes)) {
            for (const change of entry.changes) {
              if (change.field === 'feed' && change.value) {
                const val = change.value;
                if (val.verb === 'add' || !val.verb) {
                  incomingItems.push({
                    id: val.post_id || val.id || `${entry.id}_${Date.now()}`,
                    message: val.message || val.description || '',
                    link: val.link || val.permalink_url || 'https://www.facebook.com/zapotlan.grafico',
                    photos: val.photos || (val.photo ? [val.photo] : []),
                    videoUrl: val.video || (val.item === 'video' ? val.link : '')
                  });
                }
              }
            }
          }
        }
      } else if (body.id || body.message || body.text || body.content) {
        // Direct format (Zapier, Make.com, RSS.app, custom payload)
        incomingItems.push({
          id: String(body.id || body.postId || Date.now()),
          message: body.message || body.text || body.content || body.title || '',
          title: body.title,
          link: body.link || body.url || body.permalink || 'https://www.facebook.com/zapotlan.grafico',
          photos: body.photos || (body.imageUrl || body.image ? [body.imageUrl || body.image] : []),
          videoUrl: body.videoUrl || body.video || '',
          published: body.published || body.created_time
        });
      }

      if (incomingItems.length === 0) {
        return res.json({ success: true, message: "No actionable post items found in payload" });
      }

      let createdCount = 0;
      for (const item of incomingItems) {
        const postId = item.id;
        const isDup = await isFacebookPostDuplicate(postId);
        if (isDup) {
          console.log(`[Facebook Webhook] Post ${postId} already exists in Firestore, skipping.`);
          continue;
        }

        let rawText = (item.message || '').trim();
        let title = item.title;
        if (!title || title.length < 5) {
          const firstLine = rawText.split('\n')[0].replace(/[#*]/g, '').trim();
          title = firstLine.length > 5 && firstLine.length < 120 
            ? firstLine 
            : `Publicación de Facebook: ${firstLine.slice(0, 80) || 'Actualización de Zapotlán Gráfico'}`;
        }

        const slug = generateFacebookSlug(title, postId);
        const summary = rawText.slice(0, 160).replace(/\n/g, ' ') || 'Publicación oficial compartida en Facebook por Zapotlán Gráfico.';
        const imageUrl = item.photos?.[0] || '';
        const permalink = item.link || 'https://www.facebook.com/zapotlan.grafico';

        const content = `${rawText}

---
[Ver publicación original en Facebook](${permalink})`;

        await saveFacebookArticleToFirestore({
          title,
          summary,
          content,
          imageUrl,
          videoUrl: item.videoUrl || (permalink.includes('/reel/') || permalink.includes('/videos/') ? permalink : ''),
          videoAspectRatio: (item.videoUrl?.includes('/reel/') || permalink.includes('/reel/')) ? 'vertical' : 'horizontal',
          slug,
          facebookPostId: postId,
          createdAt: item.published ? new Date(item.published).toISOString() : new Date().toISOString()
        });

        createdCount++;
        console.log(`[Facebook Webhook] Published article from post: ${title} (${postId})`);
      }

      res.json({ success: true, createdCount, processedCount: incomingItems.length });
    } catch (err: any) {
      console.error("[Facebook Webhook Error]:", err.message);
      res.status(500).json({ error: "Failed to process Facebook webhook", details: err.message });
    }
  });

  // Facebook page sync endpoint
  app.post("/api/sync-facebook-posts", async (req, res) => {
    try {
      const pageUrl = (req.body.url || 'https://www.facebook.com/zapotlan.grafico').trim();
      const accessToken = req.body.accessToken || process.env.FB_PAGE_ACCESS_TOKEN;
      const headers = {
        'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-MX,es;q=0.9,en;q=0.8'
      };

      let scrapedPosts: any[] = [];

      // If Graph API Access Token is provided, query official Meta Graph API
      if (accessToken) {
        try {
          const pageId = '1497400310513364';
          const graphRes = await axios.get(
            `https://graph.facebook.com/v19.0/${pageId}/posts?fields=id,message,created_time,full_picture,permalink_url,story,attachments{media,type,url}&access_token=${accessToken}&limit=25`,
            { timeout: 10000 }
          );
          if (graphRes.data && Array.isArray(graphRes.data.data)) {
            for (const item of graphRes.data.data) {
              const text = item.message || item.story || '';
              if (!text && !item.full_picture) continue;
              const firstLine = text.split('\n').filter(Boolean)[0] || 'Publicación de Facebook';
              scrapedPosts.push({
                id: item.id,
                title: firstLine.slice(0, 80),
                content: text,
                summary: text.slice(0, 160).replace(/\n/g, ' ') || 'Publicación oficial en Facebook de Zapotlán Gráfico.',
                imageUrl: item.full_picture || '',
                permalink: item.permalink_url || pageUrl,
                published: item.created_time
              });
            }
          }
        } catch (graphErr: any) {
          console.warn("[Facebook Graph API Warning]:", graphErr?.response?.data || graphErr.message);
        }
      }

      // If no token or no posts yet, fallback to scraping
      if (scrapedPosts.length === 0) {
        try {
          const pageRes = await axios.get(pageUrl, { headers, timeout: 8000 });
          const $ = cheerio.load(pageRes.data);

          const ogTitle = $('meta[property="og:title"]').attr('content') || '';
          const ogDesc = $('meta[property="og:description"]').attr('content') || '';
          const ogImage = $('meta[property="og:image"]').attr('content') || '';

          if (ogDesc && ogDesc.length > 20) {
            const hashId = Buffer.from(ogDesc.slice(0, 40)).toString('hex').slice(0, 12);
            scrapedPosts.push({
              id: hashId,
              title: ogTitle || ogDesc.slice(0, 60),
              content: ogDesc,
              summary: ogDesc.slice(0, 150),
              imageUrl: ogImage,
              permalink: pageUrl
            });
          }
        } catch (e: any) {
          console.warn("Direct Facebook scrape notice:", e.message);
        }
      }

      res.json({
        success: true,
        posts: scrapedPosts,
        message: `Se encontraron ${scrapedPosts.length} publicaciones para sincronizar.`
      });
    } catch (err: any) {
      console.error("Error in sync-facebook-posts:", err.message);
      res.status(500).json({ error: "Failed to sync Facebook posts", message: err.message });
    }
  });

  app.get("/api/youtube-channel-videos", youtubeChannelHandler);

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    // Serve static files but disable index.html automatically on root folders so we can intercept
    app.use(express.static(distPath, { index: false }));

    // Helper to fetch article meta from Firestore REST API
    const getArticleDetails = async (slug: string) => {
      try {
        const url = `https://firestore.googleapis.com/v1/projects/zapotlan-grafico-web/databases/(default)/documents:runQuery`;
        const query = {
          structuredQuery: {
            from: [{ collectionId: 'articles' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'slug' },
                op: 'EQUAL',
                value: { stringValue: slug }
              }
            },
            limit: 1
          }
        };
        const response = await axios.post(url, query, { timeout: 4000 });
        const results = response.data;
        if (Array.isArray(results) && results[0] && results[0].document) {
          const doc = results[0].document;
          const fields = doc.fields || {};
          
          return {
            title: fields.title?.stringValue || "",
            summary: fields.summary?.stringValue || "",
            imageUrl: fields.imageUrl?.stringValue || "",
            metaDescription: fields.metaDescription?.stringValue || "",
            ogTitle: fields.ogTitle?.stringValue || "",
            ogDescription: fields.ogDescription?.stringValue || "",
            ogImage: fields.ogImage?.stringValue || ""
          };
        }
      } catch (err: any) {
        console.error("Error fetching article description for dynamic meta tags:", err.message);
      }
      return null;
    };

    // Escape HTML to prevent XSS in SSR meta injection
    const escapeHtmlServer = (str: string): string =>
      String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const safeHttpUrl = (raw: string): string => {
      try {
        const parsed = new URL(raw);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? raw : '';
      } catch {
        return '';
      }
    };

    // Helper to inject meta tags into index.html
    const injectMetaTags = (html: string, article: any) => {
      if (!article) return html;

      const title = escapeHtmlServer(article.title || "Zapotlán Gráfico");
      const rawDesc = article.metaDescription || article.summary || "Noticias y novedades de Zapotlán.";
      const desc = escapeHtmlServer(rawDesc);
      const ogTitle = escapeHtmlServer(article.ogTitle || article.title || "Zapotlán Gráfico");
      const ogDesc = escapeHtmlServer(article.ogDescription || rawDesc);
      const ogImage = escapeHtmlServer(safeHttpUrl(article.ogImage || article.imageUrl || ""));

      const tags = `
  <title>${title} | Zapotlán Gráfico</title>
  <meta name="description" content="${desc}" />
  <meta property="og:site_name" content="Zapotlán Gráfico" />
  <meta property="og:title" content="${ogTitle}" />
  <meta property="og:description" content="${ogDesc}" />
  <meta property="og:image" content="${ogImage}" />
  <meta property="og:type" content="article" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${ogTitle}" />
  <meta name="twitter:description" content="${ogDesc}" />
  <meta name="twitter:image" content="${ogImage}" />
`;

      let output = html;
      output = output.replace(/<title>[^<]*<\/title>/gi, '');
      output = output.replace(/<meta\s+name=["']description["'][^>]*>/gi, '');
      output = output.replace(/<meta\s+property=["']og:[^"']+["'][^>]*>/gi, '');
      output = output.replace(/<meta\s+name=["']twitter:[^"']+["'][^>]*>/gi, '');
      output = output.replace("</head>", () => `${tags}</head>`);
      return output;
    };

    // Intercept article route to inject dynamic SEO/OpenGraph tags
    app.get('/nota/:slug', async (req, res) => {
      const { slug } = req.params;
      const indexHtmlPath = path.join(distPath, 'index.html');
      
      try {
        let html = fs.readFileSync(indexHtmlPath, 'utf-8');
        const article = await getArticleDetails(slug);
        
        if (article) {
          html = injectMetaTags(html, article);
        }
        res.setHeader('Content-Type', 'text/html');
        return res.send(html);
      } catch (e: any) {
        console.error("SEO pre-rendering error:", e.message);
        return res.sendFile(indexHtmlPath);
      }
    });

    // Helper to fetch magazine / flipbook details from Firestore REST API
    const getMagazineDetails = async (slugOrId: string) => {
      try {
        const queryUrl = `https://firestore.googleapis.com/v1/projects/zapotlan-grafico-web/databases/(default)/documents:runQuery`;
        const query = {
          structuredQuery: {
            from: [{ collectionId: 'flipbooks' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'slug' },
                op: 'EQUAL',
                value: { stringValue: slugOrId }
              }
            },
            limit: 1
          }
        };

        const response = await axios.post(queryUrl, query, { timeout: 4000 });
        const results = response.data;
        let doc: any = null;

        if (Array.isArray(results) && results[0] && results[0].document) {
          doc = results[0].document;
        } else {
          // Fallback to fetch by direct document ID if not found by slug
          try {
            const docUrl = `https://firestore.googleapis.com/v1/projects/zapotlan-grafico-web/databases/(default)/documents/flipbooks/${encodeURIComponent(slugOrId)}`;
            const directResp = await axios.get(docUrl, { timeout: 4000 });
            if (directResp.data && directResp.data.fields) {
              doc = directResp.data;
            }
          } catch (docErr: any) {
            // Document ID not found either
          }
        }

        if (doc && doc.fields) {
          const fields = doc.fields;
          const firstPageUrl = fields.pageUrls?.arrayValue?.values?.[0]?.stringValue || "";
          const coverUrl = fields.coverUrl?.stringValue || firstPageUrl || "";

          return {
            title: fields.title?.stringValue || "Periódico Digital",
            description: fields.description?.stringValue || "Edición interactiva del periódico digital de Zapotlán Gráfico.",
            coverUrl: coverUrl,
            slug: fields.slug?.stringValue || slugOrId
          };
        }
      } catch (err: any) {
        console.error("Error fetching magazine details for dynamic meta tags:", err.message);
      }
      return null;
    };

    // Helper to inject magazine meta tags into index.html
    const injectMagazineMetaTags = (html: string, mag: any, reqUrl: string) => {
      if (!mag) return html;

      const title = escapeHtmlServer(mag.title || "Periódico Digital");
      const desc = escapeHtmlServer(mag.description || "Lee la edición digital interactiva del periódico de Zapotlán Gráfico.");
      const fallbackLogo = "https://assets.zyrosite.com/cdn-cgi/image/format=auto,w=375,fit=crop,q=95/Yan07pbyryUOG3wG/logo_x400-1-A1azebqb0OtDb6Gz.png";
      const cover = escapeHtmlServer(safeHttpUrl(mag.coverUrl || "") || fallbackLogo);
      const fullUrl = escapeHtmlServer(`https://www.zapotlangrafico.com${reqUrl}`);

      const tags = `
  <title>${title} | Periódico Zapotlán Gráfico</title>
  <meta name="description" content="${desc}" />
  <meta property="og:site_name" content="Zapotlán Gráfico" />
  <meta property="og:title" content="${title} | Periódico Zapotlán Gráfico" />
  <meta property="og:description" content="${desc}" />
  <meta property="og:image" content="${cover}" />
  <meta property="og:image:secure_url" content="${cover}" />
  <meta property="og:image:alt" content="Portada de ${title}" />
  <meta property="og:url" content="${fullUrl}" />
  <meta property="og:type" content="article" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${title} | Periódico Zapotlán Gráfico" />
  <meta name="twitter:description" content="${desc}" />
  <meta name="twitter:image" content="${cover}" />
`;

      let output = html;
      output = output.replace(/<title>[^<]*<\/title>/gi, '');
      output = output.replace(/<meta\s+name=["']description["'][^>]*>/gi, '');
      output = output.replace(/<meta\s+property=["']og:[^"']+["'][^>]*>/gi, '');
      output = output.replace(/<meta\s+name=["']twitter:[^"']+["'][^>]*>/gi, '');
      output = output.replace("</head>", () => `${tags}</head>`);
      return output;
    };

    // Intercept newspaper / magazine route to inject dynamic SEO/OpenGraph tags for Facebook, WhatsApp, etc.
    app.get(['/revista/:slugOrId', '/periodico/:slugOrId', '/losanfitriones/:slugOrId'], async (req, res) => {
      const { slugOrId } = req.params;
      const indexHtmlPath = path.join(distPath, 'index.html');
      
      try {
        let html = fs.readFileSync(indexHtmlPath, 'utf-8');
        const mag = await getMagazineDetails(slugOrId);
        
        if (mag) {
          html = injectMagazineMetaTags(html, mag, req.originalUrl);
        }
        res.setHeader('Content-Type', 'text/html');
        return res.send(html);
      } catch (e: any) {
        console.error("Magazine SEO pre-rendering error:", e.message);
        return res.sendFile(indexHtmlPath);
      }
    });

    // Default route for SPA
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const listenWithFallback = (port: number) => {
    const server = app.listen(port, "0.0.0.0", () => {
      console.log(`Server running on http://localhost:${port}`);
    });

    server.on("error", (err: any) => {
      if (err.code === "EADDRINUSE") {
        console.warn(`Port ${port} is in use, trying port ${port + 1}...`);
        listenWithFallback(port + 1);
      } else {
        console.error("Server error:", err);
      }
    });
  };

  listenWithFallback(PORT);
}

startServer();
