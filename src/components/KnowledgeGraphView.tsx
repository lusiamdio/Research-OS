import React, { useMemo, useState } from 'react';
import { ExternalLink, Network, Play, Search } from 'lucide-react';
import type {
  KnowledgeGraphNode,
  KnowledgeNodeType,
  ResearchDossier,
  ResearchMethodology,
  WorkspaceView,
} from '../types/research';

interface KnowledgeGraphViewProps {
  activeDossier: ResearchDossier | null;
  onNavigate: (view: WorkspaceView) => void;
  onLaunchResearch?: (params: {
    question: string;
    methodology: ResearchMethodology;
    africaFirst: boolean;
    multilingual: boolean;
  }) => void;
}

const NODE_COLORS: Record<KnowledgeNodeType, string> = {
  publication: '#2563EB',
  researcher: '#0F766E',
  institution: '#4338CA',
  concept: '#7C3AED',
  policy: '#B45309',
  country: '#15803D',
  technology: '#0284C7',
  dataset: '#BE185D',
};

interface PositionedNode extends KnowledgeGraphNode {
  x: number;
  y: number;
}

export const KnowledgeGraphView: React.FC<KnowledgeGraphViewProps> = ({
  activeDossier,
  onNavigate,
  onLaunchResearch,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<KnowledgeNodeType | 'all'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const rawNodes = activeDossier?.knowledgeGraph.nodes || [];
  const rawEdges = activeDossier?.knowledgeGraph.edges || [];

  const filteredNodes = useMemo(() => {
    return rawNodes.filter((n) => {
      const matchesType = typeFilter === 'all' || n.type === typeFilter;
      const matchesSearch =
        !searchTerm.trim() ||
        n.label.toLowerCase().includes(searchTerm.toLowerCase());
      return matchesType && matchesSearch;
    });
  }, [rawNodes, typeFilter, searchTerm]);

  const positionedNodes: PositionedNode[] = useMemo(() => {
    const width = 820;
    const height = 520;
    const cx = width / 2;
    const cy = height / 2;
    const count = filteredNodes.length;
    if (count === 0) return [];

    const sorted = [...filteredNodes].sort((a, b) =>
      a.type.localeCompare(b.type)
    );

    const degreeMap = new Map<string, number>();
    for (const e of rawEdges) {
      degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1);
    }

    return sorted.map((node, i) => {
      const deg = degreeMap.get(node.id) || 0;
      const isCore = deg >= 3;
      const radiusX = isCore ? 155 : 295;
      const radiusY = isCore ? 115 : 198;
      const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
      return {
        ...node,
        x: Math.round(cx + Math.cos(angle) * radiusX),
        y: Math.round(cy + Math.sin(angle) * radiusY),
      };
    });
  }, [filteredNodes, rawEdges]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const n of positionedNodes) map.set(n.id, n);
    return map;
  }, [positionedNodes]);

  const visibleEdges = useMemo(() => {
    return rawEdges.filter(
      (e) => nodeMap.has(e.source) && nodeMap.has(e.target)
    );
  }, [rawEdges, nodeMap]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) || null : null;
  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return visibleEdges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id
    );
  }, [selectedNode, visibleEdges]);

  const presentTypes = useMemo(() => {
    return Array.from(new Set(rawNodes.map((n) => n.type)));
  }, [rawNodes]);

  if (!activeDossier || rawNodes.length === 0) {
    return (
      <div className="py-16 text-center space-y-3">
        <Network className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          No Knowledge Graph Generated Yet
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Run an investigation in the Command Centre to extract entities, institutions, policies, and citation relationships.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('command_centre')}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
        >
          Go to Command Centre
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Knowledge Graph Explorer
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {rawNodes.length} entities · {rawEdges.length} relationships extracted from retrieved evidence
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter entities..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-100/70 dark:bg-slate-900/60 text-slate-900 dark:text-slate-100 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className={`font-medium transition-colors ${
                typeFilter === 'all'
                  ? 'text-blue-700 dark:text-blue-400 font-semibold'
                  : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              All
            </button>
            {presentTypes.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`font-medium capitalize transition-colors ${
                  typeFilter === t
                    ? 'text-blue-700 dark:text-blue-400 font-semibold'
                    : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
        <div className="xl:col-span-8 overflow-hidden">
          <svg
            viewBox="0 0 820 520"
            className="w-full h-[500px] xl:h-[620px] select-none"
            role="img"
            aria-label="Extracted Knowledge Graph"
          >
            <defs>
              <marker
                id="kg-arrow"
                markerWidth="8"
                markerHeight="6"
                refX="18"
                refY="3"
                orient="auto"
              >
                <polygon points="0 0, 8 3, 0 6" fill="#94A3B8" />
              </marker>
            </defs>

            {visibleEdges.map((edge) => {
              const s = nodeMap.get(edge.source);
              const t = nodeMap.get(edge.target);
              if (!s || !t) return null;
              const isHighlighted =
                selectedNode &&
                (selectedNode.id === s.id || selectedNode.id === t.id);
              const mx = (s.x + t.x) / 2;
              const my = (s.y + t.y) / 2;

              return (
                <g key={edge.id}>
                  <line
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    stroke={isHighlighted ? '#2563EB' : '#CBD5E1'}
                    strokeOpacity={
                      selectedNode ? (isHighlighted ? 0.95 : 0.25) : 0.65
                    }
                    strokeWidth={isHighlighted ? 2 : 1.2}
                    markerEnd="url(#kg-arrow)"
                  />
                  {isHighlighted && (
                    <text
                      x={mx}
                      y={my - 4}
                      textAnchor="middle"
                      className="text-[9px] fill-blue-700 dark:fill-blue-300 font-medium"
                    >
                      {edge.relation}
                    </text>
                  )}
                </g>
              );
            })}

            {positionedNodes.map((node) => {
              const isSelected = selectedNode?.id === node.id;
              const isNeighbor =
                selectedNode &&
                connectedEdges.some(
                  (e) => e.source === node.id || e.target === node.id
                );
              const dimmed =
                selectedNode !== null && !isSelected && !isNeighbor;
              const fill = NODE_COLORS[node.type] || '#334155';

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() =>
                    setSelectedNodeId(isSelected ? null : node.id)
                  }
                  className="cursor-pointer"
                  opacity={dimmed ? 0.35 : 1}
                >
                  <circle r={isSelected ? 13 : 9} fill={fill} />
                  <text
                    y={22}
                    textAnchor="middle"
                    className="text-[10px] font-medium fill-slate-800 dark:fill-slate-200"
                  >
                    {node.label.length > 22
                      ? `${node.label.slice(0, 20)}...`
                      : node.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <aside className="xl:col-span-4 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Entity Inspector
          </h2>
          {selectedNode ? (
            <div className="space-y-4">
              <div>
                <div className="text-xs font-medium capitalize text-slate-400">
                  {selectedNode.type}
                </div>
                <div className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {selectedNode.label}
                </div>
                {selectedNode.description && (
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                    {selectedNode.description}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Relationships ({connectedEdges.length})
                </div>
                <ul className="space-y-2.5 text-xs">
                  {connectedEdges.map((e) => {
                    const otherId =
                      e.source === selectedNode.id ? e.target : e.source;
                    const other = nodeMap.get(otherId);
                    const dir =
                      e.source === selectedNode.id ? 'outgoing' : 'incoming';
                    return (
                      <li key={e.id}>
                        <div className="font-mono-tabular text-[11px] text-slate-400">
                          {dir === 'outgoing'
                            ? `-> ${e.relation}`
                            : `<- ${e.relation}`}
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(otherId)}
                          className="font-medium text-blue-700 dark:text-blue-400 hover:underline text-left"
                        >
                          {other?.label || otherId}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {selectedNode.sourceIds && selectedNode.sourceIds.length > 0 && (
                <div className="space-y-2 pt-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Supporting Sources
                  </div>
                  <div className="space-y-2 text-xs">
                    {selectedNode.sourceIds.map((sid) => {
                      const src = activeDossier.sources.find((s) => s.id === sid);
                      if (!src) return null;
                      return (
                        <div key={sid} className="space-y-0.5">
                          <div className="font-mono-tabular text-[11px] text-slate-400">
                            [{src.id}] · {src.year ?? 'n.d.'}
                          </div>
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            {src.title}
                          </div>
                          {src.url.startsWith('http') && (
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                            >
                              Open Source
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {onLaunchResearch && (
                <button
                  type="button"
                  onClick={() =>
                    onLaunchResearch({
                      question: `Investigate the role, empirical evidence, and policy relationships of "${selectedNode.label}" (${selectedNode.type}) in relation to: ${activeDossier.question}`,
                      methodology: 'deep_research',
                      africaFirst: activeDossier.africaFirst,
                      multilingual: Boolean(activeDossier.multilingual),
                    })
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline pt-2"
                >
                  <Play className="w-3.5 h-3.5" />
                  Investigate Entity in Council
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400 leading-relaxed">
              Select any node on the canvas to inspect its entity type, provenance, and typed relationships.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
};
