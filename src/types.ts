import { Timestamp } from "firebase/firestore";

export interface Article {
  id: string;
  title: string;
  content: string;
  summary: string;
  imageUrl: string;
  imageUrls?: string[];
  videoUrl?: string;
  videoAspectRatio?: 'vertical' | 'horizontal';
  categories: string[];
  subcategories?: string[];
  tags?: string[];
  author: string;
  createdAt: Timestamp;
  views: number;
  interactions: number;
  slug: string;
  metaDescription?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  youtubeVideoId?: string;
  isLiveStream?: boolean;
  facebookPostId?: string;
  whatsappMessageId?: string;
  whatsappChatId?: string;
  whatsappSender?: string;
}

export interface ActivityLog {
  id: string;
  userId: string; // Anonymous or admin
  type: 'view' | 'share' | 'interaction';
  articleId: string;
  timestamp: Timestamp;
}

export interface WeeklyStats {
  totalViews: number;
  totalInteractions: number;
  topArticles: { id: string; title: string; views: number }[];
  activeDays: { date: string; count: number }[];
}

export interface NavMenuItem {
  id: string;
  label: string;
  path: string;
  order: number;
  isActive: boolean;
  openInNewTab?: boolean;
  icon?: string;
  badge?: string;
  description?: string;
}

export interface SiteSettings {
  logoUrl: string;
  vitalfitLogoUrl?: string;
  siteName: string;
  contactEmail?: string;
  showAuthor?: boolean;
  splashEnabled?: boolean;
  splashMode?: 'interval' | 'always';
  splashIntervalMinutes?: number;
  imgbbApiKey?: string;
  subscriptionModalEnabled?: boolean;
  subscriptionModalDelaySeconds?: number;
  subscriptionModalTitle?: string;
  subscriptionModalDescription?: string;
  subscriptionModalTriggerType?: 'session' | 'timer' | 'always';
  facebookUrl?: string;
  instagramUrl?: string;
  twitterUrl?: string;
  youtubeUrl?: string;
  tiktokUrl?: string;
  featuredCategories?: string[];
  autoSyncYouTube?: boolean;
  autoSyncFacebook?: boolean;
  facebookWebhookSecret?: string;
  facebookPageAccessToken?: string;
  navigationMenu?: NavMenuItem[];
}

export interface Subscriber {
  id: string;
  name: string;
  phoneNumber: string;
  createdAt: Timestamp;
}

export interface Category {
  id: string; // URL slugs/name id
  name: string;
  description?: string;
  subcategories?: string[];
  createdAt?: Timestamp;
  icon?: string;
  color?: string;
  customUrl?: string;
}

export interface Ad {
  id: string;
  title: string;
  imageUrl: string;
  linkUrl: string;
  type: 'horizontal' | 'square';
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isActive: boolean;
  isArchived: boolean;
  clicks: number;
  createdAt: Timestamp;
}

export interface Flipbook {
  id: string;
  title: string;
  description: string;
  coverUrl: string;
  pageUrls: string[];
  slug: string;
  createdAt: any;
  views: number;
  autoPlayDefault?: boolean;
  autoPlayInterval?: number;
  audioUrl?: string;
  autoPlayAudio?: boolean;
  category?: string;
  folder?: string; // Subcarpeta o colección (ej: "Los Anfitriones 2025"). Si está vacío, pertenece a la sección principal.
  type?: 'pdf' | 'iframe'; // Tipo de publicación: archivo procesado (PDF/Imágenes) o Iframe embebido
  iframeCode?: string; // Código iframe HTML completo (ej: <iframe ...></iframe>)
  embedUrl?: string; // URL extraída directamente del src del iframe (ej: https://heyzine.com/flip-book/...)
}

export interface FlipbookFolder {
  id: string;
  name: string;
  description?: string;
  color?: string;
  createdAt?: any;
}

