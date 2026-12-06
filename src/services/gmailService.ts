// Universal Email Transport (App Password / Custom SMTP + IMAP) adapter.
// Passwords and credentials are verified and held strictly in server RAM.
import { authFetch } from './sessionAuth';

const activeSmtpAccounts = new Map<string, 'gmail_app_password' | 'custom_smtp'>();

export function markSmtpAccountActive(
  accountId: string,
  provider: 'gmail_app_password' | 'custom_smtp' = 'gmail_app_password',
): void {
  activeSmtpAccounts.set(accountId, provider);
}

export function hasAccountAccessToken(accountId: string): boolean {
  return activeSmtpAccounts.has(accountId);
}

export function clearAccountAccessToken(accountId: string): void {
  const hadSmtp = activeSmtpAccounts.delete(accountId);
  if (hadSmtp || accountId.startsWith('smtp_') || accountId.startsWith('acc_')) {
    void authFetch(`/api/smtp/credentials/${encodeURIComponent(accountId)}`, { method: 'DELETE' }).catch(() => {});
  }
}

export async function syncSmtpStatusFromServer(
  accounts: Array<{ id: string; provider: string }>,
): Promise<void> {
  try {
    const res = await authFetch('/api/smtp/status');
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    const activeIds = new Set<string>(Array.isArray(data?.activeAccountIds) ? data.activeAccountIds : []);
    for (const acc of accounts) {
      if (acc.provider === 'gmail_app_password' || acc.provider === 'custom_smtp') {
        if (activeIds.has(acc.id)) {
          activeSmtpAccounts.set(acc.id, acc.provider);
        } else {
          activeSmtpAccounts.delete(acc.id);
        }
      } else {
        activeSmtpAccounts.delete(acc.id);
      }
    }
  } catch {
    // ignore transient sync error
  }
}

export async function connectSmtpAccountApi(params: {
  accountId?: string;
  email: string;
  displayName?: string;
  password: string;
  provider?: 'gmail_app_password' | 'custom_smtp';
  smtpHost?: string;
  smtpPort?: number;
  imapHost?: string;
  imapPort?: number;
}): Promise<{
  accountId: string;
  email: string;
  displayName: string;
  provider: 'gmail_app_password' | 'custom_smtp';
  smtpHost: string;
  smtpPort: number;
  imapHost?: string;
  imapPort?: number;
  imapVerified: boolean;
}> {
  const res = await authFetch('/api/smtp/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GmailApiError(data?.error || `Failed to verify SMTP/IMAP credentials (${res.status}).`, res.status);
  }
  markSmtpAccountActive(data.accountId, data.provider);
  return data;
}

export class GmailApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function sendViaGmailApi(params: {
  accountId: string;
  from: string;
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
  includeUnsubscribe?: boolean;
  unsubscribeLabel?: string;
}): Promise<{ id: string; threadId: string }> {
  if (!activeSmtpAccounts.has(params.accountId)) {
    throw new GmailApiError('Sender credentials missing or expired. Reconnect via App Password / SMTP.', 401);
  }

  const res = await authFetch('/api/smtp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountId: params.accountId,
      to: params.to,
      subject: params.subject,
      body: params.body,
      threadId: params.threadId,
      inReplyTo: params.inReplyTo,
      includeUnsubscribe: params.includeUnsubscribe,
      unsubscribeLabel: params.unsubscribeLabel,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GmailApiError(data?.error || `SMTP delivery failed (${res.status})`, res.status);
  }
  return data;
}

export interface FetchedGmailMessage {
  id: string;
  threadId: string;
  folder?: 'inbox' | 'sent';
  fromName: string;
  fromEmail: string;
  toName?: string;
  toEmail?: string;
  subject: string;
  date: string;
  messageIdHeader: string;
  snippet: string;
  body: string;
  unread: boolean;
}

export async function fetchInboxMessagesFromGmail(
  accountId: string,
  maxResults = 15,
): Promise<FetchedGmailMessage[]> {
  if (!activeSmtpAccounts.has(accountId)) {
    throw new GmailApiError('Sender credentials missing or expired. Reconnect via App Password / SMTP.', 401);
  }

  const res = await authFetch(
    `/api/smtp/messages?accountId=${encodeURIComponent(accountId)}&maxResults=${maxResults}`,
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new GmailApiError(data?.error || `Failed to sync IMAP inbox messages (${res.status})`, res.status);
  }
  return Array.isArray(data.messages) ? data.messages : [];
}
