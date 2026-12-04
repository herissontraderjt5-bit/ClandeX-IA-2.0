import { getSupabase } from './supabaseClient';
import { notificationService } from './notificationService';

export interface AdminBroadcastMessage {
  id: string;
  title: string;
  message: string;
  imageDataUrl?: string;
  createdAt: number;
  senderEmail: string;
}

const BROADCAST_ROW_ID = 'admin_broadcasts';
const LOCAL_CACHE_KEY = 'clandex_ia_broadcasts_v1';
const LAST_SEEN_KEY = 'clandex_ia_last_seen_broadcast_id_v1';

/**
 * Redimensiona e comprime imagem selecionada para envio rápido via Supabase/Notificação
 */
export function compressImageFileToDataUrl(file: File, maxDim = 720, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao ler arquivo de imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Arquivo inválido como imagem.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function getCachedBroadcasts(): AdminBroadcastMessage[] {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { }
  return [];
}

function saveCachedBroadcasts(list: AdminBroadcastMessage[]) {
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(list));
  } catch { }
}

export function getLastSeenBroadcastId(): string {
  try {
    return localStorage.getItem(LAST_SEEN_KEY) || '';
  } catch {
    return '';
  }
}

export function markBroadcastSeen(id: string) {
  try {
    localStorage.setItem(LAST_SEEN_KEY, id);
  } catch { }
}

export async function fetchAdminBroadcasts(): Promise<AdminBroadcastMessage[]> {
  const sb = getSupabase();
  if (!sb) return getCachedBroadcasts();
  try {
    const { data, error } = await sb
      .from('app_settings')
      .select('*')
      .eq('id', BROADCAST_ROW_ID)
      .maybeSingle();

    if (!error && data && data.weights && Array.isArray((data.weights as any).messages)) {
      const list = (data.weights as any).messages as AdminBroadcastMessage[];
      saveCachedBroadcasts(list);
      return list;
    }
  } catch (err) {
    console.warn('[BroadcastService] Falha ao buscar comunicados:', err);
  }
  return getCachedBroadcasts();
}

export async function sendAdminBroadcast(params: {
  title: string;
  message: string;
  imageDataUrl?: string;
  senderEmail: string;
}): Promise<{ success: boolean; record?: AdminBroadcastMessage; error?: string }> {
  const cleanTitle = (params.title || '').trim() || '📢 Comunicado ClandeX-IA';
  const cleanMessage = (params.message || '').trim();
  if (!cleanMessage && !params.imageDataUrl) {
    return { success: false, error: 'Digite uma mensagem ou anexe uma imagem.' };
  }

  const record: AdminBroadcastMessage = {
    id: `bc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: cleanTitle,
    message: cleanMessage,
    imageDataUrl: params.imageDataUrl || undefined,
    createdAt: Date.now(),
    senderEmail: params.senderEmail,
  };

  const existing = await fetchAdminBroadcasts();
  const nextList = [record, ...existing].slice(0, 20);
  saveCachedBroadcasts(nextList);

  const sb = getSupabase();
  if (sb) {
    try {
      const { error } = await sb.from('app_settings').upsert(
        {
          id: BROADCAST_ROW_ID,
          weights: { messages: nextList },
          thresholds: { lastUpdated: Date.now(), total: nextList.length },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (error) {
        return { success: false, error: error.message };
      }
    } catch (err: any) {
      return { success: false, error: err?.message || 'Erro de conexão com o banco.' };
    }
  }

  return { success: true, record };
}

export async function deleteAdminBroadcast(id: string): Promise<AdminBroadcastMessage[]> {
  const existing = await fetchAdminBroadcasts();
  const nextList = existing.filter((m) => m.id !== id);
  saveCachedBroadcasts(nextList);

  const sb = getSupabase();
  if (sb) {
    try {
      await sb.from('app_settings').upsert(
        {
          id: BROADCAST_ROW_ID,
          weights: { messages: nextList },
          thresholds: { lastUpdated: Date.now(), total: nextList.length },
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    } catch { }
  }

  return nextList;
}

/**
 * Escuta comunicados do ADM em tempo real e dispara Notificação Push + Banner no App
 */
export function startBroadcastListener(onNewBroadcast: (msg: AdminBroadcastMessage) => void): () => void {
  let stopped = false;

  const checkLatest = async () => {
    if (stopped) return;
    const list = await fetchAdminBroadcasts();
    if (stopped || list.length === 0) return;

    const latest = list[0];
    const lastSeen = getLastSeenBroadcastId();

    // Só notifica mensagens novas (criadas nos últimos 7 dias) que o usuário ainda não viu
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    if (latest.id !== lastSeen && Date.now() - latest.createdAt < sevenDaysMs) {
      markBroadcastSeen(latest.id);
      notificationService.sendNotification(latest.title, latest.message || 'Nova imagem enviada pelo administrador.', {
        tag: latest.id,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        ...(latest.imageDataUrl ? { image: latest.imageDataUrl } : {}),
      } as any);
      onNewBroadcast(latest);
    }
  };

  checkLatest();
  const interval = setInterval(checkLatest, 8000);

  return () => {
    stopped = true;
    clearInterval(interval);
  };
}
