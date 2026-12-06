import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ActivityEvent,
  AiChatMessage,
  AiProviderId,
  AutoCloserSettings,
  Campaign,
  ChatActionLog,
  Contact,
  DeliverabilitySettings,
  DncEntry,
  DomainDeliverabilityReport,
  InboxThread,
  LeadSegment,
  NavSection,
  NotificationSettings,
  PersonalKeyMode,
  PersonalKeysStatusResponse,
  ProviderTokenStatus,
  QueueJob,
  ReplyCategory,
  RotationSettings,
  SalesTechnique,
  SenderAccount,
  SendingWindowConfig,
  SentEmailRecord,
  UserProfile,
  WarmupLogEntry,
  WebhookSettings,
} from '../types/outreach';
import {
  cancelLeadDiscoveryJobApi,
  checkDomainDeliverabilityApi,
  classifyIncomingReply,
  deleteSalesTechniqueApi,
  DiscoveredLeadItem,
  discoverLeadsApi,
  draftSmartReply,
  enrichLeadWebsitesApi,
  fetchApiHealth,
  fetchPersonalKeysStatusApi,
  fetchSalesPlaybookApi,
  fetchTokenLimits,
  generateEmailVariation,
  generateLeadOffersApi,
  HealthStatus,
  LeadDiscoveryJobSnapshot,
  LeadDiscoverySource,
  loginUserApi,
  logoutUserApi,
  pollLeadDiscoveryJobApi,
  pushCrmWebhookApi,
  registerUserApi,
  researchSalesTechniquesApi,
  runWarmupCycleApi,
  savePersonalKeysApi,
  sendAgentCommand,
  startLeadDiscoveryJobApi,
  toggleSalesTechniqueApi,
  validateBatchEmailsApi,
} from '../services/aiService';
import {
  clearAccountAccessToken,
  fetchInboxMessagesFromGmail,
  GmailApiError,
  hasAccountAccessToken,
  markSmtpAccountActive,
  sendViaGmailApi,
  syncSmtpStatusFromServer,
} from '../services/gmailService';
import { authFetch, getMemorySessionToken, setMemorySessionToken } from '../services/sessionAuth';
import { renderTemplateVariables } from '../utils/contactParser';
import {
  playCampaignCompleteChime,
  playHotBuyerChime,
  triggerBrowserNotification,
} from '../utils/sound';

const WORKSPACE_CACHE_KEY = 'dmail_workspace_cache_v1';

export const DEFAULT_OPENROUTER_MODELS = [
  'openrouter/free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'google/gemma-3-27b-it:free',
  'deepseek/deepseek-r1:free',
  'qwen/qwen-2.5-72b-instruct:free',
];

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  notifyOnNewReply: true,
  notifyOnHotBuyerOnly: false,
  notifyOnCampaignComplete: true,
  browserPushEnabled: false,
  soundOnCampaignComplete: true,
};

export const DEFAULT_AUTO_CLOSER: AutoCloserSettings = {
  enabled: true,
  mode: 'draft_only',
  bookingUrl: '',
  minConfidence: 85,
  defaultClosingTechnique: 'Assumptive Two-Slot',
  autoFollowUpQuietDays: 4,
};

export const DEFAULT_WEBHOOKS: WebhookSettings = {
  enabled: false,
  url: '',
  pushHotBuyers: true,
  pushAllReplies: false,
};

export const DEFAULT_DELIVERABILITY: DeliverabilitySettings = {
  includeUnsubscribeLink: true,
  unsubscribeLabel: "If you'd prefer not to hear from me again, opt out here",
  autoWarmupEnabled: false,
  warmupDailyTargetPerAccount: 10,
};

const DEFAULT_SETTINGS: RotationSettings = {
  globalDailyCap: 10000,
  globalBatchCap: 50,
  minDelaySec: 30,
  maxDelaySec: 120,
  soundAlertsEnabled: true,
  autoHaltOnOptOut: true,
  aiRouting: {
    providerOrder: ['gemini', 'groq', 'opencode', 'ollama', 'openrouter'],
    openRouterAutoSwitch: true,
    openRouterModels: DEFAULT_OPENROUTER_MODELS,
    opencodeModel: '',
    ollamaBaseUrl: '',
    ollamaModel: '',
  },
  notifications: DEFAULT_NOTIFICATIONS,
  autoCloser: DEFAULT_AUTO_CLOSER,
  webhooks: DEFAULT_WEBHOOKS,
  deliverability: DEFAULT_DELIVERABILITY,
};

export interface ToastNotification {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error' | 'hot_buyer';
  title: string;
  message: string;
  threadId?: string;
}

export interface CustomEmailItem {
  email: string;
  first_name?: string;
  company?: string;
  subject: string;
  body: string;
}

interface OutreachContextValue {
  activeNav: NavSection;
  setActiveNav: (nav: NavSection) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  workspaceLoaded: boolean;
  geminiConfigured: boolean | null;
  aiHealth: HealthStatus | null;
  tokenLimits: ProviderTokenStatus[];
  currentUser: UserProfile | null;
  personalKeysStatus: PersonalKeysStatusResponse | null;
  refreshAiHealth: (force?: boolean) => Promise<void>;
  refreshTokenLimits: () => Promise<void>;
  refreshPersonalKeysStatus: () => Promise<void>;
  registerAccount: (params: {
    email: string;
    password: string;
    name?: string;
    cloneDefaultWorkspace?: boolean;
  }) => Promise<UserProfile>;
  loginAccount: (params: { email: string; password: string }) => Promise<UserProfile>;
  logoutAccount: () => Promise<void>;
  savePersonalKeys: (params: {
    keyMode?: PersonalKeyMode;
    geminiApiKey?: string | null;
    groqApiKey?: string | null;
    opencodeApiKey?: string | null;
    ollamaApiKey?: string | null;
    ollamaBaseUrl?: string | null;
    openrouterApiKey?: string | null;
  }) => Promise<void>;

  accounts: SenderAccount[];
  contacts: Contact[];
  segments: LeadSegment[];
  campaigns: Campaign[];
  queueJobs: QueueJob[];
  inboxThreads: InboxThread[];
  sentMessages: SentEmailRecord[];
  dncList: DncEntry[];
  warmupLogs: WarmupLogEntry[];
  activityFeed: ActivityEvent[];
  chatMessages: AiChatMessage[];
  chatBusy: boolean;
  salesPlaybook: SalesTechnique[];
  researchingSales: boolean;
  settings: RotationSettings;
  activeLeadJob: LeadDiscoveryJobSnapshot | null;

  queueStatus: 'idle' | 'running' | 'paused';
  countdownSeconds: number;
  activeSenderId: string | null;
  selectedThreadId: string | null;
  setSelectedThreadId: (id: string | null) => void;
  syncingInbox: boolean;
  lastInboxSyncAt: string | null;
  toasts: ToastNotification[];
  dismissToast: (id: string) => void;
  pushToast: (toast: Omit<ToastNotification, 'id'>) => void;

  // Actions
  updateSettings: (partial: Partial<RotationSettings>) => void;
  connectSmtpAccount: (params: {
    accountId: string;
    email: string;
    displayName: string;
    provider: 'gmail_app_password' | 'custom_smtp';
    smtpHost: string;
    smtpPort: number;
    imapHost?: string;
    imapPort?: number;
    imapVerified?: boolean;
    dailyLimit?: number;
    batchCap?: number;
  }) => void;
  updateAccount: (id: string, partial: Partial<SenderAccount>) => void;
  removeAccount: (id: string) => void;
  resetAccountHealth: (id: string) => void;
  checkAccountDns: (domainOrEmail: string, selectors?: string[]) => Promise<DomainDeliverabilityReport>;
  runWarmupCycle: (onlyAccountIds?: string[]) => Promise<WarmupLogEntry[]>;

  addContacts: (newContacts: Contact[]) => void;
  removeContact: (id: string) => void;
  bulkDeleteContacts: (contactIds: string[]) => void;
  bulkAddToDnc: (contactIds: string[], reason: string) => void;
  addToDnc: (email: string, reason: string, source?: DncEntry['source']) => void;
  removeFromDnc: (email: string) => void;

  saveSegment: (segment: Omit<LeadSegment, 'id' | 'createdAt'>) => LeadSegment;
  deleteSegment: (segmentId: string) => void;
  assignSegmentToContacts: (contactIds: string[], segmentName: string, tag?: string) => void;

  discoverAndAddLeads: (params: {
    query: string;
    industry: string;
    location: string;
    limit?: number;
    source?: LeadDiscoverySource;
    generateOffers?: boolean;
    offerContext?: string;
  }) => Promise<{
    addedCount: number;
    totalFound: number;
    sourcesQueried: string[];
    companiesScanned: number;
  }>;
  startHighVolumeLeadDiscovery: (params: {
    query: string;
    industry: string;
    location: string;
    limit: number;
    source?: LeadDiscoverySource;
    generateOffers?: boolean;
    offerContext?: string;
  }) => Promise<void>;
  cancelHighVolumeLeadDiscovery: () => Promise<void>;
  generateOffersForContacts: (
    contactIds: string[],
    offerContext: string,
  ) => Promise<{ updatedCount: number; providerUsed?: string }>;
  enrichContactsWithWebsites: (contactIds: string[]) => Promise<{ enrichedCount: number; providerUsed?: string }>;
  pushContactsToWebhook: (contactIds: string[], event?: string) => Promise<void>;
  validateWorkspaceContacts: (onlyUnvalidated?: boolean) => Promise<{
    validatedCount: number;
    validCount: number;
    riskyCount: number;
    invalidCount: number;
  }>;

  createCampaign: (campaign: Omit<Campaign, 'id' | 'sentCount' | 'repliedCount' | 'createdAt'>) => Campaign;
  updateCampaign: (campaignId: string, partial: Partial<Campaign>) => void;
  pauseCampaign: (campaignId: string) => void;
  resumeCampaign: (campaignId: string) => void;
  launchCampaign: (campaignId: string, scheduledStartAt?: string) => void;
  deleteCampaign: (campaignId: string) => void;
  queueCustomEmails: (params: {
    items: CustomEmailItem[];
    campaignName?: string;
    senderAccountIds?: string[];
    scheduleAt?: string;
    launchImmediately?: boolean;
  }) => { campaignId: string; queuedCount: number; skippedCount: number };
  toggleQueuePauseResume: () => void;
  clearCompletedQueue: () => void;

  syncInboxMessages: (manual?: boolean) => Promise<void>;
  markThreadRead: (threadId: string) => void;
  sendInboxReply: (threadId: string, body: string) => Promise<void>;
  sendDirectFollowUp: (params: {
    senderAccountId: string;
    toEmail: string;
    toName: string;
    company?: string;
    subject: string;
    body: string;
    threadId?: string;
  }) => Promise<void>;
  overrideThreadCategory: (threadId: string, category: ReplyCategory) => void;
  runAutoCloserOnUnreplied: () => Promise<number>;
  followUpQuietLeads: (daysThreshold?: number) => Promise<number>;

  sendChatCommand: (message: string) => Promise<void>;
  clearChatHistory: () => void;
  refreshSalesPlaybook: () => Promise<void>;
  researchAndTrainSales: (topic?: string) => Promise<{
    addedCount: number;
    updatedCount: number;
    researchSummary: string;
    sourceUrls: Array<{ title: string; uri: string }>;
  }>;
  toggleSalesTechnique: (id: string, enabled: boolean) => Promise<void>;
  deleteSalesTechnique: (id: string) => Promise<void>;
}

const OutreachContext = createContext<OutreachContextValue | null>(null);

function randomBetween(min: number, max: number): number {
  const lo = Math.max(5, Math.min(min, max));
  const hi = Math.max(lo, max);
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

export function isWithinSendingWindow(win?: SendingWindowConfig): boolean {
  if (!win || !win.enabled) return true;
  const localOffsetMin = -new Date().getTimezoneOffset();
  const targetOffsetMin =
    typeof win.timezoneOffsetMinutes === 'number' && Number.isFinite(win.timezoneOffsetMinutes)
      ? win.timezoneOffsetMinutes
      : localOffsetMin;
  const shifted = new Date(Date.now() + targetOffsetMin * 60000);
  const day = shifted.getUTCDay();
  if (win.weekdaysOnly && (day === 0 || day === 6)) {
    return false;
  }
  const hour = shifted.getUTCHours();
  const start = Math.min(23, Math.max(0, Number(win.startHour) || 0));
  const end = Math.min(24, Math.max(start + 1, Number(win.endHour) || 24));
  return hour >= start && hour < end;
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function OutreachProvider({ children }: { children: React.ReactNode }) {
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [personalKeysStatus, setPersonalKeysStatus] = useState<PersonalKeysStatusResponse | null>(null);
  const [aiHealth, setAiHealth] = useState<HealthStatus | null>(null);
  const [tokenLimits, setTokenLimits] = useState<ProviderTokenStatus[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);

  const [accounts, setAccounts] = useState<SenderAccount[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [segments, setSegments] = useState<LeadSegment[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [queueJobs, setQueueJobs] = useState<QueueJob[]>([]);
  const [inboxThreads, setInboxThreads] = useState<InboxThread[]>([]);
  const [sentMessages, setSentMessages] = useState<SentEmailRecord[]>([]);
  const [dncList, setDncList] = useState<DncEntry[]>([]);
  const [warmupLogs, setWarmupLogs] = useState<WarmupLogEntry[]>([]);
  const [activityFeed, setActivityFeed] = useState<ActivityEvent[]>([]);
  const [chatMessages, setChatMessages] = useState<AiChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [salesPlaybook, setSalesPlaybook] = useState<SalesTechnique[]>([]);
  const [researchingSales, setResearchingSales] = useState(false);
  const [settings, setSettings] = useState<RotationSettings>(DEFAULT_SETTINGS);
  const [activeLeadJob, setActiveLeadJob] = useState<LeadDiscoveryJobSnapshot | null>(null);

  const [queueStatus, setQueueStatus] = useState<'idle' | 'running' | 'paused'>('idle');
  const [countdownSeconds, setCountdownSeconds] = useState<number>(0);
  const [activeSenderId, setActiveSenderId] = useState<string | null>(null);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [syncingInbox, setSyncingInbox] = useState(false);
  const [lastInboxSyncAt, setLastInboxSyncAt] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const isExecutingJobRef = useRef(false);
  const isSyncingInboxRef = useRef(false);
  const rotationCursorRef = useRef(0);
  const leadJobTimerRef = useRef<number | null>(null);

  const refreshTokenLimits = useCallback(async () => {
    try {
      const res = await fetchTokenLimits();
      if (Array.isArray(res.providers)) {
        setTokenLimits(res.providers);
      }
    } catch {
      // Offline or transient failure
    }
  }, []);

  const refreshAiHealth = useCallback(async (force = false) => {
    try {
      const res = await fetchApiHealth(force);
      setAiHealth(res);
      if (Array.isArray(res.providerTokenStatuses)) {
        setTokenLimits(res.providerTokenStatuses);
      }
      setGeminiConfigured(res.geminiConfigured);
    } catch {
      setGeminiConfigured(false);
    }
  }, []);

  const refreshPersonalKeysStatus = useCallback(async () => {
    try {
      const res = await fetchPersonalKeysStatusApi();
      setPersonalKeysStatus(res);
    } catch {
      // Non-fatal
    }
  }, []);

  const refreshSalesPlaybook = useCallback(async () => {
    try {
      const res = await fetchSalesPlaybookApi();
      if (Array.isArray(res.techniques)) {
        setSalesPlaybook(res.techniques);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const hydrateWorkspaceData = useCallback(async (d: Record<string, unknown>) => {
    const todayStr = new Date().toDateString();
    const rawAccounts: SenderAccount[] = Array.isArray(d.accounts) ? (d.accounts as SenderAccount[]) : [];
    await syncSmtpStatusFromServer(rawAccounts).catch(() => {});

    const loadedAccounts: SenderAccount[] = rawAccounts.map((acc: SenderAccount) => {
      const isPreviousDay = Boolean(acc.lastSentAt && new Date(acc.lastSentAt).toDateString() !== todayStr);
      const nextHealth = !hasAccountAccessToken(acc.id)
        ? acc.health === 'paused'
          ? 'paused'
          : 'needs_reauth'
        : isPreviousDay && acc.health === 'rate_limited'
          ? 'healthy'
          : acc.health;
      return {
        ...acc,
        sentToday: isPreviousDay ? 0 : Number(acc.sentToday) || 0,
        batchSentCount: isPreviousDay ? 0 : Number(acc.batchSentCount) || 0,
        health: nextHealth,
      };
    });
    setAccounts(loadedAccounts);
    setContacts(
      Array.isArray(d.contacts)
        ? (d.contacts as Contact[]).map((c: Contact) => ({
            ...c,
            enriched_data: c.enriched_data && typeof c.enriched_data === 'object' ? c.enriched_data : {},
          }))
        : [],
    );
    setSegments(Array.isArray(d.segments) ? (d.segments as LeadSegment[]) : []);
    setCampaigns(Array.isArray(d.campaigns) ? (d.campaigns as Campaign[]) : []);
    const loadedJobs: QueueJob[] = Array.isArray(d.queueJobs)
      ? (d.queueJobs as QueueJob[]).map((j: QueueJob) => (j.status === 'sending' ? { ...j, status: 'queued' } : j))
      : [];
    setQueueJobs(loadedJobs);
    const loadedThreads: InboxThread[] = Array.isArray(d.inboxThreads) ? (d.inboxThreads as InboxThread[]) : [];
    setInboxThreads(loadedThreads);
    setSelectedThreadId(loadedThreads[0]?.id ?? null);

    const savedSent: SentEmailRecord[] = Array.isArray(d.sentMessages)
      ? (d.sentMessages as SentEmailRecord[])
      : [];
    const seenSentKeys = new Set<string>();
    for (const s of savedSent) {
      if (s.gmailMessageId) {
        seenSentKeys.add(s.gmailMessageId.replace(/^<|>$/g, '').trim());
      }
      seenSentKeys.add(
        `${s.senderAccountEmail.toLowerCase()}|${s.toEmail.toLowerCase()}|${s.subject.trim().toLowerCase()}|${s.sentAt.slice(0, 16)}`,
      );
    }
    const backfilledFromJobs: SentEmailRecord[] = [];
    for (const j of loadedJobs) {
      if (j.status !== 'sent') continue;
      const cleanId = j.gmailMessageId ? j.gmailMessageId.replace(/^<|>$/g, '').trim() : '';
      const sentAt = j.sentAt || new Date().toISOString();
      const senderEmail = j.senderEmail || '';
      const fp = `${senderEmail.toLowerCase()}|${j.contactEmail.toLowerCase()}|${j.subjectTemplate.trim().toLowerCase()}|${sentAt.slice(0, 16)}`;
      if ((cleanId && seenSentKeys.has(cleanId)) || seenSentKeys.has(fp)) continue;
      if (cleanId) seenSentKeys.add(cleanId);
      seenSentKeys.add(fp);
      backfilledFromJobs.push({
        id: cleanId ? `sent_${cleanId}` : `sent_job_${j.id}`,
        gmailMessageId: j.gmailMessageId,
        gmailThreadId: j.gmailThreadId,
        toName: j.contactName || j.contactEmail,
        toEmail: j.contactEmail,
        company: j.company || j.contactEmail.split('@')[1]?.split('.')[0] || 'Company',
        senderAccountId: j.pinnedSenderAccountId || '',
        senderAccountEmail: senderEmail,
        campaignId: j.campaignId,
        campaignName: j.campaignName,
        stepNumber: j.stepNumber,
        subject: j.subjectTemplate,
        body: j.bodyTemplate,
        sentAt,
        source: 'campaign',
      });
    }
    const mergedSent = [...savedSent, ...backfilledFromJobs]
      .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime())
      .slice(0, 1000);
    setSentMessages(mergedSent);

    setDncList(Array.isArray(d.dncList) ? (d.dncList as DncEntry[]) : []);
    setWarmupLogs(Array.isArray(d.warmupLogs) ? (d.warmupLogs as WarmupLogEntry[]) : []);
    setActivityFeed(Array.isArray(d.activityFeed) ? (d.activityFeed as ActivityEvent[]) : []);
    setChatMessages(Array.isArray(d.chatMessages) ? (d.chatMessages as AiChatMessage[]) : []);
    if (d.settings && typeof d.settings === 'object') {
      const sObj = d.settings as RotationSettings;
      const validProviders: AiProviderId[] = [
        'gemini',
        'groq',
        'opencode',
        'ollama',
        'openrouter',
      ];
      const rawOrder = Array.isArray(sObj.aiRouting?.providerOrder)
        ? sObj.aiRouting.providerOrder.filter((p): p is AiProviderId => validProviders.includes(p))
        : [];
      const mergedOrder = Array.from(
        new Set([...rawOrder, ...DEFAULT_SETTINGS.aiRouting.providerOrder]),
      );
      setSettings({
        ...DEFAULT_SETTINGS,
        ...sObj,
        globalDailyCap: Math.min(10000, Math.max(1, Number(sObj.globalDailyCap) || 10000)),
        aiRouting: {
          ...DEFAULT_SETTINGS.aiRouting,
          ...(sObj.aiRouting ?? {}),
          providerOrder: mergedOrder,
        },
        notifications: {
          ...DEFAULT_NOTIFICATIONS,
          ...(sObj.notifications ?? {}),
        },
        autoCloser: {
          ...DEFAULT_AUTO_CLOSER,
          ...(sObj.autoCloser ?? {}),
        },
        webhooks: {
          ...DEFAULT_WEBHOOKS,
          ...(sObj.webhooks ?? {}),
        },
        deliverability: {
          ...DEFAULT_DELIVERABILITY,
          ...(sObj.deliverability ?? {}),
        },
      });
    } else {
      setSettings(DEFAULT_SETTINGS);
    }
    if (d.theme === 'dark' || d.theme === 'light') {
      setTheme(d.theme);
    }
    if (loadedJobs.some((j) => j.status === 'queued')) {
      setQueueStatus('paused');
    } else {
      setQueueStatus('idle');
    }
    setActiveSenderId(loadedAccounts[0]?.id ?? null);
  }, []);

  const loadWorkspaceForSession = useCallback(
    async (allowDefaultLocalCache: boolean) => {
      try {
        const res = await authFetch('/api/workspace').then((r) => r.json().catch(() => null));
        if (res?.exists && res.data) {
          await hydrateWorkspaceData(res.data as Record<string, unknown>);
          return;
        }
        if (allowDefaultLocalCache) {
          try {
            const cached = localStorage.getItem(WORKSPACE_CACHE_KEY);
            if (cached) {
              await hydrateWorkspaceData(JSON.parse(cached) as Record<string, unknown>);
              return;
            }
          } catch {
            // Ignore invalid cache
          }
        }
        await hydrateWorkspaceData({});
      } catch {
        if (allowDefaultLocalCache) {
          try {
            const cached = localStorage.getItem(WORKSPACE_CACHE_KEY);
            if (cached) {
              await hydrateWorkspaceData(JSON.parse(cached) as Record<string, unknown>);
            }
          } catch {
            // Ignore cache read error
          }
        }
      }
    },
    [hydrateWorkspaceData],
  );

  // Load workspace from server (with offline localStorage cache fallback for default workspace only)
  useEffect(() => {
    void refreshAiHealth();
    void refreshPersonalKeysStatus();
    void refreshSalesPlaybook();

    void loadWorkspaceForSession(true).finally(() => {
      setWorkspaceLoaded(true);
    });

    return () => {
      if (leadJobTimerRef.current) {
        window.clearInterval(leadJobTimerRef.current);
      }
    };
  }, [loadWorkspaceForSession, refreshAiHealth, refreshPersonalKeysStatus, refreshSalesPlaybook]);

  // Persist workspace to server (and offline localStorage cache only for default workspace) whenever state updates
  useEffect(() => {
    if (!workspaceLoaded) return;
    const timer = window.setTimeout(() => {
      const payload = {
        accounts,
        contacts,
        segments,
        campaigns,
        queueJobs,
        inboxThreads,
        sentMessages: sentMessages.slice(0, 1000),
        dncList,
        warmupLogs: warmupLogs.slice(0, 200),
        activityFeed: activityFeed.slice(0, 100),
        chatMessages: chatMessages.slice(-80),
        settings,
        theme,
      };
      if (!getMemorySessionToken()) {
        try {
          localStorage.setItem(WORKSPACE_CACHE_KEY, JSON.stringify(payload));
        } catch {
          // Storage quota full — ignore
        }
      }
      void authFetch('/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {
        // Offline — default localStorage cache still holds state
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    workspaceLoaded,
    accounts,
    contacts,
    segments,
    campaigns,
    queueJobs,
    inboxThreads,
    sentMessages,
    dncList,
    warmupLogs,
    activityFeed,
    chatMessages,
    settings,
    theme,
  ]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastNotification, 'id'>) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 4));
    if (toast.tone !== 'hot_buyer') {
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 6000);
    }
  }, []);

  const appendActivity = useCallback((event: Omit<ActivityEvent, 'id' | 'timestamp'>) => {
    setActivityFeed((prev) =>
      [
        {
          ...event,
          id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ].slice(0, 100),
    );
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const updateSettings = useCallback((partial: Partial<RotationSettings>) => {
    setSettings((prev) => {
      const nextDailyCap =
        partial.globalDailyCap !== undefined
          ? Math.min(10000, Math.max(1, Number(partial.globalDailyCap) || 10000))
          : prev.globalDailyCap;
      return {
        ...prev,
        ...partial,
        globalDailyCap: nextDailyCap,
        aiRouting: partial.aiRouting ? { ...prev.aiRouting, ...partial.aiRouting } : prev.aiRouting,
        notifications: partial.notifications
          ? { ...(prev.notifications ?? DEFAULT_NOTIFICATIONS), ...partial.notifications }
          : prev.notifications ?? DEFAULT_NOTIFICATIONS,
        autoCloser: partial.autoCloser
          ? { ...(prev.autoCloser ?? DEFAULT_AUTO_CLOSER), ...partial.autoCloser }
          : prev.autoCloser ?? DEFAULT_AUTO_CLOSER,
        webhooks: partial.webhooks
          ? { ...(prev.webhooks ?? DEFAULT_WEBHOOKS), ...partial.webhooks }
          : prev.webhooks ?? DEFAULT_WEBHOOKS,
        deliverability: partial.deliverability
          ? { ...(prev.deliverability ?? DEFAULT_DELIVERABILITY), ...partial.deliverability }
          : prev.deliverability ?? DEFAULT_DELIVERABILITY,
      };
    });
  }, []);

  const registerAccount = useCallback(
    async (params: {
      email: string;
      password: string;
      name?: string;
      cloneDefaultWorkspace?: boolean;
    }) => {
      const res = await registerUserApi(params);
      setMemorySessionToken(res.token);
      setCurrentUser(res.user);
      setWorkspaceLoaded(false);
      await loadWorkspaceForSession(false);
      setWorkspaceLoaded(true);
      await Promise.all([refreshPersonalKeysStatus(), refreshAiHealth(true), refreshTokenLimits()]);
      pushToast({
        tone: 'success',
        title: 'Account Created',
        message: `Signed in as ${res.user.email}. Your personal API vault & workspace are isolated.`,
      });
      return res.user;
    },
    [loadWorkspaceForSession, pushToast, refreshAiHealth, refreshPersonalKeysStatus, refreshTokenLimits],
  );

  const loginAccount = useCallback(
    async (params: { email: string; password: string }) => {
      const res = await loginUserApi(params);
      setMemorySessionToken(res.token);
      setCurrentUser(res.user);
      setWorkspaceLoaded(false);
      await loadWorkspaceForSession(false);
      setWorkspaceLoaded(true);
      await Promise.all([refreshPersonalKeysStatus(), refreshAiHealth(true), refreshTokenLimits()]);
      pushToast({
        tone: 'success',
        title: 'Workspace Loaded',
        message: `Signed in as ${res.user.email}.`,
      });
      return res.user;
    },
    [loadWorkspaceForSession, pushToast, refreshAiHealth, refreshPersonalKeysStatus, refreshTokenLimits],
  );

  const logoutAccount = useCallback(async () => {
    await logoutUserApi();
    setMemorySessionToken(null);
    setCurrentUser(null);
    setWorkspaceLoaded(false);
    await loadWorkspaceForSession(true);
    setWorkspaceLoaded(true);
    await Promise.all([refreshPersonalKeysStatus(), refreshAiHealth(true), refreshTokenLimits()]);
    pushToast({
      tone: 'info',
      title: 'Signed Out',
      message: 'Switched back to the default workspace.',
    });
  }, [loadWorkspaceForSession, pushToast, refreshAiHealth, refreshPersonalKeysStatus, refreshTokenLimits]);

  const savePersonalKeys = useCallback(
    async (params: {
      keyMode?: PersonalKeyMode;
      geminiApiKey?: string | null;
      groqApiKey?: string | null;
      opencodeApiKey?: string | null;
      ollamaApiKey?: string | null;
      ollamaBaseUrl?: string | null;
      openrouterApiKey?: string | null;
    }) => {
      const res = await savePersonalKeysApi(params);
      setPersonalKeysStatus(res.keys);
      if (res.health) {
        setAiHealth((prev) => ({
          ok: true,
          smtpReady: true,
          timestamp: new Date().toISOString(),
          ...(prev ?? {}),
          ...res.health,
        }));
        if (Array.isArray(res.health.providerTokenStatuses)) {
          setTokenLimits(res.health.providerTokenStatuses);
        }
        setGeminiConfigured(res.health.geminiConfigured);
      }
      pushToast({
        tone: 'success',
        title: 'Personal API Keys Saved',
        message: 'Your personal API key vault has been updated securely on the server.',
      });
    },
    [pushToast],
  );

  const connectSmtpAccount = useCallback(
    (params: {
      accountId: string;
      email: string;
      displayName: string;
      provider: 'gmail_app_password' | 'custom_smtp';
      smtpHost: string;
      smtpPort: number;
      imapHost?: string;
      imapPort?: number;
      imapVerified?: boolean;
      dailyLimit?: number;
      batchCap?: number;
    }) => {
      const normalizedEmail = params.email.trim().toLowerCase();
      const existing = accounts.find(
        (a) => a.id === params.accountId || a.email.toLowerCase() === normalizedEmail,
      );

      markSmtpAccountActive(existing ? existing.id : params.accountId, params.provider);

      if (existing) {
        setAccounts((prev) =>
          prev.map((a) =>
            a.id === existing.id
              ? {
                  ...a,
                  displayName: params.displayName || a.displayName,
                  provider: params.provider,
                  smtpHost: params.smtpHost,
                  smtpPort: params.smtpPort,
                  imapHost: params.imapHost,
                  imapPort: params.imapPort,
                  health: 'healthy',
                  lastError: undefined,
                }
              : a,
          ),
        );
        appendActivity({
          type: 'rotation',
          title: 'Reconnected SMTP / App Password account',
          detail: `${normalizedEmail} verified via ${params.smtpHost}:${params.smtpPort}${params.imapVerified ? ' + IMAP inbox sync' : ''}`,
          accountEmail: normalizedEmail,
        });
        pushToast({
          tone: 'success',
          title: 'Sender Reconnected',
          message: `${normalizedEmail} is verified and ready in your rotation pool.`,
        });
        return;
      }

      const newAcc: SenderAccount = {
        id: params.accountId,
        email: normalizedEmail,
        displayName: params.displayName || normalizedEmail.split('@')[0],
        provider: params.provider,
        smtpHost: params.smtpHost,
        smtpPort: params.smtpPort,
        imapHost: params.imapHost,
        imapPort: params.imapPort,
        health: 'healthy',
        dailyLimit: Math.min(10000, Math.max(10, params.dailyLimit ?? 150)),
        batchCap: params.batchCap ?? settings.globalBatchCap,
        sentToday: 0,
        batchSentCount: 0,
        warmupStage: 'Fully Warmed',
        warmupScore: 95,
      };
      setAccounts((prev) => [...prev, newAcc]);
      setActiveSenderId((prev) => prev ?? newAcc.id);
      appendActivity({
        type: 'rotation',
        title:
          params.provider === 'gmail_app_password'
            ? 'Connected Gmail via App Password'
            : 'Connected SMTP/IMAP sender account',
        detail: `${newAcc.email} verified (${params.smtpHost}:${params.smtpPort}${params.imapVerified ? ' + IMAP' : ''})`,
        accountEmail: newAcc.email,
      });
      pushToast({
        tone: 'success',
        title: 'Sender Account Connected',
        message: `${newAcc.email} verified and added to your sender pool.`,
      });
    },
    [accounts, appendActivity, pushToast, settings.globalBatchCap],
  );

  const updateAccount = useCallback((id: string, partial: Partial<SenderAccount>) => {
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === id
          ? {
              ...a,
              ...partial,
              dailyLimit:
                partial.dailyLimit !== undefined
                  ? Math.min(10000, Math.max(10, Number(partial.dailyLimit) || 100))
                  : a.dailyLimit,
            }
          : a,
      ),
    );
  }, []);

  const removeAccount = useCallback((id: string) => {
    clearAccountAccessToken(id);
    setAccounts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const resetAccountHealth = useCallback((id: string) => {
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === id
          ? {
              ...a,
              health: hasAccountAccessToken(a.id) ? 'healthy' : 'needs_reauth',
              batchSentCount: 0,
              lastError: undefined,
            }
          : a,
      ),
    );
  }, []);

  const checkAccountDns = useCallback(async (domainOrEmail: string, selectors?: string[]) => {
    return checkDomainDeliverabilityApi(domainOrEmail, selectors);
  }, []);

  const runWarmupCycle = useCallback(
    async (onlyAccountIds?: string[]): Promise<WarmupLogEntry[]> => {
      const pool = stateRef.current.accounts.filter(
        (a) =>
          hasAccountAccessToken(a.id) &&
          a.health !== 'paused' &&
          (!onlyAccountIds || onlyAccountIds.includes(a.id)) &&
          (onlyAccountIds ? true : a.warmupEnabled !== false),
      );
      if (pool.length < 2) {
        throw new Error(
          'Connect at least 2 active email accounts to run peer-to-peer warmup exchanges.',
        );
      }

      const res = await runWarmupCycleApi({
        accounts: pool.map((a) => ({ id: a.id, email: a.email, displayName: a.displayName })),
        routing: stateRef.current.settings.aiRouting,
      });

      const sentFromIds = new Set(
        res.logs.filter((l) => l.status === 'sent').map((l) => l.fromAccountId),
      );

      if (sentFromIds.size > 0) {
        setAccounts((prev) =>
          prev.map((acc) => {
            if (!sentFromIds.has(acc.id)) return acc;
            const nextScore = Math.min(99, (acc.warmupScore || 70) + 2);
            const nextSent = (acc.warmupSentToday || 0) + 1;
            const nextStage =
              nextScore >= 94
                ? 'Fully Warmed'
                : nextScore >= 85
                  ? 'Day 15-30 (Established)'
                  : nextScore >= 72
                    ? 'Day 8-14 (Warming)'
                    : 'Day 1-7 (Ramp)';
            return {
              ...acc,
              warmupSentToday: nextSent,
              warmupScore: nextScore,
              warmupStage: nextStage,
            };
          }),
        );
      }

      const cleanLogs: WarmupLogEntry[] = res.logs.map((l) => ({
        id: l.id,
        timestamp: l.timestamp,
        fromEmail: l.fromEmail,
        toEmail: l.toEmail,
        subject: l.subject,
        status: l.status,
        detail: l.detail,
      }));
      setWarmupLogs((prev) => [...cleanLogs, ...prev].slice(0, 200));

      const okCount = cleanLogs.filter((l) => l.status === 'sent').length;
      appendActivity({
        type: 'warmup',
        title: `Email warmup cycle completed (${okCount}/${cleanLogs.length} sent)`,
        detail:
          cleanLogs[0]?.detail || `Rotated natural peer warmup exchanges across ${pool.length} mailbox(es).`,
      });
      pushToast({
        tone: okCount > 0 ? 'success' : 'warning',
        title: 'Warmup Cycle Finished',
        message: `Delivered ${okCount} peer-to-peer warmup message(s) across your sender pool.`,
      });
      return cleanLogs;
    },
    [appendActivity, pushToast],
  );

  const addContacts = useCallback((newContacts: Contact[]) => {
    setContacts((prev) => {
      const existing = new Set(prev.map((c) => c.email.toLowerCase()));
      const unique = newContacts.filter((c) => !existing.has(c.email.toLowerCase()));
      return [...unique, ...prev];
    });
  }, []);

  const removeContact = useCallback((id: string) => {
    setContacts((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const bulkDeleteContacts = useCallback((contactIds: string[]) => {
    const idSet = new Set(contactIds);
    setContacts((prev) => prev.filter((c) => !idSet.has(c.id)));
  }, []);

  const addToDnc = useCallback((email: string, reason: string, source: DncEntry['source'] = 'manual') => {
    const normalized = email.trim().toLowerCase();
    setDncList((prev) => {
      if (prev.some((d) => d.email.toLowerCase() === normalized)) return prev;
      return [
        {
          email: normalized,
          reason,
          addedAt: new Date().toISOString(),
          source,
        },
        ...prev,
      ];
    });
    setContacts((prev) =>
      prev.map((c) =>
        c.email.toLowerCase() === normalized
          ? { ...c, status: source === 'bounce' ? 'bounced' : 'dnc' }
          : c,
      ),
    );
    setQueueJobs((prev) =>
      prev.map((j) =>
        j.contactEmail.toLowerCase() === normalized && j.status === 'queued'
          ? { ...j, status: 'halted', error: `Suppressed (${reason})` }
          : j,
      ),
    );
  }, []);

  const bulkAddToDnc = useCallback(
    (contactIds: string[], reason: string) => {
      const idSet = new Set(contactIds);
      const targets = contacts.filter((c) => idSet.has(c.id));
      for (const t of targets) {
        addToDnc(t.email, reason, 'manual');
      }
    },
    [addToDnc, contacts],
  );

  const removeFromDnc = useCallback((email: string) => {
    const normalized = email.trim().toLowerCase();
    setDncList((prev) => prev.filter((d) => d.email.toLowerCase() !== normalized));
    setContacts((prev) =>
      prev.map((c) => (c.email.toLowerCase() === normalized && c.status === 'dnc' ? { ...c, status: 'active' } : c)),
    );
  }, []);

  const saveSegment = useCallback((input: Omit<LeadSegment, 'id' | 'createdAt'>): LeadSegment => {
    const seg: LeadSegment = {
      ...input,
      id: `seg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    setSegments((prev) => [seg, ...prev.filter((s) => s.name.toLowerCase() !== seg.name.toLowerCase())]);
    return seg;
  }, []);

  const deleteSegment = useCallback((segmentId: string) => {
    setSegments((prev) => prev.filter((s) => s.id !== segmentId));
  }, []);

  const assignSegmentToContacts = useCallback((contactIds: string[], segmentName: string, tag?: string) => {
    const idSet = new Set(contactIds);
    const trimmedSegment = segmentName.trim();
    const trimmedTag = tag?.trim();
    setContacts((prev) =>
      prev.map((c) => {
        if (!idSet.has(c.id)) return c;
        const nextTags = trimmedTag
          ? Array.from(new Set([...(c.tags ?? []), trimmedTag]))
          : c.tags;
        return {
          ...c,
          segment: trimmedSegment || c.segment,
          tags: nextTags,
        };
      }),
    );
  }, []);

  const stateRef = useRef({
    accounts,
    campaigns,
    contacts,
    segments,
    queueJobs,
    inboxThreads,
    sentMessages,
    dncList,
    settings,
    chatMessages,
  });
  stateRef.current = {
    accounts,
    campaigns,
    contacts,
    segments,
    queueJobs,
    inboxThreads,
    sentMessages,
    dncList,
    settings,
    chatMessages,
  };

  const ingestDiscoveredLeadItems = useCallback(
    (items: DiscoveredLeadItem[], defaultSegment?: string): number => {
      if (items.length === 0) return 0;
      const dncSet = new Set(stateRef.current.dncList.map((d) => d.email.toLowerCase()));
      const existingMap = new Map(stateRef.current.contacts.map((c) => [c.email.toLowerCase(), c]));

      const toAdd: Contact[] = [];
      const offerUpdates = new Map<string, DiscoveredLeadItem>();

      for (const item of items) {
        const emailLower = item.email.trim().toLowerCase();
        if (dncSet.has(emailLower)) continue;
        const existing = existingMap.get(emailLower);
        if (existing) {
          if (item.offer && !existing.offer) {
            offerUpdates.set(emailLower, item);
          }
          continue;
        }
        existingMap.set(emailLower, {} as Contact);

        toAdd.push({
          id: `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          email: emailLower,
          first_name: item.first_name,
          last_name: item.last_name,
          company: item.company,
          website: item.website,
          custom_1: item.custom_1,
          offer: item.offer,
          offerSubject: item.offerSubject,
          segment: defaultSegment,
          lead_source: item.lead_source,
          industry: item.industry,
          location: item.location,
          enriched_data: item.enriched_data ?? {},
          validationStatus: item.validation?.status ?? 'unverified',
          validationReason: item.validation?.reason,
          validationScore: item.validation?.score,
          mxProvider: item.validation?.mxProvider,
          status:
            item.validation?.status === 'no_mx' || item.validation?.status === 'invalid_syntax'
              ? 'bounced'
              : 'active',
          createdAt: new Date().toISOString(),
        });
      }

      if (toAdd.length > 0) {
        addContacts(toAdd);
      }
      if (offerUpdates.size > 0) {
        setContacts((prev) =>
          prev.map((c) => {
            const up = offerUpdates.get(c.email.toLowerCase());
            if (!up) return c;
            return {
              ...c,
              offer: up.offer ?? c.offer,
              offerSubject: up.offerSubject ?? c.offerSubject,
              enriched_data: up.offer
                ? { ...c.enriched_data, tailored_offer: up.offer }
                : c.enriched_data,
            };
          }),
        );
      }
      return toAdd.length;
    },
    [addContacts],
  );

  const generateOffersForContacts = useCallback(
    async (contactIds: string[], offerContext: string) => {
      const idSet = new Set(contactIds);
      const targets = stateRef.current.contacts.filter((c) => idSet.has(c.id));
      if (targets.length === 0 || !offerContext.trim()) {
        return { updatedCount: 0 };
      }

      const chunkSize = 25;
      const offerMap = new Map<string, { offer: string; offerSubject: string }>();
      let lastProvider: string | undefined;

      for (let i = 0; i < targets.length; i += chunkSize) {
        const chunk = targets.slice(i, i + chunkSize);
        const res = await generateLeadOffersApi({
          leads: chunk.map((c) => ({
            email: c.email,
            first_name: c.first_name,
            company: c.company,
            website: c.website,
            industry: c.industry,
            location: c.location,
            custom_1: c.custom_1,
          })),
          offerContext: offerContext.trim(),
          routing: stateRef.current.settings.aiRouting,
        });
        lastProvider = res.providerUsed;
        for (const item of res.offers) {
          offerMap.set(item.email.toLowerCase(), {
            offer: item.offer,
            offerSubject: item.offerSubject,
          });
        }
      }

      if (offerMap.size > 0) {
        setContacts((prev) =>
          prev.map((c) => {
            const match = offerMap.get(c.email.toLowerCase());
            if (!match) return c;
            return {
              ...c,
              offer: match.offer,
              offerSubject: match.offerSubject,
              enriched_data: {
                ...c.enriched_data,
                tailored_offer: match.offer,
              },
            };
          }),
        );
        appendActivity({
          type: 'variation',
          title: `Generated tailored AI offers for ${offerMap.size} lead(s)`,
          detail: `Offer pitch: "${offerContext.trim().slice(0, 90)}"`,
        });
        void refreshTokenLimits();
      }

      return { updatedCount: offerMap.size, providerUsed: lastProvider };
    },
    [appendActivity, refreshTokenLimits],
  );

  const discoverAndAddLeads = useCallback(
    async (params: {
      query: string;
      industry: string;
      location: string;
      limit?: number;
      source?: LeadDiscoverySource;
      generateOffers?: boolean;
      offerContext?: string;
    }) => {
      const res = await discoverLeadsApi({
        query: params.query,
        industry: params.industry,
        location: params.location,
        limit: params.limit,
        source: params.source,
        routing: stateRef.current.settings.aiRouting,
      });

      const segmentTag = [params.query || params.industry, params.location].filter(Boolean).join(' · ').slice(0, 50) || undefined;
      const addedCount = ingestDiscoveredLeadItems(res.leads, segmentTag);

      if (params.generateOffers && params.offerContext?.trim() && res.leads.length > 0) {
        const discoveredEmails = new Set(res.leads.map((l) => l.email.toLowerCase()));
        //Wait for state update tick or run offer generation directly on discovered leads
        try {
          const offerRes = await generateLeadOffersApi({
            leads: res.leads.slice(0, 25),
            offerContext: params.offerContext.trim(),
            routing: stateRef.current.settings.aiRouting,
          });
          const offerMap = new Map(offerRes.offers.map((o) => [o.email.toLowerCase(), o]));
          setContacts((prev) =>
            prev.map((c) => {
              if (!discoveredEmails.has(c.email.toLowerCase())) return c;
              const match = offerMap.get(c.email.toLowerCase());
              if (!match) return c;
              return {
                ...c,
                offer: match.offer,
                offerSubject: match.offerSubject,
                enriched_data: { ...c.enriched_data, tailored_offer: match.offer },
              };
            }),
          );
        } catch {
          // Leads already saved; offer generation can be retried
        }
      }

      if (addedCount > 0) {
        appendActivity({
          type: 'rotation',
          title: `Discovered ${addedCount} verified lead(s)`,
          detail: `Sources: ${res.sourcesQueried.join(', ') || 'Free B2B APIs'} (${res.companiesScanned} organizations scanned)`,
        });
      }

      return {
        addedCount,
        totalFound: res.leads.length,
        sourcesQueried: res.sourcesQueried,
        companiesScanned: res.companiesScanned,
      };
    },
    [appendActivity, ingestDiscoveredLeadItems],
  );

  const startHighVolumeLeadDiscovery = useCallback(
    async (params: {
      query: string;
      industry: string;
      location: string;
      limit: number;
      source?: LeadDiscoverySource;
      generateOffers?: boolean;
      offerContext?: string;
    }) => {
      if (leadJobTimerRef.current) {
        window.clearInterval(leadJobTimerRef.current);
        leadJobTimerRef.current = null;
      }

      const started = await startLeadDiscoveryJobApi({
        ...params,
        routing: stateRef.current.settings.aiRouting,
      });

      const segmentTag = [params.query || params.industry, params.location].filter(Boolean).join(' · ').slice(0, 50) || undefined;

      setActiveLeadJob({
        id: started.id,
        status: 'running',
        targetLimit: started.targetLimit,
        companiesScanned: 0,
        sourcesQueried: [],
        totalFound: 0,
        newLeads: [],
        nextCursor: 0,
        startedAt: new Date().toISOString(),
      });

      let cursor = 0;
      let totalAdded = 0;

      const pollOnce = async () => {
        try {
          const snap = await pollLeadDiscoveryJobApi(started.id, cursor);
          cursor = snap.nextCursor;
          if (snap.newLeads.length > 0) {
            totalAdded += ingestDiscoveredLeadItems(snap.newLeads, segmentTag);
          }
          setActiveLeadJob(snap);

          if (snap.status !== 'running') {
            if (leadJobTimerRef.current) {
              window.clearInterval(leadJobTimerRef.current);
              leadJobTimerRef.current = null;
            }
            if (snap.status === 'completed') {
              appendActivity({
                type: 'rotation',
                title: `Bulk lead search complete (${snap.totalFound} verified)`,
                detail: `Added ${totalAdded} unique leads across ${snap.companiesScanned.toLocaleString()} organizations (${snap.sourcesQueried.join(', ')})`,
              });
              pushToast({
                tone: 'success',
                title: 'Bulk Lead Search Finished',
                message: `Discovered ${snap.totalFound} verified leads (+${totalAdded} new added to Contacts).`,
              });
            } else if (snap.status === 'failed') {
              pushToast({
                tone: 'error',
                title: 'Lead Discovery Error',
                message: snap.error || 'High-volume lead job stopped.',
              });
            }
          }
        } catch {
          // Transient poll failure; keep retrying unless cancelled
        }
      };

      void pollOnce();
      leadJobTimerRef.current = window.setInterval(() => {
        void pollOnce();
      }, 1500);
    },
    [appendActivity, ingestDiscoveredLeadItems, pushToast],
  );

  const cancelHighVolumeLeadDiscovery = useCallback(async () => {
    const jobId = activeLeadJob?.id;
    if (leadJobTimerRef.current) {
      window.clearInterval(leadJobTimerRef.current);
      leadJobTimerRef.current = null;
    }
    if (jobId) {
      await cancelLeadDiscoveryJobApi(jobId).catch(() => {});
      setActiveLeadJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
    }
  }, [activeLeadJob?.id]);

  const validateWorkspaceContacts = useCallback(
    async (onlyUnvalidated = false) => {
      const candidates = stateRef.current.contacts.filter(
        (c) => !onlyUnvalidated || !c.validationStatus || c.validationStatus === 'unverified',
      );
      if (candidates.length === 0) {
        return { validatedCount: 0, validCount: 0, riskyCount: 0, invalidCount: 0 };
      }

      const chunks: Contact[][] = [];
      for (let i = 0; i < candidates.length; i += 50) {
        chunks.push(candidates.slice(i, i + 50));
      }

      const resultMap = new Map<string, Awaited<ReturnType<typeof validateBatchEmailsApi>>['results'][number]>();
      for (const chunk of chunks) {
        const res = await validateBatchEmailsApi(chunk.map((c) => c.email));
        for (const r of res.results) {
          resultMap.set(r.email.toLowerCase(), r);
        }
      }

      let validCount = 0;
      let riskyCount = 0;
      let invalidCount = 0;

      for (const r of resultMap.values()) {
        if (r.status === 'valid') validCount++;
        else if (r.status === 'risky_role') riskyCount++;
        else invalidCount++;
      }

      setContacts((prev) =>
        prev.map((c) => {
          const val = resultMap.get(c.email.toLowerCase());
          if (!val) return c;
          return {
            ...c,
            validationStatus: val.status,
            validationReason: val.reason,
            validationScore: val.score,
            mxProvider: val.mxProvider,
            enriched_data: {
              ...c.enriched_data,
              mx_provider: val.mxProvider,
              spf_active: String(val.hasSpf),
              validation_score: String(val.score),
            },
          };
        }),
      );

      appendActivity({
        type: 'rotation',
        title: `Validated ${resultMap.size} contact email(s) via DNS/MX`,
        detail: `${validCount} verified, ${riskyCount} role-based, ${invalidCount} invalid/disposable/no-MX`,
      });

      return {
        validatedCount: resultMap.size,
        validCount,
        riskyCount,
        invalidCount,
      };
    },
    [appendActivity],
  );

  const enrichContactsWithWebsites = useCallback(
    async (contactIds: string[]) => {
      const idSet = new Set(contactIds);
      const targets = stateRef.current.contacts
        .filter((c) => idSet.has(c.id))
        .slice(0, 20);
      if (targets.length === 0) {
        return { enrichedCount: 0 };
      }

      const res = await enrichLeadWebsitesApi({
        leads: targets.map((c) => ({
          id: c.id,
          email: c.email,
          company: c.company,
          website: c.website,
          industry: c.industry,
          location: c.location,
        })),
        routing: stateRef.current.settings.aiRouting,
      });

      const byId = new Map(res.enrichments.map((e) => [e.id, e]));
      if (byId.size > 0) {
        setContacts((prev) =>
          prev.map((c) => {
            const match = byId.get(c.id);
            if (!match) return c;
            const currentCustom = (c.custom_1 || '').trim();
            const isGenericCustom =
              !currentCustom ||
              currentCustom === 'Discovered lead' ||
              currentCustom === 'Custom AI Dispatch' ||
              currentCustom.length < 18;
            return {
              ...c,
              custom_1: isGenericCustom && match.customHook ? match.customHook : c.custom_1,
              enriched_data: {
                ...c.enriched_data,
                company_summary: match.companySummary,
                tech_stack: match.techStack,
                pain_points: match.painPoints,
                decision_maker: match.decisionMakerHint,
              },
            };
          }),
        );
        appendActivity({
          type: 'variation',
          title: `Enriched ${byId.size} lead(s) from live websites`,
          detail: `Extracted company summaries, tech stacks, pain points, and custom outreach hooks.`,
        });
        void refreshTokenLimits();
      }
      return { enrichedCount: byId.size, providerUsed: res.providerUsed };
    },
    [appendActivity, refreshTokenLimits],
  );

  const pushContactsToWebhook = useCallback(
    async (contactIds: string[], event = 'dmail.leads.exported') => {
      const webhookUrl = stateRef.current.settings.webhooks?.url?.trim();
      if (!webhookUrl) {
        throw new Error('Configure a CRM / Slack Webhook URL in Settings first.');
      }
      const idSet = new Set(contactIds);
      const selected = stateRef.current.contacts.filter((c) => idSet.has(c.id));
      if (selected.length === 0) {
        throw new Error('Select at least 1 contact to push.');
      }

      await pushCrmWebhookApi({
        url: webhookUrl,
        event,
        payload: {
          count: selected.length,
          leads: selected.map((c) => ({
            email: c.email,
            first_name: c.first_name,
            last_name: c.last_name,
            company: c.company,
            website: c.website,
            industry: c.industry,
            location: c.location,
            offer: c.offer,
            offerSubject: c.offerSubject,
            enriched_data: c.enriched_data,
            status: c.status,
          })),
        },
      });
      appendActivity({
        type: 'webhook',
        title: `Pushed ${selected.length} lead(s) to CRM webhook`,
        detail: `${event} delivered cleanly`,
      });
      pushToast({
        tone: 'success',
        title: 'CRM Webhook Delivered',
        message: `Pushed ${selected.length} lead(s) to your webhook endpoint.`,
      });
    },
    [appendActivity, pushToast],
  );

  const createCampaign = useCallback(
    (campaignInput: Omit<Campaign, 'id' | 'sentCount' | 'repliedCount' | 'createdAt'>): Campaign => {
      const created: Campaign = {
        ...campaignInput,
        abStats: campaignInput.abStats ?? {
          variantASent: 0,
          variantAReplied: 0,
          variantBSent: 0,
          variantBReplied: 0,
        },
        id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sentCount: 0,
        repliedCount: 0,
        createdAt: new Date().toISOString(),
      };
      setCampaigns((prev) => [created, ...prev]);
      return created;
    },
    [],
  );

  const updateCampaign = useCallback(
    (campaignId: string, partial: Partial<Campaign>) => {
      setCampaigns((prev) =>
        prev.map((c) => (c.id === campaignId ? { ...c, ...partial } : c)),
      );
      if (partial.steps || partial.useAiVariation !== undefined || partial.name) {
        setQueueJobs((prev) =>
          prev.map((j) => {
            if (j.campaignId !== campaignId || j.status !== 'queued') return j;
            const updatedStep = partial.steps?.find((s) => s.stepNumber === j.stepNumber);
            const useB =
              j.variantUsed === 'B' && updatedStep?.variantB?.enabled && updatedStep.variantB.body.trim();
            return {
              ...j,
              campaignName: partial.name ?? j.campaignName,
              useAiVariation:
                partial.useAiVariation !== undefined ? partial.useAiVariation : j.useAiVariation,
              subjectTemplate: updatedStep
                ? useB
                  ? updatedStep.variantB!.subject
                  : updatedStep.subject
                : j.subjectTemplate,
              bodyTemplate: updatedStep
                ? useB
                  ? updatedStep.variantB!.body
                  : updatedStep.body
                : j.bodyTemplate,
            };
          }),
        );
      }
    },
    [],
  );

  const pauseCampaign = useCallback(
    (campaignId: string) => {
      const target = stateRef.current.campaigns.find((c) => c.id === campaignId);
      setCampaigns((prev) =>
        prev.map((c) => (c.id === campaignId ? { ...c, status: 'paused' } : c)),
      );
      if (target) {
        appendActivity({
          type: 'rotation',
          title: `Paused campaign: ${target.name}`,
          detail: 'Queued jobs for this campaign will hold until resumed.',
        });
        pushToast({
          tone: 'info',
          title: 'Campaign Paused',
          message: `"${target.name}" is paused.`,
        });
      }
    },
    [appendActivity, pushToast],
  );

  const resumeCampaign = useCallback(
    (campaignId: string) => {
      const target = stateRef.current.campaigns.find((c) => c.id === campaignId);
      if (!target) return;
      const isFuture =
        target.scheduledStartAt && new Date(target.scheduledStartAt).getTime() > Date.now() + 15000;
      setCampaigns((prev) =>
        prev.map((c) =>
          c.id === campaignId ? { ...c, status: isFuture ? 'scheduled' : 'running' } : c,
        ),
      );
      if (
        stateRef.current.queueJobs.some(
          (j) => j.campaignId === campaignId && j.status === 'queued',
        )
      ) {
        setQueueStatus('running');
        setCountdownSeconds(2);
      }
      appendActivity({
        type: 'rotation',
        title: `Resumed campaign: ${target.name}`,
        detail: 'Queued sends resumed.',
      });
      pushToast({
        tone: 'success',
        title: 'Campaign Resumed',
        message: `"${target.name}" is active again.`,
      });
    },
    [appendActivity, pushToast],
  );

  const launchCampaign = useCallback(
    (campaignId: string, scheduledStartAt?: string) => {
      const target = stateRef.current.campaigns.find((c) => c.id === campaignId);
      if (!target) return;

      const authorizedSenders = stateRef.current.accounts.filter(
        (a) =>
          target.senderAccountIds.includes(a.id) &&
          a.health === 'healthy' &&
          hasAccountAccessToken(a.id),
      );
      if (authorizedSenders.length === 0) {
        pushToast({
          tone: 'error',
          title: 'Sender Authorization Required',
          message: 'Connect or reconnect at least one healthy sender account before launching.',
        });
        return;
      }

      const dncSet = new Set(stateRef.current.dncList.map((d) => d.email.toLowerCase()));
      const step1 = target.steps.find((s) => s.stepNumber === 1 && s.enabled);
      if (!step1) return;

      const activeJobContactIds = new Set(
        stateRef.current.queueJobs
          .filter((j) => j.campaignId === campaignId && (j.status === 'queued' || j.status === 'sending'))
          .map((j) => j.contactId),
      );
      const eligibleContacts = stateRef.current.contacts.filter(
        (c) =>
          target.contactIds.includes(c.id) &&
          c.status === 'active' &&
          !dncSet.has(c.email.toLowerCase()) &&
          !activeJobContactIds.has(c.id),
      );

      if (eligibleContacts.length === 0) {
        pushToast({
          tone: 'warning',
          title: 'No New Eligible Contacts',
          message:
            activeJobContactIds.size > 0
              ? 'All eligible contacts for this campaign are already queued for sending.'
              : 'All selected contacts have already replied or are on the Do-Not-Contact list.',
        });
        return;
      }

      const effectiveScheduleIso =
        scheduledStartAt && new Date(scheduledStartAt).getTime() > Date.now() + 15000
          ? new Date(scheduledStartAt).toISOString()
          : undefined;

      const hasVariantB = Boolean(
        step1.variantB?.enabled &&
          step1.variantB.subject.trim() &&
          step1.variantB.body.trim(),
      );

      const newJobs: QueueJob[] = eligibleContacts.map((cnt, idx) => {
        const useB = hasVariantB && idx % 2 === 1;
        return {
          id: `job_${Date.now()}_${cnt.id}_${Math.random().toString(36).slice(2, 6)}`,
          campaignId: target.id,
          campaignName: target.name,
          contactId: cnt.id,
          contactEmail: cnt.email,
          contactName: cnt.first_name,
          company: cnt.company,
          website: cnt.website,
          custom_1: cnt.custom_1,
          offer: cnt.offer,
          stepNumber: 1,
          variantUsed: hasVariantB ? (useB ? 'B' : 'A') : 'A',
          subjectTemplate: useB ? step1.variantB!.subject : step1.subject,
          bodyTemplate: useB ? step1.variantB!.body : step1.body,
          useAiVariation: target.useAiVariation,
          status: 'queued',
          scheduledFor: effectiveScheduleIso,
        };
      });

      setCampaigns((prev) =>
        prev.map((c) =>
          c.id === campaignId
            ? {
                ...c,
                status: effectiveScheduleIso ? 'scheduled' : 'running',
                scheduledStartAt: effectiveScheduleIso,
              }
            : c,
        ),
      );
      setQueueJobs((prev) => [...prev, ...newJobs]);
      setQueueStatus('running');
      setCountdownSeconds(2);
      appendActivity({
        type: 'rotation',
        title: effectiveScheduleIso
          ? `Campaign scheduled: ${target.name}`
          : `Campaign launched: ${target.name}`,
        detail: effectiveScheduleIso
          ? `${newJobs.length} emails scheduled for ${new Date(effectiveScheduleIso).toLocaleString()} across ${authorizedSenders.length} sender(s)`
          : `${newJobs.length} Step-1 emails queued across ${authorizedSenders.length} authorized sender account(s)${hasVariantB ? ' (A/B split active)' : ''}`,
      });
      pushToast({
        tone: 'success',
        title: effectiveScheduleIso ? 'Campaign Scheduled' : 'Campaign Queue Started',
        message: effectiveScheduleIso
          ? `Scheduled ${newJobs.length} leads for ${new Date(effectiveScheduleIso).toLocaleString()}.`
          : `Queued ${newJobs.length} leads for ${target.name}. Smart rotation active.`,
      });
    },
    [appendActivity, pushToast],
  );

  const deleteCampaign = useCallback(
    (campaignId: string) => {
      const target = stateRef.current.campaigns.find((c) => c.id === campaignId);
      setCampaigns((prev) => prev.filter((c) => c.id !== campaignId));
      setQueueJobs((prev) =>
        prev
          .filter((j) => !(j.campaignId === campaignId && j.status !== 'sent'))
          .map((j) =>
            j.campaignId === campaignId && j.status === 'sending'
              ? { ...j, status: 'halted', error: 'Campaign deleted' }
              : j,
          ),
      );
      if (target) {
        appendActivity({
          type: 'dnc',
          title: `Deleted campaign: ${target.name}`,
          detail: 'Pending outbound queue jobs for this campaign were removed cleanly.',
        });
        pushToast({
          tone: 'info',
          title: 'Campaign Deleted',
          message: `"${target.name}" and its pending queue items were removed.`,
        });
      }
    },
    [appendActivity, pushToast],
  );

  const queueCustomEmails = useCallback(
    (params: {
      items: CustomEmailItem[];
      campaignName?: string;
      senderAccountIds?: string[];
      scheduleAt?: string;
      launchImmediately?: boolean;
    }) => {
      const dncSet = new Set(stateRef.current.dncList.map((d) => d.email.toLowerCase()));
      const existingByEmail = new Map(stateRef.current.contacts.map((c) => [c.email.toLowerCase(), c]));
      const authorizedSenders =
        params.senderAccountIds && params.senderAccountIds.length > 0
          ? stateRef.current.accounts.filter((a) => params.senderAccountIds!.includes(a.id))
          : stateRef.current.accounts.filter((a) => a.health === 'healthy' && hasAccountAccessToken(a.id));

      const validItems = params.items.filter(
        (item) =>
          item.email &&
          item.email.includes('@') &&
          !dncSet.has(item.email.trim().toLowerCase()) &&
          item.subject.trim() &&
          item.body.trim(),
      );

      const skippedCount = params.items.length - validItems.length;
      const newContactsToAdd: Contact[] = [];
      const contactIdsForCampaign: string[] = [];

      const resolvedItems = validItems.map((item) => {
        const lower = item.email.trim().toLowerCase();
        let contact = existingByEmail.get(lower);
        if (!contact) {
          contact = {
            id: `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            email: lower,
            first_name: item.first_name?.trim() || lower.split('@')[0],
            last_name: '',
            company: item.company?.trim() || lower.split('@')[1]?.split('.')[0] || '',
            website: '',
            custom_1: 'Custom AI Dispatch',
            lead_source: 'AI Custom Batch',
            industry: 'Custom',
            location: 'Direct',
            enriched_data: {},
            validationStatus: 'unverified',
            status: 'active',
            createdAt: new Date().toISOString(),
          };
          existingByEmail.set(lower, contact);
          newContactsToAdd.push(contact);
        }
        contactIdsForCampaign.push(contact.id);
        return { item, contact };
      });

      if (newContactsToAdd.length > 0) {
        addContacts(newContactsToAdd);
      }

      const effectiveScheduleIso =
        params.scheduleAt && new Date(params.scheduleAt).getTime() > Date.now() + 15000
          ? new Date(params.scheduleAt).toISOString()
          : undefined;

      const campaignName =
        params.campaignName?.trim() ||
        `Custom AI Dispatch · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

      const shouldLaunch = params.launchImmediately !== false && authorizedSenders.length > 0 && resolvedItems.length > 0;

      const cmp = createCampaign({
        name: campaignName,
        status: shouldLaunch ? (effectiveScheduleIso ? 'scheduled' : 'running') : 'draft',
        scheduledStartAt: effectiveScheduleIso,
        senderAccountIds: authorizedSenders.map((a) => a.id),
        contactIds: contactIdsForCampaign,
        useAiVariation: false,
        steps: [
          {
            stepNumber: 1,
            delayDays: 0,
            enabled: true,
            subject: resolvedItems[0]?.item.subject || 'Custom Outreach',
            body: resolvedItems[0]?.item.body || '',
          },
          { stepNumber: 2, delayDays: 3, enabled: false, subject: '', body: '' },
          { stepNumber: 3, delayDays: 7, enabled: false, subject: '', body: '' },
        ],
      });

      if (shouldLaunch) {
        const jobs: QueueJob[] = resolvedItems.map(({ item, contact }) => ({
          id: `job_${Date.now()}_${contact.id}_${Math.random().toString(36).slice(2, 6)}`,
          campaignId: cmp.id,
          campaignName: cmp.name,
          contactId: contact.id,
          contactEmail: contact.email,
          contactName: contact.first_name,
          company: contact.company,
          website: contact.website,
          custom_1: contact.custom_1,
          offer: contact.offer,
          stepNumber: 1,
          subjectTemplate: item.subject.trim(),
          bodyTemplate: item.body.trim(),
          useAiVariation: false,
          status: 'queued',
          scheduledFor: effectiveScheduleIso,
        }));
        setQueueJobs((prev) => [...prev, ...jobs]);
        setQueueStatus('running');
        setCountdownSeconds(2);
        appendActivity({
          type: 'rotation',
          title: `Queued ${jobs.length} custom per-recipient email(s)`,
          detail: `"${cmp.name}" dispatched across ${authorizedSenders.length} sender account(s)`,
        });
      }

      return {
        campaignId: cmp.id,
        queuedCount: shouldLaunch ? resolvedItems.length : 0,
        skippedCount,
      };
    },
    [addContacts, appendActivity, createCampaign],
  );

  const selectSenderAccount = useCallback(
    (
      poolIds: string[],
      currentAccounts: SenderAccount[],
      pinnedAccountId?: string,
    ): { account: SenderAccount | null; rotatedFrom?: string; failoverFrom?: string } => {
      if (pinnedAccountId) {
        const pinned = currentAccounts.find((a) => a.id === pinnedAccountId);
        if (
          pinned &&
          pinned.health === 'healthy' &&
          hasAccountAccessToken(pinned.id) &&
          pinned.sentToday < pinned.dailyLimit
        ) {
          return { account: pinned };
        }
        return { account: null };
      }

      const candidates = currentAccounts.filter((a) => poolIds.includes(a.id));
      if (candidates.length === 0) return { account: null };

      const startIdx = rotationCursorRef.current % candidates.length;
      const currentCandidate = candidates[startIdx];

      const isEligible = (acc: SenderAccount) => {
        const effectiveBatchCap = Math.min(acc.batchCap, stateRef.current.settings.globalBatchCap);
        return (
          acc.health === 'healthy' &&
          hasAccountAccessToken(acc.id) &&
          acc.sentToday < acc.dailyLimit &&
          acc.batchSentCount < effectiveBatchCap
        );
      };

      if (currentCandidate && isEligible(currentCandidate)) {
        return { account: currentCandidate };
      }

      for (let offset = 1; offset <= candidates.length; offset++) {
        const idx = (startIdx + offset) % candidates.length;
        const nextAcc = candidates[idx];
        if (isEligible(nextAcc)) {
          rotationCursorRef.current = idx;
          return {
            account: nextAcc,
            rotatedFrom: currentCandidate?.health === 'healthy' ? currentCandidate.email : undefined,
            failoverFrom: currentCandidate?.health !== 'healthy' ? currentCandidate?.email : undefined,
          };
        }
      }

      for (let offset = 1; offset <= candidates.length; offset++) {
        const idx = (startIdx + offset) % candidates.length;
        const nextAcc = candidates[idx];
        if (nextAcc.health === 'healthy' && hasAccountAccessToken(nextAcc.id) && nextAcc.sentToday < nextAcc.dailyLimit) {
          rotationCursorRef.current = idx;
          return {
            account: { ...nextAcc, batchSentCount: 0 },
            rotatedFrom: currentCandidate?.email,
          };
        }
      }

      return { account: null };
    },
    [],
  );

  const executeNextQueueJob = useCallback(async () => {
    if (isExecutingJobRef.current) return;
    const {
      accounts: rawAccounts,
      campaigns: currCampaigns,
      contacts: currContacts,
      queueJobs: currJobs,
      dncList: currDnc,
      settings: currSettings,
    } = stateRef.current;

    const todayStr = new Date().toDateString();
    let rolledOverDay = false;
    const currAccounts = rawAccounts.map((acc) => {
      const isPreviousDay = Boolean(
        acc.lastSentAt && new Date(acc.lastSentAt).toDateString() !== todayStr && (acc.sentToday > 0 || acc.batchSentCount > 0),
      );
      if (!isPreviousDay) return acc;
      rolledOverDay = true;
      return {
        ...acc,
        sentToday: 0,
        batchSentCount: 0,
        health: hasAccountAccessToken(acc.id) && acc.health === 'rate_limited' ? 'healthy' : acc.health,
      };
    });
    if (rolledOverDay) {
      setAccounts(currAccounts);
    }

    const nowMs = Date.now();
    const isJobEligibleNow = (j: QueueJob) => {
      if (j.status !== 'queued') return false;
      if (j.scheduledFor && new Date(j.scheduledFor).getTime() > nowMs) return false;
      const cmp = currCampaigns.find((c) => c.id === j.campaignId);
      if (cmp?.status === 'paused') return false;
      if (cmp?.sendingWindow?.enabled && !isWithinSendingWindow(cmp.sendingWindow)) return false;
      return true;
    };

    const nextJob = currJobs.find(isJobEligibleNow);
    if (!nextJob) {
      const anyFutureFollowups = currJobs.some((j) => j.status === 'queued');
      if (!anyFutureFollowups) {
        setQueueStatus('idle');
      }
      setCountdownSeconds(0);
      return;
    }

    const totalSentToday = currAccounts.reduce((sum, a) => sum + a.sentToday, 0);
    if (totalSentToday >= currSettings.globalDailyCap) {
      setQueueStatus('paused');
      setCountdownSeconds(0);
      appendActivity({
        type: 'failover',
        title: `Global daily cap reached (${currSettings.globalDailyCap.toLocaleString()})`,
        detail: `${totalSentToday.toLocaleString()} outbound messages sent today — queue auto-paused until reset or cap increase.`,
      });
      pushToast({
        tone: 'warning',
        title: 'Daily Cap Reached',
        message: `Workspace reached its ${currSettings.globalDailyCap.toLocaleString()} daily send cap.`,
      });
      return;
    }

    isExecutingJobRef.current = true;
    try {
      const dncSet = new Set(currDnc.map((d) => d.email.toLowerCase()));
      if (dncSet.has(nextJob.contactEmail.toLowerCase())) {
        setQueueJobs((prev) =>
          prev.map((j) =>
            j.id === nextJob.id ? { ...j, status: 'halted', error: 'Suppressed via Global DNC' } : j,
          ),
        );
        appendActivity({
          type: 'dnc',
          title: 'Skipped contact on Global DNC',
          detail: `${nextJob.contactEmail} was halted before send`,
          contactEmail: nextJob.contactEmail,
        });
        return;
      }

      const campaign = currCampaigns.find((c) => c.id === nextJob.campaignId);
      const poolIds = campaign?.senderAccountIds ?? currAccounts.map((a) => a.id);
      const selection = selectSenderAccount(poolIds, currAccounts, nextJob.pinnedSenderAccountId);

      if (!selection.account) {
        setQueueStatus('paused');
        setCountdownSeconds(0);
        appendActivity({
          type: 'failover',
          title: 'Queue paused — sender authorization or capacity needed',
          detail: nextJob.pinnedSenderAccountId
            ? `Follow-up for ${nextJob.contactEmail} requires its pinned sender account to be authorized & healthy.`
            : 'No authorized healthy sender accounts have remaining daily capacity.',
        });
        pushToast({
          tone: 'warning',
          title: 'Queue Auto-Paused',
          message: 'Reconnect a sender account or wait for daily limits to reset.',
        });
        return;
      }

      const chosenAccount = selection.account;
      setActiveSenderId(chosenAccount.id);

      if (selection.failoverFrom) {
        appendActivity({
          type: 'failover',
          title: 'Automatic failover executed',
          detail: `Shifted queue from ${selection.failoverFrom} -> ${chosenAccount.email}`,
          accountEmail: chosenAccount.email,
        });
      } else if (selection.rotatedFrom && selection.rotatedFrom !== chosenAccount.email) {
        appendActivity({
          type: 'rotation',
          title: 'Smart rotation switched sender',
          detail: `${selection.rotatedFrom} reached batch cap -> rotated to ${chosenAccount.email}`,
          accountEmail: chosenAccount.email,
        });
      }

      setQueueJobs((prev) => prev.map((j) => (j.id === nextJob.id ? { ...j, status: 'sending' } : j)));

      if (campaign && campaign.status === 'scheduled') {
        setCampaigns((prev) =>
          prev.map((c) => (c.id === campaign.id ? { ...c, status: 'running' } : c)),
        );
      }

      const contactObj = currContacts.find((c) => c.id === nextJob.contactId) ?? {
        first_name: nextJob.contactName,
        company: nextJob.company,
        website: nextJob.website,
        custom_1: nextJob.custom_1,
        offer: nextJob.offer,
        email: nextJob.contactEmail,
      };

      let finalSubject = renderTemplateVariables(nextJob.subjectTemplate, contactObj);
      let finalBody = renderTemplateVariables(nextJob.bodyTemplate, contactObj);
      let variationSummary = '';

      if (nextJob.useAiVariation) {
        try {
          const variation = await generateEmailVariation({
            subject: finalSubject,
            body: finalBody,
            contact: contactObj,
            variationIndex: Math.floor(Math.random() * 1000) + 1,
            routing: currSettings.aiRouting,
          });
          finalSubject = variation.subject?.trim() || finalSubject;
          finalBody = variation.body?.trim() || finalBody;
          variationSummary = variation.changesSummary || '';
          void refreshTokenLimits();
        } catch (aiErr: unknown) {
          const errMsg = aiErr instanceof Error ? aiErr.message : 'AI variation service error';
          setQueueStatus('paused');
          setQueueJobs((prev) => prev.map((j) => (j.id === nextJob.id ? { ...j, status: 'queued' } : j)));
          void refreshAiHealth();
          pushToast({
            tone: 'error',
            title: 'AI Variation Failover Exhausted',
            message: `${errMsg} Queue paused.`,
          });
          return;
        }
      }

      let sendResult: { id: string; threadId: string };
      try {
        const deliv = currSettings.deliverability ?? DEFAULT_DELIVERABILITY;
        sendResult = await sendViaGmailApi({
          accountId: chosenAccount.id,
          from: chosenAccount.email,
          to: nextJob.contactEmail,
          subject: finalSubject,
          body: finalBody,
          threadId: nextJob.gmailThreadId ?? (contactObj as Contact).lastThreadId,
          includeUnsubscribe: deliv.includeUnsubscribeLink !== false,
          unsubscribeLabel: deliv.unsubscribeLabel,
        });
      } catch (gmailErr: unknown) {
        const errMsg = gmailErr instanceof Error ? gmailErr.message : 'Gmail API error';
        const isAuthErr = gmailErr instanceof GmailApiError && gmailErr.status === 401;
        setAccounts((prev) =>
          prev.map((a) =>
            a.id === chosenAccount.id
              ? { ...a, health: isAuthErr ? 'needs_reauth' : 'rate_limited', lastError: errMsg }
              : a,
          ),
        );
        appendActivity({
          type: 'failover',
          title: 'Gmail API error triggered failover',
          detail: `${chosenAccount.email} failed (${errMsg}) — re-queuing to next healthy account`,
          accountEmail: chosenAccount.email,
          contactEmail: nextJob.contactEmail,
        });
        setQueueJobs((prev) => prev.map((j) => (j.id === nextJob.id ? { ...j, status: 'queued' } : j)));
        return;
      }

      const sentTime = new Date().toISOString();
      setQueueJobs((prev) =>
        prev.map((j) =>
          j.id === nextJob.id
            ? {
                ...j,
                status: 'sent',
                sentAt: sentTime,
                senderEmail: chosenAccount.email,
                subjectTemplate: finalSubject,
                bodyTemplate: finalBody,
                gmailMessageId: sendResult.id,
                gmailThreadId: sendResult.threadId,
              }
            : j,
        ),
      );

      setAccounts((prev) =>
        prev.map((a) => {
          if (a.id === chosenAccount.id) {
            const resetBatch = chosenAccount.batchSentCount === 0 && a.batchSentCount > 0;
            return {
              ...a,
              sentToday: a.sentToday + 1,
              batchSentCount: (resetBatch ? 0 : a.batchSentCount) + 1,
              lastSentAt: sentTime,
            };
          }
          return a;
        }),
      );

      setContacts((prev) =>
        prev.map((c) =>
          c.id === nextJob.contactId
            ? {
                ...c,
                assignedSenderAccountId: c.assignedSenderAccountId ?? chosenAccount.id,
                lastThreadId: sendResult.threadId,
                lastMessageId: sendResult.id,
              }
            : c,
        ),
      );

      setCampaigns((prev) =>
        prev.map((c) => {
          if (c.id !== nextJob.campaignId) return c;
          const prevStats = c.abStats ?? {
            variantASent: 0,
            variantAReplied: 0,
            variantBSent: 0,
            variantBReplied: 0,
          };
          const isB = nextJob.variantUsed === 'B';
          return {
            ...c,
            sentCount: c.sentCount + 1,
            abStats: {
              ...prevStats,
              variantASent: prevStats.variantASent + (isB ? 0 : 1),
              variantBSent: prevStats.variantBSent + (isB ? 1 : 0),
            },
          };
        }),
      );

      const sentRecord: SentEmailRecord = {
        id: `sent_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        gmailMessageId: sendResult.id,
        gmailThreadId: sendResult.threadId,
        toName: nextJob.contactName || nextJob.contactEmail,
        toEmail: nextJob.contactEmail,
        company: nextJob.company || nextJob.contactEmail.split('@')[1]?.split('.')[0] || 'Company',
        senderAccountId: chosenAccount.id,
        senderAccountEmail: chosenAccount.email,
        campaignId: nextJob.campaignId,
        campaignName: nextJob.campaignName,
        stepNumber: nextJob.stepNumber,
        variantUsed: nextJob.variantUsed,
        subject: finalSubject,
        body: finalBody,
        sentAt: sentTime,
        source: 'campaign',
      };
      setSentMessages((prev) => [sentRecord, ...prev].slice(0, 1000));

      appendActivity({
        type: variationSummary ? 'variation' : 'sent',
        title: `Sent Step ${nextJob.stepNumber}${nextJob.variantUsed ? ` (Var ${nextJob.variantUsed})` : ''} to ${nextJob.contactName} (${nextJob.company})`,
        detail: variationSummary
          ? `Via ${chosenAccount.email} · Subject: "${finalSubject}" · AI Spin: ${variationSummary}`
          : `Via ${chosenAccount.email} · Subject: "${finalSubject}"`,
        accountEmail: chosenAccount.email,
        contactEmail: nextJob.contactEmail,
      });

      let scheduledFollowUp = false;
      if (campaign) {
        const nextStep = campaign.steps
          .filter((s) => s.stepNumber > nextJob.stepNumber && s.enabled)
          .sort((a, b) => a.stepNumber - b.stepNumber)[0];
        if (nextStep) {
          scheduledFollowUp = true;
          const scheduledDate = new Date(Date.now() + nextStep.delayDays * 86400000).toISOString();
          const useBForNext =
            nextJob.variantUsed === 'B' &&
            Boolean(nextStep.variantB?.enabled && nextStep.variantB.subject.trim() && nextStep.variantB.body.trim());
          const followUpJob: QueueJob = {
            id: `job_fu_${Date.now()}_${nextJob.contactId}_s${nextStep.stepNumber}`,
            campaignId: campaign.id,
            campaignName: campaign.name,
            contactId: nextJob.contactId,
            contactEmail: nextJob.contactEmail,
            contactName: nextJob.contactName,
            company: nextJob.company,
            website: nextJob.website,
            custom_1: nextJob.custom_1,
            offer: nextJob.offer,
            stepNumber: nextStep.stepNumber,
            variantUsed: nextJob.variantUsed,
            pinnedSenderAccountId: chosenAccount.id,
            gmailThreadId: sendResult.threadId,
            subjectTemplate: useBForNext ? nextStep.variantB!.subject : nextStep.subject,
            bodyTemplate: useBForNext ? nextStep.variantB!.body : nextStep.body,
            useAiVariation: campaign.useAiVariation,
            status: 'queued',
            scheduledFor: scheduledDate,
          };
          setQueueJobs((prev) => [...prev, followUpJob]);
          appendActivity({
            type: 'followup_scheduled',
            title: `Follow-up Step ${nextStep.stepNumber} scheduled (+${nextStep.delayDays}d)`,
            detail: `${nextJob.contactEmail} pinned to ${chosenAccount.email} on thread ${sendResult.threadId}`,
            accountEmail: chosenAccount.email,
            contactEmail: nextJob.contactEmail,
          });
        }
      }

      if (!scheduledFollowUp) {
        const remainingForCampaign = stateRef.current.queueJobs.some(
          (j) =>
            j.id !== nextJob.id &&
            j.campaignId === nextJob.campaignId &&
            (j.status === 'queued' || j.status === 'sending'),
        );
        if (!remainingForCampaign) {
          setCampaigns((prev) =>
            prev.map((c) => (c.id === nextJob.campaignId ? { ...c, status: 'completed' } : c)),
          );
          const notif = currSettings.notifications ?? DEFAULT_NOTIFICATIONS;
          if (notif.notifyOnCampaignComplete) {
            if (notif.soundOnCampaignComplete) {
              playCampaignCompleteChime();
            }
            pushToast({
              tone: 'success',
              title: 'Campaign Complete',
              message: `All queued outreach emails for "${nextJob.campaignName}" have finished sending.`,
            });
            if (notif.browserPushEnabled) {
              void triggerBrowserNotification(
                'Dmail Campaign Complete',
                `"${nextJob.campaignName}" finished sending all scheduled messages.`,
              );
            }
          }
        }
      }

      setCountdownSeconds(randomBetween(currSettings.minDelaySec, currSettings.maxDelaySec));
    } finally {
      isExecutingJobRef.current = false;
    }
  }, [appendActivity, pushToast, refreshAiHealth, refreshTokenLimits, selectSenderAccount]);

  const countdownRef = useRef(countdownSeconds);
  countdownRef.current = countdownSeconds;

  // Real-time autonomous 1s ticker
  useEffect(() => {
    if (queueStatus !== 'running') return;

    const timer = window.setInterval(() => {
      const nowMs = Date.now();
      const dueQueued = stateRef.current.queueJobs.some((j) => {
        if (j.status !== 'queued') return false;
        if (j.scheduledFor && new Date(j.scheduledFor).getTime() > nowMs) return false;
        const cmp = stateRef.current.campaigns.find((c) => c.id === j.campaignId);
        if (cmp?.status === 'paused') return false;
        if (cmp?.sendingWindow?.enabled && !isWithinSendingWindow(cmp.sendingWindow)) return false;
        return true;
      });
      if (!dueQueued) {
        countdownRef.current = 0;
        setCountdownSeconds(0);
        return;
      }

      const nextVal = countdownRef.current - 1;
      if (nextVal <= 0) {
        const nextDelay = randomBetween(stateRef.current.settings.minDelaySec, stateRef.current.settings.maxDelaySec);
        countdownRef.current = nextDelay;
        setCountdownSeconds(nextDelay);
        void executeNextQueueJob();
      } else {
        countdownRef.current = nextVal;
        setCountdownSeconds(nextVal);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [queueStatus, executeNextQueueJob]);

  const toggleQueuePauseResume = useCallback(() => {
    setQueueStatus((prev) => {
      if (prev === 'running') return 'paused';
      const hasQueued = stateRef.current.queueJobs.some((j) => j.status === 'queued');
      if (!hasQueued) {
        pushToast({
          tone: 'info',
          title: 'Queue Empty',
          message: 'Launch a campaign from Campaigns to start autonomous sending.',
        });
        return 'idle';
      }
      if (countdownSeconds <= 0) {
        setCountdownSeconds(2);
      }
      return 'running';
    });
  }, [countdownSeconds, pushToast]);

  const clearCompletedQueue = useCallback(() => {
    setQueueJobs((prev) => prev.filter((j) => j.status === 'queued' || j.status === 'sending'));
  }, []);

  // Real Gmail Inbox Sync + AI Reply Classification
  const syncInboxMessages = useCallback(
    async (manual = false) => {
      if (isSyncingInboxRef.current) return;
      const authorizedAccounts = stateRef.current.accounts.filter((a) => hasAccountAccessToken(a.id));
      if (authorizedAccounts.length === 0) {
        if (manual) {
          pushToast({
            tone: 'warning',
            title: 'No Authorized Sender Accounts',
            message: 'Connect or reconnect a sender account in Sender Accounts to sync replies.',
          });
        }
        return;
      }

      isSyncingInboxRef.current = true;
      setSyncingInbox(true);
      let newRepliesCount = 0;
      let newSentCount = 0;

      try {
        const knownMsgIds = new Set(
          stateRef.current.inboxThreads.map((t) => t.gmailMessageId).filter(Boolean),
        );
        const knownSentMsgIds = new Set(
          stateRef.current.sentMessages
            .map((s) => (s.gmailMessageId ? s.gmailMessageId.replace(/^<|>$/g, '').trim() : ''))
            .filter(Boolean),
        );
        const knownSentFingerprints = new Set(
          stateRef.current.sentMessages.map(
            (s) =>
              `${s.senderAccountEmail.toLowerCase()}|${s.toEmail.toLowerCase()}|${s.subject.trim().toLowerCase()}|${s.sentAt.slice(0, 16)}`,
          ),
        );

        for (const acc of authorizedAccounts) {
          try {
            const messages = await fetchInboxMessagesFromGmail(acc.id, 15);
            for (const msg of messages) {
              if (msg.folder === 'sent') {
                const toEmail = (msg.toEmail || '').trim().toLowerCase();
                if (!toEmail) continue;
                const cleanHeaderId = (msg.messageIdHeader || msg.id).replace(/^<|>$/g, '').trim();
                const fp = `${acc.email.toLowerCase()}|${toEmail}|${msg.subject.trim().toLowerCase()}|${msg.date.slice(0, 16)}`;
                if (
                  knownSentMsgIds.has(cleanHeaderId) ||
                  knownSentMsgIds.has(msg.id) ||
                  knownSentFingerprints.has(fp)
                ) {
                  continue;
                }
                knownSentMsgIds.add(cleanHeaderId);
                knownSentMsgIds.add(msg.id);
                knownSentFingerprints.add(fp);

                const matchedContact = stateRef.current.contacts.find(
                  (c) => c.email.toLowerCase() === toEmail,
                );
                const sentRecord: SentEmailRecord = {
                  id: `sent_imap_${msg.id}`,
                  gmailMessageId: msg.messageIdHeader || msg.id,
                  gmailThreadId: msg.threadId,
                  toName:
                    matchedContact?.first_name || msg.toName || toEmail.split('@')[0] || 'Recipient',
                  toEmail,
                  company:
                    matchedContact?.company || toEmail.split('@')[1]?.split('.')[0] || 'Company',
                  senderAccountId: acc.id,
                  senderAccountEmail: acc.email,
                  subject: msg.subject,
                  body: msg.body || msg.snippet,
                  sentAt: msg.date,
                  source: 'imap_sent',
                };
                setSentMessages((prev) =>
                  [sentRecord, ...prev]
                    .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime())
                    .slice(0, 1000),
                );
                newSentCount++;
                continue;
              }

              if (knownMsgIds.has(msg.id)) continue;
              if (msg.fromEmail === acc.email.toLowerCase()) continue;

              const matchedContact = stateRef.current.contacts.find(
                (c) =>
                  c.email.toLowerCase() === msg.fromEmail.toLowerCase() ||
                  (c.lastThreadId && c.lastThreadId === msg.threadId),
              );
              const matchedSentJob = stateRef.current.queueJobs.find(
                (j) =>
                  j.status === 'sent' &&
                  (j.gmailThreadId === msg.threadId || j.contactEmail.toLowerCase() === msg.fromEmail.toLowerCase()),
              );

              if (!matchedContact && !matchedSentJob && !manual) continue;

              knownMsgIds.add(msg.id);
              newRepliesCount++;

              const companyName = matchedContact?.company || msg.fromEmail.split('@')[1]?.split('.')[0] || 'Company';
              const rawText = (msg.body || msg.snippet || '').toLowerCase();
              let classification: Awaited<ReturnType<typeof classifyIncomingReply>>;
              try {
                classification = await classifyIncomingReply({
                  fromName: msg.fromName,
                  fromEmail: msg.fromEmail,
                  company: companyName,
                  originalSubject: msg.subject,
                  replyText: msg.body || msg.snippet,
                  routing: stateRef.current.settings.aiRouting,
                });
              } catch {
                const isBounce =
                  rawText.includes('mailer-daemon') ||
                  rawText.includes('delivery status notification') ||
                  rawText.includes('out of office') ||
                  rawText.includes('automatic reply');
                const isOptOut =
                  rawText.includes('unsubscribe') ||
                  rawText.includes('remove me') ||
                  rawText.includes('not interested') ||
                  rawText.includes('stop emailing');
                classification = {
                  category: isBounce
                    ? 'Bounce/Auto-Reply'
                    : isOptOut
                      ? 'Not Interested'
                      : 'Needs Info',
                  confidence: 60,
                  reason: 'Classified via keyword fallback while AI classifier was unavailable.',
                  isUnsubscribeOrOptOut: isOptOut,
                  suggestedReply: '',
                };
              }

              const autoCloserCfg = stateRef.current.settings.autoCloser ?? DEFAULT_AUTO_CLOSER;
              let finalSuggestedReply = classification.suggestedReply || '';
              if (
                autoCloserCfg.enabled &&
                finalSuggestedReply &&
                autoCloserCfg.bookingUrl?.trim() &&
                isSafeHttpUrl(autoCloserCfg.bookingUrl) &&
                (classification.category === 'Hot Buyer / Interested' ||
                  classification.category === 'Needs Info') &&
                !finalSuggestedReply.includes(autoCloserCfg.bookingUrl.trim())
              ) {
                finalSuggestedReply = `${finalSuggestedReply.trimEnd()}\n\nYou can also pick any time that works best directly here: ${autoCloserCfg.bookingUrl.trim()}`;
              }

              let autoClosedByAi = false;
              let repliedBackBody: string | undefined;
              let repliedBackAt: string | undefined;

              if (
                autoCloserCfg.enabled &&
                autoCloserCfg.mode === 'auto_send_hot_buyers' &&
                classification.category === 'Hot Buyer / Interested' &&
                classification.confidence >= (autoCloserCfg.minConfidence || 85) &&
                finalSuggestedReply.trim() &&
                hasAccountAccessToken(acc.id)
              ) {
                try {
                  const autoSendRes = await sendViaGmailApi({
                    accountId: acc.id,
                    from: acc.email,
                    to: msg.fromEmail,
                    subject: msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`,
                    body: finalSuggestedReply.trim(),
                    threadId: msg.threadId,
                    inReplyTo: msg.messageIdHeader,
                  });
                  autoClosedByAi = true;
                  repliedBackBody = finalSuggestedReply.trim();
                  repliedBackAt = new Date().toISOString();
                  setSentMessages((prev) =>
                    [
                      {
                        id: `sent_autocloser_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        gmailMessageId: autoSendRes.id,
                        gmailThreadId: autoSendRes.threadId || msg.threadId,
                        toName: msg.fromName,
                        toEmail: msg.fromEmail,
                        company: companyName,
                        senderAccountId: acc.id,
                        senderAccountEmail: acc.email,
                        campaignId: matchedSentJob?.campaignId,
                        campaignName: matchedSentJob?.campaignName,
                        subject: msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`,
                        body: finalSuggestedReply.trim(),
                        sentAt: repliedBackAt,
                        source: 'reply' as const,
                      },
                      ...prev,
                    ].slice(0, 1000),
                  );
                } catch {
                  // Leave as draft ready for manual approval
                }
              }

              const newThread: InboxThread = {
                id: `thr_${msg.id}`,
                gmailMessageId: msg.id,
                gmailThreadId: msg.threadId,
                inReplyToHeader: msg.messageIdHeader,
                contactId: matchedContact?.id ?? `cnt_ext_${msg.id}`,
                contactName: msg.fromName,
                contactEmail: msg.fromEmail,
                company: companyName,
                senderAccountId: acc.id,
                senderAccountEmail: acc.email,
                campaignId: matchedSentJob?.campaignId,
                campaignName: matchedSentJob?.campaignName,
                variantUsed: matchedSentJob?.variantUsed,
                subject: msg.subject,
                originalSentBody: matchedSentJob?.bodyTemplate || '(Direct Gmail thread)',
                replyBody: msg.body || msg.snippet,
                receivedAt: msg.date,
                unread: autoClosedByAi ? false : msg.unread,
                category: classification.category,
                confidence: classification.confidence,
                classificationReason: classification.reason,
                suggestedReply: finalSuggestedReply,
                repliedBack: autoClosedByAi,
                repliedBackBody,
                repliedBackAt,
                autoClosedByAi,
              };

              setInboxThreads((prev) => [newThread, ...prev]);

              if (matchedSentJob?.campaignId && classification.category !== 'Bounce/Auto-Reply') {
                const targetCampaignId = matchedSentJob.campaignId;
                const isVariantB = matchedSentJob.variantUsed === 'B';
                setCampaigns((prev) =>
                  prev.map((c) => {
                    if (c.id !== targetCampaignId) return c;
                    const prevStats = c.abStats ?? {
                      variantASent: 0,
                      variantAReplied: 0,
                      variantBSent: 0,
                      variantBReplied: 0,
                    };
                    return {
                      ...c,
                      repliedCount: c.repliedCount + 1,
                      abStats: {
                        ...prevStats,
                        variantAReplied: prevStats.variantAReplied + (isVariantB ? 0 : 1),
                        variantBReplied: prevStats.variantBReplied + (isVariantB ? 1 : 0),
                      },
                    };
                  }),
                );
              }

              if (matchedContact) {
                setContacts((prev) =>
                  prev.map((c) => (c.id === matchedContact.id ? { ...c, status: 'replied' } : c)),
                );
                setQueueJobs((prev) =>
                  prev.map((j) =>
                    j.contactEmail.toLowerCase() === msg.fromEmail.toLowerCase() && j.status === 'queued'
                      ? { ...j, status: 'halted', error: `Follow-up halted: reply received (${classification.category})` }
                      : j,
                  ),
                );
              }

              const notif = stateRef.current.settings.notifications ?? DEFAULT_NOTIFICATIONS;
              const webhookCfg = stateRef.current.settings.webhooks ?? DEFAULT_WEBHOOKS;
              if (
                webhookCfg.enabled &&
                webhookCfg.url?.trim() &&
                (webhookCfg.pushAllReplies ||
                  (webhookCfg.pushHotBuyers &&
                    classification.category === 'Hot Buyer / Interested'))
              ) {
                void pushCrmWebhookApi({
                  url: webhookCfg.url.trim(),
                  event:
                    classification.category === 'Hot Buyer / Interested'
                      ? 'dmail.reply.hot_buyer'
                      : 'dmail.reply.received',
                  payload: {
                    fromName: msg.fromName,
                    fromEmail: msg.fromEmail,
                    company: companyName,
                    subject: msg.subject,
                    category: classification.category,
                    confidence: classification.confidence,
                    replySnippet: (msg.body || msg.snippet).slice(0, 500),
                    autoClosedByAi,
                  },
                })
                  .then(() => {
                    appendActivity({
                      type: 'webhook',
                      title: `Webhook fired (${classification.category})`,
                      detail: `${msg.fromEmail} synced to CRM webhook`,
                      contactEmail: msg.fromEmail,
                    });
                  })
                  .catch(() => {});
              }

              if (classification.category === 'Hot Buyer / Interested') {
                if (stateRef.current.settings.soundAlertsEnabled) {
                  playHotBuyerChime();
                }
                appendActivity({
                  type: 'hot_buyer',
                  title: autoClosedByAi
                    ? `AI Auto-Closed Hot Buyer: ${msg.fromName} (${companyName})`
                    : `Hot Buyer reply: ${msg.fromName} (${companyName})`,
                  detail: classification.reason,
                  accountEmail: acc.email,
                  contactEmail: msg.fromEmail,
                });
                if (notif.notifyOnNewReply) {
                  pushToast({
                    tone: 'hot_buyer',
                    title: autoClosedByAi
                      ? `AI Auto-Replied · ${msg.fromName}`
                      : `Hot Buyer Reply · ${msg.fromName}`,
                    message: autoClosedByAi
                      ? `Auto-sent booking closer (${classification.confidence}% confidence) to ${companyName}.`
                      : `${companyName} replied with buying intent. AI draft ready.`,
                    threadId: newThread.id,
                  });
                  if (notif.browserPushEnabled) {
                    void triggerBrowserNotification(
                      `Hot Buyer · ${msg.fromName}`,
                      `${companyName} replied with buying intent.`,
                    );
                  }
                }
              } else if (
                stateRef.current.settings.autoHaltOnOptOut &&
                (classification.isUnsubscribeOrOptOut ||
                  classification.category === 'Not Interested' ||
                  classification.category === 'Bounce/Auto-Reply')
              ) {
                const source = classification.category === 'Bounce/Auto-Reply' ? 'bounce' : 'auto_reply';
                addToDnc(msg.fromEmail, `${classification.category}: ${classification.reason}`, source);
                appendActivity({
                  type: 'dnc',
                  title: `Auto-suppressed ${msg.fromEmail}`,
                  detail: `${classification.category} detected — added to Global DNC`,
                  contactEmail: msg.fromEmail,
                });
              } else {
                appendActivity({
                  type: 'reply',
                  title: `Reply received from ${msg.fromName}`,
                  detail: `Classified as ${classification.category} (${classification.confidence}%)`,
                  accountEmail: acc.email,
                  contactEmail: msg.fromEmail,
                });
                if (notif.notifyOnNewReply && !notif.notifyOnHotBuyerOnly) {
                  if (stateRef.current.settings.soundAlertsEnabled) {
                    playHotBuyerChime();
                  }
                  pushToast({
                    tone: 'info',
                    title: `New Reply · ${msg.fromName}`,
                    message: `${classification.category}: "${(msg.snippet || msg.body || '').slice(0, 80)}"`,
                    threadId: newThread.id,
                  });
                  if (notif.browserPushEnabled) {
                    void triggerBrowserNotification(
                      `New Message from ${msg.fromName}`,
                      `${classification.category} · ${(msg.snippet || msg.body || '').slice(0, 90)}`,
                    );
                  }
                }
              }
            }
          } catch (err: unknown) {
            if (err instanceof GmailApiError && err.status === 401) {
              setAccounts((prev) =>
                prev.map((a) =>
                  a.id === acc.id ? { ...a, health: 'needs_reauth', lastError: err.message } : a,
                ),
              );
            }
            if (manual) {
              pushToast({
                tone: 'error',
                title: `Sync Error (${acc.email})`,
                message: err instanceof Error ? err.message : 'Failed to sync Gmail messages.',
              });
            }
          }
        }

        setLastInboxSyncAt(new Date().toISOString());
        if (manual) {
          const parts: string[] = [];
          if (newRepliesCount > 0) parts.push(`classified ${newRepliesCount} incoming reply(s)`);
          if (newSentCount > 0) parts.push(`synced ${newSentCount} sent email(s)`);
          pushToast({
            tone: 'info',
            title: 'Inbox Sync Complete',
            message:
              parts.length > 0
                ? `Successfully ${parts.join(' and ')}.`
                : 'No new incoming or sent messages found across connected accounts.',
          });
        }
      } finally {
        isSyncingInboxRef.current = false;
        setSyncingInbox(false);
      }
    },
    [addToDnc, appendActivity, pushToast],
  );

  // Automatic 60-second IMAP reply polling when sender accounts are active
  useEffect(() => {
    const timer = window.setInterval(() => {
      const anyAuth = stateRef.current.accounts.some((a) => hasAccountAccessToken(a.id));
      if (anyAuth) {
        void syncInboxMessages(false);
      }
    }, 60000);
    return () => window.clearInterval(timer);
  }, [syncInboxMessages]);

  const markThreadRead = useCallback((threadId: string) => {
    setInboxThreads((prev) => prev.map((t) => (t.id === threadId ? { ...t, unread: false } : t)));
  }, []);

  const sendInboxReply = useCallback(
    async (threadId: string, body: string) => {
      const thread = stateRef.current.inboxThreads.find((t) => t.id === threadId);
      if (!thread) return;

      let sendResult: { id: string; threadId: string };
      try {
        sendResult = await sendViaGmailApi({
          accountId: thread.senderAccountId,
          from: thread.senderAccountEmail,
          to: thread.contactEmail,
          subject: thread.subject.startsWith('Re:') ? thread.subject : `Re: ${thread.subject}`,
          body,
          threadId: thread.gmailThreadId,
          inReplyTo: thread.inReplyToHeader,
        });
      } catch (err: unknown) {
        if (err instanceof GmailApiError && err.status === 401) {
          setAccounts((prev) =>
            prev.map((a) =>
              a.id === thread.senderAccountId
                ? { ...a, health: 'needs_reauth', lastError: err.message }
                : a,
            ),
          );
        }
        throw err;
      }

      const now = new Date().toISOString();
      const replySubject = thread.subject.startsWith('Re:') ? thread.subject : `Re: ${thread.subject}`;
      setInboxThreads((prev) =>
        prev.map((t) =>
          t.id === threadId
            ? { ...t, unread: false, repliedBack: true, repliedBackAt: now, repliedBackBody: body }
            : t,
        ),
      );
      const sentRecord: SentEmailRecord = {
        id: `sent_reply_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        gmailMessageId: sendResult.id,
        gmailThreadId: sendResult.threadId || thread.gmailThreadId,
        toName: thread.contactName,
        toEmail: thread.contactEmail,
        company: thread.company,
        senderAccountId: thread.senderAccountId,
        senderAccountEmail: thread.senderAccountEmail,
        campaignId: thread.campaignId,
        campaignName: thread.campaignName,
        subject: replySubject,
        body,
        sentAt: now,
        source: 'reply',
      };
      setSentMessages((prev) => [sentRecord, ...prev].slice(0, 1000));
      appendActivity({
        type: 'reply',
        title: `Replied to ${thread.contactName}`,
        detail: `Sent response from ${thread.senderAccountEmail}`,
        accountEmail: thread.senderAccountEmail,
        contactEmail: thread.contactEmail,
      });
      pushToast({
        tone: 'success',
        title: 'Reply Sent',
        message: `Delivered to ${thread.contactEmail} from ${thread.senderAccountEmail}.`,
      });
    },
    [appendActivity, pushToast],
  );

  const sendDirectFollowUp = useCallback(
    async (params: {
      senderAccountId: string;
      toEmail: string;
      toName: string;
      company?: string;
      subject: string;
      body: string;
      threadId?: string;
    }) => {
      const account =
        stateRef.current.accounts.find((a) => a.id === params.senderAccountId) ??
        stateRef.current.accounts.find((a) => hasAccountAccessToken(a.id));
      if (!account) {
        throw new Error('No connected sender account available. Connect one in Sender Accounts.');
      }
      const trimmedSubject = params.subject.trim();
      const subject = trimmedSubject.startsWith('Re:') ? trimmedSubject : `Re: ${trimmedSubject}`;
      const body = params.body.trim();
      if (!body) {
        throw new Error('Follow-up message cannot be empty.');
      }

      let sendResult: { id: string; threadId: string };
      try {
        sendResult = await sendViaGmailApi({
          accountId: account.id,
          from: account.email,
          to: params.toEmail,
          subject,
          body,
          threadId: params.threadId,
        });
      } catch (err: unknown) {
        if (err instanceof GmailApiError && err.status === 401) {
          setAccounts((prev) =>
            prev.map((a) =>
              a.id === account.id ? { ...a, health: 'needs_reauth', lastError: err.message } : a,
            ),
          );
        }
        throw err;
      }

      const now = new Date().toISOString();
      const sentRecord: SentEmailRecord = {
        id: `sent_direct_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        gmailMessageId: sendResult.id,
        gmailThreadId: sendResult.threadId || params.threadId,
        toName: params.toName || params.toEmail,
        toEmail: params.toEmail,
        company: params.company || params.toEmail.split('@')[1]?.split('.')[0] || 'Company',
        senderAccountId: account.id,
        senderAccountEmail: account.email,
        subject,
        body,
        sentAt: now,
        source: 'direct',
      };
      setSentMessages((prev) => [sentRecord, ...prev].slice(0, 1000));
      appendActivity({
        type: 'sent',
        title: `Sent follow-up to ${params.toName || params.toEmail}`,
        detail: `Via ${account.email} · Subject: "${subject}"`,
        accountEmail: account.email,
        contactEmail: params.toEmail,
      });
      pushToast({
        tone: 'success',
        title: 'Follow-Up Sent',
        message: `Delivered to ${params.toEmail} from ${account.email}.`,
      });
    },
    [appendActivity, pushToast],
  );

  const overrideThreadCategory = useCallback((threadId: string, category: ReplyCategory) => {
    setInboxThreads((prev) => prev.map((t) => (t.id === threadId ? { ...t, category } : t)));
  }, []);

  const runAutoCloserOnUnreplied = useCallback(async (): Promise<number> => {
    const autoCfg = stateRef.current.settings.autoCloser ?? DEFAULT_AUTO_CLOSER;
    const targets = stateRef.current.inboxThreads.filter(
      (t) =>
        !t.repliedBack &&
        (t.category === 'Hot Buyer / Interested' || t.category === 'Needs Info'),
    );
    if (targets.length === 0) return 0;

    let draftedCount = 0;
    for (const thr of targets.slice(0, 10)) {
      try {
        const res = await draftSmartReply({
          fromName: thr.contactName,
          company: thr.company,
          replyText: thr.replyBody,
          category: thr.category,
          closingTechnique: autoCfg.defaultClosingTechnique || 'Assumptive Two-Slot',
          toneInstruction:
            autoCfg.bookingUrl && isSafeHttpUrl(autoCfg.bookingUrl)
              ? `Include booking link naturally if proposing a time: ${autoCfg.bookingUrl.trim()}`
              : undefined,
          routing: stateRef.current.settings.aiRouting,
        });
        let draft = res.draft;
        if (
          autoCfg.bookingUrl &&
          isSafeHttpUrl(autoCfg.bookingUrl) &&
          !draft.includes(autoCfg.bookingUrl.trim())
        ) {
          draft = `${draft.trimEnd()}\n\nBooking link: ${autoCfg.bookingUrl.trim()}`;
        }
        setInboxThreads((prev) =>
          prev.map((item) => (item.id === thr.id ? { ...item, suggestedReply: draft } : item)),
        );
        draftedCount++;
      } catch {
        // Continue remaining threads
      }
    }
    if (draftedCount > 0) {
      pushToast({
        tone: 'success',
        title: 'AI Closer Drafts Ready',
        message: `Generated closing replies for ${draftedCount} open buyer/prospect thread(s).`,
      });
    }
    return draftedCount;
  }, [pushToast]);

  const followUpQuietLeads = useCallback(
    async (daysThreshold?: number): Promise<number> => {
      const autoCfg = stateRef.current.settings.autoCloser ?? DEFAULT_AUTO_CLOSER;
      const days = Math.max(1, daysThreshold ?? autoCfg.autoFollowUpQuietDays ?? 4);
      const cutoffMs = Date.now() - days * 86400000;
      const dncSet = new Set(stateRef.current.dncList.map((d) => d.email.toLowerCase()));
      const repliedEmails = new Set(
        stateRef.current.inboxThreads.map((t) => t.contactEmail.toLowerCase()),
      );
      const alreadyQueued = new Set(
        stateRef.current.queueJobs
          .filter((j) => j.status === 'queued' || j.status === 'sending')
          .map((j) => j.contactEmail.toLowerCase()),
      );

      // Find latest sent per quiet recipient older than cutoff
      const latestSentByEmail = new Map<string, SentEmailRecord>();
      for (const s of stateRef.current.sentMessages) {
        if (s.source === 'warmup') continue;
        const emailLower = s.toEmail.toLowerCase();
        if (dncSet.has(emailLower) || repliedEmails.has(emailLower) || alreadyQueued.has(emailLower)) {
          continue;
        }
        const prev = latestSentByEmail.get(emailLower);
        if (!prev || new Date(s.sentAt).getTime() > new Date(prev.sentAt).getTime()) {
          latestSentByEmail.set(emailLower, s);
        }
      }

      const quietList = Array.from(latestSentByEmail.values())
        .filter((s) => new Date(s.sentAt).getTime() <= cutoffMs)
        .slice(0, 25);

      if (quietList.length === 0) {
        pushToast({
          tone: 'info',
          title: 'No Quiet Leads Found',
          message: `No unreplied sent leads older than ${days} day(s) awaiting follow-up.`,
        });
        return 0;
      }

      const bookingLine =
        autoCfg.bookingUrl && isSafeHttpUrl(autoCfg.bookingUrl)
          ? `\n\nIf you'd like to grab 10 minutes directly, here's my calendar: ${autoCfg.bookingUrl.trim()}`
          : '';

      const items: CustomEmailItem[] = quietList.map((s) => ({
        email: s.toEmail,
        first_name: s.toName,
        company: s.company,
        subject: s.subject.startsWith('Re:') ? s.subject : `Re: ${s.subject}`,
        body: `Hi ${s.toName || 'there'},\n\nFloating this back to the top of your inbox in case my previous note about ${s.company || 'your team'} got buried.\n\nWorth a quick look this week, or should I close the loop for now?${bookingLine}`,
      }));

      const res = queueCustomEmails({
        items,
        campaignName: `AI Quiet-Lead Nudge (${days}d+)`,
        launchImmediately: true,
      });
      pushToast({
        tone: 'success',
        title: 'Quiet-Lead Follow-Ups Queued',
        message: `Queued ${res.queuedCount} closing nudge email(s) for silent prospects (${days}+ days).`,
      });
      return res.queuedCount;
    },
    [pushToast, queueCustomEmails],
  );

  const sendChatCommand = useCallback(
    async (rawMessage: string) => {
      const trimmed = rawMessage.trim();
      if (!trimmed || chatBusy) return;

      const userMsg: AiChatMessage = {
        id: `msg_${Date.now()}_u`,
        role: 'user',
        content: trimmed,
        timestamp: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, userMsg]);
      setChatBusy(true);

      try {
        const s = stateRef.current;
        const authorizedAccounts = s.accounts.filter((a) => a.health === 'healthy' && hasAccountAccessToken(a.id));
        const totalSentToday = s.accounts.reduce((sum, a) => sum + a.sentToday, 0);

        const workspaceSummary = {
          accountsCount: s.accounts.length,
          authorizedAccountsCount: authorizedAccounts.length,
          authorizedEmails: authorizedAccounts.map((a) => a.email),
          contactsCount: s.contacts.length,
          activeContactsCount: s.contacts.filter((c) => c.status === 'active').length,
          verifiedContactsCount: s.contacts.filter((c) => c.validationStatus === 'valid').length,
          unvalidatedContactsCount: s.contacts.filter(
            (c) => !c.validationStatus || c.validationStatus === 'unverified',
          ).length,
          segments: s.segments.map((seg) => ({ id: seg.id, name: seg.name })),
          sampleContacts: s.contacts.slice(0, 35).map((c) => ({
            email: c.email,
            first_name: c.first_name,
            company: c.company,
            industry: c.industry,
            location: c.location,
            segment: c.segment,
            validationStatus: c.validationStatus,
            hasOffer: Boolean(c.offer),
          })),
          campaigns: s.campaigns.slice(0, 15).map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status,
            scheduledStartAt: c.scheduledStartAt,
            sentCount: c.sentCount,
            repliedCount: c.repliedCount,
          })),
          queuedJobsCount: s.queueJobs.filter((j) => j.status === 'queued').length,
          hotBuyerReplies: s.inboxThreads
            .filter((t) => t.category === 'Hot Buyer / Interested')
            .slice(0, 6)
            .map((t) => ({ id: t.id, name: t.contactName, company: t.company, email: t.contactEmail })),
          unreadThreads: s.inboxThreads
            .filter((t) => t.unread)
            .slice(0, 6)
            .map((t) => ({ id: t.id, name: t.contactName, email: t.contactEmail, category: t.category })),
          unreadRepliesCount: s.inboxThreads.filter((t) => t.unread).length,
          dncCount: s.dncList.length,
          totalSentToday,
          globalDailyCap: s.settings.globalDailyCap,
          globalBatchCap: s.settings.globalBatchCap,
          delayWindowSec: [s.settings.minDelaySec, s.settings.maxDelaySec],
          trainedSalesTechniques: salesPlaybook
            .filter((t) => t.enabled)
            .map((t) => `${t.name} (${t.category})`),
        };

        const res = await sendAgentCommand({
          message: trimmed,
          history: s.chatMessages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
          workspaceSummary,
          routing: s.settings.aiRouting,
        });

        const actionsExecuted: ChatActionLog[] = [];
        for (const action of res.actions) {
          try {
            if (action.type === 'research_sales_techniques') {
              const p = action.params;
              const topic = typeof p.topic === 'string' ? p.topic : '';
              setResearchingSales(true);
              try {
                const trained = await researchSalesTechniquesApi({
                  topic,
                  routing: stateRef.current.settings.aiRouting,
                });
                if (Array.isArray(trained.allTechniques)) {
                  setSalesPlaybook(trained.allTechniques);
                }
                actionsExecuted.push({
                  type: 'research_sales_techniques',
                  summary: `Researched & trained ${trained.addedCount} new and ${trained.updatedCount} updated sales/closing technique(s)${trained.sourceUrls.length > 0 ? ` from ${trained.sourceUrls.length} live web source(s)` : ''}`,
                  success: true,
                });
              } finally {
                setResearchingSales(false);
              }
            } else if (action.type === 'queue_custom_emails') {
              const p = action.params;
              const rawItems = Array.isArray(p.items) ? (p.items as CustomEmailItem[]) : [];
              if (rawItems.length === 0) {
                actionsExecuted.push({
                  type: 'queue_custom_emails',
                  summary: 'No valid email/message pairs found to queue.',
                  success: false,
                });
              } else {
                const dispatchRes = queueCustomEmails({
                  items: rawItems,
                  campaignName: typeof p.campaignName === 'string' ? p.campaignName : undefined,
                  scheduleAt: typeof p.scheduleAt === 'string' ? p.scheduleAt : undefined,
                  launchImmediately: p.launchImmediately !== false,
                });
                actionsExecuted.push({
                  type: 'queue_custom_emails',
                  summary:
                    dispatchRes.queuedCount > 0
                      ? `Queued ${dispatchRes.queuedCount} custom recipient email(s)${dispatchRes.skippedCount > 0 ? ` (${dispatchRes.skippedCount} skipped)` : ''}`
                      : `Created draft custom batch for ${rawItems.length} email(s) (connect a healthy sender account to dispatch)`,
                  success: dispatchRes.queuedCount > 0,
                });
              }
            } else if (action.type === 'generate_leads') {
              const p = action.params;
              const requestedLimit = Math.min(1500, Math.max(1, Number(p.limit) || 10));
              const wantOffers = Boolean(p.generateOffers);
              const offerCtx = typeof p.offerContext === 'string' ? p.offerContext : '';

              if (requestedLimit > 25) {
                await startHighVolumeLeadDiscovery({
                  query: String(p.query || p.industry || ''),
                  industry: String(p.industry || ''),
                  location: String(p.location || ''),
                  limit: requestedLimit,
                  source: (p.source as LeadDiscoverySource) || 'auto',
                  generateOffers: wantOffers,
                  offerContext: offerCtx,
                });
                actionsExecuted.push({
                  type: 'generate_leads',
                  summary: `Started high-volume discovery job for up to ${requestedLimit.toLocaleString()} leads${wantOffers ? ' + tailored AI offers' : ''} (streaming live into Contacts)`,
                  success: true,
                });
              } else {
                const disc = await discoverAndAddLeads({
                  query: String(p.query || p.industry || ''),
                  industry: String(p.industry || ''),
                  location: String(p.location || ''),
                  limit: requestedLimit,
                  source: (p.source as LeadDiscoverySource) || 'auto',
                  generateOffers: wantOffers,
                  offerContext: offerCtx,
                });
                actionsExecuted.push({
                  type: 'generate_leads',
                  summary: `Discovered & verified ${disc.addedCount} new leads (${disc.companiesScanned} organizations scanned via ${disc.sourcesQueried.join(', ') || 'Free APIs'})`,
                  success: true,
                });
              }
            } else if (action.type === 'generate_offers') {
              const p = action.params;
              const offerCtx = String(p.offerContext || '').trim();
              const emailFilter = Array.isArray(p.emails)
                ? new Set(p.emails.map((e) => String(e).toLowerCase()))
                : null;
              const segFilter = typeof p.segmentName === 'string' ? p.segmentName.toLowerCase() : '';
              const indFilter = typeof p.industry === 'string' ? p.industry.toLowerCase() : '';
              const locFilter = typeof p.location === 'string' ? p.location.toLowerCase() : '';
              const onlyMissing = p.onlyMissing !== false;
              const maxCount = Math.min(100, Math.max(1, Number(p.limit) || 25));

              const matched = stateRef.current.contacts
                .filter((c) => c.status === 'active')
                .filter((c) => !onlyMissing || !c.offer)
                .filter((c) => !emailFilter || emailFilter.has(c.email.toLowerCase()))
                .filter((c) => !segFilter || (c.segment || '').toLowerCase().includes(segFilter))
                .filter((c) => !indFilter || c.industry.toLowerCase().includes(indFilter))
                .filter((c) => !locFilter || c.location.toLowerCase().includes(locFilter))
                .slice(0, maxCount);

              if (matched.length === 0 || !offerCtx) {
                actionsExecuted.push({
                  type: 'generate_offers',
                  summary: !offerCtx ? 'Provide your offer/service pitch context.' : 'No matching contacts found without offers.',
                  success: false,
                });
              } else {
                const offerRes = await generateOffersForContacts(
                  matched.map((c) => c.id),
                  offerCtx,
                );
                actionsExecuted.push({
                  type: 'generate_offers',
                  summary: `Generated tailored AI offers ({offer}) for ${offerRes.updatedCount} lead(s)`,
                  success: offerRes.updatedCount > 0,
                });
              }
            } else if (action.type === 'segment_leads') {
              const p = action.params;
              const segName = String(p.segmentName || 'AI Segment').trim();
              const tag = typeof p.tag === 'string' ? p.tag.trim() : undefined;
              const criteria = (p.criteria && typeof p.criteria === 'object' ? p.criteria : {}) as Record<string, string>;

              const matched = stateRef.current.contacts.filter((c) => {
                if (criteria.status && c.status !== criteria.status) return false;
                if (criteria.validationStatus && c.validationStatus !== criteria.validationStatus) return false;
                if (criteria.industry && !c.industry.toLowerCase().includes(criteria.industry.toLowerCase())) return false;
                if (criteria.location && !c.location.toLowerCase().includes(criteria.location.toLowerCase())) return false;
                if (criteria.leadSource && !c.lead_source.toLowerCase().includes(criteria.leadSource.toLowerCase())) return false;
                if (criteria.search) {
                  const q = criteria.search.toLowerCase();
                  if (
                    !c.email.toLowerCase().includes(q) &&
                    !c.company.toLowerCase().includes(q) &&
                    !c.industry.toLowerCase().includes(q) &&
                    !c.location.toLowerCase().includes(q)
                  ) {
                    return false;
                  }
                }
                return true;
              });

              saveSegment({
                name: segName,
                filters: {
                  status: criteria.status,
                  validationStatus: criteria.validationStatus,
                  industry: criteria.industry,
                  location: criteria.location,
                  leadSource: criteria.leadSource,
                  search: criteria.search,
                  tag,
                },
              });
              assignSegmentToContacts(
                matched.map((m) => m.id),
                segName,
                tag,
              );
              actionsExecuted.push({
                type: 'segment_leads',
                summary: `Saved segment "${segName}" and tagged ${matched.length} matching lead(s)`,
                success: true,
              });
            } else if (action.type === 'validate_contacts') {
              const onlyUnvalidated = Boolean(action.params?.onlyUnvalidated);
              const val = await validateWorkspaceContacts(onlyUnvalidated);
              actionsExecuted.push({
                type: 'validate_contacts',
                summary: `Validated ${val.validatedCount} contacts: ${val.validCount} valid, ${val.riskyCount} role-based, ${val.invalidCount} invalid/no-MX`,
                success: true,
              });
            } else if (action.type === 'create_campaign') {
              const p = action.params;
              const segName = typeof p.segmentName === 'string' ? p.segmentName.trim().toLowerCase() : '';
              const latestContacts = stateRef.current.contacts.filter(
                (c) => c.status === 'active' && (!segName || (c.segment || '').toLowerCase() === segName),
              );
              const latestAuthAccounts = stateRef.current.accounts.filter(
                (a) => a.health === 'healthy' && hasAccountAccessToken(a.id),
              );
              const step2Enabled = Boolean(p.subject2 && p.body2);
              const step3Enabled = Boolean(p.subject3 && p.body3);
              const scheduledStartAt = typeof p.scheduledStartAt === 'string' ? p.scheduledStartAt : undefined;

              const cmp = createCampaign({
                name: String(p.name || 'AI Outreach Campaign'),
                status: 'draft',
                segmentName: typeof p.segmentName === 'string' ? p.segmentName : undefined,
                scheduledStartAt,
                senderAccountIds: latestAuthAccounts.map((a) => a.id),
                contactIds: latestContacts.map((c) => c.id),
                useAiVariation: p.useAiVariation !== false,
                steps: [
                  {
                    stepNumber: 1,
                    delayDays: 0,
                    enabled: true,
                    subject: String(p.subject1 || 'Quick question for {company}'),
                    body: String(p.body1 || 'Hi {first_name},\n\nReached out regarding {company}.\n\nBest,'),
                  },
                  {
                    stepNumber: 2,
                    delayDays: Math.max(1, Number(p.delayDays2) || 3),
                    enabled: step2Enabled,
                    subject: String(p.subject2 || ''),
                    body: String(p.body2 || ''),
                  },
                  {
                    stepNumber: 3,
                    delayDays: Math.max(2, Number(p.delayDays3) || 7),
                    enabled: step3Enabled,
                    subject: String(p.subject3 || ''),
                    body: String(p.body3 || ''),
                  },
                ],
              });

              const shouldLaunch = Boolean(p.launchImmediately) || Boolean(scheduledStartAt);
              if (shouldLaunch && latestAuthAccounts.length > 0 && latestContacts.length > 0) {
                launchCampaign(cmp.id, scheduledStartAt);
                actionsExecuted.push({
                  type: 'create_campaign',
                  summary: scheduledStartAt
                    ? `Created and scheduled "${cmp.name}" for ${new Date(scheduledStartAt).toLocaleString()} (${latestContacts.length} leads)`
                    : `Created and launched "${cmp.name}" to ${latestContacts.length} leads across ${latestAuthAccounts.length} sender(s)`,
                  success: true,
                });
              } else {
                actionsExecuted.push({
                  type: 'create_campaign',
                  summary: `Created campaign draft "${cmp.name}" (${latestContacts.length} contacts${latestAuthAccounts.length === 0 ? ' — connect a sender account to launch' : ''})`,
                  success: true,
                });
              }
            } else if (action.type === 'delete_campaign') {
              const p = action.params;
              const targetId = typeof p.campaignId === 'string' ? p.campaignId : '';
              const targetName = typeof p.campaignName === 'string' ? p.campaignName.toLowerCase() : '';
              const match = stateRef.current.campaigns.find(
                (c) => c.id === targetId || (targetName && c.name.toLowerCase().includes(targetName)),
              );
              if (match) {
                deleteCampaign(match.id);
                actionsExecuted.push({
                  type: 'delete_campaign',
                  summary: `Deleted campaign "${match.name}"`,
                  success: true,
                });
              } else {
                actionsExecuted.push({
                  type: 'delete_campaign',
                  summary: 'Matching campaign not found to delete.',
                  success: false,
                });
              }
            } else if (action.type === 'pause_campaign') {
              const p = action.params;
              const targetId = typeof p.campaignId === 'string' ? p.campaignId : '';
              const targetName = typeof p.campaignName === 'string' ? p.campaignName.toLowerCase() : '';
              const match = stateRef.current.campaigns.find(
                (c) => c.id === targetId || (targetName && c.name.toLowerCase().includes(targetName)),
              );
              if (match) {
                pauseCampaign(match.id);
                actionsExecuted.push({
                  type: 'pause_campaign',
                  summary: `Paused campaign "${match.name}"`,
                  success: true,
                });
              }
            } else if (action.type === 'resume_campaign') {
              const p = action.params;
              const targetId = typeof p.campaignId === 'string' ? p.campaignId : '';
              const targetName = typeof p.campaignName === 'string' ? p.campaignName.toLowerCase() : '';
              const match = stateRef.current.campaigns.find(
                (c) => c.id === targetId || (targetName && c.name.toLowerCase().includes(targetName)),
              );
              if (match) {
                resumeCampaign(match.id);
                actionsExecuted.push({
                  type: 'resume_campaign',
                  summary: `Resumed campaign "${match.name}"`,
                  success: true,
                });
              }
            } else if (action.type === 'enrich_leads') {
              const p = action.params;
              const seg = typeof p.segmentName === 'string' ? p.segmentName.toLowerCase() : '';
              const maxCount = Math.min(20, Math.max(1, Number(p.limit) || 10));
              const ids = stateRef.current.contacts
                .filter((c) => !seg || (c.segment || '').toLowerCase().includes(seg))
                .slice(0, maxCount)
                .map((c) => c.id);
              const enr = await enrichContactsWithWebsites(ids);
              actionsExecuted.push({
                type: 'enrich_leads',
                summary: `Enriched ${enr.enrichedCount} contact(s) from live websites`,
                success: enr.enrichedCount > 0,
              });
            } else if (action.type === 'reply_inbox_thread') {
              const p = action.params;
              const tId = typeof p.threadId === 'string' ? p.threadId : '';
              const cEmail = typeof p.contactEmail === 'string' ? p.contactEmail.toLowerCase() : '';
              const body = String(p.body || '').trim();
              const thread = stateRef.current.inboxThreads.find(
                (t) => t.id === tId || (cEmail && t.contactEmail.toLowerCase() === cEmail),
              );
              if (!thread || !body) {
                actionsExecuted.push({
                  type: 'reply_inbox_thread',
                  summary: 'Thread or reply body not found.',
                  success: false,
                });
              } else {
                await sendInboxReply(thread.id, body);
                actionsExecuted.push({
                  type: 'reply_inbox_thread',
                  summary: `Sent reply to ${thread.contactEmail}`,
                  success: true,
                });
              }
            } else if (action.type === 'pause_queue') {
              setQueueStatus('paused');
              actionsExecuted.push({ type: 'pause_queue', summary: 'Paused outbound sending queue', success: true });
            } else if (action.type === 'resume_queue') {
              const hasQueued = stateRef.current.queueJobs.some((j) => j.status === 'queued');
              if (hasQueued) {
                setQueueStatus('running');
                setCountdownSeconds(2);
                actionsExecuted.push({ type: 'resume_queue', summary: 'Resumed autonomous queue', success: true });
              } else {
                actionsExecuted.push({
                  type: 'resume_queue',
                  summary: 'No queued jobs to resume',
                  success: false,
                });
              }
            } else if (action.type === 'sync_inbox') {
              await syncInboxMessages(true);
              actionsExecuted.push({
                type: 'sync_inbox',
                summary: 'Synced connected inboxes & classified new replies',
                success: true,
              });
            } else if (action.type === 'add_dnc') {
              const email = String(action.params?.email || '').trim().toLowerCase();
              if (email) {
                addToDnc(email, String(action.params?.reason || 'Added via AI Assistant'), 'manual');
                actionsExecuted.push({
                  type: 'add_dnc',
                  summary: `Added ${email} to Global DNC`,
                  success: true,
                });
              }
            } else if (action.type === 'update_settings') {
              const p = action.params;
              const patch: Partial<RotationSettings> = {};
              if (p.globalDailyCap !== undefined) {
                patch.globalDailyCap = Math.min(10000, Math.max(1, Number(p.globalDailyCap) || 10000));
              }
              if (p.globalBatchCap !== undefined) {
                patch.globalBatchCap = Math.min(500, Math.max(5, Number(p.globalBatchCap) || 50));
              }
              if (p.minDelaySec !== undefined) {
                patch.minDelaySec = Math.max(5, Number(p.minDelaySec) || 30);
              }
              if (p.maxDelaySec !== undefined) {
                patch.maxDelaySec = Math.max(10, Number(p.maxDelaySec) || 120);
              }
              updateSettings(patch);
              actionsExecuted.push({
                type: 'update_settings',
                summary: 'Updated rotation & daily cap settings',
                success: true,
              });
            }
          } catch (actErr: unknown) {
            actionsExecuted.push({
              type: action.type,
              summary: actErr instanceof Error ? actErr.message : 'Action failed',
              success: false,
            });
          }
        }

        const assistantMsg: AiChatMessage = {
          id: `msg_${Date.now()}_a`,
          role: 'assistant',
          content: res.reply,
          timestamp: new Date().toISOString(),
          providerUsed: res.providerUsed,
          modelUsed: res.modelUsed,
          tokensUsed: res.tokensUsed,
          actionsExecuted,
        };
        setChatMessages((prev) => [...prev, assistantMsg]);
        void refreshAiHealth();
        void refreshTokenLimits();
      } catch (err: unknown) {
        void refreshAiHealth();
        const errMsg = err instanceof Error ? err.message : 'Unable to process AI command.';
        setChatMessages((prev) => [
          ...prev,
          {
            id: `msg_${Date.now()}_err`,
            role: 'assistant',
            content: `I ran into an issue completing that request: ${errMsg}`,
            timestamp: new Date().toISOString(),
          },
        ]);
      } finally {
        setChatBusy(false);
      }
    },
    [
      addToDnc,
      assignSegmentToContacts,
      chatBusy,
      createCampaign,
      deleteCampaign,
      discoverAndAddLeads,
      enrichContactsWithWebsites,
      generateOffersForContacts,
      launchCampaign,
      pauseCampaign,
      queueCustomEmails,
      refreshAiHealth,
      refreshTokenLimits,
      resumeCampaign,
      salesPlaybook,
      saveSegment,
      sendInboxReply,
      startHighVolumeLeadDiscovery,
      syncInboxMessages,
      updateSettings,
      validateWorkspaceContacts,
    ],
  );

  const clearChatHistory = useCallback(() => {
    setChatMessages([]);
  }, []);

  const researchAndTrainSales = useCallback(
    async (topic?: string) => {
      setResearchingSales(true);
      try {
        const res = await researchSalesTechniquesApi({
          topic,
          routing: stateRef.current.settings.aiRouting,
        });
        if (Array.isArray(res.allTechniques)) {
          setSalesPlaybook(res.allTechniques);
        }
        void refreshTokenLimits();
        pushToast({
          tone: 'success',
          title: 'AI Sales Playbook Updated',
          message: `Trained ${res.addedCount} new and ${res.updatedCount} updated sales & closing technique(s).`,
        });
        return {
          addedCount: res.addedCount,
          updatedCount: res.updatedCount,
          researchSummary: res.researchSummary,
          sourceUrls: res.sourceUrls,
        };
      } finally {
        setResearchingSales(false);
      }
    },
    [pushToast, refreshTokenLimits],
  );

  const toggleSalesTechnique = useCallback(async (id: string, enabled: boolean) => {
    const res = await toggleSalesTechniqueApi(id, enabled);
    if (Array.isArray(res.techniques)) {
      setSalesPlaybook(res.techniques);
    }
  }, []);

  const deleteSalesTechnique = useCallback(async (id: string) => {
    const res = await deleteSalesTechniqueApi(id);
    if (Array.isArray(res.techniques)) {
      setSalesPlaybook(res.techniques);
    }
  }, []);

  const value: OutreachContextValue = {
    activeNav,
    setActiveNav,
    theme,
    toggleTheme,
    workspaceLoaded,
    geminiConfigured,
    aiHealth,
    tokenLimits,
    currentUser,
    personalKeysStatus,
    refreshAiHealth,
    refreshTokenLimits,
    refreshPersonalKeysStatus,
    registerAccount,
    loginAccount,
    logoutAccount,
    savePersonalKeys,
    accounts,
    contacts,
    segments,
    campaigns,
    queueJobs,
    inboxThreads,
    sentMessages,
    dncList,
    warmupLogs,
    activityFeed,
    chatMessages,
    chatBusy,
    salesPlaybook,
    researchingSales,
    settings,
    activeLeadJob,
    queueStatus,
    countdownSeconds,
    activeSenderId,
    selectedThreadId,
    setSelectedThreadId,
    syncingInbox,
    lastInboxSyncAt,
    toasts,
    dismissToast,
    pushToast,
    updateSettings,
    connectSmtpAccount,
    updateAccount,
    removeAccount,
    resetAccountHealth,
    checkAccountDns,
    runWarmupCycle,
    addContacts,
    removeContact,
    bulkDeleteContacts,
    bulkAddToDnc,
    addToDnc,
    removeFromDnc,
    saveSegment,
    deleteSegment,
    assignSegmentToContacts,
    discoverAndAddLeads,
    startHighVolumeLeadDiscovery,
    cancelHighVolumeLeadDiscovery,
    generateOffersForContacts,
    enrichContactsWithWebsites,
    pushContactsToWebhook,
    validateWorkspaceContacts,
    createCampaign,
    updateCampaign,
    pauseCampaign,
    resumeCampaign,
    launchCampaign,
    deleteCampaign,
    queueCustomEmails,
    toggleQueuePauseResume,
    clearCompletedQueue,
    syncInboxMessages,
    markThreadRead,
    sendInboxReply,
    sendDirectFollowUp,
    overrideThreadCategory,
    runAutoCloserOnUnreplied,
    followUpQuietLeads,
    sendChatCommand,
    clearChatHistory,
    refreshSalesPlaybook,
    researchAndTrainSales,
    toggleSalesTechnique,
    deleteSalesTechnique,
  };

  return <OutreachContext.Provider value={value}>{children}</OutreachContext.Provider>;
}

export function useOutreach(): OutreachContextValue {
  const ctx = useContext(OutreachContext);
  if (!ctx) {
    throw new Error('useOutreach must be used within OutreachProvider');
  }
  return ctx;
}
