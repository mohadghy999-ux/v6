import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  Send,
  Users,
  Wifi,
} from 'lucide-react';
import {
  apiRequest,
  formatArabicDateTime,
  formatCairo12HourTime,
  to12HourParts,
  to24Hour,
} from '../lib/api';
import type { DailyAbsencePreview, TelegramStatusPayload } from '../types';

interface TelegramReportsPanelProps {
  students: Array<{
    id: number;
    full_name: string;
    student_code: string;
    status: string;
    group_name?: string | null;
    points_balance?: number;
    telegram_chat_id?: string | null;
    telegram_username?: string | null;
    telegram_linked_at?: string | null;
    telegram_connect_url?: string | null;
  }>;
  initialStatus?: TelegramStatusPayload | null;
  onChanged?: () => void;
}

const WEEK_DAYS = [
  { value: 0, label: 'الأحد' },
  { value: 1, label: 'الإثنين' },
  { value: 2, label: 'الثلاثاء' },
  { value: 3, label: 'الأربعاء' },
  { value: 4, label: 'الخميس' },
  { value: 5, label: 'الجمعة' },
  { value: 6, label: 'السبت' },
];

export const TelegramReportsPanel: React.FC<TelegramReportsPanelProps> = ({
  students,
  initialStatus = null,
  onChanged,
}) => {
  const [statusData, setStatusData] = useState<TelegramStatusPayload | null>(initialStatus);
  const [dailyPreview, setDailyPreview] = useState<DailyAbsencePreview | null>(null);
  const [loading, setLoading] = useState(!initialStatus);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bot & Group Setup State
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [editingTelegramToken, setEditingTelegramToken] = useState(false);
  const [telegramGroupChatId, setTelegramGroupChatId] = useState(
    initialStatus?.settings.telegram_group_chat_id || '-5257221189'
  );
  const [telegramGroupInviteLink, setTelegramGroupInviteLink] = useState(
    initialStatus?.settings.telegram_group_invite_link || 'https://t.me/+HDiZSQu9EAdkYTZk'
  );
  const [telegramSheikhChatId, setTelegramSheikhChatId] = useState(
    initialStatus?.settings.telegram_sheikh_chat_id || ''
  );
  const [telegramEnabled, setTelegramEnabled] = useState(
    initialStatus ? Boolean(initialStatus.settings.telegram_enabled) : true
  );
  const [telegramWebhookUrl, setTelegramWebhookUrl] = useState<string | null>(null);
  const [copiedBotLink, setCopiedBotLink] = useState(false);
  const [copiedCronUrl, setCopiedCronUrl] = useState(false);
  const [copiedStudentLinkId, setCopiedStudentLinkId] = useState<number | null>(null);

  // Automated Schedule State
  const [dailyEnabled, setDailyEnabled] = useState(
    initialStatus ? Boolean(initialStatus.settings.daily_absence_enabled) : true
  );
  const [dailyHour, setDailyHour] = useState(Number(initialStatus?.settings.daily_absence_hour ?? 8));
  const [dailyMinute, setDailyMinute] = useState(Number(initialStatus?.settings.daily_absence_minute ?? 30));
  const [weeklyEnabled, setWeeklyEnabled] = useState(
    initialStatus ? Boolean(initialStatus.settings.weekly_reports_enabled) : true
  );
  const [weeklyDay, setWeeklyDay] = useState(Number(initialStatus?.settings.weekly_reports_day ?? 5));
  const [weeklyHour, setWeeklyHour] = useState(Number(initialStatus?.settings.weekly_reports_hour ?? 18));
  const [cronResultSummary, setCronResultSummary] = useState<string | null>(null);

  // Student Reports & Preview State
  const [studentFilter, setStudentFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [sendingTelegramStudentId, setSendingTelegramStudentId] = useState<number | null>(null);
  const [previewStudentId, setPreviewStudentId] = useState<string>('');
  const [previewText, setPreviewText] = useState<string | null>(null);

  // Direct Test Message State
  const [testChatId, setTestChatId] = useState('');
  const [testText, setTestText] = useState(
    'رسالة تجريبية من منصة الشيخ عمارة السعدني رحمه الله.'
  );

  const statusDataRef = useRef<TelegramStatusPayload | null>(initialStatus);

  const applySettingsDraft = useCallback((data: TelegramStatusPayload) => {
    setTelegramGroupChatId(data.settings.telegram_group_chat_id || '-5257221189');
    setTelegramGroupInviteLink(
      data.settings.telegram_group_invite_link || 'https://t.me/+HDiZSQu9EAdkYTZk'
    );
    setTelegramSheikhChatId(data.settings.telegram_sheikh_chat_id || '');
    setTelegramEnabled(Boolean(data.settings.telegram_enabled));
    setDailyEnabled(Boolean(data.settings.daily_absence_enabled));
    setDailyHour(Number(data.settings.daily_absence_hour ?? 8));
    setDailyMinute(Number(data.settings.daily_absence_minute ?? 30));
    setWeeklyEnabled(Boolean(data.settings.weekly_reports_enabled));
    setWeeklyDay(Number(data.settings.weekly_reports_day ?? 5));
    setWeeklyHour(Number(data.settings.weekly_reports_hour ?? 18));
  }, []);

  const loadStatus = useCallback(
    async (syncDraft = false) => {
      try {
        const [res, previewRes] = await Promise.all([
          apiRequest<TelegramStatusPayload>('/api/admin/telegram/status'),
          apiRequest<DailyAbsencePreview>('/api/admin/telegram/daily-absence-preview').catch(() => null),
        ]);
        statusDataRef.current = res;
        setStatusData(res);
        if (previewRes) {
          setDailyPreview(previewRes);
        }
        setError(null);
        if (syncDraft) {
          applySettingsDraft(res);
        }
      } catch (err) {
        if (!statusDataRef.current) {
          setError(err instanceof Error ? err.message : 'تعذر تحميل إعدادات بوت تليجرام.');
        }
      } finally {
        setLoading(false);
      }
    },
    [applySettingsDraft]
  );

  useEffect(() => {
    if (initialStatus) {
      statusDataRef.current = initialStatus;
      setStatusData(initialStatus);
      setLoading(false);
    }
  }, [initialStatus]);

  useEffect(() => {
    void loadStatus(true);
  }, [loadStatus]);

  const handleReconnectTelegram = async () => {
    setActionLoading('reconnect_telegram');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<TelegramStatusPayload & { ok: boolean }>(
        '/api/admin/telegram/reconnect',
        { method: 'POST' }
      );
      statusDataRef.current = res;
      setStatusData(res);
      if (res.connectionHealth?.webhookUrl) {
        setTelegramWebhookUrl(res.connectionHealth.webhookUrl);
      }
      if (res.connectionHealth?.connected) {
        setNotice(
          res.connectionHealth.mode === 'webhook'
            ? 'تم فحص وتثبيت اتصال تليجرام عبر Webhook بنجاح ✓'
            : 'تم فحص وتفعيل الاتصال المباشر المستمر مع تليجرام بنجاح ✓'
        );
      } else {
        setError(
          res.connectionHealth?.lastErrorMessage ||
            'تعذر تأكيد اتصال بوت تليجرام. تحقق من التوكن وتفعيل البوت.'
        );
      }
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فحص وإعادة تثبيت اتصال تليجرام.');
    } finally {
      setActionLoading(null);
    }
  };

  const hasTelegramToken = Boolean(statusData?.settings.hasTelegramBotToken);
  const liveTelegramEnabled = Boolean(statusData?.settings.telegram_enabled);
  const connectionHealth = statusData?.connectionHealth;
  const activeWebhookUrl =
    telegramWebhookUrl ||
    connectionHealth?.webhookUrl ||
    statusData?.settings.telegram_webhook_url ||
    null;
  const telegramBotUsername = statusData?.settings.telegram_bot_username || '';
  const telegramBotLink = telegramBotUsername ? `https://t.me/${telegramBotUsername}` : null;
  const effectiveGroupChatId =
    telegramGroupChatId.trim() || statusData?.settings.effective_group_chat_id || '';

  const activeStudents = students.filter((s) => s.status === 'active');
  const linkedStudentsCount =
    statusData?.parentStats.telegramLinkedStudents ??
    activeStudents.filter((s) => Boolean(s.telegram_chat_id)).length;

  const cronEndpointUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/cron/run` : '/api/cron/run';

  const handleSaveTelegramSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionLoading('telegram_setup');
    setError(null);
    setNotice(null);
    try {
      const trimmedToken = telegramBotToken.trim();
      if (!trimmedToken && !hasTelegramToken) {
        setError('يرجى إدخال TELEGRAM_BOT_TOKEN أولاً (من @BotFather على تليجرام).');
        return;
      }
      const res = await apiRequest<
        TelegramStatusPayload & {
          ok: boolean;
          botUsername: string;
          botLink: string;
          webhookUrl: string | null;
          webhookSet: boolean;
          webhookWarning?: string;
        }
      >('/api/admin/telegram/setup', {
        method: 'POST',
        body: JSON.stringify({
          ...(trimmedToken ? { telegram_bot_token: trimmedToken } : {}),
          telegram_group_chat_id: telegramGroupChatId.trim(),
          telegram_group_invite_link: telegramGroupInviteLink.trim(),
          telegram_sheikh_chat_id: telegramSheikhChatId.trim(),
          telegram_enabled: hasTelegramToken ? telegramEnabled : true,
        }),
      });
      setTelegramBotToken('');
      setEditingTelegramToken(false);
      setTelegramWebhookUrl(res.webhookUrl || null);
      statusDataRef.current = res;
      setStatusData(res);
      applySettingsDraft(res);
      if (res.webhookSet) {
        setNotice(
          `تم تفعيل بوت تليجرام (@${res.botUsername}) وربط Webhook بنجاح! يمكن الآن إرسال /id داخل الجروب أو مشاركة رابط البوت (${res.botLink}) مع الطلاب وأولياء الأمور.`
        );
      } else {
        setNotice(
          res.webhookWarning ||
            `تم التحقق من بوت تليجرام (@${res.botUsername}) وحفظ الإعدادات بنجاح.`
        );
      }
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ وتفعيل بوت تليجرام.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleTestGroupSend = async () => {
    setActionLoading('test_group');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<
        TelegramStatusPayload & {
          ok: boolean;
          groupChatId: string;
          messageId?: number;
        }
      >('/api/admin/telegram/test-group', {
        method: 'POST',
        body: JSON.stringify({
          telegram_group_chat_id: telegramGroupChatId.trim(),
        }),
      });
      statusDataRef.current = res;
      setStatusData(res);
      applySettingsDraft(res);
      setNotice(`تم إرسال رسالة الاختبار إلى جروب التليجرام (${res.groupChatId}) بنجاح ✓`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال رسالة الاختبار إلى الجروب.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleFetchGroupInviteLink = async () => {
    setActionLoading('fetch_group_invite');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<
        TelegramStatusPayload & {
          ok: boolean;
          inviteUrl: string;
          groupChatId: string;
        }
      >('/api/admin/telegram/fetch-group-invite', {
        method: 'POST',
        body: JSON.stringify({
          telegram_group_chat_id: telegramGroupChatId.trim(),
        }),
      });
      statusDataRef.current = res;
      setStatusData(res);
      applySettingsDraft(res);
      setNotice(`تم جلب وحفظ رابط انضمام الطلاب لجروب التليجرام (${res.groupChatId}) بنجاح ✓`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر جلب رابط دعوة جروب التليجرام تلقائياً.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSaveScheduleSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionLoading('save_schedule');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<TelegramStatusPayload & { ok: boolean }>(
        '/api/admin/telegram/settings',
        {
          method: 'PATCH',
          body: JSON.stringify({
            telegram_group_chat_id: telegramGroupChatId.trim(),
            telegram_group_invite_link: telegramGroupInviteLink.trim(),
            telegram_sheikh_chat_id: telegramSheikhChatId.trim(),
            telegram_enabled: telegramEnabled,
            daily_absence_enabled: dailyEnabled,
            daily_absence_hour: dailyHour,
            daily_absence_minute: dailyMinute,
            weekly_reports_enabled: weeklyEnabled,
            weekly_reports_day: weeklyDay,
            weekly_reports_hour: weeklyHour,
          }),
        }
      );
      statusDataRef.current = res;
      setStatusData(res);
      applySettingsDraft(res);
      setNotice('تم حفظ إعدادات الجدولة والربط مع جروب التليجرام بنجاح.');
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الجدولة.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleRunScheduledCronNow = async () => {
    setActionLoading('cron_tick');
    setError(null);
    setNotice(null);
    setCronResultSummary(null);
    try {
      const res = await apiRequest<
        TelegramStatusPayload & {
          ok: boolean;
          telegram?: {
            enabled: boolean;
            configured: boolean;
            cairoTime: string;
            skippedReason?: string;
            dailyAbsence?: {
              executed: boolean;
              skippedReason?: string;
              groupSent?: boolean;
              sheikhSent?: boolean;
              parentAlertsSent: number;
              failedCount: number;
              error?: string;
            } | null;
            weeklyReports?: {
              executed: boolean;
              skippedReason?: string;
              sentCount: number;
              failedCount: number;
              errors?: Array<{ studentName: string; error: string }>;
            } | null;
          };
        }
      >('/api/admin/telegram/cron-tick', { method: 'POST' });
      if (res.settings) {
        statusDataRef.current = res;
        setStatusData(res);
      }
      const t = res.telegram;
      if (!t || !t.enabled || !t.configured) {
        const msg = t?.skippedReason || 'بوت تليجرام غير مفعّل أو التوكن غير مضبوط.';
        setCronResultSummary(msg);
        setError(msg);
      } else {
        const tgDaily = t.dailyAbsence?.executed
          ? `الغياب اليومي: تم الإرسال إلى الجروب ✓`
          : `الغياب اليومي: ${t.dailyAbsence?.error || t.dailyAbsence?.skippedReason || 'في انتظار الموعد'}`;
        const firstWeeklyErr = t.weeklyReports?.errors?.[0];
        const tgWeekly = t.weeklyReports?.executed
          ? `الأسبوعي: تم إرسال ${t.weeklyReports.sentCount}${
              t.weeklyReports.failedCount ? ` · فشل ${t.weeklyReports.failedCount}` : ''
            }`
          : firstWeeklyErr
          ? `الأسبوعي: ${firstWeeklyErr.studentName}: ${firstWeeklyErr.error}`
          : `الأسبوعي: ${t.weeklyReports?.skippedReason || 'في انتظار الموعد'}`;
        const summary = `توقيت القاهرة: ${t.cairoTime} — ${tgDaily} | ${tgWeekly}`;
        setCronResultSummary(summary);
        if (t.dailyAbsence?.error || firstWeeklyErr) {
          setError(
            t.dailyAbsence?.error || `${firstWeeklyErr?.studentName}: ${firstWeeklyErr?.error}`
          );
        } else {
          setNotice(summary);
        }
      }
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فحص وتشغيل الجدولة الآن.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendDailyAbsenceNow = async () => {
    setActionLoading('tg_daily_now');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<
        TelegramStatusPayload & {
          ok: boolean;
          result: {
            executed: boolean;
            skippedReason?: string;
            groupSent: boolean;
            sheikhSent: boolean;
            parentAlertsSent: number;
            failedCount: number;
            error?: string;
          };
        }
      >('/api/admin/telegram/send-daily-absence', { method: 'POST' });
      statusDataRef.current = res;
      setStatusData(res);
      const r = res.result;
      if (r.groupSent) {
        setNotice('تم إرسال قائمة الغياب اليومي إلى جروب التليجرام بنجاح ✓');
      } else if (r.error || r.skippedReason) {
        setError(r.error || r.skippedReason || 'تعذر إرسال الغياب اليومي إلى جروب التليجرام.');
      }
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الغياب اليومي عبر تليجرام.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendWeeklyNow = async (singleStudentId?: number) => {
    setActionLoading(singleStudentId ? 'tg_weekly_single' : 'tg_weekly_all');
    if (singleStudentId) setSendingTelegramStudentId(singleStudentId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<
        TelegramStatusPayload & {
          ok: boolean;
          result: {
            executed: boolean;
            skippedReason?: string;
            totalLinked: number;
            sentCount: number;
            failedCount: number;
            errors?: Array<{ studentName: string; error: string }>;
          };
        }
      >('/api/admin/telegram/send-weekly', {
        method: 'POST',
        body: JSON.stringify(singleStudentId ? { studentId: singleStudentId } : {}),
      });
      statusDataRef.current = res;
      setStatusData(res);
      const r = res.result;
      const firstErr = r.errors?.[0];
      if (r.sentCount === 0) {
        setError(
          firstErr
            ? `${firstErr.studentName}: ${firstErr.error}`
            : r.skippedReason || 'لا يوجد أولياء أمور مربوطون ببوت تليجرام بعد.'
        );
      } else {
        setNotice(
          `تم إرسال ${r.sentCount} تقرير أسبوعي عبر تليجرام بنجاح` +
            (r.failedCount ? ` · فشل ${r.failedCount}` : '')
        );
        if (r.failedCount > 0 && firstErr) {
          setError(`${firstErr.studentName}: ${firstErr.error}`);
        }
      }
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال التقارير الأسبوعية على تليجرام.');
    } finally {
      setActionLoading(null);
      setSendingTelegramStudentId(null);
    }
  };

  const handlePreviewWeekly = async () => {
    if (!previewStudentId) return;
    setActionLoading('preview');
    setError(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/telegram/preview-weekly/${previewStudentId}`
      );
      setPreviewText(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر معاينة التقرير.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendTestMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionLoading('test_msg');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<TelegramStatusPayload & { ok: boolean }>(
        '/api/admin/telegram/test-message',
        {
          method: 'POST',
          body: JSON.stringify({
            chatId: testChatId.trim() || undefined,
            message: testText.trim(),
          }),
        }
      );
      statusDataRef.current = res;
      setStatusData(res);
      setNotice('تم إرسال الرسالة التجريبية عبر تليجرام بنجاح.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الرسالة التجريبية.');
    } finally {
      setActionLoading(null);
    }
  };

  if (loading && !statusData) {
    return (
      <div className="rounded-3xl bg-white p-10 text-center text-sm text-slate-500 shadow-[0_8px_30px_-10px_rgba(15,23,42,0.05)]">
        جاري تحميل إعدادات بوت تليجرام والتقارير...
      </div>
    );
  }

  const visibleStudents =
    studentFilter === 'linked'
      ? students.filter((s) => Boolean(s.telegram_chat_id))
      : studentFilter === 'unlinked'
      ? students.filter((s) => !s.telegram_chat_id)
      : students;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-3xl border border-sky-200 bg-white p-6 shadow-[0_8px_30px_-10px_rgba(14,165,233,0.1)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#229ED9] text-white shadow-xs">
              <Send className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-slate-900">
                  الربط والتقارير — بوت تليجرام الآلي (100% مجاني)
                </h2>
                {hasTelegramToken && liveTelegramEnabled ? (
                  connectionHealth?.connected === false ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-3 py-0.5 text-xs font-extrabold text-rose-800">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      الاتصال متقطع — يلزم فحص الربط
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-0.5 text-xs font-extrabold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {connectionHealth?.mode === 'polling'
                        ? `متصل مباشر ${telegramBotUsername ? `(@${telegramBotUsername})` : ''}`
                        : connectionHealth?.mode === 'webhook'
                        ? `متصل (Webhook) ${telegramBotUsername ? `(@${telegramBotUsername})` : ''}`
                        : `البوت مفعّل ${telegramBotUsername ? `(@${telegramBotUsername})` : ''}`}
                    </span>
                  )
                ) : (
                  <span className="rounded-full bg-amber-100 px-3 py-0.5 text-xs font-extrabold text-amber-800">
                    {hasTelegramToken ? 'البوت موقوف مؤقتاً' : 'في انتظار ربط التوكن'}
                  </span>
                )}
                {statusData?.runtime?.cairoTime && (
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                    القاهرة: {statusData.runtime.cairoTime}
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                إرسال قائمة الغياب اليومي والتنبيهات العامة تلقائياً لجروب التليجرام، وإرسال تنبيهات الغياب والتقارير الأسبوعية المفصلة للطلاب وأولياء الأمور بدون أي بوابات خارجية.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={actionLoading === 'reconnect_telegram'}
              onClick={() => void handleReconnectTelegram()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-[#0077A8] hover:bg-sky-100 disabled:opacity-50 cursor-pointer"
            >
              {actionLoading === 'reconnect_telegram' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wifi className="h-3.5 w-3.5" />
              )}
              فحص وتثبيت الاتصال
            </button>
            <button
              type="button"
              onClick={() => void loadStatus(false)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              تحديث الحالة
            </button>
          </div>
        </div>
      </div>

      {connectionHealth?.lastErrorMessage && hasTelegramToken && liveTelegramEnabled && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm font-bold text-amber-900">
          ملاحظة اتصال تليجرام: {connectionHealth.lastErrorMessage}
        </div>
      )}

      {notice && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs sm:text-sm font-bold text-emerald-900">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm font-bold text-rose-800">
          {error}
        </div>
      )}

      {/* Step 1: Telegram Bot & Group Settings */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSaveTelegramSetup}
          className="rounded-3xl border border-sky-200 bg-white p-6 shadow-[0_8px_30px_-10px_rgba(14,165,233,0.08)] space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-[#229ED9]" />
              <h3 className="text-base font-extrabold text-slate-900">
                1) إعدادات بوت تليجرام وجروب الإدارة
              </h3>
            </div>
            {effectiveGroupChatId && (
              <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-bold text-[#0077A8] font-mono-num" dir="ltr">
                {effectiveGroupChatId}
              </span>
            )}
          </div>

          {/* Bot Token */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              توكن بوت تليجرام (<span className="font-mono-num" dir="ltr">TELEGRAM_BOT_TOKEN</span> من @BotFather)
            </label>
            {hasTelegramToken && !editingTelegramToken ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-900">
                  <KeyRound className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>
                    التوكن محفوظ ومفعّل {telegramBotUsername ? `(@${telegramBotUsername})` : '✓'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingTelegramToken(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                >
                  <Edit3 className="h-3 w-3" />
                  تغيير التوكن
                </button>
              </div>
            ) : (
              <input
                type="password"
                dir="ltr"
                placeholder="123456789:AAEhBOweik..."
                value={telegramBotToken}
                onChange={(e) => setTelegramBotToken(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-mono-num focus:border-[#229ED9] focus:bg-white focus:outline-none"
              />
            )}
          </div>

          {/* TELEGRAM_GROUP_CHAT_ID + Test Group Button */}
          <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-extrabold text-sky-950">
                معرّف جروب التليجرام (<span className="font-mono-num" dir="ltr">TELEGRAM_GROUP_CHAT_ID</span>)
              </label>
              {statusData?.settings.hasEnvGroupChatId && !telegramGroupChatId.trim() && (
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-sky-800 border border-sky-200">
                  يستخدم قيمة البيئة الافتراضية
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                dir="ltr"
                placeholder="-5257221189"
                value={telegramGroupChatId}
                onChange={(e) => setTelegramGroupChatId(e.target.value)}
                className="flex-1 rounded-xl border border-sky-200 bg-white px-3.5 py-2.5 text-xs font-mono-num focus:border-[#229ED9] focus:outline-none"
              />
              <button
                type="button"
                disabled={actionLoading === 'test_group' || !hasTelegramToken || !effectiveGroupChatId}
                onClick={handleTestGroupSend}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {actionLoading === 'test_group' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                اختبار الإرسال للجروب
              </button>
            </div>

            <div className="pt-1 space-y-1.5">
              <label className="block text-[11px] font-extrabold text-sky-950">
                رابط دعوة انضمام الطلاب للجروب (يظهر لزر «دخول جروب التليجرام» في صفحة الطلاب)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  dir="ltr"
                  placeholder="https://t.me/+... (أو اضغط جلب تلقائياً بعد إضافة البوت مشرفاً)"
                  value={telegramGroupInviteLink}
                  onChange={(e) => setTelegramGroupInviteLink(e.target.value)}
                  className="flex-1 rounded-xl border border-sky-200 bg-white px-3.5 py-2 text-xs font-mono-num focus:border-[#229ED9] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={actionLoading === 'fetch_group_invite' || !hasTelegramToken || !effectiveGroupChatId}
                  onClick={handleFetchGroupInviteLink}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-300 bg-white px-3.5 py-2 text-xs font-extrabold text-[#0077A8] hover:bg-sky-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {actionLoading === 'fetch_group_invite' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  جلب رابط الجروب تلقائياً
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-white/90 border border-sky-100 p-2.5 text-[11px] leading-relaxed text-slate-700 space-y-1">
              <div className="font-bold text-sky-900">كيف تحصل على رقم الجروب أو رابط الدعوة تلقائياً؟</div>
              <div>
                أضف البوت إلى جروب التليجرام واجعله مشرفاً (Admin)، ثم اكتب الأمر{' '}
                <code className="rounded bg-sky-100 px-1.5 py-0.5 font-mono-num font-bold text-sky-900" dir="ltr">
                  /id
                </code>{' '}
                داخل الجروب؛ أو اضغط «جلب رابط الجروب تلقائياً» لتفعيل زر دخول الجروب للطلاب مباشرة.
              </div>
              <div className="text-[10px] text-slate-500">
                تُرسل قائمة الغياب اليومي والتنبيهات العامة تلقائياً إلى هذا الجروب عند تفعيل الجدولة أو الضغط على الإرسال.
              </div>
            </div>
          </div>

          {/* Optional Sheikh Private Chat ID */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              معرّف محادثة فضيلة الشيخ الخاصة (اختياري — <span className="font-mono-num" dir="ltr">chat_id</span>)
            </label>
            <input
              type="text"
              dir="ltr"
              placeholder="مثال: 987654321 (يمكن الحصول عليه بكتابة /myid للبوت)"
              value={telegramSheikhChatId}
              onChange={(e) => setTelegramSheikhChatId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-mono-num focus:border-[#229ED9] focus:bg-white focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-bold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={telegramEnabled}
              onChange={(e) => setTelegramEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#229ED9]"
            />
            تفعيل الإرسال التلقائي عبر بوت تليجرام (الغياب اليومي، التنبيهات العامة، والتقارير الأسبوعية)
          </label>

          {telegramBotLink && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="font-bold text-sky-950">رابط البوت المباشر لأولياء الأمور والطلاب:</div>
                <div className="font-mono-num text-[11px] text-[#0077A8] truncate" dir="ltr">
                  {telegramBotLink}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(telegramBotLink);
                    setCopiedBotLink(true);
                    window.setTimeout(() => setCopiedBotLink(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-sky-900 hover:bg-sky-50 cursor-pointer"
                >
                  {copiedBotLink ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                  {copiedBotLink ? 'تم النسخ' : 'نسخ'}
                </button>
                <a
                  href={telegramBotLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#229ED9] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#1C88BC]"
                >
                  <ExternalLink className="h-3 w-3" />
                  فتح
                </a>
              </div>
            </div>
          )}

          {activeWebhookUrl && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              Webhook الفعّال:{' '}
              <span className="font-mono-num font-bold" dir="ltr">
                {activeWebhookUrl}
              </span>
            </div>
          )}

          <button
            type="submit"
            disabled={actionLoading === 'telegram_setup'}
            className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[#229ED9] py-3 px-4 text-xs sm:text-sm font-extrabold text-white shadow-xs hover:bg-[#1C88BC] disabled:opacity-50 cursor-pointer"
          >
            {actionLoading === 'telegram_setup' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            {actionLoading === 'telegram_setup'
              ? 'جاري الحفظ وربط Webhook...'
              : 'حفظ إعدادات البوت والجروب وتفعيل Webhook'}
          </button>
        </form>

        {/* Step 2: Automated Cron & Schedule Settings */}
        <form
          onSubmit={handleSaveScheduleSettings}
          className="rounded-3xl border border-slate-100 bg-white p-6 shadow-[0_8px_30px_-10px_rgba(15,23,42,0.05)] space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-emerald-700" />
              <h3 className="text-base font-extrabold text-slate-900">
                2) جدولة التقارير الآلية بتوقيت القاهرة
              </h3>
            </div>

            {/* Daily Absence Schedule */}
            <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4 space-y-3">
              <label className="flex items-center justify-between gap-2 text-xs font-extrabold text-slate-800 cursor-pointer">
                <span>إرسال قائمة الغياب اليومي تلقائياً إلى جروب التليجرام فقط</span>
                <input
                  type="checkbox"
                  checked={dailyEnabled}
                  onChange={(e) => setDailyEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-700"
                />
              </label>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">الساعة (12 ساعة)</label>
                  <select
                    value={to12HourParts(dailyHour).hour12}
                    onChange={(e) =>
                      setDailyHour(to24Hour(Number(e.target.value), to12HourParts(dailyHour).period))
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num"
                  >
                    {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">الدقيقة</label>
                  <select
                    value={dailyMinute}
                    onChange={(e) => setDailyMinute(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-mono-num"
                  >
                    {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => (
                      <option key={m} value={m}>
                        {String(m).padStart(2, '0')}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">الفترة</label>
                  <select
                    value={to12HourParts(dailyHour).period}
                    onChange={(e) =>
                      setDailyHour(
                        to24Hour(to12HourParts(dailyHour).hour12, e.target.value as 'AM' | 'PM')
                      )
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold"
                  >
                    <option value="AM">صباحاً</option>
                    <option value="PM">مساءً</option>
                  </select>
                </div>
              </div>
              <div className="text-[11px] text-slate-500">
                الموعد المحدد:{' '}
                <strong className="text-slate-800">{formatCairo12HourTime(dailyHour, dailyMinute)}</strong>
                {statusData?.settings.telegram_last_daily_absence_date && (
                  <>
                    {' · '}آخر إرسال يومي:{' '}
                    <span className="font-mono-num">
                      {statusData.settings.telegram_last_daily_absence_date}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Weekly Student Reports Schedule */}
            <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4 space-y-3">
              <label className="flex items-center justify-between gap-2 text-xs font-extrabold text-slate-800 cursor-pointer">
                <span>إرسال التقرير الأسبوعي التفصيلي لأولياء الأمور</span>
                <input
                  type="checkbox"
                  checked={weeklyEnabled}
                  onChange={(e) => setWeeklyEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-700"
                />
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">يوم الإرسال الأسبوعي</label>
                  <select
                    value={weeklyDay}
                    onChange={(e) => setWeeklyDay(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    {WEEK_DAYS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    ساعة الإرسال (12 ساعة)
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={to12HourParts(weeklyHour).hour12}
                      onChange={(e) =>
                        setWeeklyHour(to24Hour(Number(e.target.value), to12HourParts(weeklyHour).period))
                      }
                      className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-mono-num"
                    >
                      {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                        <option key={h} value={h}>
                          {h}:00
                        </option>
                      ))}
                    </select>
                    <select
                      value={to12HourParts(weeklyHour).period}
                      onChange={(e) =>
                        setWeeklyHour(
                          to24Hour(to12HourParts(weeklyHour).hour12, e.target.value as 'AM' | 'PM')
                        )
                      }
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
                    >
                      <option value="AM">صباحاً</option>
                      <option value="PM">مساءً</option>
                    </select>
                  </div>
                </div>
              </div>
              {statusData?.settings.telegram_last_weekly_report_week_key && (
                <div className="text-[11px] text-slate-500">
                  آخر أسبوع تم إرسال تقاريره:{' '}
                  <span className="font-mono-num">
                    {statusData.settings.telegram_last_weekly_report_week_key}
                  </span>
                </div>
              )}
            </div>

            {/* External Cron Endpoint Info */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800">رابط الجدولة التلقائية (Cron):</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(cronEndpointUrl);
                    setCopiedCronUrl(true);
                    window.setTimeout(() => setCopiedCronUrl(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {copiedCronUrl ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                  {copiedCronUrl ? 'تم النسخ' : 'نسخ الرابط'}
                </button>
              </div>
              <div className="font-mono-num text-[10px] text-slate-500 truncate" dir="ltr">
                {cronEndpointUrl}
              </div>
            </div>

            {cronResultSummary && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-[11px] font-bold text-sky-950">
                {cronResultSummary}
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <button
              type="submit"
              disabled={actionLoading === 'save_schedule'}
              className="flex-1 rounded-2xl bg-emerald-700 py-3 px-4 text-xs sm:text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              {actionLoading === 'save_schedule' ? 'جاري الحفظ...' : 'حفظ إعدادات الجدولة'}
            </button>
            <button
              type="button"
              disabled={actionLoading === 'cron_tick'}
              onClick={handleRunScheduledCronNow}
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-sky-200 bg-[#F0F9FF] py-3 px-4 text-xs font-extrabold text-[#0077A8] hover:bg-[#E1F4FD] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {actionLoading === 'cron_tick' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Clock className="h-4 w-4" />
              )}
              فحص وتنفيذ الجدولة الآن
            </button>
          </div>
        </form>
      </div>

      {/* Step 3: Instant Daily Absence & Weekly Reports + Logs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-3xl border border-slate-100 bg-white p-6 shadow-[0_8px_30px_-10px_rgba(15,23,42,0.05)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#229ED9]" />
              <h3 className="text-base font-extrabold text-slate-900">إرسال فوري ومعاينة التقارير</h3>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-3 py-1 text-xs font-bold text-[#0077A8]">
              <Link2 className="h-3.5 w-3.5" />
              الطلاب المربوطون بتليجرام: {linkedStudentsCount} / {activeStudents.length}
            </span>
          </div>

          {/* Daily Absence Preview & Send to Group */}
          <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-slate-900">
                  قائمة الغياب اليومي ({dailyPreview?.date || 'اليوم'})
                </div>
                {dailyPreview && (
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    حاضر: {dailyPreview.presentCount} · غائب / لم يحضر:{' '}
                    {dailyPreview.absentCount + dailyPreview.unmarkedCount}
                    {dailyPreview.holidayTitle ? ` · إجازة: ${dailyPreview.holidayTitle}` : ''}
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={actionLoading === 'tg_daily_now' || !hasTelegramToken}
                onClick={handleSendDailyAbsenceNow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#229ED9] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#1C88BC] disabled:opacity-50 cursor-pointer"
              >
                {actionLoading === 'tg_daily_now' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                إرسال الغياب اليومي للجروب
              </button>
            </div>

            {dailyPreview && dailyPreview.absentStudents.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {dailyPreview.absentStudents.slice(0, 8).map((st) => (
                  <span
                    key={st.id}
                    className="rounded-lg border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-bold text-rose-800"
                  >
                    {st.full_name}
                  </span>
                ))}
                {dailyPreview.absentStudents.length > 8 && (
                  <span className="text-[11px] font-bold text-slate-500">
                    +{dailyPreview.absentStudents.length - 8} آخرين
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Bulk Weekly Send */}
          <button
            type="button"
            disabled={actionLoading === 'tg_weekly_all' || !hasTelegramToken}
            onClick={() => void handleSendWeeklyNow()}
            className="w-full flex items-center justify-center gap-2 rounded-2xl bg-[#00A8E8] py-3 px-4 text-xs font-extrabold text-white hover:bg-[#0094CD] disabled:opacity-50 cursor-pointer"
          >
            {actionLoading === 'tg_weekly_all' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileText className="h-4 w-4" />
            )}
            {actionLoading === 'tg_weekly_all'
              ? 'جاري الإرسال...'
              : 'إرسال التقارير الأسبوعية لجميع أولياء الأمور المربوطين بتليجرام'}
          </button>

          {/* Per-student Telegram List */}
          <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-slate-800">حالة ربط الطلاب وإرسال التقرير الفوري</div>
              <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setStudentFilter('all')}
                  className={`rounded-lg px-2.5 py-1 cursor-pointer ${
                    studentFilter === 'all' ? 'bg-[#229ED9] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  الكل ({students.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStudentFilter('linked')}
                  className={`rounded-lg px-2.5 py-1 cursor-pointer ${
                    studentFilter === 'linked' ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  مربوط ({students.filter((s) => Boolean(s.telegram_chat_id)).length})
                </button>
                <button
                  type="button"
                  onClick={() => setStudentFilter('unlinked')}
                  className={`rounded-lg px-2.5 py-1 cursor-pointer ${
                    studentFilter === 'unlinked' ? 'bg-amber-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  غير مربوط ({students.filter((s) => !s.telegram_chat_id).length})
                </button>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-200/70 rounded-xl border border-slate-200 bg-white">
              {visibleStudents.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">لا يوجد طلاب في هذا التصنيف.</div>
              ) : (
                visibleStudents.map((st) => (
                  <div key={st.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate flex flex-wrap items-center gap-1.5">
                        <span>{st.full_name}</span>
                        {st.telegram_chat_id ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-extrabold text-[#0077A8]">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            مربوط{st.telegram_username ? ` (${st.telegram_username})` : ''}
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                            غير مربوط بتليجرام
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                        {st.student_code}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!st.telegram_chat_id && (st.telegram_connect_url || telegramBotLink) && (
                        <button
                          type="button"
                          onClick={() => {
                            const link = st.telegram_connect_url || telegramBotLink || '';
                            if (!link) return;
                            void navigator.clipboard?.writeText(link);
                            setCopiedStudentLinkId(st.id);
                            setNotice(`تم نسخ رابط الربط المباشر للطالب ${st.full_name} — أرسله لولي الأمر على واتساب ليضغط Start في تليجرام.`);
                            window.setTimeout(() => setCopiedStudentLinkId((prev) => (prev === st.id ? null : prev)), 2500);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-bold text-[#0077A8] hover:bg-sky-100 cursor-pointer shrink-0"
                        >
                          {copiedStudentLinkId === st.id ? (
                            <Check className="h-3 w-3 text-emerald-700" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedStudentLinkId === st.id ? 'تم النسخ' : 'نسخ رابط الربط'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={
                          !st.telegram_chat_id ||
                          !hasTelegramToken ||
                          sendingTelegramStudentId === st.id
                        }
                        onClick={() => void handleSendWeeklyNow(st.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#229ED9] px-2.5 py-1.5 text-[11px] font-extrabold text-white hover:bg-[#1C88BC] disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        {sendingTelegramStudentId === st.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        إرسال التقرير
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Weekly Report Preview & Custom Message */}
          <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4 space-y-3">
            <div className="text-xs font-bold text-slate-800">معاينة التقرير الأسبوعي لطالب محدد</div>
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={previewStudentId}
                onChange={(e) => setPreviewStudentId(e.target.value)}
                className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="">اختر طالباً للمعاينة...</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.student_code}) —{' '}
                    {s.telegram_chat_id ? 'مربوط بتليجرام ✓' : 'غير مربوط بتليجرام'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!previewStudentId || actionLoading === 'preview'}
                onClick={handlePreviewWeekly}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
              >
                معاينة النص
              </button>
              <button
                type="button"
                disabled={!previewStudentId || !hasTelegramToken || actionLoading === 'tg_weekly_single'}
                onClick={() => void handleSendWeeklyNow(Number(previewStudentId))}
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#229ED9] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1C88BC] disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                إرسال تليجرام
              </button>
            </div>
            {previewText && (
              <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3.5 text-xs leading-relaxed text-slate-800 font-sans">
                {previewText}
              </pre>
            )}
          </div>
        </div>

        {/* Right Column: Quick Test Message + Logs */}
        <div className="space-y-6">
          <form
            onSubmit={handleSendTestMessage}
            className="rounded-3xl border border-slate-100 bg-white p-6 shadow-[0_8px_30px_-10px_rgba(15,23,42,0.05)] space-y-3"
          >
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-emerald-700" />
              <h3 className="text-base font-extrabold text-slate-900">إرسال رسالة مخصصة عبر تليجرام</h3>
            </div>
            <input
              type="text"
              dir="ltr"
              placeholder={
                effectiveGroupChatId
                  ? `معرّف الجروب أو المحادثة (الافتراضي: ${effectiveGroupChatId})`
                  : 'معرّف المحادثة أو الجروب (chat_id)'
              }
              value={testChatId}
              onChange={(e) => setTestChatId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2 text-xs font-mono-num focus:border-[#229ED9] focus:bg-white focus:outline-none"
            />
            <textarea
              rows={2}
              required
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#229ED9] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={actionLoading === 'test_msg' || !hasTelegramToken}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              {actionLoading === 'test_msg' ? 'جاري الإرسال...' : 'إرسال الرسالة الآن'}
            </button>
          </form>

          <div className="rounded-3xl border border-slate-100 bg-white p-6 shadow-[0_8px_30px_-10px_rgba(15,23,42,0.05)] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">سجل رسائل تليجرام المرسلة</h3>
              <span className="text-xs font-bold text-slate-500 font-mono-num">
                آخر {statusData?.logs.length || 0} رسالة
              </span>
            </div>

            {(statusData?.logs.length || 0) === 0 ? (
              <div className="rounded-2xl bg-[#F8FAFC] p-6 text-center text-xs text-slate-500">
                لم يتم إرسال رسائل عبر تليجرام بعد.
              </div>
            ) : (
              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs">
                {statusData?.logs.map((log) => (
                  <div key={log.id} className="py-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            log.status === 'sent'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {log.status === 'sent' ? 'تم الإرسال' : 'تعذر الإرسال'}
                        </span>
                        <span className="font-bold text-slate-900">
                          {log.job_type === 'telegram_daily_absence_group'
                            ? 'غياب يومي (جروب التليجرام / الشيخ)'
                            : log.job_type === 'telegram_daily_absence_parent'
                            ? 'تنبيه غياب لولي الأمر (تليجرام)'
                            : log.job_type === 'telegram_weekly_parent_report'
                            ? 'تقرير أسبوعي لولي الأمر (تليجرام)'
                            : log.job_type === 'telegram_student_instant_report'
                            ? 'تقرير فوري للطالب (تليجرام)'
                            : log.job_type === 'telegram_general_alert'
                            ? 'تنبيه عام للجروب (تليجرام)'
                            : log.job_type === 'telegram_group_test'
                            ? 'اختبار الإرسال لجروب التليجرام'
                            : 'رسالة اختبار / مخصصة'}
                        </span>
                        {log.recipient_name && <span className="text-slate-600">· {log.recipient_name}</span>}
                      </div>
                      <span className="text-[11px] text-slate-400">{formatArabicDateTime(log.sent_at)}</span>
                    </div>
                    <div className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                      {log.recipient}
                    </div>
                    {log.error_message && <div className="text-[11px] text-rose-600">{log.error_message}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
