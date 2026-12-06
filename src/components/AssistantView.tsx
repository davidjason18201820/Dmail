import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  GraduationCap,
  MailPlus,
  Plus,
  Search,
  Send,
  Settings,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { CustomEmailItem, useOutreach } from '../context/OutreachContext';
import { SalesTechniqueCategory } from '../types/outreach';

const QUICK_PROMPTS = [
  'Go research advanced B2B closing and objection-handling techniques and train yourself on them',
  'Write a 3-step closing sequence for my leads using Gap Selling and a soft takeaway close',
  'Discover 500 software agencies in Austin, TX, validate emails, and generate custom offers for each',
  'Sync inbox, summarize Hot Buyers, and draft assumptive two-slot closing replies',
];

const RESEARCH_PRESETS = [
  'Enterprise B2B closing & micro-commitment techniques',
  'Chris Voss tactical empathy, labeling & calibrated questions',
  'Cold email objection handling (budget, timing, send me info)',
  'Challenger Sale & Hormozi value equation offer framing',
];

const PLAYBOOK_CATEGORIES: Array<'All' | SalesTechniqueCategory> = [
  'All',
  'Closing',
  'Objection Handling',
  'Discovery & Qualification',
  'Cold Outreach',
  'Follow-Up',
];

const THINKING_PHRASES = [
  'Thinking through your strategy...',
  'Applying trained sales & closing playbooks...',
  'Reviewing your outreach pipeline...',
  'Drafting your response...',
];

const LONG_MSG_CHAR_LIMIT = 700;
const LONG_MSG_LINE_LIMIT = 12;

function isLongText(text: string): boolean {
  if (text.length > LONG_MSG_CHAR_LIMIT) return true;
  return text.split('\n').length > LONG_MSG_LINE_LIMIT;
}

function getPreviewText(text: string): string {
  const lines = text.split('\n');
  if (lines.length > LONG_MSG_LINE_LIMIT) {
    return lines.slice(0, LONG_MSG_LINE_LIMIT).join('\n').slice(0, LONG_MSG_CHAR_LIMIT);
  }
  return text.slice(0, LONG_MSG_CHAR_LIMIT);
}

function renderInlineBold(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedReply({ text, isUser }: { text: string; isUser: boolean }) {
  if (isUser) {
    return <p className="whitespace-pre-wrap leading-relaxed break-words">{text}</p>;
  }

  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 leading-relaxed break-words">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }
        if (/^#{1,3}\s+/.test(line)) {
          const clean = line.replace(/^#{1,3}\s+/, '');
          return (
            <div
              key={idx}
              className="font-semibold text-slate-900 dark:text-slate-50 pt-1 text-[13px]"
            >
              {renderInlineBold(clean)}
            </div>
          );
        }
        if (/^[-*•]\s+/.test(line)) {
          const clean = line.replace(/^[-*•]\s+/, '');
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="text-blue-600 dark:text-blue-400 mt-0.5 shrink-0">•</span>
              <span>{renderInlineBold(clean)}</span>
            </div>
          );
        }
        const numberedMatch = line.match(/^(\d+\.)\s+(.*)$/);
        if (numberedMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400 mt-0.5 shrink-0">
                {numberedMatch[1]}
              </span>
              <span>{renderInlineBold(numberedMatch[2])}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineBold(rawLine)}</p>;
      })}
    </div>
  );
}

export function AssistantView() {
  const {
    chatMessages,
    chatBusy,
    sendChatCommand,
    clearChatHistory,
    aiHealth,
    tokenLimits,
    settings,
    setActiveNav,
    contacts,
    accounts,
    queueCustomEmails,
    salesPlaybook,
    researchingSales,
    researchAndTrainSales,
    toggleSalesTechnique,
    deleteSalesTechnique,
    pushToast,
  } = useOutreach();

  const [input, setInput] = useState('');
  const [expandedMsgs, setExpandedMsgs] = useState<Record<string, boolean>>({});
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [thinkingIdx, setThinkingIdx] = useState(0);

  // Custom Per-Email Batch Composer Drawer
  const [customDrawerOpen, setCustomDrawerOpen] = useState(false);
  const [customRows, setCustomRows] = useState<CustomEmailItem[]>([
    { email: '', first_name: '', company: '', subject: '', body: '' },
  ]);
  const [customPasteText, setCustomPasteText] = useState('');
  const [customCampaignName, setCustomCampaignName] = useState('AI Custom Direct Outreach');

  // Sales & Closing Training Drawer
  const [trainingDrawerOpen, setTrainingDrawerOpen] = useState(false);
  const [researchTopic, setResearchTopic] = useState('');
  const [playbookCategory, setPlaybookCategory] = useState<'All' | SalesTechniqueCategory>('All');
  const [expandedTechIds, setExpandedTechIds] = useState<Record<string, boolean>>({});

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const latestAssistantRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevMsgCountRef = useRef<number>(chatMessages.length);

  // Rotate natural conversational thinking phrases while waiting for reply
  useEffect(() => {
    if (!chatBusy) {
      setThinkingIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setThinkingIdx((prev) => (prev + 1) % THINKING_PHRASES.length);
    }, 2200);
    return () => window.clearInterval(timer);
  }, [chatBusy]);

  // Smart scroll: scroll to TOP of new long AI replies instead of overshooting to the bottom.
  useEffect(() => {
    const prevCount = prevMsgCountRef.current;
    const nextCount = chatMessages.length;
    prevMsgCountRef.current = nextCount;

    if (nextCount > prevCount) {
      const last = chatMessages[nextCount - 1];
      if (last?.role === 'assistant' && latestAssistantRef.current) {
        requestAnimationFrame(() => {
          latestAssistantRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        return;
      }
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
    } else if (chatBusy) {
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
    }
  }, [chatMessages, chatBusy]);

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distanceFromBottom < 90);
  };

  const scrollToLatest = () => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  const anyAiConfigured = Boolean(
    aiHealth?.geminiConfigured ||
      aiHealth?.groqConfigured ||
      aiHealth?.opencodeConfigured ||
      aiHealth?.ollamaConfigured ||
      Boolean(settings.aiRouting.ollamaBaseUrl?.trim()) ||
      aiHealth?.openRouterConfigured,
  );

  const configuredProvidersCount = tokenLimits.filter((p) => p.configured).length;
  const sessionTotalTokens = tokenLimits.reduce((sum, p) => sum + (p.totalTokens || 0), 0);
  const activeTechniquesCount = salesPlaybook.filter((t) => t.enabled).length;

  const filteredPlaybook = useMemo(() => {
    if (playbookCategory === 'All') return salesPlaybook;
    return salesPlaybook.filter((t) => t.category === playbookCategory);
  }, [playbookCategory, salesPlaybook]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!input.trim() || chatBusy) return;
    const msg = input.trim();
    setInput('');
    await sendChatCommand(msg);
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleResearchSubmit = async (topicOverride?: string) => {
    if (researchingSales) return;
    const topicToRun = (topicOverride ?? researchTopic).trim();
    try {
      const res = await researchAndTrainSales(topicToRun || undefined);
      if (!topicOverride) setResearchTopic('');
      if (res.researchSummary) {
        pushToast({
          tone: 'info',
          title: 'Research Summary',
          message: res.researchSummary.slice(0, 140),
        });
      }
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Sales Research Error',
        message: err instanceof Error ? err.message : 'Could not complete research.',
      });
    }
  };

  const parseBulkPaste = () => {
    const lines = customPasteText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: CustomEmailItem[] = [];
    for (const line of lines) {
      const parts = line.split('|').map((s) => s.trim());
      if (parts[0] && parts[0].includes('@')) {
        parsed.push({
          email: parts[0],
          subject: parts[1] || 'Quick note',
          body: parts.slice(2).join(' | ') || 'Hi, wanted to share a quick idea.',
        });
      }
    }
    if (parsed.length === 0) {
      pushToast({
        tone: 'warning',
        title: 'Format Hint',
        message: 'Use one per line: email@company.com | Subject | Message body',
      });
      return;
    }
    setCustomRows((prev) => {
      const existingNonEmpty = prev.filter((r) => r.email.trim() || r.body.trim());
      return [...existingNonEmpty, ...parsed];
    });
    setCustomPasteText('');
  };

  const validCustomRows = customRows.filter(
    (r) => r.email.trim().includes('@') && (r.subject.trim() || r.body.trim()),
  );

  const handleDispatchCustomDirect = () => {
    if (validCustomRows.length === 0) {
      pushToast({
        tone: 'warning',
        title: 'Add Recipient Messages',
        message: 'Enter at least one valid email address and custom message.',
      });
      return;
    }
    const res = queueCustomEmails({
      items: validCustomRows,
      campaignName: customCampaignName.trim() || 'AI Custom Direct Outreach',
      launchImmediately: true,
    });
    setCustomDrawerOpen(false);
    setCustomRows([{ email: '', first_name: '', company: '', subject: '', body: '' }]);
    pushToast({
      tone: 'success',
      title: 'Custom Emails Queued',
      message: `Queued ${res.queuedCount} personalized email(s)${res.skippedCount > 0 ? ` (${res.skippedCount} skipped)` : ''}.`,
    });
  };

  const handleSendCustomToAi = async () => {
    if (validCustomRows.length === 0 || chatBusy) return;
    const summaryLines = validCustomRows.map(
      (r, idx) =>
        `${idx + 1}. To: ${r.email}${r.first_name ? ` (${r.first_name})` : ''}${r.company ? ` [${r.company}]` : ''} | Subject: ${r.subject || '(auto)'} | Message: ${r.body}`,
    );
    const prompt = `Queue and send these custom per-recipient emails right now:\n${summaryLines.join('\n')}`;
    setCustomDrawerOpen(false);
    setCustomRows([{ email: '', first_name: '', company: '', subject: '', body: '' }]);
    await sendChatCommand(prompt);
  };

  const lastAssistantIdx = (() => {
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      if (chatMessages[i].role === 'assistant') return i;
    }
    return -1;
  })();

  return (
    <div className="max-w-5xl mx-auto h-[calc(100dvh-9rem)] min-h-[480px] flex flex-col gap-3">
      {/* Top Status & Controls Bar */}
      <div className="shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 dark:text-slate-50">
              AI Sales Strategist &amp; Closer
            </div>
            <div className="text-slate-500 dark:text-slate-400 truncate">
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {activeTechniquesCount}
              </span>{' '}
              sales playbooks active ·{' '}
              <span className="font-mono tabular-nums">{configuredProvidersCount}</span> AI providers ·{' '}
              <span className="font-mono tabular-nums">{sessionTotalTokens.toLocaleString()}</span> tokens ·{' '}
              <span className="font-mono tabular-nums">{contacts.length}</span> leads ·{' '}
              <span className="font-mono tabular-nums">{accounts.length}</span> senders
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setTrainingDrawerOpen((v) => !v);
              setCustomDrawerOpen(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              trainingDrawerOpen
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <GraduationCap className="w-3.5 h-3.5" />
            Sales Training (
            <span className="font-mono tabular-nums">{activeTechniquesCount}</span>)
          </button>
          <button
            type="button"
            onClick={() => {
              setCustomDrawerOpen((v) => !v);
              setTrainingDrawerOpen(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              customDrawerOpen
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <MailPlus className="w-3.5 h-3.5" />
            Specific Emails
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('settings')}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
            AI &amp; Token Limits
          </button>
          {chatMessages.length > 0 && (
            <button
              type="button"
              onClick={clearChatHistory}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Chat
            </button>
          )}
        </div>
      </div>

      {aiHealth && !anyAiConfigured && (
        <div className="shrink-0 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            No AI API keys are configured in server Secrets yet. Add{' '}
            <span className="font-mono font-medium">GEMINI_API_KEY</span>,{' '}
            <span className="font-mono font-medium">GROQ_API_KEY</span>,{' '}
            <span className="font-mono font-medium">OPENCODE_API_KEY</span>,{' '}
            <span className="font-mono font-medium">OLLAMA_API_KEY</span>, or{' '}
            <span className="font-mono font-medium">OPENROUTER_API_KEY</span> in{' '}
            <span className="font-semibold">Settings &gt; Secrets</span> to enable autonomous AI sales research and replies.
          </div>
        </div>
      )}

      {/* Sales & Closing Playbook Training Drawer */}
      {trainingDrawerOpen && (
        <div className="shrink-0 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 rounded-xl p-4 space-y-3.5 text-xs max-h-[54vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                AI Sales &amp; Closing Playbook Training
              </h3>
              <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                Enabled techniques automatically train DMail&apos;s AI chat, campaign sequences, lead offers, and Unified Inbox closing replies.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTrainingDrawerOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Close sales training drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Live Web Research Input */}
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={researchTopic}
                  onChange={(e) => setResearchTopic(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleResearchSubmit();
                    }
                  }}
                  placeholder="Topic to research (e.g., enterprise SaaS closing, SPIN, handling budget objections)..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="button"
                disabled={researchingSales}
                onClick={() => void handleResearchSubmit()}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[36px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Sparkles className={`w-3.5 h-3.5 ${researchingSales ? 'animate-spin' : ''}`} />
                {researchingSales ? 'Researching & Training...' : 'Research & Train AI'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                Quick research:
              </span>
              {RESEARCH_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={researchingSales}
                  onClick={() => void handleResearchSubmit(preset)}
                  className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors disabled:opacity-50"
                >
                  + {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Category Filter */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
            {PLAYBOOK_CATEGORIES.map((cat) => {
              const count =
                cat === 'All'
                  ? salesPlaybook.length
                  : salesPlaybook.filter((t) => t.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setPlaybookCategory(cat)}
                  className={`px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                    playbookCategory === cat
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {cat} (<span className="font-mono tabular-nums">{count}</span>)
                </button>
              );
            })}
          </div>

          {/* Techniques List */}
          <div className="space-y-2">
            {filteredPlaybook.map((tech) => {
              const isOpen = Boolean(expandedTechIds[tech.id]);
              return (
                <div
                  key={tech.id}
                  className={`p-3 rounded-lg border transition-colors ${
                    tech.enabled
                      ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      : 'border-slate-200/70 dark:border-slate-800/60 bg-slate-50/70 dark:bg-slate-950/40 opacity-70'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTechIds((prev) => ({ ...prev, [tech.id]: !isOpen }))
                      }
                      className="flex items-center gap-2 text-left min-w-0 flex-1"
                    >
                      {isOpen ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {tech.name}
                      </span>
                      <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 shrink-0">
                        {tech.category}
                      </span>
                      {tech.origin === 'researched' && (
                        <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                          Web Researched
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={tech.enabled}
                          onChange={(e) => void toggleSalesTechnique(tech.id, e.target.checked)}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        Active
                      </label>
                      {tech.origin === 'researched' && (
                        <button
                          type="button"
                          onClick={() => void deleteSalesTechnique(tech.id)}
                          className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label={`Remove ${tech.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-slate-600 dark:text-slate-300 mt-1.5 pl-5 leading-relaxed">
                    {tech.summary}
                  </p>

                  {isOpen && (
                    <div className="mt-3 pl-5 pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-[11px]">
                      <div>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          When to use:{' '}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">{tech.whenToUse}</span>
                      </div>

                      {tech.closingTactics.length > 0 && (
                        <div>
                          <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">
                            Closing &amp; Persuasion Tactics:
                          </div>
                          <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                            {tech.closingTactics.map((tac, i) => (
                              <li key={i} className="flex items-start gap-1.5">
                                <span className="text-blue-600 dark:text-blue-400">•</span>
                                <span>{tac}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {tech.exampleScripts.length > 0 && (
                        <div>
                          <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">
                            Trained Scripts:
                          </div>
                          <div className="space-y-1.5">
                            {tech.exampleScripts.map((script, i) => (
                              <div
                                key={i}
                                className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 italic"
                              >
                                &ldquo;{script}&rdquo;
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {tech.sourceUrls && tech.sourceUrls.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Sources:
                          </span>
                          {tech.sourceUrls.map((src, i) => (
                            <a
                              key={i}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline max-w-[240px] truncate"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Specific Per-Email Custom Messages Drawer */}
      {customDrawerOpen && (
        <div className="shrink-0 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 rounded-xl p-4 space-y-3 text-xs max-h-[46vh] overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-slate-50">
                Send Specific Emails With Individual Custom Messages
              </h3>
              <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                Each email receives its own dedicated subject and message, rotated safely across your connected sender accounts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCustomDrawerOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Close specific emails panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Campaign Label
              </label>
              <input
                type="text"
                value={customCampaignName}
                onChange={(e) => setCustomCampaignName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Quick Bulk Paste (<span className="font-mono">email | subject | message</span>)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customPasteText}
                  onChange={(e) => setCustomPasteText(e.target.value)}
                  placeholder="alex@acme.io | Quick question | Hi Alex, noticed..."
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={parseBulkPaste}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0"
                >
                  Parse Rows
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            {customRows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 md:grid-cols-12 gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50"
              >
                <input
                  type="email"
                  value={row.email}
                  onChange={(e) =>
                    setCustomRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, email: e.target.value } : r)),
                    )
                  }
                  placeholder="recipient@company.com"
                  className="md:col-span-3 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <input
                  type="text"
                  value={row.subject}
                  onChange={(e) =>
                    setCustomRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, subject: e.target.value } : r)),
                    )
                  }
                  placeholder="Subject for this recipient"
                  className="md:col-span-3 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="text"
                  value={row.body}
                  onChange={(e) =>
                    setCustomRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, body: e.target.value } : r)),
                    )
                  }
                  placeholder="Custom message for this email..."
                  className="md:col-span-5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <div className="md:col-span-1 flex items-center justify-end">
                  <button
                    type="button"
                    disabled={customRows.length === 1}
                    onClick={() => setCustomRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 disabled:opacity-40"
                    aria-label="Remove row"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                setCustomRows((prev) => [
                  ...prev,
                  { email: '', first_name: '', company: '', subject: '', body: '' },
                ])
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Recipient Row
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={validCustomRows.length === 0 || chatBusy}
                onClick={() => void handleSendCustomToAi()}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium disabled:opacity-50"
              >
                Ask AI to Review &amp; Send
              </button>
              <button
                type="button"
                disabled={validCustomRows.length === 0}
                onClick={handleDispatchCustomDirect}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                Queue {validCustomRows.length} Custom Email{validCustomRows.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Conversation Window */}
      <div className="flex-1 min-h-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden relative">
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5"
        >
          {chatMessages.length === 0 ? (
            <div className="min-h-full flex flex-col items-center justify-center text-center max-w-2xl mx-auto py-6">
              <Cpu className="w-9 h-9 text-slate-300 dark:text-slate-600" />
              <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-50">
                Your AI Sales Strategist &amp; Closer
              </h3>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Trained on proven B2B sales &amp; closing frameworks. Ask me to research new closing techniques, write high-converting cold sequences, craft personalized offers, discover up to 1,500 leads, or handle inbox objections.
              </p>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full text-left">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={chatBusy}
                    onClick={() => void sendChatCommand(prompt)}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/70 dark:bg-slate-950/60 text-xs text-slate-700 dark:text-slate-300 transition-colors flex items-start justify-between gap-2"
                  >
                    <span className="leading-relaxed">{prompt}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            chatMessages.map((msg, idx) => {
              const isLatestAssistant = idx === lastAssistantIdx;
              const longMsg = isLongText(msg.content);
              const isExpanded = Boolean(expandedMsgs[msg.id]);
              const displayedContent =
                longMsg && !isExpanded ? `${getPreviewText(msg.content)}...` : msg.content;
              const totalLines = msg.content.split('\n').length;

              return (
                <div
                  key={msg.id}
                  ref={isLatestAssistant ? latestAssistantRef : undefined}
                  className={`flex items-start gap-3 scroll-mt-4 ${
                    msg.role === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {msg.role === 'assistant' && (
                    <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="w-4 h-4" />
                    </div>
                  )}

                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-xs space-y-2.5 ${
                      msg.role === 'user'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                        : 'bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <FormattedReply text={displayedContent} isUser={msg.role === 'user'} />

                    {longMsg && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMsgs((prev) => ({ ...prev, [msg.id]: !isExpanded }))
                        }
                        className={`inline-flex items-center gap-1 text-[11px] font-medium hover:underline ${
                          msg.role === 'user'
                            ? 'text-blue-300 dark:text-blue-700'
                            : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="w-3.5 h-3.5" />
                            Show less
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3.5 h-3.5" />
                            Show full message ({totalLines} lines)
                          </>
                        )}
                      </button>
                    )}

                    {msg.actionsExecuted && msg.actionsExecuted.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                        {msg.actionsExecuted.map((act, actionIdx) => (
                          <div
                            key={actionIdx}
                            className="flex items-start justify-between gap-2 text-[11px]"
                          >
                            <div className="flex items-start gap-1.5">
                              {act.success ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                              ) : (
                                <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              )}
                              <span className="text-slate-700 dark:text-slate-300">
                                {act.summary}
                              </span>
                            </div>
                            {act.type === 'research_sales_techniques' && (
                              <button
                                type="button"
                                onClick={() => setTrainingDrawerOpen(true)}
                                className="text-blue-600 dark:text-blue-400 hover:underline shrink-0 font-medium whitespace-nowrap"
                              >
                                View Playbook
                              </button>
                            )}
                            {(act.type === 'generate_leads' ||
                              act.type === 'generate_offers' ||
                              act.type === 'segment_leads' ||
                              act.type === 'validate_contacts') && (
                              <button
                                type="button"
                                onClick={() => setActiveNav('contacts')}
                                className="text-blue-600 dark:text-blue-400 hover:underline shrink-0 font-medium whitespace-nowrap"
                              >
                                View Leads
                              </button>
                            )}
                            {act.type === 'queue_custom_emails' && (
                              <button
                                type="button"
                                onClick={() => setActiveNav('dashboard')}
                                className="text-blue-600 dark:text-blue-400 hover:underline shrink-0 font-medium whitespace-nowrap"
                              >
                                View Queue
                              </button>
                            )}
                            {(act.type === 'create_campaign' || act.type === 'delete_campaign') && (
                              <button
                                type="button"
                                onClick={() => setActiveNav('campaigns')}
                                className="text-blue-600 dark:text-blue-400 hover:underline shrink-0 font-medium whitespace-nowrap"
                              >
                                View Campaigns
                              </button>
                            )}
                            {(act.type === 'sync_inbox' || act.type === 'reply_inbox_thread') && (
                              <button
                                type="button"
                                onClick={() => setActiveNav('inbox')}
                                className="text-blue-600 dark:text-blue-400 hover:underline shrink-0 font-medium whitespace-nowrap"
                              >
                                Open Inbox
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.role === 'assistant' && msg.modelUsed && (
                      <div className="pt-1 text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                        {msg.providerUsed} / {msg.modelUsed}
                        {typeof msg.tokensUsed === 'number' && msg.tokensUsed > 0
                          ? ` · ${msg.tokensUsed.toLocaleString()} tokens`
                          : ''}
                      </div>
                    )}
                  </div>

                  {msg.role === 'user' && (
                    <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                      <User className="w-4 h-4" />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {chatBusy && (
            <div className="flex items-start gap-3">
              <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1" aria-hidden="true">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 animate-bounce [animation-delay:-0.3s]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 animate-bounce [animation-delay:-0.15s]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 animate-bounce" />
                </span>
                <span>
                  {researchingSales
                    ? 'Researching sales & closing techniques from live sources...'
                    : THINKING_PHRASES[thinkingIdx]}
                </span>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Floating Jump to Latest button when scrolled up */}
        {!isNearBottom && chatMessages.length > 0 && (
          <button
            type="button"
            onClick={scrollToLatest}
            className="absolute right-4 bottom-20 z-10 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-md hover:opacity-90 transition-opacity"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            Jump to latest
          </button>
        )}

        {/* Auto-Resizing Multi-Line Input Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="shrink-0 p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-end gap-2.5"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            disabled={chatBusy}
            placeholder="Ask for sales & closing strategies, research techniques, craft offers, generate leads, or draft sequences... (Shift+Enter for new line)"
            className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600 resize-none max-h-40 leading-relaxed"
          />
          <button
            type="submit"
            disabled={chatBusy || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[38px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
