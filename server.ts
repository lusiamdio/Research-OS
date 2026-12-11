import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { federatedDiscover } from './server/discovery.ts';
import {
  detectCandidateGaps,
  runAutonomousResearchPipeline,
} from './server/agents.ts';
import { formatGeminiError, getGeminiClient, withRetry } from './server/gemini.ts';
import { chunkDocumentText } from './server/rag.ts';
import { getCountryObservatoryProfile } from './server/observatory.ts';
import {
  adminAddDirectory,
  adminRemoveDirectory,
  adminUpdatePolicy,
  adminUpdateUserAccess,
  claimInitialAdminAccount,
  clearSessionCookie,
  completePasswordReset,
  getAdminOverview,
  getAuthGatewayStatus,
  getPublicPolicySummary,
  hasTrustedCsrfOrigin,
  loginWithCredentials,
  loginWithFederatedIdentity,
  registerResearcherAccount,
  requestPasswordReset,
  requireAdmin,
  requireAuth,
  resolveSessionFromCookieOrHeader,
  revokeToken,
  setSessionCookie,
  updateUserProfile,
  verifyMfaChallenge,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  deleteUserDataset,
  deleteUserDocument,
  deleteUserDossier,
  listUserDatasets,
  listUserDocuments,
  listUserDossiers,
  upsertUserDataset,
  upsertUserDocument,
  upsertUserDossier,
} from './server/db.ts';
import {
  chargeCompletedResearchTokens,
  estimateResearchTokenCost,
  getUserTokenWallet,
  purchaseUserTokens,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
} from './server/tokens.ts';
import { AFRICAN_COUNTRIES } from './src/data/africanCountries.ts';
import type {
  AuthAccessTier,
  DatasetRecord,
  LibraryDocument,
  ResearchDossier,
  ResearchInterestOption,
  ResearchMethodology,
  ResearchRoleOption,
} from './src/types/research.ts';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '18mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'operational',
      timestamp: new Date().toISOString(),
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY &&
          process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  // --- Research Intelligence Gateway & RBAC Endpoints ---
  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthGatewayStatus());
  });

  app.post('/api/auth/admin/claim', (req, res) => {
    const body = req.body as {
      fullName?: string;
      email?: string;
      password?: string;
      organisation?: string;
      country?: string;
    };
    const result = claimInitialAdminAccount({
      fullName: body.fullName || '',
      email: body.email || '',
      password: body.password || '',
      organisation: body.organisation || '',
      country: body.country,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(req, res, result.token, true);
    res.json({ ...result, policy: getPublicPolicySummary() });
  });

  app.post('/api/auth/register', (req, res) => {
    const body = req.body as {
      fullName?: string;
      email?: string;
      password?: string;
      country?: string;
      organisation?: string;
      role?: ResearchRoleOption;
      orcidId?: string;
      orcidVerifiedName?: string;
      accessTier?: AuthAccessTier;
    };
    const result = registerResearcherAccount({
      fullName: body.fullName || '',
      email: body.email || '',
      password: body.password || '',
      country: body.country || 'Kenya',
      organisation: body.organisation || '',
      role: body.role || 'Academic researcher',
      orcidId: body.orcidId,
      orcidVerifiedName: body.orcidVerifiedName,
      accessTier: body.accessTier,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(req, res, result.token, true);
    res.json({ ...result, policy: getPublicPolicySummary() });
  });

  app.post('/api/auth/login', (req, res) => {
    const body = req.body as {
      email?: string;
      password?: string;
      accessTier?: AuthAccessTier;
      organisationDomain?: string;
      rememberMe?: boolean;
    };
    const result = loginWithCredentials({
      email: body.email || '',
      password: body.password || '',
      accessTier: body.accessTier || 'individual',
      organisationDomain: body.organisationDomain,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if ('token' in result && result.token) {
      setSessionCookie(req, res, result.token, body.rememberMe !== false);
    }
    res.json({ ...result, policy: getPublicPolicySummary() });
  });

  app.post('/api/auth/mfa/verify', (req, res) => {
    const body = req.body as {
      challengeId?: string;
      code?: string;
      rememberMe?: boolean;
    };
    const result = verifyMfaChallenge({
      challengeId: body.challengeId || '',
      code: body.code || '',
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(req, res, result.token, body.rememberMe !== false);
    res.json({ ...result, policy: getPublicPolicySummary() });
  });

  app.post('/api/auth/sso', (req, res) => {
    const body = req.body as {
      provider?: 'institutional_sso' | 'orcid';
      email?: string;
      fullName?: string;
      organisation?: string;
      country?: string;
      orcidId?: string;
      orcidVerifiedName?: string;
      domain?: string;
    };
    if (
      !body.provider ||
      !['institutional_sso', 'orcid'].includes(body.provider)
    ) {
      res.status(400).json({ error: 'Unsupported identity provider.' });
      return;
    }
    const result = loginWithFederatedIdentity({
      provider: body.provider,
      email: body.email,
      fullName: body.fullName,
      organisation: body.organisation,
      country: body.country,
      orcidId: body.orcidId,
      orcidVerifiedName: body.orcidVerifiedName,
      domain: body.domain,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if ('mfaRequired' in result && result.mfaRequired) {
      res.json(result);
      return;
    }
    if ('token' in result && result.token) {
      setSessionCookie(req, res, result.token, true);
    }
    res.json({ ...result, policy: getPublicPolicySummary() });
  });

  app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body as { email?: string };
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    res.json(requestPasswordReset(email));
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { token, newPassword } = req.body as {
      token?: string;
      newPassword?: string;
    };
    const result = completePasswordReset({
      token: token || '',
      newPassword: newPassword || '',
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/auth/orcid/verify', async (req, res) => {
    const { orcidId } = req.body as { orcidId?: string };
    const cleaned = (orcidId || '').trim().toUpperCase();
    if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(cleaned)) {
      res.status(400).json({
        error: 'ORCID iD must match the 16-digit format (e.g., 0000-0002-1825-0097).',
      });
      return;
    }
    try {
      const orcidRes = await fetch(
        `https://pub.orcid.org/v3.0/${encodeURIComponent(cleaned)}/person`,
        { headers: { Accept: 'application/json' } }
      );
      if (!orcidRes.ok) {
        res.status(404).json({
          error: 'ORCID iD could not be located in the public ORCID registry.',
        });
        return;
      }
      const data = (await orcidRes.json()) as {
        name?: {
          'credit-name'?: { value?: string };
          'given-names'?: { value?: string };
          'family-name'?: { value?: string };
        };
      };
      const credit = data.name?.['credit-name']?.value;
      const given = data.name?.['given-names']?.value || '';
      const family = data.name?.['family-name']?.value || '';
      const verifiedName = (credit || `${given} ${family}`).trim() || cleaned;
      res.json({ orcidId: cleaned, verifiedName });
    } catch {
      res.status(502).json({
        error: 'Unable to reach public ORCID registry at the moment.',
      });
    }
  });

  app.get('/api/auth/session', (req, res) => {
    if (!hasTrustedCsrfOrigin(req)) {
      res.status(403).json({
        authenticated: false,
        error: 'Untrusted cross-origin session check.',
      });
      return;
    }
    const resolved = resolveSessionFromCookieOrHeader(req);
    if (!resolved) {
      clearSessionCookie(req, res);
      res.status(401).json({
        authenticated: false,
        error: 'Browser is not recognized or session has expired.',
      });
      return;
    }
    res.json({
      authenticated: true,
      token: resolved.token,
      user: resolved.user,
      policy: getPublicPolicySummary(),
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser, policy: getPublicPolicySummary() });
  });

  app.patch(
    '/api/auth/profile',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const body = req.body as {
        role?: ResearchRoleOption;
        interests?: ResearchInterestOption[];
        orcidId?: string;
        orcidVerifiedName?: string;
        mfaEnabled?: boolean;
        onboardingCompleted?: boolean;
        organisation?: string;
        country?: string;
      };
      const updated = updateUserProfile(req.authUser!.id, body);
      if (!updated) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }
      res.json({ user: updated, policy: getPublicPolicySummary() });
    }
  );

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ') && !hasTrustedCsrfOrigin(req)) {
      res.status(403).json({ error: 'Untrusted cross-origin logout request.' });
      return;
    }
    const resolved = resolveSessionFromCookieOrHeader(req);
    if (resolved) {
      revokeToken(resolved.jti);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get(
    '/api/admin/overview',
    requireAuth,
    requireAdmin,
    (_req: AuthenticatedRequest, res) => {
      res.json(getAdminOverview());
    }
  );

  app.patch(
    '/api/admin/users/:id/access',
    requireAuth,
    requireAdmin,
    (req: AuthenticatedRequest, res) => {
      const { accessTier, role, mfaEnabled } = req.body as {
        accessTier?: AuthAccessTier;
        role?: ResearchRoleOption;
        mfaEnabled?: boolean;
      };
      const updated = adminUpdateUserAccess(req.params.id, {
        accessTier,
        role,
        mfaEnabled,
      });
      if (!updated) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ user: updated });
    }
  );

  app.patch(
    '/api/admin/policy',
    requireAuth,
    requireAdmin,
    (req: AuthenticatedRequest, res) => {
      const policy = adminUpdatePolicy(req.body || {});
      res.json({ policy });
    }
  );

  app.post(
    '/api/admin/directories',
    requireAuth,
    requireAdmin,
    (req: AuthenticatedRequest, res) => {
      const result = adminAddDirectory(
        (req.body || {}) as {
          domain?: string;
          name?: string;
          country?: string;
          protocol?: string;
        }
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.delete(
    '/api/admin/directories/:domain',
    requireAuth,
    requireAdmin,
    (req: AuthenticatedRequest, res) => {
      const result = adminRemoveDirectory(req.params.domain);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // --- Token Wallet & Top-Up Billing Endpoints ($3 per 1M tokens) ---
  app.get(
    '/api/tokens/wallet',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const wallet = getUserTokenWallet(req.authUser!.id);
      if (!wallet) {
        res.status(404).json({ error: 'Token wallet not found.' });
        return;
      }
      res.json({
        ...wallet,
        pricing: {
          tokensPerPack: TOKENS_PER_PURCHASE_PACK,
          usdPerPack: USD_CENTS_PER_MILLION_TOKENS / 100,
        },
      });
    }
  );

  app.post(
    '/api/tokens/purchase',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ') && !hasTrustedCsrfOrigin(req)) {
        res.status(403).json({ error: 'Untrusted cross-origin purchase request.' });
        return;
      }
      const { millions } = req.body as { millions?: number };
      const result = purchaseUserTokens({
        userId: req.authUser!.id,
        accessTier: req.authUser!.accessTier,
        millions: Number(millions),
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  // --- Persistent User-Scoped Workspace Endpoints ---
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    res.json({
      dossiers: listUserDossiers(userId),
      documents: listUserDocuments(userId),
      datasets: listUserDatasets(userId),
    });
  });

  app.post(
    '/api/workspace/dossiers',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const { dossier } = req.body as { dossier?: ResearchDossier };
      if (!dossier || !dossier.id || !dossier.question) {
        res.status(400).json({ error: 'Valid dossier payload is required.' });
        return;
      }
      upsertUserDossier(req.authUser!.id, dossier);
      res.json({ dossier });
    }
  );

  app.delete(
    '/api/workspace/dossiers/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const deleted = deleteUserDossier(req.authUser!.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Dossier not found.' });
        return;
      }
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/workspace/documents',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const { document } = req.body as { document?: LibraryDocument };
      if (!document || !document.id || !document.title) {
        res.status(400).json({ error: 'Valid document payload is required.' });
        return;
      }
      upsertUserDocument(req.authUser!.id, document);
      res.json({ document });
    }
  );

  app.delete(
    '/api/workspace/documents/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const deleted = deleteUserDocument(req.authUser!.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/workspace/datasets',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const { dataset } = req.body as { dataset?: DatasetRecord };
      if (
        !dataset ||
        !dataset.id ||
        !dataset.name ||
        !Array.isArray(dataset.columns) ||
        !Array.isArray(dataset.rows)
      ) {
        res.status(400).json({ error: 'Valid dataset payload is required.' });
        return;
      }
      upsertUserDataset(req.authUser!.id, dataset);
      res.json({ dataset });
    }
  );

  app.delete(
    '/api/workspace/datasets/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const deleted = deleteUserDataset(req.authUser!.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Dataset not found.' });
        return;
      }
      res.json({ ok: true });
    }
  );

  // Federated & Multilingual Discovery
  app.post(
    '/api/discover',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
      const {
        query,
        africaFirst = false,
        includeOpenAlex = true,
        includeCrossref = true,
        includeArxiv = true,
        includeWebGrounding = true,
        multilingual = false,
        languages = ['en', 'fr', 'pt', 'ar'],
        maxResults = 18,
      } = req.body as {
        query?: string;
        africaFirst?: boolean;
        includeOpenAlex?: boolean;
        includeCrossref?: boolean;
        includeArxiv?: boolean;
        includeWebGrounding?: boolean;
        multilingual?: boolean;
        languages?: Array<'en' | 'fr' | 'pt' | 'ar'>;
        maxResults?: number;
      };

      if (!query || !query.trim()) {
        res.status(400).json({ error: 'A search query is required.' });
        return;
      }

      const result = await federatedDiscover({
        queries: [query.trim()],
        africaFirst,
        includeOpenAlex,
        includeCrossref,
        includeArxiv,
        includeWebGrounding,
        multilingual,
        languages,
        maxResults,
      });

      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Standalone Candidate Research Gap Discovery
  app.post(
    '/api/gaps/discover',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { query, africaFirst = true } = req.body as {
          query?: string;
          africaFirst?: boolean;
        };
        if (!query || !query.trim()) {
          res.status(400).json({ error: 'A research topic query is required.' });
          return;
        }
        const discovered = await federatedDiscover({
          queries: [query.trim()],
          africaFirst,
          includeOpenAlex: true,
          includeCrossref: true,
          includeArxiv: true,
          includeWebGrounding: false,
          maxResults: 14,
        });
        const candidateGaps = await detectCandidateGaps(
          query.trim(),
          discovered.sources
        );
        res.json({
          sources: discovered.sources,
          candidateGaps,
        });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  // African Intelligence Observatory (54 Countries Live World Bank + OpenAlex)
  app.post(
    '/api/observatory/country',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { iso3, includeBrief = false } = req.body as {
          iso3?: string;
          includeBrief?: boolean;
        };
        const country = AFRICAN_COUNTRIES.find(
          (c) => c.iso3.toUpperCase() === (iso3 || '').toUpperCase()
        );
        if (!country) {
          res.status(404).json({ error: 'African country ISO3 code not found.' });
          return;
        }
        const profile = await getCountryObservatoryProfile(country, includeBrief);
        res.json(profile);
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  // African Intelligence Observatory Multi-Country Comparison
  app.post(
    '/api/observatory/compare',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { iso3List } = req.body as { iso3List?: string[] };
        const selected = (iso3List || [])
          .slice(0, 3)
          .map((code) =>
            AFRICAN_COUNTRIES.find(
              (c) => c.iso3.toUpperCase() === code.toUpperCase()
            )
          )
          .filter((c): c is NonNullable<typeof c> => Boolean(c));

        if (selected.length === 0) {
          res.status(400).json({ error: 'Select at least one country ISO3 code.' });
          return;
        }

        const profiles = await Promise.all(
          selected.map((c) => getCountryObservatoryProfile(c, false))
        );
        res.json({ profiles });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  // Document Ingestion & RAG Chunking
  app.post(
    '/api/library/ingest',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
      const {
        title,
        fileName,
        mimeType,
        collection = 'Institutional Repository',
        textContent,
        base64Content,
      } = req.body as {
        title?: string;
        fileName?: string;
        mimeType?: string;
        collection?: string;
        textContent?: string;
        base64Content?: string;
      };

      let extractedText = (textContent || '').trim();

      if (!extractedText && base64Content && mimeType === 'application/pdf') {
        const ai = getGeminiClient();
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: base64Content,
                  },
                },
                {
                  text: 'Extract the complete readable text, section headings, and key tables from this PDF document verbatim without summarizing or omitting factual details.',
                },
              ],
            },
          })
        );
        extractedText = (response.text || '').trim();
      }

      if (!extractedText) {
        res.status(400).json({
          error: 'Could not extract readable text from the submitted file.',
        });
        return;
      }

      const chunks = chunkDocumentText(extractedText, 900, 150);
      const wordCount = extractedText.split(/\s+/).filter(Boolean).length;

      const doc: LibraryDocument = {
        id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: (title || fileName || 'Untitled Document').replace(/\.[^.]+$/, ''),
        fileName: fileName || 'document.txt',
        mimeType: mimeType || 'text/plain',
        uploadedAt: new Date().toISOString(),
        collection,
        wordCount,
        chunkCount: chunks.length,
        chunks,
        rawText: extractedText,
      };

      upsertUserDocument(req.authUser!.id, doc);
      res.json({ document: doc });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Autonomous Research Council Stream
  app.post(
    '/api/research/stream',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const userId = req.authUser!.id;
      const {
        id,
        question,
        methodology = 'deep_research',
        africaFirst = true,
        multilingual = false,
        libraryDocuments,
      } = req.body as {
        id?: string;
        question?: string;
        methodology?: ResearchMethodology;
        africaFirst?: boolean;
        multilingual?: boolean;
        libraryDocuments?: LibraryDocument[];
      };

      if (!question || !question.trim()) {
        res.status(400).json({ error: 'Research question is required.' });
        return;
      }

      if (req.authUser!.accessTier !== 'administrator') {
        const estimate = estimateResearchTokenCost({
          methodology,
          africaFirst,
          multilingual,
        });
        if (req.authUser!.tokenBalance < estimate.min) {
          res.status(402).json({
            code: 'INSUFFICIENT_TOKENS',
            error: `Insufficient token balance (${req.authUser!.tokenBalance.toLocaleString()} tokens). ${estimate.levelLabel} requires ${estimate.min}–${estimate.max} tokens. Top up at $3 per 1M tokens to continue.`,
            tokenBalance: req.authUser!.tokenBalance,
            requiredMinTokens: estimate.min,
          });
          return;
        }
      }

      const effectiveLibraryDocs =
        Array.isArray(libraryDocuments) && libraryDocuments.length > 0
          ? libraryDocuments
          : listUserDocuments(userId);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (payload: unknown) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      try {
        await runAutonomousResearchPipeline(
          {
            id: id || `res_${Date.now()}`,
            question: question.trim(),
            methodology,
            africaFirst,
            multilingual,
            libraryDocuments: effectiveLibraryDocs,
          },
          (event) => {
            if (event.type === 'complete' && event.dossier) {
              const charge = chargeCompletedResearchTokens({
                userId,
                accessTier: req.authUser!.accessTier,
                methodology,
                africaFirst,
                multilingual,
                dossier: event.dossier,
              });
              event.dossier.tokenCost = charge.tokenCost;
              event.dossier.tokenLevelLabel = charge.levelLabel;
              upsertUserDossier(userId, event.dossier);
              sendEvent({
                ...event,
                tokenCost: charge.tokenCost,
                tokenBalance: charge.tokenBalance,
              });
              return;
            }
            sendEvent(event);
          }
        );
      } catch (err) {
        const formatted = formatGeminiError(err);
        sendEvent({ type: 'error', message: formatted.message });
      } finally {
        res.end();
      }
    }
  );

  // Computational Data Lab Interpretation
  app.post(
    '/api/datalab/analyze',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const { datasetName, summaryStats, question } = req.body as {
          datasetName?: string;
          summaryStats?: unknown;
          question?: string;
        };

        const ai = getGeminiClient();
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `You are the Data Analysis Agent in a scientific computational lab.
Dataset: ${datasetName || 'Uploaded Dataset'}
Research Objective: ${question || 'Identify key statistical trends, correlations, anomalies, and policy implications.'}
Computed Summary Statistics (exact values from client engine):
${JSON.stringify(summaryStats, null, 2)}

Provide:
1. A concise interpretation grounded strictly in the provided exact statistics (never invent numbers, never treat statistical associations as causal findings).
2. Explicit methodological caveats (sample size, potential confounders, ecological fallacy).
3. A reproducible Python (pandas/scipy) snippet that reproduces this statistical audit.`,
          })
        );

        res.json({ analysis: response.text || '' });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  const distPath = path.resolve(process.cwd(), 'dist');
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SILACIA listening on http://localhost:${PORT}`);
  });
}

startServer();
