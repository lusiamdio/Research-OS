# SILACIA — AI Research Operating System

SILACIA is a full-stack React, Vite, Express, and TypeScript research environment for federated scholarly discovery (OpenAlex, Crossref, arXiv), 54-country African intelligence tracking (World Bank Open Data + OpenAlex), multi-agent evidence synthesis, RAG document indexing, and deterministic computational analysis.

## Requirements

- **Node.js `>= 22.18.0`** (required because `npm start` executes `node server.ts` using Node's native TypeScript type-stripping).
- A **Supabase (PostgreSQL)** project for production persistence, rate limiting, OAuth state, and atomic token metering (local SQLite is used only as a development fallback when Supabase variables are unset).
- A **Google Gemini API key** (`GEMINI_API_KEY`) for AI-powered research, gap detection, observatory briefs, PDF text extraction, and Data Lab analysis.

## Environment Variables

Configure these in your deployment secrets manager (or a local `.env` file that is never committed). See `.env.example` for the non-secret template.

| Variable | Required in prod | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | **Yes** (`>= 32` chars) | HMAC-SHA256 signing key for `silacia_session` HttpOnly cookies. Production startup refuses to run if missing or shorter than 32 characters. |
| `GEMINI_API_KEY` | **Yes** (or fallback) | Server-side Google Gemini API key (web search grounding, PDF extraction, and automatic fallback). |
| `DEEPSEEK_API_KEY` | Optional | Server-side DeepSeek API key (primary model for text research, synthesis, and Data Lab; supports multiple keys via `DEEPSEEK_API_KEYS` or `DEEPSEEK_API_KEY_1`, `DEEPSEEK_API_KEY_2`, etc.). |
| `SUPABASE_URL` | **Yes** | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** | Supabase service-role key (server-side only; RLS denies `anon`/`authenticated`). |
| `APP_URL` | Recommended | Canonical public origin (e.g. `https://silacia.co.za`) used for Stripe return URLs, email links, and OAuth redirect URIs. |
| `RESEND_API_KEY` | For MFA & resets | Resend API key for 6-digit MFA codes, password recovery emails, and admin delivery tests. |
| `EMAIL_FROM` | Recommended | Verified sender address in Resend (e.g. `SILACIA <noreply@silacia.co.za>`). |
| `STRIPE_SECRET_KEY` | For top-ups | Stripe secret key for token Checkout sessions. |
| `STRIPE_WEBHOOK_SECRET` | For top-ups | Stripe webhook signing secret for `POST /api/stripe/webhook`. |
| `ORCID_CLIENT_ID` / `ORCID_CLIENT_SECRET` | Optional | ORCID OAuth 2.0 credentials for verified scholar sign-in and account linking. |
| `ORY_SDK_URL` / `ORY_CLIENT_ID` / `ORY_CLIENT_SECRET` | Optional | Ory Network OIDC/SAML 2.0 credentials for institutional single sign-on. |

> **Removed variable:** `ADMIN_PASSCODE` has been removed. Delete it from any existing secret store. Administrators sign in with their own account password plus mandatory email MFA.

## Database Setup (Supabase)

- **Fresh database:** Execute `supabase/schema.sql` in the Supabase SQL Editor. It creates all 13 tables, default-deny RLS policies, unique partial indexes, seed policy/directories, and the 8 `SECURITY DEFINER` RPC functions (`charge_research_tokens`, `reserve_research_tokens`, `settle_research_tokens`, `fulfill_stripe_checkout_order`, `check_rate_limit`, `get_workspace_usage`, `delete_user_account_tx`, `silacia_schema_check`).
- **Existing database upgrade:** Execute `supabase/migrations/20261218_security_hardening.sql` inside the Supabase SQL Editor. It is idempotent and upgrades existing tables and functions inside a transaction.

At boot, the server calls `silacia_schema_check` and logs a banner if the migration is missing; metered routes fail closed with `503` and `/api/health` reports `"schemaReady": false` until the schema is applied.

### Promoting the First Administrator

There is no public administrator claim endpoint.

1. Configure `RESEND_API_KEY` and verify your `EMAIL_FROM` sending domain in Resend (administrator sign-in always requires a 6-digit email MFA code).
2. Register a normal account through the sign-in page using your email address.
3. Promote that account in the Supabase SQL Editor:

```sql
UPDATE public.users
SET access_tier = 'administrator',
    role = 'Institutional administrator',
    mfa_enabled = true,
    onboarding_completed = true
WHERE lower(email) = lower('your-admin@example.org');
```

4. Sign in on the **Administrator** tab, complete the 6-digit email MFA code, and click **Send Test Email** in the Admin Console before enabling **Require Institutional MFA**.

## OAuth Callback URLs

Register the following redirect URIs (replacing `<ORIGIN>` with your deployed `APP_URL`, e.g. `https://silacia.co.za`):

- **ORCID:** `<ORIGIN>/auth/orcid/callback`
- **Ory Institutional SSO:** `<ORIGIN>/auth/ory/callback`

## Scripts

```bash
npm install        # Install dependencies
npm run dev        # Run Express + Vite dev middleware on port 3000 (tsx server.ts)
npm run build      # Verify no unreferenced/sensitive files in public/, then build with Vite
npm run lint       # TypeScript type-check (tsc --noEmit)
npm test           # Run the automated security & metering regression suite
npm start          # Start production server on port 3000 (node server.ts)
```

## Security & Metering Summary

- **Sessions:** Signed `HttpOnly` `SameSite` cookie (`silacia_session`); tokens are never returned in JSON responses and `Authorization: Bearer` headers are rejected. Mutating/authenticated requests require `X-Requested-With: SILACIA-App` or a same-origin `Origin`. Password resets bump `token_version` to revoke all prior sessions.
- **ORCID verification:** Recorded strictly from the ORCID OAuth 2.0 code exchange (sign-in or `mode=link`), never from form inputs.
- **Token metering:** Research runs reserve `100` tokens upfront (max `2` concurrent runs per researcher, `5` per admin) and settle to `10–100` tokens based on actual server work (model calls, sources, claims, sections). Failed runs settle only for model calls already executed. AI-assisted discovery, gap detection, observatory briefs, and Data Lab analysis cost `10` tokens; PDF ingestion costs `15` tokens.
- **Workspace quotas:** Max 30 dossiers (2 MB each), 50 library documents (1.5 MB each, 500,000 raw text characters), 20 datasets (1.5 MB each), and 10 MB total per account.
- **Rate limits & OAuth state:** Stored in PostgreSQL/SQLite so counters and single-use OAuth states persist across restarts and multiple instances.

## Platform Notes

- `metadata.json` keeps its initial deployment identifier (`"name": "Meridian Research OS"`) as required by the hosting platform, while all user-facing branding and copy use **SILACIA**.
- `package.json` keeps `"start": "node server.ts"` as required by the full-stack hosting contract, paired with `"engines": { "node": ">=22.18.0" }`.
