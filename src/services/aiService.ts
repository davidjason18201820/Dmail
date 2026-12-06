import {
  AiRoutingSettings,
  Contact,
  DomainDeliverabilityReport,
  PersonalKeyMode,
  PersonalKeysStatusResponse,
  ProviderTokenStatus,
  ReplyCategory,
  SalesTechnique,
  SpamAnalysisResult,
  UserProfile,
} from '../types/outreach';
import { authFetch } from './sessionAuth';

export interface HealthStatus {
  ok: boolean;
  geminiConfigured: boolean;
  groqConfigured: boolean;
  opencodeConfigured: boolean;
  ollamaConfigured: boolean;
  ollamaBaseUrl?: string;
  openRouterConfigured: boolean;
  liveOpenRouterModels: string[];
  liveOpenCodeModels?: string[];
  liveOllamaModels?: string[];
  openRouterLastSyncAt: string | null;
  activeCooldowns: Array<{ key: string; remainingSec: number; reason: string }>;
  providerTokenStatuses?: ProviderTokenStatus[];
  smtpReady?: boolean;
  timestamp: string;
}

export interface VariationResponse {
  subject: string;
  body: string;
  changesSummary: string;
}

export interface ClassifyReplyResponse {
  category: ReplyCategory;
  confidence: number;
  reason: string;
  isUnsubscribeOrOptOut: boolean;
  suggestedReply: string;
}

export interface EmailValidationResponse {
  email: string;
  validSyntax: boolean;
  hasMxRecords: boolean;
  mxProvider: string;
  mxHosts: string[];
  hasSpf: boolean;
  isDisposable: boolean;
  isRoleBased: boolean;
  status: 'valid' | 'risky_role' | 'disposable' | 'no_mx' | 'invalid_syntax';
  score: number;
  reason: string;
}

export interface DiscoveredLeadItem {
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  website: string;
  custom_1: string;
  offer?: string;
  offerSubject?: string;
  lead_source: string;
  industry: string;
  location: string;
  enriched_data: Record<string, string>;
  validation: EmailValidationResponse;
}

export interface DiscoverLeadsResponse {
  leads: DiscoveredLeadItem[];
  sourcesQueried: string[];
  companiesScanned: number;
}

export interface LeadDiscoveryJobSnapshot {
  id: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  targetLimit: number;
  companiesScanned: number;
  sourcesQueried: string[];
  totalFound: number;
  newLeads: DiscoveredLeadItem[];
  nextCursor: number;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export type LeadDiscoverySource =
  | 'auto'
  | 'overpass_bulk'
  | 'nominatim_osm'
  | 'github_orgs'
  | 'gemini_search';

export interface AgentAction {
  type:
    | 'research_sales_techniques'
    | 'queue_custom_emails'
    | 'generate_leads'
    | 'generate_offers'
    | 'enrich_leads'
    | 'segment_leads'
    | 'validate_contacts'
    | 'create_campaign'
    | 'pause_campaign'
    | 'resume_campaign'
    | 'delete_campaign'
    | 'pause_queue'
    | 'resume_queue'
    | 'sync_inbox'
    | 'reply_inbox_thread'
    | 'add_dnc'
    | 'update_settings';
  params: Record<string, unknown>;
}

export interface AgentCommandResponse {
  reply: string;
  actions: AgentAction[];
  providerUsed: string;
  modelUsed: string;
  tokensUsed?: number;
  failoverAttempts: Array<{ model: string; error: string }>;
}

async function postJson<T>(url: string, payload: unknown): Promise<T> {
  const res = await authFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed with status ${res.status}`);
  }
  return data as T;
}

export async function fetchApiHealth(force = false): Promise<HealthStatus> {
  const res = await authFetch(force ? '/api/health?refresh=1' : '/api/health');
  if (!res.ok) {
    throw new Error('Unable to reach backend health endpoint');
  }
  return res.json();
}

export async function fetchTokenLimits(): Promise<{
  providers: ProviderTokenStatus[];
  activeCooldowns: Array<{ key: string; remainingSec: number; reason: string }>;
}> {
  const res = await authFetch('/api/ai/limits');
  if (!res.ok) {
    throw new Error('Unable to fetch provider token limits');
  }
  return res.json();
}

export async function discoverProviderModelsApi(ollamaBaseUrl?: string): Promise<{
  ok: boolean;
  ollamaBaseUrl: string;
  liveOpenCodeModels: string[];
  liveOllamaModels: string[];
}> {
  return postJson('/api/ai/discover-models', { ollamaBaseUrl });
}

export async function generateEmailVariation(params: {
  subject: string;
  body: string;
  contact: Pick<Contact, 'first_name' | 'company' | 'website' | 'custom_1'> & { offer?: string };
  variationIndex: number;
  routing?: AiRoutingSettings;
}): Promise<VariationResponse> {
  return postJson<VariationResponse>('/api/ai/variation', params);
}

export async function analyzeDraftSpam(params: {
  subject: string;
  body: string;
  routing?: AiRoutingSettings;
}): Promise<SpamAnalysisResult> {
  return postJson<SpamAnalysisResult>('/api/ai/analyze-spam', params);
}

export async function classifyIncomingReply(params: {
  fromName: string;
  fromEmail: string;
  company: string;
  originalSubject: string;
  replyText: string;
  routing?: AiRoutingSettings;
}): Promise<ClassifyReplyResponse> {
  return postJson<ClassifyReplyResponse>('/api/ai/classify-reply', params);
}

export async function draftSmartReply(params: {
  fromName: string;
  company: string;
  replyText: string;
  category: ReplyCategory;
  toneInstruction?: string;
  closingTechnique?: string;
  routing?: AiRoutingSettings;
}): Promise<{ draft: string; providerUsed: string; modelUsed: string }> {
  return postJson<{ draft: string; providerUsed: string; modelUsed: string }>('/api/ai/draft-reply', params);
}

export async function fetchSalesPlaybookApi(): Promise<{ techniques: SalesTechnique[] }> {
  const res = await authFetch('/api/ai/sales-training');
  if (!res.ok) {
    throw new Error('Unable to load sales playbook');
  }
  return res.json();
}

export async function researchSalesTechniquesApi(params: {
  topic?: string;
  routing?: AiRoutingSettings;
}): Promise<{
  addedCount: number;
  updatedCount: number;
  researchedTechniques: SalesTechnique[];
  allTechniques: SalesTechnique[];
  sourceUrls: Array<{ title: string; uri: string }>;
  researchSummary: string;
  providerUsed: string;
  modelUsed: string;
}> {
  return postJson('/api/ai/sales-training/research', params);
}

export async function toggleSalesTechniqueApi(
  id: string,
  enabled: boolean,
): Promise<{ techniques: SalesTechnique[] }> {
  const res = await authFetch(`/api/ai/sales-training/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Failed to update technique');
  return data;
}

export async function deleteSalesTechniqueApi(id: string): Promise<{ techniques: SalesTechnique[] }> {
  const res = await authFetch(`/api/ai/sales-training/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Failed to delete technique');
  return data;
}

export async function generateLeadOffersApi(params: {
  leads: Array<{
    email: string;
    first_name?: string;
    company: string;
    website?: string;
    industry?: string;
    location?: string;
    custom_1?: string;
  }>;
  offerContext: string;
  routing?: AiRoutingSettings;
}): Promise<{
  offers: Array<{ email: string; offerSubject: string; offer: string }>;
  providerUsed: string;
  modelUsed: string;
}> {
  return postJson('/api/ai/generate-offers', params);
}

export async function sendAgentCommand(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  workspaceSummary: Record<string, unknown>;
  routing?: AiRoutingSettings;
}): Promise<AgentCommandResponse> {
  return postJson<AgentCommandResponse>('/api/ai/agent', params);
}

export async function discoverLeadsApi(params: {
  query: string;
  industry: string;
  location: string;
  limit?: number;
  source?: LeadDiscoverySource;
  routing?: AiRoutingSettings;
}): Promise<DiscoverLeadsResponse> {
  return postJson<DiscoverLeadsResponse>('/api/leads/discover', params);
}

export async function startLeadDiscoveryJobApi(params: {
  query: string;
  industry: string;
  location: string;
  limit: number;
  source?: LeadDiscoverySource;
  generateOffers?: boolean;
  offerContext?: string;
  routing?: AiRoutingSettings;
}): Promise<{ id: string; status: string; targetLimit: number }> {
  return postJson('/api/leads/jobs', params);
}

export async function pollLeadDiscoveryJobApi(
  jobId: string,
  since: number,
): Promise<LeadDiscoveryJobSnapshot> {
  const res = await authFetch(`/api/leads/jobs/${encodeURIComponent(jobId)}?since=${since}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to poll lead discovery job');
  }
  return data as LeadDiscoveryJobSnapshot;
}

export async function cancelLeadDiscoveryJobApi(jobId: string): Promise<void> {
  await authFetch(`/api/leads/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
}

export async function validateSingleEmailApi(email: string): Promise<EmailValidationResponse> {
  return postJson<EmailValidationResponse>('/api/leads/validate-email', { email });
}

export async function validateBatchEmailsApi(emails: string[]): Promise<{ results: EmailValidationResponse[] }> {
  return postJson<{ results: EmailValidationResponse[] }>('/api/leads/validate-batch', { emails });
}

export async function enrichLeadWebsitesApi(params: {
  leads: Array<{
    id: string;
    email: string;
    company: string;
    website?: string;
    industry?: string;
    location?: string;
  }>;
  routing?: AiRoutingSettings;
}): Promise<{
  enrichments: Array<{
    id: string;
    email: string;
    companySummary: string;
    techStack: string;
    painPoints: string;
    decisionMakerHint: string;
    customHook: string;
  }>;
  providerUsed: string;
  modelUsed: string;
}> {
  return postJson('/api/leads/enrich', params);
}

// Multi-User Workspace Auth & Personal API Key Vault Endpoints
export async function registerUserApi(params: {
  email: string;
  password: string;
  name?: string;
  cloneDefaultWorkspace?: boolean;
}): Promise<{ user: UserProfile; token: string }> {
  return postJson('/api/auth/register', params);
}

export async function loginUserApi(params: {
  email: string;
  password: string;
}): Promise<{ user: UserProfile; token: string }> {
  return postJson('/api/auth/login', params);
}

export async function logoutUserApi(): Promise<void> {
  await authFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
}

export async function fetchPersonalKeysStatusApi(): Promise<PersonalKeysStatusResponse> {
  const res = await authFetch('/api/user/keys');
  if (!res.ok) throw new Error('Unable to load personal API key status');
  return res.json();
}

export async function savePersonalKeysApi(params: {
  keyMode?: PersonalKeyMode;
  geminiApiKey?: string | null;
  groqApiKey?: string | null;
  opencodeApiKey?: string | null;
  ollamaApiKey?: string | null;
  ollamaBaseUrl?: string | null;
  openrouterApiKey?: string | null;
}): Promise<{ keys: PersonalKeysStatusResponse; health: HealthStatus }> {
  const res = await authFetch('/api/user/keys', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Failed to save personal API keys');
  return data;
}

// Deliverability Shield, Warmup & Webhooks
export async function checkDomainDeliverabilityApi(
  domain: string,
  selectors?: string[],
): Promise<DomainDeliverabilityReport> {
  return postJson<DomainDeliverabilityReport>('/api/deliverability/check', { domain, selectors });
}

export async function runWarmupCycleApi(params: {
  accounts: Array<{ id: string; email: string; displayName: string }>;
  routing?: AiRoutingSettings;
}): Promise<{
  logs: Array<{
    id: string;
    timestamp: string;
    fromEmail: string;
    toEmail: string;
    subject: string;
    status: 'sent' | 'failed';
    detail: string;
    fromAccountId: string;
  }>;
}> {
  return postJson('/api/warmup/run', params);
}

export async function pushCrmWebhookApi(params: {
  url: string;
  event: string;
  payload: Record<string, unknown>;
}): Promise<{ status: number; ok: boolean; responseSnippet: string }> {
  return postJson('/api/webhooks/push', params);
}
