import dns from 'dns/promises';
import net from 'net';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

export type SmtpProviderType = 'gmail_app_password' | 'custom_smtp';

export interface SmtpAccountSecret {
  accountId: string;
  email: string;
  displayName: string;
  provider: SmtpProviderType;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  username: string;
  password: string;
  connectedAt: string;
}

export interface SmtpFetchedMessage {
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

export class SmtpServiceError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// Held strictly in server RAM; never persisted to plaintext files or returned to browser clients.
const smtpSecrets = new Map<string, SmtpAccountSecret>();

const ALLOWED_SMTP_PORTS = new Set([465, 587, 2525]);
const ALLOWED_IMAP_PORTS = new Set([993, 143]);

function isPrivateOrBlockedIp(ip: string): boolean {
  let target = ip.trim().toLowerCase();
  if (target.startsWith('::ffff:')) {
    target = target.slice(7);
  }

  if (net.isIPv4(target)) {
    const parts = target.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(target)) {
    if (target === '::' || target === '::1') return true;
    if (target.startsWith('fe80:') || target.startsWith('fc') || target.startsWith('fd')) return true;
    return false;
  }

  return true;
}

export async function validatePublicMailHost(rawHost: string, label: string): Promise<string> {
  const host = String(rawHost || '').trim().toLowerCase();
  if (!host || host.length > 253) {
    throw new SmtpServiceError(`${label} hostname is required.`, 400);
  }
  if (net.isIP(host) !== 0) {
    throw new SmtpServiceError(`${label} must be a public domain name (raw IP addresses are not allowed).`, 400);
  }
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    !host.includes('.')
  ) {
    throw new SmtpServiceError(`${label} must be a valid public mail server domain.`, 400);
  }
  if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    throw new SmtpServiceError(`Invalid ${label} hostname format.`, 400);
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new SmtpServiceError(`Could not resolve DNS for ${label} host "${host}".`, 400);
  }

  if (!addresses || addresses.length === 0) {
    throw new SmtpServiceError(`No DNS records found for ${label} host "${host}".`, 400);
  }

  for (const addr of addresses) {
    if (isPrivateOrBlockedIp(addr.address)) {
      throw new SmtpServiceError(`${label} resolves to a blocked private or local network address.`, 400);
    }
  }

  return host;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function getActiveSmtpAccountIds(): string[] {
  return Array.from(smtpSecrets.keys());
}

export function deleteSmtpCredentials(accountId: string): boolean {
  return smtpSecrets.delete(accountId);
}

export async function verifyAndSaveSmtpAccount(params: {
  accountId?: string;
  email: string;
  displayName?: string;
  password: string;
  provider?: SmtpProviderType;
  smtpHost?: string;
  smtpPort?: number;
  imapHost?: string;
  imapPort?: number;
}): Promise<{
  accountId: string;
  email: string;
  displayName: string;
  provider: SmtpProviderType;
  smtpHost: string;
  smtpPort: number;
  imapHost?: string;
  imapPort?: number;
  imapVerified: boolean;
}> {
  const email = String(params.email || '').trim().toLowerCase();
  if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) {
    throw new SmtpServiceError('Enter a valid sender email address.', 400);
  }

  const rawPassword = String(params.password || '');
  if (!rawPassword.trim()) {
    throw new SmtpServiceError('App Password or SMTP password is required.', 400);
  }

  const rawSmtpHost = String(params.smtpHost || 'smtp.gmail.com').trim().toLowerCase();
  const smtpHost = await validatePublicMailHost(rawSmtpHost, 'SMTP');
  const smtpPort = Number(params.smtpPort) || 465;
  if (!ALLOWED_SMTP_PORTS.has(smtpPort)) {
    throw new SmtpServiceError('SMTP port must be 465, 587, or 2525.', 400);
  }

  const provider: SmtpProviderType =
    params.provider ?? (smtpHost === 'smtp.gmail.com' ? 'gmail_app_password' : 'custom_smtp');

  // Google presents 16-char App Passwords with spaces (e.g. "abcd efgh ijkl mnop")
  const normalizedPassword =
    provider === 'gmail_app_password' || smtpHost === 'smtp.gmail.com'
      ? rawPassword.replace(/\s+/g, '')
      : rawPassword;

  let imapHost: string | undefined;
  let imapPort: number | undefined;
  if (params.imapHost && String(params.imapHost).trim()) {
    imapHost = await validatePublicMailHost(String(params.imapHost), 'IMAP');
    imapPort = Number(params.imapPort) || 993;
    if (!ALLOWED_IMAP_PORTS.has(imapPort)) {
      throw new SmtpServiceError('IMAP port must be 993 or 143.', 400);
    }
  } else if (smtpHost === 'smtp.gmail.com') {
    imapHost = await validatePublicMailHost('imap.gmail.com', 'IMAP');
    imapPort = 993;
  }

  const smtpSecure = smtpPort === 465;
  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpSecure,
    auth: {
      user: email,
      pass: normalizedPassword,
    },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 15000,
  });

  try {
    await transporter.verify();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'SMTP verification failed.';
    if (/invalid login|auth|535|credentials|username and password/i.test(msg)) {
      throw new SmtpServiceError(
        smtpHost === 'smtp.gmail.com'
          ? 'Gmail rejected the login. Make sure 2-Step Verification is enabled and use a 16-character Google App Password (not your regular Gmail password).'
          : `SMTP authentication failed: ${msg}`,
        401,
      );
    }
    throw new SmtpServiceError(`SMTP connection error: ${msg}`, 400);
  }

  let imapVerified = false;
  if (imapHost && imapPort) {
    const client = new ImapFlow({
      host: imapHost,
      port: imapPort,
      secure: imapPort === 993,
      auth: {
        user: email,
        pass: normalizedPassword,
      },
      logger: false,
    });
    try {
      await client.connect();
      imapVerified = true;
      await client.logout();
    } catch (err: unknown) {
      try {
        client.close();
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : 'IMAP verification failed.';
      throw new SmtpServiceError(
        `SMTP verified, but IMAP inbox sync login failed (${imapHost}:${imapPort}): ${msg}. Ensure IMAP is enabled or clear IMAP host to connect send-only.`,
        401,
      );
    }
  }

  const accountId =
    params.accountId?.trim() ||
    `smtp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const displayName = String(params.displayName || '').trim() || email.split('@')[0] || 'Sender';

  smtpSecrets.set(accountId, {
    accountId,
    email,
    displayName,
    provider,
    smtpHost,
    smtpPort,
    smtpSecure,
    imapHost,
    imapPort,
    imapSecure: imapPort === 993,
    username: email,
    password: normalizedPassword,
    connectedAt: new Date().toISOString(),
  });

  return {
    accountId,
    email,
    displayName,
    provider,
    smtpHost,
    smtpPort,
    imapHost,
    imapPort,
    imapVerified,
  };
}

export async function sendViaSmtpAccount(params: {
  accountId: string;
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
  listUnsubscribeUrl?: string;
}): Promise<{ id: string; threadId: string }> {
  const secret = smtpSecrets.get(params.accountId);
  if (!secret) {
    throw new SmtpServiceError(
      'SMTP credentials missing or expired after server restart. Re-enter App Password in Sender Accounts.',
      401,
    );
  }

  const safeTo = sanitizeHeaderValue(params.to);
  if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(safeTo)) {
    throw new SmtpServiceError('Invalid recipient email address.', 400);
  }

  const safeSubject = sanitizeHeaderValue(params.subject);
  const safeFromName = sanitizeHeaderValue(secret.displayName);
  const safeReplyTo = params.inReplyTo ? sanitizeHeaderValue(params.inReplyTo) : undefined;
  const safeUnsubUrl =
    params.listUnsubscribeUrl && /^https?:\/\//i.test(params.listUnsubscribeUrl)
      ? sanitizeHeaderValue(params.listUnsubscribeUrl)
      : undefined;

  const transporter = nodemailer.createTransport({
    host: secret.smtpHost,
    port: secret.smtpPort,
    secure: secret.smtpSecure,
    auth: {
      user: secret.username,
      pass: secret.password,
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });

  try {
    const info = await transporter.sendMail({
      from: safeFromName ? `"${safeFromName.replace(/"/g, '')}" <${secret.email}>` : secret.email,
      to: safeTo,
      subject: safeSubject,
      text: String(params.body),
      ...(safeUnsubUrl
        ? {
            headers: {
              'List-Unsubscribe': `<${safeUnsubUrl}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          }
        : {}),
      ...(safeReplyTo
        ? {
            inReplyTo: safeReplyTo,
            references: safeReplyTo,
          }
        : {}),
    });

    const msgId = String(info.messageId || `smtp_${Date.now()}`);
    return {
      id: msgId,
      threadId: params.threadId || msgId,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'SMTP delivery failed.';
    if (/auth|535|credentials|invalid login/i.test(msg)) {
      smtpSecrets.delete(params.accountId);
      throw new SmtpServiceError(`SMTP authentication failed: ${msg}`, 401);
    }
    throw new SmtpServiceError(msg, 502);
  }
}

export async function fetchInboxMessagesViaImap(
  accountId: string,
  maxResults = 15,
): Promise<SmtpFetchedMessage[]> {
  const secret = smtpSecrets.get(accountId);
  if (!secret) {
    throw new SmtpServiceError(
      'SMTP/IMAP session missing or expired. Re-enter App Password in Sender Accounts.',
      401,
    );
  }

  if (!secret.imapHost || !secret.imapPort) {
    return [];
  }

  const client = new ImapFlow({
    host: secret.imapHost,
    port: secret.imapPort,
    secure: secret.imapSecure ?? secret.imapPort === 993,
    auth: {
      user: secret.username,
      pass: secret.password,
    },
    logger: false,
  });

  const inboxMessages: SmtpFetchedMessage[] = [];
  const sentMessages: SmtpFetchedMessage[] = [];
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const total = client.mailbox && typeof client.mailbox === 'object' ? client.mailbox.exists || 0 : 0;
      if (total > 0) {
        const startSeq = Math.max(1, total - Math.min(25, Math.max(1, maxResults)) + 1);
        const range = `${startSeq}:${total}`;

        for await (const msg of client.fetch(range, {
          uid: true,
          flags: true,
          envelope: true,
          source: true,
          internalDate: true,
        })) {
          try {
            const parsed = msg.source ? await simpleParser(msg.source) : null;
            const fromObj = parsed?.from?.value?.[0] ?? msg.envelope?.from?.[0];
            const fromEmail = String(fromObj?.address || '').trim().toLowerCase();
            if (!fromEmail || fromEmail === secret.email.toLowerCase()) {
              continue;
            }

            const rawSubject = String(parsed?.subject || msg.envelope?.subject || '(No Subject)').trim();
            if (rawSubject.includes('[DMail-Warmup]')) {
              continue;
            }
            const fromName = String(fromObj?.name || fromEmail.split('@')[0] || 'Prospect').trim();
            const subject = rawSubject;
            const textBody = String(parsed?.text || '').trim() ||
              (typeof parsed?.html === 'string'
                ? parsed.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
                : '');
            const messageIdHeader = String(parsed?.messageId || msg.envelope?.messageId || '');
            const inReplyTo = parsed?.inReplyTo ? String(parsed.inReplyTo) : '';
            const refs = Array.isArray(parsed?.references)
              ? parsed.references[0]
              : typeof parsed?.references === 'string'
                ? parsed.references.split(/\s+/)[0]
                : '';
            const threadId = String(refs || inReplyTo || messageIdHeader || `imap_${msg.uid}`);
            const unread = !(msg.flags && msg.flags.has('\\Seen'));
            const dateIso = parsed?.date
              ? parsed.date.toISOString()
              : msg.internalDate
                ? new Date(msg.internalDate).toISOString()
                : new Date().toISOString();

            inboxMessages.push({
              id: `imap_${accountId}_${msg.uid}`,
              threadId,
              folder: 'inbox',
              fromName,
              fromEmail,
              subject,
              date: dateIso,
              messageIdHeader,
              snippet: textBody.slice(0, 160),
              body: textBody || subject,
              unread,
            });
          } catch {
            // Skip malformed single MIME message rather than aborting entire inbox sync
          }
        }
      }
    } finally {
      lock.release();
    }

    // Best-effort sync of Sent folder so externally sent emails also show under Inbox -> Sent
    try {
      const boxes = await client.list();
      const sentBox =
        boxes.find((b) => b.specialUse === '\\Sent') ??
        boxes.find((b) => /^(sent|sent items|sent messages|\[gmail\]\/sent mail)$/i.test(b.path || b.name || ''));

      if (sentBox?.path) {
        const sentLock = await client.getMailboxLock(sentBox.path);
        try {
          const totalSent = client.mailbox && typeof client.mailbox === 'object' ? client.mailbox.exists || 0 : 0;
          if (totalSent > 0) {
            const startSeq = Math.max(1, totalSent - Math.min(25, Math.max(1, maxResults)) + 1);
            const range = `${startSeq}:${totalSent}`;

            for await (const msg of client.fetch(range, {
              uid: true,
              envelope: true,
              source: true,
              internalDate: true,
            })) {
              try {
                const parsed = msg.source ? await simpleParser(msg.source) : null;
                const toVal = parsed?.to;
                const toFirst = Array.isArray(toVal) ? toVal[0]?.value?.[0] : toVal?.value?.[0];
                const toObj = toFirst ?? msg.envelope?.to?.[0];
                const toEmail = String(toObj?.address || '').trim().toLowerCase();
                if (!toEmail) continue;

                const toName = String(toObj?.name || toEmail.split('@')[0] || 'Recipient').trim();
                const subject = String(parsed?.subject || msg.envelope?.subject || '(No Subject)').trim();
                const textBody = String(parsed?.text || '').trim() ||
                  (typeof parsed?.html === 'string'
                    ? parsed.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
                    : '');
                const messageIdHeader = String(parsed?.messageId || msg.envelope?.messageId || '');
                const inReplyTo = parsed?.inReplyTo ? String(parsed.inReplyTo) : '';
                const refs = Array.isArray(parsed?.references)
                  ? parsed.references[0]
                  : typeof parsed?.references === 'string'
                    ? parsed.references.split(/\s+/)[0]
                    : '';
                const threadId = String(refs || inReplyTo || messageIdHeader || `imap_sent_${msg.uid}`);
                const dateIso = parsed?.date
                  ? parsed.date.toISOString()
                  : msg.internalDate
                    ? new Date(msg.internalDate).toISOString()
                    : new Date().toISOString();

                sentMessages.push({
                  id: `imap_sent_${accountId}_${msg.uid}`,
                  threadId,
                  folder: 'sent',
                  fromName: secret.displayName,
                  fromEmail: secret.email,
                  toName,
                  toEmail,
                  subject,
                  date: dateIso,
                  messageIdHeader,
                  snippet: textBody.slice(0, 160),
                  body: textBody || subject,
                  unread: false,
                });
              } catch {
                // Skip malformed single MIME sent message
              }
            }
          }
        } finally {
          sentLock.release();
        }
      }
    } catch {
      // Sent folder unavailable or restricted — keep INBOX messages intact
    }

    await client.logout();
  } catch (err: unknown) {
    try {
      client.close();
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : 'IMAP sync failed.';
    if (/auth|credentials|535|authenticationfailed/i.test(msg)) {
      throw new SmtpServiceError(`IMAP authentication failed: ${msg}`, 401);
    }
    throw new SmtpServiceError(msg, 502);
  }

  return [
    ...inboxMessages.reverse().slice(0, maxResults),
    ...sentMessages.reverse().slice(0, maxResults),
  ];
}
