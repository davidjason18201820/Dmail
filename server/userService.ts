import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type PersonalKeyMode =
  | 'personal_with_server_fallback'
  | 'personal_only'
  | 'server_only';

export type PersonalKeyProvider =
  | 'gemini'
  | 'groq'
  | 'opencode'
  | 'ollama'
  | 'openrouter';

export interface StoredUserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
}

export interface StoredPersonalApiKeys {
  keyMode: PersonalKeyMode;
  geminiApiKey?: string;
  groqApiKey?: string;
  opencodeApiKey?: string;
  ollamaApiKey?: string;
  ollamaBaseUrl?: string;
  openrouterApiKey?: string;
  updatedAt?: string;
}

export interface PublicUserProfile {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const USERS_DIR = path.resolve(DATA_DIR, 'users');
const WORKSPACES_DIR = path.resolve(DATA_DIR, 'workspaces');
const USERS_INDEX_FILE = path.resolve(DATA_DIR, 'users.json');
const DEFAULT_WORKSPACE_FILE = path.resolve(DATA_DIR, 'workspace.json');

// Session & unsubscribe HMAC keys live in process.env or randomBytes in-memory fallback (never hardcoded literals)
const UNSUBSCRIBE_SECRET =
  process.env.DMAIL_UNSUBSCRIBE_SECRET && process.env.DMAIL_UNSUBSCRIBE_SECRET.trim()
    ? process.env.DMAIL_UNSUBSCRIBE_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const activeSessions = new Map<string, { userId: string; expiresAt: number }>();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function ensureDirs() {
  for (const dir of [DATA_DIR, USERS_DIR, WORKSPACES_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function isValidSafeId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,80}$/.test(id);
}

function safeResolveInDir(baseDir: string, filename: string): string {
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

function readUsersList(): StoredUserRecord[] {
  ensureDirs();
  if (!fs.existsSync(USERS_INDEX_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(USERS_INDEX_FILE, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUsersList(users: StoredUserRecord[]) {
  ensureDirs();
  const tmp = `${USERS_INDEX_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2), 'utf-8');
  fs.renameSync(tmp, USERS_INDEX_FILE);
}

function hashPassword(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

export function registerUser(params: {
  email: string;
  password: string;
  name?: string;
  cloneDefaultWorkspace?: boolean;
}): { user: PublicUserProfile; token: string } {
  const email = String(params.email || '').trim().toLowerCase();
  const password = String(params.password || '');
  const name = String(params.name || '').trim() || email.split('@')[0] || 'User';

  if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  if (password.length < 6 || password.length > 128) {
    throw new Error('Password must be between 6 and 128 characters.');
  }

  const users = readUsersList();
  if (users.some((u) => u.email.toLowerCase() === email)) {
    throw new Error('An account with this email already exists. Sign in instead.');
  }

  const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(password, salt);
  const record: StoredUserRecord = {
    id: userId,
    email,
    name: name.slice(0, 80),
    passwordHash,
    salt,
    createdAt: new Date().toISOString(),
  };

  users.push(record);
  writeUsersList(users);

  // Optionally carry over existing default workspace data when creating first personal profile
  if (params.cloneDefaultWorkspace && fs.existsSync(DEFAULT_WORKSPACE_FILE)) {
    try {
      const targetWs = getWorkspaceFilePath(userId);
      if (!fs.existsSync(targetWs)) {
        fs.copyFileSync(DEFAULT_WORKSPACE_FILE, targetWs);
      }
    } catch {
      // ignore non-fatal workspace clone error
    }
  }

  const token = createSessionToken(userId);
  return {
    user: { id: record.id, email: record.email, name: record.name, createdAt: record.createdAt },
    token,
  };
}

export function loginUser(params: {
  email: string;
  password: string;
}): { user: PublicUserProfile; token: string } {
  const email = String(params.email || '').trim().toLowerCase();
  const password = String(params.password || '');
  if (!email || !password) {
    throw new Error('Email and password are required.');
  }

  const users = readUsersList();
  const found = users.find((u) => u.email.toLowerCase() === email);
  if (!found) {
    throw new Error('Invalid email or password.');
  }

  const expectedBuf = Buffer.from(found.passwordHash, 'hex');
  const actualBuf = Buffer.from(hashPassword(password, found.salt), 'hex');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw new Error('Invalid email or password.');
  }

  const token = createSessionToken(found.id);
  return {
    user: { id: found.id, email: found.email, name: found.name, createdAt: found.createdAt },
    token,
  };
}

function createSessionToken(userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, { userId, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

export function revokeSessionToken(token: string) {
  activeSessions.delete(token);
}

export function resolveSessionUser(authHeader?: string): PublicUserProfile | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+([a-f0-9]{32,128})$/i);
  if (!match) return null;
  const token = match[1];
  const session = activeSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return null;
  }
  const users = readUsersList();
  const found = users.find((u) => u.id === session.userId);
  if (!found) return null;
  return { id: found.id, email: found.email, name: found.name, createdAt: found.createdAt };
}

export function getWorkspaceFilePath(userId?: string | null): string {
  ensureDirs();
  if (!userId || userId === 'default') {
    return DEFAULT_WORKSPACE_FILE;
  }
  if (!isValidSafeId(userId)) {
    throw new Error('Invalid user workspace identifier.');
  }
  return safeResolveInDir(WORKSPACES_DIR, `${userId}.json`);
}

function getPersonalKeysFilePath(userId: string): string {
  ensureDirs();
  const safeId = userId === 'default' ? 'default' : userId;
  if (!isValidSafeId(safeId)) {
    throw new Error('Invalid user identifier.');
  }
  return safeResolveInDir(USERS_DIR, `${safeId}.keys.json`);
}

export function loadPersonalApiKeys(userId?: string | null): StoredPersonalApiKeys {
  const effectiveId = userId && isValidSafeId(userId) ? userId : 'default';
  const filePath = getPersonalKeysFilePath(effectiveId);
  if (!fs.existsSync(filePath)) {
    return { keyMode: 'personal_with_server_fallback' };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<StoredPersonalApiKeys>;
    const validMode: PersonalKeyMode =
      parsed.keyMode === 'personal_only' ||
      parsed.keyMode === 'server_only' ||
      parsed.keyMode === 'personal_with_server_fallback'
        ? parsed.keyMode
        : 'personal_with_server_fallback';
    return {
      keyMode: validMode,
      geminiApiKey: typeof parsed.geminiApiKey === 'string' ? parsed.geminiApiKey : undefined,
      groqApiKey: typeof parsed.groqApiKey === 'string' ? parsed.groqApiKey : undefined,
      opencodeApiKey: typeof parsed.opencodeApiKey === 'string' ? parsed.opencodeApiKey : undefined,
      ollamaApiKey: typeof parsed.ollamaApiKey === 'string' ? parsed.ollamaApiKey : undefined,
      ollamaBaseUrl: typeof parsed.ollamaBaseUrl === 'string' ? parsed.ollamaBaseUrl : undefined,
      openrouterApiKey: typeof parsed.openrouterApiKey === 'string' ? parsed.openrouterApiKey : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
    };
  } catch {
    return { keyMode: 'personal_with_server_fallback' };
  }
}

export function savePersonalApiKeys(
  userId: string | null | undefined,
  updates: {
    keyMode?: PersonalKeyMode;
    geminiApiKey?: string | null;
    groqApiKey?: string | null;
    opencodeApiKey?: string | null;
    ollamaApiKey?: string | null;
    ollamaBaseUrl?: string | null;
    openrouterApiKey?: string | null;
  },
): StoredPersonalApiKeys {
  const effectiveId = userId && isValidSafeId(userId) ? userId : 'default';
  const current = loadPersonalApiKeys(effectiveId);

  const applyField = (existing: string | undefined, next: string | null | undefined): string | undefined => {
    if (next === undefined) return existing;
    if (next === null) return undefined;
    const trimmed = String(next).trim();
    return trimmed ? trimmed.slice(0, 300) : undefined;
  };

  const next: StoredPersonalApiKeys = {
    keyMode:
      updates.keyMode === 'personal_only' ||
      updates.keyMode === 'server_only' ||
      updates.keyMode === 'personal_with_server_fallback'
        ? updates.keyMode
        : current.keyMode,
    geminiApiKey: applyField(current.geminiApiKey, updates.geminiApiKey),
    groqApiKey: applyField(current.groqApiKey, updates.groqApiKey),
    opencodeApiKey: applyField(current.opencodeApiKey, updates.opencodeApiKey),
    ollamaApiKey: applyField(current.ollamaApiKey, updates.ollamaApiKey),
    ollamaBaseUrl: applyField(current.ollamaBaseUrl, updates.ollamaBaseUrl),
    openrouterApiKey: applyField(current.openrouterApiKey, updates.openrouterApiKey),
    updatedAt: new Date().toISOString(),
  };

  const filePath = getPersonalKeysFilePath(effectiveId);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  return next;
}

function maskKey(val?: string): string | undefined {
  if (!val || !val.trim()) return undefined;
  const trimmed = val.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function getMaskedPersonalKeysStatus(userId?: string | null) {
  const effectiveId = userId && isValidSafeId(userId) ? userId : 'default';
  const stored = loadPersonalApiKeys(effectiveId);
  return {
    userId: effectiveId,
    keyMode: stored.keyMode,
    ollamaBaseUrl: stored.ollamaBaseUrl || '',
    providers: {
      gemini: { configured: Boolean(stored.geminiApiKey), masked: maskKey(stored.geminiApiKey) },
      groq: { configured: Boolean(stored.groqApiKey), masked: maskKey(stored.groqApiKey) },
      opencode: { configured: Boolean(stored.opencodeApiKey), masked: maskKey(stored.opencodeApiKey) },
      ollama: {
        configured: Boolean(stored.ollamaApiKey || stored.ollamaBaseUrl),
        masked: maskKey(stored.ollamaApiKey),
      },
      openrouter: { configured: Boolean(stored.openrouterApiKey), masked: maskKey(stored.openrouterApiKey) },
    },
  };
}

export function createUnsubscribeToken(email: string, userId?: string | null): string {
  const payloadObj = {
    e: email.trim().toLowerCase(),
    u: userId && isValidSafeId(userId) ? userId : 'default',
    t: Date.now(),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', UNSUBSCRIBE_SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyUnsubscribeToken(token: string): { email: string; userId: string } | null {
  try {
    const [payloadB64, sig] = String(token || '').split('.');
    if (!payloadB64 || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', UNSUBSCRIBE_SECRET)
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      e?: string;
      u?: string;
    };
    const email = String(parsed?.e || '').trim().toLowerCase();
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) return null;
    const userId = parsed?.u && isValidSafeId(parsed.u) ? parsed.u : 'default';
    return { email, userId };
  } catch {
    return null;
  }
}

export function applyUnsubscribeToWorkspaceFile(userId: string, email: string) {
  const wsPath = getWorkspaceFilePath(userId);
  if (!fs.existsSync(wsPath)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(wsPath, 'utf-8')) as Record<string, unknown>;
    const normalizedEmail = email.trim().toLowerCase();

    const dncList = Array.isArray(raw.dncList) ? (raw.dncList as Array<{ email?: string }>) : [];
    if (!dncList.some((d) => String(d.email || '').toLowerCase() === normalizedEmail)) {
      dncList.unshift({
        email: normalizedEmail,
        reason: 'Clicked one-click unsubscribe link',
        addedAt: new Date().toISOString(),
        source: 'unsubscribe_link',
      } as { email: string; reason: string; addedAt: string; source: string });
    }

    const contacts = Array.isArray(raw.contacts) ? (raw.contacts as Array<{ email?: string; status?: string }>) : [];
    const updatedContacts = contacts.map((c) =>
      String(c.email || '').toLowerCase() === normalizedEmail
        ? { ...c, status: 'unsubscribed' }
        : c,
    );

    const queueJobs = Array.isArray(raw.queueJobs)
      ? (raw.queueJobs as Array<{ contactEmail?: string; status?: string; error?: string }>)
      : [];
    const updatedJobs = queueJobs.map((j) =>
      String(j.contactEmail || '').toLowerCase() === normalizedEmail && j.status === 'queued'
        ? { ...j, status: 'halted', error: 'Recipient unsubscribed via link' }
        : j,
    );

    const activityFeed = Array.isArray(raw.activityFeed) ? (raw.activityFeed as unknown[]) : [];
    activityFeed.unshift({
      id: `act_unsub_${Date.now()}`,
      timestamp: new Date().toISOString(),
      type: 'dnc',
      title: 'One-Click Unsubscribe',
      detail: `${normalizedEmail} clicked unsubscribe; added to DNC and halted follow-ups.`,
      contactEmail: normalizedEmail,
    });

    raw.dncList = dncList;
    raw.contacts = updatedContacts;
    raw.queueJobs = updatedJobs;
    raw.activityFeed = activityFeed.slice(0, 100);
    raw.updatedAt = new Date().toISOString();

    const tmp = `${wsPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(raw, null, 2), 'utf-8');
    fs.renameSync(tmp, wsPath);
    return true;
  } catch {
    return false;
  }
}
