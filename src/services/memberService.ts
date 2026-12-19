import { MemberRecord, UserSession } from '../types/trading';
import { getSupabase } from './supabaseClient';

export const ADMIN_MASTER_EMAIL = 'herisson.trader.jt5@gmail.com';
const LOCAL_STORAGE_REGISTRY_KEY = 'clandex_members_registry';

/**
 * Normaliza e-mail
 */
function normalizeEmail(email: string): string {
  return (email || '').toLowerCase().trim();
}

function getMemberRowId(email: string): string {
  return `member_${normalizeEmail(email)}`;
}

/**
 * Lê membros salvos no localStorage como backup local
 */
function getLocalMembers(): Record<string, MemberRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_REGISTRY_KEY);
    if (!raw) return {};
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

/**
 * Salva membros no localStorage
 */
function saveLocalMembers(map: Record<string, MemberRecord>) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_STORAGE_REGISTRY_KEY, JSON.stringify(map));
  } catch { }
}

/**
 * Salva um único membro na sua linha individual no Supabase (100% atômico, sem race condition)
 */
async function upsertSingleMemberRow(record: MemberRecord): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb.from('app_settings').upsert(
      {
        id: getMemberRowId(record.email),
        weights: record,
        thresholds: { lastUpdated: Date.now(), status: record.status },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  } catch (err) {
    console.warn('[MemberService] Falha ao salvar linha individual do membro:', err);
  }
}

/**
 * Lê a linha individual autoritativa de um membro no Supabase
 */
async function fetchSingleMemberRow(email: string): Promise<MemberRecord | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('app_settings')
      .select('*')
      .eq('id', getMemberRowId(email))
      .maybeSingle();

    if (!error && data && data.weights && typeof data.weights === 'object' && (data.weights as any).email) {
      return data.weights as MemberRecord;
    }
  } catch { }
  return null;
}

/**
 * Lê members_registry com flag de sucesso para NUNCA sobrescrever a nuvem com objeto vazio em erro de rede
 */
async function fetchCloudRegistrySafe(): Promise<{ ok: boolean; weights: Record<string, MemberRecord> }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, weights: {} };
  try {
    const { data, error } = await sb
      .from('app_settings')
      .select('*')
      .eq('id', 'members_registry')
      .maybeSingle();

    if (error) {
      return { ok: false, weights: {} };
    }
    if (data && data.weights && typeof data.weights === 'object') {
      return { ok: true, weights: { ...(data.weights as Record<string, MemberRecord>) } };
    }
    // Linha ainda não existe na tabela
    return { ok: true, weights: {} };
  } catch {
    return { ok: false, weights: {} };
  }
}

/**
 * Atualiza um único usuário dentro de members_registry SOMENTE se a leitura da nuvem teve sucesso
 */
async function syncUserIntoCloudRegistry(email: string, record: MemberRecord | null): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const { ok, weights } = await fetchCloudRegistrySafe();
  if (!ok) return; // Proteção crítica: nunca sobrescreve se a leitura falhou!

  if (record) {
    weights[email] = record;
  } else {
    delete weights[email];
  }

  try {
    await sb.from('app_settings').upsert(
      {
        id: 'members_registry',
        weights,
        thresholds: {
          totalUsers: Object.keys(weights).length,
          lastUpdated: Date.now(),
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
  } catch (err) {
    console.warn('[MemberService] Falha ao atualizar members_registry:', err);
  }
}

/**
 * Verifica se o acesso de um membro expirou
 */
export function isMemberExpired(member: { expiresAt?: number; status?: string }): boolean {
  if (member.status === 'EXPIRED') return true;
  if (!member.expiresAt) return false;
  return Date.now() > member.expiresAt;
}

/**
 * Registra IMEDIATAMENTE qualquer tentativa de login no Supabase e no cache local
 */
export async function recordUserLoginAttempt(
  emailInput: string,
  source: 'HIOVE_LOGIN' | 'HIOVE_API' | 'ADMIN_MANUAL' | 'LOGIN_ATTEMPT' = 'HIOVE_LOGIN'
): Promise<MemberRecord | null> {
  const email = normalizeEmail(emailInput);
  if (!email || !email.includes('@') || email.length < 5) return null;

  const now = Date.now();
  const isAdmin = email === ADMIN_MASTER_EMAIL;

  const localRegistry = getLocalMembers();
  const singleRow = await fetchSingleMemberRow(email);
  const { ok: cloudOk, weights: cloudWeights } = await fetchCloudRegistrySafe();

  const existing = singleRow || (cloudOk ? cloudWeights[email] : undefined) || localRegistry[email];

  // Nunca rebaixar um usuário já liberado pelo administrador no painel
  const alreadyHasAccess = Boolean(existing?.hasAccess);
  const alreadyActive = existing?.status === 'ACTIVE';

  const accessDays = existing?.accessDays ?? (isAdmin ? 9999 : 0);
  const accessHours = existing?.accessHours;
  const expiresAt = existing?.expiresAt ?? (isAdmin ? now + 9999 * 86400 * 1000 : 0);
  const isExpired = !isAdmin && expiresAt > 0 && now > expiresAt;
  const hasAccess = isAdmin ? true : (alreadyHasAccess && !isExpired);
  const status = isAdmin
    ? 'ACTIVE'
    : (isExpired
      ? 'EXPIRED'
      : (existing?.status === 'REVOKED'
        ? 'REVOKED'
        : (hasAccess && alreadyActive ? 'ACTIVE' : (existing?.status || 'PENDING_DEPOSIT'))));

  const record: MemberRecord = {
    email,
    name: existing?.name || email.split('@')[0],
    hasAccess,
    hasDeposit: existing?.hasDeposit ?? (hasAccess || isAdmin),
    isAdmin,
    status,
    source: existing?.source || source,
    firstValidatedAt: existing?.firstValidatedAt || now,
    lastCheckedAt: now,
    lastActiveAt: now,
    isOnline: true,
    accessDays,
    accessHours,
    expiresAt,
    notes: existing?.notes || (hasAccess ? 'Usuário ativo na plataforma' : 'Login realizado na tela inicial (Aguardando liberação de teste pelo adm)'),
  };

  localRegistry[email] = record;
  saveLocalMembers(localRegistry);

  // Salva na linha individual atômica e no registro consolidado (se leitura OK)
  await upsertSingleMemberRow(record);
  if (cloudOk) {
    await syncUserIntoCloudRegistry(email, record);
  }

  try {
    fetch('/api/admin/record-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, source }),
    }).catch(() => { });
  } catch { }

  return record;
}

/**
 * Consulta se o e-mail tem permissão ativa ou se está bloqueado/expirado
 */
export async function checkMemberAccessStatus(emailInput: string): Promise<{
  allowed: boolean;
  member?: MemberRecord;
  reason?: 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'NOT_FOUND' | 'PENDING';
  message?: string;
}> {
  const email = normalizeEmail(emailInput);
  if (!email) return { allowed: false, reason: 'NOT_FOUND', message: 'E-mail não informado.' };

  if (email === ADMIN_MASTER_EMAIL) {
    return { allowed: true, reason: 'ACTIVE' };
  }

  // 1. Linha individual na nuvem é sempre a fonte mais recente e livre de colisão
  const singleRow = await fetchSingleMemberRow(email);
  let registry = getLocalMembers();
  const { ok: cloudOk, weights: cloudWeights } = await fetchCloudRegistrySafe();

  if (cloudOk) {
    registry = { ...registry, ...cloudWeights };
  }
  if (singleRow) {
    registry[email] = singleRow;
  }
  saveLocalMembers(registry);

  const member = singleRow || registry[email];
  if (!member) {
    return { allowed: false, reason: 'NOT_FOUND', message: 'E-mail não encontrado.' };
  }

  if (member.status === 'REVOKED') {
    return {
      allowed: false,
      member,
      reason: 'REVOKED',
      message: 'Acesso suspenso pelo administrador.',
    };
  }

  if (isMemberExpired(member)) {
    return {
      allowed: false,
      member,
      reason: 'EXPIRED',
      message: `Seu período de teste encerrou. Entre em contato com o administrador Herisson para renovar seu acesso.`,
    };
  }

  if (member.hasAccess && member.status === 'ACTIVE') {
    member.hasDeposit = true;
    return { allowed: true, member, reason: 'ACTIVE' };
  }

  return {
    allowed: false,
    member,
    reason: 'PENDING',
    message: 'Acesso em análise. Aguarde a liberação do teste pelo administrador Herisson.',
  };
}

/**
 * Atualiza APENAS a presença online (heartbeat) deste usuário na sua linha individual,
 * sem nunca sobrescrever dias, expiração ou status definidos pelo Administrador!
 */
export async function recordUserHeartbeat(session: UserSession): Promise<void> {
  const email = normalizeEmail(session.email);
  if (!email || !email.includes('@')) return;

  const now = Date.now();
  const isAdmin = email === ADMIN_MASTER_EMAIL || session.isAdmin === true;

  // Lê estado autoritativo da nuvem antes de atualizar presença
  const singleRow = await fetchSingleMemberRow(email);
  const { ok: cloudOk, weights: cloudWeights } = await fetchCloudRegistrySafe();
  const localRegistry = getLocalMembers();

  const existing = singleRow || (cloudOk ? cloudWeights[email] : undefined) || localRegistry[email];

  // Preserva integralmente os dados administrativos se já existirem
  const accessDays = existing?.accessDays ?? (isAdmin ? 9999 : (session.accessDays ?? 30));
  const accessHours = existing?.accessHours ?? session.accessHours;
  const expiresAt = existing?.expiresAt ?? (isAdmin ? now + 9999 * 86400 * 1000 : (session.expiresAt || (now + accessDays * 86400 * 1000)));

  const isExpired = !isAdmin && expiresAt > 0 && Date.now() > expiresAt;
  const status = isAdmin
    ? 'ACTIVE'
    : (isExpired
      ? 'EXPIRED'
      : (existing?.status === 'REVOKED'
        ? 'REVOKED'
        : (existing?.status || session.status || 'ACTIVE')));

  const member: MemberRecord = {
    ...existing,
    email,
    name: session.name || existing?.name || email.split('@')[0],
    hasAccess: isAdmin ? true : (!isExpired && status === 'ACTIVE'),
    hasDeposit: isAdmin ? true : (existing?.hasDeposit ?? session.hasDeposit ?? true),
    isAdmin,
    status,
    source: existing?.source || session.source || 'HIOVE_API',
    firstValidatedAt: existing?.firstValidatedAt || now,
    lastCheckedAt: now,
    lastActiveAt: now,
    isOnline: true,
    accessDays,
    accessHours,
    expiresAt,
    notes: existing?.notes || (isAdmin ? 'Administrador Master' : 'Usuário ativo na plataforma'),
  };

  localRegistry[email] = member;
  saveLocalMembers(localRegistry);

  // Grava apenas na linha individual do usuário (zero colisão com outros usuários ou alterações do ADM!)
  await upsertSingleMemberRow(member);

  // Se ainda não existir no registro consolidado, adiciona com segurança
  if (cloudOk && !cloudWeights[email]) {
    await syncUserIntoCloudRegistry(email, member);
  }

  try {
    fetch('/api/user/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name: member.name }),
    }).catch(() => { });
  } catch { }
}

/**
 * Busca a lista completa de membros registrados (unificando members_registry + linhas individuais member_*)
 */
export async function fetchMembersRegistry(adminEmail?: string): Promise<{
  success: boolean;
  members: MemberRecord[];
  total: number;
  activeCount: number;
  pendingCount: number;
  onlineCount: number;
}> {
  const localMap = getLocalMembers();
  const registry: Record<string, MemberRecord> = { ...localMap };

  const sb = getSupabase();
  if (sb) {
    try {
      // 1. Registro consolidado
      const { ok, weights } = await fetchCloudRegistrySafe();
      if (ok) {
        for (const [k, v] of Object.entries(weights)) {
          registry[normalizeEmail(k)] = v;
        }
      }

      // 2. Linhas individuais member_* (têm prioridade máxima por serem atômicas)
      const { data: individualRows } = await sb
        .from('app_settings')
        .select('*')
        .like('id', 'member_%');

      if (Array.isArray(individualRows)) {
        for (const row of individualRows) {
          const rec = row?.weights as MemberRecord | undefined;
          if (rec && rec.email) {
            const norm = normalizeEmail(rec.email);
            const prev = registry[norm];
            // Prefere o registro com maior lastCheckedAt / atualização mais recente
            if (!prev || (rec.lastCheckedAt || 0) >= (prev.lastCheckedAt || 0)) {
              registry[norm] = rec;
            }
          }
        }
      }

      // 3. Tabela secundária hiove_access_registry
      const { data: hioveData } = await sb
        .from('app_settings')
        .select('*')
        .eq('id', 'hiove_access_registry')
        .maybeSingle();

      if (hioveData && hioveData.weights) {
        const hWeights = hioveData.weights as any;
        if (Array.isArray(hWeights.membersList)) {
          for (const hm of hWeights.membersList) {
            const e = normalizeEmail(hm.email);
            if (e && !registry[e]) {
              registry[e] = {
                email: e,
                name: hm.name || e.split('@')[0],
                hasAccess: hm.access === true,
                hasDeposit: hm.access === true,
                isAdmin: e === ADMIN_MASTER_EMAIL,
                status: hm.status || 'ACTIVE',
                source: 'HIOVE_API',
                firstValidatedAt: hm.validatedAt || Date.now(),
                lastCheckedAt: hm.validatedAt || Date.now(),
                lastActiveAt: hm.lastActiveAt || hm.validatedAt || Date.now(),
                accessDays: 30,
                expiresAt: Date.now() + 30 * 86400 * 1000,
                notes: 'Recuperado da base Hiove',
              };
            }
          }
        }
      }
    } catch (e) {
      console.warn('[MemberService] Falha ao consultar membros no Supabase:', e);
    }
  }

  // Fallback para backend local
  try {
    const res = await fetch('/api/admin/members', {
      headers: {
        'x-admin-email': adminEmail || ADMIN_MASTER_EMAIL,
      },
    });
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.members)) {
        for (const m of data.members as MemberRecord[]) {
          const norm = normalizeEmail(m.email);
          if (!registry[norm]) {
            registry[norm] = m;
          }
        }
      }
    }
  } catch { }

  if (!registry[ADMIN_MASTER_EMAIL]) {
    registry[ADMIN_MASTER_EMAIL] = {
      email: ADMIN_MASTER_EMAIL,
      name: 'Herisson Trader (ADM)',
      hasAccess: true,
      hasDeposit: true,
      isAdmin: true,
      status: 'ACTIVE',
      source: 'ADMIN_BYPASS',
      firstValidatedAt: Date.now(),
      lastCheckedAt: Date.now(),
      lastActiveAt: Date.now(),
      isOnline: true,
      accessDays: 9999,
      expiresAt: Date.now() + 9999 * 86400 * 1000,
      notes: 'Administrador Master da Plataforma',
    };
  }

  saveLocalMembers(registry);

  const now = Date.now();
  const ONLINE_THRESHOLD_MS = 3 * 60 * 1000;

  const list = Object.values(registry).map((m) => {
    const expired = m.email !== ADMIN_MASTER_EMAIL && isMemberExpired(m);
    const isOnline = m.lastActiveAt ? (now - m.lastActiveAt) <= ONLINE_THRESHOLD_MS : false;
    return {
      ...m,
      isOnline,
      status: expired && m.status !== 'REVOKED' ? ('EXPIRED' as const) : m.status,
      hasAccess: expired ? false : m.hasAccess,
    };
  });

  list.sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
    return (b.lastActiveAt || b.lastCheckedAt || 0) - (a.lastActiveAt || a.lastCheckedAt || 0);
  });

  const activeCount = list.filter((m) => m.status === 'ACTIVE' && m.hasAccess).length;
  const pendingCount = list.filter((m) => m.status === 'PENDING_DEPOSIT' || m.status === 'EXPIRED' || m.status === 'REVOKED').length;
  const onlineCount = list.filter((m) => m.isOnline).length;

  return {
    success: true,
    members: list,
    total: list.length,
    activeCount,
    pendingCount,
    onlineCount,
  };
}

/**
 * Atualiza as horas de teste de um cliente (ex: 1h, 2h, 4h, 12h ou qualquer quantidade customizada)
 */
export async function updateMemberAccessHours(
  adminEmail: string,
  targetEmail: string,
  hours: number,
  notes?: string
): Promise<{ success: boolean; member?: MemberRecord; error?: string }> {
  const email = normalizeEmail(targetEmail);
  if (!email || !email.includes('@')) {
    return { success: false, error: 'E-mail inválido.' };
  }

  const now = Date.now();
  const singleRow = await fetchSingleMemberRow(email);
  const { ok: cloudOk, weights: cloudWeights } = await fetchCloudRegistrySafe();
  const localRegistry = getLocalMembers();
  const existing = singleRow || (cloudOk ? cloudWeights[email] : undefined) || localRegistry[email];

  const accessHours = Math.max(1, hours);
  const expiresAt = now + accessHours * 3600 * 1000;
  const accessDays = Math.max(1, Math.ceil(accessHours / 24));

  const updated: MemberRecord = {
    email,
    name: existing?.name || email.split('@')[0],
    hasAccess: true,
    hasDeposit: true,
    isAdmin: email === ADMIN_MASTER_EMAIL || existing?.isAdmin === true,
    status: 'ACTIVE',
    source: 'ADMIN_MANUAL',
    firstValidatedAt: existing?.firstValidatedAt || now,
    lastCheckedAt: now,
    lastActiveAt: existing?.lastActiveAt || now,
    accessHours,
    accessDays,
    expiresAt,
    notes: notes || `Teste liberado por ${accessHours}h pelo administrador Herisson em ${new Date().toLocaleTimeString('pt-BR')}`,
  };

  localRegistry[email] = updated;
  saveLocalMembers(localRegistry);

  await upsertSingleMemberRow(updated);
  await syncUserIntoCloudRegistry(email, updated);

  try {
    await fetch('/api/admin/update-days', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-email': adminEmail },
      body: JSON.stringify({ adminEmail, email, hours: accessHours, days: accessDays }),
    });
  } catch { }

  return { success: true, member: updated };
}

/**
 * Atualiza os dias de acesso de um cliente (ex: 1 [24 horas], 7, 15, 30, 90 dias ou vitalício)
 */
export async function updateMemberAccessDays(
  adminEmail: string,
  targetEmail: string,
  days: number
): Promise<{ success: boolean; member?: MemberRecord; error?: string }> {
  const email = normalizeEmail(targetEmail);
  if (!email || !email.includes('@')) {
    return { success: false, error: 'E-mail inválido.' };
  }

  const now = Date.now();
  const singleRow = await fetchSingleMemberRow(email);
  const { ok: cloudOk, weights: cloudWeights } = await fetchCloudRegistrySafe();
  const localRegistry = getLocalMembers();
  const existing = singleRow || (cloudOk ? cloudWeights[email] : undefined) || localRegistry[email];

  const accessDays = Math.max(1, days);
  const expiresAt = accessDays >= 9999 ? now + 9999 * 86400 * 1000 : now + accessDays * 86400 * 1000;
  const accessHours = accessDays * 24;

  const updated: MemberRecord = {
    email,
    name: existing?.name || email.split('@')[0],
    hasAccess: true,
    hasDeposit: true,
    isAdmin: email === ADMIN_MASTER_EMAIL || existing?.isAdmin === true,
    status: 'ACTIVE',
    source: 'ADMIN_MANUAL',
    firstValidatedAt: existing?.firstValidatedAt || now,
    lastCheckedAt: now,
    lastActiveAt: existing?.lastActiveAt || now,
    accessDays,
    accessHours,
    expiresAt,
    notes: accessDays === 1
      ? `Acesso liberado por 24 horas (1 dia) em ${new Date().toLocaleString('pt-BR')}`
      : `Acesso renovado para ${accessDays >= 9999 ? 'Vitalício' : `${accessDays} dias`} em ${new Date().toLocaleDateString('pt-BR')}`,
  };

  localRegistry[email] = updated;
  saveLocalMembers(localRegistry);

  await upsertSingleMemberRow(updated);
  await syncUserIntoCloudRegistry(email, updated);

  try {
    await fetch('/api/admin/update-days', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-email': adminEmail },
      body: JSON.stringify({ adminEmail, email, days: accessDays }),
    });
  } catch { }

  return { success: true, member: updated };
}

/**
 * Libera acesso manual de um novo cliente pelo Painel ADM (por horas ou dias)
 */
export async function grantMemberManual(
  adminEmail: string,
  targetEmail: string,
  amount: number,
  unit: 'hours' | 'days' = 'days',
  notes?: string
): Promise<{ success: boolean; member?: MemberRecord; error?: string }> {
  const email = normalizeEmail(targetEmail);
  if (!email || !email.includes('@')) {
    return { success: false, error: 'Informe um e-mail válido.' };
  }

  const now = Date.now();
  const singleRow = await fetchSingleMemberRow(email);
  const { ok: cloudOk, weights: cloudWeights } = await fetchCloudRegistrySafe();
  const localRegistry = getLocalMembers();
  const existing = singleRow || (cloudOk ? cloudWeights[email] : undefined) || localRegistry[email];

  const isHours = unit === 'hours';
  const accessHours = isHours ? Math.max(1, amount) : amount * 24;
  const accessDays = isHours ? Math.max(1, Math.ceil(amount / 24)) : Math.max(1, amount);

  let expiresAt: number;
  if (!isHours && amount >= 9999) {
    expiresAt = now + 9999 * 86400 * 1000;
  } else if (isHours) {
    expiresAt = now + accessHours * 3600 * 1000;
  } else {
    expiresAt = now + accessDays * 86400 * 1000;
  }

  const record: MemberRecord = {
    email,
    name: existing?.name || email.split('@')[0],
    hasAccess: true,
    hasDeposit: true,
    isAdmin: email === ADMIN_MASTER_EMAIL,
    status: 'ACTIVE',
    source: 'ADMIN_MANUAL',
    firstValidatedAt: existing?.firstValidatedAt || now,
    lastCheckedAt: now,
    lastActiveAt: existing?.lastActiveAt || now,
    accessDays,
    accessHours,
    expiresAt,
    notes: notes || (isHours
      ? `Teste liberado por ${accessHours} horas por Herisson`
      : amount >= 9999
        ? 'Acesso Vitalício liberado por Herisson'
        : `Acesso liberado por ${accessDays} dias por Herisson`),
  };

  localRegistry[email] = record;
  saveLocalMembers(localRegistry);

  await upsertSingleMemberRow(record);
  await syncUserIntoCloudRegistry(email, record);

  try {
    await fetch('/api/admin/manual-grant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-email': adminEmail },
      body: JSON.stringify({ adminEmail, email, days: accessDays, hours: accessHours, notes: record.notes }),
    });
  } catch { }

  return { success: true, member: record };
}

/**
 * Revoga o acesso de um cliente
 */
export async function revokeMember(
  adminEmail: string,
  targetEmail: string,
  notes?: string
): Promise<{ success: boolean; member?: MemberRecord; error?: string }> {
  const email = normalizeEmail(targetEmail);
  if (email === ADMIN_MASTER_EMAIL) {
    return { success: false, error: 'Não é possível revogar o Administrador Master.' };
  }

  const singleRow = await fetchSingleMemberRow(email);
  const { ok: cloudOk, weights: cloudWeights } = await fetchCloudRegistrySafe();
  const localRegistry = getLocalMembers();
  const existing = singleRow || (cloudOk ? cloudWeights[email] : undefined) || localRegistry[email];

  if (existing) {
    const revoked: MemberRecord = {
      ...existing,
      hasAccess: false,
      status: 'REVOKED',
      lastCheckedAt: Date.now(),
      notes: notes || 'Acesso revogado pelo Administrador',
    };
    localRegistry[email] = revoked;
    saveLocalMembers(localRegistry);

    await upsertSingleMemberRow(revoked);
    await syncUserIntoCloudRegistry(email, revoked);

    try {
      await fetch('/api/admin/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-email': adminEmail },
        body: JSON.stringify({ adminEmail, email, notes }),
      });
    } catch { }

    return { success: true, member: revoked };
  }

  return { success: true };
}

/**
 * Exclui um cliente da base de dados
 */
export async function deleteMember(
  adminEmail: string,
  targetEmail: string
): Promise<{ success: boolean; error?: string }> {
  const email = normalizeEmail(targetEmail);
  if (email === ADMIN_MASTER_EMAIL) {
    return { success: false, error: 'Não é possível excluir o Administrador Master.' };
  }

  const localRegistry = getLocalMembers();
  delete localRegistry[email];
  saveLocalMembers(localRegistry);

  const sb = getSupabase();
  if (sb) {
    try {
      await sb.from('app_settings').delete().eq('id', getMemberRowId(email));
    } catch { }
  }
  await syncUserIntoCloudRegistry(email, null);

  try {
    await fetch('/api/admin/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-email': adminEmail },
      body: JSON.stringify({ adminEmail, email }),
    });
  } catch { }

  return { success: true };
}
