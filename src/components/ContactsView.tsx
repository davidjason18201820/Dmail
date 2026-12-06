import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Filter,
  Globe,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldBan,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useOutreach } from '../context/OutreachContext';
import { EmailValidationResponse, LeadDiscoverySource, validateSingleEmailApi } from '../services/aiService';
import { Contact, EmailValidationStatus } from '../types/outreach';
import { isValidEmail } from '../utils/contactParser';

function renderValidationText(status?: EmailValidationStatus, score?: number, mxProvider?: string) {
  if (!status || status === 'unverified') {
    return <span className="text-slate-400 dark:text-slate-500">Unverified</span>;
  }
  if (status === 'valid') {
    return (
      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
        Verified{mxProvider && mxProvider !== 'None' ? ` · ${mxProvider}` : ''} ({score ?? 90})
      </span>
    );
  }
  if (status === 'risky_role') {
    return (
      <span className="text-amber-700 dark:text-amber-400 font-medium">
        Role Inbox ({score ?? 70})
      </span>
    );
  }
  if (status === 'disposable') {
    return <span className="text-red-600 dark:text-red-400 font-medium">Disposable</span>;
  }
  if (status === 'no_mx') {
    return <span className="text-red-600 dark:text-red-400 font-medium">No MX</span>;
  }
  return <span className="text-red-600 dark:text-red-400 font-medium">Invalid Syntax</span>;
}

const PAGE_SIZE = 50;

export function ContactsView() {
  const {
    contacts,
    segments,
    dncList,
    accounts,
    activeLeadJob,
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
    validateWorkspaceContacts,
    pushToast,
  } = useOutreach();

  const [tab, setTab] = useState<'leads' | 'dnc' | 'scraper'>('leads');
  const [search, setSearch] = useState('');
  const [segmentFilter, setSegmentFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [validationFilter, setValidationFilter] = useState('all');
  const [offerFilter, setOfferFilter] = useState<'all' | 'has_offer' | 'missing_offer'>('all');
  const [page, setPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [offerModalOpen, setOfferModalOpen] = useState(false);
  const [segmentModalOpen, setSegmentModalOpen] = useState(false);
  const [offerPitch, setOfferPitch] = useState('');
  const [offerBusy, setOfferBusy] = useState(false);
  const [newSegmentName, setNewSegmentName] = useState('');
  const [newSegmentTag, setNewSegmentTag] = useState('');
  const [validatingBatch, setValidatingBatch] = useState(false);

  const [newEmail, setNewEmail] = useState('');
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newWebsite, setNewWebsite] = useState('');
  const [newIndustry, setNewIndustry] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newCustom1, setNewCustom1] = useState('');

  const [newDncEmail, setNewDncEmail] = useState('');
  const [newDncReason, setNewDncReason] = useState('');

  // High-volume Lead Finder state (1 - 1,500 leads)
  const [leadQuery, setLeadQuery] = useState('');
  const [leadIndustry, setLeadIndustry] = useState('');
  const [leadLocation, setLeadLocation] = useState('');
  const [leadLimit, setLeadLimit] = useState(100);
  const [leadSource, setLeadSource] = useState<LeadDiscoverySource>('auto');
  const [autoGenerateOffers, setAutoGenerateOffers] = useState(false);
  const [discoveryOfferPitch, setDiscoveryOfferPitch] = useState('');
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverSummary, setDiscoverSummary] = useState<string | null>(null);

  // Single Email Validator tester state
  const [testEmail, setTestEmail] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<EmailValidationResponse | null>(null);

  const [jsonPayload, setJsonPayload] = useState('');

  const allSegmentNames = useMemo(
    () =>
      Array.from(
        new Set([
          ...segments.map((s) => s.name),
          ...contacts.map((c) => c.segment).filter((s): s is string => Boolean(s)),
        ]),
      ),
    [contacts, segments],
  );

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (segmentFilter !== 'all' && (c.segment || '') !== segmentFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (validationFilter !== 'all') {
        if (validationFilter === 'unverified' && c.validationStatus && c.validationStatus !== 'unverified') return false;
        if (validationFilter !== 'unverified' && c.validationStatus !== validationFilter) return false;
      }
      if (offerFilter === 'has_offer' && !c.offer) return false;
      if (offerFilter === 'missing_offer' && Boolean(c.offer)) return false;
      if (!q) return true;
      return (
        c.email.toLowerCase().includes(q) ||
        c.first_name.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        (c.segment || '').toLowerCase().includes(q) ||
        (c.tags ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [contacts, offerFilter, search, segmentFilter, statusFilter, validationFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredContacts.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedContacts = useMemo(
    () => filteredContacts.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredContacts, safePage],
  );

  const handleBatchValidate = async () => {
    if (contacts.length === 0 || validatingBatch) return;
    setValidatingBatch(true);
    try {
      const res = await validateWorkspaceContacts(false);
      pushToast({
        tone: 'success',
        title: 'DNS & MX Validation Complete',
        message: `Checked ${res.validatedCount} email(s): ${res.validCount} verified, ${res.riskyCount} role-based, ${res.invalidCount} invalid/no-MX.`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Validation Failed',
        message: err instanceof Error ? err.message : 'Unable to validate contacts.',
      });
    } finally {
      setValidatingBatch(false);
    }
  };

  const handleDiscoverLeads = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadQuery.trim() && !leadIndustry.trim() && !leadLocation.trim()) {
      pushToast({
        tone: 'warning',
        title: 'Criteria Required',
        message: 'Enter a query, industry, or location to search free B2B lead APIs.',
      });
      return;
    }
    if (autoGenerateOffers && !discoveryOfferPitch.trim()) {
      pushToast({
        tone: 'warning',
        title: 'Offer Pitch Required',
        message: 'Describe your service/product pitch so AI can tailor offers for the leads.',
      });
      return;
    }

    const boundedLimit = Math.min(1500, Math.max(1, Number(leadLimit) || 10));
    setDiscoverSummary(null);

    if (boundedLimit > 25) {
      try {
        await startHighVolumeLeadDiscovery({
          query: leadQuery.trim(),
          industry: leadIndustry.trim(),
          location: leadLocation.trim(),
          limit: boundedLimit,
          source: leadSource,
          generateOffers: autoGenerateOffers,
          offerContext: discoveryOfferPitch.trim(),
        });
        pushToast({
          tone: 'info',
          title: 'High-Volume Lead Search Started',
          message: `Streaming up to ${boundedLimit.toLocaleString()} leads from bulk public APIs directly into Contacts.`,
        });
      } catch (err: unknown) {
        pushToast({
          tone: 'error',
          title: 'Bulk Lead Search Failed',
          message: err instanceof Error ? err.message : 'Unable to start bulk discovery job.',
        });
      }
      return;
    }

    setDiscoverBusy(true);
    try {
      const res = await discoverAndAddLeads({
        query: leadQuery.trim(),
        industry: leadIndustry.trim(),
        location: leadLocation.trim(),
        limit: boundedLimit,
        source: leadSource,
        generateOffers: autoGenerateOffers,
        offerContext: discoveryOfferPitch.trim(),
      });
      setDiscoverSummary(
        `Scanned ${res.companiesScanned} organizations via ${res.sourcesQueried.join(', ') || 'Free APIs'} — added ${res.addedCount} new verified lead(s) (${res.totalFound} total found).`,
      );
      if (res.addedCount > 0) {
        pushToast({
          tone: 'success',
          title: 'Free Lead Discovery Complete',
          message: `Added ${res.addedCount} new verified lead(s) to Contacts.`,
        });
      } else {
        pushToast({
          tone: 'info',
          title: 'Discovery Finished',
          message: `Scanned ${res.companiesScanned} companies; ${res.totalFound} email(s) already exist or were skipped.`,
        });
      }
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Lead Discovery Failed',
        message: err instanceof Error ? err.message : 'Unable to fetch leads from free APIs.',
      });
    } finally {
      setDiscoverBusy(false);
    }
  };

  const handleGenerateOffersSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offerPitch.trim() || offerBusy) return;
    const targetIds = selectedIds.length > 0 ? selectedIds : filteredContacts.slice(0, 25).map((c) => c.id);
    if (targetIds.length === 0) {
      pushToast({ tone: 'warning', title: 'No Leads Selected', message: 'Select or filter at least one lead.' });
      return;
    }
    setOfferBusy(true);
    try {
      const res = await generateOffersForContacts(targetIds, offerPitch.trim());
      setOfferModalOpen(false);
      setOfferPitch('');
      pushToast({
        tone: 'success',
        title: 'AI Offers Generated',
        message: `Created custom {offer} & {offer_subject} copy for ${res.updatedCount} lead(s).`,
      });
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Offer Generation Failed',
        message: err instanceof Error ? err.message : 'Unable to generate AI offers.',
      });
    } finally {
      setOfferBusy(false);
    }
  };

  const handleSaveSegmentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSegmentName.trim()) return;
    const name = newSegmentName.trim();
    const targetIds = selectedIds.length > 0 ? selectedIds : filteredContacts.map((c) => c.id);
    saveSegment({
      name,
      filters: {
        status: statusFilter !== 'all' ? statusFilter : undefined,
        validationStatus: validationFilter !== 'all' ? validationFilter : undefined,
        search: search.trim() || undefined,
        tag: newSegmentTag.trim() || undefined,
      },
    });
    if (targetIds.length > 0) {
      assignSegmentToContacts(targetIds, name, newSegmentTag.trim() || undefined);
    }
    setSegmentFilter(name);
    setNewSegmentName('');
    setNewSegmentTag('');
    setSegmentModalOpen(false);
    pushToast({
      tone: 'success',
      title: 'Segment Saved',
      message: `Segment "${name}" applied to ${targetIds.length} lead(s).`,
    });
  };

  const handleValidateSingleEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmail.trim() || testBusy) return;
    setTestBusy(true);
    setTestResult(null);
    try {
      const res = await validateSingleEmailApi(testEmail.trim());
      setTestResult(res);
    } catch (err: unknown) {
      pushToast({
        tone: 'error',
        title: 'Validator Error',
        message: err instanceof Error ? err.message : 'Unable to check email DNS/MX.',
      });
    } finally {
      setTestBusy(false);
    }
  };

  const handleExportCsv = () => {
    const list = selectedIds.length > 0 ? contacts.filter((c) => selectedIds.includes(c.id)) : filteredContacts;
    const headers = [
      'email',
      'first_name',
      'last_name',
      'company',
      'website',
      'segment',
      'offerSubject',
      'offer',
      'custom_1',
      'lead_source',
      'industry',
      'location',
      'validationStatus',
      'mxProvider',
      'status',
    ];
    const rows = list.map((c) =>
      headers
        .map((h) => `"${String((c as unknown as Record<string, unknown>)[h] ?? '').replace(/"/g, '""')}"`)
        .join(','),
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dmail_contacts_export.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddSingleContact = (e: React.FormEvent) => {
    e.preventDefault();
    const email = newEmail.trim().toLowerCase();
    if (!isValidEmail(email)) {
      pushToast({ tone: 'error', title: 'Invalid Email', message: 'Enter a valid email address.' });
      return;
    }
    if (dncList.some((d) => d.email.toLowerCase() === email)) {
      pushToast({ tone: 'warning', title: 'Blocked by Global DNC', message: `${email} is on the Do-Not-Contact list.` });
      return;
    }
    if (contacts.some((c) => c.email.toLowerCase() === email)) {
      pushToast({ tone: 'warning', title: 'Duplicate Contact', message: `${email} already exists.` });
      return;
    }

    const contact: Contact = {
      id: `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      email,
      first_name: newFirstName.trim() || email.split('@')[0],
      last_name: newLastName.trim(),
      company: newCompany.trim() || email.split('@')[1]?.split('.')[0] || '',
      website: newWebsite.trim(),
      custom_1: newCustom1.trim(),
      segment: segmentFilter !== 'all' ? segmentFilter : undefined,
      lead_source: 'Manual Entry',
      industry: newIndustry.trim() || 'Unspecified',
      location: newLocation.trim() || 'Unspecified',
      enriched_data: {
        domain: email.split('@')[1] || '',
      },
      validationStatus: 'unverified',
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    addContacts([contact]);
    setNewEmail('');
    setNewFirstName('');
    setNewLastName('');
    setNewCompany('');
    setNewWebsite('');
    setNewIndustry('');
    setNewLocation('');
    setNewCustom1('');
    setAddModalOpen(false);
    pushToast({ tone: 'success', title: 'Contact Added', message: `${contact.email} added to contacts.` });
  };

  const handleAddDncSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const email = newDncEmail.trim().toLowerCase();
    if (!isValidEmail(email)) {
      pushToast({ tone: 'error', title: 'Invalid Email', message: 'Enter a valid email to suppress.' });
      return;
    }
    addToDnc(email, newDncReason.trim() || 'Manual suppression', 'manual');
    setNewDncEmail('');
    setNewDncReason('');
    pushToast({
      tone: 'info',
      title: 'Added to Do-Not-Contact',
      message: 'Future campaigns and follow-ups will automatically skip this address.',
    });
  };

  const handleImportJsonLeads = () => {
    if (!jsonPayload.trim()) return;
    try {
      const parsed = JSON.parse(jsonPayload);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const existingSet = new Set(contacts.map((c) => c.email.toLowerCase()));
      const dncSet = new Set(dncList.map((d) => d.email.toLowerCase()));

      const valid: Contact[] = [];
      let skipped = 0;

      for (const item of items) {
        const email = String(item?.email ?? '').trim().toLowerCase();
        if (!isValidEmail(email) || existingSet.has(email) || dncSet.has(email)) {
          skipped++;
          continue;
        }
        existingSet.add(email);
        const enriched: Record<string, string> = {};
        if (item.enriched_data && typeof item.enriched_data === 'object') {
          for (const [k, v] of Object.entries(item.enriched_data)) {
            enriched[String(k)] = String(v ?? '');
          }
        }
        valid.push({
          id: `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          email,
          first_name: String(item.first_name || email.split('@')[0]),
          last_name: String(item.last_name || ''),
          company: String(item.company || ''),
          website: String(item.website || ''),
          custom_1: String(item.custom_1 || ''),
          offer: typeof item.offer === 'string' ? item.offer : undefined,
          offerSubject: typeof item.offerSubject === 'string' ? item.offerSubject : undefined,
          segment: typeof item.segment === 'string' ? item.segment : undefined,
          lead_source: String(item.lead_source || 'JSON Lead Ingestion'),
          industry: String(item.industry || 'Unspecified'),
          location: String(item.location || 'Unspecified'),
          enriched_data: enriched,
          validationStatus: 'unverified',
          status: 'active',
          createdAt: new Date().toISOString(),
        });
      }

      if (valid.length > 0) {
        addContacts(valid);
        setJsonPayload('');
        setTab('leads');
        pushToast({
          tone: 'success',
          title: 'JSON Leads Imported',
          message: `Imported ${valid.length} enriched lead(s) (${skipped} duplicate/invalid/DNC skipped).`,
        });
      } else {
        pushToast({
          tone: 'warning',
          title: 'No Valid New Leads',
          message: `${skipped} record(s) skipped due to invalid email, duplicate, or DNC.`,
        });
      }
    } catch {
      pushToast({
        tone: 'error',
        title: 'Invalid JSON',
        message: 'Provide a valid JSON object or array of lead objects.',
      });
    }
  };

  const toggleSelectAllOnPage = () => {
    const pageIds = pagedContacts.map((c) => c.id);
    const allChecked = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
    if (allChecked) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const jobPct =
    activeLeadJob && activeLeadJob.targetLimit > 0
      ? Math.min(100, Math.round((activeLeadJob.totalFound / activeLeadJob.targetLimit) * 100))
      : 0;

  return (
    <div className="space-y-5">
      {/* Top Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
          <button
            type="button"
            onClick={() => setTab('leads')}
            className={`px-3.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
              tab === 'leads'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            All Leads (<span className="font-mono tabular-nums">{contacts.length.toLocaleString()}</span>)
          </button>
          <button
            type="button"
            onClick={() => setTab('dnc')}
            className={`px-3.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
              tab === 'dnc'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Do-Not-Contact (<span className="font-mono tabular-nums">{dncList.length}</span>)
          </button>
          <button
            type="button"
            onClick={() => setTab('scraper')}
            className={`px-3.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
              tab === 'scraper'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            1k+ Lead Finder &amp; Validator
          </button>
        </div>

        {tab === 'leads' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search leads, segment, location..."
                className="pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 w-56"
              />
            </div>
            {contacts.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setOfferModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate AI Offers
                </button>
                <button
                  type="button"
                  disabled={validatingBatch}
                  onClick={handleBatchValidate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-60"
                >
                  <ShieldCheck className={`w-3.5 h-3.5 ${validatingBatch ? 'animate-spin' : 'text-emerald-600 dark:text-emerald-400'}`} />
                  {validatingBatch ? 'Validating DNS...' : 'Validate Emails'}
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Contact
            </button>
          </div>
        )}
      </div>

      {/* Active Bulk Discovery Banner (Visible on any tab when running) */}
      {activeLeadJob && activeLeadJob.status === 'running' && (
        <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-medium text-blue-900 dark:text-blue-100">
              <RefreshCw className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
              <span>
                Streaming Bulk Lead Search ·{' '}
                <span className="font-mono tabular-nums font-semibold">
                  {activeLeadJob.totalFound.toLocaleString()} / {activeLeadJob.targetLimit.toLocaleString()}
                </span>{' '}
                verified leads ({activeLeadJob.companiesScanned.toLocaleString()} orgs scanned)
              </span>
            </div>
            <button
              type="button"
              onClick={() => void cancelHighVolumeLeadDiscovery()}
              className="px-3 py-1 rounded-md border border-blue-300 dark:border-blue-700 text-blue-800 dark:text-blue-200 font-medium hover:bg-blue-100 dark:hover:bg-blue-900"
            >
              Stop Search
            </button>
          </div>
          <div className="h-1.5 w-full bg-blue-100 dark:bg-blue-900/50 rounded-full overflow-hidden">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${jobPct}%` }} />
          </div>
        </div>
      )}

      {/* Tab 1: All Leads + Segmentation Toolbar + Enriched Data Inspector */}
      {tab === 'leads' && (
        <>
          {/* Lead Segmentation Controls */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 mr-1">
                  <Filter className="w-3.5 h-3.5 text-slate-400" />
                  Segmentation:
                </span>
                <select
                  aria-label="Filter by segment"
                  value={segmentFilter}
                  onChange={(e) => {
                    setSegmentFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                >
                  <option value="all">All Segments</option>
                  {allSegmentNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by contact status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active Only</option>
                  <option value="replied">Replied</option>
                  <option value="dnc">DNC</option>
                  <option value="bounced">Bounced</option>
                </select>
                <select
                  aria-label="Filter by email verification"
                  value={validationFilter}
                  onChange={(e) => {
                    setValidationFilter(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                >
                  <option value="all">All Verification</option>
                  <option value="valid">Verified Only</option>
                  <option value="risky_role">Role Inbox</option>
                  <option value="unverified">Unverified</option>
                  <option value="no_mx">No MX / Invalid</option>
                </select>
                <select
                  aria-label="Filter by AI offer"
                  value={offerFilter}
                  onChange={(e) => {
                    setOfferFilter(e.target.value as 'all' | 'has_offer' | 'missing_offer');
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                >
                  <option value="all">All Offers</option>
                  <option value="has_offer">Has AI Offer</option>
                  <option value="missing_offer">Missing AI Offer</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSegmentModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
                >
                  <Tag className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Save / Assign Segment
                </button>
                {(segmentFilter !== 'all' ||
                  statusFilter !== 'all' ||
                  validationFilter !== 'all' ||
                  offerFilter !== 'all' ||
                  search) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSegmentFilter('all');
                      setStatusFilter('all');
                      setValidationFilter('all');
                      setOfferFilter('all');
                      setSearch('');
                      setPage(1);
                    }}
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 underline"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            {segments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-400">Saved segments:</span>
                {segments.map((seg) => (
                  <span
                    key={seg.id}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] ${
                      segmentFilter === seg.name
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-medium'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSegmentFilter(segmentFilter === seg.name ? 'all' : seg.name);
                        setPage(1);
                      }}
                    >
                      {seg.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        deleteSegment(seg.id);
                        if (segmentFilter === seg.name) setSegmentFilter('all');
                      }}
                      aria-label={`Remove segment ${seg.name}`}
                      className="text-slate-400 hover:text-red-500"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {selectedIds.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-blue-700 dark:text-blue-300">
                  {selectedIds.length} lead(s) selected
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setOfferModalOpen(true)}
                    className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium"
                  >
                    Generate Offers ({selectedIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSegmentModalOpen(true)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    Assign Segment
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      bulkAddToDnc(selectedIds, 'Bulk suppression from Contacts');
                      setSelectedIds([]);
                    }}
                    className="px-2.5 py-1 rounded-md border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-medium"
                  >
                    Move to DNC
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      bulkDeleteContacts(selectedIds);
                      setSelectedIds([]);
                      if (selectedContact && selectedIds.includes(selectedContact.id)) {
                        setSelectedContact(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-medium"
                  >
                    Delete Selected
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-1"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div
              className={`${
                selectedContact ? 'lg:col-span-8' : 'lg:col-span-12'
              } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
            >
              {filteredContacts.length === 0 ? (
                <div className="py-16 px-6 text-center max-w-md mx-auto">
                  <Users className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto" />
                  <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {contacts.length === 0 ? 'No contacts yet' : 'No matching contacts'}
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Discover up to 1,500 leads per search with the free Lead Finder, ask the AI Assistant, or import CSV/Excel lists in Campaigns.
                  </p>
                  {contacts.length === 0 && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTab('scraper')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        Open 1k+ Lead Finder
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddModalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Manually
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400">
                          <th className="py-3 pl-4 pr-2 w-8">
                            <input
                              type="checkbox"
                              aria-label="Select all contacts on page"
                              checked={
                                pagedContacts.length > 0 &&
                                pagedContacts.every((c) => selectedIds.includes(c.id))
                              }
                              onChange={toggleSelectAllOnPage}
                              className="rounded border-slate-300 text-blue-600"
                            />
                          </th>
                          <th className="py-3 px-3 font-medium">Contact</th>
                          <th className="py-3 px-3 font-medium">Company &amp; Segment</th>
                          <th className="py-3 px-3 font-medium">Verification</th>
                          <th className="py-3 px-3 font-medium">Tailored Offer &amp; Source</th>
                          <th className="py-3 px-3 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {pagedContacts.map((c) => {
                          const pinnedSender = accounts.find((a) => a.id === c.assignedSenderAccountId);
                          const isChecked = selectedIds.includes(c.id);
                          return (
                            <tr
                              key={c.id}
                              onClick={() => setSelectedContact(c)}
                              className={`cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/30 ${
                                selectedContact?.id === c.id ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                              }`}
                            >
                              <td
                                className="py-3 pl-4 pr-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${c.email}`}
                                  checked={isChecked}
                                  onChange={() =>
                                    setSelectedIds((prev) =>
                                      isChecked ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                                    )
                                  }
                                  className="rounded border-slate-300 text-blue-600"
                                />
                              </td>
                              <td className="py-3 px-3">
                                <div className="font-medium text-slate-900 dark:text-slate-100">
                                  {c.first_name} {c.last_name}
                                </div>
                                <div className="font-mono text-slate-500 dark:text-slate-400">{c.email}</div>
                              </td>
                              <td className="py-3 px-3">
                                <div className="text-slate-900 dark:text-slate-100">{c.company || '—'}</div>
                                <div className="text-slate-500 dark:text-slate-400">
                                  {c.industry} · {c.location}
                                  {c.segment ? ` · [${c.segment}]` : ''}
                                </div>
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                                {renderValidationText(c.validationStatus, c.validationScore, c.mxProvider)}
                              </td>
                              <td className="py-3 px-3 text-slate-600 dark:text-slate-300 max-w-[230px]">
                                {c.offer ? (
                                  <div className="text-blue-700 dark:text-blue-400 font-medium truncate">
                                    Offer: {c.offerSubject || c.offer}
                                  </div>
                                ) : (
                                  <div className="text-slate-500 dark:text-slate-400 truncate">{c.lead_source}</div>
                                )}
                                {pinnedSender && (
                                  <div className="text-[11px] font-mono text-slate-400 truncate">
                                    Pinned: {pinnedSender.email}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap font-medium">
                                {c.status === 'active' && (
                                  <span className="text-emerald-700 dark:text-emerald-400">Active</span>
                                )}
                                {c.status === 'replied' && (
                                  <span className="text-blue-600 dark:text-blue-400">Replied</span>
                                )}
                                {c.status === 'dnc' && (
                                  <span className="text-red-600 dark:text-red-400">DNC</span>
                                )}
                                {c.status === 'bounced' && (
                                  <span className="text-amber-700 dark:text-amber-400">Bounced</span>
                                )}
                              </td>
                              <td
                                className="py-3 px-4 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  {c.status !== 'dnc' && (
                                    <button
                                      type="button"
                                      onClick={() => addToDnc(c.email, 'Manual suppression from Contacts', 'manual')}
                                      title="Move to Global DNC"
                                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-amber-600"
                                    >
                                      <ShieldBan className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      removeContact(c.id);
                                      if (selectedContact?.id === c.id) setSelectedContact(null);
                                    }}
                                    title="Delete contact"
                                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600"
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

                  {totalPages > 1 && (
                    <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">
                        Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredContacts.length)} of{' '}
                        {filteredContacts.length.toLocaleString()}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safePage <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                        >
                          Prev
                        </button>
                        <span className="font-mono tabular-nums">
                          {safePage} / {totalPages}
                        </span>
                        <button
                          type="button"
                          disabled={safePage >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {selectedContact && (
              <aside className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                      {selectedContact.first_name} {selectedContact.last_name}
                    </h3>
                    <p className="font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                      {selectedContact.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedContact(null)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    Close
                  </button>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Verification</span>
                    <span className="font-mono">
                      {renderValidationText(
                        selectedContact.validationStatus,
                        selectedContact.validationScore,
                        selectedContact.mxProvider,
                      )}
                    </span>
                  </div>
                  {selectedContact.validationReason && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 text-right">
                      {selectedContact.validationReason}
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">Company</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{selectedContact.company || '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Segment</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{selectedContact.segment || 'Unassigned'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Website</span>
                    <span className="font-mono text-blue-600 dark:text-blue-400 truncate max-w-[180px]">
                      {selectedContact.website || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Industry</span>
                    <span className="text-slate-800 dark:text-slate-200">{selectedContact.industry}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Location</span>
                    <span className="text-slate-800 dark:text-slate-200">{selectedContact.location}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Lead Source</span>
                    <span className="text-slate-800 dark:text-slate-200">{selectedContact.lead_source}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">custom_1</span>
                    <span className="text-slate-800 dark:text-slate-200 text-right max-w-[180px]">
                      {selectedContact.custom_1 || '—'}
                    </span>
                  </div>
                </div>

                {/* Tailored AI Offer */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Tailored AI Offer (<span className="font-mono">{'{offer}'}</span>)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIds([selectedContact.id]);
                        setOfferModalOpen(true);
                      }}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      {selectedContact.offer ? 'Regenerate' : 'Create Offer'}
                    </button>
                  </div>
                  {selectedContact.offer ? (
                    <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 space-y-1">
                      {selectedContact.offerSubject && (
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          Subject: {selectedContact.offerSubject}
                        </div>
                      )}
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        {selectedContact.offer}
                      </p>
                    </div>
                  ) : (
                    <p className="text-slate-400">
                      No AI offer generated yet. Click Create Offer to tailor one for {selectedContact.company}.
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    Enriched Metadata (<span className="font-mono">enriched_data</span>)
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] space-y-1">
                    {Object.keys(selectedContact.enriched_data ?? {}).length === 0 ? (
                      <span className="text-slate-400">No extra attributes</span>
                    ) : (
                      Object.entries(selectedContact.enriched_data ?? {}).map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-2">
                          <span className="text-slate-500">{k}:</span>
                          <span className="text-slate-900 dark:text-slate-100 text-right">{v}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </aside>
            )}
          </div>
        </>
      )}

      {/* Tab 2: Global Do-Not-Contact (DNC) */}
      {tab === 'dnc' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddDncSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs"
          >
            <input
              type="email"
              required
              placeholder="address@domain.com"
              value={newDncEmail}
              onChange={(e) => setNewDncEmail(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
            />
            <input
              type="text"
              placeholder="Suppression reason"
              value={newDncReason}
              onChange={(e) => setNewDncReason(e.target.value)}
              className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add to Global DNC
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {dncList.length === 0 ? (
              <div className="py-12 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Global Do-Not-Contact list is empty. Contacts who reply with opt-out or hard-bounce are automatically added here.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5 font-medium">Suppressed Email</th>
                    <th className="py-3 px-4 font-medium">Trigger Source</th>
                    <th className="py-3 px-4 font-medium">Reason</th>
                    <th className="py-3 px-5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {dncList.map((entry) => (
                    <tr key={entry.email}>
                      <td className="py-3 px-5 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {entry.email}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {entry.source === 'auto_reply'
                          ? 'Auto-Unsubscribe Detection'
                          : entry.source === 'bounce'
                            ? 'SMTP Bounce'
                            : 'Manual'}
                      </td>
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400">{entry.reason}</td>
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => removeFromDnc(entry.email)}
                          className="text-xs text-red-600 dark:text-red-400 hover:underline"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: 1,000+ High-Volume Free Lead Finder + Live DNS/MX Email Validator + JSON Ingestion */}
      {tab === 'scraper' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* High-Volume Free B2B Lead Generator */}
            <form
              onSubmit={handleDiscoverLeads}
              className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    High-Volume Free B2B Lead Discovery (Up to 1,500 / search)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Streams real verified leads from OpenStreetMap Overpass bulk queries, Nominatim, GitHub Organizations, Wikidata Business Graph, and AI Web Discovery with live DNS/MX checking.
                  </p>
                </div>
                <Globe className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Search Query / Niche
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. dental clinic, web agency, SaaS"
                    value={leadQuery}
                    onChange={(e) => setLeadQuery(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Industry
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Marketing, Healthcare, Fintech"
                    value={leadIndustry}
                    onChange={(e) => setLeadIndustry(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Location
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Austin, TX or London"
                    value={leadLocation}
                    onChange={(e) => setLeadLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Free Data Source
                  </label>
                  <select
                    value={leadSource}
                    onChange={(e) => setLeadSource(e.target.value as LeadDiscoverySource)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="auto">Auto (All Free + Bulk Sources)</option>
                    <option value="overpass_bulk">OpenStreetMap Overpass (Bulk 1k+)</option>
                    <option value="nominatim_osm">OpenStreetMap Nominatim (Local Biz)</option>
                    <option value="github_orgs">GitHub Orgs (Tech &amp; SaaS)</option>
                    <option value="gemini_search">AI Web Discovery</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Target Leads (1–1,500)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1500}
                    value={leadLimit}
                    onChange={(e) => setLeadLimit(Math.min(1500, Math.max(1, Number(e.target.value) || 10)))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-slate-500">Presets:</span>
                {[25, 100, 500, 1000, 1500].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setLeadLimit(preset)}
                    className={`px-2.5 py-1 rounded border font-mono tabular-nums text-[11px] ${
                      leadLimit === preset
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset.toLocaleString()}
                  </button>
                ))}
              </div>

              {/* Optional Auto-Offer Generation */}
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={autoGenerateOffers}
                    onChange={(e) => setAutoGenerateOffers(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Also craft tailored AI offers ({'{offer}'}) for discovered leads</span>
                </label>
                {autoGenerateOffers && (
                  <textarea
                    rows={2}
                    placeholder="Describe your product/service pitch (e.g. We build AI appointment booking chatbots that lift clinic bookings by 30%)"
                    value={discoveryOfferPitch}
                    onChange={(e) => setDiscoveryOfferPitch(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                )}
              </div>

              {discoverSummary && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{discoverSummary}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Every email is checked for syntax, disposable domains, MX &amp; SPF records.
                </span>
                <button
                  type="submit"
                  disabled={discoverBusy || activeLeadJob?.status === 'running'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-60 whitespace-nowrap"
                >
                  {discoverBusy || activeLeadJob?.status === 'running' ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Searching Public APIs...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      Discover {leadLimit.toLocaleString()} Leads
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* Live Single Email DNS/MX/SPF Validator */}
            <form
              onSubmit={handleValidateSingleEmail}
              className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    Live Email Validator
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Free real-time DNS MX lookup, SPF check, role-inbox detection, and disposable domain verification.
                  </p>
                </div>
                <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>

              <div className="flex gap-2">
                <input
                  type="email"
                  required
                  placeholder="name@company.com"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={testBusy}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium disabled:opacity-60 whitespace-nowrap"
                >
                  {testBusy ? 'Checking...' : 'Verify Email'}
                </button>
              </div>

              {testResult && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 font-mono">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Result:</span>
                    {renderValidationText(testResult.status, testResult.score, testResult.mxProvider)}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">MX Records:</span>
                    <span className="text-slate-900 dark:text-slate-100">
                      {testResult.hasMxRecords ? `${testResult.mxHosts.length} (${testResult.mxProvider})` : 'None found'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">SPF Record:</span>
                    <span className="text-slate-900 dark:text-slate-100">
                      {testResult.hasSpf ? 'Present' : 'Not detected'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Disposable / Role:</span>
                    <span className="text-slate-900 dark:text-slate-100">
                      {testResult.isDisposable ? 'Disposable' : 'Clean'} / {testResult.isRoleBased ? 'Role Inbox' : 'Personal'}
                    </span>
                  </div>
                  <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 font-sans text-[11px] text-slate-600 dark:text-slate-400">
                    {testResult.reason}
                  </div>
                </div>
              )}
            </form>
          </div>

          {/* JSON Lead Ingestion */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Extensible JSON Lead Ingestion
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Contacts store <span className="font-mono">segment</span>, <span className="font-mono">offer</span>,{' '}
              <span className="font-mono">lead_source</span>, <span className="font-mono">industry</span>,{' '}
              <span className="font-mono">location</span>, and <span className="font-mono">enriched_data</span> directly.
            </p>

            <div className="space-y-2 text-xs">
              <textarea
                rows={4}
                value={jsonPayload}
                onChange={(e) => setJsonPayload(e.target.value)}
                placeholder='[{"email":"prospect@company.com","first_name":"Sam","company":"Acme","industry":"SaaS","location":"Austin, US","segment":"US SaaS","lead_source":"Scraper"}]'
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleImportJsonLeads}
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium"
                >
                  Validate &amp; Import JSON Leads
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Generate Tailored AI Offers Modal */}
      {offerModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg shadow-xl overflow-hidden text-xs">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Generate Tailored AI Offers ({selectedIds.length > 0 ? selectedIds.length : Math.min(25, filteredContacts.length)} leads)
              </h3>
              <button
                type="button"
                onClick={() => setOfferModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleGenerateOffersSubmit} className="p-6 space-y-4">
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                AI will inspect each lead&apos;s company, industry, location, and website to write a specific{' '}
                <span className="font-mono font-semibold">{'{offer}'}</span> and{' '}
                <span className="font-mono font-semibold">{'{offer_subject}'}</span> usable inside any campaign template.
              </p>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Your Product / Service Offer Pitch *
                </label>
                <textarea
                  rows={4}
                  required
                  value={offerPitch}
                  onChange={(e) => setOfferPitch(e.target.value)}
                  placeholder="Example: We help B2B agencies add $25k/mo in qualified pipeline using automated outbound infrastructure on a pay-per-meeting model."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOfferModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={offerBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {offerBusy ? 'Generating Offers...' : 'Generate Offers'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Save / Assign Segment Modal */}
      {segmentModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md shadow-xl overflow-hidden text-xs">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Save &amp; Assign Lead Segment
              </h3>
              <button
                type="button"
                onClick={() => setSegmentModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSegmentSubmit} className="p-6 space-y-4">
              <p className="text-slate-500 dark:text-slate-400">
                Saves the segment and assigns it to {selectedIds.length > 0 ? selectedIds.length : filteredContacts.length} currently matched lead(s).
              </p>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Segment Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Verified Austin Agencies"
                  value={newSegmentName}
                  onChange={(e) => setNewSegmentName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Optional Tag
                </label>
                <input
                  type="text"
                  placeholder="e.g. q2-priority"
                  value={newSegmentTag}
                  onChange={(e) => setNewSegmentTag(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSegmentModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
                >
                  Save Segment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Single Contact Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Add Contact
              </h3>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddSingleContact} className="p-6 space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    First Name
                  </label>
                  <input
                    type="text"
                    value={newFirstName}
                    onChange={(e) => setNewFirstName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Last Name
                  </label>
                  <input
                    type="text"
                    value={newLastName}
                    onChange={(e) => setNewLastName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Company
                  </label>
                  <input
                    type="text"
                    value={newCompany}
                    onChange={(e) => setNewCompany(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Website
                  </label>
                  <input
                    type="text"
                    value={newWebsite}
                    onChange={(e) => setNewWebsite(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Industry
                  </label>
                  <input
                    type="text"
                    value={newIndustry}
                    onChange={(e) => setNewIndustry(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Location
                  </label>
                  <input
                    type="text"
                    value={newLocation}
                    onChange={(e) => setNewLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Personalization Note (<span className="font-mono">custom_1</span>)
                </label>
                <input
                  type="text"
                  value={newCustom1}
                  onChange={(e) => setNewCustom1(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
                >
                  Save Contact
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
