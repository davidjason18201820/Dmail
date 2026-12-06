import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  Play,
  Plus,
  Rocket,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useOutreach } from '../context/OutreachContext';
import { analyzeDraftSpam, generateEmailVariation, VariationResponse } from '../services/aiService';
import { hasAccountAccessToken } from '../services/gmailService';
import { Contact, SequenceStep, SpamAnalysisResult } from '../types/outreach';
import { ParseContactsResult, parseRawTextContacts, parseSpreadsheetFile } from '../utils/contactParser';

export function CampaignsView() {
  const {
    accounts,
    contacts,
    segments,
    campaigns,
    dncList,
    settings,
    addContacts,
    validateWorkspaceContacts,
    createCampaign,
    launchCampaign,
    deleteCampaign,
    setActiveNav,
    pushToast,
  } = useOutreach();

  const [mode, setMode] = useState<'list' | 'builder'>('list');
  const [builderStep, setBuilderStep] = useState<1 | 2 | 3>(1);

  const [campaignName, setCampaignName] = useState('');
  const [selectedSegmentName, setSelectedSegmentName] = useState('');
  const [rawPaste, setRawPaste] = useState('');
  const [parseStats, setParseStats] = useState<ParseContactsResult | null>(null);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>(() =>
    contacts.filter((c) => c.status === 'active').map((c) => c.id),
  );
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() =>
    accounts.filter((a) => a.health === 'healthy' && hasAccountAccessToken(a.id)).map((a) => a.id),
  );
  const [useAiVariation, setUseAiVariation] = useState(true);
  const [launchTiming, setLaunchTiming] = useState<'now' | 'scheduled'>('now');
  const [scheduledDateTime, setScheduledDateTime] = useState('');
  const [steps, setSteps] = useState<SequenceStep[]>([
    {
      stepNumber: 1,
      delayDays: 0,
      enabled: true,
      subject: '',
      body: '',
    },
    {
      stepNumber: 2,
      delayDays: 3,
      enabled: true,
      subject: '',
      body: '',
    },
    {
      stepNumber: 3,
      delayDays: 7,
      enabled: false,
      subject: '',
      body: '',
    },
  ]);

  const [activeEditStep, setActiveEditStep] = useState<1 | 2 | 3>(1);
  const [spamResult, setSpamResult] = useState<SpamAnalysisResult | null>(null);
  const [spamLoading, setSpamLoading] = useState(false);
  const [variationPreview, setVariationPreview] = useState<VariationResponse | null>(null);
  const [variationLoading, setVariationLoading] = useState(false);
  const [validatingStep1, setValidatingStep1] = useState(false);
  const [confirmLaunch, setConfirmLaunch] = useState<
    | { mode: 'existing'; campaignId: string; name: string; leadCount: number; accountCount: number; scheduledFor?: string }
    | { mode: 'new'; name: string; leadCount: number; accountCount: number; scheduledFor?: string }
    | null
  >(null);
  const [confirmDelete, setConfirmDelete] = useState<{ campaignId: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const dncSet = new Set(dncList.map((d) => d.email.toLowerCase()));
  const existingEmailSet = new Set(contacts.map((c) => c.email.toLowerCase()));

  const handleImportResult = (res: ParseContactsResult) => {
    setParseStats(res);
    if (res.validContacts.length > 0) {
      addContacts(res.validContacts);
      setSelectedContactIds((prev) => Array.from(new Set([...prev, ...res.validContacts.map((c) => c.id)])));
      pushToast({
        tone: 'success',
        title: 'Leads Imported & Validated',
        message: `Added ${res.validContacts.length} valid contacts (${res.duplicatesRemoved} duplicates, ${res.invalidSyntaxCount} invalid removed).`,
      });
    } else {
      pushToast({
        tone: 'warning',
        title: 'No New Leads Added',
        message: `Found ${res.duplicatesRemoved} duplicates, ${res.invalidSyntaxCount} invalid emails, ${res.dncSkippedCount} DNC suppressed.`,
      });
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await parseSpreadsheetFile(file, existingEmailSet, dncSet);
      handleImportResult(res);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Import Failed',
        message: err instanceof Error ? err.message : 'Unable to parse uploaded file.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handlePasteImport = () => {
    if (!rawPaste.trim()) return;
    const res = parseRawTextContacts(rawPaste, existingEmailSet, dncSet, 'Pasted Lead List');
    handleImportResult(res);
    setRawPaste('');
  };

  const currentStep = steps.find((s) => s.stepNumber === activeEditStep) ?? steps[0];

  const updateCurrentStep = (partial: Partial<SequenceStep>) => {
    setSteps((prev) =>
      prev.map((s) => (s.stepNumber === activeEditStep ? { ...s, ...partial } : s)),
    );
  };

  const insertVariable = (token: string) => {
    updateCurrentStep({ body: `${currentStep.body}${currentStep.body.endsWith(' ') || !currentStep.body ? '' : ' '}${token}` });
  };

  const handleRunSpamAnalyzer = async () => {
    if (!currentStep.subject.trim() || !currentStep.body.trim()) {
      pushToast({
        tone: 'warning',
        title: 'Draft Required',
        message: 'Enter both a subject line and email body before running the Spam Analyzer.',
      });
      return;
    }
    setSpamLoading(true);
    setSpamResult(null);
    try {
      const result = await analyzeDraftSpam({
        subject: currentStep.subject,
        body: currentStep.body,
        routing: settings.aiRouting,
      });
      setSpamResult(result);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Spam Analyzer Error',
        message: err instanceof Error ? err.message : 'Failed to analyze draft.',
      });
    } finally {
      setSpamLoading(false);
    }
  };

  const handlePreviewVariation = async () => {
    const lead: Contact | undefined =
      contacts.find((c) => selectedContactIds.includes(c.id)) ?? contacts[0];
    if (!lead) {
      pushToast({
        tone: 'warning',
        title: 'No Lead Selected',
        message: 'Import or select at least 1 contact in Step 1 to preview a personalized variation.',
      });
      return;
    }
    if (!currentStep.subject.trim() || !currentStep.body.trim()) {
      pushToast({
        tone: 'warning',
        title: 'Draft Required',
        message: 'Enter a subject line and email body first.',
      });
      return;
    }
    setVariationLoading(true);
    setVariationPreview(null);
    try {
      const result = await generateEmailVariation({
        subject: currentStep.subject,
        body: currentStep.body,
        contact: lead,
        variationIndex: Math.floor(Math.random() * 50) + 1,
        routing: settings.aiRouting,
      });
      setVariationPreview(result);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'AI Variation Failed',
        message: err instanceof Error ? err.message : 'Could not generate AI variation.',
      });
    } finally {
      setVariationLoading(false);
    }
  };

  const handleRequestLaunchNewCampaign = () => {
    if (!campaignName.trim()) {
      pushToast({ tone: 'error', title: 'Missing Name', message: 'Enter a campaign name.' });
      return;
    }
    const step1 = steps.find((s) => s.stepNumber === 1);
    if (!step1?.subject.trim() || !step1?.body.trim()) {
      pushToast({
        tone: 'error',
        title: 'Step 1 Incomplete',
        message: 'Provide both a subject line and body for Step 1 before launching.',
      });
      return;
    }
    if (selectedContactIds.length === 0) {
      pushToast({ tone: 'error', title: 'No Contacts Selected', message: 'Import and select at least 1 active lead.' });
      return;
    }
    if (selectedAccountIds.length === 0) {
      pushToast({
        tone: 'error',
        title: 'No Sender Accounts',
        message: 'Select at least 1 authorized Gmail account.',
      });
      return;
    }

    if (launchTiming === 'scheduled') {
      if (!scheduledDateTime || new Date(scheduledDateTime).getTime() <= Date.now() + 15000) {
        pushToast({
          tone: 'error',
          title: 'Invalid Schedule Time',
          message: 'Choose a future date and time at least 1 minute from now.',
        });
        return;
      }
    }

    setConfirmLaunch({
      mode: 'new',
      name: campaignName.trim(),
      leadCount: selectedContactIds.length,
      accountCount: selectedAccountIds.length,
      scheduledFor: launchTiming === 'scheduled' ? scheduledDateTime : undefined,
    });
  };

  const executeConfirmedLaunch = () => {
    if (!confirmLaunch) return;
    if (confirmLaunch.mode === 'existing') {
      launchCampaign(confirmLaunch.campaignId, confirmLaunch.scheduledFor);
      setConfirmLaunch(null);
      setActiveNav('dashboard');
      return;
    }

    const created = createCampaign({
      name: confirmLaunch.name,
      status: confirmLaunch.scheduledFor ? 'scheduled' : 'running',
      scheduledStartAt: confirmLaunch.scheduledFor,
      segmentName: selectedSegmentName || undefined,
      senderAccountIds: selectedAccountIds,
      contactIds: selectedContactIds,
      useAiVariation,
      steps,
    });
    launchCampaign(created.id, confirmLaunch.scheduledFor);
    setConfirmLaunch(null);
    setMode('list');
    setActiveNav('dashboard');
  };

  const openNewCampaignBuilder = () => {
    setCampaignName('');
    setSelectedSegmentName('');
    setRawPaste('');
    setParseStats(null);
    setSpamResult(null);
    setVariationPreview(null);
    setActiveEditStep(1);
    setUseAiVariation(true);
    setLaunchTiming('now');
    setScheduledDateTime('');
    setSteps([
      { stepNumber: 1, delayDays: 0, enabled: true, subject: '', body: '' },
      { stepNumber: 2, delayDays: 3, enabled: true, subject: '', body: '' },
      { stepNumber: 3, delayDays: 7, enabled: false, subject: '', body: '' },
    ]);
    setBuilderStep(1);
    setSelectedContactIds(contacts.filter((c) => c.status === 'active').map((c) => c.id));
    setSelectedAccountIds(
      accounts.filter((a) => a.health === 'healthy' && hasAccountAccessToken(a.id)).map((a) => a.id),
    );
    setMode('builder');
  };

  if (mode === 'list') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              Outreach Campaigns
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Multi-step sequences with AI variations and sender-pinned follow-ups.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewCampaignBuilder}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            New Campaign
          </button>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {campaigns.length === 0 ? (
            <div className="py-16 px-6 text-center max-w-md mx-auto">
              <Send className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
              <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                No campaigns created yet
              </h3>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Upload your leads via CSV/Excel/TXT, draft your Step 1–3 email sequence, check spam triggers with Gemini, and launch across your Gmail rotation pool.
              </p>
              <button
                type="button"
                onClick={openNewCampaignBuilder}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Plus className="w-4 h-4" />
                Create First Campaign
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5 font-medium">Campaign</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Leads</th>
                    <th className="py-3 px-4 font-medium text-right">Sent</th>
                    <th className="py-3 px-4 font-medium text-right">Replies</th>
                    <th className="py-3 px-4 font-medium">Sequence & AI</th>
                    <th className="py-3 px-5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {campaigns.map((cmp) => {
                    const enabledSteps = cmp.steps.filter((s) => s.enabled).length;
                    return (
                      <tr key={cmp.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30">
                        <td className="py-3.5 px-5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{cmp.name}</div>
                          <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                            {cmp.senderAccountIds.length} rotating sender accounts
                            {cmp.segmentName ? ` · Segment: ${cmp.segmentName}` : ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={
                              cmp.status === 'running'
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : cmp.status === 'scheduled'
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : cmp.status === 'completed'
                                    ? 'text-blue-600 dark:text-blue-400 font-medium'
                                    : 'text-slate-600 dark:text-slate-300 font-medium'
                            }
                          >
                            {cmp.status === 'running'
                              ? 'Running'
                              : cmp.status === 'scheduled'
                                ? 'Scheduled'
                                : cmp.status === 'completed'
                                  ? 'Completed'
                                  : cmp.status === 'paused'
                                    ? 'Paused'
                                    : 'Draft'}
                          </span>
                          {cmp.status === 'scheduled' && cmp.scheduledStartAt && (
                            <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                              {new Date(cmp.scheduledStartAt).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {cmp.contactIds.length}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 font-medium">
                          {cmp.sentCount}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                          {cmp.repliedCount}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                          {enabledSteps} steps · {cmp.useAiVariation ? 'AI Spin On' : 'Static Copy'}
                        </td>
                        <td className="py-3.5 px-5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmLaunch({
                                  mode: 'existing',
                                  campaignId: cmp.id,
                                  name: cmp.name,
                                  leadCount: cmp.contactIds.length,
                                  accountCount: cmp.senderAccountIds.length,
                                  scheduledFor: cmp.scheduledStartAt,
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors whitespace-nowrap"
                            >
                              <Play className="w-3.5 h-3.5" />
                              {cmp.status === 'running' || cmp.status === 'scheduled'
                                ? 'Queue Remaining'
                                : cmp.status === 'completed'
                                  ? 'Re-launch'
                                  : 'Launch'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete({ campaignId: cmp.id, name: cmp.name })}
                              title="Delete campaign"
                              aria-label={`Delete campaign ${cmp.name}`}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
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

        {confirmLaunch && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl text-xs">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Confirm Outbound Campaign Launch
              </h3>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Dispatch emails for <span className="font-semibold">{confirmLaunch.name}</span> to{' '}
                <span className="font-mono font-semibold">{confirmLaunch.leadCount}</span> lead(s) across{' '}
                <span className="font-mono font-semibold">{confirmLaunch.accountCount}</span> authorized sender account(s)?
              </p>
              <div className="space-y-1.5">
                <label className="block font-medium text-slate-700 dark:text-slate-300">
                  Optional Future Schedule (leave blank to start now)
                </label>
                <input
                  type="datetime-local"
                  value={confirmLaunch.scheduledFor ? confirmLaunch.scheduledFor.slice(0, 16) : ''}
                  onChange={(e) =>
                    setConfirmLaunch((prev) =>
                      prev ? { ...prev, scheduledFor: e.target.value || undefined } : null,
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmLaunch(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={executeConfirmedLaunch}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                >
                  {confirmLaunch.scheduledFor ? (
                    <>
                      <CalendarClock className="w-3.5 h-3.5" />
                      Schedule Launch
                    </>
                  ) : (
                    <>
                      <Rocket className="w-3.5 h-3.5" />
                      Confirm &amp; Launch
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {confirmDelete && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl text-xs">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Delete Campaign
              </h3>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Delete <span className="font-semibold">{confirmDelete.name}</span>? Any queued outbound emails belonging to this campaign will be removed cleanly.
              </p>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    deleteCampaign(confirmDelete.campaignId);
                    setConfirmDelete(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Campaign
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Builder Header + Stepper */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMode('list')}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            ← Back to Campaigns
          </button>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">/</span>
          <input
            type="text"
            placeholder="Enter campaign name..."
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
            aria-label="Campaign Name"
            className="text-base font-semibold bg-transparent border-b border-slate-200 dark:border-slate-700 focus:border-blue-600 focus:outline-none text-slate-900 dark:text-slate-50 px-1 py-0.5 min-w-[240px]"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
          {([
            { step: 1, label: '01. Leads & Validation' },
            { step: 2, label: '02. Sequence & AI' },
            { step: 3, label: '03. Rotation & Launch' },
          ] as const).map((item) => (
            <button
              key={item.step}
              type="button"
              onClick={() => setBuilderStep(item.step)}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                builderStep === item.step
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Step 1: Leads & Validation */}
      {builderStep === 1 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Upload CSV, Excel, or TXT Leads
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Automatic duplicate removal, email syntax validation, and Global DNC filtering.
              </p>
            </div>

            <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-5 text-center space-y-2 bg-slate-50/50 dark:bg-slate-950/40">
              <FileSpreadsheet className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Supports <span className="font-mono">.csv, .xlsx, .txt</span> with columns for email, first_name, company, website, custom_1
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90"
              >
                <Upload className="w-3.5 h-3.5" />
                Choose File
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Or Paste Raw Emails / CSV Lines
              </label>
              <textarea
                rows={5}
                value={rawPaste}
                onChange={(e) => setRawPaste(e.target.value)}
                placeholder="email, first_name, company, website, custom_1"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handlePasteImport}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Validate & Import
                </button>
              </div>
            </div>

            {parseStats && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
                <span className="text-emerald-700 dark:text-emerald-400">
                  +{parseStats.validContacts.length} valid
                </span>
                <span className="text-slate-500">{parseStats.duplicatesRemoved} duplicates skipped</span>
                <span className="text-amber-700 dark:text-amber-400">{parseStats.invalidSyntaxCount} invalid syntax</span>
                <span className="text-red-600 dark:text-red-400">{parseStats.dncSkippedCount} DNC suppressed</span>
              </div>
            )}
          </div>

          <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Selected Target Leads ({selectedContactIds.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Filter by Lead Segment or select individual verified contacts.
                </p>
              </div>
              {contacts.some((c) => c.status === 'active') && (
                <div className="flex flex-wrap items-center gap-2.5">
                  {Array.from(
                    new Set([
                      ...segments.map((s) => s.name),
                      ...contacts.map((c) => c.segment).filter((v): v is string => Boolean(v)),
                    ]),
                  ).length > 0 && (
                    <select
                      aria-label="Filter target leads by segment"
                      value={selectedSegmentName}
                      onChange={(e) => {
                        const segName = e.target.value;
                        setSelectedSegmentName(segName);
                        const matching = contacts
                          .filter((c) => c.status === 'active' && (!segName || c.segment === segName))
                          .map((c) => c.id);
                        setSelectedContactIds(matching);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
                    >
                      <option value="">All Active Segments</option>
                      {Array.from(
                        new Set([
                          ...segments.map((s) => s.name),
                          ...contacts.map((c) => c.segment).filter((v): v is string => Boolean(v)),
                        ]),
                      ).map((segName) => (
                        <option key={segName} value={segName}>
                          Segment: {segName}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={validatingStep1}
                    onClick={async () => {
                      setValidatingStep1(true);
                      try {
                        const res = await validateWorkspaceContacts(false);
                        pushToast({
                          tone: 'success',
                          title: 'Emails Validated',
                          message: `${res.validCount} verified, ${res.riskyCount} role-based, ${res.invalidCount} invalid/no-MX.`,
                        });
                      } catch (err: unknown) {
                        pushToast({
                          tone: 'error',
                          title: 'Validation Failed',
                          message: err instanceof Error ? err.message : 'Unable to validate contacts.',
                        });
                      } finally {
                        setValidatingStep1(false);
                      }
                    }}
                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-60"
                  >
                    {validatingStep1 ? 'Validating DNS...' : 'Validate DNS/MX'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const activeIds = contacts
                        .filter((c) => c.status === 'active' && (!selectedSegmentName || c.segment === selectedSegmentName))
                        .map((c) => c.id);
                      setSelectedContactIds(
                        selectedContactIds.length === activeIds.length ? [] : activeIds,
                      );
                    }}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {selectedContactIds.length > 0 ? 'Deselect All' : 'Select All'}
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 max-h-[360px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {contacts.filter((c) => c.status === 'active').length === 0 ? (
                <div className="py-12 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  No active contacts imported yet. Upload a CSV/Excel file or paste email addresses on the left.
                </div>
              ) : (
                contacts
                  .filter((c) => c.status === 'active')
                  .map((c) => {
                    const checked = selectedContactIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedContactIds((prev) =>
                                checked ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                              )
                            }
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {c.first_name} {c.last_name} · {c.company}
                            </div>
                            <div className="font-mono text-slate-500 dark:text-slate-400 truncate">
                              {c.email}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-mono shrink-0">
                          {c.validationStatus === 'valid' ? (
                            <span className="text-emerald-700 dark:text-emerald-400">Verified</span>
                          ) : c.validationStatus === 'risky_role' ? (
                            <span className="text-amber-600 dark:text-amber-400">Role Inbox</span>
                          ) : c.validationStatus === 'no_mx' || c.validationStatus === 'disposable' || c.validationStatus === 'invalid_syntax' ? (
                            <span className="text-red-600 dark:text-red-400">{c.validationStatus}</span>
                          ) : (
                            <span className="text-slate-400">{c.custom_1 || 'Unverified'}</span>
                          )}
                        </span>
                      </label>
                    );
                  })
              )}
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setBuilderStep(2)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
              >
                Continue to Sequence & AI →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Sequence & AI Smart Engine */}
      {builderStep === 2 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
                {steps.map((st) => (
                  <button
                    key={st.stepNumber}
                    type="button"
                    onClick={() => setActiveEditStep(st.stepNumber)}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                      activeEditStep === st.stepNumber
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Step {st.stepNumber}
                    {st.stepNumber > 1 ? (st.enabled ? ` (+${st.delayDays}d)` : ' (Off)') : ''}
                  </button>
                ))}
              </div>

              {currentStep.stepNumber > 1 && (
                <div className="flex items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={currentStep.enabled}
                      onChange={(e) => updateCurrentStep({ enabled: e.target.checked })}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Enable Step {currentStep.stepNumber}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500">Wait</span>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={currentStep.delayDays}
                      onChange={(e) => updateCurrentStep({ delayDays: Math.max(1, Number(e.target.value) || 3) })}
                      className="w-12 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    />
                    <span className="text-slate-500">days if no reply</span>
                  </div>
                </div>
              )}
            </div>

            {currentStep.stepNumber > 1 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Follow-up Step {currentStep.stepNumber} automatically pins to the exact same Gmail sender account and thread ID from Step 1.
              </p>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subject Line
                </label>
                <input
                  type="text"
                  placeholder="Quick question about {company}"
                  value={currentStep.subject}
                  onChange={(e) => updateCurrentStep({ subject: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="font-medium text-slate-700 dark:text-slate-300">
                    Message Body
                  </label>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {['{first_name}', '{company}', '{website}', '{custom_1}', '{offer}', '{offer_subject}'].map((tok) => (
                      <button
                        key={tok}
                        type="button"
                        onClick={() => insertVariable(tok)}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {tok}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={10}
                  placeholder="Hi {first_name}, ..."
                  value={currentStep.body}
                  onChange={(e) => updateCurrentStep({ body: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useAiVariation}
                  onChange={(e) => setUseAiVariation(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Gemini AI Unique Variation Engine (rewrite each email to avoid spam fingerprinting)</span>
              </label>

              <button
                type="button"
                onClick={() => setBuilderStep(3)}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
              >
                Continue to Rotation & Launch →
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Spam & Subject Analyzer
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Gemini evaluates spam triggers and subject conversion odds.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={spamLoading}
                  onClick={handleRunSpamAnalyzer}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {spamLoading ? 'Analyzing...' : 'Analyze Draft'}
                </button>
              </div>

              {spamResult && (
                <div className="space-y-3 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-300 font-medium">
                      Deliverability Score
                    </span>
                    <span
                      className={`font-mono tabular-nums text-base font-bold ${
                        spamResult.score >= 80
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : spamResult.score >= 55
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {spamResult.score}/100 · {spamResult.riskLevel}
                    </span>
                  </div>

                  {spamResult.spamTriggers.length > 0 ? (
                    <div>
                      <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Triggers Detected
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-amber-700 dark:text-amber-400">
                        {spamResult.spamTriggers.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      No obvious spam keywords found.
                    </div>
                  )}

                  {spamResult.recommendations.length > 0 && (
                    <div>
                      <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Recommendations
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-400">
                        {spamResult.recommendations.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {spamResult.subjectAlternatives.length > 0 && (
                    <div>
                      <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Click to Apply Subject Alternative
                      </div>
                      <div className="space-y-1.5">
                        {spamResult.subjectAlternatives.map((alt, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => updateCurrentStep({ subject: alt })}
                            className="w-full text-left px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-400 text-slate-800 dark:text-slate-200 transition-colors"
                          >
                            {alt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Unique Variation Preview
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Generate a real Gemini spin using one of your selected contacts.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={variationLoading}
                  onClick={handlePreviewVariation}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  {variationLoading ? 'Generating...' : 'Preview Variation'}
                </button>
              </div>

              {variationPreview && (
                <div className="space-y-2.5 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">
                    {variationPreview.changesSummary}
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Subject: {variationPreview.subject}
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-slate-700 dark:text-slate-300 leading-relaxed">
                      {variationPreview.body}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Rotation & Launch */}
      {builderStep === 3 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-3xl space-y-6">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Select Sender Rotation Pool & Launch
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Autonomous sending rotates across authorized accounts every {settings.globalBatchCap} messages with {settings.minDelaySec}–{settings.maxDelaySec}s randomized pauses.
            </p>
          </div>

          {accounts.length === 0 ? (
            <div className="p-4 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
              <span>No Gmail accounts are connected yet. Connect at least one account to launch.</span>
              <button
                type="button"
                onClick={() => setActiveNav('accounts')}
                className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium shrink-0"
              >
                Connect Gmail
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {accounts.map((acc) => {
                const checked = selectedAccountIds.includes(acc.id);
                const isAuthorized = acc.health === 'healthy' && hasAccountAccessToken(acc.id);
                return (
                  <label
                    key={acc.id}
                    className="flex items-center justify-between p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!isAuthorized}
                        onChange={() =>
                          setSelectedAccountIds((prev) =>
                            checked ? prev.filter((id) => id !== acc.id) : [...prev, acc.id],
                          )
                        }
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {acc.email}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          {acc.warmupStage} · Batch cap {acc.batchCap} · {acc.sentToday}/{acc.dailyLimit} sent today
                        </div>
                      </div>
                    </div>
                    <span
                      className={
                        isAuthorized
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-amber-700 dark:text-amber-400 font-medium'
                      }
                    >
                      {isAuthorized ? 'Authorized' : 'Needs Reconnect'}
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          {/* Launch Timing / Scheduling */}
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Dispatch Schedule
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="radio"
                  name="launchTiming"
                  checked={launchTiming === 'now'}
                  onChange={() => setLaunchTiming('now')}
                  className="text-blue-600"
                />
                <span>Launch Immediately</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="radio"
                  name="launchTiming"
                  checked={launchTiming === 'scheduled'}
                  onChange={() => setLaunchTiming('scheduled')}
                  className="text-blue-600"
                />
                <span>Schedule for Specific Date &amp; Time</span>
              </label>
            </div>
            {launchTiming === 'scheduled' && (
              <div className="max-w-xs">
                <input
                  type="datetime-local"
                  value={scheduledDateTime}
                  onChange={(e) => setScheduledDateTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-4 text-xs">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Target Leads</div>
              <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {selectedContactIds.length}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Sequence Steps</div>
              <div className="mt-1 text-base font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                {steps.filter((s) => s.enabled).length}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">AI Spinning</div>
              <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-50">
                {useAiVariation ? 'Enabled' : 'Off'}
              </div>
            </div>
          </div>

          {selectedAccountIds.length === 0 && accounts.length > 0 && (
            <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
              <AlertCircle className="w-4 h-4" />
              Select at least one authorized sender account to launch.
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setBuilderStep(2)}
              className="px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
            >
              ← Back to Sequence
            </button>
            <button
              type="button"
              onClick={handleRequestLaunchNewCampaign}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
            >
              {launchTiming === 'scheduled' ? (
                <>
                  <CalendarClock className="w-4 h-4" />
                  Schedule Campaign
                </>
              ) : (
                <>
                  <Rocket className="w-4 h-4" />
                  Launch Campaign
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {confirmLaunch && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl text-xs">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {confirmLaunch.scheduledFor ? 'Confirm Scheduled Campaign' : 'Confirm Outbound Campaign Launch'}
            </h3>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmLaunch.scheduledFor
                ? `Schedule "${confirmLaunch.name}" for ${new Date(confirmLaunch.scheduledFor).toLocaleString()} to `
                : `Start sending emails for "${confirmLaunch.name}" to `}
              <span className="font-mono font-semibold">{confirmLaunch.leadCount}</span> lead(s) across{' '}
              <span className="font-mono font-semibold">{confirmLaunch.accountCount}</span> authorized sender account(s)?
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLaunch(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeConfirmedLaunch}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                {confirmLaunch.scheduledFor ? (
                  <>
                    <CalendarClock className="w-3.5 h-3.5" />
                    Confirm Schedule
                  </>
                ) : (
                  <>
                    <Rocket className="w-3.5 h-3.5" />
                    Confirm &amp; Launch
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
