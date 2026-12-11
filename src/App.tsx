import { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Compass,
  FileText,
  Globe,
  Layers,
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
  ReaderTypographySettings,
  ResearchDossier,
  ResearchMethodology,
  UserProfile,
  WorkspaceView,
} from './types/research';
import type { PipelineEvent } from '../server/agents';
import { AuthGatewayView } from './components/AuthGatewayView';
import { AdminConsoleView } from './components/AdminConsoleView';
import { CommandCentreView } from './components/CommandCentreView';
import { DiscoverView } from './components/DiscoverView';
import { AfricanObservatoryView } from './components/AfricanObservatoryView';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { DataLabView } from './components/DataLabView';
import { ResearchStudioView } from './components/ResearchStudioView';
import { KnowledgeLibraryView } from './components/KnowledgeLibraryView';
import { ArchitectureView } from './components/ArchitectureView';

const STORAGE_KEYS = {
  dossiers: 'meridian_dossiers_v1',
  library: 'meridian_library_v1',
  datasets: 'meridian_datasets_v1',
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
  const [view, setView] = useState<WorkspaceView>('command_centre');
  const [menuOpen, setMenuOpen] = useState(true);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.theme) === 'dark';
    } catch {
      return false;
    }
  });

  const [dossiers, setDossiers] = useState<ResearchDossier[]>(() =>
    loadJsonStorage<ResearchDossier[]>(STORAGE_KEYS.dossiers, [])
  );
  const [activeDossier, setActiveDossier] = useState<ResearchDossier | null>(
    () => {
      const saved = loadJsonStorage<ResearchDossier[]>(STORAGE_KEYS.dossiers, []);
      return saved[0] || null;
    }
  );
  const [libraryDocuments, setLibraryDocuments] = useState<LibraryDocument[]>(
    () => loadJsonStorage<LibraryDocument[]>(STORAGE_KEYS.library, [])
  );
  const [datasets, setDatasets] = useState<DatasetRecord[]>(() =>
    loadJsonStorage<DatasetRecord[]>(STORAGE_KEYS.datasets, [])
  );
  const [citationFormat, setCitationFormat] = useState<CitationFormat>('APA');
  const [typography, setTypography] = useState<ReaderTypographySettings>(() =>
    loadJsonStorage<ReaderTypographySettings>(STORAGE_KEYS.typography, {
      fontSize: 'md',
      lineSpacing: 'standard',
    })
  );
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [restorationNotice, setRestorationNotice] = useState<string | null>(
    null
  );
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
      localStorage.setItem(
        STORAGE_KEYS.dossiers,
        JSON.stringify(dossiers.slice(0, 15))
      );
    } catch {
      // ignore storage quota errors
    }
  }, [dossiers]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.library,
        JSON.stringify(libraryDocuments.slice(0, 25))
      );
    } catch {
      // ignore
    }
  }, [libraryDocuments]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.datasets,
        JSON.stringify(datasets.slice(0, 10))
      );
    } catch {
      // ignore
    }
  }, [datasets]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.typography, JSON.stringify(typography));
    } catch {
      // ignore
    }
  }, [typography]);

  const handleStartResearch = async (params: {
    question: string;
    methodology: ResearchMethodology;
    africaFirst: boolean;
    multilingual?: boolean;
  }) => {
    setView('command_centre');
    setIsRunning(true);
    setErrorMsg(null);

    const runId = `res_${Date.now()}`;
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
        headers: { 'Content-Type': 'application/json' },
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
        throw new Error(errText || 'Failed to initiate research stream');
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
  };

  const handleAuthenticated = (token: string, user: UserProfile) => {
    setSessionToken(token);
    setCurrentUser(user);
    if (user.accessTier === 'administrator') {
      setView('admin_console');
    } else {
      setView('command_centre');
    }
    if (dossiers.length > 0 || libraryDocuments.length > 0 || datasets.length > 0) {
      setRestorationNotice(
        `Workspace restored for ${user.fullName}: ${dossiers.length} dossiers, ${libraryDocuments.length} library documents, ${datasets.length} datasets.`
      );
    } else {
      setRestorationNotice(
        `Research environment configured for ${user.role} (${user.organisation}).`
      );
    }
  };

  const handleToggleMfa = async () => {
    if (!sessionToken || !currentUser) return;
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ mfaEnabled: !currentUser.mfaEnabled }),
      });
      const data = await res.json();
      if (res.ok && data.user) {
        setCurrentUser(data.user);
      }
    } catch {
      // ignore
    }
  };

  const handleSignOut = async () => {
    if (sessionToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
      } catch {
        // ignore network errors on logout
      }
    }
    setSessionToken(null);
    setCurrentUser(null);
    setRestorationNotice(null);
  };

  if (!sessionToken || !currentUser || !currentUser.onboardingCompleted) {
    return (
      <AuthGatewayView
        onAuthenticated={handleAuthenticated}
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
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            Research OS
          </span>
          <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap truncate">
            / {currentNav?.label}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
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
              setView('command_centre');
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
                    setView(item.id);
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
                    setView('command_centre');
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
            <div className="text-[10px] text-slate-400 truncate">
              {currentUser.organisation} · {currentUser.accessTier}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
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
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-red-600 transition-colors"
              >
                <LogOut className="w-3 h-3" />
                Sign out
              </button>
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
            onNavigate={setView}
            citationFormat={citationFormat}
            typography={typography}
            onChangeTypography={setTypography}
          />
        )}

        {view === 'discover' && (
          <DiscoverView
            onAddSourceToLibrary={(doc) =>
              setLibraryDocuments((prev) => [doc, ...prev])
            }
            onLaunchResearch={handleStartResearch}
          />
        )}

        {view === 'african_observatory' && (
          <AfricanObservatoryView onLaunchResearch={handleStartResearch} />
        )}

        {view === 'knowledge_graph' && (
          <KnowledgeGraphView
            activeDossier={activeDossier}
            onNavigate={setView}
          />
        )}

        {view === 'data_lab' && (
          <DataLabView
            datasets={datasets}
            onAddDataset={(ds) => setDatasets((prev) => [ds, ...prev])}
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
            onNavigate={setView}
          />
        )}

        {view === 'knowledge_library' && (
          <KnowledgeLibraryView
            documents={libraryDocuments}
            dossiers={dossiers}
            onAddDocument={(doc) =>
              setLibraryDocuments((prev) => [doc, ...prev])
            }
            onRemoveDocument={(id) =>
              setLibraryDocuments((prev) => prev.filter((d) => d.id !== id))
            }
            onOpenDossier={(dos) => setActiveDossier(dos)}
            onDeleteDossier={(id) => {
              setDossiers((prev) => prev.filter((d) => d.id !== id));
              if (activeDossier?.id === id) setActiveDossier(null);
            }}
            onNavigate={setView}
          />
        )}

        {view === 'architecture' && <ArchitectureView />}

        {view === 'admin_console' &&
          currentUser.accessTier === 'administrator' && (
            <AdminConsoleView
              sessionToken={sessionToken}
              currentUser={currentUser}
            />
          )}
      </main>
    </div>
  );
}
