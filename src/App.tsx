import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Coins,
  Compass,
  FileText,
  Globe,
  Layers,
  Loader2,
  LogOut,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react';
import type {
  CitationFormat,
  DatasetRecord,
  LibraryDocument,
  PlatformPolicyState,
  ReaderTypographySettings,
  ResearchDossier,
  ResearchMethodology,
  UserProfile,
  WorkspaceView,
} from './types/research';
import type { PipelineEvent } from '../server/agents';
import {
  buildDocumentsUrl,
  buildWorkspaceUrl,
  isPublicDocumentsPath,
  parseDocumentsSlug,
  parseWorkspaceUrl,
  type ParsedWorkspaceRoute,
} from './utils/routing';
import { apiFetch } from './utils/api';
import { AuthGatewayView } from './components/AuthGatewayView';
import { PlatformDocumentsView } from './components/PlatformDocumentsView';
import { AdminConsoleView } from './components/AdminConsoleView';
import { CommandCentreView } from './components/CommandCentreView';
import { DiscoverView } from './components/DiscoverView';
import { AfricanObservatoryView } from './components/AfricanObservatoryView';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { DataLabView } from './components/DataLabView';
import { ResearchStudioView } from './components/ResearchStudioView';
import { KnowledgeLibraryView } from './components/KnowledgeLibraryView';
import { ArchitectureView } from './components/ArchitectureView';
import {
  TokenWalletModal,
  type CheckoutReturnState,
} from './components/TokenWalletModal';

const STORAGE_KEYS = {
  theme: 'silacia_theme_v1',
  legacyTheme: 'meridian_theme_v1',
  typography: 'research_os_typography_v1',
};

const NAV_ITEMS: {
  id: WorkspaceView;
  label: string;
  icon: typeof Terminal;
}[] = [
  { id: 'command_centre', label: 'Command Centre', icon: Terminal },
  { id: 'discover', label: 'Discover & Gaps', icon: Compass },
  { id: 'african_observatory', label: 'Observatory', icon: Globe },
  { id: 'knowledge_graph', label: 'Knowledge Graph', icon: Network },
  { id: 'data_lab', label: 'Data Lab', icon: BarChart3 },
  { id: 'research_studio', label: 'Research Studio', icon: FileText },
  { id: 'knowledge_library', label: 'Library', icon: BookOpen },
  { id: 'architecture', label: 'Blueprint', icon: Layers },
];

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const initialPathname = window.location.pathname;
  const initialRoute = parseWorkspaceUrl(
    initialPathname,
    window.location.search
  );
  const initialCheckoutReturn: CheckoutReturnState | null = (() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const status = params.get('checkout');
      const sid = (params.get('session_id') || '').trim();
      if (status === 'success' && /^cs_[A-Za-z0-9_]{10,128}$/.test(sid)) {
        return { status: 'success', sessionId: sid };
      }
      if (status === 'cancelled') {
        return { status: 'cancelled' };
      }
    } catch {
      // ignore URL parsing error
    }
    return null;
  })();

  const hadSpecificInitialPath =
    initialPathname !== '/' &&
    initialPathname !== '' &&
    initialPathname !== '/command-centre' &&
    !isPublicDocumentsPath(initialPathname);

  const intendedRouteRef = useRef<ParsedWorkspaceRoute | null>(
    hadSpecificInitialPath ? initialRoute : null
  );

  const [currentPathname, setCurrentPathname] =
    useState<string>(initialPathname);
  const [skipIntroOnReturn, setSkipIntroOnReturn] = useState<boolean>(
    hadSpecificInitialPath || Boolean(initialCheckoutReturn)
  );
  const [view, setView] = useState<WorkspaceView>(initialRoute.view);
  const [routeDossierId, setRouteDossierId] = useState<string | undefined>(
    initialRoute.dossierId
  );
  const [routeObservatoryIso3, setRouteObservatoryIso3] = useState<string>(
    initialRoute.observatoryIso3 || 'NGA'
  );
  const [routeObservatoryMode, setRouteObservatoryMode] = useState<
    'profile' | 'compare'
  >(initialRoute.observatoryMode || 'profile');
  const [routeObservatoryCompare, setRouteObservatoryCompare] = useState<
    string[]
  >(initialRoute.observatoryCompareIso3 || ['NGA', 'KEN', 'ZAF']);
  const [routeDiscoverQuery, setRouteDiscoverQuery] = useState<string>(
    initialRoute.discoverQuery || ''
  );
  const [routeDatasetId, setRouteDatasetId] = useState<string | undefined>(
    initialRoute.datasetId
  );

  const [menuOpen, setMenuOpen] = useState(true);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved =
        localStorage.getItem(STORAGE_KEYS.theme) ||
        localStorage.getItem(STORAGE_KEYS.legacyTheme);
      return saved === 'dark';
    } catch {
      return false;
    }
  });

  const [dossiers, setDossiers] = useState<ResearchDossier[]>([]);
  const [activeDossier, setActiveDossier] = useState<ResearchDossier | null>(
    null
  );
  const [libraryDocuments, setLibraryDocuments] = useState<LibraryDocument[]>(
    []
  );
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [citationFormat, setCitationFormat] = useState<CitationFormat>('APA');
  const [typography, setTypography] = useState<ReaderTypographySettings>(() =>
    loadJsonStorage<ReaderTypographySettings>(STORAGE_KEYS.typography, {
      fontSize: 'md',
      lineSpacing: 'standard',
    })
  );
  const [checkingSession, setCheckingSession] = useState(true);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [platformPolicy, setPlatformPolicy] = useState<PlatformPolicyState>({
    requireInstitutionalMfa: false,
    allowSelfRegistration: true,
    enforceOrcidForPublish: false,
    defaultDataResidency: 'Single-region (configured in Supabase & Cloud Run)',
  });
  const [orcidLinking, setOrcidLinking] = useState(false);
  const [orcidLinkError, setOrcidLinkError] = useState<string | null>(null);
  const orcidPopupRef = useRef<Window | null>(null);
  const orcidPollRef = useRef<number | null>(null);
  const [mfaToggleError, setMfaToggleError] = useState<string | null>(null);
  const [restorationNotice, setRestorationNotice] = useState<string | null>(
    null
  );
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [checkoutReturn, setCheckoutReturn] =
    useState<CheckoutReturnState | null>(() => initialCheckoutReturn);

  const handleBalanceUpdated = useCallback((nextBalance: number) => {
    setCurrentUser((prev) =>
      prev && prev.tokenBalance !== nextBalance
        ? { ...prev, tokenBalance: nextBalance }
        : prev
    );
  }, []);

  const handleClearCheckoutReturn = useCallback(() => {
    setCheckoutReturn(null);
  }, []);

  useEffect(() => {
    if (!checkoutReturn || !currentUser || !currentUser.onboardingCompleted) {
      return;
    }
    if (currentUser.accessTier !== 'administrator') {
      setTokenModalOpen(true);
    } else {
      setCheckoutReturn(null);
    }
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('checkout') || url.searchParams.has('session_id')) {
        url.searchParams.delete('checkout');
        url.searchParams.delete('session_id');
        window.history.replaceState(
          window.history.state,
          '',
          url.pathname + url.search
        );
      }
    } catch {
      // ignore history error
    }
  }, [checkoutReturn, currentUser]);

  const dossiersRef = useRef<ResearchDossier[]>(dossiers);
  dossiersRef.current = dossiers;
  const activeDossierRef = useRef<ResearchDossier | null>(activeDossier);
  activeDossierRef.current = activeDossier;
  const currentUserRef = useRef<UserProfile | null>(currentUser);
  currentUserRef.current = currentUser;
  const routeDossierIdRef = useRef<string | undefined>(routeDossierId);
  routeDossierIdRef.current = routeDossierId;

  const syncStateFromRoute = useCallback(
    (parsed: ParsedWorkspaceRoute, userOverride?: UserProfile | null) => {
      const effectiveUser = userOverride ?? currentUserRef.current;
      let targetView = parsed.view;
      if (
        targetView === 'admin_console' &&
        effectiveUser?.accessTier !== 'administrator'
      ) {
        targetView = 'command_centre';
      }
      setView(targetView);

      if (parsed.dossierId !== undefined) {
        setRouteDossierId(parsed.dossierId);
        const match = dossiersRef.current.find((d) => d.id === parsed.dossierId);
        if (match) setActiveDossier(match);
      } else if (targetView === 'command_centre') {
        setRouteDossierId(undefined);
        setActiveDossier(null);
      }

      if (parsed.observatoryIso3) {
        setRouteObservatoryIso3(parsed.observatoryIso3);
      }
      if (parsed.observatoryMode) {
        setRouteObservatoryMode(parsed.observatoryMode);
      }
      if (parsed.observatoryCompareIso3) {
        setRouteObservatoryCompare(parsed.observatoryCompareIso3);
      }
      if (parsed.discoverQuery !== undefined) {
        setRouteDiscoverQuery(parsed.discoverQuery);
      }
      if (parsed.datasetId !== undefined) {
        setRouteDatasetId(parsed.datasetId);
      }
    },
    []
  );

  const navigate = useCallback(
    (
      nextView: WorkspaceView,
      options?: {
        dossierId?: string | null;
        observatoryIso3?: string;
        observatoryMode?: 'profile' | 'compare';
        observatoryCompareIso3?: string[];
        discoverQuery?: string;
        datasetId?: string;
        replace?: boolean;
      }
    ) => {
      let safeView = nextView;
      if (
        safeView === 'admin_console' &&
        currentUserRef.current?.accessTier !== 'administrator'
      ) {
        safeView = 'command_centre';
      }

      const resolvedDossierId =
        options?.dossierId === null
          ? undefined
          : options?.dossierId !== undefined
            ? options.dossierId
            : activeDossierRef.current?.id;

      const nextIso3 = options?.observatoryIso3 ?? routeObservatoryIso3;
      const nextObsMode = options?.observatoryMode ?? routeObservatoryMode;
      const nextObsCompare =
        options?.observatoryCompareIso3 ?? routeObservatoryCompare;
      const nextDiscoverQ = options?.discoverQuery ?? routeDiscoverQuery;
      const nextDatasetId = options?.datasetId ?? routeDatasetId;

      setView(safeView);
      if (options?.dossierId === null) {
        setRouteDossierId(undefined);
      } else if (options?.dossierId) {
        setRouteDossierId(options.dossierId);
      }
      if (options?.observatoryIso3) setRouteObservatoryIso3(nextIso3);
      if (options?.observatoryMode) setRouteObservatoryMode(nextObsMode);
      if (options?.observatoryCompareIso3)
        setRouteObservatoryCompare(nextObsCompare);
      if (options?.discoverQuery !== undefined)
        setRouteDiscoverQuery(nextDiscoverQ);
      if (options?.datasetId !== undefined) setRouteDatasetId(nextDatasetId);

      const url = buildWorkspaceUrl({
        view: safeView,
        dossierId: resolvedDossierId,
        observatoryIso3: nextIso3,
        observatoryMode: nextObsMode,
        observatoryCompareIso3: nextObsCompare,
        discoverQuery: nextDiscoverQ,
        datasetId: nextDatasetId,
      });

      setCurrentPathname(url.split('?')[0]);

      try {
        if (window.location.pathname + window.location.search !== url) {
          if (options?.replace) {
            window.history.replaceState({ view: safeView }, '', url);
          } else {
            window.history.pushState({ view: safeView }, '', url);
          }
        }
      } catch {
        // ignore history error
      }
    },
    [
      routeObservatoryIso3,
      routeObservatoryMode,
      routeObservatoryCompare,
      routeDiscoverQuery,
      routeDatasetId,
    ]
  );

  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  // Verify recognized browser session cookie once on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/auth/session', { method: 'GET' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          authenticated?: boolean;
          user?: UserProfile;
          policy?: PlatformPolicyState;
        };
        if (!cancelled && data.authenticated && data.user) {
          setCurrentUser(data.user);
          if (data.policy) setPlatformPolicy(data.policy);
          const parsed = parseWorkspaceUrl(
            window.location.pathname,
            window.location.search
          );
          if (!isPublicDocumentsPath(window.location.pathname)) {
            syncStateFromRoute(parsed, data.user);
            if (window.location.pathname === '/') {
              const defaultView =
                data.user.accessTier === 'administrator'
                  ? 'admin_console'
                  : 'command_centre';
              navigateRef.current(defaultView, { replace: true });
            }
          }
        }
      } catch {
        // unrecognized browser -> fall back to sign in
      } finally {
        if (!cancelled) setCheckingSession(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [syncStateFromRoute]);

  const openDocuments = useCallback((slug?: string) => {
    const nextUrl = buildDocumentsUrl(slug);
    setSkipIntroOnReturn(true);
    setCurrentPathname(nextUrl);
    try {
      if (window.location.pathname !== nextUrl) {
        window.history.pushState({ documentsSlug: slug || null }, '', nextUrl);
      }
    } catch {
      // ignore history error
    }
  }, []);

  const returnFromDocuments = useCallback(() => {
    setSkipIntroOnReturn(true);
    if (currentUser && currentUser.onboardingCompleted) {
      const targetView =
        currentUser.accessTier === 'administrator'
          ? 'admin_console'
          : view || 'command_centre';
      navigateRef.current(targetView);
      return;
    }
    setCurrentPathname('/');
    try {
      window.history.pushState({ authMode: 'login' }, '', '/');
    } catch {
      // ignore history error
    }
  }, [currentUser, view]);

  // Listen to browser Back / Forward navigation buttons
  useEffect(() => {
    const onPopState = () => {
      const nextPath = window.location.pathname;
      if (isPublicDocumentsPath(currentPathname) && !isPublicDocumentsPath(nextPath)) {
        setSkipIntroOnReturn(true);
      }
      setCurrentPathname(nextPath);
      if (
        isPublicDocumentsPath(nextPath) ||
        !currentUser ||
        !currentUser.onboardingCompleted
      ) {
        return;
      }
      const parsed = parseWorkspaceUrl(nextPath, window.location.search);
      syncStateFromRoute(parsed);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [currentPathname, currentUser, syncStateFromRoute]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem(STORAGE_KEYS.theme, 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem(STORAGE_KEYS.theme, 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.typography, JSON.stringify(typography));
    } catch {
      // ignore
    }
  }, [typography]);

  useEffect(() => {
    if (!currentUser || !currentUser.onboardingCompleted) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/workspace');
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          dossiers?: ResearchDossier[];
          documents?: LibraryDocument[];
          datasets?: DatasetRecord[];
        };
        if (cancelled) return;
        const loadedDossiers = data.dossiers || [];
        const loadedDocs = data.documents || [];
        const loadedDatasets = data.datasets || [];
        setDossiers(loadedDossiers);
        const targetId = routeDossierIdRef.current;
        const matched = targetId
          ? loadedDossiers.find((d) => d.id === targetId)
          : loadedDossiers[0] || null;
        if (matched) {
          setActiveDossier((prev) => prev || matched);
        }
        setLibraryDocuments(loadedDocs);
        setDatasets(loadedDatasets);
        if (
          loadedDossiers.length > 0 ||
          loadedDocs.length > 0 ||
          loadedDatasets.length > 0
        ) {
          setRestorationNotice(
            `Workspace restored for ${currentUser.fullName}: ${loadedDossiers.length} dossiers, ${loadedDocs.length} library documents, ${loadedDatasets.length} datasets.`
          );
        } else {
          setRestorationNotice(
            `Research environment configured for ${currentUser.role} (${currentUser.organisation}).`
          );
        }
      } catch {
        // ignore transient workspace load error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.onboardingCompleted]);

  const handleStartResearch = async (params: {
    question: string;
    methodology: ResearchMethodology;
    africaFirst: boolean;
    multilingual?: boolean;
  }) => {
    const runId = `res_${Date.now()}`;
    navigate('command_centre', { dossierId: runId });
    setIsRunning(true);
    setErrorMsg(null);
    const initialDossier: ResearchDossier = {
      id: runId,
      question: params.question,
      methodology: params.methodology,
      africaFirst: params.africaFirst,
      councilMode: true,
      multilingual: params.multilingual ?? false,
      createdAt: new Date().toISOString(),
      status: 'running',
      sources: [],
      councilReports: [],
      debatePoints: [],
      candidateGaps: [],
      claims: [],
      contradictionsAndGaps: [],
      knowledgeGraph: { nodes: [], edges: [] },
      executiveSummary: '',
      sections: [],
      policyImplications: [],
      qualityMetrics: {
        sourceCount: 0,
        peerReviewedCount: 0,
        openAccessCount: 0,
        verifiedClaimCount: 0,
        conflictCount: 0,
        citationTraceabilityPct: 0,
        africanSourceCount: 0,
        candidateGapCount: 0,
        reviewNotice:
          'Automated evidence metrics reflect retrieved source coverage and citation mapping; they do not replace formal human academic peer review.',
      },
      agentTraces: [],
    };
    setActiveDossier(initialDossier);

    try {
      const response = await apiFetch('/api/research/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: runId,
          question: params.question,
          methodology: params.methodology,
          africaFirst: params.africaFirst,
          multilingual: params.multilingual ?? false,
        }),
      });

      if (!response.ok || !response.body) {
        const errText = await response.text();
        let friendlyError = errText || 'Failed to initiate research stream';
        try {
          const parsedErr = JSON.parse(errText) as { error?: string };
          if (parsedErr?.error) friendlyError = parsedErr.error;
        } catch {
          // keep plain text error
        }
        throw new Error(friendlyError);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';

        for (const block of lines) {
          const dataLine = block
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          const jsonStr = dataLine.slice(6).trim();
          if (!jsonStr) continue;
          const evt = JSON.parse(jsonStr) as PipelineEvent & {
            quotaWarning?: string;
            tokenBalance?: number;
          };

          if (evt.type === 'trace') {
            setActiveDossier((prev) =>
              prev ? { ...prev, agentTraces: evt.traces } : prev
            );
          } else if (evt.type === 'plan') {
            setActiveDossier((prev) =>
              prev ? { ...prev, plan: evt.plan } : prev
            );
          } else if (evt.type === 'sources') {
            setActiveDossier((prev) =>
              prev ? { ...prev, sources: evt.sources } : prev
            );
          } else if (evt.type === 'council') {
            setActiveDossier((prev) =>
              prev ? { ...prev, councilReports: evt.councilReports } : prev
            );
          } else if (evt.type === 'verification') {
            setActiveDossier((prev) =>
              prev
                ? {
                    ...prev,
                    claims: evt.claims,
                    debatePoints: evt.debatePoints,
                    contradictionsAndGaps: evt.contradictionsAndGaps,
                  }
                : prev
            );
          } else if (evt.type === 'gaps') {
            setActiveDossier((prev) =>
              prev ? { ...prev, candidateGaps: evt.candidateGaps } : prev
            );
          } else if (evt.type === 'knowledge_graph') {
            setActiveDossier((prev) =>
              prev ? { ...prev, knowledgeGraph: evt.knowledgeGraph } : prev
            );
          } else if (evt.type === 'complete') {
            setActiveDossier(evt.dossier);
            setDossiers((prev) => [
              evt.dossier,
              ...prev.filter((d) => d.id !== evt.dossier.id),
            ]);
            if (typeof evt.tokenBalance === 'number') {
              handleBalanceUpdated(evt.tokenBalance);
            }
            if (evt.quotaWarning) {
              setRestorationNotice(evt.quotaWarning);
            }
          } else if (evt.type === 'error') {
            setErrorMsg(evt.message);
            if (typeof evt.tokenBalance === 'number') {
              handleBalanceUpdated(evt.tokenBalance);
            }
            setActiveDossier((prev) =>
              prev ? { ...prev, status: 'failed', error: evt.message } : prev
            );
          }
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Research execution failed';
      setErrorMsg(msg);
      setActiveDossier((prev) =>
        prev ? { ...prev, status: 'failed', error: msg } : prev
      );
    } finally {
      setIsRunning(false);
    }
  };

  const reportWorkspaceSaveError = async (res: Response) => {
    if (res.ok) return;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) setRestorationNotice(data.error);
    } catch {
      // ignore
    }
  };

  const handleUpdateDossier = (updated: ResearchDossier) => {
    setActiveDossier(updated);
    setDossiers((prev) =>
      prev.map((d) => (d.id === updated.id ? updated : d))
    );
    if (currentUser) {
      apiFetch('/api/workspace/dossiers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dossier: updated }),
      })
        .then(reportWorkspaceSaveError)
        .catch(() => {});
    }
  };

  const handleDeleteDossier = (id: string) => {
    setDossiers((prev) => prev.filter((d) => d.id !== id));
    if (activeDossier?.id === id) setActiveDossier(null);
    if (currentUser) {
      apiFetch(`/api/workspace/dossiers/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  };

  const handleAddDocument = (doc: LibraryDocument, persistToServer = true) => {
    setLibraryDocuments((prev) => [doc, ...prev.filter((d) => d.id !== doc.id)]);
    if (persistToServer && currentUser) {
      apiFetch('/api/workspace/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document: doc }),
      })
        .then(reportWorkspaceSaveError)
        .catch(() => {});
    }
  };

  const handleRemoveDocument = (id: string) => {
    setLibraryDocuments((prev) => prev.filter((d) => d.id !== id));
    if (currentUser) {
      apiFetch(`/api/workspace/documents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  };

  const handleAddDataset = (ds: DatasetRecord) => {
    setDatasets((prev) => [ds, ...prev.filter((d) => d.id !== ds.id)]);
    navigate('data_lab', { datasetId: ds.id });
    if (currentUser) {
      apiFetch('/api/workspace/datasets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataset: ds }),
      })
        .then(reportWorkspaceSaveError)
        .catch(() => {});
    }
  };

  const handleDeleteDataset = (id: string) => {
    setDatasets((prev) => {
      const remaining = prev.filter((d) => d.id !== id);
      if (routeDatasetId === id) {
        navigate('data_lab', {
          datasetId: remaining[0]?.id || '',
          replace: true,
        });
      }
      return remaining;
    });
    if (currentUser) {
      apiFetch(`/api/workspace/datasets/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  };

  const handleAuthenticated = (
    user: UserProfile,
    policy?: PlatformPolicyState
  ) => {
    setCurrentUser(user);
    if (policy) setPlatformPolicy(policy);
    const intended = intendedRouteRef.current;
    intendedRouteRef.current = null;

    if (intended) {
      const allowedView =
        intended.view === 'admin_console' &&
        user.accessTier !== 'administrator'
          ? 'command_centre'
          : intended.view;
      syncStateFromRoute({ ...intended, view: allowedView }, user);
      navigate(allowedView, {
        dossierId: intended.dossierId,
        observatoryIso3: intended.observatoryIso3,
        observatoryMode: intended.observatoryMode,
        observatoryCompareIso3: intended.observatoryCompareIso3,
        discoverQuery: intended.discoverQuery,
        datasetId: intended.datasetId,
        replace: true,
      });
      return;
    }

    const defaultView =
      user.accessTier === 'administrator' ? 'admin_console' : 'command_centre';
    navigate(defaultView, { replace: true });
  };

  const handleToggleMfa = async () => {
    if (
      !currentUser ||
      currentUser.accessTier === 'administrator' ||
      (currentUser.accessTier === 'institutional' &&
        platformPolicy.requireInstitutionalMfa)
    ) {
      return;
    }
    setMfaToggleError(null);
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfaEnabled: !currentUser.mfaEnabled }),
      });
      const data = await res.json();
      if (res.ok && data.user) {
        setCurrentUser(data.user);
        if (data.policy) setPlatformPolicy(data.policy);
      } else if (data.error) {
        setMfaToggleError(data.error);
      }
    } catch {
      setMfaToggleError('Unable to update MFA setting right now.');
    }
  };

  const refreshCurrentUserFromSession = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auth/session');
      if (!res.ok) return;
      const data = (await res.json()) as {
        authenticated?: boolean;
        user?: UserProfile;
        policy?: PlatformPolicyState;
      };
      if (data.authenticated && data.user) {
        setCurrentUser(data.user);
        if (data.policy) setPlatformPolicy(data.policy);
      }
    } catch {
      // ignore
    }
  }, []);

  const clearOrcidPopup = useCallback(() => {
    orcidPopupRef.current = null;
    if (orcidPollRef.current !== null) {
      window.clearInterval(orcidPollRef.current);
      orcidPollRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearOrcidPopup();
    };
  }, [clearOrcidPopup]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!orcidPopupRef.current || event.source !== orcidPopupRef.current) {
        return;
      }
      const payload = event.data as { type?: string; error?: string } | null;
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        clearOrcidPopup();
        setOrcidLinkError(null);
        await refreshCurrentUserFromSession();
        setOrcidLinking(false);
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        clearOrcidPopup();
        setOrcidLinkError(payload.error || 'ORCID linking failed.');
        setOrcidLinking(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [clearOrcidPopup, refreshCurrentUserFromSession]);

  const handleStartOrcidLink = async () => {
    if (!currentUser || orcidLinking) return;
    setMenuOpen(true);
    setOrcidLinking(true);
    setOrcidLinkError(null);
    try {
      const res = await apiFetch('/api/auth/orcid/url?mode=link');
      const data = await res.json();
      if (!res.ok || typeof data.url !== 'string') {
        throw new Error(data.error || 'ORCID OAuth linking is not available.');
      }
      const parsed = new URL(data.url);
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'orcid.org') {
        throw new Error('Unexpected ORCID authorization URL.');
      }
      const popup = window.open(
        parsed.toString(),
        'silacia_orcid_link',
        'width=600,height=700'
      );
      if (!popup) {
        throw new Error('Please allow popups for this site to link your ORCID iD.');
      }
      clearOrcidPopup();
      orcidPopupRef.current = popup;
      orcidPollRef.current = window.setInterval(async () => {
        if (!orcidPopupRef.current || orcidPopupRef.current.closed) {
          const hadPopup = Boolean(orcidPopupRef.current);
          clearOrcidPopup();
          if (hadPopup) {
            await refreshCurrentUserFromSession();
            setOrcidLinking(false);
          }
        }
      }, 500);
    } catch (err) {
      setOrcidLinkError(
        err instanceof Error ? err.message : 'Unable to start ORCID linking.'
      );
      setOrcidLinking(false);
    }
  };

  const handleUnlinkOrcid = async () => {
    if (!currentUser || orcidLinking) return;
    setOrcidLinking(true);
    setOrcidLinkError(null);
    try {
      const res = await apiFetch('/api/auth/orcid', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok && data.user) {
        setCurrentUser(data.user);
      } else if (data.error) {
        setOrcidLinkError(data.error);
      }
    } catch {
      setOrcidLinkError('Unable to unlink ORCID iD right now.');
    } finally {
      setOrcidLinking(false);
    }
  };

  const openOrcidLinker = () => {
    void handleStartOrcidLink();
  };

  const handleSignOut = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network errors on logout
    }
    clearOrcidPopup();
    setCurrentUser(null);
    setDossiers([]);
    setActiveDossier(null);
    setLibraryDocuments([]);
    setDatasets([]);
    setRestorationNotice(null);
    setCurrentPathname('/');
    try {
      window.history.replaceState({}, '', '/');
    } catch {
      // ignore
    }
  };

  if (isPublicDocumentsPath(currentPathname)) {
    return (
      <PlatformDocumentsView
        activeSlug={parseDocumentsSlug(currentPathname)}
        isAuthenticated={Boolean(
          currentUser && currentUser.onboardingCompleted
        )}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onSelectDocument={(slug) => openDocuments(slug)}
        onReturnToApp={returnFromDocuments}
      />
    );
  }

  if (checkingSession) {
    return (
      <div className="min-h-screen w-full bg-[#101D32] text-[#F5F6F8] flex flex-col items-center justify-center gap-4">
        <img
          src="/brand/silacia-logo-light.png"
          alt="SILACIA"
          className="h-7 w-auto object-contain"
        />
        <div className="inline-flex items-center gap-2 text-xs text-slate-300">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D5B46B]" />
          Verifying recognized browser session...
        </div>
      </div>
    );
  }

  if (!currentUser || !currentUser.onboardingCompleted) {
    return (
      <AuthGatewayView
        onAuthenticated={handleAuthenticated}
        skipIntro={skipIntroOnReturn}
        onOpenDocuments={openDocuments}
        initialUserForOnboarding={
          currentUser && !currentUser.onboardingCompleted ? currentUser : null
        }
      />
    );
  }

  const visibleNavItems =
    currentUser.accessTier === 'administrator'
      ? [
          ...NAV_ITEMS,
          {
            id: 'admin_console' as WorkspaceView,
            label: 'Admin Console',
            icon: ShieldCheck,
          },
        ]
      : NAV_ITEMS;

  const currentNav = visibleNavItems.find((n) => n.id === view);

  return (
    <div className="min-h-screen w-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Borderless Top Bar */}
      <header className="w-full h-14 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8 print:hidden">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label={menuOpen ? 'Hide navigation menu' : 'Show navigation menu'}
            className="p-2 -ml-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition-colors"
          >
            {menuOpen ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
          </button>
          <img
            src="/brand/silacia-logo.png"
            alt="SILACIA"
            className="h-6 w-auto object-contain shrink-0 dark:hidden"
          />
          <img
            src="/brand/silacia-logo-light.png"
            alt="SILACIA"
            className="h-6 w-auto object-contain shrink-0 hidden dark:block"
          />
          <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap truncate">
            / {currentNav?.label}
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {currentUser.accessTier === 'administrator' ? (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap">
              <Coins className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
              Unlimited (Admin)
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setTokenModalOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-mono-tabular text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-400 transition-colors whitespace-nowrap"
            >
              <Coins className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
              <span>{(currentUser.tokenBalance ?? 0).toLocaleString()} tokens</span>
              <span className="text-blue-700 dark:text-blue-400 font-sans font-semibold">
                · Top up
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle color theme"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveDossier(null);
              setErrorMsg(null);
              navigate('command_centre', { dossierId: null });
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Investigation
          </button>
        </div>
      </header>

      {/* Hidable Left-Edge Vertically Centered Navigation Menu */}
      {menuOpen && (
        <aside
          aria-label="Research navigation"
          className="fixed left-4 top-1/2 -translate-y-1/2 z-40 w-48 max-h-[82vh] overflow-y-auto py-3 px-2 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md lg:bg-transparent lg:dark:bg-transparent lg:backdrop-blur-none rounded-xl print:hidden transition-opacity duration-200"
        >
          <nav className="space-y-0.5">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    navigate(item.id);
                    if (window.innerWidth < 1024) setMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'text-blue-700 dark:text-blue-400 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {dossiers.length > 0 && (
            <div className="mt-5 pt-4 px-3 space-y-1.5">
              <div className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                Recent
              </div>
              {dossiers.slice(0, 3).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setActiveDossier(d);
                    navigate('command_centre', { dossierId: d.id });
                    if (window.innerWidth < 1024) setMenuOpen(false);
                  }}
                  className={`w-full text-left py-1 text-[11px] truncate transition-colors ${
                    activeDossier?.id === d.id
                      ? 'font-semibold text-blue-700 dark:text-blue-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {d.question}
                </button>
              ))}
            </div>
          )}

          <div className="mt-5 pt-4 px-3 space-y-2">
            <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
              {currentUser.fullName}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              {currentUser.accessTier === 'institutional'
                ? `Institutional · ${currentUser.organisation}`
                : currentUser.accessTier === 'administrator'
                  ? 'Administrator · Governance Tier'
                  : 'Individual · Private Workspace'}
            </div>

            {/* Verified ORCID OAuth Linking across all three tiers */}
            <div className="pt-0.5 text-[10px] space-y-1">
              {currentUser.orcidId ? (
                <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                  <span
                    className="font-mono-tabular truncate"
                    title={currentUser.orcidVerifiedName || currentUser.orcidId}
                  >
                    ORCID: {currentUser.orcidId}
                  </span>
                  {!(
                    currentUser.ssoProvider === 'orcid' &&
                    currentUser.email.endsWith('.local')
                  ) && (
                    <button
                      type="button"
                      disabled={orcidLinking}
                      onClick={handleUnlinkOrcid}
                      className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50 shrink-0"
                    >
                      {orcidLinking ? '...' : 'Unlink'}
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={orcidLinking}
                  onClick={handleStartOrcidLink}
                  className="text-blue-700 dark:text-blue-400 hover:underline font-medium disabled:opacity-50"
                >
                  {orcidLinking
                    ? 'Connecting to ORCID...'
                    : 'Link personal ORCID iD'}
                </button>
              )}
              {orcidLinkError && (
                <div
                  role="alert"
                  className="text-[10px] leading-snug text-red-600 dark:text-red-400"
                >
                  {orcidLinkError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
              {currentUser.accessTier === 'administrator' ? (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  MFA: Required (Admin)
                </span>
              ) : currentUser.accessTier === 'institutional' &&
                platformPolicy.requireInstitutionalMfa ? (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  MFA: Policy Enforced
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleToggleMfa}
                  className={`font-medium transition-colors ${
                    currentUser.mfaEnabled
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {currentUser.mfaEnabled ? 'MFA: On' : 'Enable MFA'}
                </button>
              )}
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-red-600 transition-colors"
              >
                <LogOut className="w-3 h-3" />
                Sign out
              </button>
            </div>
            {mfaToggleError && (
              <p role="alert" className="text-[10px] leading-snug text-red-600 dark:text-red-400">
                {mfaToggleError}
              </p>
            )}
            <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
              <a
                href="/documents"
                onClick={(e) => {
                  if (
                    e.metaKey ||
                    e.ctrlKey ||
                    e.shiftKey ||
                    e.altKey ||
                    e.button !== 0
                  ) {
                    return;
                  }
                  e.preventDefault();
                  openDocuments();
                }}
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 hover:underline transition-colors"
              >
                Governance &amp; Legal Docs
              </a>
            </div>
          </div>
        </aside>
      )}

      {/* Main Seamless Borderless Full-Width Viewport */}
      <main
        className={`w-full px-4 sm:px-6 lg:px-8 py-5 transition-[padding] duration-200 ${
          menuOpen ? 'lg:pl-56' : ''
        }`}
      >
        {restorationNotice && (
          <div className="mb-6 flex items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400 print:hidden">
            <span>{restorationNotice}</span>
            <button
              type="button"
              onClick={() => setRestorationNotice(null)}
              className="text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
        {view === 'command_centre' && (
          <CommandCentreView
            activeDossier={activeDossier}
            isRunning={isRunning}
            errorMsg={errorMsg}
            onStartResearch={handleStartResearch}
            onNavigate={(nextV) => navigate(nextV)}
            citationFormat={citationFormat}
            typography={typography}
            onChangeTypography={setTypography}
            currentUser={currentUser}
            enforceOrcidForPublish={platformPolicy.enforceOrcidForPublish}
            onRequestOrcidLink={openOrcidLinker}
            onOpenTokenWallet={() => setTokenModalOpen(true)}
          />
        )}

        {view === 'discover' && (
          <DiscoverView
            initialQuery={routeDiscoverQuery}
            onQuerySync={(q) =>
              navigate('discover', { discoverQuery: q, replace: true })
            }
            onAddSourceToLibrary={(doc) => handleAddDocument(doc, true)}
            onLaunchResearch={handleStartResearch}
            onBalanceUpdated={handleBalanceUpdated}
          />
        )}

        {view === 'african_observatory' && (
          <AfricanObservatoryView
            initialIso3={routeObservatoryIso3}
            initialMode={routeObservatoryMode}
            initialCompareIso3={routeObservatoryCompare}
            onRouteChange={(opts) =>
              navigate('african_observatory', {
                observatoryIso3: opts.iso3,
                observatoryMode: opts.mode,
                observatoryCompareIso3: opts.compareIso3List,
              })
            }
            onDiscoverInstitution={(instName) =>
              navigate('discover', { discoverQuery: instName })
            }
            onLaunchResearch={handleStartResearch}
            onBalanceUpdated={handleBalanceUpdated}
          />
        )}

        {view === 'knowledge_graph' && (
          <KnowledgeGraphView
            activeDossier={activeDossier}
            onNavigate={(nextV) => navigate(nextV)}
            onLaunchResearch={handleStartResearch}
          />
        )}

        {view === 'data_lab' && (
          <DataLabView
            datasets={datasets}
            selectedDatasetId={routeDatasetId}
            onSelectDatasetId={(dsId) =>
              navigate('data_lab', { datasetId: dsId || '' })
            }
            onAddDataset={handleAddDataset}
            onDeleteDataset={handleDeleteDataset}
            onBalanceUpdated={handleBalanceUpdated}
          />
        )}

        {view === 'research_studio' && (
          <ResearchStudioView
            activeDossier={activeDossier}
            citationFormat={citationFormat}
            onChangeCitationFormat={setCitationFormat}
            typography={typography}
            onChangeTypography={setTypography}
            onUpdateDossier={handleUpdateDossier}
            onNavigate={(nextV) => navigate(nextV)}
            currentUser={currentUser}
            enforceOrcidForPublish={platformPolicy.enforceOrcidForPublish}
            onRequestOrcidLink={openOrcidLinker}
          />
        )}

        {view === 'knowledge_library' && (
          <KnowledgeLibraryView
            documents={libraryDocuments}
            dossiers={dossiers}
            onAddDocument={(doc) => handleAddDocument(doc, false)}
            onRemoveDocument={handleRemoveDocument}
            onOpenDossier={(dos) => {
              setActiveDossier(dos);
              navigate('command_centre', { dossierId: dos.id });
            }}
            onDeleteDossier={handleDeleteDossier}
            onLaunchResearch={handleStartResearch}
            onNavigate={(nextV) => navigate(nextV)}
            onBalanceUpdated={handleBalanceUpdated}
          />
        )}

        {view === 'architecture' && (
          <ArchitectureView
            onNavigate={(nextV) => navigate(nextV)}
            dossiersCount={dossiers.length}
            documentsCount={libraryDocuments.length}
            datasetsCount={datasets.length}
          />
        )}

        {view === 'admin_console' &&
          currentUser.accessTier === 'administrator' && (
            <AdminConsoleView
              currentUser={currentUser}
              onPolicyUpdated={(nextPolicy) => setPlatformPolicy(nextPolicy)}
              onCurrentUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
            />
          )}
      </main>

      {currentUser.accessTier !== 'administrator' && (
        <TokenWalletModal
          isOpen={tokenModalOpen}
          currentUser={currentUser}
          checkoutReturn={checkoutReturn}
          onClearCheckoutReturn={handleClearCheckoutReturn}
          onClose={() => {
            setTokenModalOpen(false);
            setCheckoutReturn(null);
          }}
          onBalanceUpdated={handleBalanceUpdated}
          onUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
        />
      )}
    </div>
  );
}
