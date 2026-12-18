export type DocumentCategory =
  | 'Core Legal & Privacy'
  | 'AI Governance & Ethics'
  | 'Research & Institutional'
  | 'Security & Compliance';

export interface PlatformDocumentSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface PlatformDocument {
  number: string;
  slug: string;
  title: string;
  category: DocumentCategory;
  version: string;
  effectiveDate: string;
  appliesTo: string;
  summary: string;
  keyTakeaways: string[];
  sections: PlatformDocumentSection[];
}

const EFFECTIVE_DATE = '2026-12-18';
const DOC_VERSION = 'v2.3';

export const PLATFORM_DOCUMENTS: PlatformDocument[] = [
  {
    number: '01',
    slug: 'privacy-policy',
    title: 'Privacy Policy',
    category: 'Core Legal & Privacy',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All Individual, Institutional & Governance Users',
    summary:
      'Public-facing explanation of how SILACIA collects, processes, protects, and governs personal information across authentication, workspace storage, and research workflows.',
    keyTakeaways: [
      'We collect only the minimum identity and workspace data required to deliver authenticated AI research services.',
      'Researchers retain full ownership and portability over their uploaded documents, datasets, and generated dossiers.',
      'SILACIA processes personal data in alignment with POPIA (South Africa), GDPR, and the African Union Data Policy Framework.',
    ],
    sections: [
      {
        heading: '1. Scope & Information We Process',
        paragraphs: [
          'This Privacy Policy explains how SILACIA (AI Research OS, accessible at https://silacia.co.za), operated in the Republic of South Africa, handles personal information when you visit the gateway, register for an account, link an ORCID iD, purchase research tokens, or store research artifacts inside your workspace.',
          'Depending on your access tier (Individual, Institutional, or Administrator), we process account registration details, institutional SSO domain metadata, session audit tokens, and user-submitted library files or research prompts.',
        ],
        bullets: [
          'Identity & Account Data: Full name, academic or work email, country, organisation, research role, and optional verified ORCID iD.',
          'Security & Access Records: Password hashes (scrypt), MFA verification state, session identifiers, and token wallet ledgers.',
          'Research Workspace Artifacts: Research dossiers, uploaded RAG library documents, and Data Lab CSV/JSON datasets scoped to your account.',
        ],
      },
      {
        heading: '2. Lawful Bases & Purpose Limitation',
        paragraphs: [
          'Personal data is processed strictly to authenticate your session, enforce institutional security policies, execute user-initiated research queries, maintain token billing ledgers, and safeguard platform integrity.',
          'We never sell researcher profiles, academic bibliographies, or unpublished inquiry logs to advertisers or data brokers.',
        ],
      },
      {
        heading: '3. Governance & Information Officer Contact',
        paragraphs: [
          'Questions regarding personal information processing, access requests, or privacy complaints may be directed to privacy@silacia.co.za or to our Information Officer at informationofficer@silacia.co.za.',
        ],
      },
    ],
  },
  {
    number: '02',
    slug: 'cookie-policy',
    title: 'Cookie Policy',
    category: 'Core Legal & Privacy',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All Platform Visitors & Authenticated Sessions',
    summary:
      'Transparent disclosure of strictly necessary session cookies, local browser preferences, security protections, and tracking controls.',
    keyTakeaways: [
      'SILACIA uses HttpOnly, SameSite-protected session cookies solely for authenticated browser recognition.',
      'No third-party advertising cookies, behavioral ad pixels, or cross-site tracking networks are loaded on SILACIA.',
      'Theme and reader typography preferences are stored locally in browser storage and can be cleared anytime.',
    ],
    sections: [
      {
        heading: '1. Strictly Necessary Cookies',
        paragraphs: [
          'When you authenticate with SILACIA, the server issues an HttpOnly signed session cookie (silacia_session) with Secure and SameSite protections so page reloads and browser navigation preserve your verified session safely.',
        ],
        bullets: [
          'silacia_session: Essential authentication cookie preventing unauthorized session spoofing.',
          'oauth_state_nonce: Short-lived (10-minute) HttpOnly cookie set solely during optional ORCID OAuth 2.0 sign-in or account linking to verify that the authorization callback matches the originating browser session.',
          'ory_oauth_state_nonce: Short-lived (10-minute) HttpOnly cookie set solely during optional Institutional SSO (Ory OIDC/SAML) sign-in to verify that the authorization callback matches the originating browser session.',
          'Local UI Storage: Theme preference (light/dark), reader typography settings, and optional remembered email on sign-in.',
        ],
      },
      {
        heading: '2. Managing Browser Preferences',
        paragraphs: [
          'You may clear cookies and site storage at any time via your browser privacy settings or by clicking Sign Out inside the workspace sidebar, which revokes your active server session token immediately.',
        ],
      },
    ],
  },
  {
    number: '03',
    slug: 'terms-of-service',
    title: 'Terms of Service',
    category: 'Core Legal & Privacy',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All SILACIA Platform Accounts & Institutional Subscribers',
    summary:
      'Contractual terms governing access tiers, researcher responsibilities, token allocations, intellectual property rights, and service continuity.',
    keyTakeaways: [
      'You retain all intellectual property rights in your research questions, uploaded source documents, datasets, and exported manuscripts.',
      'New Individual and Institutional accounts receive 100,000 free tokens after confirming their email address (or via verified ORCID or SSO sign-in with a verified email); additional tokens are priced at $3.00 USD per 1,000,000 tokens.',
      'AI-generated synthesis outputs must undergo scholarly human verification before formal publication or policy adoption.',
    ],
    sections: [
      {
        heading: '1. Account Eligibility & Access Tiers',
        paragraphs: [
          'SILACIA provides Individual researcher accounts, Institutional directory accounts (via accredited academic domains or SAML/OIDC federation), and Administrator governance accounts.',
          'Users must provide accurate affiliation details, maintain credential confidentiality, and comply with institutional security controls such as mandatory multi-factor authentication where enforced.',
        ],
      },
      {
        heading: '2. Token Usage & Billing Terms',
        paragraphs: [
          'Each non-administrator account receives a one-time 100,000-token welcome balance once email confirmation is completed (or upon verified ORCID sign-in or institutional SSO sign-in with a verified email address). Completed Command Centre investigations reserve 100 tokens upfront and settle between 10 and 100 tokens based on actual server work completed; runs that fail before any model call incur zero charges, while runs interrupted after model calls settle only for completed calls.',
          'Additional token packs may be purchased in increments of 1,000,000 tokens at $3.00 USD per pack via Stripe Hosted Checkout; SILACIA does not store payment card numbers. Tokens are credited automatically upon verified payment confirmation from Stripe. Billing, receipt, or refund inquiries may be directed to support@silacia.co.za. Administrator governance accounts are exempt from token consumption.',
        ],
      },
      {
        heading: '3. Intellectual Property & Disclaimers',
        paragraphs: [
          'All output manuscripts, BibTeX bundles, and knowledge graphs exported by a researcher remain the property of the researcher or their governing institution as defined by applicable academic agreements.',
        ],
      },
    ],
  },
  {
    number: '04',
    slug: 'acceptable-use-policy',
    title: 'Acceptable Use Policy',
    category: 'Core Legal & Privacy',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All Platform Users & API Consumers',
    summary:
      'Rules defining lawful academic, policy, and scientific usage alongside prohibited activities, security abuse restrictions, and enforcement standards.',
    keyTakeaways: [
      'SILACIA is built for legitimate scientific discovery, literature synthesis, policy analysis, and educational research.',
      'Automated scraping, credential stuffing, prompt injection attacks, or attempts to bypass token or role limits are strictly prohibited.',
      'Fabricating citations or misrepresenting unverified automated claims as peer-reviewed fact violates academic integrity standards.',
    ],
    sections: [
      {
        heading: '1. Prohibited Conduct',
        paragraphs: [
          'Users may not use SILACIA to generate disinformation campaigns, conduct unauthorized surveillance, distribute malware, or circumvent authentication, rate limits, or tenant isolation boundaries.',
        ],
        bullets: [
          'No unauthorized penetration testing or probing of institutional SSO or admin APIs.',
          'No submission of unlawful, defamatory, or non-consensual sensitive personal records into RAG document ingestion.',
          'No sharing of administrator credentials or institutional accounts outside authorized personnel.',
        ],
      },
    ],
  },
  {
    number: '05',
    slug: 'ai-transparency-policy',
    title: 'AI Transparency & Responsible AI Policy',
    category: 'AI Governance & Ethics',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All Automated Research Workflows & Outputs',
    summary:
      'Clear disclosure of SILACIA multi-agent AI architecture, model reasoning boundaries, epistemic confidence labels, and mandatory human oversight.',
    keyTakeaways: [
      'Every claim generated by SILACIA is explicitly classified by epistemic status (e.g., Established Fact vs. Hypothesis vs. Conflicting Evidence).',
      'Automated evidence metrics measure retrieved bibliographic traceability and do not substitute for formal academic peer review.',
      'Users can inspect the step-by-step agent trace, cited source passages, and methodological caveats for every claim.',
    ],
    sections: [
      {
        heading: '1. Multi-Agent Architecture & Citation Grounding',
        paragraphs: [
          'SILACIA coordinates specialist research agents that query open scholarly registries (OpenAlex, Crossref, arXiv), construct evidence matrices, and cross-examine conflicting findings before compiling a dossier.',
          'Every output dossier includes explicit traceability metrics showing the proportion of verified claims linked to retrieved publications or user-ingested repository chunks.',
        ],
      },
      {
        heading: '2. Human-in-the-Loop Responsibility',
        paragraphs: [
          'Researchers and policy analysts remain solely responsible for validating primary sources, interpreting statistical caveats, and exercising domain judgment prior to publication, clinical use, or regulatory decision-making.',
        ],
      },
    ],
  },
  {
    number: '06',
    slug: 'research-data-protection-policy',
    title: 'Research Data Protection Policy',
    category: 'Research & Institutional',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'RAG Library Uploads, Data Lab Datasets & Dossiers',
    summary:
      'Specialized technical and organizational safeguards protecting unpublished manuscripts, field datasets, and sensitive academic inquiries.',
    keyTakeaways: [
      'Uploaded PDFs, text repositories, and Data Lab tables are logically isolated per authenticated user workspace.',
      'Statistical computations in Data Lab execute locally/deterministically without leaking raw tables to public search indexes.',
      'Optional ORCID attribution binds exported research packages directly to verified academic authorship.',
    ],
    sections: [
      {
        heading: '1. Workspace Isolation & Confidentiality',
        paragraphs: [
          'Pre-publication manuscripts, grant drafts, and proprietary datasets uploaded to SILACIA RAG Library are scoped strictly to the owning researcher identity and cannot be queried by unrelated users.',
        ],
      },
      {
        heading: '2. Reproducibility & Metadata Integrity',
        paragraphs: [
          'SILACIA preserves bibliographic identifiers (DOIs, ORCID iDs, timestamps, and retrieval origins) across JSON, Markdown, and BibTeX exports so research teams maintain full audit trails.',
        ],
      },
    ],
  },
  {
    number: '07',
    slug: 'data-retention-deletion-policy',
    title: 'Data Retention & Deletion Policy',
    category: 'Core Legal & Privacy',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All Stored Records, Logs & Backups',
    summary:
      'Retention timelines, user-initiated workspace deletion controls, session expiration rules, and archival governance procedures.',
    keyTakeaways: [
      'Researchers can permanently delete individual dossiers, RAG documents, and datasets directly from the Library and Data Lab.',
      'Signed session tokens expire automatically after 12 hours or immediately upon sign-out revocation.',
      'Token purchase and compliance ledger entries are retained only as long as legally required for financial auditability.',
    ],
    sections: [
      {
        heading: '1. User-Controlled Deletion',
        paragraphs: [
          'Deleting a dossier, document, or dataset inside SILACIA removes the record and its derived chunks immediately from the active workspace store.',
          'Full account deletion requests may be submitted to privacy@silacia.co.za or processed through institutional administrators.',
        ],
      },
    ],
  },
  {
    number: '08',
    slug: 'information-security-policy',
    title: 'Information Security Policy',
    category: 'Security & Compliance',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'Platform Infrastructure, APIs & Client Applications',
    summary:
      'Commitments and technical controls covering cryptographic password hashing, CSRF protection, role enforcement, and server-side key isolation.',
    keyTakeaways: [
      'AI model API credentials remain strictly server-side and are never exposed to client bundles.',
      'Passwords use salted scrypt key derivation with constant-time verification.',
      'All state-changing API endpoints verify authenticated session tokens, role permissions, and trusted request origins.',
    ],
    sections: [
      {
        heading: '1. Cryptographic & Access Safeguards',
        paragraphs: [
          'SILACIA enforces strict server-side authorization checks separating Individual, Institutional, and Administrator capabilities. Administrative directories and policy APIs reject non-administrator tokens at the API gateway.',
          'Suspected security vulnerabilities or unauthorized access indicators may be reported to security@silacia.co.za.',
        ],
        bullets: [
          'Session Tokens: HMAC-SHA256 signed JWT-style payloads with unique JTI revocation tracking.',
          'Multi-Factor Authentication & Recovery: Time-limited 6-digit MFA codes (locked after 5 failed attempts) and single-use password reset tokens are stored strictly as SHA-256 hashes, verified with constant-time equality, and delivered exclusively by email—never displayed on screen.',
          'Payment Webhook & Billing Integrity: Stripe webhook notifications are verified cryptographically via signature header before fulfillment, and server-side atomic database transactions prevent duplicate crediting, negative balances, or client tampering.',
        ],
      },
    ],
  },
  {
    number: '09',
    slug: 'data-processing-agreement',
    title: 'Data Processing Agreement (DPA)',
    category: 'Research & Institutional',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'Universities, Research Councils & Institutional Customers',
    summary:
      'Standard contractual data processing terms governing controller-processor obligations between institutional subscribers and SILACIA.',
    keyTakeaways: [
      'The subscribing university or research institution acts as Data Controller (Responsible Party); SILACIA acts solely as Data Processor (Operator).',
      'Processing occurs strictly under documented institutional instructions and active residency policies.',
      'Supports POPIA Operator agreements, GDPR Article 28 clauses, and AU cross-border principles.',
    ],
    sections: [
      {
        heading: '1. Processor Obligations',
        paragraphs: [
          'SILACIA commits to implementing appropriate technical and organizational security measures, maintaining staff confidentiality obligations, assisting controllers with data subject requests, and notifying institutions without undue delay in the event of a verified personal data breach.',
        ],
      },
    ],
  },
  {
    number: '10',
    slug: 'subprocessor-disclosure',
    title: 'Subprocessor & Third-Party Disclosure',
    category: 'Security & Compliance',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'External Model Inference, Payments, Email, Scholarly APIs & Hosting',
    summary:
      'Inventory and governance standards for external infrastructure, payment processors, transactional email providers, generative model APIs, and open academic registries integrated by SILACIA.',
    keyTakeaways: [
      'Open scholarly queries reach public academic APIs (OpenAlex, Crossref, arXiv, World Bank) using search terms or country codes only.',
      'Server-side LLM text inference executes primarily through the DeepSeek API when configured, while Google Gemini provides live web-search grounding, PDF text extraction, and automatic fallback. Persistent application data is stored in Supabase PostgreSQL (or local SQLite in development only), and token top-up payments are processed through Stripe, Inc.',
      'Optional transactional email (Resend), scholar sign-in (ORCID OAuth 2.0), and institutional SSO (Ory Network) operate strictly when enabled for email confirmation, authentication, and account recovery.',
    ],
    sections: [
      {
        heading: '1. Categories of External Providers',
        paragraphs: [
          'SILACIA engages external subprocessors strictly for defined operational purposes and minimizes personal data shared with each provider. Authenticated account credentials are never transmitted to AI model providers or bibliographic search registries.',
        ],
        bullets: [
          'DeepSeek (Hangzhou DeepSeek Artificial Intelligence Basic Technology Research Co., Ltd. — DeepSeek API, when configured): Primary server-side text inference provider for research planning, multi-agent synthesis, debate verification, gap discovery, multilingual translation, observatory briefs, and Data Lab analysis. Research prompts, scholarly abstracts, uploaded library excerpts, and dataset summaries are transmitted solely to fulfill the requested inference.',
          'Google (Cloud Run Hosting & Gemini API): Application hosting and server-side generative model inference for live web-search grounding, PDF text extraction, and automatic fallback (or primary text inference when DeepSeek keys are not configured or unavailable).',
          'Supabase (PostgreSQL Database): Hosted relational database storing user accounts, workspace artifacts, token ledgers, OAuth state, and rate-limit records in the configured project region.',
          'Stripe, Inc.: Hosted checkout and payment processing for research token purchases ($3.00 USD per 1,000,000 tokens). SILACIA receives verified payment confirmation metadata and does not store payment card numbers.',
          'Resend (when enabled): Transactional email delivery strictly for email address confirmation codes (to unlock the welcome token grant), 6-digit multi-factor authentication codes, password recovery links, and administrator delivery tests.',
          'ORCID (when enabled): Optional OAuth 2.0 scholar authentication and account linking (orcid.org). Author attribution is recorded strictly from the OAuth code exchange.',
          'Ory Network (when enabled): Optional OIDC/SAML 2.0 institutional single sign-on federation.',
          'Open Scholarly & Statistical Registries: OpenAlex, Crossref, arXiv, and the World Bank API, queried using search terms or country codes to retrieve verified citations and indicators.',
        ],
      },
    ],
  },
  {
    number: '11',
    slug: 'international-data-transfer-policy',
    title: 'International Data Transfer Policy',
    category: 'Security & Compliance',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'Cross-Border Research & Hosted Infrastructure',
    summary:
      'Legal and architectural disclosures governing cross-border scientific collaboration and single-region hosting of SILACIA.',
    keyTakeaways: [
      'Persistent application data stays in the single-region Supabase PostgreSQL project and Google Cloud Run hosting region configured by your deployment.',
      'Transient AI inference requests cross borders to the active model provider APIs — including DeepSeek API endpoints in the People’s Republic of China when DeepSeek is configured, and Google Gemini API endpoints.',
      'Cross-border transfers rely on recognized statutory safeguards under POPIA Section 72, GDPR Chapter V, and the AU Data Policy Framework.',
    ],
    sections: [
      {
        heading: '1. Hosting Region, Inference Transfers & Data Governance',
        paragraphs: [
          'Persistent data residency for SILACIA is managed at the infrastructure layer (Supabase PostgreSQL and Google Cloud Run deployment region) rather than switched per user inside the application. The Admin Console displays the active single-region posture as read-only.',
          'When you run an AI-assisted workflow (research synthesis, gap discovery, observatory briefs, PDF text extraction, or Data Lab analysis), the relevant research prompt, document text excerpts, or summary statistics are transmitted over HTTPS to the active inference subprocessor — DeepSeek API (People’s Republic of China) for primary text inference when configured, and Google Gemini API for web-search grounding, PDF extraction, and fallback — strictly to return the requested output. Researchers handling data subject to strict local-processing mandates should avoid submitting restricted personal records to AI-analyzed workflows and confirm the active provider with their administrator.',
        ],
      },
    ],
  },
  {
    number: '12',
    slug: 'data-subject-rights-policy',
    title: 'Data Subject Rights Policy',
    category: 'Core Legal & Privacy',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All Individual Researchers & Institutional Members',
    summary:
      'Step-by-step procedures for exercising rights of access, rectification, erasure, restriction, portability, and objection.',
    keyTakeaways: [
      'Researchers can export full workspace dossiers in machine-readable JSON, Markdown, and BibTeX formats at any time.',
      'ORCID links, MFA preferences, and workspace artifacts can be updated or removed directly by the account holder.',
      'Formal statutory privacy requests are acknowledged and fulfilled within statutory POPIA/GDPR timelines.',
    ],
    sections: [
      {
        heading: '1. Submitting a Rights Request',
        paragraphs: [
          'Verified users may exercise portability and deletion directly inside the application, or submit formal inquiries to privacy@silacia.co.za with identity verification.',
        ],
      },
    ],
  },
  {
    number: '13',
    slug: 'data-breach-incident-response-policy',
    title: 'Data Breach & Incident Response Policy',
    category: 'Security & Compliance',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'Platform Security Operations & Institutional Administrators',
    summary:
      'Structured detection, containment, forensic investigation, regulator notification, and researcher communication protocols for security incidents.',
    keyTakeaways: [
      'Immediate token revocation and key rotation procedures isolate compromised credentials.',
      'Affected institutions and data protection regulators (including the Information Regulator of South Africa) are notified within statutory windows where required.',
    ],
    sections: [
      {
        heading: '1. Containment & Notification Lifecycle',
        paragraphs: [
          'Upon detecting unauthorized access or anomalous activity, SILACIA engineering revokes affected session JTIs, isolates impacted services, preserves forensic evidence, and coordinates timely remediation notices with institutional administrators.',
        ],
      },
    ],
  },
  {
    number: '14',
    slug: 'paia-manual',
    title: 'PAIA Manual',
    category: 'Security & Compliance',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'Promotion of Access to Information Act 2 of 2000 (South Africa)',
    summary:
      'Statutory manual prepared pursuant to Section 51 of South Africa’s Promotion of Access to Information Act (PAIA) and POPIA alignment.',
    keyTakeaways: [
      'Designates the Information Officer (informationofficer@silacia.co.za) for statutory PAIA & POPIA requests.',
      'Details categories of records held by SILACIA and the prescribed form-based procedure for requesting access.',
    ],
    sections: [
      {
        heading: '1. Particulars of the Information Officer',
        paragraphs: [
          'SILACIA operates the AI Research OS platform at https://silacia.co.za from the Republic of South Africa. Requests for access to records under Section 51 of PAIA may be addressed to the SILACIA Information Officer at informationofficer@silacia.co.za, specifying the requester identity, right to be exercised or protected, and description of records sought. Formal corporate registration and physical address particulars are updated in this manual upon publication of the corresponding statutory filings.',
        ],
      },
      {
        heading: '2. Categories of Records Maintained',
        paragraphs: [
          'Records maintained include platform governance policies, institutional federation agreements, user authentication & MFA logs, token billing ledgers, and user-scoped research repositories.',
        ],
      },
    ],
  },
  {
    number: '15',
    slug: 'research-ethics-human-subjects-policy',
    title: 'Research Ethics & Human Subjects Policy',
    category: 'AI Governance & Ethics',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'All Empirical, Clinical, Social & Policy Investigations',
    summary:
      'Ethical guardrails protecting research participants, de-identification obligations, and IRB/ethics clearance requirements when analyzing human-subject data.',
    keyTakeaways: [
      'Researchers must de-identify participant records before uploading interviews, survey tables, or field notes to RAG Library or Data Lab.',
      'SILACIA does not replace Institutional Review Board (IRB) or national ethics committee approvals.',
    ],
    sections: [
      {
        heading: '1. De-Identification & Sensitive Populations',
        paragraphs: [
          'Users conducting health, education, labor, or demographic studies must strip direct and indirect personal identifiers from CSV datasets and qualitative transcripts before ingestion, ensuring compliance with institutional ethics clearances.',
        ],
      },
    ],
  },
  {
    number: '16',
    slug: 'ai-model-training-data-usage-policy',
    title: 'AI Model Training & Data Usage Policy',
    category: 'AI Governance & Ethics',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'User Prompts, Dossiers, RAG Uploads & Datasets',
    summary:
      'Explicit commitment detailing whether private researcher prompts, uploaded libraries, and generated dossiers can be used to train foundation models.',
    keyTakeaways: [
      'Private workspace research prompts, uploaded documents, and Data Lab datasets are NEVER used by SILACIA to train public foundation models.',
      'Workspace data is transmitted to inference endpoints strictly to fulfill the researcher’s active session request.',
    ],
    sections: [
      {
        heading: '1. Zero-Training Commitment on Proprietary Research',
        paragraphs: [
          'Academic originality and institutional confidentiality require strict separation between inference and model training. SILACIA does not train generative models on your uploaded papers, unpublished hypotheses, or institutional dossiers.',
        ],
      },
    ],
  },
  {
    number: '17',
    slug: 'institutional-data-governance-policy',
    title: 'Institutional Data Governance Policy',
    category: 'Research & Institutional',
    version: DOC_VERSION,
    effectiveDate: EFFECTIVE_DATE,
    appliesTo: 'Accredited Universities, Ministries & Institutional Admins',
    summary:
      'Framework defining organizational ownership, SSO directory accreditation, mandatory MFA enforcement, ORCID publishing gates, and administrative oversight.',
    keyTakeaways: [
      'Accredited domain users automatically inherit Institutional security enforcement configured in the Admin Console.',
      'Administrators govern self-registration status, institutional MFA challenges, ORCID export mandates, and approved SAML 2.0 / OIDC directories.',
    ],
    sections: [
      {
        heading: '1. Role Separation & Policy Controls',
        paragraphs: [
          'Institutional governance separates day-to-day scholarly investigation from platform-wide administrative controls. Only verified Administrator accounts can alter user access tiers, enforce organization-wide MFA, or approve federated identity directories.',
        ],
      },
    ],
  },
];

export function getPlatformDocumentBySlug(
  slug?: string
): PlatformDocument | undefined {
  if (!slug) return undefined;
  const normalized = slug.trim().toLowerCase();
  return PLATFORM_DOCUMENTS.find((doc) => doc.slug === normalized);
}
