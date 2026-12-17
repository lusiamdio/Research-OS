import 'dotenv/config';
import express from 'express';
import type Stripe from 'stripe';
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
  completeVerifiedOrcidLogin,
  completeVerifiedOryLogin,
  deleteOwnAccount,
  getAdminOverview,
  getAuthGatewayStatus,
  getPublicPolicySummary,
  hasTrustedCsrfOrigin,
  isHttpsRequest,
  isSessionSecretConfigured,
  loginWithCredentials,
  parseCookies,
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
import { isDeliverableEmail, isEmailConfigured } from './server/email.ts';
import {
  ORCID_AUTHORIZE_URL,
  ORCID_CALLBACK_PATH,
  ORCID_STATE_COOKIE_NAME,
  ORCID_TOKEN_URL,
  buildOrcidAuthorizeUrl,
  consumeOrcidOAuthState,
  createOrcidOAuthState,
  exchangeOrcidCode,
  isOrcidOauthConfigured,
  renderOAuthCallbackHtml,
} from './server/oauth.ts';
import {
  ORY_CALLBACK_PATH,
  ORY_STATE_COOKIE_NAME,
  buildOryAuthorizeUrl,
  consumeOryOAuthState,
  createOryOAuthState,
  exchangeOryCodeAndFetchProfile,
  getOryEndpoints,
  isOrySsoConfigured,
} from './server/ory.ts';
import { checkRateLimit, getClientIp } from './server/rateLimit.ts';
import {
  deleteUserDataset,
  deleteUserDocument,
  deleteUserDossier,
  getDatabaseMode,
  getStripeCheckoutOrder,
  getTokenTransactionById,
  isSupabaseConfigured,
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
  expireOrFailStripeOrder,
  fulfillVerifiedStripePayment,
  getUserTokenWallet,
  MAX_MILLIONS_PER_CHECKOUT,
  recordPendingStripeCheckoutOrder,
  stripeTransactionIdForSession,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
  validateCheckoutMillions,
} from './server/tokens.ts';
import {
  formatStripeError,
  getPublicAppOrigin,
  getStripeClient,
  getStripeMode,
  getStripeWebhookEndpointUrl,
  getStripeWebhookSecret,
  isStripeConfigured,
  isStripeWebhookConfigured,
  isValidStripeSessionId,
  resolveTrustedAppOrigin,
} from './server/stripe.ts';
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

type AsyncRouteHandler = (
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) => unknown | Promise<unknown>;

const asyncHandler =
  (fn: AsyncRouteHandler): express.RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req as AuthenticatedRequest, res, next)).catch(next);
  };

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const PORT = Number(process.env.PORT || 3000);

  // Stripe webhook MUST read the raw request body before express.json() parses it.
  app.post(
    '/api/stripe/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    asyncHandler(async (req, res) => {
      const stripe = getStripeClient();
      const webhookSecret = getStripeWebhookSecret();
      if (!stripe || !isStripeWebhookConfigured()) {
        res.status(503).json({ error: 'Stripe webhook endpoint is not configured.' });
        return;
      }

      const signature = req.headers['stripe-signature'];
      if (typeof signature !== 'string' || !signature.trim()) {
        res.status(400).json({ error: 'Missing stripe-signature header.' });
        return;
      }

      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Webhook requires a raw JSON body.' });
        return;
      }

      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
      } catch {
        res.status(400).json({ error: 'Invalid Stripe webhook signature.' });
        return;
      }

      try {
        if (
          event.type === 'checkout.session.completed' ||
          event.type === 'checkout.session.async_payment_succeeded'
        ) {
          const session = event.data.object as Stripe.Checkout.Session;
          if (
            session.mode !== 'payment' ||
            session.metadata?.product !== 'silacia_token_pack'
          ) {
            res.json({ received: true, ignored: true });
            return;
          }

          if (session.payment_status !== 'paid') {
            res.json({ received: true, pending: true });
            return;
          }

          const metaUserId = session.metadata?.userId || '';
          if (
            !metaUserId ||
            (session.client_reference_id &&
              session.client_reference_id !== metaUserId)
          ) {
            res.status(400).json({ error: 'Invalid checkout session metadata.' });
            return;
          }

          const paymentIntentId =
            typeof session.payment_intent === 'string'
              ? session.payment_intent
              : session.payment_intent?.id ?? null;

          const fulfilled = await fulfillVerifiedStripePayment({
            stripeSessionId: session.id,
            userId: metaUserId,
            paymentIntentId,
            amountTotalCents: Number(session.amount_total ?? -1),
            currency: String(session.currency || ''),
            paymentStatus: String(session.payment_status || ''),
          });

          if ('error' in fulfilled) {
            if (fulfilled.status === 404) {
              res.json({ received: true, ignored: 'order_not_found' });
              return;
            }
            res.status(fulfilled.status).json({ error: fulfilled.error });
            return;
          }

          res.json({
            received: true,
            fulfilled: true,
            alreadyFulfilled: fulfilled.alreadyFulfilled,
          });
          return;
        }

        if (event.type === 'checkout.session.expired') {
          const session = event.data.object as Stripe.Checkout.Session;
          if (session.id) await expireOrFailStripeOrder(session.id, 'expired');
          res.json({ received: true });
          return;
        }

        if (event.type === 'checkout.session.async_payment_failed') {
          const session = event.data.object as Stripe.Checkout.Session;
          if (session.id) await expireOrFailStripeOrder(session.id, 'failed');
          res.json({ received: true });
          return;
        }

        res.json({ received: true });
      } catch (err) {
        const errName = err instanceof Error ? err.name : 'UnknownError';
        const errCode =
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : 'none';
        console.error(`Stripe webhook processing error (${errName}, code=${errCode})`);
        res.status(500).json({ error: 'Failed to process Stripe webhook.' });
      }
    })
  );

  app.use(express.json({ limit: '18mb' }));

  const enforceRateLimit = (
    req: express.Request,
    res: express.Response,
    bucket: string,
    limit: number,
    windowMs: number
  ): boolean => {
    const result = checkRateLimit({ key: bucket, limit, windowMs });
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
      return false;
    }
    return true;
  };

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'operational',
      timestamp: new Date().toISOString(),
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY &&
          process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
      stripeConfigured: isStripeConfigured(),
      stripeWebhookConfigured: isStripeWebhookConfigured(),
      sessionSecretConfigured: isSessionSecretConfigured(),
      emailConfigured: isEmailConfigured(),
      orcidOauthConfigured: isOrcidOauthConfigured(),
      institutionalSsoConfigured: isOrySsoConfigured(),
      orySsoConfigured: isOrySsoConfigured(),
      supabaseConfigured: isSupabaseConfigured(),
      databaseMode: getDatabaseMode(),
    });
  });

  // --- Research Intelligence Gateway & RBAC Endpoints ---
  app.get(
    '/api/auth/status',
    asyncHandler(async (_req, res) => {
      res.json(await getAuthGatewayStatus());
    })
  );

  app.post(
    '/api/auth/admin/claim',
    asyncHandler(async (req, res) => {
      if (!enforceRateLimit(req, res, `claim:${getClientIp(req)}`, 10, 3600_000)) {
        return;
      }
      const body = (req.body || {}) as {
        fullName?: string;
        email?: string;
        password?: string;
        organisation?: string;
        country?: string;
      };
      const result = await claimInitialAdminAccount({
        fullName: String(body.fullName || ''),
        email: String(body.email || ''),
        password: String(body.password || ''),
        organisation: String(body.organisation || ''),
        country: typeof body.country === 'string' ? body.country : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      setSessionCookie(req, res, result.token, true);
      res.json({ ...result, policy: await getPublicPolicySummary() });
    })
  );

  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      if (!enforceRateLimit(req, res, `reg:${getClientIp(req)}`, 20, 3600_000)) {
        return;
      }
      const body = (req.body || {}) as {
        fullName?: string;
        email?: string;
        password?: string;
        country?: string;
        organisation?: string;
        role?: ResearchRoleOption;
        orcidId?: string;
        orcidVerifiedName?: string;
      };
      const result = await registerResearcherAccount({
        fullName: String(body.fullName || ''),
        email: String(body.email || ''),
        password: String(body.password || ''),
        country: String(body.country || 'South Africa'),
        organisation: String(body.organisation || ''),
        role: body.role || 'Academic researcher',
        orcidId: typeof body.orcidId === 'string' ? body.orcidId : undefined,
        orcidVerifiedName:
          typeof body.orcidVerifiedName === 'string'
            ? body.orcidVerifiedName
            : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      setSessionCookie(req, res, result.token, true);
      res.json({ ...result, policy: await getPublicPolicySummary() });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const ip = getClientIp(req);
      if (!enforceRateLimit(req, res, `login_ip:${ip}`, 30, 900_000)) {
        return;
      }
      const body = (req.body || {}) as {
        email?: string;
        password?: string;
        accessTier?: AuthAccessTier;
        rememberMe?: boolean;
      };
      const normalizedEmail = String(body.email || '').trim().toLowerCase();
      if (
        normalizedEmail &&
        !enforceRateLimit(req, res, `login_email:${normalizedEmail}`, 15, 900_000)
      ) {
        return;
      }
      const result = await loginWithCredentials({
        email: normalizedEmail,
        password: String(body.password || ''),
        accessTier: body.accessTier || 'individual',
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      if ('token' in result && result.token) {
        setSessionCookie(req, res, result.token, body.rememberMe !== false);
      }
      res.json({ ...result, policy: await getPublicPolicySummary() });
    })
  );

  app.post(
    '/api/auth/mfa/verify',
    asyncHandler(async (req, res) => {
      if (!enforceRateLimit(req, res, `mfa:${getClientIp(req)}`, 20, 900_000)) {
        return;
      }
      const body = (req.body || {}) as {
        challengeId?: string;
        code?: string;
        rememberMe?: boolean;
      };
      const result = await verifyMfaChallenge({
        challengeId: String(body.challengeId || ''),
        code: String(body.code || ''),
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      setSessionCookie(req, res, result.token, body.rememberMe !== false);
      res.json({ ...result, policy: await getPublicPolicySummary() });
    })
  );

  // Unverified client-asserted SSO/ORCID logins are permanently disabled.
  app.post('/api/auth/sso', (_req, res) => {
    if (isOrySsoConfigured()) {
      res.status(400).json({
        error:
          'Direct SSO assertions are disabled. Use the Institutional SSO sign-in button to authenticate with Ory.',
      });
      return;
    }
    res.status(503).json({
      error:
        'External Institutional SSO (SAML 2.0 / OIDC) is not configured yet. Sign in with your institutional email and password instead.',
    });
  });

  // Verified ORCID OAuth 2.0 popup flow (active when ORCID_CLIENT_ID & ORCID_CLIENT_SECRET are set).
  app.get('/api/auth/orcid/url', (req, res) => {
    if (!enforceRateLimit(req, res, `orcid_url:${getClientIp(req)}`, 30, 900_000)) {
      return;
    }
    if (!isOrcidOauthConfigured()) {
      res.status(503).json({
        error: 'ORCID OAuth sign-in is not configured on this server.',
      });
      return;
    }
    const origin = resolveTrustedAppOrigin(req);
    const redirectUri = `${origin}${ORCID_CALLBACK_PATH}`;
    const { state, nonce } = createOrcidOAuthState(redirectUri);
    const https = isHttpsRequest(req);
    res.cookie(ORCID_STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: https,
      sameSite: https ? 'none' : 'lax',
      path: ORCID_CALLBACK_PATH,
      maxAge: 10 * 60 * 1000,
    });
    res.json({ url: buildOrcidAuthorizeUrl({ redirectUri, state }) });
  });

  const handleOrcidCallback = async (
    req: express.Request,
    res: express.Response
  ) => {
    const https = isHttpsRequest(req);
    res.clearCookie(ORCID_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: https,
      sameSite: https ? 'none' : 'lax',
      path: ORCID_CALLBACK_PATH,
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    if (oauthError) {
      res
        .status(400)
        .send(renderOAuthCallbackHtml(false, 'ORCID sign-in was cancelled or denied.'));
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[ORCID_STATE_COOKIE_NAME];

    const stateCheck = consumeOrcidOAuthState(state, cookieNonce);
    if (!code || !stateCheck.valid) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            false,
            'ORCID sign-in session could not be verified. Please try again.'
          )
        );
      return;
    }

    try {
      const exchanged = await exchangeOrcidCode({
        code,
        redirectUri: stateCheck.redirectUri,
      });
      if (!exchanged.ok) {
        res.status(400).send(renderOAuthCallbackHtml(false, exchanged.error));
        return;
      }
      const loginResult = await completeVerifiedOrcidLogin({
        orcidId: exchanged.orcidId,
        verifiedName: exchanged.verifiedName,
      });
      if ('error' in loginResult) {
        res
          .status(loginResult.status >= 500 ? 500 : loginResult.status)
          .send(renderOAuthCallbackHtml(false, loginResult.error));
        return;
      }
      setSessionCookie(req, res, loginResult.token, true, { partitioned: false });
      res.status(200).send(renderOAuthCallbackHtml(true));
    } catch {
      res
        .status(500)
        .send(
          renderOAuthCallbackHtml(
            false,
            'An unexpected error occurred while completing ORCID sign-in.'
          )
        );
    }
  };

  app.get(ORCID_CALLBACK_PATH, asyncHandler(handleOrcidCallback));
  app.get(`${ORCID_CALLBACK_PATH}/`, asyncHandler(handleOrcidCallback));

  // Verified Ory Network OAuth 2.0 / OIDC Institutional SSO popup flow (PKCE S256).
  app.get('/api/auth/ory/url', (req, res) => {
    if (!enforceRateLimit(req, res, `ory_url:${getClientIp(req)}`, 30, 900_000)) {
      return;
    }
    if (!isOrySsoConfigured()) {
      res.status(503).json({
        error: 'Institutional SSO (Ory) is not configured on this server.',
      });
      return;
    }
    const origin = resolveTrustedAppOrigin(req);
    const redirectUri = `${origin}${ORY_CALLBACK_PATH}`;
    const { state, nonce, codeChallenge } = createOryOAuthState(redirectUri);
    const https = isHttpsRequest(req);
    res.cookie(ORY_STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: https,
      sameSite: https ? 'none' : 'lax',
      path: ORY_CALLBACK_PATH,
      maxAge: 10 * 60 * 1000,
    });
    const loginHint =
      typeof req.query.login_hint === 'string' ? req.query.login_hint : undefined;
    res.json({
      url: buildOryAuthorizeUrl({ redirectUri, state, codeChallenge, loginHint }),
    });
  });

  const handleOryCallback = async (
    req: express.Request,
    res: express.Response
  ) => {
    const https = isHttpsRequest(req);
    res.clearCookie(ORY_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: https,
      sameSite: https ? 'none' : 'lax',
      path: ORY_CALLBACK_PATH,
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    if (oauthError) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            false,
            'Institutional sign-in was cancelled or denied.'
          )
        );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[ORY_STATE_COOKIE_NAME];

    const stateCheck = consumeOryOAuthState(state, cookieNonce);
    if (!code || !stateCheck.valid) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            false,
            'Institutional sign-in session could not be verified. Please try again.'
          )
        );
      return;
    }

    try {
      const exchanged = await exchangeOryCodeAndFetchProfile({
        code,
        redirectUri: stateCheck.redirectUri,
        codeVerifier: stateCheck.codeVerifier,
      });
      if (!exchanged.ok) {
        res.status(400).send(renderOAuthCallbackHtml(false, exchanged.error));
        return;
      }
      const loginResult = await completeVerifiedOryLogin({
        oryIdentityId: exchanged.sub,
        email: exchanged.email,
        emailVerified: exchanged.emailVerified,
        fullName: exchanged.fullName,
      });
      if ('error' in loginResult) {
        res
          .status(loginResult.status >= 500 ? 500 : loginResult.status)
          .send(renderOAuthCallbackHtml(false, loginResult.error));
        return;
      }
      setSessionCookie(req, res, loginResult.token, true, { partitioned: false });
      res.status(200).send(renderOAuthCallbackHtml(true));
    } catch {
      res
        .status(500)
        .send(
          renderOAuthCallbackHtml(
            false,
            'An unexpected error occurred while completing institutional sign-in.'
          )
        );
    }
  };

  app.get(ORY_CALLBACK_PATH, asyncHandler(handleOryCallback));
  app.get(`${ORY_CALLBACK_PATH}/`, asyncHandler(handleOryCallback));

  app.post(
    '/api/auth/forgot-password',
    asyncHandler(async (req, res) => {
      if (!enforceRateLimit(req, res, `forgot:${getClientIp(req)}`, 10, 900_000)) {
        return;
      }
      const { email } = (req.body || {}) as { email?: string };
      if (!email || typeof email !== 'string' || !email.includes('@')) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }
      const result = await requestPasswordReset(email, resolveTrustedAppOrigin(req));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/auth/reset-password',
    asyncHandler(async (req, res) => {
      if (!enforceRateLimit(req, res, `reset:${getClientIp(req)}`, 15, 900_000)) {
        return;
      }
      const { token, newPassword } = (req.body || {}) as {
        token?: string;
        newPassword?: string;
      };
      const result = await completePasswordReset({
        token: String(token || ''),
        newPassword: String(newPassword || ''),
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/auth/orcid/verify',
    asyncHandler(async (req, res) => {
    if (!enforceRateLimit(req, res, `orcid_ver:${getClientIp(req)}`, 30, 900_000)) {
      return;
    }
    const { orcidId } = (req.body || {}) as { orcidId?: string };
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
    })
  );

  app.get(
    '/api/auth/session',
    asyncHandler(async (req, res) => {
      if (!hasTrustedCsrfOrigin(req)) {
        res.status(403).json({
          authenticated: false,
          error: 'Untrusted cross-origin session check.',
        });
        return;
      }
      const resolved = await resolveSessionFromCookieOrHeader(req);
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
        policy: await getPublicPolicySummary(),
      });
    })
  );

  app.get(
    '/api/auth/me',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      res.json({ user: req.authUser, policy: await getPublicPolicySummary() });
    })
  );

  app.patch(
    '/api/auth/profile',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        role?: ResearchRoleOption;
        interests?: ResearchInterestOption[];
        orcidId?: string;
        orcidVerifiedName?: string;
        mfaEnabled?: boolean;
        onboardingCompleted?: boolean;
        organisation?: string;
        country?: string;
      };
      const updated = await updateUserProfile(req.authUser!.id, body);
      if (!updated) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }
      if ('error' in updated) {
        res.status(updated.status).json({ error: updated.error });
        return;
      }
      res.json({ user: updated, policy: await getPublicPolicySummary() });
    })
  );

  app.delete(
    '/api/auth/account',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      if (
        !enforceRateLimit(req, res, `del_acct:${req.authUser!.id}`, 10, 3600_000)
      ) {
        return;
      }
      const body = (req.body || {}) as { password?: unknown };
      const result = await deleteOwnAccount({
        userId: req.authUser!.id,
        password: typeof body.password === 'string' ? body.password : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      await revokeToken(req.authTokenJti);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ') && !hasTrustedCsrfOrigin(req)) {
        res.status(403).json({ error: 'Untrusted cross-origin logout request.' });
        return;
      }
      const resolved = await resolveSessionFromCookieOrHeader(req);
      if (resolved) {
        await revokeToken(resolved.jti);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/admin/overview',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req: AuthenticatedRequest, res) => {
      const oryEndpoints = getOryEndpoints();
      res.json({
        ...(await getAdminOverview()),
        configuration: {
          publicOrigin: getPublicAppOrigin(),
          stripeWebhookUrl: getStripeWebhookEndpointUrl(),
          stripeConfigured: isStripeConfigured(),
          stripeWebhookConfigured: isStripeWebhookConfigured(),
          stripeMode: getStripeMode(),
          sessionSecretConfigured: isSessionSecretConfigured(),
          emailConfigured: isEmailConfigured(),
          orcidOauthConfigured: isOrcidOauthConfigured(),
          orcidAuthorizeUrl: ORCID_AUTHORIZE_URL,
          orcidTokenUrl: ORCID_TOKEN_URL,
          orcidCallbackUrl: `${getPublicAppOrigin()}${ORCID_CALLBACK_PATH}`,
          institutionalSsoConfigured: isOrySsoConfigured(),
          oryAuthorizeUrl: oryEndpoints?.authorizeUrl,
          oryTokenUrl: oryEndpoints?.tokenUrl,
          oryCallbackUrl: `${getPublicAppOrigin()}${ORY_CALLBACK_PATH}`,
          databaseMode: getDatabaseMode(),
        },
      });
    })
  );

  app.patch(
    '/api/admin/users/:id/access',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { accessTier, role, mfaEnabled } = (req.body || {}) as {
        accessTier?: AuthAccessTier;
        role?: ResearchRoleOption;
        mfaEnabled?: boolean;
      };
      const updated = await adminUpdateUserAccess(req.params.id, {
        accessTier,
        role,
        mfaEnabled,
      });
      if (!updated) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ user: updated });
    })
  );

  app.patch(
    '/api/admin/policy',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        requireInstitutionalMfa?: unknown;
        allowSelfRegistration?: unknown;
        enforceOrcidForPublish?: unknown;
        defaultDataResidency?: unknown;
      };
      const policy = await adminUpdatePolicy({
        requireInstitutionalMfa: body.requireInstitutionalMfa,
        allowSelfRegistration: body.allowSelfRegistration,
        enforceOrcidForPublish: body.enforceOrcidForPublish,
        defaultDataResidency: body.defaultDataResidency,
      });
      res.json({ policy });
    })
  );

  app.post(
    '/api/admin/directories',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const result = await adminAddDirectory(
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
    })
  );

  app.delete(
    '/api/admin/directories/:domain',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const result = await adminRemoveDirectory(req.params.domain);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  // --- Token Wallet & Stripe Checkout Billing Endpoints ($3 per 1M tokens) ---
  app.get(
    '/api/tokens/wallet',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const wallet = await getUserTokenWallet(req.authUser!.id);
      if (!wallet) {
        res.status(404).json({ error: 'Token wallet not found.' });
        return;
      }
      res.json({
        ...wallet,
        pricing: {
          tokensPerPack: TOKENS_PER_PURCHASE_PACK,
          usdPerPack: USD_CENTS_PER_MILLION_TOKENS / 100,
          maxMillionsPerCheckout: MAX_MILLIONS_PER_CHECKOUT,
        },
        stripe: {
          configured: isStripeConfigured(),
          webhookConfigured: isStripeWebhookConfigured(),
          mode: getStripeMode(),
        },
      });
    })
  );

  app.post(
    '/api/tokens/checkout-session',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      if (
        !enforceRateLimit(req, res, `checkout:${getClientIp(req)}`, 30, 900_000)
      ) {
        return;
      }
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ') && !hasTrustedCsrfOrigin(req)) {
        res.status(403).json({ error: 'Untrusted cross-origin checkout request.' });
        return;
      }

      const user = req.authUser!;
      if (user.accessTier === 'administrator') {
        res.status(400).json({
          error:
            'Administrator governance accounts have unlimited access and do not purchase tokens.',
        });
        return;
      }

      const { millions } = (req.body || {}) as { millions?: unknown };
      const validated = validateCheckoutMillions(millions);
      if ('error' in validated) {
        res.status(validated.status).json({ error: validated.error });
        return;
      }

      if (!Number.isSafeInteger((user.tokenBalance ?? 0) + validated.tokensAdded)) {
        res.status(400).json({ error: 'Requested token quantity exceeds wallet limit.' });
        return;
      }

      const stripe = getStripeClient();
      if (!stripe) {
        res.status(503).json({
          error:
            'Stripe checkout is currently unavailable. Please contact the platform administrator.',
        });
        return;
      }

      const appOrigin = resolveTrustedAppOrigin(req);
      const hasDeliverableEmail = isDeliverableEmail(user.email);

      try {
        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          line_items: [
            {
              price_data: {
                currency: 'usd',
                unit_amount: USD_CENTS_PER_MILLION_TOKENS,
                product_data: {
                  name: 'SILACIA Research Tokens (1,000,000)',
                  description:
                    '1,000,000 research tokens for SILACIA Command Centre investigations ($3.00 USD per 1M).',
                },
              },
              quantity: validated.millions,
            },
          ],
          client_reference_id: user.id,
          ...(hasDeliverableEmail ? { customer_email: user.email } : {}),
          metadata: {
            product: 'silacia_token_pack',
            userId: user.id,
            millions: String(validated.millions),
            tokens: String(validated.tokensAdded),
            expectedUsdCents: String(validated.amountUsdCents),
          },
          success_url: `${appOrigin}/command-centre?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${appOrigin}/command-centre?checkout=cancelled`,
        });

        if (!session.url || !session.url.startsWith('https://checkout.stripe.com/')) {
          res.status(502).json({
            error: 'Stripe did not return a valid hosted checkout URL.',
          });
          return;
        }

        await recordPendingStripeCheckoutOrder({
          stripeSessionId: session.id,
          userId: user.id,
          millions: validated.millions,
          tokensAdded: validated.tokensAdded,
          amountUsdCents: validated.amountUsdCents,
        });

        res.json({
          sessionId: session.id,
          checkoutUrl: session.url,
          millions: validated.millions,
          tokensAdded: validated.tokensAdded,
          amountUsdCents: validated.amountUsdCents,
        });
      } catch (err) {
        const errType =
          typeof err === 'object' && err !== null && 'type' in err
            ? String((err as { type?: unknown }).type)
            : 'unknown';
        console.error('Stripe checkout session error:', errType);
        const formatted = formatStripeError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    })
  );

  app.post(
    '/api/tokens/checkout-session/verify',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      if (
        !enforceRateLimit(
          req,
          res,
          `checkout_ver:${getClientIp(req)}`,
          60,
          900_000
        )
      ) {
        return;
      }
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ') && !hasTrustedCsrfOrigin(req)) {
        res.status(403).json({ error: 'Untrusted cross-origin verify request.' });
        return;
      }

      const { sessionId: rawSessionId } = (req.body || {}) as { sessionId?: unknown };
      if (!isValidStripeSessionId(rawSessionId)) {
        res.status(400).json({ error: 'Invalid Stripe checkout session ID.' });
        return;
      }
      const sessionId = rawSessionId.trim();
      const user = req.authUser!;

      const order = await getStripeCheckoutOrder(sessionId);
      if (!order || order.userId !== user.id) {
        res.status(404).json({ error: 'Checkout session not found.' });
        return;
      }

      if (order.status === 'fulfilled') {
        res.json({
          status: 'fulfilled',
          alreadyFulfilled: true,
          tokenBalance: user.tokenBalance,
          transaction: await getTokenTransactionById(
            stripeTransactionIdForSession(sessionId)
          ),
        });
        return;
      }

      if (order.status === 'expired' || order.status === 'failed') {
        res.json({ status: order.status });
        return;
      }

      const stripe = getStripeClient();
      if (!stripe) {
        res.status(503).json({ error: 'Stripe is not configured.' });
        return;
      }

      try {
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        const ownerMatches =
          session.mode === 'payment' &&
          session.metadata?.product === 'silacia_token_pack' &&
          session.metadata?.userId === user.id &&
          (!session.client_reference_id ||
            session.client_reference_id === user.id);

        if (!ownerMatches) {
          res.status(404).json({ error: 'Checkout session not found.' });
          return;
        }

        if (session.payment_status === 'paid') {
          const paymentIntentId =
            typeof session.payment_intent === 'string'
              ? session.payment_intent
              : session.payment_intent?.id ?? null;

          const fulfilled = await fulfillVerifiedStripePayment({
            stripeSessionId: session.id,
            userId: user.id,
            paymentIntentId,
            amountTotalCents: Number(session.amount_total ?? -1),
            currency: String(session.currency || ''),
            paymentStatus: String(session.payment_status || ''),
          });

          if ('error' in fulfilled) {
            res.status(fulfilled.status).json({ error: fulfilled.error });
            return;
          }

          res.json({
            status: 'fulfilled',
            alreadyFulfilled: fulfilled.alreadyFulfilled,
            tokenBalance: fulfilled.tokenBalance,
            transaction: fulfilled.transaction,
          });
          return;
        }

        if (session.status === 'expired') {
          await expireOrFailStripeOrder(session.id, 'expired');
          res.json({ status: 'expired' });
          return;
        }

        res.json({ status: 'pending' });
      } catch (err) {
        const errType =
          typeof err === 'object' && err !== null && 'type' in err
            ? String((err as { type?: unknown }).type)
            : 'unknown';
        console.error('Stripe checkout verify error:', errType);
        const formatted = formatStripeError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    })
  );

  // --- Persistent User-Scoped Workspace Endpoints ---
  app.get(
    '/api/workspace',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const userId = req.authUser!.id;
      const [dossiers, documents, datasets] = await Promise.all([
        listUserDossiers(userId),
        listUserDocuments(userId),
        listUserDatasets(userId),
      ]);
      res.json({ dossiers, documents, datasets });
    })
  );

  app.post(
    '/api/workspace/dossiers',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { dossier } = (req.body || {}) as { dossier?: ResearchDossier };
      if (
        !dossier ||
        typeof dossier.id !== 'string' ||
        !dossier.id.trim() ||
        typeof dossier.question !== 'string' ||
        !dossier.question.trim()
      ) {
        res.status(400).json({ error: 'Valid dossier payload is required.' });
        return;
      }
      const saved = await upsertUserDossier(req.authUser!.id, dossier);
      if (!saved) {
        res
          .status(409)
          .json({ error: 'Resource ID belongs to another workspace.' });
        return;
      }
      res.json({ dossier });
    })
  );

  app.delete(
    '/api/workspace/dossiers/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const deleted = await deleteUserDossier(req.authUser!.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Dossier not found.' });
        return;
      }
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/workspace/documents',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { document } = (req.body || {}) as { document?: LibraryDocument };
      if (
        !document ||
        typeof document.id !== 'string' ||
        !document.id.trim() ||
        typeof document.title !== 'string' ||
        !document.title.trim()
      ) {
        res.status(400).json({ error: 'Valid document payload is required.' });
        return;
      }
      const saved = await upsertUserDocument(req.authUser!.id, document);
      if (!saved) {
        res
          .status(409)
          .json({ error: 'Resource ID belongs to another workspace.' });
        return;
      }
      res.json({ document });
    })
  );

  app.delete(
    '/api/workspace/documents/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const deleted = await deleteUserDocument(req.authUser!.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/workspace/datasets',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const { dataset } = (req.body || {}) as { dataset?: DatasetRecord };
      if (
        !dataset ||
        typeof dataset.id !== 'string' ||
        !dataset.id.trim() ||
        typeof dataset.name !== 'string' ||
        !dataset.name.trim() ||
        !Array.isArray(dataset.columns) ||
        !Array.isArray(dataset.rows)
      ) {
        res.status(400).json({ error: 'Valid dataset payload is required.' });
        return;
      }
      const saved = await upsertUserDataset(req.authUser!.id, dataset);
      if (!saved) {
        res
          .status(409)
          .json({ error: 'Resource ID belongs to another workspace.' });
        return;
      }
      res.json({ dataset });
    })
  );

  app.delete(
    '/api/workspace/datasets/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const deleted = await deleteUserDataset(req.authUser!.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Dataset not found.' });
        return;
      }
      res.json({ ok: true });
    })
  );

  // Federated & Multilingual Discovery
  app.post(
    '/api/discover',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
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
    })
  );

  // Standalone Candidate Research Gap Discovery
  app.post(
    '/api/gaps/discover',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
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
    })
  );

  // African Intelligence Observatory (54 Countries Live World Bank + OpenAlex)
  app.post(
    '/api/observatory/country',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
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
    })
  );

  // African Intelligence Observatory Multi-Country Comparison
  app.post(
    '/api/observatory/compare',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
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
    })
  );

  // Document Ingestion & RAG Chunking
  app.post(
    '/api/library/ingest',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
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

      const saved = await upsertUserDocument(req.authUser!.id, doc);
      if (!saved) {
        res
          .status(409)
          .json({ error: 'Resource ID belongs to another workspace.' });
        return;
      }
      res.json({ document: doc });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
    })
  );

  // Autonomous Research Council Stream
  app.post(
    '/api/research/stream',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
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
          : await listUserDocuments(userId);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (payload: unknown) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      const captured: {
        event: {
          type: 'complete';
          dossier: ResearchDossier;
          [key: string]: unknown;
        } | null;
      } = { event: null };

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
              captured.event = event as unknown as {
                type: 'complete';
                dossier: ResearchDossier;
                [key: string]: unknown;
              };
              return;
            }
            sendEvent(event);
          }
        );

        if (captured.event) {
          const dossier = captured.event.dossier;
          const charge = await chargeCompletedResearchTokens({
            userId,
            accessTier: req.authUser!.accessTier,
            methodology,
            africaFirst,
            multilingual,
            dossier,
          });
          dossier.tokenCost = charge.tokenCost;
          dossier.tokenLevelLabel = charge.levelLabel;
          const saved = await upsertUserDossier(userId, dossier);
          if (!saved) {
            dossier.id = `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            await upsertUserDossier(userId, dossier);
          }
          sendEvent({
            ...captured.event,
            dossier,
            tokenCost: charge.tokenCost,
            tokenBalance: charge.tokenBalance,
          });
        }
      } catch (err) {
        const formatted = formatGeminiError(err);
        sendEvent({ type: 'error', message: formatted.message });
      } finally {
        res.end();
      }
    })
  );

  // Computational Data Lab Interpretation
  app.post(
    '/api/datalab/analyze',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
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
    })
  );

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 0;
      if (status === 400) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      if (status === 413) {
        res.status(413).json({ error: 'Request payload is too large.' });
        return;
      }
      const errName = err instanceof Error ? err.name : 'UnknownError';
      const errCode =
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        typeof (err as { code?: unknown }).code === 'string'
          ? (err as { code: string }).code
          : 'none';
      console.error(`API request error (${errName}, code=${errCode})`);
      res.status(500).json({ error: 'An unexpected server error occurred.' });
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
