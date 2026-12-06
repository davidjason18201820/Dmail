import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Flame,
  Mail,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldBan,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useOutreach } from '../context/OutreachContext';
import { hasAccountAccessToken } from '../services/gmailService';

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.max(0, seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function DashboardView() {
  const {
    accounts,
    campaigns,
    queueJobs,
    inboxThreads,
    activityFeed,
    settings,
    queueStatus,
    countdownSeconds,
    activeSenderId,
    activeLeadJob,
    setActiveNav,
    setSelectedThreadId,
    toggleQueuePauseResume,
    clearCompletedQueue,
  } = useOutreach();

  const totalSentToday = accounts.reduce((acc, a) => acc + a.sentToday, 0);
  const poolDailyCap = accounts.reduce((acc, a) => acc + a.dailyLimit, 0);
  const totalDailyCap =
    poolDailyCap > 0 ? Math.min(poolDailyCap, settings.globalDailyCap) : settings.globalDailyCap;
  const healthyCount = accounts.filter((a) => a.health === 'healthy' && hasAccountAccessToken(a.id)).length;
  const hotBuyerCount = inboxThreads.filter((t) => t.category === 'Hot Buyer / Interested').length;
  const unreadReplies = inboxThreads.filter((t) => t.unread).length;
  const queuedCount = queueJobs.filter((j) => j.status === 'queued' || j.status === 'sending').length;
  const sentQueueCount = queueJobs.filter((j) => j.status === 'sent').length;
  const scheduledCampaignsCount = campaigns.filter((c) => c.status === 'scheduled').length;

  const activeSender = accounts.find((a) => a.id === activeSenderId) ?? accounts[0];

  return (
    <div className="space-y-6">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Sent Today Across Pool</span>
            <Send className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
              {totalSentToday.toLocaleString()}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              / {totalDailyCap.toLocaleString()} daily cap
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 dark:bg-blue-500 transition-all"
              style={{ width: `${totalDailyCap > 0 ? Math.min(100, (totalSentToday / totalDailyCap) * 100) : 0}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Sender Account Health</span>
            <RefreshCw className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
              {healthyCount}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              / {accounts.length} authorized
            </span>
          </div>
          <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
            Rotates every {settings.globalBatchCap} sends · {settings.minDelaySec}–{settings.maxDelaySec}s jitter
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Hot Buyers & Replies</span>
            <Flame className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
              {hotBuyerCount}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              hot buyers · <span className="font-mono tabular-nums">{unreadReplies}</span> unread
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveNav('inbox')}
            className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            Open Unified Inbox
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Autonomous Queue</span>
            <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
              {queuedCount}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              pending · <span className="font-mono tabular-nums">{sentQueueCount}</span> dispatched
            </span>
          </div>
          <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
            {queueStatus === 'running'
              ? `Next send in ${formatCountdown(countdownSeconds)}`
              : scheduledCampaignsCount > 0
                ? `${scheduledCampaignsCount} scheduled campaign${scheduledCampaignsCount === 1 ? '' : 's'} queued`
                : queueStatus === 'paused'
                  ? 'Paused — ready to resume'
                  : 'Idle — launch a campaign'}
          </p>
        </div>
      </div>

      {activeLeadJob && activeLeadJob.status === 'running' && (
        <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-blue-800 dark:text-blue-200">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="font-medium">
              Bulk lead discovery active:{' '}
              <span className="font-mono tabular-nums">
                {activeLeadJob.totalFound} / {activeLeadJob.targetLimit}
              </span>{' '}
              found ({activeLeadJob.companiesScanned.toLocaleString()} entities scanned)
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveNav('contacts')}
            className="text-blue-700 dark:text-blue-300 font-semibold hover:underline whitespace-nowrap shrink-0"
          >
            Open Leads View →
          </button>
        </div>
      )}

      {/* Autonomous Queue Monitor + Live Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Autonomous Queue & Live Monitor
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {activeSender
                  ? `Active sender: ${activeSender.email} (${activeSender.batchSentCount}/${Math.min(activeSender.batchCap, settings.globalBatchCap)} batch)`
                  : 'Connect an email account in Sender Accounts to begin'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {queuedCount > 0 && (
                <button
                  type="button"
                  onClick={toggleQueuePauseResume}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    queueStatus === 'running'
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-blue-600 hover:bg-blue-700 text-white'
                  }`}
                >
                  {queueStatus === 'running' ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      Pause Queue
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Resume Queue
                    </>
                  )}
                </button>
              )}
              {queueJobs.some((j) => j.status === 'sent' || j.status === 'halted') && (
                <button
                  type="button"
                  onClick={clearCompletedQueue}
                  title="Clear finished queue rows"
                  className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
              {queueStatus === 'running' ? (
                <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
              ) : (
                <span className="inline-block w-2 h-2 rounded-full bg-slate-400" aria-hidden="true" />
              )}
              <span className="font-medium">
                {queueStatus === 'running'
                  ? 'Sending autonomously'
                  : queueStatus === 'paused'
                    ? 'Queue paused'
                    : 'Queue standby'}
              </span>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span className="text-slate-500 dark:text-slate-400">
                Delay window: <span className="font-mono tabular-nums">{settings.minDelaySec}–{settings.maxDelaySec}s</span>
              </span>
            </div>
            <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200 font-medium">
              {queueStatus === 'running' && countdownSeconds > 0
                ? `Next send in ${formatCountdown(countdownSeconds)}`
                : '00:00'}
            </div>
          </div>

          <div className="flex-1 overflow-x-auto">
            {queueJobs.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <Mail className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
                  No messages in the outbound queue
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  Connect your email accounts via App Password / SMTP, import leads, and launch a campaign to start automated sending.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveNav(accounts.length === 0 ? 'accounts' : 'campaigns')}
                  className="mt-4 px-4 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
                >
                  {accounts.length === 0 ? 'Connect Email Account' : 'Open Campaign Builder'}
                </button>
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4 font-medium">Recipient</th>
                    <th className="py-2.5 px-3 font-medium">Step</th>
                    <th className="py-2.5 px-3 font-medium">Sender</th>
                    <th className="py-2.5 px-4 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {[...queueJobs]
                    .sort((a, b) => {
                      const rank = (s: string) =>
                        s === 'sending' ? 0 : s === 'queued' ? 1 : s === 'failed' ? 2 : s === 'halted' ? 3 : 4;
                      return rank(a.status) - rank(b.status);
                    })
                    .slice(0, 15)
                    .map((job) => (
                    <tr key={job.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[200px]">
                          {job.contactName} · {job.company}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 font-mono truncate max-w-[200px]">
                          {job.contactEmail}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        Step {job.stepNumber}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300 truncate max-w-[170px]">
                        {job.senderEmail ||
                          (job.pinnedSenderAccountId
                            ? accounts.find((a) => a.id === job.pinnedSenderAccountId)?.email ?? 'Pinned'
                            : 'Auto-rotate')}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {job.status === 'sent' && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Sent
                          </span>
                        )}
                        {job.status === 'sending' && (
                          <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium">
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            Sending
                          </span>
                        )}
                        {job.status === 'queued' && (
                          <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                            <Clock className="w-3.5 h-3.5" />
                            {job.scheduledFor
                              ? `Scheduled ${new Date(job.scheduledFor).toLocaleDateString()}`
                              : 'Queued'}
                          </span>
                        )}
                        {job.status === 'halted' && (
                          <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                            <ShieldBan className="w-3.5 h-3.5" />
                            Halted
                          </span>
                        )}
                        {job.status === 'failed' && (
                          <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Failed
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Live Activity Feed */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Live Activity Feed
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Deliveries, rotations, failovers, and buyer alerts
              </p>
            </div>
            <Activity className="w-4 h-4 text-slate-400" />
          </div>
          <div className="flex-1 divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[420px] overflow-y-auto">
            {activityFeed.length === 0 ? (
              <div className="py-14 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Activity events will appear here as emails send, accounts rotate, and replies arrive.
              </div>
            ) : (
              activityFeed.slice(0, 16).map((ev) => (
                <div key={ev.id} className="px-5 py-3.5 flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    {ev.type === 'hot_buyer' && <Flame className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                    {ev.type === 'failover' && <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
                    {ev.type === 'dnc' && <ShieldBan className="w-4 h-4 text-red-600 dark:text-red-400" />}
                    {ev.type === 'variation' && <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
                    {(ev.type === 'sent' ||
                      ev.type === 'rotation' ||
                      ev.type === 'followup_scheduled' ||
                      ev.type === 'reply') && <Send className="w-4 h-4 text-slate-400 dark:text-slate-500" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {ev.title}
                      </p>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {formatRelativeTime(ev.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                      {ev.detail}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Bottom Split: Rotation Pool Load & Recent Buyer Signals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Rotation Pool Load
            </h2>
            <button
              type="button"
              onClick={() => setActiveNav('accounts')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Manage Accounts
            </button>
          </div>
          {accounts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              No sender email accounts connected yet.
            </p>
          ) : (
            <div className="space-y-4">
              {accounts.map((acc) => {
                const pct = acc.dailyLimit > 0 ? Math.min(100, Math.round((acc.sentToday / acc.dailyLimit) * 100)) : 0;
                const authorized = hasAccountAccessToken(acc.id);
                return (
                  <div key={acc.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                          {acc.email}
                        </span>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400 truncate">{acc.warmupStage}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                        <span
                          className={
                            !authorized || acc.health === 'needs_reauth'
                              ? 'text-amber-600 dark:text-amber-400'
                              : acc.health === 'healthy'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {!authorized || acc.health === 'needs_reauth'
                            ? 'Needs Reauth'
                            : acc.health === 'healthy'
                              ? 'Healthy'
                              : acc.health === 'rate_limited'
                                ? 'Rate Limited'
                                : 'Paused'}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {acc.sentToday}/{acc.dailyLimit}
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          acc.health === 'rate_limited'
                            ? 'bg-red-500'
                            : pct > 85
                              ? 'bg-amber-500'
                              : 'bg-blue-600 dark:bg-blue-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Recent Buyer Signals
            </h2>
            <button
              type="button"
              onClick={() => setActiveNav('inbox')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Open Inbox
            </button>
          </div>
          {inboxThreads.filter((t) => t.category === 'Hot Buyer / Interested' || t.category === 'Needs Info')
            .length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              Incoming Hot Buyer and Needs Info replies synced via IMAP will appear here.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {inboxThreads
                .filter((t) => t.category === 'Hot Buyer / Interested' || t.category === 'Needs Info')
                .slice(0, 3)
                .map((thr) => (
                  <button
                    key={thr.id}
                    type="button"
                    onClick={() => {
                      setSelectedThreadId(thr.id);
                      setActiveNav('inbox');
                    }}
                    className="w-full text-left py-3 first:pt-0 last:pb-0 hover:opacity-85 transition-opacity"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {thr.contactName} · {thr.company}
                      </span>
                      <span
                        className={
                          thr.category === 'Hot Buyer / Interested'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium shrink-0'
                            : 'text-amber-700 dark:text-amber-400 font-medium shrink-0'
                        }
                      >
                        {thr.category}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                      {thr.replyBody}
                    </p>
                  </button>
                ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
