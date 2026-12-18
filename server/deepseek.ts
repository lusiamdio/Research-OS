import crypto from 'node:crypto';

export type DeepSeekVerificationStatus =
  | 'unconfigured'
  | 'active'
  | 'no_balance'
  | 'invalid'
  | 'unreachable';

export interface DeepSeekVerificationResult {
  configured: boolean;
  keyCount: number;
  validCount: number;
  availableCount: number;
  status: DeepSeekVerificationStatus;
}

const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_CHAT_MODEL = 'deepseek-chat';
const DEFAULT_REASONER_MODEL = 'deepseek-reasoner';
const REQUEST_TIMEOUT_MS = 90_000;
const PROBE_TIMEOUT_MS = 6_000;
const IPV4_LITERAL_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const MODEL_NAME_REGEX = /^[a-zA-Z0-9._:/-]{1,80}$/;

const PRIORITY_KEY_ENV_NAMES = [
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_API_KEYS',
  'DEEPSEEK_KEY',
  'DEEPSEEK_KEYS',
  'DEEPSEEK_SECRET_KEY',
  'DEEPSEEK_TOKEN',
  'DEEP_SEEK_API_KEY',
  'DEEP_SEEK_API_KEYS',
  'DEEP_SEEK_KEY',
  'DEEP_SEEK_KEYS',
];

const NON_KEY_ENV_SUFFIXES = [
  '_URL',
  '_BASE_URL',
  '_ENDPOINT',
  '_HOST',
  '_MODEL',
  '_MODELS',
  '_ID',
  '_NAME',
  '_ENABLED',
  '_TIMEOUT',
  '_TIMEOUT_MS',
  '_MAX_TOKENS',
  '_PROVIDER',
  '_USE_REASONER',
  '_REGION',
  '_ACCOUNT',
  '_EMAIL',
  '_ORG',
  '_PROJECT',
  '_MODE',
];

let nextKeyIndex = 0;
const keyCooldownUntil = new Map<string, number>();

function stripMatchingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.') || host.includes(':')) return true;
  if (IPV4_LITERAL_REGEX.test(host)) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }
  return false;
}

function isCandidateKeyEnvName(name: string): boolean {
  const upper = name.trim().toUpperCase();
  if (!/^DEEP_?SEEK(?:_[A-Z0-9]+)*$/.test(upper)) return false;
  if (NON_KEY_ENV_SUFFIXES.some((suffix) => upper.endsWith(suffix))) {
    return false;
  }
  return true;
}

function extractKeysFromRawValue(raw: string | undefined): string[] {
  if (!raw) return [];
  const cleaned = stripMatchingQuotes(raw);
  if (!cleaned) return [];
  const parts = cleaned
    .split(/[\r\n,;]+/)
    .flatMap((segment) => {
      const s = stripMatchingQuotes(segment);
      if (!s) return [];
      const wsParts = s.split(/\s+/).filter(Boolean);
      if (wsParts.length > 1 && wsParts.every((p) => p.length >= 16)) {
        return wsParts;
      }
      return [s];
    });

  return parts
    .map((part) => stripMatchingQuotes(part).replace(/^Bearer\s+/i, '').trim())
    .filter((part) => {
      if (part.length < 16 || part.length > 512) return false;
      if (/^MY_/i.test(part)) return false;
      if (/^https?:\/\//i.test(part)) return false;
      if (/^(true|false|\d+)$/i.test(part)) return false;
      if (/[\r\n]/.test(part)) return false;
      return true;
    });
}

function fingerprintKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey, 'utf8').digest('hex').slice(0, 16);
}

export function getDeepSeekApiKeys(
  env: Record<string, string | undefined> = process.env
): string[] {
  const seenKeys = new Set<string>();
  const keys: string[] = [];

  const pushFromVar = (varName: string) => {
    for (const candidate of extractKeysFromRawValue(env[varName])) {
      if (!seenKeys.has(candidate)) {
        seenKeys.add(candidate);
        keys.push(candidate);
      }
    }
  };

  for (const name of PRIORITY_KEY_ENV_NAMES) {
    pushFromVar(name);
  }

  const prioritySet = new Set(PRIORITY_KEY_ENV_NAMES);
  const extraNames = Object.keys(env)
    .filter((name) => !prioritySet.has(name) && isCandidateKeyEnvName(name))
    .sort((a, b) => a.localeCompare(b));

  for (const name of extraNames) {
    pushFromVar(name);
  }

  return keys;
}

export function getDeepSeekKeyCount(
  env: Record<string, string | undefined> = process.env
): number {
  return getDeepSeekApiKeys(env).length;
}

export function isDeepSeekConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return getDeepSeekKeyCount(env) > 0;
}

export function resetDeepSeekCooldownsForTests(): void {
  nextKeyIndex = 0;
  keyCooldownUntil.clear();
}

export function getDeepSeekBaseUrl(
  env: Record<string, string | undefined> = process.env
): string {
  const raw = stripMatchingQuotes(env.DEEPSEEK_BASE_URL || '');
  if (!raw || /^MY_/i.test(raw)) return DEFAULT_DEEPSEEK_BASE_URL;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      isDisallowedHostname(parsed.hostname)
    ) {
      return DEFAULT_DEEPSEEK_BASE_URL;
    }
    const normalizedPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${normalizedPath}`;
  } catch {
    return DEFAULT_DEEPSEEK_BASE_URL;
  }
}

export function getDeepSeekModel(
  reasoning: 'low' | 'medium' | 'high' = 'low',
  env: Record<string, string | undefined> = process.env
): string {
  const useReasoner =
    reasoning === 'high' ||
    (reasoning === 'medium' &&
      stripMatchingQuotes(env.DEEPSEEK_USE_REASONER || '').toLowerCase() === 'true');

  const raw = stripMatchingQuotes(
    (useReasoner ? env.DEEPSEEK_REASONER_MODEL : env.DEEPSEEK_MODEL) || ''
  );
  if (raw && MODEL_NAME_REGEX.test(raw)) {
    return raw;
  }
  return useReasoner ? DEFAULT_REASONER_MODEL : DEFAULT_CHAT_MODEL;
}

function normalizeSchemaForPrompt(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item) => normalizeSchemaForPrompt(item));
  }
  if (!schema || typeof schema !== 'object') {
    return schema;
  }
  const input = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'type' && typeof value === 'string') {
      out[key] = value.toLowerCase();
    } else if (value !== undefined) {
      out[key] = normalizeSchemaForPrompt(value);
    }
  }
  return out;
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function parseJsonResponse(raw: string, expectArrayWrapper: boolean): string {
  const cleaned = stripCodeFences(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (!match) {
      throw new DeepSeekError('DEEPSEEK_INVALID_JSON', 502, 'Model returned non-JSON output.');
    }
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      throw new DeepSeekError('DEEPSEEK_INVALID_JSON', 502, 'Model returned malformed JSON.');
    }
  }

  if (!expectArrayWrapper) {
    return JSON.stringify(parsed);
  }

  if (Array.isArray(parsed)) {
    return JSON.stringify(parsed);
  }
  if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.items)) {
      return JSON.stringify(record.items);
    }
    const arrayValues = Object.values(record).filter((val) => Array.isArray(val));
    if (arrayValues.length === 1) {
      return JSON.stringify(arrayValues[0]);
    }
  }
  throw new DeepSeekError(
    'DEEPSEEK_INVALID_JSON',
    502,
    'Model returned unexpected JSON shape.'
  );
}

export class DeepSeekError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number, message: string) {
    super(`${code}: ${message}`);
    this.name = 'DeepSeekError';
    this.code = code;
    this.status = status;
  }
}

export async function callDeepSeekChat(params: {
  prompt: string;
  systemInstruction?: string;
  jsonSchema?: unknown;
  reasoning?: 'low' | 'medium' | 'high';
  maxTokens?: number;
}): Promise<string> {
  const keys = getDeepSeekApiKeys();
  if (keys.length === 0) {
    throw new DeepSeekError(
      'DEEPSEEK_API_KEY_NOT_CONFIGURED',
      503,
      'No DeepSeek API keys configured.'
    );
  }

  const baseUrl = getDeepSeekBaseUrl();
  const model = getDeepSeekModel(params.reasoning ?? 'low');

  const normalizedSchema = params.jsonSchema
    ? normalizeSchemaForPrompt(params.jsonSchema)
    : undefined;
  const isTopLevelArray =
    Boolean(normalizedSchema) &&
    typeof normalizedSchema === 'object' &&
    !Array.isArray(normalizedSchema) &&
    (normalizedSchema as Record<string, unknown>).type === 'array';

  const effectiveSchema = isTopLevelArray
    ? {
        type: 'object',
        properties: { items: normalizedSchema },
        required: ['items'],
      }
    : normalizedSchema;

  const systemParts: string[] = [];
  if (params.systemInstruction?.trim()) {
    systemParts.push(params.systemInstruction.trim());
  }
  if (effectiveSchema) {
    systemParts.push(
      'Respond strictly with a single valid JSON object (no markdown fences, no commentary) conforming to this JSON schema:' +
        `\n${JSON.stringify(effectiveSchema)}`
    );
  }

  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (systemParts.length > 0) {
    messages.push({ role: 'system', content: systemParts.join('\n\n') });
  }
  messages.push({ role: 'user', content: params.prompt });

  const requestBody: Record<string, unknown> = {
    model,
    messages,
    stream: false,
    max_tokens: params.maxTokens ?? 8192,
  };
  if (effectiveSchema) {
    requestBody.response_format = { type: 'json_object' };
  }

  const now = Date.now();
  const start = nextKeyIndex % keys.length;
  nextKeyIndex = (nextKeyIndex + 1) % keys.length;

  const ordered = keys.map((key, idx) => ({
    key,
    slot: idx + 1,
    hash: fingerprintKey(key),
  }));
  const rotated = [...ordered.slice(start), ...ordered.slice(0, start)];
  const ready = rotated.filter((entry) => (keyCooldownUntil.get(entry.hash) ?? 0) <= now);
  const cooling = rotated
    .filter((entry) => (keyCooldownUntil.get(entry.hash) ?? 0) > now)
    .sort(
      (a, b) =>
        (keyCooldownUntil.get(a.hash) ?? 0) - (keyCooldownUntil.get(b.hash) ?? 0)
    );
  const attempts = ready.length > 0 ? ready : cooling;

  let lastError: DeepSeekError = new DeepSeekError(
    'DEEPSEEK_UNAVAILABLE',
    503,
    'DeepSeek request failed.'
  );

  for (const entry of attempts) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${entry.key}`,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        keyCooldownUntil.set(entry.hash, Date.now() + 10 * 60_000);
        lastError = new DeepSeekError(
          'DEEPSEEK_AUTH_ERROR',
          503,
          `DeepSeek key #${entry.slot} rejected (HTTP ${res.status}).`
        );
        continue;
      }

      if (res.status === 402) {
        keyCooldownUntil.set(entry.hash, Date.now() + 10 * 60_000);
        lastError = new DeepSeekError(
          'DEEPSEEK_INSUFFICIENT_BALANCE',
          503,
          `DeepSeek key #${entry.slot} has insufficient balance.`
        );
        continue;
      }

      if (res.status === 429) {
        keyCooldownUntil.set(entry.hash, Date.now() + 60_000);
        lastError = new DeepSeekError(
          'DEEPSEEK_RATE_LIMITED',
          429,
          `DeepSeek key #${entry.slot} rate limited.`
        );
        continue;
      }

      if (res.status === 400) {
        throw new DeepSeekError(
          'DEEPSEEK_BAD_REQUEST',
          400,
          'DeepSeek rejected the request payload (HTTP 400).'
        );
      }

      if (!res.ok) {
        keyCooldownUntil.set(entry.hash, Date.now() + 15_000);
        lastError = new DeepSeekError(
          'DEEPSEEK_UPSTREAM_ERROR',
          503,
          `DeepSeek returned HTTP ${res.status}.`
        );
        continue;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: { content?: unknown };
          finish_reason?: unknown;
        }>;
      };
      const rawContent = data?.choices?.[0]?.message?.content;
      const content = typeof rawContent === 'string' ? rawContent.trim() : '';
      if (!content) {
        lastError = new DeepSeekError(
          'DEEPSEEK_EMPTY_RESPONSE',
          502,
          'DeepSeek returned an empty completion.'
        );
        continue;
      }

      keyCooldownUntil.delete(entry.hash);
      if (effectiveSchema) {
        return parseJsonResponse(content, isTopLevelArray);
      }
      return content;
    } catch (err) {
      if (err instanceof DeepSeekError) {
        if (err.code === 'DEEPSEEK_BAD_REQUEST') throw err;
        lastError = err;
        continue;
      }
      keyCooldownUntil.set(entry.hash, Date.now() + 15_000);
      lastError = new DeepSeekError(
        'DEEPSEEK_NETWORK_ERROR',
        503,
        'Unable to reach DeepSeek API.'
      );
      continue;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError;
}

export async function verifyDeepSeekKeys(): Promise<DeepSeekVerificationResult> {
  const keys = getDeepSeekApiKeys();
  if (keys.length === 0) {
    return {
      configured: false,
      keyCount: 0,
      validCount: 0,
      availableCount: 0,
      status: 'unconfigured',
    };
  }

  const baseUrl = getDeepSeekBaseUrl();
  const isOfficial = baseUrl === DEFAULT_DEEPSEEK_BASE_URL;
  let validCount = 0;
  let availableCount = 0;
  let anyInvalid = false;
  let anyUnreachable = false;

  await Promise.all(
    keys.map(async (key) => {
      const hash = fingerprintKey(key);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      try {
        const res = await fetch(`${baseUrl}/models`, {
          method: 'GET',
          redirect: 'error',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${key}`,
          },
          signal: controller.signal,
        });

        if (res.status === 401 || res.status === 403) {
          anyInvalid = true;
          keyCooldownUntil.set(hash, Date.now() + 10 * 60_000);
          return;
        }
        if (!res.ok) {
          anyUnreachable = true;
          return;
        }
        validCount += 1;

        if (!isOfficial) {
          availableCount += 1;
          return;
        }

        const balController = new AbortController();
        const balTimeout = setTimeout(() => balController.abort(), PROBE_TIMEOUT_MS);
        try {
          const balRes = await fetch(`${baseUrl}/user/balance`, {
            method: 'GET',
            redirect: 'error',
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${key}`,
            },
            signal: balController.signal,
          });
          if (balRes.ok) {
            const balJson = (await balRes.json()) as { is_available?: unknown };
            if (balJson.is_available === false) {
              keyCooldownUntil.set(hash, Date.now() + 10 * 60_000);
              return;
            }
          }
          availableCount += 1;
        } catch {
          availableCount += 1;
        } finally {
          clearTimeout(balTimeout);
        }
      } catch {
        anyUnreachable = true;
      } finally {
        clearTimeout(timeout);
      }
    })
  );

  let status: DeepSeekVerificationStatus;
  if (availableCount > 0) {
    status = 'active';
  } else if (validCount > 0) {
    status = 'no_balance';
  } else if (anyInvalid) {
    status = 'invalid';
  } else {
    status = 'unreachable';
  }

  return {
    configured: true,
    keyCount: keys.length,
    validCount,
    availableCount,
    status,
  };
}
