import crypto from 'node:crypto';
import {
  db,
  isPersistentStorageReady,
  isServerlessRuntime,
  logAudit,
  logTechnical,
} from './db.ts';
import { broadcastCommunityEvent } from './realtime.ts';
import {
  getCairoDateString,
  getCairoHourMinute,
  getSessionSecret,
  normalizeArabicDigits,
  normalizeUnifiedParentPhone,
} from './security.ts';
import {
  buildAllWeeklyStudentReportsMap,
  buildDailyAbsenceReport,
  buildWeeklyStudentReport,
  formatCairoTime12Ar,
  getCairoDayOfWeek,
  getCairoWeekKeyForDate,
  getDateDaysAgoCairo,
  getMessagingSettings,
  logMessagingMessage,
  normalizePhoneForMatch,
  type MessagingSettingsRow,
} from './reports.ts';

const TELEGRAM_API_ORIGIN = 'https://api.telegram.org';
const PLATFORM_BRAND_NAME = 'إدارة مكتب الشيخ عماره السعدني رحمه الله';

export function createStudentTelegramStartToken(studentId: number): string {
  const ts36 = Math.floor(Date.now() / 1000).toString(36);
  const body = `${studentId}_${ts36}`;
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`tg_student_link:${body}`)
    .digest('base64url')
    .slice(0, 18);
  return `st_${body}_${sig}`;
}

export function verifyStudentTelegramStartToken(token: string): number | null {
  const m = /^st_(\d+)_([0-9a-z]+)_([A-Za-z0-9_-]{12,32})$/.exec(String(token || '').trim());
  if (!m) return null;
  const studentId = Number(m[1]);
  const ts36 = m[2];
  const providedSig = m[3];
  if (!Number.isInteger(studentId) || studentId <= 0) return null;

  const issuedSec = parseInt(ts36, 36);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(issuedSec) || issuedSec > nowSec + 300) return null;
  if (nowSec - issuedSec > 30 * 24 * 60 * 60) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`tg_student_link:${studentId}_${ts36}`)
    .digest('base64url')
    .slice(0, 18);

  const bufA = Buffer.from(expectedSig, 'utf8');
  const bufB = Buffer.from(providedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  return studentId;
}

export function getEffectiveTelegramBotToken(settings?: Partial<MessagingSettingsRow> | null): string {
  const dbToken = typeof settings?.telegram_bot_token === 'string' ? settings.telegram_bot_token.trim() : '';
  if (dbToken) return dbToken;
  const envToken = typeof process.env.TELEGRAM_BOT_TOKEN === 'string' ? process.env.TELEGRAM_BOT_TOKEN.trim() : '';
  return envToken;
}

export const DEFAULT_TELEGRAM_GROUP_CHAT_ID = '-5257221189';
export const DEFAULT_TELEGRAM_GROUP_INVITE_LINK = 'https://t.me/+HDiZSQu9EAdkYTZk';

export function getEffectiveTelegramGroupChatId(settings?: Partial<MessagingSettingsRow> | null): string {
  const dbGroup = typeof settings?.telegram_group_chat_id === 'string' ? settings.telegram_group_chat_id.trim() : '';
  if (dbGroup) return dbGroup;
  const envGroup =
    typeof process.env.TELEGRAM_GROUP_CHAT_ID === 'string' ? process.env.TELEGRAM_GROUP_CHAT_ID.trim() : '';
  return envGroup || DEFAULT_TELEGRAM_GROUP_CHAT_ID;
}

export function validateTelegramBotTokenFormat(token: string): boolean {
  return /^\d{5,15}:[A-Za-z0-9_-]{20,120}$/.test(token.trim());
}

export function validateTelegramChatIdFormat(chatId: string): boolean {
  return /^-?\d{5,20}$/.test(chatId.trim());
}

export function isValidTelegramInviteLink(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  return /^https:\/\/(t\.me|telegram\.me)\/(\+[A-Za-z0-9_-]{8,64}|joinchat\/[A-Za-z0-9_-]{8,64}|[a-zA-Z][a-zA-Z0-9_]{3,31})(\?[A-Za-z0-9_=&-]*)?$/.test(
    trimmed
  );
}

export function formatMarkdownTextToTelegramHtml(raw: string): string {
  const escaped = raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped.replace(/\*([^\n*]+?)\*/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return inner;
    return `<b>${inner}</b>`;
  });
}

function splitTelegramText(text: string, maxLen = 3900): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxLen) {
    let splitIdx = remaining.lastIndexOf('\n', maxLen);
    if (splitIdx < maxLen * 0.4) {
      splitIdx = maxLen;
    }
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
  timeoutMs = 10_000
): Promise<T> {
  const cleanToken = botToken.trim();
  if (!validateTelegramBotTokenFormat(cleanToken)) {
    throw new Error('صيغة توكن بوت تليجرام (TELEGRAM_BOT_TOKEN) غير صالحة.');
  }
  if (!/^[a-zA-Z0-9_]+$/.test(method)) {
    throw new Error('اسم عملية Telegram غير صالح.');
  }
  const url = `${TELEGRAM_API_ORIGIN}/bot${cleanToken}/${method}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await resp.json().catch(() => null)) as {
    ok?: boolean;
    result?: T;
    description?: string;
    error_code?: number;
  } | null;
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.description || `Telegram API error (${resp.status})`);
  }
  return data.result as T;
}

export async function resolveTelegramGroupInviteLink(
  settingsArg?: Partial<MessagingSettingsRow> | null,
  options?: { forceRefresh?: boolean; groupChatIdOverride?: string }
): Promise<{
  inviteUrl: string | null;
  groupChatId: string;
  source: 'saved' | 'bot_api' | 'unavailable';
  error?: string;
}> {
  const settings = settingsArg ? settingsArg : await getMessagingSettings();
  const groupChatId =
    (options?.groupChatIdOverride ? normalizeArabicDigits(options.groupChatIdOverride).trim() : '') ||
    getEffectiveTelegramGroupChatId(settings);
  const savedInvite =
    typeof settings?.telegram_group_invite_link === 'string' &&
    isValidTelegramInviteLink(settings.telegram_group_invite_link)
      ? settings.telegram_group_invite_link.trim()
      : groupChatId === DEFAULT_TELEGRAM_GROUP_CHAT_ID
      ? DEFAULT_TELEGRAM_GROUP_INVITE_LINK
      : null;

  if (!options?.forceRefresh && !options?.groupChatIdOverride && savedInvite) {
    return { inviteUrl: savedInvite, groupChatId, source: 'saved' };
  }

  const botToken = getEffectiveTelegramBotToken(settings);
  if (!botToken || !groupChatId || !validateTelegramChatIdFormat(groupChatId)) {
    return {
      inviteUrl: savedInvite,
      groupChatId,
      source: savedInvite ? 'saved' : 'unavailable',
      error: !botToken
        ? 'لم يتم ضبط توكن بوت تليجرام بعد لجلب رابط الدعوة تلقائياً.'
        : 'معرّف جروب التليجرام غير صالح.',
    };
  }

  const candidateIds = [groupChatId];
  // Telegram groups sometimes migrate to -100 supergroup IDs; try both if needed
  if (/^-\d+$/.test(groupChatId) && !groupChatId.startsWith('-100')) {
    candidateIds.push(`-100${groupChatId.slice(1)}`);
  }

  let lastError: string | undefined;
  let resolvedUrl: string | null = null;
  let resolvedChatId = groupChatId;

  for (const cid of candidateIds) {
    try {
      const chatInfo = await callTelegramApi<{
        id?: number;
        username?: string;
        invite_link?: string;
      }>(botToken, 'getChat', { chat_id: cid }, 8_000);

      if (chatInfo?.id) {
        resolvedChatId = String(chatInfo.id);
      }
      if (chatInfo?.username && /^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(chatInfo.username)) {
        const publicUrl = `https://t.me/${chatInfo.username}`;
        if (isValidTelegramInviteLink(publicUrl)) {
          resolvedUrl = publicUrl;
          break;
        }
      }
      if (chatInfo?.invite_link && isValidTelegramInviteLink(chatInfo.invite_link)) {
        resolvedUrl = chatInfo.invite_link.trim();
        break;
      }

      try {
        const exported = await callTelegramApi<string>(
          botToken,
          'exportChatInviteLink',
          { chat_id: resolvedChatId },
          8_000
        );
        if (typeof exported === 'string' && isValidTelegramInviteLink(exported)) {
          resolvedUrl = exported.trim();
          break;
        }
      } catch (exportErr) {
        lastError = exportErr instanceof Error ? exportErr.message : String(exportErr);
      }

      try {
        const created = await callTelegramApi<{ invite_link?: string }>(
          botToken,
          'createChatInviteLink',
          { chat_id: resolvedChatId, name: 'دخول طلاب المنصة' },
          8_000
        );
        if (created?.invite_link && isValidTelegramInviteLink(created.invite_link)) {
          resolvedUrl = created.invite_link.trim();
          break;
        }
      } catch (createErr) {
        lastError = createErr instanceof Error ? createErr.message : String(createErr);
      }
    } catch (chatErr) {
      lastError = chatErr instanceof Error ? chatErr.message : String(chatErr);
    }
  }

  if (resolvedUrl) {
    const now = new Date().toISOString();
    await db
      .run(
        `UPDATE whatsapp_settings
         SET telegram_group_invite_link = ?,
             telegram_group_chat_id = COALESCE(NULLIF(TRIM(telegram_group_chat_id), ''), ?),
             updated_at = ?
         WHERE id = 1`,
        resolvedUrl,
        resolvedChatId,
        now
      )
      .catch(() => undefined);

    return { inviteUrl: resolvedUrl, groupChatId: resolvedChatId, source: 'bot_api' };
  }

  return {
    inviteUrl: savedInvite,
    groupChatId,
    source: savedInvite ? 'saved' : 'unavailable',
    error: lastError || 'تعذر جلب رابط الدعوة تلقائياً — تأكد من إضافة البوت كمشرف (Admin) مع صلاحية دعوة المستخدمين أو الصق رابط الدعوة يدوياً في الإعدادات.',
  };
}

export async function sendTelegramMessage(params: {
  botToken: string;
  chatId: string | number;
  text: string;
  replyMarkup?: Record<string, unknown>;
  isPreformattedHtml?: boolean;
}): Promise<{ ok: boolean; error?: string; messageId?: number }> {
  const cleanChatId = String(params.chatId || '').trim();
  if (!cleanChatId) {
    return { ok: false, error: 'معرّف محادثة تليجرام (chat_id) غير موجود.' };
  }

  const rawChunks = splitTelegramText(params.text, 3600);
  let lastMessageId: number | undefined;

  for (let idx = 0; idx < rawChunks.length; idx++) {
    const chunk = rawChunks[idx];
    const isLast = idx === rawChunks.length - 1;
    const htmlChunk = params.isPreformattedHtml ? chunk : formatMarkdownTextToTelegramHtml(chunk);
    try {
      const result = await callTelegramApi<{ message_id?: number }>(params.botToken, 'sendMessage', {
        chat_id: cleanChatId,
        text: htmlChunk,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(isLast && params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
      });
      lastMessageId = result?.message_id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/can't parse entities/i.test(msg)) {
        try {
          const fallbackRes = await callTelegramApi<{ message_id?: number }>(params.botToken, 'sendMessage', {
            chat_id: cleanChatId,
            text: chunk.replace(/<[^>]+>/g, ''),
            disable_web_page_preview: true,
            ...(isLast && params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
          });
          lastMessageId = fallbackRes?.message_id;
          continue;
        } catch (fallbackErr) {
          return {
            ok: false,
            error: fallbackErr instanceof Error ? fallbackErr.message : 'فشل الإرسال عبر تليجرام.',
          };
        }
      }
      return { ok: false, error: msg };
    }
  }

  return { ok: true, messageId: lastMessageId };
}

export async function configureTelegramBotAndWebhook(options: {
  botTokenInput?: string;
  groupChatIdInput?: string;
  groupInviteLinkInput?: string;
  sheikhChatIdInput?: string;
  enabled?: boolean;
  originUrl?: string | null;
  actorLabel?: string;
}): Promise<{
  ok: boolean;
  botUsername: string;
  botLink: string;
  webhookUrl: string | null;
  webhookSet: boolean;
  webhookWarning?: string;
}> {
  const settings = await getMessagingSettings();
  const nextToken =
    typeof options.botTokenInput === 'string' && options.botTokenInput.trim()
      ? options.botTokenInput.trim()
      : getEffectiveTelegramBotToken(settings);

  if (!nextToken) {
    throw new Error('يرجى إدخال رمز التوكن الخاص بالبوت (TELEGRAM_BOT_TOKEN) أولاً.');
  }
  if (!validateTelegramBotTokenFormat(nextToken)) {
    throw new Error('صيغة TELEGRAM_BOT_TOKEN غير صحيحة — يجب أن تكون مثل 123456789:ABCdef...');
  }

  const prevGroupChatId = settings.telegram_group_chat_id || DEFAULT_TELEGRAM_GROUP_CHAT_ID;
  let nextGroupChatId = prevGroupChatId;
  if (typeof options.groupChatIdInput === 'string') {
    const cleanGroup = normalizeArabicDigits(options.groupChatIdInput).trim();
    if (!cleanGroup) {
      nextGroupChatId = DEFAULT_TELEGRAM_GROUP_CHAT_ID;
    } else if (!validateTelegramChatIdFormat(cleanGroup)) {
      throw new Error('صيغة معرّف جروب التليجرام (TELEGRAM_GROUP_CHAT_ID) غير صالحة — يجب أن يكون رقماً مثل -5257221189 أو -1001234567890.');
    } else {
      nextGroupChatId = cleanGroup;
    }
  }

  let nextGroupInviteLink =
    nextGroupChatId !== prevGroupChatId ? null : settings.telegram_group_invite_link || null;
  if (typeof options.groupInviteLinkInput === 'string') {
    const cleanInvite = options.groupInviteLinkInput.trim();
    if (!cleanInvite) {
      nextGroupInviteLink = null;
    } else if (!isValidTelegramInviteLink(cleanInvite)) {
      throw new Error('صيغة رابط دعوة جروب التليجرام غير صالحة — يجب أن يبدأ بـ https://t.me/+... أو https://t.me/...');
    } else {
      nextGroupInviteLink = cleanInvite;
    }
  }

  let nextSheikhChatId = settings.telegram_sheikh_chat_id || null;
  if (typeof options.sheikhChatIdInput === 'string') {
    const cleanSheikh = normalizeArabicDigits(options.sheikhChatIdInput).trim();
    if (!cleanSheikh) {
      nextSheikhChatId = null;
    } else if (!validateTelegramChatIdFormat(cleanSheikh)) {
      throw new Error('صيغة معرّف محادثة الشيخ على تليجرام غير صالحة.');
    } else {
      nextSheikhChatId = cleanSheikh;
    }
  }

  const me = await callTelegramApi<{ id: number; username?: string; first_name?: string }>(nextToken, 'getMe');
  const botUsername = String(me?.username || '').trim();
  if (!botUsername) {
    throw new Error('تعذر جلب اسم مستخدم البوت من تليجرام.');
  }

  const webhookSecret =
    settings.telegram_webhook_secret && settings.telegram_webhook_secret.trim().length >= 16
      ? settings.telegram_webhook_secret.trim()
      : crypto.randomBytes(24).toString('hex');

  const nextEnabled = options.enabled === undefined ? 1 : options.enabled ? 1 : 0;

  let webhookUrl: string | null = null;
  let webhookSet = false;
  let webhookWarning: string | undefined;

  const trimmedOrigin = (options.originUrl || '').trim().replace(/\/+$/, '');
  if (trimmedOrigin.startsWith('https://')) {
    webhookUrl = `${trimmedOrigin}/api/telegram/webhook`;
    await callTelegramApi(nextToken, 'setWebhook', {
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ['message'],
    });
    webhookSet = true;
  } else {
    webhookWarning =
      'تم حفظ التوكن والتحقق من البوت بنجاح، لكن تفعيل Webhook التلقائي يتطلب رابط HTTPS عام (مثل النشر على Vercel أو دومين بشهادة SSL).';
  }

  await callTelegramApi(nextToken, 'setMyCommands', {
    commands: [
      { command: 'start', description: 'ربط رقم الهاتف وتفعيل استلام التقارير' },
      { command: 'report', description: 'عرض أحدث تقرير أسبوعي للطالب' },
      { command: 'id', description: 'عرض معرّف الجروب (chat.id) لربطه بالمنصة' },
    ],
  }).catch(() => undefined);

  const now = new Date().toISOString();
  await db.run(
    `UPDATE whatsapp_settings SET
       telegram_bot_token = ?,
       telegram_bot_username = ?,
       telegram_webhook_secret = ?,
       telegram_enabled = ?,
       telegram_sheikh_chat_id = ?,
       telegram_group_chat_id = ?,
       telegram_group_invite_link = ?,
       updated_at = ?
     WHERE id = 1`,
    nextToken,
    botUsername,
    webhookSecret,
    nextEnabled,
    nextSheikhChatId,
    nextGroupChatId,
    nextGroupInviteLink,
    now
  );

  if (!nextGroupInviteLink && nextGroupChatId) {
    await resolveTelegramGroupInviteLink(
      {
        ...settings,
        telegram_bot_token: nextToken,
        telegram_group_chat_id: nextGroupChatId,
        telegram_group_invite_link: null,
      },
      { forceRefresh: true }
    ).catch(() => undefined);
  }

  await logAudit({
    actorType: 'sheikh',
    actorLabel: options.actorLabel || 'فضيلة الشيخ المالك',
    action: 'telegram_bot_configured',
    targetType: 'telegram_bot',
    targetId: botUsername,
    details: `البوت: @${botUsername} | الجروب: ${nextGroupChatId || 'غير محدد'} | Webhook: ${webhookSet ? webhookUrl : 'في انتظار رابط HTTPS'}`,
  });

  broadcastCommunityEvent('platform:data_changed', { reason: 'telegram_bot_configured' });

  return {
    ok: true,
    botUsername,
    botLink: `https://t.me/${botUsername}`,
    webhookUrl,
    webhookSet,
    webhookWarning,
  };
}

export async function verifyTelegramWebhookSecret(headerSecret?: string): Promise<boolean> {
  const settings = await getMessagingSettings();
  const expected = (settings.telegram_webhook_secret || '').trim();
  if (!expected) return true;
  const provided = String(headerSecret || '').trim();
  if (!provided) return false;
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(provided, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function buildPhoneMatchKeys(raw: string | null | undefined): Set<string> {
  const keys = new Set<string>();
  if (!raw) return keys;
  const ascii = normalizeArabicDigits(String(raw)).trim();
  const digits = ascii.replace(/\D/g, '');
  if (digits.length < 7) return keys;

  keys.add(digits);
  const unified = normalizeUnifiedParentPhone(digits);
  if (unified) {
    keys.add(unified);
  }
  const normalized = normalizePhoneForMatch(digits);
  if (normalized) {
    keys.add(normalized);
    if (normalized.startsWith('20') && normalized.length >= 12) {
      keys.add('0' + normalized.slice(2));
    }
  }
  // Explicitly strip +2 / 20 / 0020 prefixes and compare last 10 digits
  let stripped = digits;
  if (stripped.startsWith('0020')) stripped = stripped.slice(4);
  else if (stripped.startsWith('20')) stripped = stripped.slice(2);
  else if (stripped.startsWith('2') && stripped.length >= 11) stripped = stripped.slice(1);
  if (stripped.startsWith('0')) stripped = stripped.slice(1);
  if (stripped.length >= 10) {
    const last10 = stripped.slice(-10);
    keys.add('s10:' + last10);
    keys.add('0' + last10);
  } else if (digits.length >= 10) {
    keys.add('s10:' + digits.slice(-10));
  }
  return keys;
}

function phonesMatch(rawA: string | null | undefined, rawB: string | null | undefined): boolean {
  const keysA = buildPhoneMatchKeys(rawA);
  if (keysA.size === 0) return false;
  const keysB = buildPhoneMatchKeys(rawB);
  for (const k of keysA) {
    if (keysB.has(k)) return true;
  }
  return false;
}

const SHARE_PHONE_KEYBOARD = {
  keyboard: [[{ text: '📱 مشاركة رقم الهاتف لتفعيل التقارير', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface TelegramWebhookMessage {
  message_id?: number;
  from?: {
    id?: number;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  chat?: {
    id?: number | string;
    type?: string;
    title?: string;
  };
  text?: string;
  contact?: {
    phone_number?: string;
    user_id?: number;
    first_name?: string;
  };
}

export async function handleTelegramWebhookUpdate(update: unknown): Promise<{
  handled: boolean;
  action?: string;
}> {
  const payload = update as { message?: TelegramWebhookMessage } | null;
  const msg = payload?.message;
  if (!msg?.chat?.id) {
    return { handled: false };
  }

  const settings = await getMessagingSettings();
  const botToken = getEffectiveTelegramBotToken(settings);
  if (!botToken) {
    return { handled: false };
  }

  const chatId = String(msg.chat.id);
  const chatType = String(msg.chat.type || 'private');
  const text = String(msg.text || '').trim();
  const tgUsername = msg.from?.username
    ? `@${msg.from.username}`
    : [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ').trim() || null;

  if (chatType === 'group' || chatType === 'supergroup') {
    const effectiveGroupId = getEffectiveTelegramGroupChatId(settings);
    if (chatId === effectiveGroupId && !settings.telegram_group_invite_link) {
      await resolveTelegramGroupInviteLink(settings, { forceRefresh: true }).catch(() => undefined);
    }
    if (/^\/(id|chatid|start)(?:@\w+)?\b/i.test(text)) {
      const groupTitle = msg.chat.title ? ` (${escapeHtml(msg.chat.title)})` : '';
      await sendTelegramMessage({
        botToken,
        chatId,
        isPreformattedHtml: true,
        text:
          `🕌 <b>${PLATFORM_BRAND_NAME}</b>\n\n` +
          `🆔 رقم معرّف هذا الجروب${groupTitle} (<code>chat.id</code>):\n` +
          `<code>${escapeHtml(chatId)}</code>\n\n` +
          `انسخ هذا الرقم والصقه في خانة <b>معرّف جروب التليجرام (TELEGRAM_GROUP_CHAT_ID)</b> داخل صفحة <b>الربط والتقارير</b> لاستلام قائمة الغياب اليومي والتنبيهات العامة تلقائياً.`,
      });
      return { handled: true, action: 'group_chatid_sent' };
    }
    return { handled: false };
  }

  if (/^\/id\b/i.test(text)) {
    await sendTelegramMessage({
      botToken,
      chatId,
      isPreformattedHtml: true,
      text:
        `🆔 معرّف محادثتك الحالية هو: <code>${escapeHtml(chatId)}</code>\n` +
        `للحصول على معرّف جروب التليجرام، أضف البوت داخل الجروب واكتب الأمر <code>/id</code> هناك.`,
    });
    return { handled: true, action: 'private_chatid_sent' };
  }

  if (/^\/start\b/i.test(text) || /^\/help\b/i.test(text)) {
    const startArgMatch = /^\/start\s+(\S+)/i.exec(text);
    const startParam = startArgMatch?.[1]?.trim() || '';
    if (startParam.startsWith('st_')) {
      const tokenStudentId = verifyStudentTelegramStartToken(startParam);
      if (tokenStudentId) {
        const targetStudent = await db.get<{
          id: number;
          full_name: string;
          student_code: string | null;
          group_name: string | null;
        }>(
          `SELECT u.id, u.full_name, u.student_code, g.name as group_name
           FROM users u
           LEFT JOIN groups g ON g.id = u.group_id
           WHERE u.id = ? AND u.role = 'student' AND u.status = 'active'`,
          tokenStudentId
        );
        if (targetStudent) {
          const linkedAt = new Date().toISOString();
          await db.run(
            `UPDATE users
             SET telegram_chat_id = ?, telegram_username = ?, telegram_linked_at = ?, updated_at = ?
             WHERE id = ?`,
            chatId,
            tgUsername,
            linkedAt,
            linkedAt,
            targetStudent.id
          );
          await logAudit({
            actorType: 'student',
            actorId: targetStudent.id,
            actorLabel: targetStudent.full_name,
            action: 'telegram_student_deep_linked',
            targetType: 'telegram_chat',
            targetId: chatId,
            details: `تم ربط الطالب ${targetStudent.full_name} مباشرة من زر المنصة`,
          });
          broadcastCommunityEvent('platform:data_changed', {
            reason: 'telegram_student_linked',
            studentId: targetStudent.id,
          });
          await sendTelegramMessage({
            botToken,
            chatId,
            isPreformattedHtml: true,
            text:
              `✅ <b>تم ربط حسابك في ${PLATFORM_BRAND_NAME} بنجاح!</b>\n\n` +
              `👤 الطالب: <b>${escapeHtml(targetStudent.full_name)}</b>${
                targetStudent.student_code ? ` (${escapeHtml(targetStudent.student_code)})` : ''
              }${targetStudent.group_name ? `\n📚 الحلقة: ${escapeHtml(targetStudent.group_name)}` : ''}\n\n` +
              `🔔 ستصلك التقارير الأسبوعية المفصلة تلقائياً هنا في مواعيدها المحددة.\n` +
              `📊 يمكنك في أي وقت إرسال /report لعرض أحدث تقرير الآن.`,
            replyMarkup: { remove_keyboard: true },
          });
          return { handled: true, action: 'student_deep_linked' };
        }
      }
    }

    const existingLinked = await db.all<{ full_name: string; student_code: string | null }>(
      `SELECT full_name, student_code FROM users WHERE role = 'student' AND status = 'active' AND telegram_chat_id = ?`,
      chatId
    );
    const linkedSuffix =
      existingLinked.length > 0
        ? `\n\n✅ <b>الأبناء المربوطون حالياً بهذا الحساب:</b>\n${existingLinked
            .map((s) => `• ${escapeHtml(s.full_name)}${s.student_code ? ` (${escapeHtml(s.student_code)})` : ''}`)
            .join('\n')}\n\nيمكنكم إرسال /report لعرض أحدث تقرير الآن، أو مشاركة رقم هاتف آخر لإضافة طالب جديد.`
        : '';

    await sendTelegramMessage({
      botToken,
      chatId,
      isPreformattedHtml: true,
      text:
        `السلام عليكم ورحمة الله وبركاته 🌿\n` +
        `أهلاً بكم في بوت متابعة <b>${PLATFORM_BRAND_NAME}</b>.\n\n` +
        `لربط حسابكم بملفات أبنائكم واستلام التقارير الأسبوعية المفصلة تلقائياً، يُرجى الضغط على زر:\n` +
        `<b>«📱 مشاركة رقم الهاتف لتفعيل التقارير»</b> بالأسفل، أو كتابة رقم هاتف ولي الأمر المسجل في المنصة (مثال: <code>01012345678</code>).` +
        linkedSuffix,
      replyMarkup: SHARE_PHONE_KEYBOARD,
    });
    return { handled: true, action: 'start_welcome' };
  }

  if (/^\/report\b/i.test(text)) {
    const linkedStudents = await db.all<{ id: number; full_name: string }>(
      `SELECT id, full_name FROM users WHERE role = 'student' AND status = 'active' AND telegram_chat_id = ? ORDER BY id ASC`,
      chatId
    );
    if (linkedStudents.length === 0) {
      await sendTelegramMessage({
        botToken,
        chatId,
        isPreformattedHtml: true,
        text:
          `لم يتم ربط حسابكم بأي طالب بعد.\n` +
          `اضغط على زر <b>«📱 مشاركة رقم الهاتف لتفعيل التقارير»</b> بالأسفل أو اكتب رقم الهاتف المسجل في المنصة أولاً.`,
        replyMarkup: SHARE_PHONE_KEYBOARD,
      });
      return { handled: true, action: 'report_not_linked' };
    }

    for (const st of linkedStudents) {
      const built = await buildWeeklyStudentReport(st.id);
      await sendTelegramMessage({
        botToken,
        chatId,
        text: built.message,
      });
    }
    return { handled: true, action: 'report_sent' };
  }

  let candidatePhone = '';
  if (msg.contact?.phone_number) {
    if (msg.contact.user_id && msg.from?.id && Number(msg.contact.user_id) !== Number(msg.from.id)) {
      await sendTelegramMessage({
        botToken,
        chatId,
        isPreformattedHtml: true,
        text:
          `يُرجى مشاركة رقم هاتفك الشخصي عبر الضغط على زر <b>«📱 مشاركة رقم الهاتف لتفعيل التقارير»</b> أو كتابة رقم هاتفك يدوياً.`,
        replyMarkup: SHARE_PHONE_KEYBOARD,
      });
      return { handled: true, action: 'contact_mismatch_rejected' };
    }
    candidatePhone = String(msg.contact.phone_number);
  } else if (text && !text.startsWith('/')) {
    const digitsOnly = normalizeArabicDigits(text).replace(/[^\d]/g, '');
    if (digitsOnly.length >= 7 && digitsOnly.length <= 16) {
      candidatePhone = digitsOnly;
    }
  }

  if (!candidatePhone) {
    await sendTelegramMessage({
      botToken,
      chatId,
      isPreformattedHtml: true,
      text:
        `لتفعيل استلام تقارير الأبناء، يُرجى الضغط على زر <b>«📱 مشاركة رقم الهاتف لتفعيل التقارير»</b> بالأسفل أو إرسال رقم الهاتف المسجل في المنصة بالأرقام (مثال: <code>01012345678</code>).`,
      replyMarkup: SHARE_PHONE_KEYBOARD,
    });
    return { handled: true, action: 'prompted_for_phone' };
  }

  const allCandidates = await db.all<{
    id: number;
    role: string;
    full_name: string;
    student_code: string | null;
    phone: string | null;
    parent_relation: string | null;
    group_name: string | null;
  }>(
    `SELECT u.id, u.role, u.full_name, u.student_code, u.phone, u.parent_relation,
            g.name as group_name
     FROM users u
     LEFT JOIN groups g ON g.id = u.group_id
     WHERE u.status = 'active' AND u.role IN ('student', 'sheikh')
     ORDER BY u.id ASC`
  );

  const matchedSheikh = allCandidates.find((u) => u.role === 'sheikh' && phonesMatch(candidatePhone, u.phone));
  const matchedStudents = allCandidates.filter(
    (u) => u.role === 'student' && phonesMatch(candidatePhone, u.phone)
  );

  const now = new Date().toISOString();

  if (matchedSheikh) {
    await db.run(
      `UPDATE whatsapp_settings SET telegram_sheikh_chat_id = ?, updated_at = ? WHERE id = 1`,
      chatId,
      now
    );
  }

  if (matchedStudents.length > 0) {
    for (const st of matchedStudents) {
      await db.run(
        `UPDATE users
         SET telegram_chat_id = ?, telegram_username = ?, telegram_linked_at = ?, updated_at = ?
         WHERE id = ?`,
        chatId,
        tgUsername,
        now,
        now,
        st.id
      );
    }

    await logAudit({
      actorType: 'system',
      actorLabel: 'بوت تليجرام التلقائي',
      action: 'telegram_parent_linked',
      targetType: 'telegram_chat',
      targetId: chatId,
      details: `تم ربط ${matchedStudents.length} طالب (${matchedStudents.map((s) => s.full_name).join('، ')}) بالرقم ${candidatePhone}`,
    });

    broadcastCommunityEvent('platform:data_changed', {
      reason: 'telegram_parent_linked',
      count: matchedStudents.length,
    });

    const studentLines = matchedStudents
      .map(
        (s) =>
          `• <b>${escapeHtml(s.full_name)}</b>${s.student_code ? ` (${escapeHtml(s.student_code)})` : ''}${
            s.group_name ? ` — ${escapeHtml(s.group_name)}` : ''
          }`
      )
      .join('\n');

    await sendTelegramMessage({
      botToken,
      chatId,
      isPreformattedHtml: true,
      text:
        `✅ <b>تم الربط وتفعيل التقارير بنجاح!</b>\n\n` +
        `تم ربط حسابكم بملف ${matchedStudents.length > 1 ? 'الأبناء' : 'الطالب'}:\n` +
        `${studentLines}\n\n` +
        `🔔 ستصلكم التقارير الأسبوعية المفصلة تلقائياً هنا في مواعيدها المحددة.\n` +
        `📊 يتم الآن إرسال التقرير الأسبوعي الأول كعينة تجريبية، ويمكنكم في أي وقت إرسال /report لعرض أحدث تقرير.`,
      replyMarkup: { remove_keyboard: true },
    });

    for (const st of matchedStudents) {
      try {
        const built = await buildWeeklyStudentReport(st.id);
        const sampleReport = `📊 *التقرير الأسبوعي الأول (عينة تجريبية)*\n\n${built.message}`;
        const sendRes = await sendTelegramMessage({
          botToken,
          chatId,
          text: sampleReport,
        });
        await logMessagingMessage({
          jobType: 'telegram_student_instant_report',
          recipient: `tg:${chatId}`,
          recipientName: `تليجرام: ولي أمر ${st.full_name}`,
          studentId: st.id,
          messageBody: sampleReport,
          status: sendRes.ok ? 'sent' : 'failed',
          errorMessage: sendRes.error,
        });
      } catch (err) {
        await logTechnical(
          'warn',
          'telegram_webhook_trial_report',
          `تعذر إرسال العينة التجريبية للتقرير الأسبوعي للطالب ${st.full_name}`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    return { handled: true, action: 'students_linked' };
  }

  if (matchedSheikh) {
    await logAudit({
      actorType: 'sheikh',
      actorLabel: matchedSheikh.full_name,
      action: 'telegram_sheikh_linked',
      targetType: 'telegram_chat',
      targetId: chatId,
    });
    broadcastCommunityEvent('platform:data_changed', { reason: 'telegram_sheikh_linked' });
    await sendTelegramMessage({
      botToken,
      chatId,
      isPreformattedHtml: true,
      text:
        `✅ مرحباً فضيلة <b>${escapeHtml(matchedSheikh.full_name)}</b>!\n` +
        `تم ربط حساب تليجرام الخاص بكم (<code>${escapeHtml(chatId)}</code>) لاستلام تقارير الغياب اليومية تلقائياً.`,
      replyMarkup: { remove_keyboard: true },
    });
    return { handled: true, action: 'sheikh_linked' };
  }

  await sendTelegramMessage({
    botToken,
    chatId,
    isPreformattedHtml: true,
    text:
      `⚠️ عذراً، لم نجد طالباً مسجلاً في المنصة برقم الهاتف (<code>${escapeHtml(candidatePhone)}</code>).\n\n` +
      `• تأكد من تسجيل الرقم نفسه في رقم الهاتف المسجل للطالب داخل المنصة.\n` +
      `• أو أعد كتابة الرقم المسجل صحيحاً الآن.`,
    replyMarkup: SHARE_PHONE_KEYBOARD,
  });
  return { handled: true, action: 'phone_not_found' };
}

export async function testSendToTelegramGroup(options: {
  groupChatIdInput?: string;
  actorLabel?: string;
}): Promise<{ ok: boolean; chatId: string; messageId?: number }> {
  const settings = await getMessagingSettings();
  const botToken = getEffectiveTelegramBotToken(settings);
  if (!botToken) {
    throw new Error('يرجى إدخال وحفظ توكن بوت تليجرام (TELEGRAM_BOT_TOKEN) أولاً.');
  }

  const rawGroupId =
    typeof options.groupChatIdInput === 'string' && options.groupChatIdInput.trim()
      ? normalizeArabicDigits(options.groupChatIdInput).trim()
      : getEffectiveTelegramGroupChatId(settings);

  if (!rawGroupId) {
    throw new Error(
      'يرجى إدخال معرّف جروب التليجرام (TELEGRAM_GROUP_CHAT_ID) أولاً — أو اكتب /id داخل الجروب ليظهر لك الرقم.'
    );
  }
  if (!validateTelegramChatIdFormat(rawGroupId)) {
    throw new Error('صيغة معرّف جروب التليجرام غير صالحة (يجب أن يكون رقماً مثل -1001234567890).');
  }

  const cairo = getCairoHourMinute();
  const testMsg = [
    `🕌 *${PLATFORM_BRAND_NAME}*`,
    `✅ *رسالة اختبار الاتصال بجروب التليجرام*`,
    ``,
    `تم ربط هذا الجروب (المعرّف: ${rawGroupId}) بنجاح لاستلام:`,
    `• قائمة الغياب اليومي تلقائياً`,
    `• التنبيهات والإشعارات العامة من الإدارة`,
    ``,
    `🕒 توقيت القاهرة: ${cairo.dateStr} (${formatCairoTime12Ar(cairo.hour, cairo.minute)})`,
    `👤 تم الاختبار بواسطة: ${options.actorLabel || 'إدارة المنصة'}`,
  ].join('\n');

  const res = await sendTelegramMessage({
    botToken,
    chatId: rawGroupId,
    text: testMsg,
  });

  await logMessagingMessage({
    jobType: 'telegram_group_test',
    recipient: `tg:${rawGroupId}`,
    recipientName: 'اختبار جروب التليجرام',
    messageBody: testMsg,
    status: res.ok ? 'sent' : 'failed',
    errorMessage: res.error,
  });

  if (!res.ok) {
    throw new Error(res.error || 'تعذر الإرسال إلى جروب التليجرام — تأكد من إضافة البوت كعضو/مشرف داخل الجروب.');
  }

  if (typeof options.groupChatIdInput === 'string' && options.groupChatIdInput.trim()) {
    await db.run(
      'UPDATE whatsapp_settings SET telegram_group_chat_id = ?, updated_at = ? WHERE id = 1',
      rawGroupId,
      new Date().toISOString()
    );
  }

  await resolveTelegramGroupInviteLink(
    { ...settings, telegram_group_chat_id: rawGroupId },
    { forceRefresh: true, groupChatIdOverride: rawGroupId }
  ).catch(() => undefined);

  return { ok: true, chatId: rawGroupId, messageId: res.messageId };
}

export async function sendTelegramGroupNotification(params: {
  title: string;
  body: string;
  targetLabel?: string;
  actorLabel?: string;
  forceWithoutEnabledCheck?: boolean;
}): Promise<{ sent: boolean; skippedReason?: string; error?: string }> {
  const settings = await getMessagingSettings();
  const botToken = getEffectiveTelegramBotToken(settings);
  const groupChatId = getEffectiveTelegramGroupChatId(settings);

  if (!botToken) {
    return { sent: false, skippedReason: 'توكن بوت تليجرام غير مضاف.' };
  }
  if (!groupChatId) {
    return { sent: false, skippedReason: 'معرّف جروب التليجرام (TELEGRAM_GROUP_CHAT_ID) غير محدد.' };
  }
  if (!params.forceWithoutEnabledCheck && !settings.telegram_enabled) {
    return { sent: false, skippedReason: 'بوت تليجرام غير مفعّل.' };
  }

  const msgText = [
    `🕌 *${PLATFORM_BRAND_NAME}*`,
    `📢 *تنبيه عام: ${params.title.trim()}*`,
    params.targetLabel ? `👥 الفئة: ${params.targetLabel}` : '',
    ``,
    params.body.trim(),
    ``,
    `— ${params.actorLabel || 'إدارة المنصة'}`,
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

  const res = await sendTelegramMessage({
    botToken,
    chatId: groupChatId,
    text: msgText,
  });

  await logMessagingMessage({
    jobType: 'telegram_general_alert',
    recipient: `tg:${groupChatId}`,
    recipientName: `جروب التليجرام (${params.title.trim().slice(0, 40)})`,
    messageBody: msgText,
    status: res.ok ? 'sent' : 'failed',
    errorMessage: res.error,
  });

  return {
    sent: res.ok,
    error: res.error,
  };
}

export async function sendTelegramDailyAbsenceReports(options?: {
  force?: boolean;
  actorLabel?: string;
}): Promise<{
  executed: boolean;
  skippedReason?: string;
  date: string;
  groupSent: boolean;
  sheikhSent: boolean;
  parentAlertsSent: number;
  generalAlertsSent: number;
  failedCount: number;
  error?: string;
}> {
  const settings = await getMessagingSettings();
  const botToken = getEffectiveTelegramBotToken(settings);
  const groupChatId = getEffectiveTelegramGroupChatId(settings);
  const cairo = getCairoHourMinute();
  const todayCairo = cairo.dateStr;

  if (!botToken) {
    return {
      executed: false,
      skippedReason: 'لم يتم إدخال توكن بوت تليجرام (TELEGRAM_BOT_TOKEN) بعد.',
      date: todayCairo,
      groupSent: false,
      sheikhSent: false,
      parentAlertsSent: 0,
      generalAlertsSent: 0,
      failedCount: 0,
    };
  }

  if (!options?.force) {
    if (!settings.telegram_enabled) {
      return {
        executed: false,
        skippedReason: 'الإرسال عبر بوت تليجرام غير مفعّل.',
        date: todayCairo,
        groupSent: false,
        sheikhSent: false,
        parentAlertsSent: 0,
        generalAlertsSent: 0,
        failedCount: 0,
      };
    }
    if (!settings.daily_absence_enabled) {
      return {
        executed: false,
        skippedReason: 'إرسال تقرير الغياب اليومي معطل.',
        date: todayCairo,
        groupSent: false,
        sheikhSent: false,
        parentAlertsSent: 0,
        generalAlertsSent: 0,
        failedCount: 0,
      };
    }
    const targetHour = Number(settings.daily_absence_hour ?? 8);
    const targetMinute = Number(settings.daily_absence_minute ?? 30);
    if (cairo.hour < targetHour || (cairo.hour === targetHour && cairo.minute < targetMinute)) {
      return {
        executed: false,
        skippedReason: `لم يحن موعد الإرسال (${formatCairoTime12Ar(targetHour, targetMinute)} بتوقيت القاهرة)`,
        date: todayCairo,
        groupSent: false,
        sheikhSent: false,
        parentAlertsSent: 0,
        generalAlertsSent: 0,
        failedCount: 0,
      };
    }
    if (settings.telegram_last_daily_absence_date === todayCairo) {
      return {
        executed: false,
        skippedReason: 'تم إرسال تقارير الغياب عبر تليجرام لهذا اليوم مسبقاً.',
        date: todayCairo,
        groupSent: false,
        sheikhSent: false,
        parentAlertsSent: 0,
        generalAlertsSent: 0,
        failedCount: 0,
      };
    }
  }

  if (!groupChatId) {
    return {
      executed: false,
      skippedReason: 'يرجى تحديد معرّف جروب التليجرام (TELEGRAM_GROUP_CHAT_ID) لإرسال قائمة الغياب اليومي إلى الجروب.',
      date: todayCairo,
      groupSent: false,
      sheikhSent: false,
      parentAlertsSent: 0,
      generalAlertsSent: 0,
      failedCount: 0,
    };
  }

  const report = await buildDailyAbsenceReport(settings);

  // If today is an official holiday and this is an automatic scheduled run, notify the group with the holiday notice & mark done
  if (report.holidayTitle && !options?.force) {
    const holidayRes = await sendTelegramGroupNotification({
      title: `إجازة رسمية اليوم (${todayCairo})`,
      body: `📌 اليوم مسجل كعطلة رسمية: *${report.holidayTitle}*.\nلا يوجد تسجيل غياب تلقائي اليوم، وكل عام وأنتم بخير 🌿`,
      targetLabel: 'جميع الطلاب والمعلمين',
      actorLabel: 'النظام التلقائي',
    });
    if (holidayRes.sent) {
      await db.run(
        'UPDATE whatsapp_settings SET telegram_last_daily_absence_date = ?, updated_at = ? WHERE id = 1',
        todayCairo,
        new Date().toISOString()
      );
    }
    return {
      executed: holidayRes.sent,
      skippedReason: `اليوم عطلة رسمية: ${report.holidayTitle}`,
      date: todayCairo,
      groupSent: holidayRes.sent,
      sheikhSent: false,
      parentAlertsSent: 0,
      generalAlertsSent: holidayRes.sent ? 1 : 0,
      failedCount: holidayRes.sent ? 0 : 1,
      error: holidayRes.error,
    };
  }

  let groupSent = false;
  let generalAlertsSent = 0;
  let failedCount = 0;
  let firstError: string | undefined;

  // Fetch today's recent general broadcasts (if any) to append/ensure they are sent to the group
  const recentBroadcasts = await db.all<{ title: string; body: string; target_role: string | null }>(
    `SELECT DISTINCT title, body, target_role
     FROM notifications
     WHERE substr(created_at, 1, 10) = ? AND target_role IN ('student', 'teacher')
     ORDER BY id DESC
     LIMIT 3`,
    todayCairo
  );

  let groupReportText = report.message;
  if (recentBroadcasts.length > 0) {
    const alertLines = recentBroadcasts.map((n) => `• *${n.title}*: ${n.body}`);
    groupReportText += `\n\n📢 *التنبيهات العامة لليوم:*\n${alertLines.join('\n')}`;
    generalAlertsSent = recentBroadcasts.length;
  }

  // Send daily absence list + general alerts ONLY to TELEGRAM_GROUP_CHAT_ID
  const res = await sendTelegramMessage({
    botToken,
    chatId: groupChatId,
    text: groupReportText,
  });
  await logMessagingMessage({
    jobType: 'telegram_daily_absence_group',
    recipient: `tg:${groupChatId}`,
    recipientName: 'جروب التليجرام الرسمي (الغياب اليومي)',
    messageBody: groupReportText,
    status: res.ok ? 'sent' : 'failed',
    errorMessage: res.error,
  });
  if (res.ok) {
    groupSent = true;
  } else {
    failedCount++;
    firstError = res.error;
  }

  if (!options?.force && groupSent) {
    await db.run(
      'UPDATE whatsapp_settings SET telegram_last_daily_absence_date = ?, updated_at = ? WHERE id = 1',
      todayCairo,
      new Date().toISOString()
    );
  }

  if (groupSent) {
    await logAudit({
      actorType: options?.force ? 'sheikh' : 'system',
      actorLabel: options?.actorLabel || 'مجدول تليجرام اليومي',
      action: 'telegram_daily_absence_sent',
      targetType: 'telegram_daily',
      details: `التاريخ: ${todayCairo} | تم إرسال قائمة الغياب اليومي إلى جروب التليجرام فقط`,
    });
  } else if (failedCount > 0) {
    await logTechnical('warn', 'telegram_daily_absence', 'فشل إرسال قائمة الغياب اليومي إلى جروب التليجرام', firstError);
  }

  return {
    executed: groupSent,
    skippedReason: undefined,
    date: todayCairo,
    groupSent,
    sheikhSent: false,
    parentAlertsSent: 0,
    generalAlertsSent,
    failedCount,
    error: firstError,
  };
}

export async function sendTelegramWeeklyReportsToParents(options?: {
  force?: boolean;
  onlyStudentId?: number;
  actorLabel?: string;
}): Promise<{
  executed: boolean;
  skippedReason?: string;
  weekKey: string;
  totalLinked: number;
  sentCount: number;
  failedCount: number;
  errors: Array<{ studentName: string; error: string }>;
}> {
  const settings = await getMessagingSettings();
  const botToken = getEffectiveTelegramBotToken(settings);
  const cairo = getCairoHourMinute();
  const nowDay = getCairoDayOfWeek();
  const targetDay = Number(settings.weekly_reports_day ?? 5);
  const targetHour = Number(settings.weekly_reports_hour ?? 18);
  const isExactScheduledDayReady = nowDay === targetDay && cairo.hour >= targetHour;
  const isNextDayCatchup = nowDay === (targetDay + 1) % 7;
  const occurrenceDateStr =
    !options?.force && isNextDayCatchup && !isExactScheduledDayReady
      ? getDateDaysAgoCairo(1)
      : cairo.dateStr;
  const weekKey = getCairoWeekKeyForDate(occurrenceDateStr);

  if (!botToken) {
    return {
      executed: false,
      skippedReason: 'لم يتم إدخال توكن بوت تليجرام (TELEGRAM_BOT_TOKEN) بعد.',
      weekKey,
      totalLinked: 0,
      sentCount: 0,
      failedCount: 0,
      errors: [{ studentName: 'البوت', error: 'لم يتم إدخال TELEGRAM_BOT_TOKEN بعد.' }],
    };
  }

  if (!options?.force) {
    if (!settings.telegram_enabled) {
      return {
        executed: false,
        skippedReason: 'الإرسال عبر بوت تليجرام غير مفعّل.',
        weekKey,
        totalLinked: 0,
        sentCount: 0,
        failedCount: 0,
        errors: [],
      };
    }
    if (!settings.weekly_reports_enabled) {
      return {
        executed: false,
        skippedReason: 'التقارير الأسبوعية لولي الأمر معطلة.',
        weekKey,
        totalLinked: 0,
        sentCount: 0,
        failedCount: 0,
        errors: [],
      };
    }
    if (!isExactScheduledDayReady && !isNextDayCatchup) {
      return {
        executed: false,
        skippedReason: 'لم يحن الموعد الأسبوعي المحدد لإرسال التقارير.',
        weekKey,
        totalLinked: 0,
        sentCount: 0,
        failedCount: 0,
        errors: [],
      };
    }
    if (settings.telegram_last_weekly_report_week_key === weekKey) {
      return {
        executed: false,
        skippedReason: 'تم إرسال تقارير تليجرام لهذا الأسبوع بالفعل.',
        weekKey,
        totalLinked: 0,
        sentCount: 0,
        failedCount: 0,
        errors: [],
      };
    }
  }

  const students = options?.onlyStudentId
    ? await db.all<{
        id: number;
        full_name: string;
        parent_relation: string | null;
        telegram_chat_id: string | null;
      }>(
        `SELECT id, full_name, parent_relation, telegram_chat_id
         FROM users WHERE id = ? AND role = 'student'`,
        options.onlyStudentId
      )
    : await db.all<{
        id: number;
        full_name: string;
        parent_relation: string | null;
        telegram_chat_id: string | null;
      }>(
        `SELECT id, full_name, parent_relation, telegram_chat_id
         FROM users
         WHERE role = 'student' AND status = 'active' AND telegram_chat_id IS NOT NULL AND telegram_chat_id != ''
         ORDER BY id ASC`
      );

  if (options?.onlyStudentId && students.length > 0 && !students[0].telegram_chat_id) {
    return {
      executed: false,
      skippedReason: 'ولي أمر الطالب لم يربط حسابه ببوت تليجرام بعد.',
      weekKey,
      totalLinked: 0,
      sentCount: 0,
      failedCount: 0,
      errors: [
        {
          studentName: students[0].full_name,
          error: 'ولي أمر الطالب لم يربط حسابه ببوت تليجرام بعد — أرسل له رابط البوت ليضغط /start ويشارك رقمه.',
        },
      ],
    };
  }

  const built = await buildAllWeeklyStudentReportsMap(options?.onlyStudentId);

  let sentCount = 0;
  let failedCount = 0;
  const errors: Array<{ studentName: string; error: string }> = [];

  const linkedStudents = students.filter((st) => Boolean(st.telegram_chat_id && built.reportsByStudentId[st.id]));
  const BATCH_SIZE = 5;

  for (let i = 0; i < linkedStudents.length; i += BATCH_SIZE) {
    const chunk = linkedStudents.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      chunk.map(async (st) => {
        const chatId = st.telegram_chat_id!.trim();
        const message = built.reportsByStudentId[st.id].message;
        const recipientLabel =
          st.parent_relation === 'الطالب نفسه'
            ? `تليجرام: ${st.full_name}`
            : `تليجرام: ${st.parent_relation || 'ولي أمر'} ${st.full_name}`;
        const res = await sendTelegramMessage({
          botToken,
          chatId,
          text: message,
        });
        await logMessagingMessage({
          jobType: options?.onlyStudentId ? 'telegram_student_instant_report' : 'telegram_weekly_parent_report',
          recipient: `tg:${chatId}`,
          recipientName: recipientLabel,
          studentId: st.id,
          messageBody: message,
          status: res.ok ? 'sent' : 'failed',
          errorMessage: res.error,
        });
        return { st, res };
      })
    );

    for (const { st, res } of results) {
      if (res.ok) {
        sentCount++;
      } else {
        failedCount++;
        errors.push({ studentName: st.full_name, error: res.error || 'فشل الإرسال على تليجرام' });
      }
    }

    if (i + BATCH_SIZE < linkedStudents.length) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  if (!options?.force && !options?.onlyStudentId && (sentCount > 0 || linkedStudents.length === 0)) {
    await db.run(
      'UPDATE whatsapp_settings SET telegram_last_weekly_report_week_key = ?, updated_at = ? WHERE id = 1',
      weekKey,
      new Date().toISOString()
    );
  }

  await logAudit({
    actorType: options?.force ? 'sheikh' : 'system',
    actorLabel: options?.actorLabel || 'مجدول التقارير الأسبوعية على تليجرام',
    action: 'telegram_weekly_reports_sent',
    targetType: 'telegram_weekly',
    details: `الأسبوع: ${weekKey} | تم الإرسال: ${sentCount} | فشل: ${failedCount}`,
  });

  if (failedCount > 0) {
    await logTechnical(
      'warn',
      'telegram_weekly_parents',
      `تعذر إرسال ${failedCount} من تقارير تليجرام`,
      errors
        .slice(0, 5)
        .map((e) => `${e.studentName}: ${e.error}`)
        .join(' | ')
    ).catch(() => undefined);
  }

  return {
    executed: sentCount > 0 || (failedCount === 0 && linkedStudents.length === 0),
    skippedReason:
      linkedStudents.length === 0 ? 'لا يوجد أولياء أمور مربوطون ببوت تليجرام بعد.' : undefined,
    weekKey,
    totalLinked: linkedStudents.length,
    sentCount,
    failedCount,
    errors,
  };
}

export async function getTelegramStatusPayload() {
  const settings = await getMessagingSettings();
  const logs = await db.all<Record<string, unknown>>(
    `SELECT id, job_type, recipient, recipient_name, student_id, message_body, status, error_message, sent_at
     FROM whatsapp_message_logs
     WHERE job_type LIKE 'telegram_%' OR job_type = 'manual_test'
     ORDER BY id DESC
     LIMIT 60`
  );
  const studentsLinkedRow = await db.get<{
    telegram_linked: number;
    total: number;
  }>(
    `SELECT
      COALESCE(SUM(CASE WHEN telegram_chat_id IS NOT NULL AND telegram_chat_id != '' THEN 1 ELSE 0 END), 0) as telegram_linked,
      COUNT(*) as total
     FROM users
     WHERE role = 'student' AND status = 'active'`
  );

  const effectiveBotToken = Boolean(getEffectiveTelegramBotToken(settings));
  const effectiveGroupChatId = getEffectiveTelegramGroupChatId(settings);
  const hasEnvGroupChatId = Boolean(process.env.TELEGRAM_GROUP_CHAT_ID?.trim());

  return {
    runtime: {
      serverless: isServerlessRuntime(),
      persistentStorageReady: isPersistentStorageReady(),
    },
    settings: {
      id: settings.id,
      daily_absence_enabled: Boolean(settings.daily_absence_enabled),
      daily_absence_hour: settings.daily_absence_hour,
      daily_absence_minute: settings.daily_absence_minute,
      weekly_reports_enabled: Boolean(settings.weekly_reports_enabled),
      weekly_reports_day: settings.weekly_reports_day,
      weekly_reports_hour: settings.weekly_reports_hour,
      telegram_enabled: Boolean(settings.telegram_enabled),
      hasTelegramBotToken: effectiveBotToken,
      telegram_bot_username: settings.telegram_bot_username || '',
      telegram_sheikh_chat_id: settings.telegram_sheikh_chat_id || '',
      telegram_group_chat_id: settings.telegram_group_chat_id || DEFAULT_TELEGRAM_GROUP_CHAT_ID,
      telegram_group_invite_link: settings.telegram_group_invite_link || DEFAULT_TELEGRAM_GROUP_INVITE_LINK,
      effective_group_chat_id: effectiveGroupChatId,
      hasEnvGroupChatId,
      telegram_last_daily_absence_date: settings.telegram_last_daily_absence_date || null,
      telegram_last_weekly_report_week_key: settings.telegram_last_weekly_report_week_key || null,
      updated_at: settings.updated_at,
    },
    parentStats: {
      telegramLinkedStudents: Number(studentsLinkedRow?.telegram_linked || 0),
      totalActiveStudents: Number(studentsLinkedRow?.total || 0),
    },
    logs,
  };
}

let tgTickRunning = false;

export async function runScheduledTelegramCron(): Promise<{
  enabled: boolean;
  configured: boolean;
  cairoTime: string;
  skippedReason?: string;
  dailyAbsence: Awaited<ReturnType<typeof sendTelegramDailyAbsenceReports>> | null;
  weeklyReports: Awaited<ReturnType<typeof sendTelegramWeeklyReportsToParents>> | null;
}> {
  const cairo = getCairoHourMinute();
  const cairoTime = `${cairo.dateStr} ${String(cairo.hour).padStart(2, '0')}:${String(cairo.minute).padStart(2, '0')}`;
  const settings = await getMessagingSettings();
  const botToken = getEffectiveTelegramBotToken(settings);

  if (!settings.telegram_enabled || !botToken) {
    return {
      enabled: Boolean(settings.telegram_enabled),
      configured: Boolean(botToken),
      cairoTime,
      skippedReason: !botToken
        ? 'لم يتم إدخال توكن بوت تليجرام بعد.'
        : 'بوت تليجرام غير مفعّل بعد.',
      dailyAbsence: null,
      weeklyReports: null,
    };
  }

  if (tgTickRunning) {
    return {
      enabled: true,
      configured: true,
      cairoTime,
      skippedReason: 'يوجد فحص مجدول لبوت تليجرام قيد التنفيذ حالياً.',
      dailyAbsence: null,
      weeklyReports: null,
    };
  }

  tgTickRunning = true;
  try {
    const dailyAbsence = await sendTelegramDailyAbsenceReports({ force: false });
    const weeklyReports = await sendTelegramWeeklyReportsToParents({ force: false });
    return {
      enabled: true,
      configured: true,
      cairoTime,
      dailyAbsence,
      weeklyReports,
    };
  } finally {
    tgTickRunning = false;
  }
}
