import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import type Stripe from 'stripe';
import { federatedDiscover } from './server/discovery.ts';
import {
  detectCandidateGaps,
  runAutonomousResearchPipeline,
} from './server/agents.ts';
import {
  formatGeminiError,
  generateAiText,
  getActiveAiProvider,
  getGeminiClient,
  isGeminiConfigured,
  withRetry,
} from './server/gemini.ts';
import {
  getDeepSeekKeyCount,
  getDeepSeekModel,
  isDeepSeekConfigured,
  verifyDeepSeekKeys,
  type DeepSeekVerificationStatus,
} from './server/deepseek.ts';
import { chunkDocumentText } from './server/rag.ts';
import { getCountryObservatoryProfile } from './server/observatory.ts';
import {
  adminAddDirectory,
  adminRemoveDirectory,
  adminUpdatePolicy,
  adminUpdateUserAccess,
  assertSessionSecretReady,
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
  linkVerifiedOrcidToUser,
  loginWithCredentials,
  parseCookies,
  registerResearcherAccount,
  requestEmailVerificationCode,
  requestPasswordReset,
  requireAdmin,
  requireAuth,
  resolveSessionFromCookie,
  revokeToken,
  setSessionCookie,
  unlinkOrcidFromUser,
  updateUserProfile,
  verifyEmailAndGrantWelcomeBonus,
  verifyMfaChallenge,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  getEmailFrom,
  isDeliverableEmail,
  isEmailConfigured,
  sendTestEmail,
} from './server/email.ts';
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
import {
  checkRateLimit,
  getClientIp,
  isTrustedProxyEnabled,
} from './server/rateLimit.ts';
import {
  MAX_DOCUMENT_RAW_TEXT_CHARS,
  assertDatabaseReady,
  checkWorkspaceQuota,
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
  verifyDatabaseSchema,
} from './server/db.ts';
import {
  ENDPOINT_TOKEN_COSTS,
  MAX_MILLIONS_PER_CHECKOUT,
  MAX_RESEARCH_TOKENS,
  TOKENS_PER_PURCHASE_PACK,
  USD_CENTS_PER_MILLION_TOKENS,
  calculateCompletedResearchTokenCost,
  calculatePartialFailedResearchCost,
  expireOrFailStripeOrder,
  fulfillVerifiedStripePayment,
  getUserTokenWallet,
  recordPendingStripeCheckoutOrder,
  reserveEndpointTokens,
  reserveTokensForRun,
  settleEndpointTokens,
  settleTokensForRun,
  stripeTransactionIdForSession,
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

function sendOAuthPopupHtml(
  res: express.Response,
  status: number,
  success: boolean,
  errorMessage?: string
): void {
  const safeStatus = status >= 500 ? 500 : status;
  const cspNonce = crypto.randomBytes(16).toString('base64');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'nonce-${cspNonce}'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`
  );
  res
    .status(safeStatus)
    .send(renderOAuthCallbackHtml(success, errorMessage, cspNonce));
}

export interface CreateAppOptions {
  includeFrontend?: boolean;
  schemaReady?: boolean;
  recheckSchema?: () => Promise<{ ready: boolean; missing: string[] }>;
  deepseekStatus?: DeepSeekVerificationStatus;
}

export async function createApp(
  options: CreateAppOptions = {}
): Promise<express.Express> {
  let schemaReady = options.schemaReady ?? true;
  let lastSchemaCheckAt = 0;
  let inFlightSchemaCheck: Promise<boolean> | null = null;
  const deepseekStatus: DeepSeekVerificationStatus =
    options.deepseekStatus ??
    (isDeepSeekConfigured() ? 'active' : 'unconfigured');
  const isProd = process.env.NODE_ENV === 'production';
  const app = express();
  app.set('trust proxy', isTrustedProxyEnabled() ? 1 : false);
  app.disable('x-powered-by');

  app.use(
    helmet({
      frameguard: isProd ? { action: 'deny' } : false,
      hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: isProd ? ["'self'"] : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: isProd ? ["'self'"] : ["'self'", 'ws:', 'wss:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: isProd
            ? ["'none'"]
            : [
                "'self'",
                'https://aistudio.google.com',
                'https://*.aistudio.google.com',
                'https://*.googleusercontent.com',
              ],
        },
      },
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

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

  // Route-specific body limits must run before the default 1 MB JSON parser.
  app.use('/api/library/ingest', express.json({ limit: '5mb' }));
  app.use('/api/workspace/dossiers', express.json({ limit: '2mb' }));
  app.use('/api/workspace/documents', express.json({ limit: '2mb' }));
  app.use('/api/workspace/datasets', express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '1mb' }));

  const resolveSchemaReady = async (): Promise<boolean> => {
    if (schemaReady) return true;
    const checker = options.recheckSchema;
    if (!checker) return false;
    const now = Date.now();
    if (now - lastSchemaCheckAt < 5_000) {
      return inFlightSchemaCheck ? inFlightSchemaCheck : false;
    }
    if (!inFlightSchemaCheck) {
      lastSchemaCheckAt = now;
      inFlightSchemaCheck = checker()
        .then((result) => {
          if (result.ready) {
            schemaReady = true;
            console.log(
              '[SILACIA] Database schema verified — metered API routes enabled.'
            );
          }
          return schemaReady;
        })
        .catch(() => false)
        .finally(() => {
          inFlightSchemaCheck = null;
        });
    }
    return inFlightSchemaCheck;
  };

  const ensureSchemaReady = async (res: express.Response): Promise<boolean> => {
    if (!(await resolveSchemaReady())) {
      res.status(503).json({
        error:
          'Database schema setup is incomplete. Run the latest database migration before using this feature.',
      });
      return false;
    }
    return true;
  };

  const enforceRateLimit = async (
    _req: express.Request,
    res: express.Response,
    bucket: string,
    limit: number,
    windowMs: number
  ): Promise<boolean> => {
    if (!(await ensureSchemaReady(res))) {
      return false;
    }
    const result = await checkRateLimit({ key: bucket, limit, windowMs });
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
      return false;
    }
    return true;
  };

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const ready = await resolveSchemaReady();
      res.json({
        ok: ready,
        status: ready ? 'operational' : 'degraded',
        timestamp: new Date().toISOString(),
      });
    })
  );

  // --- Research Intelligence Gateway & RBAC Endpoints ---
  app.get(
    '/api/auth/status',
    asyncHandler(async (_req, res) => {
      res.json(await getAuthGatewayStatus());
    })
  );

  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      const regLimit = isProd ? 10 : 50;
      if (
        !(await enforceRateLimit(req, res, `reg:${getClientIp(req)}`, regLimit, 3600_000))
      ) {
        return;
      }
      const body = (req.body || {}) as {
        fullName?: string;
        email?: string;
        password?: string;
        country?: string;
        organisation?: string;
        role?: ResearchRoleOption;
      };
      const result = await registerResearcherAccount({
        fullName: String(body.fullName || ''),
        email: String(body.email || ''),
        password: String(body.password || ''),
        country: String(body.country || 'South Africa'),
        organisation: String(body.organisation || ''),
        role: body.role || 'Academic researcher',
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      setSessionCookie(req, res, result.token, true);
      res.json({
        user: result.user,
        policy: await getPublicPolicySummary(),
        emailVerificationRequired: result.emailVerificationRequired,
        verificationEmailSent: result.verificationEmailSent,
        ...(result.verificationChallengeId
          ? { verificationChallengeId: result.verificationChallengeId }
          : {}),
      });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const ip = getClientIp(req);
      if (!(await enforceRateLimit(req, res, `login_ip:${ip}`, 30, 900_000))) {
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
        !(await enforceRateLimit(req, res, `login_email:${normalizedEmail}`, 15, 900_000))
      ) {
        return;
      }
      const accessTier: AuthAccessTier =
        body.accessTier === 'administrator' || body.accessTier === 'institutional'
          ? body.accessTier
          : 'individual';
      const result = await loginWithCredentials({
        email: normalizedEmail,
        password: String(body.password || ''),
        accessTier,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      if ('token' in result) {
        setSessionCookie(req, res, result.token, body.rememberMe !== false);
        res.json({
          user: result.user,
          mfaRequired: false,
          policy: await getPublicPolicySummary(),
        });
        return;
      }
      res.json({
        mfaRequired: true,
        challengeId: result.challengeId,
        email: result.email,
        policy: await getPublicPolicySummary(),
      });
    })
  );

  app.post(
    '/api/auth/mfa/verify',
    asyncHandler(async (req, res) => {
      if (!(await enforceRateLimit(req, res, `mfa:${getClientIp(req)}`, 20, 900_000))) {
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
      res.json({ user: result.user, policy: await getPublicPolicySummary() });
    })
  );

  app.post(
    '/api/auth/email/send-verification',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const userId = req.authUser!.id;
      if (
        !(await enforceRateLimit(req, res, `email_verify_send:${userId}`, 5, 900_000)) ||
        !(await enforceRateLimit(
          req,
          res,
          `email_verify_send_ip:${getClientIp(req)}`,
          15,
          900_000
        ))
      ) {
        return;
      }
      const result = await requestEmailVerificationCode(userId);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/auth/email/verify',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const userId = req.authUser!.id;
      if (
        !(await enforceRateLimit(req, res, `email_verify:${userId}`, 15, 900_000))
      ) {
        return;
      }
      const body = (req.body || {}) as { code?: unknown; challengeId?: unknown };
      const result = await verifyEmailAndGrantWelcomeBonus({
        userId,
        code: typeof body.code === 'string' ? body.code : '',
        challengeId:
          typeof body.challengeId === 'string' ? body.challengeId : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        ...result,
        policy: await getPublicPolicySummary(),
      });
    })
  );

  // Verified ORCID OAuth 2.0 popup flow (sign-in or ?mode=link for an existing account).
  app.get(
    '/api/auth/orcid/url',
    asyncHandler(async (req, res) => {
      const isLinkMode = req.query.mode === 'link';
      let linkUserId: string | null = null;

      if (isLinkMode) {
        const session = await resolveSessionFromCookie(req);
        if (!session) {
          res.status(401).json({ error: 'Authentication required to link ORCID.' });
          return;
        }
        if (!hasTrustedCsrfOrigin(req)) {
          res.status(403).json({ error: 'Cross-site request blocked.' });
          return;
        }
        linkUserId = session.user.id;
        if (!(await enforceRateLimit(req, res, `orcid_url:${linkUserId}`, 30, 900_000))) {
          return;
        }
      } else {
        if (
          !(await enforceRateLimit(
            req,
            res,
            `orcid_url:${getClientIp(req)}`,
            30,
            900_000
          ))
        ) {
          return;
        }
      }

      if (!isOrcidOauthConfigured()) {
        res.status(503).json({
          error: 'ORCID OAuth sign-in is not configured on this server.',
        });
        return;
      }
      const origin = resolveTrustedAppOrigin(req);
      const redirectUri = `${origin}${ORCID_CALLBACK_PATH}`;
      const { state, nonce } = await createOrcidOAuthState({
        redirectUri,
        mode: isLinkMode ? 'link' : 'login',
        userId: linkUserId,
      });
      const https = isHttpsRequest(req);
      res.cookie(ORCID_STATE_COOKIE_NAME, nonce, {
        httpOnly: true,
        secure: https,
        sameSite: https ? 'none' : 'lax',
        path: ORCID_CALLBACK_PATH,
        maxAge: 10 * 60 * 1000,
      });
      res.json({ url: buildOrcidAuthorizeUrl({ redirectUri, state }) });
    })
  );

  app.delete(
    '/api/auth/orcid',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      if (
        !(await enforceRateLimit(
          req,
          res,
          `orcid_unlink:${req.authUser!.id}`,
          20,
          900_000
        ))
      ) {
        return;
      }
      const result = await unlinkOrcidFromUser(req.authUser!.id);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ user: result.user, policy: await getPublicPolicySummary() });
    })
  );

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

    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    if (oauthError) {
      sendOAuthPopupHtml(res, 400, false, 'ORCID sign-in was cancelled or denied.');
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[ORCID_STATE_COOKIE_NAME];

    try {
      const stateCheck = await consumeOrcidOAuthState(state, cookieNonce);
      if (!code || !stateCheck.valid) {
        sendOAuthPopupHtml(
          res,
          400,
          false,
          'ORCID sign-in session could not be verified. Please try again.'
        );
        return;
      }

      const exchanged = await exchangeOrcidCode({
        code,
        redirectUri: stateCheck.redirectUri,
      });
      if (!exchanged.ok) {
        sendOAuthPopupHtml(res, 400, false, exchanged.error);
        return;
      }

      if (stateCheck.mode === 'link') {
        if (!stateCheck.userId) {
          sendOAuthPopupHtml(res, 400, false, 'ORCID link session is invalid.');
          return;
        }
        const linked = await linkVerifiedOrcidToUser({
          userId: stateCheck.userId,
          orcidId: exchanged.orcidId,
          verifiedName: exchanged.verifiedName,
        });
        if ('error' in linked) {
          sendOAuthPopupHtml(res, linked.status, false, linked.error);
          return;
        }
        sendOAuthPopupHtml(res, 200, true);
        return;
      }

      const loginResult = await completeVerifiedOrcidLogin({
        orcidId: exchanged.orcidId,
        verifiedName: exchanged.verifiedName,
      });
      if ('error' in loginResult) {
        sendOAuthPopupHtml(res, loginResult.status, false, loginResult.error);
        return;
      }
      setSessionCookie(req, res, loginResult.token, true, { partitioned: false });
      sendOAuthPopupHtml(res, 200, true);
    } catch {
      sendOAuthPopupHtml(
        res,
        500,
        false,
        'An unexpected error occurred while completing ORCID authentication.'
      );
    }
  };

  app.get(ORCID_CALLBACK_PATH, asyncHandler(handleOrcidCallback));
  app.get(`${ORCID_CALLBACK_PATH}/`, asyncHandler(handleOrcidCallback));

  // Verified Ory Network OAuth 2.0 / OIDC Institutional SSO popup flow (PKCE S256).
  app.get(
    '/api/auth/ory/url',
    asyncHandler(async (req, res) => {
      if (
        !(await enforceRateLimit(req, res, `ory_url:${getClientIp(req)}`, 30, 900_000))
      ) {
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
      const { state, nonce, codeChallenge } = await createOryOAuthState(redirectUri);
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
    })
  );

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

    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    if (oauthError) {
      sendOAuthPopupHtml(
        res,
        400,
        false,
        'Institutional sign-in was cancelled or denied.'
      );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[ORY_STATE_COOKIE_NAME];

    try {
      const stateCheck = await consumeOryOAuthState(state, cookieNonce);
      if (!code || !stateCheck.valid) {
        sendOAuthPopupHtml(
          res,
          400,
          false,
          'Institutional sign-in session could not be verified. Please try again.'
        );
        return;
      }

      const exchanged = await exchangeOryCodeAndFetchProfile({
        code,
        redirectUri: stateCheck.redirectUri,
        codeVerifier: stateCheck.codeVerifier,
      });
      if (!exchanged.ok) {
        sendOAuthPopupHtml(res, 400, false, exchanged.error);
        return;
      }
      const loginResult = await completeVerifiedOryLogin({
        oryIdentityId: exchanged.sub,
        email: exchanged.email,
        emailVerified: exchanged.emailVerified,
        fullName: exchanged.fullName,
      });
      if ('error' in loginResult) {
        sendOAuthPopupHtml(res, loginResult.status, false, loginResult.error);
        return;
      }
      setSessionCookie(req, res, loginResult.token, true, { partitioned: false });
      sendOAuthPopupHtml(res, 200, true);
    } catch {
      sendOAuthPopupHtml(
        res,
        500,
        false,
        'An unexpected error occurred while completing institutional sign-in.'
      );
    }
  };

  app.get(ORY_CALLBACK_PATH, asyncHandler(handleOryCallback));
  app.get(`${ORY_CALLBACK_PATH}/`, asyncHandler(handleOryCallback));

  app.post(
    '/api/auth/forgot-password',
    asyncHandler(async (req, res) => {
      if (
        !(await enforceRateLimit(req, res, `forgot:${getClientIp(req)}`, 10, 900_000))
      ) {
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
      if (
        !(await enforceRateLimit(req, res, `reset:${getClientIp(req)}`, 15, 900_000))
      ) {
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
      clearSessionCookie(req, res);
      res.json(result);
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
      const resolved = await resolveSessionFromCookie(req);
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
        mfaEnabled?: boolean;
        onboardingCompleted?: boolean;
        organisation?: string;
        country?: string;
      };
      const updated = await updateUserProfile(req.authUser!.id, {
        role: body.role,
        interests: body.interests,
        mfaEnabled: body.mfaEnabled,
        onboardingCompleted: body.onboardingCompleted,
        organisation: body.organisation,
        country: body.country,
      });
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
        !(await enforceRateLimit(
          req,
          res,
          `del_acct:${req.authUser!.id}`,
          10,
          3600_000
        ))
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
      if (!hasTrustedCsrfOrigin(req)) {
        res.status(403).json({ error: 'Untrusted cross-origin logout request.' });
        return;
      }
      const resolved = await resolveSessionFromCookie(req);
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
          emailFrom: getEmailFrom(),
          orcidOauthConfigured: isOrcidOauthConfigured(),
          orcidAuthorizeUrl: ORCID_AUTHORIZE_URL,
          orcidTokenUrl: ORCID_TOKEN_URL,
          orcidCallbackUrl: `${getPublicAppOrigin()}${ORCID_CALLBACK_PATH}`,
          institutionalSsoConfigured: isOrySsoConfigured(),
          oryAuthorizeUrl: oryEndpoints?.authorizeUrl,
          oryTokenUrl: oryEndpoints?.tokenUrl,
          oryCallbackUrl: `${getPublicAppOrigin()}${ORY_CALLBACK_PATH}`,
          supabaseConfigured: isSupabaseConfigured(),
          databaseMode: getDatabaseMode(),
          schemaReady: await resolveSchemaReady(),
          geminiConfigured: isGeminiConfigured(),
          aiPrimaryProvider: getActiveAiProvider(),
          deepseekConfigured: isDeepSeekConfigured(),
          deepseekKeyCount: getDeepSeekKeyCount(),
          deepseekStatus,
          deepseekModel: getDeepSeekModel(),
        },
      });
    })
  );

  app.post(
    '/api/admin/email/test',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const admin = req.authUser!;
      if (
        !(await enforceRateLimit(req, res, `email_test:${admin.id}`, 5, 900_000))
      ) {
        return;
      }
      if (!isEmailConfigured()) {
        res.status(503).json({
          error: 'Email delivery is not configured yet (RESEND_API_KEY missing).',
        });
        return;
      }
      const sent = await sendTestEmail({
        to: admin.email,
        fullName: admin.fullName,
      });
      if (!sent.ok) {
        res.status(502).json({ error: sent.error });
        return;
      }
      res.json({ ok: true, to: admin.email, from: getEmailFrom() });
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
      };
      const policy = await adminUpdatePolicy({
        requireInstitutionalMfa: body.requireInstitutionalMfa,
        allowSelfRegistration: body.allowSelfRegistration,
        enforceOrcidForPublish: body.enforceOrcidForPublish,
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
        welcomeBonusGranted: Boolean(req.authUser!.welcomeBonusGranted),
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
        !(await enforceRateLimit(
          req,
          res,
          `checkout:${req.authUser!.id}`,
          30,
          900_000
        ))
      ) {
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
        !(await enforceRateLimit(
          req,
          res,
          `checkout_ver:${req.authUser!.id}`,
          60,
          900_000
        ))
      ) {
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
      const userId = req.authUser!.id;
      if (!(await enforceRateLimit(req, res, `ws_write:${userId}`, 60, 900_000))) {
        return;
      }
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
      const quota = await checkWorkspaceQuota({
        userId,
        kind: 'dossier',
        itemId: dossier.id,
        itemBytes: Buffer.byteLength(JSON.stringify(dossier), 'utf8'),
      });
      if (!quota.ok) {
        res.status(413).json({ error: quota.error });
        return;
      }
      const saved = await upsertUserDossier(userId, dossier);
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
      const userId = req.authUser!.id;
      if (!(await enforceRateLimit(req, res, `ws_write:${userId}`, 60, 900_000))) {
        return;
      }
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
      if (
        typeof document.rawText === 'string' &&
        document.rawText.length > MAX_DOCUMENT_RAW_TEXT_CHARS
      ) {
        res.status(413).json({
          error: `Document text exceeds the ${MAX_DOCUMENT_RAW_TEXT_CHARS.toLocaleString()}-character limit.`,
        });
        return;
      }
      const quota = await checkWorkspaceQuota({
        userId,
        kind: 'document',
        itemId: document.id,
        itemBytes: Buffer.byteLength(JSON.stringify(document), 'utf8'),
      });
      if (!quota.ok) {
        res.status(413).json({ error: quota.error });
        return;
      }
      const saved = await upsertUserDocument(userId, document);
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
      const userId = req.authUser!.id;
      if (!(await enforceRateLimit(req, res, `ws_write:${userId}`, 60, 900_000))) {
        return;
      }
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
      const quota = await checkWorkspaceQuota({
        userId,
        kind: 'dataset',
        itemId: dataset.id,
        itemBytes: Buffer.byteLength(JSON.stringify(dataset), 'utf8'),
      });
      if (!quota.ok) {
        res.status(413).json({ error: quota.error });
        return;
      }
      const saved = await upsertUserDataset(userId, dataset);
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
      const user = req.authUser!;
      if (!(await enforceRateLimit(req, res, `discover:${user.id}`, 30, 900_000))) {
        return;
      }
      let reservationId: string | null = null;
      let settled = false;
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
        } = (req.body || {}) as {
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

        if (!query || typeof query !== 'string' || !query.trim()) {
          res.status(400).json({ error: 'A search query is required.' });
          return;
        }

        const safeLangs: Array<'en' | 'fr' | 'pt' | 'ar'> = Array.isArray(
          languages
        )
          ? languages.filter(
              (l): l is 'en' | 'fr' | 'pt' | 'ar' =>
                l === 'en' || l === 'fr' || l === 'pt' || l === 'ar'
            )
          : ['en'];
        if (safeLangs.length === 0) safeLangs.push('en');
        const nonEnLangs = multilingual
          ? safeLangs.filter((l) => l === 'fr' || l === 'pt' || l === 'ar')
          : [];
        const mayUseAi = Boolean(includeWebGrounding) || nonEnLangs.length > 0;
        const refId = `disc_${crypto.randomBytes(6).toString('hex')}`;

        if (mayUseAi) {
          if (!(await ensureSchemaReady(res))) return;
          const reservation = await reserveEndpointTokens({
            userId: user.id,
            accessTier: user.accessTier,
            amount: ENDPOINT_TOKEN_COSTS.discoverAi,
            kind: 'discover_ai',
            referenceId: refId,
          });
          if (!reservation.ok) {
            if (reservation.reason === 'CONCURRENT_LIMIT') {
              res.status(429).json({
                code: 'CONCURRENT_RUN_LIMIT',
                error: 'Too many AI discovery searches are running concurrently.',
              });
              return;
            }
            res.status(402).json({
              code: 'INSUFFICIENT_TOKENS',
              error: `Insufficient token balance (${reservation.tokenBalance.toLocaleString()} tokens). AI-assisted discovery requires ${ENDPOINT_TOKEN_COSTS.discoverAi} tokens.`,
              tokenBalance: reservation.tokenBalance,
            });
            return;
          }
          reservationId = reservation.reservationId;
        }

        const result = await federatedDiscover({
          queries: [query.trim()],
          africaFirst: Boolean(africaFirst),
          includeOpenAlex: Boolean(includeOpenAlex),
          includeCrossref: Boolean(includeCrossref),
          includeArxiv: Boolean(includeArxiv),
          includeWebGrounding: Boolean(includeWebGrounding),
          multilingual: Boolean(multilingual),
          languages: safeLangs,
          maxResults: Math.max(1, Math.min(30, Number(maxResults) || 18)),
        });

        let billing: { tokenCost?: number; tokenBalance?: number } = {};
        if (reservationId) {
          const actualCost =
            result.modelCalls > 0 ? ENDPOINT_TOKEN_COSTS.discoverAi : 0;
          const settlement = await settleEndpointTokens({
            reservationId,
            actualCost,
            referenceId: refId,
            description:
              actualCost > 0
                ? `AI-assisted discovery: "${query.trim().slice(0, 80)}"`
                : 'Released discovery reservation (no AI call)',
          });
          settled = true;
          billing = {
            tokenCost: settlement.tokenCost,
            tokenBalance: settlement.exempt ? undefined : settlement.tokenBalance,
          };
        }

        res.json({
          sources: result.sources,
          briefingNotes: result.briefingNotes,
          translatedQueries: result.translatedQueries,
          ...billing,
        });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      } finally {
        if (reservationId && !settled) {
          await settleEndpointTokens({
            reservationId,
            actualCost: 0,
            referenceId: 'disc_refund',
            description: 'Refunded failed discovery reservation',
          }).catch(() => {});
        }
      }
    })
  );

  // Standalone Candidate Research Gap Discovery
  app.post(
    '/api/gaps/discover',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const user = req.authUser!;
      if (!(await enforceRateLimit(req, res, `gaps:${user.id}`, 20, 900_000))) {
        return;
      }
      if (!(await ensureSchemaReady(res))) return;
      let reservationId: string | null = null;
      let settled = false;
      try {
        const { query, africaFirst = true } = (req.body || {}) as {
          query?: string;
          africaFirst?: boolean;
        };
        if (!query || typeof query !== 'string' || !query.trim()) {
          res.status(400).json({ error: 'A research topic query is required.' });
          return;
        }
        const refId = `gap_${crypto.randomBytes(6).toString('hex')}`;
        const reservation = await reserveEndpointTokens({
          userId: user.id,
          accessTier: user.accessTier,
          amount: ENDPOINT_TOKEN_COSTS.gapDiscovery,
          kind: 'gap_discovery',
          referenceId: refId,
        });
        if (!reservation.ok) {
          res
            .status(reservation.reason === 'CONCURRENT_LIMIT' ? 429 : 402)
            .json({
              code:
                reservation.reason === 'CONCURRENT_LIMIT'
                  ? 'CONCURRENT_RUN_LIMIT'
                  : 'INSUFFICIENT_TOKENS',
              error:
                reservation.reason === 'CONCURRENT_LIMIT'
                  ? 'Too many gap discovery requests are running concurrently.'
                  : `Insufficient token balance (${reservation.tokenBalance.toLocaleString()} tokens). Gap discovery requires ${ENDPOINT_TOKEN_COSTS.gapDiscovery} tokens.`,
              tokenBalance: reservation.tokenBalance,
            });
          return;
        }
        reservationId = reservation.reservationId;

        const discovered = await federatedDiscover({
          queries: [query.trim()],
          africaFirst: Boolean(africaFirst),
          includeOpenAlex: true,
          includeCrossref: true,
          includeArxiv: true,
          includeWebGrounding: false,
          maxResults: 14,
        });

        let modelCalled = false;
        const candidateGaps =
          discovered.sources.length > 0
            ? await detectCandidateGaps(query.trim(), discovered.sources, () => {
                modelCalled = true;
              })
            : [];

        const actualCost = modelCalled ? ENDPOINT_TOKEN_COSTS.gapDiscovery : 0;
        const settlement = await settleEndpointTokens({
          reservationId,
          actualCost,
          referenceId: refId,
          description:
            actualCost > 0
              ? `Candidate gap discovery: "${query.trim().slice(0, 80)}"`
              : 'Released gap discovery reservation (no sources retrieved)',
        });
        settled = true;

        res.json({
          sources: discovered.sources,
          candidateGaps,
          tokenCost: settlement.tokenCost,
          ...(settlement.exempt ? {} : { tokenBalance: settlement.tokenBalance }),
        });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      } finally {
        if (reservationId && !settled) {
          await settleEndpointTokens({
            reservationId,
            actualCost: 0,
            referenceId: 'gap_refund',
            description: 'Refunded failed gap discovery reservation',
          }).catch(() => {});
        }
      }
    })
  );

  // African Intelligence Observatory (54 Countries Live World Bank + OpenAlex + optional AI brief)
  app.post(
    '/api/observatory/country',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const user = req.authUser!;
      if (
        !(await enforceRateLimit(req, res, `obs_country:${user.id}`, 40, 900_000))
      ) {
        return;
      }
      let reservationId: string | null = null;
      let settled = false;
      try {
        const { iso3, includeBrief = false } = (req.body || {}) as {
          iso3?: string;
          includeBrief?: boolean;
        };
        const country = AFRICAN_COUNTRIES.find(
          (c) => c.iso3.toUpperCase() === String(iso3 || '').toUpperCase()
        );
        if (!country) {
          res.status(404).json({ error: 'African country ISO3 code not found.' });
          return;
        }
        const refId = `obs_${country.iso3}_${crypto.randomBytes(4).toString('hex')}`;
        if (includeBrief) {
          if (!(await ensureSchemaReady(res))) return;
          const reservation = await reserveEndpointTokens({
            userId: user.id,
            accessTier: user.accessTier,
            amount: ENDPOINT_TOKEN_COSTS.observatoryBrief,
            kind: 'observatory_brief',
            referenceId: refId,
          });
          if (!reservation.ok) {
            res
              .status(reservation.reason === 'CONCURRENT_LIMIT' ? 429 : 402)
              .json({
                code:
                  reservation.reason === 'CONCURRENT_LIMIT'
                    ? 'CONCURRENT_RUN_LIMIT'
                    : 'INSUFFICIENT_TOKENS',
                error:
                  reservation.reason === 'CONCURRENT_LIMIT'
                    ? 'Too many country intelligence briefs are generating concurrently.'
                    : `Insufficient token balance (${reservation.tokenBalance.toLocaleString()} tokens). Country AI briefs require ${ENDPOINT_TOKEN_COSTS.observatoryBrief} tokens.`,
                tokenBalance: reservation.tokenBalance,
              });
            return;
          }
          reservationId = reservation.reservationId;
        }

        const profile = await getCountryObservatoryProfile(
          country,
          Boolean(includeBrief)
        );

        if (reservationId) {
          const actualCost = profile.intelligenceBrief
            ? ENDPOINT_TOKEN_COSTS.observatoryBrief
            : 0;
          const settlement = await settleEndpointTokens({
            reservationId,
            actualCost,
            referenceId: refId,
            description:
              actualCost > 0
                ? `Observatory AI brief: ${country.name}`
                : 'Refunded observatory brief (generation unavailable)',
          });
          settled = true;
          res.json({
            ...profile,
            tokenCost: settlement.tokenCost,
            ...(settlement.exempt ? {} : { tokenBalance: settlement.tokenBalance }),
          });
          return;
        }

        res.json(profile);
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      } finally {
        if (reservationId && !settled) {
          await settleEndpointTokens({
            reservationId,
            actualCost: 0,
            referenceId: 'obs_refund',
            description: 'Refunded failed observatory brief reservation',
          }).catch(() => {});
        }
      }
    })
  );

  // African Intelligence Observatory Multi-Country Comparison (World Bank + OpenAlex only)
  app.post(
    '/api/observatory/compare',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const user = req.authUser!;
      if (
        !(await enforceRateLimit(req, res, `obs_compare:${user.id}`, 30, 900_000))
      ) {
        return;
      }
      try {
        const { iso3List } = (req.body || {}) as { iso3List?: string[] };
        const selected = (Array.isArray(iso3List) ? iso3List : [])
          .slice(0, 3)
          .map((code) =>
            AFRICAN_COUNTRIES.find(
              (c) => c.iso3.toUpperCase() === String(code || '').toUpperCase()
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

  // Document Ingestion & RAG Chunking (5 MB upload body limit)
  app.post(
    '/api/library/ingest',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const user = req.authUser!;
      if (!(await enforceRateLimit(req, res, `ingest:${user.id}`, 20, 900_000))) {
        return;
      }
      let reservationId: string | null = null;
      let settled = false;
      try {
        const {
          title,
          fileName,
          mimeType,
          collection = 'Institutional Repository',
          textContent,
          base64Content,
        } = (req.body || {}) as {
          title?: string;
          fileName?: string;
          mimeType?: string;
          collection?: string;
          textContent?: string;
          base64Content?: string;
        };

        let extractedText = typeof textContent === 'string' ? textContent.trim() : '';
        if (extractedText.length > MAX_DOCUMENT_RAW_TEXT_CHARS) {
          res.status(413).json({
            error: `Document text exceeds the ${MAX_DOCUMENT_RAW_TEXT_CHARS.toLocaleString()}-character limit.`,
          });
          return;
        }

        const docId = `doc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const preQuota = await checkWorkspaceQuota({
          userId: user.id,
          kind: 'document',
          itemId: docId,
          itemBytes: extractedText
            ? Buffer.byteLength(extractedText, 'utf8') + 4096
            : 4096,
        });
        if (!preQuota.ok) {
          res.status(413).json({ error: preQuota.error });
          return;
        }

        const needsPdfAi =
          !extractedText &&
          typeof base64Content === 'string' &&
          base64Content.trim().length > 0 &&
          mimeType === 'application/pdf';

        if (needsPdfAi) {
          if (!(await ensureSchemaReady(res))) return;
          const reservation = await reserveEndpointTokens({
            userId: user.id,
            accessTier: user.accessTier,
            amount: ENDPOINT_TOKEN_COSTS.libraryPdfIngest,
            kind: 'library_pdf_ingest',
            referenceId: docId,
          });
          if (!reservation.ok) {
            res
              .status(reservation.reason === 'CONCURRENT_LIMIT' ? 429 : 402)
              .json({
                code:
                  reservation.reason === 'CONCURRENT_LIMIT'
                    ? 'CONCURRENT_RUN_LIMIT'
                    : 'INSUFFICIENT_TOKENS',
                error:
                  reservation.reason === 'CONCURRENT_LIMIT'
                    ? 'Too many PDF ingestions are running concurrently.'
                    : `Insufficient token balance (${reservation.tokenBalance.toLocaleString()} tokens). PDF text extraction requires ${ENDPOINT_TOKEN_COSTS.libraryPdfIngest} tokens.`,
                tokenBalance: reservation.tokenBalance,
              });
            return;
          }
          reservationId = reservation.reservationId;

          const ai = getGeminiClient();
          const response = await withRetry(() =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'application/pdf',
                      data: base64Content!.trim(),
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

        let billing: { tokenCost?: number; tokenBalance?: number } = {};
        if (reservationId) {
          const settlement = await settleEndpointTokens({
            reservationId,
            actualCost: ENDPOINT_TOKEN_COSTS.libraryPdfIngest,
            referenceId: docId,
            description: `PDF text extraction: "${(title || fileName || 'Document').slice(0, 80)}"`,
          });
          settled = true;
          billing = {
            tokenCost: settlement.tokenCost,
            ...(settlement.exempt ? {} : { tokenBalance: settlement.tokenBalance }),
          };
        }

        if (extractedText.length > MAX_DOCUMENT_RAW_TEXT_CHARS) {
          res.status(413).json({
            error: `Extracted document text exceeds the ${MAX_DOCUMENT_RAW_TEXT_CHARS.toLocaleString()}-character limit.`,
            ...billing,
          });
          return;
        }

        const chunks = chunkDocumentText(extractedText, 900, 150);
        const wordCount = extractedText.split(/\s+/).filter(Boolean).length;

        const doc: LibraryDocument = {
          id: docId,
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

        const postQuota = await checkWorkspaceQuota({
          userId: user.id,
          kind: 'document',
          itemId: doc.id,
          itemBytes: Buffer.byteLength(JSON.stringify(doc), 'utf8'),
        });
        if (!postQuota.ok) {
          res.status(413).json({ error: postQuota.error, ...billing });
          return;
        }

        const saved = await upsertUserDocument(user.id, doc);
        if (!saved) {
          res
            .status(409)
            .json({ error: 'Resource ID belongs to another workspace.', ...billing });
          return;
        }
        res.json({ document: doc, ...billing });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      } finally {
        if (reservationId && !settled) {
          await settleEndpointTokens({
            reservationId,
            actualCost: 0,
            referenceId: 'ingest_refund',
            description: 'Refunded failed PDF extraction reservation',
          }).catch(() => {});
        }
      }
    })
  );

  // Autonomous Research Council Stream (atomic reservation + server-measured settlement)
  app.post(
    '/api/research/stream',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const user = req.authUser!;
      const userId = user.id;
      if (!(await enforceRateLimit(req, res, `research:${userId}`, 15, 900_000))) {
        return;
      }
      if (!(await ensureSchemaReady(res))) return;

      const {
        id,
        question,
        methodology = 'deep_research',
        africaFirst = true,
        multilingual = false,
      } = (req.body || {}) as {
        id?: string;
        question?: string;
        methodology?: ResearchMethodology;
        africaFirst?: boolean;
        multilingual?: boolean;
      };

      if (!question || typeof question !== 'string' || !question.trim()) {
        res.status(400).json({ error: 'Research question is required.' });
        return;
      }

      const runId =
        typeof id === 'string' && id.trim() && id.trim().length <= 80
          ? id.trim()
          : `res_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

      const reservation = await reserveTokensForRun({
        userId,
        accessTier: user.accessTier,
        referenceId: runId,
      });

      if (!reservation.ok) {
        if (reservation.reason === 'CONCURRENT_LIMIT') {
          res.status(429).json({
            code: 'CONCURRENT_RUN_LIMIT',
            error:
              'You already have the maximum number of research runs in progress. Wait for an active run to finish before starting another.',
          });
          return;
        }
        res.status(402).json({
          code: 'INSUFFICIENT_TOKENS',
          error: `Insufficient token balance (${reservation.tokenBalance.toLocaleString()} tokens). Starting a research run reserves ${MAX_RESEARCH_TOKENS} tokens upfront and settles to the actual server work completed (10–${MAX_RESEARCH_TOKENS} tokens).`,
          tokenBalance: reservation.tokenBalance,
          requiredMinTokens: MAX_RESEARCH_TOKENS,
        });
        return;
      }

      const usage = {
        modelCalls: 0,
        webGroundingUsed: false,
        multilingualUsed: false,
      };
      let settled = false;

      const effectiveLibraryDocs = await listUserDocuments(userId);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (payload: unknown) => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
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
            id: runId,
            question: question.trim(),
            methodology,
            africaFirst: Boolean(africaFirst),
            multilingual: Boolean(multilingual),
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
          },
          (delta) => {
            if (delta.modelCalls) usage.modelCalls += delta.modelCalls;
            if (delta.webGroundingUsed) usage.webGroundingUsed = true;
            if (delta.multilingualUsed) usage.multilingualUsed = true;
          }
        );

        if (captured.event) {
          const dossier = captured.event.dossier;
          const priced = calculateCompletedResearchTokenCost({
            modelCalls: usage.modelCalls,
            sourceCount: dossier.sources?.length || 0,
            claimCount: dossier.claims?.length || 0,
            sectionCount: dossier.sections?.length || 0,
            webGroundingUsed: usage.webGroundingUsed,
            multilingualUsed: usage.multilingualUsed,
          });
          const description = `${priced.levelLabel}: "${dossier.question.slice(0, 80)}${
            dossier.question.length > 80 ? '...' : ''
          }"`;
          const settlement = await settleTokensForRun({
            reservationId: reservation.reservationId,
            actualCost: priced.cost,
            referenceId: dossier.id,
            description,
          });
          settled = true;

          dossier.tokenCost = settlement.tokenCost;
          dossier.tokenLevelLabel = priced.levelLabel;

          let quotaWarning: string | undefined;
          const quota = await checkWorkspaceQuota({
            userId,
            kind: 'dossier',
            itemId: dossier.id,
            itemBytes: Buffer.byteLength(JSON.stringify(dossier), 'utf8'),
          });
          if (quota.ok) {
            const saved = await upsertUserDossier(userId, dossier);
            if (!saved) {
              dossier.id = `res_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
              await upsertUserDossier(userId, dossier);
            }
          } else {
            quotaWarning = quota.error;
          }

          sendEvent({
            ...captured.event,
            dossier,
            tokenCost: settlement.tokenCost,
            tokenBalance: settlement.exempt ? 0 : settlement.tokenBalance,
            ...(quotaWarning ? { quotaWarning } : {}),
          });
        }
      } catch (err) {
        const formatted = formatGeminiError(err);
        sendEvent({ type: 'error', message: formatted.message });
      } finally {
        if (!settled) {
          const partialCost = calculatePartialFailedResearchCost(usage.modelCalls);
          await settleTokensForRun({
            reservationId: reservation.reservationId,
            actualCost: partialCost,
            referenceId: runId,
            description:
              partialCost > 0
                ? 'Partial research run charge (did not complete)'
                : 'Released research reservation (no model calls)',
          }).catch((e) => {
            console.error(
              'Failed to settle research reservation:',
              e instanceof Error ? e.message : String(e)
            );
          });
        }
        if (!res.writableEnded) {
          res.end();
        }
      }
    })
  );

  // Computational Data Lab Interpretation
  app.post(
    '/api/datalab/analyze',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const user = req.authUser!;
      if (!(await enforceRateLimit(req, res, `datalab:${user.id}`, 20, 900_000))) {
        return;
      }
      if (!(await ensureSchemaReady(res))) return;
      let reservationId: string | null = null;
      let settled = false;
      try {
        const { datasetName, summaryStats, question } = (req.body || {}) as {
          datasetName?: string;
          summaryStats?: unknown;
          question?: string;
        };

        const refId = `dlab_${crypto.randomBytes(6).toString('hex')}`;
        const reservation = await reserveEndpointTokens({
          userId: user.id,
          accessTier: user.accessTier,
          amount: ENDPOINT_TOKEN_COSTS.dataLabAnalyze,
          kind: 'datalab_analyze',
          referenceId: refId,
        });
        if (!reservation.ok) {
          res
            .status(reservation.reason === 'CONCURRENT_LIMIT' ? 429 : 402)
            .json({
              code:
                reservation.reason === 'CONCURRENT_LIMIT'
                  ? 'CONCURRENT_RUN_LIMIT'
                  : 'INSUFFICIENT_TOKENS',
              error:
                reservation.reason === 'CONCURRENT_LIMIT'
                  ? 'Too many Data Lab analyses are running concurrently.'
                  : `Insufficient token balance (${reservation.tokenBalance.toLocaleString()} tokens). Data Lab AI analysis requires ${ENDPOINT_TOKEN_COSTS.dataLabAnalyze} tokens.`,
              tokenBalance: reservation.tokenBalance,
            });
          return;
        }
        reservationId = reservation.reservationId;

        const response = await generateAiText({
          prompt: `You are the Data Analysis Agent in a scientific computational lab.
Dataset: ${datasetName || 'Uploaded Dataset'}
Research Objective: ${question || 'Identify key statistical trends, correlations, anomalies, and policy implications.'}
Computed Summary Statistics (exact values from client engine):
${JSON.stringify(summaryStats, null, 2)}

Provide:
1. A concise interpretation grounded strictly in the provided exact statistics (never invent numbers, never treat statistical associations as causal findings).
2. Explicit methodological caveats (sample size, potential confounders, ecological fallacy).
3. A reproducible Python (pandas/scipy) snippet that reproduces this statistical audit.`,
        });

        const settlement = await settleEndpointTokens({
          reservationId,
          actualCost: ENDPOINT_TOKEN_COSTS.dataLabAnalyze,
          referenceId: refId,
          description: `Data Lab analysis: "${String(datasetName || 'Dataset').slice(0, 80)}"`,
        });
        settled = true;

        res.json({
          analysis: response.text || '',
          tokenCost: settlement.tokenCost,
          ...(settlement.exempt ? {} : { tokenBalance: settlement.tokenBalance }),
        });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      } finally {
        if (reservationId && !settled) {
          await settleEndpointTokens({
            reservationId,
            actualCost: 0,
            referenceId: 'dlab_refund',
            description: 'Refunded failed Data Lab analysis reservation',
          }).catch(() => {});
        }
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
      const ref = `err_${crypto.randomBytes(4).toString('hex')}`;
      console.error(`[SILACIA ${ref}] API request error (${errName}, code=${errCode})`);
      if (
        errName === 'DatabaseError' &&
        (errCode === 'PGRST202' || errCode === '42P01' || errCode === '42703')
      ) {
        res.status(503).json({
          error: `Service setup is incomplete. Please try again shortly (ref: ${ref}).`,
        });
        return;
      }
      res
        .status(500)
        .json({ error: `An unexpected server error occurred (ref: ${ref}).` });
    }
  );

  if (options.includeFrontend !== false) {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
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
  }

  return app;
}

async function startServer() {
  assertSessionSecretReady();
  assertDatabaseReady();
  const [schema, deepseekCheck] = await Promise.all([
    verifyDatabaseSchema(),
    verifyDeepSeekKeys(),
  ]);
  if (!schema.ready) {
    console.error(
      `[SILACIA] DATABASE SCHEMA CHECK FAILED — missing: ${schema.missing.join(', ')}. ` +
        'Run the SQL migrations in supabase/migrations/ in the Supabase SQL Editor. ' +
        'Metered API routes will fail closed (503) until applied.'
    );
  }
  if (deepseekCheck.configured) {
    console.log(
      `[SILACIA] DeepSeek status: ${deepseekCheck.status} (${deepseekCheck.availableCount}/${deepseekCheck.keyCount} key(s) ready, model=${getDeepSeekModel()}).`
    );
  }

  const PORT = Number(process.env.PORT || 3000);
  const app = await createApp({
    includeFrontend: true,
    schemaReady: schema.ready,
    recheckSchema: verifyDatabaseSchema,
    deepseekStatus: deepseekCheck.status,
  });
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SILACIA listening on http://localhost:${PORT}`);
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  startServer().catch((err) => {
    console.error('[SILACIA] Fatal startup error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
