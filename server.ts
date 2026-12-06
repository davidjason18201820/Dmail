import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { Type } from '@google/genai';
import {
  extractJsonString,
  getModelStatuses,
  getProviderTokenStatuses,
  normalizeOllamaBaseUrl,
  refreshLiveOllamaModels,
  refreshLiveOpenCodeModels,
  refreshLiveOpenRouterModels,
  refreshOpenRouterKeyLimits,
  runWithAiFailover,
  runWithPersonalKeys,
} from './server/aiRouter.ts';
import {
  cancelLeadDiscoveryJob,
  discoverFreeLeads,
  enrichLeadWebsites,
  generateOffersForLeads,
  getLeadDiscoveryJobSnapshot,
  startLeadDiscoveryJob,
  validateEmailReal,
} from './server/leadTools.ts';
import {
  deleteSmtpCredentials,
  fetchInboxMessagesViaImap,
  getActiveSmtpAccountIds,
  sendViaSmtpAccount,
  SmtpServiceError,
  verifyAndSaveSmtpAccount,
} from './server/smtpService.ts';
import {
  deleteSalesTechnique,
  getActivePlaybookPromptContext,
  getSalesPlaybook,
  researchAndTrainSalesTechniques,
  toggleSalesTechnique,
} from './server/salesTrainer.ts';
import {
  applyUnsubscribeToWorkspaceFile,
  createUnsubscribeToken,
  getMaskedPersonalKeysStatus,
  getWorkspaceFilePath,
  loadPersonalApiKeys,
  loginUser,
  type PublicUserProfile,
  registerUser,
  resolveSessionUser,
  revokeSessionToken,
  savePersonalApiKeys,
  verifyUnsubscribeToken,
} from './server/userService.ts';
import {
  checkDomainDeliverability,
  pushCrmWebhook,
  runWarmupExchangeCycle,
} from './server/deliverabilityService.ts';

interface AuthedRequest extends Request {
  dmailUser?: PublicUserProfile | null;
}

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: false }));

const DATA_DIR = path.resolve(process.cwd(), 'data');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function getWorkspaceRouting(userId?: string | null) {
  try {
    const wsFile = getWorkspaceFilePath(userId);
    if (!fs.existsSync(wsFile)) return undefined;
    const raw = JSON.parse(fs.readFileSync(wsFile, 'utf-8'));
    return raw?.settings?.aiRouting;
  } catch {
    return undefined;
  }
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Resolve optional authenticated user & bind their personal AI API keys into AsyncLocalStorage for every API call
app.use('/api', (req: AuthedRequest, _res: Response, next: NextFunction) => {
  const user = resolveSessionUser(req.header('authorization'));
  req.dmailUser = user;
  const keys = loadPersonalApiKeys(user?.id ?? 'default');
  runWithPersonalKeys(keys, () => next());
});

// Multi-User Workspace Account Endpoints (optional — default workspace works seamlessly without sign-in)
app.post('/api/auth/register', (req: AuthedRequest, res: Response) => {
  try {
    const { email, password, name, cloneDefaultWorkspace } = req.body ?? {};
    const result = registerUser({
      email: String(email ?? ''),
      password: String(password ?? ''),
      name: typeof name === 'string' ? name : undefined,
      cloneDefaultWorkspace: cloneDefaultWorkspace !== false,
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
  }
});

app.post('/api/auth/login', (req: AuthedRequest, res: Response) => {
  try {
    const { email, password } = req.body ?? {};
    const result = loginUser({
      email: String(email ?? ''),
      password: String(password ?? ''),
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Sign in failed.' });
  }
});

app.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
  const match = (req.header('authorization') || '').match(/^Bearer\s+([a-f0-9]{32,128})$/i);
  if (match) revokeSessionToken(match[1]);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
  res.json({ user: req.dmailUser ?? null });
});

// Personal API Keys Management (keys remain strictly server-side; GET returns masked hints only)
app.get('/api/user/keys', (req: AuthedRequest, res: Response) => {
  res.json(getMaskedPersonalKeysStatus(req.dmailUser?.id ?? 'default'));
});

app.put('/api/user/keys', async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.dmailUser?.id ?? 'default';
    const body = req.body ?? {};
    if (typeof body.ollamaBaseUrl === 'string' && body.ollamaBaseUrl.trim()) {
      normalizeOllamaBaseUrl(body.ollamaBaseUrl.trim());
    }
    savePersonalApiKeys(userId, {
      keyMode: body.keyMode,
      geminiApiKey: body.geminiApiKey,
      groqApiKey: body.groqApiKey,
      opencodeApiKey: body.opencodeApiKey,
      ollamaApiKey: body.ollamaApiKey,
      ollamaBaseUrl: body.ollamaBaseUrl,
      openrouterApiKey: body.openrouterApiKey,
    });

    const updatedKeys = loadPersonalApiKeys(userId);
    const routing = getWorkspaceRouting(userId);
    const status = await runWithPersonalKeys(updatedKeys, async () => {
      await refreshOpenRouterKeyLimits(true);
      return getModelStatuses(routing);
    });

    res.json({
      keys: getMaskedPersonalKeysStatus(userId),
      health: status,
    });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save personal API keys.' });
  }
});

app.get('/api/health', async (req: AuthedRequest, res: Response) => {
  const force = req.query.refresh === '1';
  const routing = getWorkspaceRouting(req.dmailUser?.id ?? 'default');
  const currentStatuses = getModelStatuses(routing);
  await Promise.all([
    force || currentStatuses.liveOpenRouterModels.length === 0
      ? refreshLiveOpenRouterModels(force)
      : Promise.resolve(),
    force || currentStatuses.liveOpenCodeModels.length === 0
      ? refreshLiveOpenCodeModels(force)
      : Promise.resolve(),
    force || currentStatuses.liveOllamaModels.length === 0
      ? refreshLiveOllamaModels(force, routing?.ollamaBaseUrl)
      : Promise.resolve(),
    refreshOpenRouterKeyLimits(force),
  ]);
  const statuses = getModelStatuses(routing);
  res.json({
    ok: true,
    ...statuses,
    smtpReady: true,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/ai/limits', async (req: AuthedRequest, res: Response) => {
  const routing = getWorkspaceRouting(req.dmailUser?.id ?? 'default');
  await refreshOpenRouterKeyLimits(true);
  const statuses = getModelStatuses(routing);
  res.json({
    providers: getProviderTokenStatuses(routing),
    activeCooldowns: statuses.activeCooldowns,
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/ai/discover-models', async (req: Request, res: Response) => {
  try {
    const rawOllamaUrl = typeof req.body?.ollamaBaseUrl === 'string' ? req.body.ollamaBaseUrl : undefined;
    const resolvedOllamaBaseUrl = normalizeOllamaBaseUrl(rawOllamaUrl);
    const [liveOpenCodeModels, liveOllamaModels] = await Promise.all([
      refreshLiveOpenCodeModels(true),
      refreshLiveOllamaModels(true, resolvedOllamaBaseUrl),
    ]);
    res.json({
      ok: true,
      ollamaBaseUrl: resolvedOllamaBaseUrl,
      liveOpenCodeModels,
      liveOllamaModels,
    });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to discover provider models.',
    });
  }
});

// Sales & Closing Playbook Training Routes
app.get('/api/ai/sales-training', (_req: Request, res: Response) => {
  res.json({ techniques: getSalesPlaybook() });
});

app.post('/api/ai/sales-training/research', async (req: Request, res: Response) => {
  try {
    const topic = typeof req.body?.topic === 'string' ? req.body.topic.slice(0, 400) : '';
    const routing = req.body?.routing ?? getWorkspaceRouting();
    const result = await researchAndTrainSalesTechniques({ topic, routing });
    res.json(result);
  } catch (err: unknown) {
    res.status(503).json({
      error: err instanceof Error ? err.message : 'Failed to research sales & closing techniques.',
    });
  }
});

app.patch('/api/ai/sales-training/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const enabled = Boolean(req.body?.enabled);
  if (!id) {
    res.status(400).json({ error: 'Technique id is required.' });
    return;
  }
  const techniques = toggleSalesTechnique(id, enabled);
  res.json({ techniques });
});

app.delete('/api/ai/sales-training/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  if (!id) {
    res.status(400).json({ error: 'Technique id is required.' });
    return;
  }
  const techniques = deleteSalesTechnique(id);
  res.json({ techniques });
});

// Persistent server-side workspace storage (never stores SMTP passwords or API secrets)
app.get('/api/workspace', (req: AuthedRequest, res: Response) => {
  try {
    const wsFile = getWorkspaceFilePath(req.dmailUser?.id ?? 'default');
    if (!fs.existsSync(wsFile)) {
      res.json({ exists: false });
      return;
    }
    const raw = fs.readFileSync(wsFile, 'utf-8');
    res.json({ exists: true, data: JSON.parse(raw) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load workspace.';
    res.status(500).json({ error: message });
  }
});

app.put('/api/workspace', (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body ?? {};
    ensureDataDir();
    const wsFile = getWorkspaceFilePath(req.dmailUser?.id ?? 'default');

    const sanitizedAccounts = Array.isArray(body.accounts)
      ? body.accounts.map((acc: Record<string, unknown>) => {
          const { accessToken: _omit1, password: _omit2, appPassword: _omit3, ...rest } = acc;
          return rest;
        })
      : [];

    const payload = {
      accounts: sanitizedAccounts,
      contacts: Array.isArray(body.contacts) ? body.contacts : [],
      segments: Array.isArray(body.segments) ? body.segments : [],
      campaigns: Array.isArray(body.campaigns) ? body.campaigns : [],
      queueJobs: Array.isArray(body.queueJobs) ? body.queueJobs : [],
      inboxThreads: Array.isArray(body.inboxThreads) ? body.inboxThreads : [],
      sentMessages: Array.isArray(body.sentMessages) ? body.sentMessages.slice(0, 1000) : [],
      dncList: Array.isArray(body.dncList) ? body.dncList : [],
      warmupLogs: Array.isArray(body.warmupLogs) ? body.warmupLogs.slice(0, 200) : [],
      activityFeed: Array.isArray(body.activityFeed) ? body.activityFeed.slice(0, 100) : [],
      chatMessages: Array.isArray(body.chatMessages) ? body.chatMessages.slice(-80) : [],
      settings: typeof body.settings === 'object' && body.settings ? body.settings : {},
      theme: body.theme === 'dark' ? 'dark' : 'light',
      updatedAt: new Date().toISOString(),
    };

    const tempFile = `${wsFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tempFile, wsFile);
    res.json({ ok: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to persist workspace.';
    res.status(500).json({ error: message });
  }
});

// 1. AI Unique Variation Generator (with automatic multi-provider failover)
app.post('/api/ai/variation', async (req: Request, res: Response) => {
  try {
    const { subject, body, contact, variationIndex, routing } = req.body ?? {};
    if (typeof subject !== 'string' || typeof body !== 'string' || !subject.trim() || !body.trim()) {
      res.status(400).json({ error: 'Subject and body strings are required.' });
      return;
    }

    const safeContact = {
      first_name: String(contact?.first_name ?? 'there').slice(0, 80),
      company: String(contact?.company ?? 'your team').slice(0, 120),
      website: String(contact?.website ?? '').slice(0, 160),
      custom_1: String(contact?.custom_1 ?? '').slice(0, 200),
    };

    const playbookContext = getActivePlaybookPromptContext('Cold Outreach');
    const result = await runWithAiFailover({
      systemInstruction: [
        'You are an expert B2B cold email deliverability and conversion strategist. Rewrite the subject and body with fresh phrasing, varied opening cadence, and natural human transitions while keeping 100% of the core offer, facts, links, and call-to-action intact. Replace any remaining {first_name}, {company}, {website}, {custom_1} placeholders with the provided recipient values. Return JSON with keys: subject, body, changesSummary.',
        playbookContext,
      ]
        .filter(Boolean)
        .join('\n\n'),
      prompt: [
        `Generate a unique, natural variation (#${Number(variationIndex) || 1}) of this cold outreach email for:`,
        `Recipient first name: ${safeContact.first_name}`,
        `Company: ${safeContact.company}`,
        safeContact.website ? `Website: ${safeContact.website}` : '',
        safeContact.custom_1 ? `Context note: ${safeContact.custom_1}` : '',
        '',
        `Original Subject: ${subject.slice(0, 300)}`,
        `Original Body:\n${body.slice(0, 4000)}`,
      ]
        .filter(Boolean)
        .join('\n'),
      expectJson: true,
      routing: routing ?? getWorkspaceRouting(),
      geminiSchema: {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING },
          body: { type: Type.STRING },
          changesSummary: { type: Type.STRING },
        },
        required: ['subject', 'body', 'changesSummary'],
      },
    });

    const parsed = JSON.parse(extractJsonString(result.text));
    res.json({
      subject: String(parsed?.subject || subject).trim(),
      body: String(parsed?.body || body).trim(),
      changesSummary: String(parsed?.changesSummary || 'Refreshed phrasing and opening cadence.'),
      _meta: {
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
        failoverCount: result.failoverAttempts.length,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate email variation.';
    res.status(503).json({ error: message });
  }
});

// 2. Spam & Subject Analyzer (with automatic multi-provider failover)
app.post('/api/ai/analyze-spam', async (req: Request, res: Response) => {
  try {
    const { subject, body, routing } = req.body ?? {};
    if (typeof subject !== 'string' || typeof body !== 'string' || !subject.trim() || !body.trim()) {
      res.status(400).json({ error: 'Subject and body strings are required.' });
      return;
    }

    const result = await runWithAiFailover({
      systemInstruction:
        'You are an email deliverability auditor. Score the draft 1-100 (100 = cleanest inbox placement). Return JSON with keys: score (integer), riskLevel ("Low Risk" | "Moderate Risk" | "High Risk"), spamTriggers (string[]), recommendations (string[]), subjectAlternatives (string[] of 3 options preserving template variables).',
      prompt: `Analyze this cold outreach email draft:\n\nSubject: ${subject.slice(0, 300)}\n\nBody:\n${body.slice(0, 4000)}`,
      expectJson: true,
      routing: routing ?? getWorkspaceRouting(),
      geminiSchema: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.INTEGER },
          riskLevel: { type: Type.STRING },
          spamTriggers: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
          subjectAlternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['score', 'riskLevel', 'spamTriggers', 'recommendations', 'subjectAlternatives'],
      },
    });

    const parsed = JSON.parse(extractJsonString(result.text));
    const score = Math.min(100, Math.max(1, Math.round(Number(parsed?.score) || 75)));
    const riskLevel =
      typeof parsed?.riskLevel === 'string' && parsed.riskLevel.trim()
        ? parsed.riskLevel.trim()
        : score >= 80
          ? 'Low Risk'
          : score >= 55
            ? 'Moderate Risk'
            : 'High Risk';
    res.json({
      score,
      riskLevel,
      spamTriggers: Array.isArray(parsed?.spamTriggers) ? parsed.spamTriggers.map(String) : [],
      recommendations: Array.isArray(parsed?.recommendations) ? parsed.recommendations.map(String) : [],
      subjectAlternatives: Array.isArray(parsed?.subjectAlternatives)
        ? parsed.subjectAlternatives.map(String).slice(0, 3)
        : [],
      _meta: {
        providerUsed: result.providerUsed,
        modelUsed: result.modelUsed,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to analyze draft.';
    res.status(503).json({ error: message });
  }
});

// 3. AI Reply Classifier + Smart Draft
app.post('/api/ai/classify-reply', async (req: Request, res: Response) => {
  try {
    const { fromName, fromEmail, company, originalSubject, replyText, routing } = req.body ?? {};
    if (typeof replyText !== 'string' || !replyText.trim()) {
      res.status(400).json({ error: 'replyText is required.' });
      return;
    }

    const playbookContext = getActivePlaybookPromptContext();
    const result = await runWithAiFailover({
      systemInstruction: [
        'Classify the reply strictly as one of: "Hot Buyer / Interested", "Needs Info", "Not Interested", or "Bounce/Auto-Reply". For suggestedReply, write a natural, high-converting response under 90 words applying your trained sales & closing techniques (use an assumptive two-slot close for Hot Buyers, calibrated questions / LAER objection reframing for Needs Info, or a graceful zero-friction close). Return JSON with keys: category, confidence (integer 1-100), reason (1 sentence), isUnsubscribeOrOptOut (boolean), suggestedReply (string).',
        playbookContext,
      ]
        .filter(Boolean)
        .join('\n\n'),
      prompt: [
        `Prospect: ${String(fromName ?? 'Prospect').slice(0, 100)} <${String(fromEmail ?? '').slice(0, 140)}>`,
        company ? `Company: ${String(company).slice(0, 120)}` : '',
        originalSubject ? `Original Subject: ${String(originalSubject).slice(0, 240)}` : '',
        `Incoming Reply:\n${replyText.slice(0, 4000)}`,
      ]
        .filter(Boolean)
        .join('\n'),
      expectJson: true,
      routing: routing ?? getWorkspaceRouting(),
      geminiSchema: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING },
          confidence: { type: Type.INTEGER },
          reason: { type: Type.STRING },
          isUnsubscribeOrOptOut: { type: Type.BOOLEAN },
          suggestedReply: { type: Type.STRING },
        },
        required: ['category', 'confidence', 'reason', 'isUnsubscribeOrOptOut', 'suggestedReply'],
      },
    });

    const parsed = JSON.parse(extractJsonString(result.text));
    const allowedCategories = [
      'Hot Buyer / Interested',
      'Needs Info',
      'Not Interested',
      'Bounce/Auto-Reply',
    ] as const;
    const rawCat = String(parsed?.category || '');
    const category = allowedCategories.includes(rawCat as (typeof allowedCategories)[number])
      ? rawCat
      : 'Needs Info';
    res.json({
      category,
      confidence: Math.min(100, Math.max(1, Math.round(Number(parsed?.confidence) || 80))),
      reason: String(parsed?.reason || 'AI classified reply intent.'),
      isUnsubscribeOrOptOut: Boolean(parsed?.isUnsubscribeOrOptOut),
      suggestedReply: String(parsed?.suggestedReply || ''),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to classify reply.';
    res.status(503).json({ error: message });
  }
});

// 4. Draft / Refine Smart Reply
app.post('/api/ai/draft-reply', async (req: Request, res: Response) => {
  try {
    const { fromName, company, replyText, category, toneInstruction, closingTechnique, routing } = req.body ?? {};
    if (typeof replyText !== 'string' || !replyText.trim()) {
      res.status(400).json({ error: 'replyText is required.' });
      return;
    }

    const playbookContext = getActivePlaybookPromptContext(
      typeof closingTechnique === 'string' ? closingTechnique : undefined,
    );
    const tacticDirective =
      typeof closingTechnique === 'string' && closingTechnique.trim() && closingTechnique !== 'auto'
        ? `Primary closing / reply technique to apply: ${closingTechnique.trim()}.`
        : 'Select the strongest matching closing or objection-handling technique from your trained playbook based on their reply intent.';

    const result = await runWithAiFailover({
      systemInstruction: [
        `Write a crisp, persuasive, human B2B email reply under 95 words. ${tacticDirective} Never sound robotic, templated, or pushy — build trust and guide toward a clear micro-commitment or concrete next step.`,
        playbookContext,
      ]
        .filter(Boolean)
        .join('\n\n'),
      prompt: [
        `Prospect: ${String(fromName ?? 'Prospect').slice(0, 100)} (${String(company ?? '').slice(0, 120)})`,
        `Classification: ${String(category ?? 'Needs Info').slice(0, 60)}`,
        `Their message:\n${replyText.slice(0, 3000)}`,
        toneInstruction ? `Guidance: ${String(toneInstruction).slice(0, 300)}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      expectJson: false,
      routing: routing ?? getWorkspaceRouting(),
    });

    res.json({
      draft: result.text,
      providerUsed: result.providerUsed,
      modelUsed: result.modelUsed,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to draft reply.';
    res.status(503).json({ error: message });
  }
});

// 4b. Tailored AI Offer Generator for Leads
app.post('/api/ai/generate-offers', async (req: Request, res: Response) => {
  try {
    const { leads, offerContext, routing } = req.body ?? {};
    if (!Array.isArray(leads) || leads.length === 0) {
      res.status(400).json({ error: 'leads array is required.' });
      return;
    }
    if (typeof offerContext !== 'string' || !offerContext.trim()) {
      res.status(400).json({ error: 'offerContext describing your product or service pitch is required.' });
      return;
    }

    const result = await generateOffersForLeads({
      leads,
      offerContext: offerContext.trim(),
      routing: routing ?? getWorkspaceRouting(),
    });
    res.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate offers.';
    res.status(503).json({ error: message });
  }
});

// 5. AI Command Agent (Chat-driven autonomous operator)
app.post('/api/ai/agent', async (req: Request, res: Response) => {
  try {
    const { message, history, workspaceSummary, routing } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    const recentHistory = Array.isArray(history)
      ? history
          .slice(-10)
          .map((h: { role?: string; content?: string }) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${String(h.content ?? '').slice(0, 900)}`)
          .join('\n')
      : '';

    const playbookContext = getActivePlaybookPromptContext();
    const result = await runWithAiFailover({
      systemInstruction: `You are DMail's Head of Sales & Outreach Strategist — an elite B2B sales closer, copywriter, lead researcher, and pipeline operator.
Talk naturally and helpfully like an experienced senior revenue partner. NEVER output robotic system chatter like "Executing command", "Checking live APIs", or bare "Done." replies. Give sharp, practical sales reasoning, concrete closing advice when helpful, and clear next steps grounded in the user's Workspace State.

${playbookContext}

Available action types and exact params:
1. "research_sales_techniques": Live-research new B2B sales, objection-handling, and closing techniques from the web and save them to your trained Sales Playbook!
   Params: { "topic": string }
   - Use this whenever the user asks you to go research sales techniques, closing methods, objection handling, negotiation frameworks, or train yourself on a specific sales topic.
2. "queue_custom_emails": Dispatch specific custom emails with per-recipient subjects & bodies provided or approved by the user.
   Params: { "campaignName"?: string, "scheduleAt"?: string (ISO datetime if scheduled in future), "launchImmediately"?: boolean (default true), "items": Array<{ "email": string, "first_name"?: string, "company"?: string, "subject": string, "body": string }> }
   - Use this whenever the user gives you specific email addresses AND specific/individual messages.
3. "generate_leads": Discover & DNS/MX verify real B2B leads from live sources (1 up to 1,500 leads per search).
   Params: { "query": string, "industry": string, "location": string, "limit": number (1-1500), "source": "auto" | "overpass_bulk" | "nominatim_osm" | "github_orgs" | "gemini_search", "generateOffers"?: boolean, "offerContext"?: string }
4. "generate_offers": Generate tailored B2B offers ({offer} and {offer_subject}) for existing workspace leads applying your trained sales playbook.
   Params: { "offerContext": string, "segmentName"?: string, "industry"?: string, "location"?: string, "emails"?: string[], "onlyMissing"?: boolean, "limit"?: number }
5. "segment_leads": Group matching contacts into a named Lead Segment (and optionally tag them).
   Params: { "segmentName": string, "tag"?: string, "criteria": { "industry"?: string, "location"?: string, "validationStatus"?: string, "status"?: string, "leadSource"?: string, "search"?: string } }
6. "validate_contacts": Run live DNS/MX/SPF/disposable checks on workspace contacts.
   Params: { "onlyUnvalidated": boolean }
7. "create_campaign": Create (and optionally launch or schedule) a 1–3 step cold email sequence using your trained sales & closing copywriting frameworks.
   Params: { "name": string, "segmentName"?: string, "subject1": string, "body1": string, "subject2"?: string, "body2"?: string, "delayDays2"?: number, "subject3"?: string, "body3"?: string, "delayDays3"?: number, "useAiVariation": boolean, "launchImmediately": boolean, "scheduledStartAt"?: string }
8. "delete_campaign": Delete an existing campaign by id or exact/partial name.
   Params: { "campaignId"?: string, "campaignName"?: string }
9. "pause_campaign": Pause an active or scheduled campaign by id or name.
   Params: { "campaignId"?: string, "campaignName"?: string }
10. "resume_campaign": Resume a paused campaign by id or name.
   Params: { "campaignId"?: string, "campaignName"?: string }
11. "enrich_leads": Crawl lead websites and enrich contacts with tech stack, company summary, pain points, and decision-maker hints.
   Params: { "segmentName"?: string, "limit"?: number }
12. "reply_inbox_thread": Send a real reply to an existing Unified Inbox thread (only when the user explicitly confirms/asks to reply).
   Params: { "threadId"?: string, "contactEmail"?: string, "body": string }
13. "pause_queue": {}
14. "resume_queue": {}
15. "sync_inbox": {}
16. "add_dnc": { "email": string, "reason": string }
17. "update_settings": { "globalDailyCap"?: number, "globalBatchCap"?: number, "minDelaySec"?: number, "maxDelaySec"?: number }

Rules:
- Only emit actions that the user explicitly asked for or clearly implied.
- When drafting campaigns, cold emails, offers, or sales replies in conversation, visibly apply proven closing and persuasion principles from your trained playbook (low-friction asks, tactical empathy, calibrated questions, assumptive two-slot closes, gap framing).
- Use exact template variables {first_name}, {company}, {website}, {custom_1}, {offer}, {offer_subject} when creating campaigns.
- If the user asks to send/queue custom messages to specific emails right now, emit "queue_custom_emails". If no healthy sender account is connected in workspaceSummary.authorizedEmails, mention that clearly so they know how to activate sending.
- Write clear, engaging, structured responses (short headings or bullet points where helpful) — concise yet genuinely helpful.
- Output strictly JSON matching: { "reply": string, "actions": Array<{ "type": string, "params": object }> }.`,
      prompt: [
        `Workspace State:\n${JSON.stringify(workspaceSummary ?? {}, null, 2)}`,
        recentHistory ? `Recent Conversation:\n${recentHistory}` : '',
        `User Message:\n${message.slice(0, 12000)}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      expectJson: true,
      routing: routing ?? getWorkspaceRouting(),
    });

    const parsed = JSON.parse(extractJsonString(result.text));
    res.json({
      reply: String(parsed.reply || 'Done.'),
      actions: Array.isArray(parsed.actions) ? parsed.actions : [],
      providerUsed: result.providerUsed,
      modelUsed: result.modelUsed,
      tokensUsed: result.tokensUsed,
      failoverAttempts: result.failoverAttempts,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'AI command failed.';
    res.status(503).json({ error: message });
  }
});

// 6. Free Real Lead Discovery API (Instant <= 25 + High-Volume Streaming Jobs up to 1,500+)
app.post('/api/leads/discover', async (req: Request, res: Response) => {
  try {
    const { query, industry, location, limit, source, routing } = req.body ?? {};
    if (!query && !industry && !location) {
      res.status(400).json({ error: 'Provide a search query, industry, or location.' });
      return;
    }

    const result = await discoverFreeLeads({
      query: String(query ?? '').slice(0, 120),
      industry: String(industry ?? '').slice(0, 80),
      location: String(location ?? '').slice(0, 80),
      limit: Number(limit) || 10,
      source: source || 'auto',
      routing: routing ?? getWorkspaceRouting(),
    });

    res.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Lead discovery failed.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/leads/jobs', (req: Request, res: Response) => {
  try {
    const { query, industry, location, limit, source, generateOffers, offerContext, routing } = req.body ?? {};
    if (!query && !industry && !location) {
      res.status(400).json({ error: 'Provide a search query, industry, or location.' });
      return;
    }

    const job = startLeadDiscoveryJob({
      query: String(query ?? '').slice(0, 120),
      industry: String(industry ?? '').slice(0, 80),
      location: String(location ?? '').slice(0, 80),
      limit: Math.min(2000, Math.max(1, Number(limit) || 500)),
      source: source || 'auto',
      generateOffers: Boolean(generateOffers),
      offerContext: typeof offerContext === 'string' ? offerContext.slice(0, 1200) : undefined,
      routing: routing ?? getWorkspaceRouting(),
    });

    res.json({
      id: job.id,
      status: job.status,
      targetLimit: job.targetLimit,
      startedAt: job.startedAt,
    });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to start lead discovery job.' });
  }
});

app.get('/api/leads/jobs/:jobId', (req: Request, res: Response) => {
  const jobId = String(req.params.jobId || '').trim();
  const since = Number(req.query.since) || 0;
  const snapshot = getLeadDiscoveryJobSnapshot(jobId, since);
  if (!snapshot) {
    res.status(404).json({ error: 'Lead discovery job not found.' });
    return;
  }
  res.json(snapshot);
});

app.delete('/api/leads/jobs/:jobId', (req: Request, res: Response) => {
  const jobId = String(req.params.jobId || '').trim();
  const ok = cancelLeadDiscoveryJob(jobId);
  res.json({ ok });
});

// 7. Free Real DNS/MX/SPF/Disposable Email Validator API
app.post('/api/leads/validate-email', async (req: Request, res: Response) => {
  try {
    const { email } = req.body ?? {};
    if (typeof email !== 'string' || !email.trim()) {
      res.status(400).json({ error: 'email string is required.' });
      return;
    }
    const validation = await validateEmailReal(email);
    res.json(validation);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Email validation failed.' });
  }
});

app.post('/api/leads/validate-batch', async (req: Request, res: Response) => {
  try {
    const { emails } = req.body ?? {};
    if (!Array.isArray(emails) || emails.length === 0) {
      res.status(400).json({ error: 'emails array is required.' });
      return;
    }
    const bounded = emails.slice(0, 50).map((e) => String(e));
    const results = await Promise.all(bounded.map((e) => validateEmailReal(e)));
    res.json({ results });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Batch validation failed.' });
  }
});

// 7b. Live Website Enrichment (SSRF-safe crawl + tech stack & pain points synthesis)
app.post('/api/leads/enrich', async (req: AuthedRequest, res: Response) => {
  try {
    const { leads, routing } = req.body ?? {};
    if (!Array.isArray(leads) || leads.length === 0) {
      res.status(400).json({ error: 'leads array is required.' });
      return;
    }
    const result = await enrichLeadWebsites({
      leads,
      routing: routing ?? getWorkspaceRouting(req.dmailUser?.id ?? 'default'),
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Lead enrichment failed.' });
  }
});

// 8. Universal Email / Gmail App Password (SMTP + IMAP) Endpoints
app.get('/api/smtp/status', (_req: Request, res: Response) => {
  res.json({ activeAccountIds: getActiveSmtpAccountIds() });
});

app.post('/api/smtp/connect', async (req: Request, res: Response) => {
  try {
    const {
      accountId,
      email,
      displayName,
      password,
      provider,
      smtpHost,
      smtpPort,
      imapHost,
      imapPort,
    } = req.body ?? {};

    const connected = await verifyAndSaveSmtpAccount({
      accountId: typeof accountId === 'string' ? accountId : undefined,
      email: String(email ?? ''),
      displayName: typeof displayName === 'string' ? displayName : undefined,
      password: String(password ?? ''),
      provider: provider === 'custom_smtp' ? 'custom_smtp' : provider === 'gmail_app_password' ? 'gmail_app_password' : undefined,
      smtpHost: typeof smtpHost === 'string' ? smtpHost : undefined,
      smtpPort: smtpPort !== undefined ? Number(smtpPort) : undefined,
      imapHost: typeof imapHost === 'string' ? imapHost : undefined,
      imapPort: imapPort !== undefined ? Number(imapPort) : undefined,
    });

    res.json({ ok: true, ...connected });
  } catch (err: unknown) {
    if (err instanceof SmtpServiceError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to connect SMTP account.' });
  }
});

app.delete('/api/smtp/credentials/:accountId', (req: Request, res: Response) => {
  const accountId = String(req.params.accountId || '').trim();
  if (accountId) {
    deleteSmtpCredentials(accountId);
  }
  res.json({ ok: true });
});

app.post('/api/smtp/send', async (req: AuthedRequest, res: Response) => {
  try {
    const { accountId, to, subject, body, threadId, inReplyTo, includeUnsubscribe, unsubscribeLabel } =
      req.body ?? {};
    if (!accountId || !to || !subject || !body) {
      res.status(400).json({ error: 'accountId, to, subject, and body are required.' });
      return;
    }

    let finalBody = String(body);
    let listUnsubscribeUrl: string | undefined;
    if (includeUnsubscribe) {
      const token = createUnsubscribeToken(String(to), req.dmailUser?.id ?? 'default');
      const origin = process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host')}`;
      listUnsubscribeUrl = `${origin.replace(/\/+$/, '')}/api/unsubscribe?token=${encodeURIComponent(token)}`;
      const label =
        typeof unsubscribeLabel === 'string' && unsubscribeLabel.trim()
          ? unsubscribeLabel.trim().slice(0, 120)
          : "If you'd prefer not to hear from me again, opt out here";
      finalBody = `${finalBody.trimEnd()}\n\n---\n${label}: ${listUnsubscribeUrl}`;
    }

    const result = await sendViaSmtpAccount({
      accountId: String(accountId),
      to: String(to),
      subject: String(subject),
      body: finalBody,
      threadId: typeof threadId === 'string' ? threadId : undefined,
      inReplyTo: typeof inReplyTo === 'string' ? inReplyTo : undefined,
      listUnsubscribeUrl,
    });
    res.json(result);
  } catch (err: unknown) {
    if (err instanceof SmtpServiceError) {
      res.status(err.status).json({ error: err.message, code: err.status });
      return;
    }
    res.status(502).json({ error: err instanceof Error ? err.message : 'SMTP send failed.' });
  }
});

app.get('/api/smtp/messages', async (req: Request, res: Response) => {
  try {
    const accountId = String(req.query.accountId || '').trim();
    if (!accountId) {
      res.status(400).json({ error: 'accountId is required.' });
      return;
    }
    const maxResults = Math.min(25, Math.max(1, Number(req.query.maxResults) || 15));
    const messages = await fetchInboxMessagesViaImap(accountId, maxResults);
    res.json({ messages });
  } catch (err: unknown) {
    if (err instanceof SmtpServiceError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: err instanceof Error ? err.message : 'IMAP sync failed.' });
  }
});

// 9. Deliverability Shield (SPF/DKIM/DMARC DNS Diagnostics), Email Warmup, Webhooks & One-Click Unsubscribe
app.post('/api/deliverability/check', async (req: Request, res: Response) => {
  try {
    const { domain, selectors } = req.body ?? {};
    const extraSelectors = Array.isArray(selectors) ? selectors.map(String) : [];
    const report = await checkDomainDeliverability(String(domain ?? ''), extraSelectors);
    res.json(report);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'DNS deliverability check failed.' });
  }
});

app.post('/api/warmup/run', async (req: AuthedRequest, res: Response) => {
  try {
    const { accounts, routing } = req.body ?? {};
    if (!Array.isArray(accounts)) {
      res.status(400).json({ error: 'accounts array is required.' });
      return;
    }
    const result = await runWarmupExchangeCycle({
      accounts,
      routing: routing ?? getWorkspaceRouting(req.dmailUser?.id ?? 'default'),
    });
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Warmup cycle failed.' });
  }
});

app.post('/api/webhooks/push', async (req: Request, res: Response) => {
  try {
    const { url, event, payload } = req.body ?? {};
    if (!url || typeof url !== 'string') {
      res.status(400).json({ error: 'Webhook URL is required.' });
      return;
    }
    const result = await pushCrmWebhook(
      url,
      String(event || 'dmail.event').slice(0, 80),
      typeof payload === 'object' && payload ? (payload as Record<string, unknown>) : {},
    );
    res.json(result);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Webhook push failed.' });
  }
});

app.get('/api/unsubscribe', (req: Request, res: Response) => {
  const token = String(req.query.token || '');
  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    res
      .status(400)
      .type('html')
      .send(
        '<!doctype html><html><body style="font-family:sans-serif;padding:40px;color:#0f172a"><h2>Invalid or expired unsubscribe link</h2><p>Please reply STOP to be removed manually.</p></body></html>',
      );
    return;
  }
  applyUnsubscribeToWorkspaceFile(verified.userId, verified.email);
  res
    .status(200)
    .type('html')
    .send(
      `<!doctype html><html><body style="font-family:sans-serif;padding:40px;max-width:520px;margin:0 auto;color:#0f172a"><h2>You are unsubscribed</h2><p><strong>${escapeHtml(verified.email)}</strong> has been permanently added to the Do-Not-Contact list and all future follow-ups have been stopped.</p></body></html>`,
    );
});

app.post('/api/unsubscribe', (req: Request, res: Response) => {
  const token = String(req.query.token || req.body?.token || '');
  const verified = verifyUnsubscribeToken(token);
  if (!verified) {
    res.status(400).json({ error: 'Invalid unsubscribe token.' });
    return;
  }
  applyUnsubscribeToWorkspaceFile(verified.userId, verified.email);
  res.json({ ok: true, email: verified.email });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    // HMR is disabled in this environment; serve a WebSocket-free /@vite/client shim
    // so CSS injection and React runtime helpers work without opening an HMR socket.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
  }
  sheetsMap.delete(id);
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export class ErrorOverlay {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found' });
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DMail server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
