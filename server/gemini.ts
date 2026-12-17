import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY_NOT_CONFIGURED');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  retries = 2,
  delayMs = 1200
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('ECONNRESET') ||
        msg.includes('fetch failed');
      if (!isRetryable || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, delayMs * Math.pow(2, attempt))
      );
    }
  }
  throw lastError;
}

export function formatGeminiError(err: unknown): {
  status: number;
  message: string;
} {
  const ref = `err_${crypto.randomBytes(4).toString('hex')}`;
  const raw = err instanceof Error ? err.message : String(err);
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';

  console.error(`[SILACIA ${ref}]`, code ? `(${code})` : '', raw);

  if (err instanceof Error && err.name === 'DatabaseError') {
    if (code === 'PGRST202' || code === '42P01' || code === '42703') {
      return {
        status: 503,
        message: `Service setup is incomplete. Please try again shortly (ref: ${ref}).`,
      };
    }
    return {
      status: 500,
      message: `Unable to save workspace data right now. Please try again (ref: ${ref}).`,
    };
  }

  if (raw.includes('RESOURCE_EXHAUSTED') || /\b429\b/.test(raw)) {
    return {
      status: 429,
      message: `The AI service is temporarily busy. Please wait a moment and try again (ref: ${ref}).`,
    };
  }

  if (
    raw.includes('GEMINI_API_KEY_NOT_CONFIGURED') ||
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    /\b403\b/.test(raw)
  ) {
    return {
      status: 503,
      message: `The research AI service is currently unavailable (ref: ${ref}).`,
    };
  }

  if (/\b400\b/.test(raw) || raw.includes('INVALID_ARGUMENT')) {
    return {
      status: 400,
      message: `The request could not be processed by the AI service. Please adjust your input and retry (ref: ${ref}).`,
    };
  }

  return {
    status: 500,
    message: `An unexpected processing error occurred. Please try again (ref: ${ref}).`,
  };
}
