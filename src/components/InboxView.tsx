import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  HelpCircle,
  Inbox,
  MailCheck,
  RefreshCw,
  Search,
  Send,
  ShieldBan,
  Sparkles,
} from 'lucide-react';
import { useOutreach } from '../context/OutreachContext';
import { draftSmartReply } from '../services/aiService';
import { InboxThread, ReplyCategory, SentEmailRecord } from '../types/outreach';

type InboxFilter = 'All' | 'Sent' | ReplyCategory;

const FILTER_TABS: InboxFilter[] = [
  'All',
  'Sent',
  'Hot Buyer / Interested',
  'Needs Info',
  'Not Interested',
  'Bounce/Auto-Reply',
];

const REPLY_PREVIEW_CHAR_LIMIT = 750;
const REPLY_PREVIEW_LINE_LIMIT = 12;

function isLongMessage(text: string): boolean {
  return text.length > REPLY_PREVIEW_CHAR_LIMIT || text.split('\n').length > REPLY_PREVIEW_LINE_LIMIT;
}

function getShortPreview(text: string): string {
  const lines = text.split('\n');
  if (lines.length > REPLY_PREVIEW_LINE_LIMIT) {
    return lines.slice(0, REPLY_PREVIEW_LINE_LIMIT).join('\n').slice(0, REPLY_PREVIEW_CHAR_LIMIT);
  }
  return text.slice(0, REPLY_PREVIEW_CHAR_LIMIT);
}

function formatShortTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatSentSourceLabel(sent: SentEmailRecord): string {
  if (sent.campaignName) {
    return sent.stepNumber ? `${sent.campaignName} · Step ${sent.stepNumber}` : sent.campaignName;
  }
  if (sent.source === 'reply') return 'Inbox Reply';
  if (sent.source === 'imap_sent') return 'IMAP Sent Folder';
  if (sent.source === 'direct') return 'Direct Follow-Up';
  return 'Campaign Email';
}

function CategoryLabel({ category }: { category: ReplyCategory }) {
  if (category === 'Hot Buyer / Interested') {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
        <Flame className="w-3.5 h-3.5" />
        Hot Buyer
      </span>
    );
  }
  if (category === 'Needs Info') {
    return (
      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
        <HelpCircle className="w-3.5 h-3.5" />
        Needs Info
      </span>
    );
  }
  if (category === 'Not Interested') {
    return (
      <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
        <ShieldBan className="w-3.5 h-3.5" />
        Not Interested
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-medium">
      <AlertCircle className="w-3.5 h-3.5" />
      Bounce / Auto
    </span>
  );
}

type UnifiedInboxItem =
  | { kind: 'reply'; id: string; timestampMs: number; thread: InboxThread }
  | { kind: 'sent'; id: string; timestampMs: number; sent: SentEmailRecord };

export function InboxView() {
  const {
    accounts,
    inboxThreads,
    sentMessages,
    settings,
    selectedThreadId,
    setSelectedThreadId,
    syncingInbox,
    lastInboxSyncAt,
    syncInboxMessages,
    markThreadRead,
    sendInboxReply,
    sendDirectFollowUp,
    overrideThreadCategory,
    setActiveNav,
    pushToast,
  } = useOutreach();

  const [filter, setFilter] = useState<InboxFilter>('All');
  const [search, setSearch] = useState('');
  const [selectedSentId, setSelectedSentId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [followUpDraft, setFollowUpDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [closingTactic, setClosingTactic] = useState('auto');

  // Per-item collapsible states + scroll indicator
  const [showOriginalMap, setShowOriginalMap] = useState<Record<string, boolean>>({});
  const [showFullReplyMap, setShowFullReplyMap] = useState<Record<string, boolean>>({});
  const [showFullSentMap, setShowFullSentMap] = useState<Record<string, boolean>>({});
  const [showJumpDown, setShowJumpDown] = useState(false);
  const historyScrollRef = useRef<HTMLDivElement | null>(null);

  // Sync external reply-thread selection (e.g. clicking a Hot Buyer toast)
  useEffect(() => {
    if (selectedThreadId) {
      setSelectedSentId(null);
      if (filter === 'Sent') {
        setFilter('All');
      }
    }
  }, [selectedThreadId, filter]);

  const unifiedItems = useMemo<UnifiedInboxItem[]>(() => {
    const q = search.trim().toLowerCase();
    const items: UnifiedInboxItem[] = [];

    if (filter !== 'Sent') {
      for (const t of inboxThreads) {
        if (filter !== 'All' && t.category !== filter) continue;
        if (
          q &&
          !t.contactName.toLowerCase().includes(q) &&
          !t.company.toLowerCase().includes(q) &&
          !t.contactEmail.toLowerCase().includes(q) &&
          !t.subject.toLowerCase().includes(q) &&
          !t.replyBody.toLowerCase().includes(q) &&
          !t.senderAccountEmail.toLowerCase().includes(q)
        ) {
          continue;
        }
        items.push({
          kind: 'reply',
          id: t.id,
          timestampMs: new Date(t.receivedAt).getTime() || 0,
          thread: t,
        });
      }
    }

    if (filter === 'All' || filter === 'Sent') {
      for (const s of sentMessages) {
        if (
          q &&
          !s.toName.toLowerCase().includes(q) &&
          !s.toEmail.toLowerCase().includes(q) &&
          !s.company.toLowerCase().includes(q) &&
          !s.subject.toLowerCase().includes(q) &&
          !s.body.toLowerCase().includes(q) &&
          !s.senderAccountEmail.toLowerCase().includes(q) &&
          !(s.campaignName || '').toLowerCase().includes(q)
        ) {
          continue;
        }
        items.push({
          kind: 'sent',
          id: s.id,
          timestampMs: new Date(s.sentAt).getTime() || 0,
          sent: s,
        });
      }
    }

    items.sort((a, b) => b.timestampMs - a.timestampMs);
    return items;
  }, [filter, inboxThreads, sentMessages, search]);

  const activeItem = useMemo<UnifiedInboxItem | null>(() => {
    if (selectedSentId) {
      const matchSent = unifiedItems.find((i) => i.kind === 'sent' && i.id === selectedSentId);
      if (matchSent) return matchSent;
    }
    if (selectedThreadId) {
      const matchThread = unifiedItems.find((i) => i.kind === 'reply' && i.id === selectedThreadId);
      if (matchThread) return matchThread;
    }
    return unifiedItems[0] ?? null;
  }, [selectedSentId, selectedThreadId, unifiedItems]);

  const activeThread = activeItem?.kind === 'reply' ? activeItem.thread : null;
  const activeSent = activeItem?.kind === 'sent' ? activeItem.sent : null;

  useEffect(() => {
    if (activeThread) {
      setReplyDraft(activeThread.suggestedReply || '');
    } else {
      setReplyDraft('');
    }
  }, [activeThread?.id, activeThread?.suggestedReply]);

  useEffect(() => {
    setFollowUpDraft('');
    setConfirmingSend(false);
  }, [activeSent?.id]);

  // Reset message history scroll to the top when changing items
  useEffect(() => {
    const el = historyScrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
    setShowJumpDown(el.scrollHeight - el.clientHeight > 120);
  }, [activeItem?.id, activeItem?.kind]);

  const handleHistoryScroll = () => {
    const el = historyScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowJumpDown(distanceFromBottom > 80);
  };

  const jumpHistoryBottom = () => {
    const el = historyScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const handleSelectThread = (id: string) => {
    setSelectedSentId(null);
    setSelectedThreadId(id);
    setConfirmingSend(false);
    markThreadRead(id);
  };

  const handleSelectSent = (id: string) => {
    setSelectedThreadId(null);
    setSelectedSentId(id);
    setConfirmingSend(false);
  };

  const handleSendApprovedReply = async () => {
    if (!activeThread || !replyDraft.trim()) return;
    setSending(true);
    try {
      await sendInboxReply(activeThread.id, replyDraft.trim());
      setConfirmingSend(false);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Reply Delivery Failed',
        message: err instanceof Error ? err.message : 'Unable to send reply.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleSendSentFollowUp = async () => {
    if (!activeSent || !followUpDraft.trim()) return;
    setSending(true);
    try {
      await sendDirectFollowUp({
        senderAccountId: activeSent.senderAccountId,
        toEmail: activeSent.toEmail,
        toName: activeSent.toName,
        company: activeSent.company,
        subject: activeSent.subject,
        body: followUpDraft.trim(),
        threadId: activeSent.gmailThreadId,
      });
      setFollowUpDraft('');
      setConfirmingSend(false);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Follow-Up Failed',
        message: err instanceof Error ? err.message : 'Unable to send follow-up.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleRegenerateDraft = async () => {
    if (!activeThread) return;
    setRegenerating(true);
    try {
      const res = await draftSmartReply({
        fromName: activeThread.contactName,
        company: activeThread.company,
        replyText: activeThread.replyBody,
        category: activeThread.category,
        closingTechnique: closingTactic,
        routing: settings.aiRouting,
      });
      setReplyDraft(res.draft);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'AI Draft Error',
        message: err instanceof Error ? err.message : 'Could not regenerate draft.',
      });
    } finally {
      setRegenerating(false);
    }
  };

  const isLongReply = activeThread ? isLongMessage(activeThread.replyBody) : false;
  const replyExpanded = activeThread ? Boolean(showFullReplyMap[activeThread.id]) : false;
  const originalExpanded = activeThread ? Boolean(showOriginalMap[activeThread.id]) : false;

  const isLongSent = activeSent ? isLongMessage(activeSent.body) : false;
  const sentExpanded = activeSent ? Boolean(showFullSentMap[activeSent.id]) : false;

  const relatedReplyThread = activeSent
    ? inboxThreads.find(
        (t) =>
          (activeSent.gmailThreadId && t.gmailThreadId === activeSent.gmailThreadId) ||
          t.contactEmail.toLowerCase() === activeSent.toEmail.toLowerCase(),
      ) ?? null
    : null;

  const totalMessagesCount = inboxThreads.length + sentMessages.length;

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs overflow-x-auto">
          {FILTER_TABS.map((tab) => {
            const count =
              tab === 'All'
                ? totalMessagesCount
                : tab === 'Sent'
                  ? sentMessages.length
                  : inboxThreads.filter((t) => t.category === tab).length;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-3 py-2 min-h-[36px] rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab === 'Hot Buyer / Interested' ? 'Hot Buyer' : tab} (
                <span className="font-mono tabular-nums">{count}</span>)
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {lastInboxSyncAt && (
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Synced{' '}
              {new Date(lastInboxSyncAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
          <button
            type="button"
            disabled={syncingInbox}
            onClick={() => void syncInboxMessages(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingInbox ? 'animate-spin' : ''}`} />
            {syncingInbox ? 'Syncing Inbox...' : 'Sync Inbox & Sent'}
          </button>
        </div>
      </div>

      {/* Viewport-Locked Master-Detail Split Inbox */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-1 lg:grid-cols-12 lg:h-[calc(100dvh-11.5rem)] lg:min-h-[540px] overflow-hidden">
        {/* Left Pane: Thread & Sent Message List */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col min-h-0 max-h-[380px] lg:max-h-none">
          <div className="shrink-0 p-3 border-b border-slate-200 dark:border-slate-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter inbox and sent by lead, subject, or message..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 divide-y divide-slate-100 dark:divide-slate-800 overflow-y-auto">
            {unifiedItems.length === 0 ? (
              <div className="py-16 px-6 text-center text-xs text-slate-500">
                <Inbox className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700 mb-2" />
                <p className="font-medium text-slate-800 dark:text-slate-200">
                  {filter === 'Sent'
                    ? sentMessages.length === 0
                      ? 'No sent emails recorded yet'
                      : 'No sent emails match your search'
                    : totalMessagesCount === 0
                      ? 'Unified Inbox is empty'
                      : 'No messages match this filter'}
                </p>
                <p className="mt-1 text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                  {accounts.length === 0
                    ? 'Connect an email account (App Password / SMTP) first, then sync replies and sent emails automatically.'
                    : filter === 'Sent'
                      ? 'Emails sent through DMail campaigns, Inbox replies, or your IMAP Sent folder will appear here.'
                      : 'Click Sync Inbox & Sent to pull and classify incoming replies alongside sent messages.'}
                </p>
                {accounts.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveNav('accounts')}
                    className="mt-4 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium"
                  >
                    Connect Sender Account
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={syncingInbox}
                    onClick={() => void syncInboxMessages(true)}
                    className="mt-4 px-3.5 py-2 rounded-lg bg-blue-600 text-white font-medium"
                  >
                    Sync Now
                  </button>
                )}
              </div>
            ) : (
              unifiedItems.map((item) => {
                if (item.kind === 'sent') {
                  const s = item.sent;
                  const isSelected = activeSent?.id === s.id;
                  return (
                    <button
                      key={`sent_${s.id}`}
                      type="button"
                      onClick={() => handleSelectSent(s.id)}
                      className={`w-full text-left p-4 transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          To: {s.toName} · {s.company}
                        </span>
                        <div className="shrink-0 flex items-center gap-2">
                          <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium">
                            <ArrowUpRight className="w-3.5 h-3.5" />
                            Sent
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400">
                            {formatShortTimestamp(s.sentAt)}
                          </span>
                        </div>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate">
                        From: {s.senderAccountEmail || 'Sender Account'} → {s.toEmail}
                      </div>
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200 mt-1 truncate">
                        {s.subject}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2 leading-relaxed">
                        {s.body}
                      </p>
                    </button>
                  );
                }

                const thr = item.thread;
                const isSelected = activeThread?.id === thr.id;
                return (
                  <button
                    key={`reply_${thr.id}`}
                    type="button"
                    onClick={() => handleSelectThread(thr.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`truncate ${
                          thr.unread
                            ? 'font-bold text-slate-950 dark:text-white'
                            : 'font-medium text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {thr.contactName} · {thr.company}
                      </span>
                      <div className="shrink-0 flex items-center gap-2">
                        <CategoryLabel category={thr.category} />
                        <span className="text-[11px] font-mono tabular-nums text-slate-400">
                          {formatShortTimestamp(thr.receivedAt)}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate">
                      Inbox: {thr.senderAccountEmail}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 line-clamp-2 leading-relaxed">
                      {thr.replyBody}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Pinned Header + Scrollable History + Pinned Composer */}
        <div className="lg:col-span-7 flex flex-col min-h-0 relative">
          {!activeItem ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-500 p-8">
              Select a conversation or sent email to view details and send a reply.
            </div>
          ) : activeSent ? (
            <>
              {/* Pinned Sent Email Header */}
              <div className="shrink-0 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3 bg-white dark:bg-slate-900">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                    {activeSent.subject}
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono">
                      From {activeSent.senderAccountEmail || 'Sender Account'}
                    </span>
                    <span aria-hidden="true">→</span>
                    <span className="truncate">
                      {activeSent.toName} &lt;{activeSent.toEmail}&gt;
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1 text-xs shrink-0">
                  <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium">
                    <MailCheck className="w-3.5 h-3.5" />
                    {formatSentSourceLabel(activeSent)}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {new Date(activeSent.sentAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              </div>

              {/* Scrollable Sent Body */}
              <div className="flex-1 min-h-0 relative flex flex-col">
                <div
                  ref={historyScrollRef}
                  onScroll={handleHistoryScroll}
                  className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-xs"
                >
                  <div className="p-4 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 text-slate-900 dark:text-slate-100 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-blue-700 dark:text-blue-400 inline-flex items-center gap-1">
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        Delivered Outbound Message
                      </span>
                      <span className="font-mono">
                        {activeSent.company} · {activeSent.toEmail}
                      </span>
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap break-words">
                      {isLongSent && !sentExpanded
                        ? `${getShortPreview(activeSent.body)}...`
                        : activeSent.body}
                    </p>
                    {isLongSent && (
                      <button
                        type="button"
                        onClick={() =>
                          setShowFullSentMap((prev) => ({
                            ...prev,
                            [activeSent.id]: !sentExpanded,
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        {sentExpanded ? (
                          <>
                            <ChevronUp className="w-3.5 h-3.5" />
                            Collapse long message
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3.5 h-3.5" />
                            Show full message ({activeSent.body.split('\n').length} lines)
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {relatedReplyThread && (
                    <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                          Prospect replied ({relatedReplyThread.category})
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 truncate mt-0.5 max-w-md">
                          {relatedReplyThread.replyBody}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setFilter('All');
                          handleSelectThread(relatedReplyThread.id);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium shrink-0"
                      >
                        View Reply Thread
                      </button>
                    </div>
                  )}
                </div>

                {showJumpDown && (
                  <button
                    type="button"
                    onClick={jumpHistoryBottom}
                    className="absolute right-4 bottom-3 z-10 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-medium shadow-md hover:opacity-90"
                  >
                    <ArrowDown className="w-3 h-3" />
                    Bottom of message
                  </button>
                )}
              </div>

              {/* Pinned Follow-Up Composer */}
              <div className="shrink-0 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Send Direct Follow-Up
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Subject: Re: {activeSent.subject.replace(/^Re:\s*/i, '')}
                  </span>
                </div>

                <textarea
                  rows={3}
                  value={followUpDraft}
                  onChange={(e) => setFollowUpDraft(e.target.value)}
                  placeholder={`Write a follow-up message to ${activeSent.toName}...`}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 leading-relaxed resize-y max-h-40"
                />

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    From{' '}
                    <span className="font-mono">
                      {activeSent.senderAccountEmail || accounts[0]?.email || 'Connected Sender'}
                    </span>{' '}
                    → <span className="font-mono">{activeSent.toEmail}</span>
                  </span>
                  {confirmingSend ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => setConfirmingSend(false)}
                        className="px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={sending || !followUpDraft.trim()}
                        onClick={() => void handleSendSentFollowUp()}
                        className="inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-lg font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {sending ? 'Sending...' : 'Confirm Send'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={sending || !followUpDraft.trim()}
                      onClick={() => setConfirmingSend(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-lg font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send Follow-Up
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : activeThread ? (
            <>
              {/* Pinned Thread Header */}
              <div className="shrink-0 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3 bg-white dark:bg-slate-900">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                    {activeThread.subject}
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2">
                    <span className="truncate">
                      {activeThread.contactName} &lt;{activeThread.contactEmail}&gt;
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">Received on {activeThread.senderAccountEmail}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs shrink-0">
                  <select
                    value={activeThread.category}
                    aria-label="Override reply classification"
                    onChange={(e) =>
                      overrideThreadCategory(activeThread.id, e.target.value as ReplyCategory)
                    }
                    className="px-2.5 py-2 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    <option value="Hot Buyer / Interested">Hot Buyer / Interested</option>
                    <option value="Needs Info">Needs Info</option>
                    <option value="Not Interested">Not Interested</option>
                    <option value="Bounce/Auto-Reply">Bounce/Auto-Reply</option>
                  </select>
                </div>
              </div>

              {/* Independently Scrollable Message History */}
              <div className="flex-1 min-h-0 relative flex flex-col">
                <div
                  ref={historyScrollRef}
                  onScroll={handleHistoryScroll}
                  className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3 text-xs"
                >
                  {/* AI Classification Insight */}
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <CategoryLabel category={activeThread.category} />
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {activeThread.confidence}% confidence
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      {activeThread.classificationReason}
                    </p>
                  </div>

                  {/* Prospect Reply (highlighted first, collapsible if long) */}
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-slate-900 dark:text-slate-100 space-y-2">
                    <div className="font-semibold">{activeThread.contactName} replied:</div>
                    <p className="leading-relaxed whitespace-pre-wrap break-words">
                      {isLongReply && !replyExpanded
                        ? `${getShortPreview(activeThread.replyBody)}...`
                        : activeThread.replyBody}
                    </p>
                    {isLongReply && (
                      <button
                        type="button"
                        onClick={() =>
                          setShowFullReplyMap((prev) => ({
                            ...prev,
                            [activeThread.id]: !replyExpanded,
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        {replyExpanded ? (
                          <>
                            <ChevronUp className="w-3.5 h-3.5" />
                            Collapse long message
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3.5 h-3.5" />
                            Show full message ({activeThread.replyBody.split('\n').length} lines)
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Sent Follow-up Reply */}
                  {activeThread.repliedBack && activeThread.repliedBackBody && (
                    <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 text-slate-900 dark:text-slate-100">
                      <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                        <MailCheck className="w-3.5 h-3.5" />
                        Sent Reply ({activeThread.senderAccountEmail})
                      </div>
                      <p className="leading-relaxed whitespace-pre-wrap break-words">
                        {activeThread.repliedBackBody}
                      </p>
                    </div>
                  )}

                  {/* Original Sent Email (collapsible when present & long so it stays compact) */}
                  {activeThread.originalSentBody && (
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Original Sent ({activeThread.senderAccountEmail})
                        </span>
                        {activeThread.originalSentBody.length > 220 && (
                          <button
                            type="button"
                            onClick={() =>
                              setShowOriginalMap((prev) => ({
                                ...prev,
                                [activeThread.id]: !originalExpanded,
                              }))
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {originalExpanded ? 'Hide' : 'Show full'}
                          </button>
                        )}
                      </div>
                      <p className="leading-relaxed whitespace-pre-wrap break-words mt-1.5">
                        {activeThread.originalSentBody.length > 220 && !originalExpanded
                          ? `${activeThread.originalSentBody.slice(0, 220)}...`
                          : activeThread.originalSentBody}
                      </p>
                    </div>
                  )}
                </div>

                {showJumpDown && (
                  <button
                    type="button"
                    onClick={jumpHistoryBottom}
                    className="absolute right-4 bottom-3 z-10 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-medium shadow-md hover:opacity-90"
                  >
                    <ArrowDown className="w-3 h-3" />
                    Bottom of thread
                  </button>
                )}
              </div>

              {/* Pinned 1-Click AI Smart Reply Composer (Always visible without page scroll) */}
              <div className="shrink-0 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    AI Smart Reply Draft (Trained Closer)
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      value={closingTactic}
                      onChange={(e) => setClosingTactic(e.target.value)}
                      aria-label="Closing technique"
                      className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-700 dark:text-slate-300"
                    >
                      <option value="auto">Auto Closing Fit</option>
                      <option value="Assumptive Two-Slot">Assumptive Two-Slot Close</option>
                      <option value="Tactical Empathy">Calibrated Question (Voss)</option>
                      <option value="LAER Objection">LAER Objection Reframe</option>
                      <option value="Gap Selling">Gap Selling Value Anchor</option>
                    </select>
                    <button
                      type="button"
                      disabled={regenerating}
                      onClick={() => void handleRegenerateDraft()}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {regenerating ? 'Drafting...' : 'Regenerate Draft'}
                    </button>
                  </div>
                </div>

                <textarea
                  rows={3}
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  placeholder="Write or refine your reply..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 leading-relaxed resize-y max-h-40"
                />

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    From <span className="font-mono">{activeThread.senderAccountEmail}</span> →{' '}
                    <span className="font-mono">{activeThread.contactEmail}</span>
                  </span>
                  {confirmingSend ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => setConfirmingSend(false)}
                        className="px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={sending || !replyDraft.trim()}
                        onClick={() => void handleSendApprovedReply()}
                        className="inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-lg font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {sending ? 'Sending...' : 'Confirm Send'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={sending || !replyDraft.trim()}
                      onClick={() => setConfirmingSend(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 min-h-[38px] rounded-lg font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      {activeThread.repliedBack ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Send Follow-Up Reply
                        </>
                      ) : (
                        <>
                          <Send className="w-3.5 h-3.5" />
                          Approve &amp; Send Reply
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
