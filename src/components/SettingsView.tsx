import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  Bot,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  UserCheck,
  Volume2,
  Webhook,
} from 'lucide-react';
import {
  DEFAULT_AUTO_CLOSER,
  DEFAULT_DELIVERABILITY,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_OPENROUTER_MODELS,
  DEFAULT_WEBHOOKS,
  useOutreach,
} from '../context/OutreachContext';
import { AiProviderId, PersonalKeyMode } from '../types/outreach';
import { playCampaignCompleteChime, playHotBuyerChime, triggerBrowserNotification } from '../utils/sound';
import { PWAInstallButton } from './PWAControls';
import { discoverProviderModelsApi, pushCrmWebhookApi } from '../services/aiService';

const PROVIDER_LABELS: Record<AiProviderId, { name: string; secretVar: string; desc: string }> = {
  gemini: {
    name: 'Google Gemini Engine',
    secretVar: 'GEMINI_API_KEY',
    desc: 'Primary multimodal & Google Search grounded chain (gemini-4-hydrogen -> gemini-3.1-flash-lite)',
  },
  groq: {
    name: 'Groq Free LPU',
    secretVar: 'GROQ_API_KEY',
    desc: 'Ultra-fast free Llama 3.3 70B & Qwen3 32B inference with live per-minute token & daily request limits',
  },
  opencode: {
    name: 'OpenCode Zen / Inference',
    secretVar: 'OPENCODE_API_KEY',
    desc: 'OpenCode curated model gateway (DeepSeek V4.1 Flash Free, MiMo V2.6 Flash Free, Big Pickle, and Console models)',
  },
  ollama: {
    name: 'Ollama API (Cloud / Local)',
    secretVar: 'OLLAMA_API_KEY / URL',
    desc: 'Ollama Cloud (https://ollama.com/v1) or a custom/local Ollama endpoint with Gemma 4, GPT-OSS, DeepSeek & Qwen',
  },
  openrouter: {
    name: 'OpenRouter Free Pool',
    secretVar: 'OPENROUTER_API_KEY',
    desc: 'Automatic failover & auto-switching across live free OpenRouter models with live credit/key usage',
  },
};

export function SettingsView() {
  const {
    theme,
    toggleTheme,
    settings,
    updateSettings,
    aiHealth,
    tokenLimits,
    currentUser,
    personalKeysStatus,
    registerAccount,
    loginAccount,
    logoutAccount,
    savePersonalKeys,
    refreshAiHealth,
    refreshTokenLimits,
    pushToast,
  } = useOutreach();

  const [checkingHealth, setCheckingHealth] = useState(false);
  const [checkingLimits, setCheckingLimits] = useState(false);
  const [discoveringModels, setDiscoveringModels] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );

  // Account Auth Form State
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [cloneDefaultWs, setCloneDefaultWs] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Personal API Key Vault State (never prefilled with raw keys from server)
  const [keyMode, setKeyMode] = useState<PersonalKeyMode>(
    personalKeysStatus?.keyMode ?? 'personal_with_server_fallback',
  );
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [opencodeKeyInput, setOpencodeKeyInput] = useState('');
  const [ollamaKeyInput, setOllamaKeyInput] = useState('');
  const [ollamaUrlInput, setOllamaUrlInput] = useState(personalKeysStatus?.ollamaBaseUrl ?? '');
  const [openrouterKeyInput, setOpenrouterKeyInput] = useState('');
  const [showKeyFields, setShowKeyFields] = useState(false);
  const [savingKeys, setSavingKeys] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);

  useEffect(() => {
    if (personalKeysStatus) {
      setKeyMode(personalKeysStatus.keyMode);
      setOllamaUrlInput(personalKeysStatus.ollamaBaseUrl || '');
    }
  }, [personalKeysStatus]);

  const notifSettings = settings.notifications ?? DEFAULT_NOTIFICATIONS;
  const autoCloser = settings.autoCloser ?? DEFAULT_AUTO_CLOSER;
  const webhooks = settings.webhooks ?? DEFAULT_WEBHOOKS;
  const deliverability = settings.deliverability ?? DEFAULT_DELIVERABILITY;

  const handleRefreshHealth = async () => {
    setCheckingHealth(true);
    await Promise.all([refreshAiHealth(true), refreshTokenLimits()]);
    setCheckingHealth(false);
  };

  const handleRefreshLimits = async () => {
    setCheckingLimits(true);
    await refreshTokenLimits();
    setCheckingLimits(false);
  };

  const handleDiscoverOpenCodeOllama = async () => {
    setDiscoveringModels(true);
    try {
      const res = await discoverProviderModelsApi(settings.aiRouting.ollamaBaseUrl || undefined);
      await refreshAiHealth(false);
      pushToast({
        tone: 'success',
        title: 'Models Synced',
        message: `Discovered ${res.liveOpenCodeModels.length} OpenCode and ${res.liveOllamaModels.length} Ollama models (${res.ollamaBaseUrl}).`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Discovery Failed',
        message: err instanceof Error ? err.message : 'Unable to reach endpoint.',
      });
    } finally {
      setDiscoveringModels(false);
    }
  };

  const handleToggleBrowserPush = async (enabled: boolean) => {
    if (!enabled) {
      updateSettings({ notifications: { ...notifSettings, browserPushEnabled: false } });
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      pushToast({
        tone: 'warning',
        title: 'Notifications Unsupported',
        message: 'This browser does not support desktop/PWA notifications.',
      });
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
    }
    setNotifPerm(perm);
    if (perm === 'granted') {
      updateSettings({ notifications: { ...notifSettings, browserPushEnabled: true } });
      await triggerBrowserNotification(
        'Dmail Notifications Active',
        'You will receive instant alerts for incoming replies and completed campaigns.',
      );
    } else {
      updateSettings({ notifications: { ...notifSettings, browserPushEnabled: false } });
      pushToast({
        tone: 'warning',
        title: 'Permission Blocked',
        message: 'Allow notifications in your browser site settings to receive desktop/app alerts.',
      });
    }
  };

  const moveProvider = (index: number, delta: -1 | 1) => {
    const order = [...settings.aiRouting.providerOrder];
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= order.length) return;
    [order[index], order[targetIdx]] = [order[targetIdx], order[index]];
    updateSettings({
      aiRouting: { ...settings.aiRouting, providerOrder: order },
    });
  };

  const toggleOpenRouterModel = (model: string) => {
    const current = settings.aiRouting.openRouterModels;
    const exists = current.includes(model);
    const next = exists ? current.filter((m) => m !== model) : [...current, model];
    if (next.length === 0) {
      pushToast({
        tone: 'warning',
        title: 'Minimum 1 Model',
        message: 'Keep at least one OpenRouter model enabled for fallback.',
      });
      return;
    }
    updateSettings({
      aiRouting: { ...settings.aiRouting, openRouterModels: next },
    });
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      if (authTab === 'register') {
        await registerAccount({
          email: authEmail.trim(),
          password: authPassword,
          name: authName.trim() || undefined,
          cloneDefaultWorkspace: cloneDefaultWs,
        });
      } else {
        await loginAccount({
          email: authEmail.trim(),
          password: authPassword,
        });
      }
      setAuthPassword('');
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSavePersonalKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKeys(true);
    try {
      await savePersonalKeys({
        keyMode,
        ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
        ...(groqKeyInput.trim() ? { groqApiKey: groqKeyInput.trim() } : {}),
        ...(opencodeKeyInput.trim() ? { opencodeApiKey: opencodeKeyInput.trim() } : {}),
        ...(ollamaKeyInput.trim() ? { ollamaApiKey: ollamaKeyInput.trim() } : {}),
        ollamaBaseUrl: ollamaUrlInput.trim() || null,
        ...(openrouterKeyInput.trim() ? { openrouterApiKey: openrouterKeyInput.trim() } : {}),
      });
      setGeminiKeyInput('');
      setGroqKeyInput('');
      setOpencodeKeyInput('');
      setOllamaKeyInput('');
      setOpenrouterKeyInput('');
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Save Failed',
        message: err instanceof Error ? err.message : 'Unable to save personal API keys.',
      });
    } finally {
      setSavingKeys(false);
    }
  };

  const handleClearSinglePersonalKey = async (provider: AiProviderId) => {
    setSavingKeys(true);
    try {
      const payload: Record<string, null | string> = {};
      if (provider === 'gemini') payload.geminiApiKey = null;
      if (provider === 'groq') payload.groqApiKey = null;
      if (provider === 'opencode') payload.opencodeApiKey = null;
      if (provider === 'ollama') payload.ollamaApiKey = null;
      if (provider === 'openrouter') payload.openrouterApiKey = null;
      await savePersonalKeys(payload);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Clear Key Failed',
        message: err instanceof Error ? err.message : 'Could not remove personal key.',
      });
    } finally {
      setSavingKeys(false);
    }
  };

  const handleTestWebhook = async () => {
    if (!webhooks.url.trim()) {
      pushToast({ tone: 'warning', title: 'Webhook URL Required', message: 'Enter an HTTPS webhook URL first.' });
      return;
    }
    setTestingWebhook(true);
    try {
      const res = await pushCrmWebhookApi({
        url: webhooks.url.trim(),
        event: 'dmail.webhook.test',
        payload: {
          message: 'DMail webhook verification ping',
          workspaceUser: currentUser?.email ?? 'default-workspace',
        },
      });
      pushToast({
        tone: 'success',
        title: 'Webhook Ping Delivered',
        message: `Endpoint responded with HTTP ${res.status}.`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Webhook Test Failed',
        message: err instanceof Error ? err.message : 'Webhook endpoint rejected request.',
      });
    } finally {
      setTestingWebhook(false);
    }
  };

  const providerConfiguredMap: Record<AiProviderId, boolean> = {
    gemini: Boolean(aiHealth?.geminiConfigured),
    groq: Boolean(aiHealth?.groqConfigured),
    opencode: Boolean(aiHealth?.opencodeConfigured),
    ollama: Boolean(aiHealth?.ollamaConfigured || settings.aiRouting.ollamaBaseUrl?.trim()),
    openrouter: Boolean(aiHealth?.openRouterConfigured),
  };

  const anyAiActive =
    aiHealth?.geminiConfigured ||
    aiHealth?.groqConfigured ||
    aiHealth?.opencodeConfigured ||
    aiHealth?.ollamaConfigured ||
    Boolean(settings.aiRouting.ollamaBaseUrl?.trim()) ||
    aiHealth?.openRouterConfigured;

  return (
    <div className="max-w-4xl space-y-6">
      {/* Personal Account & Multi-User Workspace */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Personal Account &amp; Workspace Sync
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {currentUser
                  ? `Signed in as ${currentUser.name} (${currentUser.email}) — contacts, campaigns, and personal API keys are isolated to your account.`
                  : 'Optional: Create or sign in to a personal DMail account so each user keeps an isolated workspace and personal AI key vault.'}
              </p>
            </div>
          </div>
          {currentUser && (
            <button
              type="button"
              onClick={() => void logoutAccount()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          )}
        </div>

        {!currentUser && (
          <form onSubmit={handleAuthSubmit} className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('login');
                  setAuthError('');
                }}
                className={`px-3 py-1.5 rounded-lg font-medium border ${
                  authTab === 'login'
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('register');
                  setAuthError('');
                }}
                className={`px-3 py-1.5 rounded-lg font-medium border ${
                  authTab === 'register'
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {authTab === 'register' && (
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Account Email *
                </label>
                <input
                  type="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Password (min 8 chars) *
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {authTab === 'register' && (
              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cloneDefaultWs}
                  onChange={(e) => setCloneDefaultWs(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Copy current leads &amp; campaigns into my new personal workspace</span>
              </label>
            )}

            {authError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
                {authError}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={authBusy}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-60"
              >
                {authBusy ? 'Please wait...' : authTab === 'register' ? 'Create Account & Load Workspace' : 'Sign In'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Personal AI API Key Vault (Per-User Keys stored strictly server-side) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Personal AI API Keys ({currentUser ? currentUser.email : 'Active Workspace'})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Save your own personal Gemini, Groq, OpenCode, Ollama, or OpenRouter keys on the server. Keys are never returned in plaintext after saving.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowKeyFields((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
            >
              {showKeyFields ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showKeyFields ? 'Hide Inputs' : 'Reveal Inputs'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSavePersonalKeys} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                API Key Priority Mode
              </label>
              <select
                value={keyMode}
                onChange={(e) => setKeyMode(e.target.value as PersonalKeyMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="personal_with_server_fallback">
                  Use my personal keys first, fall back to server keys
                </option>
                <option value="personal_only">Use my personal keys only (strict BYOK)</option>
                <option value="server_only">Use server environment keys only</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Personal Ollama Endpoint URL
              </label>
              <input
                type="url"
                value={ollamaUrlInput}
                onChange={(e) => setOllamaUrlInput(e.target.value)}
                placeholder="https://ollama.com/v1 or http://localhost:11434/v1"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {([
              { id: 'gemini' as const, label: 'Personal Gemini API Key', val: geminiKeyInput, set: setGeminiKeyInput, placeholder: 'AIza...' },
              { id: 'groq' as const, label: 'Personal Groq API Key', val: groqKeyInput, set: setGroqKeyInput, placeholder: 'gsk_...' },
              { id: 'opencode' as const, label: 'Personal OpenCode API Key', val: opencodeKeyInput, set: setOpencodeKeyInput, placeholder: 'oc_... / Zen token' },
              { id: 'ollama' as const, label: 'Personal Ollama API Key', val: ollamaKeyInput, set: setOllamaKeyInput, placeholder: 'Ollama Cloud API key' },
              { id: 'openrouter' as const, label: 'Personal OpenRouter API Key', val: openrouterKeyInput, set: setOpenrouterKeyInput, placeholder: 'sk-or-v1-...' },
            ]).map((field) => {
              const meta = personalKeysStatus?.providers?.[field.id];
              return (
                <div key={field.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-medium text-slate-700 dark:text-slate-300">{field.label}</label>
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      {meta?.configured ? (
                        <>
                          <span className="text-emerald-700 dark:text-emerald-400">Saved · {meta.masked}</span>
                          <button
                            type="button"
                            disabled={savingKeys}
                            onClick={() => void handleClearSinglePersonalKey(field.id)}
                            className="text-red-600 dark:text-red-400 hover:underline"
                          >
                            Clear
                          </button>
                        </>
                      ) : (
                        <span className="text-slate-400">Not set</span>
                      )}
                    </div>
                  </div>
                  <input
                    type={showKeyFields ? 'text' : 'password'}
                    value={field.val}
                    onChange={(e) => field.set(e.target.value)}
                    placeholder={meta?.configured ? `Leave blank to keep ${meta.masked}` : field.placeholder}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Changes take effect immediately across Email Variation, Lead Offers, Closer Replies, and AI Assistant.
            </span>
            <button
              type="submit"
              disabled={savingKeys}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-60 whitespace-nowrap"
            >
              {savingKeys ? 'Saving Vault...' : 'Save Personal API Keys'}
            </button>
          </div>
        </form>
      </section>

      {/* AI Auto-Closer & Quiet-Lead Follow-Up Rules */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                AI Auto-Closer &amp; Meeting Booking Rules
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automatically attach your calendar booking link and choose whether DMail drafts or auto-replies to high-confidence Hot Buyers.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Enable AI Auto-Closer"
            checked={autoCloser.enabled}
            onChange={(e) =>
              updateSettings({ autoCloser: { ...autoCloser, enabled: e.target.checked } })
            }
            className="w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Auto-Closer Mode
            </label>
            <select
              value={autoCloser.mode}
              onChange={(e) =>
                updateSettings({
                  autoCloser: {
                    ...autoCloser,
                    mode: e.target.value === 'auto_send_hot_buyers' ? 'auto_send_hot_buyers' : 'draft_only',
                  },
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="draft_only">Draft &amp; Queue for Approval</option>
              <option value="auto_send_hot_buyers">Auto-Send Hot Buyers</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Calendar / Booking URL
            </label>
            <input
              type="url"
              value={autoCloser.bookingUrl}
              onChange={(e) =>
                updateSettings({ autoCloser: { ...autoCloser, bookingUrl: e.target.value } })
              }
              placeholder="https://cal.com/you/15min"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Min Confidence (%)
            </label>
            <input
              type="number"
              min={60}
              max={99}
              value={autoCloser.minConfidence}
              onChange={(e) =>
                updateSettings({
                  autoCloser: {
                    ...autoCloser,
                    minConfidence: Math.min(99, Math.max(60, Number(e.target.value) || 85)),
                  },
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Quiet-Lead Nudge (Days)
            </label>
            <input
              type="number"
              min={1}
              max={30}
              value={autoCloser.autoFollowUpQuietDays}
              onChange={(e) =>
                updateSettings({
                  autoCloser: {
                    ...autoCloser,
                    autoFollowUpQuietDays: Math.min(30, Math.max(1, Number(e.target.value) || 4)),
                  },
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </section>

      {/* CRM / Slack Webhooks & One-Click Unsubscribe Defaults */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                CRM / Slack Webhooks &amp; Unsubscribe Compliance
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Push Hot Buyers or exported leads to HubSpot, Zapier, Make, or Slack, and append RFC 8058 one-click opt-out headers automatically.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={webhooks.enabled}
              onChange={(e) =>
                updateSettings({ webhooks: { ...webhooks, enabled: e.target.checked } })
              }
              className="rounded border-slate-300 text-blue-600"
            />
            Enable Webhook Push
          </label>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[240px]">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Outbound Webhook URL (HTTPS)
            </label>
            <input
              type="url"
              value={webhooks.url}
              onChange={(e) => updateSettings({ webhooks: { ...webhooks, url: e.target.value } })}
              placeholder="https://hooks.zapier.com/hooks/catch/..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="button"
            disabled={testingWebhook}
            onClick={() => void handleTestWebhook()}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
          >
            {testingWebhook ? 'Testing...' : 'Test Webhook'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={webhooks.pushHotBuyers}
              onChange={(e) =>
                updateSettings({ webhooks: { ...webhooks, pushHotBuyers: e.target.checked } })
              }
              className="rounded border-slate-300 text-blue-600"
            />
            Auto-push Hot Buyer replies
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={webhooks.pushAllReplies}
              onChange={(e) =>
                updateSettings({ webhooks: { ...webhooks, pushAllReplies: e.target.checked } })
              }
              className="rounded border-slate-300 text-blue-600"
            />
            Auto-push all classified replies
          </label>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                Include RFC 8058 One-Click Unsubscribe Header &amp; Footer Link
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Signed opt-out link automatically adds contacts to Global DNC and stops follow-ups.
              </div>
            </div>
            <input
              type="checkbox"
              checked={deliverability.includeUnsubscribeLink}
              onChange={(e) =>
                updateSettings({
                  deliverability: { ...deliverability, includeUnsubscribeLink: e.target.checked },
                })
              }
              className="w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0"
            />
          </div>
          {deliverability.includeUnsubscribeLink && (
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Opt-Out Footer Prompt Text
              </label>
              <input
                type="text"
                value={deliverability.unsubscribeLabel}
                onChange={(e) =>
                  updateSettings({
                    deliverability: { ...deliverability, unsubscribeLabel: e.target.value },
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}
        </div>
      </section>

      {/* Install App / PWA */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Download className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Install Dmail as a Desktop or Mobile App
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-xl leading-relaxed">
              Install Dmail as a standalone Progressive Web App (PWA) on Windows, macOS, Android, or iOS. Includes offline workspace cache, app icon launch, and system notifications.
            </p>
          </div>
        </div>
        <PWAInstallButton variant="panel" />
      </section>

      {/* Appearance */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Workspace Theme
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Switch between crisp daylight contrast and deep obsidian dark mode.
          </p>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          {theme === 'light' ? (
            <>
              <Moon className="w-4 h-4" />
              Switch to Dark Mode
            </>
          ) : (
            <>
              <Sun className="w-4 h-4" />
              Switch to Light Mode
            </>
          )}
        </button>
      </section>

      {/* Notification Settings */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Notification Preferences &amp; Opt-Out Guardrails
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Control alerts for incoming buyer replies, campaign completions, audio chimes, and installed-app push notifications.
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                Notify When New Messages Come In
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Show visual toast alerts and trigger chimes when Gmail/IMAP sync detects new replies.
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Notify When New Messages Come In"
              checked={notifSettings.notifyOnNewReply}
              onChange={(e) =>
                updateSettings({
                  notifications: { ...notifSettings, notifyOnNewReply: e.target.checked },
                })
              }
              className="w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0"
            />
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                Hot Buyers Only Filter
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Only alert for replies AI classifies as &ldquo;Hot Buyer / Interested&rdquo; (skip routine Need-Info alerts).
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Hot Buyers Only Filter"
              disabled={!notifSettings.notifyOnNewReply}
              checked={notifSettings.notifyOnHotBuyerOnly}
              onChange={(e) =>
                updateSettings({
                  notifications: { ...notifSettings, notifyOnHotBuyerOnly: e.target.checked },
                })
              }
              className="w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0 disabled:opacity-40"
            />
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                Notify When a Campaign Finishes Sending
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Alert immediately once all queued messages for a campaign are dispatched.
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={playCampaignCompleteChime}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Test Complete Chime
              </button>
              <input
                type="checkbox"
                aria-label="Notify When Campaign Finishes"
                checked={notifSettings.notifyOnCampaignComplete}
                onChange={(e) =>
                  updateSettings({
                    notifications: {
                      ...notifSettings,
                      notifyOnCampaignComplete: e.target.checked,
                      soundOnCampaignComplete: e.target.checked,
                    },
                  })
                }
                className="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
            </div>
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                Incoming Reply Sound Chime
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Play an audible notification chime on qualifying incoming prospect replies.
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={playHotBuyerChime}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Test Reply Chime
              </button>
              <input
                type="checkbox"
                aria-label="Enable Incoming Reply Sound Chime"
                checked={settings.soundAlertsEnabled}
                onChange={(e) => updateSettings({ soundAlertsEnabled: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
            </div>
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                Desktop &amp; Installed App Push Notifications
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Deliver OS-level notifications when Dmail is minimized or installed as an app (permission: <span className="font-mono">{notifPerm}</span>).
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleToggleBrowserPush(!notifSettings.browserPushEnabled)}
              className={`px-3 py-1.5 rounded-lg font-medium border transition-colors whitespace-nowrap shrink-0 ${
                notifSettings.browserPushEnabled && notifPerm === 'granted'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {notifSettings.browserPushEnabled && notifPerm === 'granted' ? 'Enabled' : 'Enable Push Alerts'}
            </button>
          </div>

          <div className="pt-3 flex items-center justify-between gap-4">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                Auto-Halt Follow-Ups &amp; Add to Global DNC
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Automatically cancel queued follow-ups and suppress contacts replying unsubscribe, not interested, or hard bounce.
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Enable Auto-Halt Follow-ups on Opt-Out"
              checked={settings.autoHaltOnOptOut}
              onChange={(e) => updateSettings({ autoHaltOnOptOut: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0"
            />
          </div>
        </div>
      </section>

      {/* Rotation, Daily Cap & Throttling Engine */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Daily Volume Cap (up to 10,000), Rotation &amp; Throttling
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Enforces workspace daily sending limits up to 10,000/day, batch rotation caps, and randomized delays between sends.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Global Daily Cap
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={settings.globalDailyCap}
              onChange={(e) =>
                updateSettings({
                  globalDailyCap: Math.min(10000, Math.max(1, Number(e.target.value) || 10000)),
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Batch Rotation Cap
            </label>
            <input
              type="number"
              min={5}
              max={500}
              value={settings.globalBatchCap}
              onChange={(e) => updateSettings({ globalBatchCap: Math.max(5, Number(e.target.value) || 50) })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Min Delay (seconds)
            </label>
            <input
              type="number"
              min={5}
              max={600}
              value={settings.minDelaySec}
              onChange={(e) => updateSettings({ minDelaySec: Math.max(5, Number(e.target.value) || 30) })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Max Delay (seconds)
            </label>
            <input
              type="number"
              min={10}
              max={1200}
              value={settings.maxDelaySec}
              onChange={(e) => updateSettings({ maxDelaySec: Math.max(10, Number(e.target.value) || 120) })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </section>

      {/* Live AI Token Limits & Free Provider Quota */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Live AI Token Limits &amp; Free API Quotas
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Real-time token consumption and provider rate limits reported across Gemini, Groq, OpenCode, Ollama, and OpenRouter.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={checkingLimits}
            onClick={() => void handleRefreshLimits()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingLimits ? 'animate-spin' : ''}`} />
            Refresh Quotas
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Provider</th>
                <th className="py-2.5 px-3 font-medium">Secret Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Session Tokens</th>
                <th className="py-2.5 px-3 font-medium text-right">Requests</th>
                <th className="py-2.5 px-4 font-medium">Live Remaining Limits / Quota</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {tokenLimits.map((p) => {
                const rl = p.rateLimits;
                const limitSummary: string[] = [];
                if (rl?.remainingTokens !== undefined && rl?.limitTokens !== undefined) {
                  limitSummary.push(
                    `${rl.remainingTokens.toLocaleString()}/${rl.limitTokens.toLocaleString()} tok left${rl.resetTokens ? ` (resets ${rl.resetTokens})` : ''}`,
                  );
                }
                if (rl?.remainingRequests !== undefined && rl?.limitRequests !== undefined) {
                  limitSummary.push(
                    `${rl.remainingRequests.toLocaleString()}/${rl.limitRequests.toLocaleString()} req left`,
                  );
                }
                if (rl?.creditsRemaining !== undefined || rl?.creditsLimit !== undefined) {
                  limitSummary.push(
                    `Credits: ${rl.creditsRemaining ?? '∞'} / ${rl.creditsLimit ?? 'Free'}`,
                  );
                }
                if (rl?.dailyUsageUsd !== undefined) {
                  limitSummary.push(`Today USD: $${rl.dailyUsageUsd.toFixed(4)}`);
                }
                return (
                  <tr key={p.provider} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{p.label}</div>
                      {p.lastModelUsed && (
                        <div className="font-mono text-[11px] text-slate-400 truncate max-w-[190px]">
                          {p.lastModelUsed}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono whitespace-nowrap">
                      {p.configured ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          {p.keySource === 'personal' ? 'Personal Key active' : `${p.secretVar} active`}
                        </span>
                      ) : (
                        <span className="text-slate-400">{p.secretVar} unset</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {p.totalTokens.toLocaleString()}
                      {p.totalTokens > 0 && (
                        <div className="text-[10px] text-slate-400">
                          {p.promptTokens.toLocaleString()} in · {p.completionTokens.toLocaleString()} out
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {p.requestsCount}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {limitSummary.length > 0 ? (
                        <div className="font-mono tabular-nums text-[11px] space-y-0.5">
                          {limitSummary.map((line, i) => (
                            <div key={i}>{line}</div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {rl?.note || rl?.windowLabel || 'Updates on first call'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* AI Providers & Automatic Failover Chain */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                AI Providers &amp; Automatic Failover Chain
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Automatically rotates to the next free API provider or model whenever any quota or rate limit is hit.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={checkingHealth}
            onClick={handleRefreshHealth}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 leading-relaxed">
          Configure any combination of API keys in <span className="font-semibold">Settings &gt; Secrets</span>:{' '}
          <span className="font-mono">GEMINI_API_KEY</span>, <span className="font-mono">GROQ_API_KEY</span>,{' '}
          <span className="font-mono">OPENCODE_API_KEY</span>, <span className="font-mono">OLLAMA_API_KEY</span>, or{' '}
          <span className="font-mono">OPENROUTER_API_KEY</span>. API keys stay strictly server-side.
        </div>

        {/* Provider Priority Reorder */}
        <div className="space-y-2">
          <div className="font-medium text-slate-700 dark:text-slate-300">
            Failover Priority Order
          </div>
          {settings.aiRouting.providerOrder.map((providerId, idx) => {
            const info = PROVIDER_LABELS[providerId];
            if (!info) return null;
            const configured = providerConfiguredMap[providerId];
            return (
              <div
                key={providerId}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                    <span className="font-mono tabular-nums text-slate-400">#{idx + 1}</span>
                    <span>{info.name}</span>
                    <span
                      className={`font-mono text-[11px] ${
                        configured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {configured ? `${info.secretVar} active` : `${info.secretVar} not set`}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{info.desc}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveProvider(idx, -1)}
                    aria-label={`Move ${info.name} up`}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-35"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === settings.aiRouting.providerOrder.length - 1}
                    onClick={() => moveProvider(idx, 1)}
                    aria-label={`Move ${info.name} down`}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-35"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* OpenCode Zen & Ollama Endpoint/Model Options */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300">
                OpenCode &amp; Ollama Endpoint / Model Options
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Choose preferred models for OpenCode Zen or point Ollama to Cloud (<span className="font-mono">https://ollama.com/v1</span>) or a custom/local endpoint.
              </div>
            </div>
            <button
              type="button"
              disabled={discoveringModels}
              onClick={() => void handleDiscoverOpenCodeOllama()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${discoveringModels ? 'animate-spin' : ''}`} />
              Sync Models
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Preferred OpenCode Model
              </label>
              <input
                type="text"
                list="opencode-model-list"
                value={settings.aiRouting.opencodeModel ?? ''}
                onChange={(e) =>
                  updateSettings({
                    aiRouting: { ...settings.aiRouting, opencodeModel: e.target.value },
                  })
                }
                placeholder="Auto (e.g. deepseek-v4.1-flash-free)"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
              />
              <datalist id="opencode-model-list">
                {(aiHealth?.liveOpenCodeModels ?? []).map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Ollama Base URL (Optional)
              </label>
              <input
                type="url"
                value={settings.aiRouting.ollamaBaseUrl ?? ''}
                onChange={(e) =>
                  updateSettings({
                    aiRouting: { ...settings.aiRouting, ollamaBaseUrl: e.target.value },
                  })
                }
                placeholder="https://ollama.com/v1 or http://localhost:11434/v1"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Preferred Ollama Model
              </label>
              <input
                type="text"
                list="ollama-model-list"
                value={settings.aiRouting.ollamaModel ?? ''}
                onChange={(e) =>
                  updateSettings({
                    aiRouting: { ...settings.aiRouting, ollamaModel: e.target.value },
                  })
                }
                placeholder="Auto (e.g. gemma4:31b or gpt-oss:120b)"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
              />
              <datalist id="ollama-model-list">
                {(aiHealth?.liveOllamaModels ?? []).map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
          </div>
        </div>

        {/* OpenRouter Live Auto-Switching Models */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300">
                OpenRouter Automatic Model Discovery &amp; Switching
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Automatically fetches live free models from OpenRouter&apos;s catalog and switches on the fly whenever models retire or hit quota. Only <span className="font-mono">OPENROUTER_API_KEY</span> is needed.
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Enable OpenRouter automatic model discovery"
              checked={settings.aiRouting.openRouterAutoSwitch !== false}
              onChange={(e) =>
                updateSettings({
                  aiRouting: { ...settings.aiRouting, openRouterAutoSwitch: e.target.checked },
                })
              }
              className="w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0"
            />
          </div>

          {settings.aiRouting.openRouterAutoSwitch !== false ? (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  Live catalog ({aiHealth?.liveOpenRouterModels?.length ?? 0} active free models +{' '}
                  <span className="font-mono">openrouter/free</span>)
                </span>
                {aiHealth?.openRouterLastSyncAt && (
                  <span className="font-mono tabular-nums">
                    Synced {new Date(aiHealth.openRouterLastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>
              {aiHealth?.liveOpenRouterModels && aiHealth.liveOpenRouterModels.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {aiHealth.liveOpenRouterModels.slice(0, 8).map((m) => (
                    <div key={m} className="truncate">
                      · {m}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {DEFAULT_OPENROUTER_MODELS.map((modelId) => {
                const checked = settings.aiRouting.openRouterModels.includes(modelId);
                return (
                  <label
                    key={modelId}
                    className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOpenRouterModel(modelId)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
                      {modelId}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {aiHealth && aiHealth.activeCooldowns.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="font-medium text-amber-700 dark:text-amber-400">
              Models Currently in Failover Cooldown
            </div>
            {aiHealth.activeCooldowns.map((cd) => (
              <div
                key={cd.key}
                className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 flex items-center justify-between gap-2 font-mono text-[11px]"
              >
                <span className="truncate text-slate-800 dark:text-slate-200">
                  {cd.key} ({cd.reason})
                </span>
                <span className="tabular-nums text-amber-700 dark:text-amber-400 shrink-0">
                  {cd.remainingSec}s left
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Email Transport & Server Health */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Email Transport &amp; Server Health
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500 dark:text-slate-400">Primary AI Secret Status</div>
            <div className="mt-1 font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <CheckCircle2
                className={`w-3.5 h-3.5 ${
                  anyAiActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'
                }`}
              />
              {aiHealth === null
                ? 'Checking...'
                : anyAiActive
                  ? 'At least 1 AI Provider Active'
                  : 'Configure Keys in Settings > Secrets'}
            </div>
          </div>
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500 dark:text-slate-400">Email Transport (App Password / SMTP + IMAP)</div>
            <div className="mt-1 font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Ready (App Password &amp; Custom SMTP/IMAP)
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
