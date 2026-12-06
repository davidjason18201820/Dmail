import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useOutreach } from '../context/OutreachContext';
import {
  connectSmtpAccountApi,
  hasAccountAccessToken,
} from '../services/gmailService';
import { SenderAccount, WarmupStage } from '../types/outreach';

type MailPresetId = 'gmail' | 'outlook' | 'zoho' | 'custom';

const MAIL_PRESETS: Record<
  MailPresetId,
  { label: string; smtpHost: string; smtpPort: number; imapHost: string; imapPort: number }
> = {
  gmail: {
    label: 'Gmail / Google Workspace',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
  },
  outlook: {
    label: 'Outlook / Microsoft 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
  },
  zoho: {
    label: 'Zoho Mail',
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    imapHost: 'imap.zoho.com',
    imapPort: 993,
  },
  custom: {
    label: 'Custom Domain SMTP / IMAP',
    smtpHost: '',
    smtpPort: 465,
    imapHost: '',
    imapPort: 993,
  },
};

export function AccountsView() {
  const {
    accounts,
    settings,
    connectSmtpAccount,
    updateAccount,
    removeAccount,
    resetAccountHealth,
  } = useOutreach();

  // Universal Email / App Password Modal State
  const [smtpModalOpen, setSmtpModalOpen] = useState(false);
  const [smtpTargetAccountId, setSmtpTargetAccountId] = useState<string | undefined>(undefined);
  const [preset, setPreset] = useState<MailPresetId>('gmail');
  const [smtpEmail, setSmtpEmail] = useState('');
  const [smtpDisplayName, setSmtpDisplayName] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(465);
  const [imapHost, setImapHost] = useState('imap.gmail.com');
  const [imapPort, setImapPort] = useState(993);
  const [smtpDailyLimit, setSmtpDailyLimit] = useState(150);
  const [smtpBusy, setSmtpBusy] = useState(false);
  const [smtpError, setSmtpError] = useState('');

  const openSmtpModal = (targetAccount?: SenderAccount) => {
    setSmtpError('');
    setSmtpPassword('');
    if (targetAccount) {
      setSmtpTargetAccountId(targetAccount.id);
      setSmtpEmail(targetAccount.email);
      setSmtpDisplayName(targetAccount.displayName);
      setSmtpDailyLimit(targetAccount.dailyLimit);
      const host = targetAccount.smtpHost || 'smtp.gmail.com';
      setSmtpHost(host);
      setSmtpPort(targetAccount.smtpPort || 465);
      setImapHost(targetAccount.imapHost ?? (host === 'smtp.gmail.com' ? 'imap.gmail.com' : ''));
      setImapPort(targetAccount.imapPort || 993);
      setPreset(
        host === 'smtp.gmail.com'
          ? 'gmail'
          : host === 'smtp.office365.com'
            ? 'outlook'
            : host === 'smtp.zoho.com'
              ? 'zoho'
              : 'custom',
      );
    } else {
      setSmtpTargetAccountId(undefined);
      setSmtpEmail('');
      setSmtpDisplayName('');
      setSmtpDailyLimit(150);
      setPreset('gmail');
      setSmtpHost('smtp.gmail.com');
      setSmtpPort(465);
      setImapHost('imap.gmail.com');
      setImapPort(993);
    }
    setSmtpModalOpen(true);
  };

  const handlePresetChange = (nextPreset: MailPresetId) => {
    setPreset(nextPreset);
    const cfg = MAIL_PRESETS[nextPreset];
    setSmtpHost(cfg.smtpHost);
    setSmtpPort(cfg.smtpPort);
    setImapHost(cfg.imapHost);
    setImapPort(cfg.imapPort);
  };

  const handleSmtpConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSmtpError('');
    setSmtpBusy(true);

    try {
      const provider = preset === 'gmail' || smtpHost.trim() === 'smtp.gmail.com'
        ? 'gmail_app_password'
        : 'custom_smtp';

      const verified = await connectSmtpAccountApi({
        accountId: smtpTargetAccountId,
        email: smtpEmail.trim(),
        displayName: smtpDisplayName.trim() || undefined,
        password: smtpPassword,
        provider,
        smtpHost: smtpHost.trim(),
        smtpPort,
        imapHost: imapHost.trim() || undefined,
        imapPort: imapHost.trim() ? imapPort : undefined,
      });

      connectSmtpAccount({
        accountId: verified.accountId,
        email: verified.email,
        displayName: verified.displayName,
        provider: verified.provider,
        smtpHost: verified.smtpHost,
        smtpPort: verified.smtpPort,
        imapHost: verified.imapHost,
        imapPort: verified.imapPort,
        imapVerified: verified.imapVerified,
        dailyLimit: smtpDailyLimit,
        batchCap: settings.globalBatchCap,
      });

      setSmtpModalOpen(false);
      setSmtpPassword('');
    } catch (err: unknown) {
      setSmtpError(err instanceof Error ? err.message : 'Could not verify sender credentials.');
    } finally {
      setSmtpBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
            Multi-Account Sender Pool
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Connect any Gmail, Google Workspace, Outlook, Zoho, or custom domain email for smart rotation ({settings.globalBatchCap} batch cap · {settings.globalDailyCap.toLocaleString()} workspace daily cap · {settings.minDelaySec}–{settings.maxDelaySec}s throttling).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => openSmtpModal()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Connect Any Email (App Password / SMTP)
          </button>
        </div>
      </div>

      {/* Accounts Table or Clean Empty State */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {accounts.length === 0 ? (
          <div className="py-16 px-6 text-center max-w-lg mx-auto">
            <Mail className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
            <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
              No sender email accounts connected
            </h3>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Connect any Gmail account instantly with a 16-character Google App Password, or connect Outlook, Zoho, or any custom domain SMTP/IMAP mailbox for smart rotation.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => openSmtpModal()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                <Lock className="w-3.5 h-3.5" />
                Connect Any Email (App Password / SMTP)
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5 font-medium">Sender Account</th>
                  <th className="py-3 px-4 font-medium">Health &amp; Auth</th>
                  <th className="py-3 px-4 font-medium">Warm-up Stage</th>
                  <th className="py-3 px-4 font-medium text-right">Sent Today / Cap</th>
                  <th className="py-3 px-4 font-medium text-right">Batch Rotation</th>
                  <th className="py-3 px-5 font-medium text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {accounts.map((acc) => {
                  const hasToken = hasAccountAccessToken(acc.id);
                  const needsAuth = !hasToken || acc.health === 'needs_reauth';
                  const providerLabel =
                    acc.provider === 'custom_smtp'
                      ? `SMTP (${acc.smtpHost || 'Custom'})`
                      : 'Gmail App Password (SMTP + IMAP)';

                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30">
                      <td className="py-3.5 px-5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{acc.displayName}</div>
                        <div className="font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          {acc.email} · {providerLabel}
                        </div>
                        {acc.lastError && (
                          <div className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                            {acc.lastError}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {needsAuth ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                            <KeyRound className="w-3.5 h-3.5" />
                            Re-enter App Password / SMTP
                          </span>
                        ) : acc.health === 'healthy' ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Healthy &amp; Verified
                          </span>
                        ) : acc.health === 'rate_limited' ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-red-600 dark:text-red-400">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Rate Limited
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                            <Pause className="w-3.5 h-3.5" />
                            Paused
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <select
                          aria-label={`Warm-up stage for ${acc.email}`}
                          value={acc.warmupStage}
                          onChange={(e) => {
                            const stage = e.target.value as WarmupStage;
                            const score =
                              stage === 'Fully Warmed'
                                ? 96
                                : stage === 'Day 15-30 (Established)'
                                  ? 88
                                  : stage === 'Day 8-14 (Warming)'
                                    ? 76
                                    : 60;
                            updateAccount(acc.id, { warmupStage: stage, warmupScore: score });
                          }}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 text-xs"
                        >
                          <option value="Day 1-7 (Ramp)">Day 1-7 (Ramp)</option>
                          <option value="Day 8-14 (Warming)">Day 8-14 (Warming)</option>
                          <option value="Day 15-30 (Established)">Day 15-30 (Established)</option>
                          <option value="Fully Warmed">Fully Warmed</option>
                        </select>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <span className="text-slate-900 dark:text-slate-100 font-medium">{acc.sentToday}</span>
                          <span className="text-slate-400">/</span>
                          <input
                            type="number"
                            min={10}
                            max={10000}
                            aria-label={`Daily limit for ${acc.email}`}
                            value={acc.dailyLimit}
                            onChange={(e) =>
                              updateAccount(acc.id, {
                                dailyLimit: Math.min(10000, Math.max(10, Number(e.target.value) || 50)),
                              })
                            }
                            className="w-20 px-1.5 py-1 text-right rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <span className="text-slate-600 dark:text-slate-300">{acc.batchSentCount}</span>
                          <span className="text-slate-400">/</span>
                          <input
                            type="number"
                            min={5}
                            max={500}
                            aria-label={`Batch rotation cap for ${acc.email}`}
                            value={acc.batchCap}
                            onChange={(e) =>
                              updateAccount(acc.id, { batchCap: Math.max(5, Number(e.target.value) || 25) })
                            }
                            className="w-14 px-1.5 py-1 text-right rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-2 justify-end">
                          {needsAuth && (
                            <button
                              type="button"
                              onClick={() => openSmtpModal(acc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium whitespace-nowrap"
                            >
                              <KeyRound className="w-3 h-3" />
                              Reconnect Password
                            </button>
                          )}
                          {acc.health === 'rate_limited' && (
                            <button
                              type="button"
                              onClick={() => resetAccountHealth(acc.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Reset Health
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              updateAccount(acc.id, {
                                health:
                                  acc.health === 'paused'
                                    ? hasToken
                                      ? 'healthy'
                                      : 'needs_reauth'
                                    : 'paused',
                              })
                            }
                            title={acc.health === 'paused' ? 'Resume account' : 'Pause account'}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {acc.health === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeAccount(acc.id)}
                            title="Disconnect account"
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Universal Email / Gmail App Password Connect Modal */}
      {smtpModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  {smtpTargetAccountId ? 'Reconnect Sender Mailbox' : 'Connect Any Email (App Password / SMTP)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSmtpModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close connect mailbox modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSmtpConnectSubmit} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email Provider Preset
                </label>
                <select
                  value={preset}
                  onChange={(e) => handlePresetChange(e.target.value as MailPresetId)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(MAIL_PRESETS) as MailPresetId[]).map((key) => (
                    <option key={key} value={key}>
                      {MAIL_PRESETS[key].label}
                    </option>
                  ))}
                </select>
              </div>

              {preset === 'gmail' && (
                <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/60 text-slate-700 dark:text-slate-300 leading-relaxed space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Works with ANY Gmail address (no OAuth verification needed)
                  </div>
                  <p>
                    1. Turn on <strong>2-Step Verification</strong> on the Google Account. 2. Open{' '}
                    <span className="font-mono">myaccount.google.com/apppasswords</span> and create an App Password named <strong>Dmail</strong>. 3. Paste the 16-character code below.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={smtpEmail}
                    onChange={(e) => setSmtpEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Sender Display Name
                  </label>
                  <input
                    type="text"
                    value={smtpDisplayName}
                    onChange={(e) => setSmtpDisplayName(e.target.value)}
                    placeholder="David Jason"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {preset === 'gmail' ? '16-Character Google App Password *' : 'App Password / SMTP Password *'}
                </label>
                <input
                  type="password"
                  required
                  value={smtpPassword}
                  onChange={(e) => setSmtpPassword(e.target.value)}
                  placeholder={preset === 'gmail' ? 'xxxx xxxx xxxx xxxx' : 'Enter SMTP password'}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    SMTP Host *
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    SMTP Port
                  </label>
                  <select
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  >
                    <option value={465}>465 (TLS)</option>
                    <option value={587}>587 (STARTTLS)</option>
                    <option value={2525}>2525</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    IMAP Host (for Inbox Sync)
                  </label>
                  <input
                    type="text"
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    placeholder="imap.gmail.com (optional)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    IMAP Port
                  </label>
                  <select
                    value={imapPort}
                    onChange={(e) => setImapPort(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                  >
                    <option value={993}>993 (TLS)</option>
                    <option value={143}>143</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Daily Send Cap for This Mailbox
                </label>
                <input
                  type="number"
                  min={10}
                  max={10000}
                  value={smtpDailyLimit}
                  onChange={(e) => setSmtpDailyLimit(Math.min(10000, Math.max(10, Number(e.target.value) || 150)))}
                  className="w-36 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              {smtpError && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 leading-relaxed">
                  {smtpError}
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Verified live in server RAM; never saved to plaintext files.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSmtpModalOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={smtpBusy}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-60"
                  >
                    {smtpBusy ? 'Verifying Login...' : 'Verify & Connect'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
