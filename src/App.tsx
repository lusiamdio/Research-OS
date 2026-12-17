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
  theme: 'meridian_theme_v1',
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
      return localStorage.getItem(STORAGE_KEYS.theme) === 'dark';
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
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [platformPolicy, setPlatformPolicy] = useState<PlatformPolicyState>({
    requireInstitutionalMfa: false,
    allowSelfRegistration: true,
    enforceOrcidForPublish: false,
    defaultDataResidency: 'Africa & EU Sovereign Isolation',
  });
  const [orcidEditorOpen, setOrcidEditorOpen] = useState(false);
  const [orcidDraft, setOrcidDraft] = useState('');
  const [orcidLinking, setOrcidLinking] = useState(false);
  const [orcidLinkError, setOrcidLinkError] = useState<string | null>(null);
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
    if (
      !checkoutReturn ||
      !sessionToken ||
      !currentUser ||
      !currentUser.onboardingCompleted
    ) {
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
  }, [checkoutReturn, sessionToken, currentUser]);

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
        const res = await fetch('/api/auth/session', {
          method: 'GET',
          credentials: 'include',
          headers: { 'X-Requested-With': 'SILACIA-App' },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          authenticated?: boolean;
          token?: string;
          user?: UserProfile;
          policy?: PlatformPolicyState;
        };
        if (
          !cancelled &&
          data.authenticated &&
          data.token &&
          data.user
        ) {
          setSessionToken(data.token);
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
    if (
      sessionToken &&
      currentUser &&
      currentUser.onboardingCompleted
    ) {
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
  }, [sessionToken, currentUser, view]);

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
        !sessionToken ||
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
  }, [currentPathname, sessionToken, currentUser, syncStateFromRoute]);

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
    if (!sessionToken || !currentUser || !currentUser.onboardingCompleted) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/workspace', {
          credentials: 'include',
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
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
  }, [sessionToken, currentUser?.id, currentUser?.onboardingCompleted]);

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
      const response = await fetch('/api/research/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          id: runId,
          question: params.question,
          methodology: params.methodology,
          africaFirst: params.africaFirst,
          multilingual: params.multilingual ?? false,
          libraryDocuments,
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
          const evt = JSON.parse(jsonStr) as PipelineEvent;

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
              setCurrentUser((prev) =>
                prev ? { ...prev, tokenBalance: evt.tokenBalance as number } : prev
              );
            }
          } else if (evt.type === 'error') {
            setErrorMsg(evt.message);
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

  const handleUpdateDossier = (updated: ResearchDossier) => {
    setActiveDossier(updated);
    setDossiers((prev) =>
      prev.map((d) => (d.id === updated.id ? updated : d))
    );
    if (sessionToken) {
      fetch('/api/workspace/dossiers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ dossier: updated }),
      }).catch(() => {});
    }
  };

  const handleDeleteDossier = (id: string) => {
    setDossiers((prev) => prev.filter((d) => d.id !== id));
    if (activeDossier?.id === id) setActiveDossier(null);
    if (sessionToken) {
      fetch(`/api/workspace/dossiers/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
  };

  const handleAddDocument = (doc: LibraryDocument, persistToServer = true) => {
    setLibraryDocuments((prev) => [doc, ...prev.filter((d) => d.id !== doc.id)]);
    if (persistToServer && sessionToken) {
      fetch('/api/workspace/documents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ document: doc }),
      }).catch(() => {});
    }
  };

  const handleRemoveDocument = (id: string) => {
    setLibraryDocuments((prev) => prev.filter((d) => d.id !== id));
    if (sessionToken) {
      fetch(`/api/workspace/documents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
  };

  const handleAddDataset = (ds: DatasetRecord) => {
    setDatasets((prev) => [ds, ...prev.filter((d) => d.id !== ds.id)]);
    navigate('data_lab', { datasetId: ds.id });
    if (sessionToken) {
      fetch('/api/workspace/datasets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ dataset: ds }),
      }).catch(() => {});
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
    if (sessionToken) {
      fetch(`/api/workspace/datasets/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
  };

  const handleAuthenticated = (
    token: string,
    user: UserProfile,
    policy?: PlatformPolicyState
  ) => {
    setSessionToken(token);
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
      !sessionToken ||
      !currentUser ||
      currentUser.accessTier === 'institutional'
    ) {
      return;
    }
    setMfaToggleError(null);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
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

  const handleLinkOrcid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken || !currentUser || !orcidDraft.trim()) return;
    setOrcidLinking(true);
    setOrcidLinkError(null);
    try {
      const verifyRes = await fetch('/api/auth/orcid/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orcidId: orcidDraft.trim() }),
      });
      const verifyJson = await verifyRes.json();
      if (!verifyRes.ok) {
        throw new Error(verifyJson.error || 'ORCID verification failed.');
      }

      const saveRes = await fetch('/api/auth/profile', {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          orcidId: verifyJson.orcidId,
          orcidVerifiedName: verifyJson.verifiedName,
        }),
      });
      const saveJson = await saveRes.json();
      if (!saveRes.ok) {
        throw new Error(saveJson.error || 'Could not save ORCID link.');
      }
      if (saveJson.user) setCurrentUser(saveJson.user);
      setOrcidEditorOpen(false);
      setOrcidDraft('');
    } catch (err) {
      setOrcidLinkError(
        err instanceof Error ? err.message : 'Unable to link ORCID iD.'
      );
    } finally {
      setOrcidLinking(false);
    }
  };

  const handleUnlinkOrcid = async () => {
    if (!sessionToken || !currentUser) return;
    setOrcidLinking(true);
    setOrcidLinkError(null);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ orcidId: '', orcidVerifiedName: '' }),
      });
      const data = await res.json();
      if (res.ok && data.user) {
        setCurrentUser(data.user);
        setOrcidEditorOpen(false);
      }
    } catch {
      // ignore
    } finally {
      setOrcidLinking(false);
    }
  };

  const openOrcidLinker = () => {
    setMenuOpen(true);
    setOrcidDraft(currentUser?.orcidId || '');
    setOrcidLinkError(null);
    setOrcidEditorOpen(true);
  };

  const handleSignOut = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'SILACIA-App',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
      });
    } catch {
      // ignore network errors on logout
    }
    setSessionToken(null);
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
          sessionToken && currentUser && currentUser.onboardingCompleted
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

  if (!sessionToken || !currentUser || !currentUser.onboardingCompleted) {
    return (
      <AuthGatewayView
        onAuthenticated={handleAuthenticated}
        skipIntro={skipIntroOnReturn}
        onOpenDocuments={openDocuments}
        initialUserForOnboarding={
          sessionToken && currentUser && !currentUser.onboardingCompleted
            ? { token: sessionToken, user: currentUser }
            : null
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

            {/* Shared Personal ORCID Linking across all three tiers */}
            <div className="pt-0.5 text-[10px]">
              {currentUser.orcidId ? (
                <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                  <span className="font-mono-tabular truncate">
                    ORCID: {currentUser.orcidId}
                  </span>
                  <button
                    type="button"
                    onClick={openOrcidLinker}
                    className="text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
                  >
                    Edit
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openOrcidLinker}
                  className="text-blue-700 dark:text-blue-400 hover:underline font-medium"
                >
                  Link personal ORCID iD
                </button>
              )}

              {orcidEditorOpen && (
                <form
                  onSubmit={handleLinkOrcid}
                  className="mt-2 space-y-1.5 bg-slate-100/80 dark:bg-slate-900/80 p-2 rounded-lg"
                >
                  <input
                    type="text"
                    value={orcidDraft}
                    onChange={(e) => setOrcidDraft(e.target.value)}
                    placeholder="0000-0002-1825-0097"
                    className="w-full px-2 py-1 text-[10px] font-mono-tabular bg-white dark:bg-slate-950 rounded text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  {orcidLinkError && (
                    <div className="text-[10px] text-red-600 dark:text-red-400">
                      {orcidLinkError}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="submit"
                      disabled={orcidLinking || !orcidDraft.trim()}
                      className="text-[10px] font-semibold text-blue-700 dark:text-blue-400 hover:underline disabled:opacity-50"
                    >
                      {orcidLinking ? 'Verifying...' : 'Verify & Link'}
                    </button>
                    {currentUser.orcidId && (
                      <button
                        type="button"
                        disabled={orcidLinking}
                        onClick={handleUnlinkOrcid}
                        className="text-[10px] text-red-600 hover:underline"
                      >
                        Unlink
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOrcidEditorOpen(false)}
                      className="text-[10px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      Close
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
              {currentUser.accessTier === 'institutional' ? (
                <span
                  className={`font-medium ${
                    platformPolicy.requireInstitutionalMfa
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {platformPolicy.requireInstitutionalMfa
                    ? 'MFA: Policy Enforced'
                    : 'MFA: Policy Optional'}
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
            sessionToken={sessionToken}
            initialQuery={routeDiscoverQuery}
            onQuerySync={(q) =>
              navigate('discover', { discoverQuery: q, replace: true })
            }
            onAddSourceToLibrary={(doc) => handleAddDocument(doc, true)}
            onLaunchResearch={handleStartResearch}
          />
        )}

        {view === 'african_observatory' && (
          <AfricanObservatoryView
            sessionToken={sessionToken}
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
            sessionToken={sessionToken}
            datasets={datasets}
            selectedDatasetId={routeDatasetId}
            onSelectDatasetId={(dsId) =>
              navigate('data_lab', { datasetId: dsId || '' })
            }
            onAddDataset={handleAddDataset}
            onDeleteDataset={handleDeleteDataset}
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
            sessionToken={sessionToken}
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
              sessionToken={sessionToken}
              currentUser={currentUser}
              onPolicyUpdated={(nextPolicy) => setPlatformPolicy(nextPolicy)}
              onCurrentUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
            />
          )}
      </main>

      {currentUser.accessTier !== 'administrator' && (
        <TokenWalletModal
          isOpen={tokenModalOpen}
          sessionToken={sessionToken}
          currentUser={currentUser}
          checkoutReturn={checkoutReturn}
          onClearCheckoutReturn={handleClearCheckoutReturn}
          onClose={() => {
            setTokenModalOpen(false);
            setCheckoutReturn(null);
          }}
          onBalanceUpdated={handleBalanceUpdated}
        />
      )}
    </div>
  );
}
