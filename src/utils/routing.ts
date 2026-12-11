import type { WorkspaceView } from '../types/research';

export interface ParsedWorkspaceRoute {
  view: WorkspaceView;
  dossierId?: string;
  observatoryIso3?: string;
  observatoryMode?: 'profile' | 'compare';
  observatoryCompareIso3?: string[];
  discoverQuery?: string;
  datasetId?: string;
}

const VIEW_TO_SLUG: Record<WorkspaceView, string> = {
  command_centre: 'command-centre',
  discover: 'discover',
  african_observatory: 'observatory',
  knowledge_graph: 'knowledge-graph',
  data_lab: 'data-lab',
  research_studio: 'research-studio',
  knowledge_library: 'library',
  architecture: 'blueprint',
  admin_console: 'admin',
};

const SLUG_TO_VIEW: Record<string, WorkspaceView> = {
  'command-centre': 'command_centre',
  discover: 'discover',
  observatory: 'african_observatory',
  'knowledge-graph': 'knowledge_graph',
  'data-lab': 'data_lab',
  'research-studio': 'research_studio',
  library: 'knowledge_library',
  blueprint: 'architecture',
  admin: 'admin_console',
};

export function parseWorkspaceUrl(
  pathname: string,
  search = ''
): ParsedWorkspaceRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const segments = cleanPath.split('/').filter(Boolean);
  const params = new URLSearchParams(search);

  const rawSlug = (segments[0] || '').toLowerCase();
  const view: WorkspaceView = SLUG_TO_VIEW[rawSlug] || 'command_centre';
  const subId = segments[1] ? decodeURIComponent(segments[1]) : undefined;

  if (
    view === 'command_centre' ||
    view === 'knowledge_graph' ||
    view === 'research_studio'
  ) {
    return {
      view,
      dossierId: subId || params.get('dossier') || undefined,
    };
  }

  if (view === 'african_observatory') {
    const modeParam = params.get('mode') === 'compare' ? 'compare' : 'profile';
    const countriesParam = (params.get('countries') || '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .slice(0, 3);
    return {
      view,
      observatoryIso3: subId ? subId.toUpperCase() : undefined,
      observatoryMode: modeParam,
      observatoryCompareIso3:
        countriesParam.length > 0 ? countriesParam : undefined,
    };
  }

  if (view === 'discover') {
    return {
      view,
      discoverQuery: params.get('q') || undefined,
    };
  }

  if (view === 'data_lab') {
    return {
      view,
      datasetId: subId || params.get('dataset') || undefined,
    };
  }

  return { view };
}

export function buildWorkspaceUrl(route: ParsedWorkspaceRoute): string {
  const slug = VIEW_TO_SLUG[route.view] || 'command-centre';
  const params = new URLSearchParams();
  let path = `/${slug}`;

  if (
    (route.view === 'command_centre' ||
      route.view === 'knowledge_graph' ||
      route.view === 'research_studio') &&
    route.dossierId
  ) {
    path += `/${encodeURIComponent(route.dossierId)}`;
  } else if (route.view === 'data_lab' && route.datasetId) {
    path += `/${encodeURIComponent(route.datasetId)}`;
  } else if (route.view === 'african_observatory') {
    if (route.observatoryMode === 'compare') {
      params.set('mode', 'compare');
      if (
        route.observatoryCompareIso3 &&
        route.observatoryCompareIso3.length > 0
      ) {
        params.set(
          'countries',
          route.observatoryCompareIso3.slice(0, 3).join(',')
        );
      }
    } else if (route.observatoryIso3) {
      path += `/${encodeURIComponent(route.observatoryIso3.toUpperCase())}`;
    }
  } else if (route.view === 'discover' && route.discoverQuery?.trim()) {
    params.set('q', route.discoverQuery.trim());
  }

  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export function isPublicDocumentsPath(pathname: string): boolean {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  return cleanPath === '/documents' || cleanPath.startsWith('/documents/');
}

export function parseDocumentsSlug(pathname: string): string | undefined {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const segments = cleanPath.split('/').filter(Boolean);
  if (segments[0]?.toLowerCase() !== 'documents') return undefined;
  return segments[1] ? decodeURIComponent(segments[1]) : undefined;
}

export function buildDocumentsUrl(slug?: string): string {
  return slug ? `/documents/${encodeURIComponent(slug)}` : '/documents';
}

