import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Code2, Download, Loader2, Play, Trash2, Upload } from 'lucide-react';
import type { DatasetRecord } from '../types/research';
import {
  computeColumnStats,
  computeLinearRegression,
  getNumericColumns,
  parseCsvText,
} from '../utils/statistics';
import { downloadTextFile } from '../utils/citations';
import { apiFetch } from '../utils/api';

interface DataLabViewProps {
  datasets: DatasetRecord[];
  selectedDatasetId?: string;
  onSelectDatasetId?: (id?: string) => void;
  onAddDataset: (ds: DatasetRecord) => void;
  onDeleteDataset?: (id: string) => void;
  onBalanceUpdated?: (nextBalance: number) => void;
}

const SAMPLE_AFRICA_RD_CSV = `Country,Region,GERD_Pct_GDP,Researchers_Per_Million,Internet_Penetration_Pct,Clean_Electricity_Pct,Digital_Gov_Index
South Africa,Southern Africa,0.62,484,74.7,18.4,0.74
Kenya,East Africa,0.79,221,40.8,89.2,0.68
Egypt,North Africa,0.96,838,72.2,12.1,0.66
Morocco,North Africa,0.75,1072,89.9,21.5,0.65
Rwanda,East Africa,0.69,92,34.4,54.0,0.71
Ghana,West Africa,0.38,89,68.6,31.2,0.62
Nigeria,West Africa,0.28,39,55.4,24.8,0.56
Tunisia,North Africa,0.75,1968,79.0,5.2,0.69
Senegal,West Africa,0.58,546,60.0,22.4,0.59
Ethiopia,East Africa,0.27,91,19.4,96.1,0.48`;

export const DataLabView: React.FC<DataLabViewProps> = ({
  datasets,
  selectedDatasetId,
  onSelectDatasetId,
  onAddDataset,
  onDeleteDataset,
  onBalanceUpdated,
}) => {
  const [activeId, setActiveId] = useState<string>(
    selectedDatasetId || datasets[0]?.id || ''
  );
  const [xCol, setXCol] = useState<string>('');
  const [yCol, setYCol] = useState<string>('');
  const [objective, setObjective] = useState(
    'Analyze correlation between research capacity, digital infrastructure, and e-governance readiness.'
  );
  const [aiAnalysis, setAiAnalysis] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedDatasetId) {
      setActiveId(selectedDatasetId);
    }
  }, [selectedDatasetId]);

  const activeDataset =
    datasets.find((d) => d.id === activeId) || datasets[0] || null;

  const numericCols = useMemo(() => {
    if (!activeDataset) return [];
    return getNumericColumns(activeDataset.columns, activeDataset.rows);
  }, [activeDataset]);

  const effectiveX =
    xCol && numericCols.includes(xCol) ? xCol : numericCols[0] || '';
  const effectiveY =
    yCol && numericCols.includes(yCol)
      ? yCol
      : numericCols[1] || numericCols[0] || '';

  const stats = useMemo(() => {
    if (!activeDataset) return [];
    return computeColumnStats(activeDataset.columns, activeDataset.rows);
  }, [activeDataset]);

  const regression = useMemo(() => {
    if (!activeDataset || !effectiveX || !effectiveY) return null;
    const labelCol = activeDataset.columns.find((c) => !numericCols.includes(c));
    return computeLinearRegression(
      activeDataset.rows,
      effectiveX,
      effectiveY,
      labelCol
    );
  }, [activeDataset, effectiveX, effectiveY, numericCols]);

  const handleLoadSample = () => {
    const parsed = parseCsvText(SAMPLE_AFRICA_RD_CSV);
    const ds: DatasetRecord = {
      id: `ds_sample_${Date.now()}`,
      name: 'African Research & Digital Infrastructure Benchmark',
      sourceLabel: 'UNESCO / ITU / UN E-Government Reference Indicators',
      createdAt: new Date().toISOString(),
      columns: parsed.columns,
      rows: parsed.rows,
    };
    onAddDataset(ds);
    setActiveId(ds.id);
    setAiAnalysis('');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const json = JSON.parse(text);
        const rows = Array.isArray(json) ? json : json.rows || json.data || [];
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error('JSON file must contain an array of data records.');
        }
        const columns = Object.keys(rows[0]);
        const ds: DatasetRecord = {
          id: `ds_${Date.now()}`,
          name: file.name.replace(/\.[^.]+$/, ''),
          sourceLabel: `Uploaded JSON · ${file.name}`,
          createdAt: new Date().toISOString(),
          columns,
          rows,
        };
        onAddDataset(ds);
        setActiveId(ds.id);
      } else {
        const parsed = parseCsvText(text);
        if (parsed.columns.length === 0 || parsed.rows.length === 0) {
          throw new Error('CSV must include a header row and at least one data row.');
        }
        const ds: DatasetRecord = {
          id: `ds_${Date.now()}`,
          name: file.name.replace(/\.[^.]+$/, ''),
          sourceLabel: `Uploaded CSV · ${file.name}`,
          createdAt: new Date().toISOString(),
          columns: parsed.columns,
          rows: parsed.rows,
        };
        onAddDataset(ds);
        setActiveId(ds.id);
      }
      setAiAnalysis('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse dataset');
    }
    e.target.value = '';
  };

  const handleRunAiInterpretation = async () => {
    if (!activeDataset) return;
    setAnalyzing(true);
    setError(null);
    try {
      const res = await apiFetch('/api/datalab/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetName: activeDataset.name,
          question: objective,
          summaryStats: {
            rowCount: activeDataset.rows.length,
            descriptiveStatistics: stats,
            olsRegression: regression
              ? {
                  x: regression.xCol,
                  y: regression.yCol,
                  n: regression.n,
                  slope: regression.slope,
                  intercept: regression.intercept,
                  pearsonR: regression.r,
                  rSquared: regression.rSquared,
                }
              : null,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed');
      setAiAnalysis(data.analysis || '');
      if (typeof data.tokenBalance === 'number') {
        onBalanceUpdated?.(data.tokenBalance);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const chartPlot = useMemo(() => {
    if (!regression || regression.points.length === 0) return null;
    const xs = regression.points.map((p) => p.x);
    const ys = regression.points.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const padX = (maxX - minX) * 0.1 || 1;
    const padY = (maxY - minY) * 0.1 || 1;
    const x0 = minX - padX;
    const x1 = maxX + padX;
    const y0 = minY - padY;
    const y1 = maxY + padY;

    const W = 520;
    const H = 260;
    const mL = 44;
    const mR = 20;
    const mT = 16;
    const mB = 34;

    const toSvgX = (v: number) => mL + ((v - x0) / (x1 - x0)) * (W - mL - mR);
    const toSvgY = (v: number) => H - mB - ((v - y0) / (y1 - y0)) * (H - mT - mB);

    const lineY1 = regression.slope * x0 + regression.intercept;
    const lineY2 = regression.slope * x1 + regression.intercept;

    return {
      W,
      H,
      mL,
      mR,
      mT,
      mB,
      pts: regression.points.map((p) => ({
        ...p,
        sx: toSvgX(p.x),
        sy: toSvgY(p.y),
      })),
      regLine: {
        x1: toSvgX(x0),
        y1: toSvgY(lineY1),
        x2: toSvgX(x1),
        y2: toSvgY(lineY2),
      },
    };
  }, [regression]);

  return (
    <div className="space-y-10">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Data Science & Computational Lab
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Deterministic descriptive statistics, OLS regression modeling, and reproducible Python audit scripts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={handleLoadSample}
            className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap"
          >
            Load Africa R&D Benchmark
          </button>

          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            Upload CSV / JSON
            <input
              type="file"
              accept=".csv,.json"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>
      </section>

      {error && <div className="text-sm text-red-700 dark:text-red-400">{error}</div>}

      {!activeDataset ? (
        <div className="py-16 text-center space-y-3">
          <BarChart3 className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No Dataset Loaded
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Upload a structured CSV or JSON dataset, or load the African Research & Digital Infrastructure indicator benchmark.
          </p>
        </div>
      ) : (
        <div className="space-y-10">
          {datasets.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                {datasets.map((ds) => (
                  <button
                    key={ds.id}
                    type="button"
                    onClick={() => {
                      setActiveId(ds.id);
                      onSelectDatasetId?.(ds.id);
                      setAiAnalysis('');
                    }}
                    className={`font-medium transition-colors ${
                      ds.id === activeDataset.id
                        ? 'text-blue-700 dark:text-blue-400 font-semibold'
                        : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {ds.name}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => {
                    const payload = {
                      dataset: activeDataset.name,
                      sourceLabel: activeDataset.sourceLabel,
                      rowCount: activeDataset.rows.length,
                      descriptiveStatistics: stats,
                      olsRegression: regression,
                    };
                    downloadTextFile(
                      `silacia-stats-${activeDataset.id}.json`,
                      JSON.stringify(payload, null, 2),
                      'application/json;charset=utf-8'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Stats JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fencedMatch = aiAnalysis.match(/```python\s*([\s\S]*?)```/i);
                    const scriptBody = fencedMatch
                      ? fencedMatch[1].trim()
                      : `import pandas as pd\nfrom scipy import stats\n\n# Dataset: ${activeDataset.name}\n# Columns: ${activeDataset.columns.join(', ')}\ndf = pd.DataFrame(${JSON.stringify(activeDataset.rows.slice(0, 100))})\nprint(df.describe())\n${
                          effectiveX && effectiveY
                            ? `res = stats.linregress(df["${effectiveX}"], df["${effectiveY}"])\nprint(f"slope={res.slope:.4f}, intercept={res.intercept:.4f}, r={res.rvalue:.4f}, r2={res.rvalue**2:.4f}")\n`
                            : ''
                        }`;
                    downloadTextFile(
                      `silacia-analysis-${activeDataset.id}.py`,
                      scriptBody,
                      'text/x-python;charset=utf-8'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Download Python (.py)
                </button>
                {onDeleteDataset && (
                  <button
                    type="button"
                    onClick={() => onDeleteDataset(activeDataset.id)}
                    className="inline-flex items-center gap-1 font-medium text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Dataset
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Descriptive Statistics Table */}
          <section className="space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {activeDataset.name} — Descriptive Statistics
              </h2>
              <p className="text-xs text-slate-400">
                {activeDataset.sourceLabel} · {activeDataset.rows.length} observations
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left py-2.5 pr-4 font-semibold">Variable</th>
                    <th className="text-right py-2.5 px-3 font-semibold">N</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Mean</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Median</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Std Dev</th>
                    <th className="text-right py-2.5 px-3 font-semibold">Min</th>
                    <th className="text-right py-2.5 pl-3 font-semibold">Max</th>
                  </tr>
                </thead>
                <tbody className="font-mono-tabular">
                  {stats.map((s) => (
                    <tr
                      key={s.column}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40"
                    >
                      <td className="py-2.5 pr-4 font-sans font-medium text-slate-900 dark:text-slate-100">
                        {s.column}
                      </td>
                      <td className="py-2.5 px-3 text-right">{s.count}</td>
                      <td className="py-2.5 px-3 text-right">{s.mean}</td>
                      <td className="py-2.5 px-3 text-right">{s.median}</td>
                      <td className="py-2.5 px-3 text-right">{s.stdDev}</td>
                      <td className="py-2.5 px-3 text-right">{s.min}</td>
                      <td className="py-2.5 pl-3 text-right">{s.max}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
            <section className="xl:col-span-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  OLS Linear Regression
                </h2>
                <div className="flex items-center gap-2 text-xs">
                  <select
                    value={effectiveX}
                    onChange={(e) => setXCol(e.target.value)}
                    className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1 text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    {numericCols.map((c) => (
                      <option key={c} value={c}>
                        X: {c}
                      </option>
                    ))}
                  </select>
                  <select
                    value={effectiveY}
                    onChange={(e) => setYCol(e.target.value)}
                    className="rounded-md bg-slate-100/70 dark:bg-slate-900/60 px-2.5 py-1 text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    {numericCols.map((c) => (
                      <option key={c} value={c}>
                        Y: {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {chartPlot && regression && (
                <>
                  <svg
                    viewBox={`0 0 ${chartPlot.W} ${chartPlot.H}`}
                    className="w-full h-64"
                  >
                    <line
                      x1={chartPlot.mL}
                      y1={chartPlot.H - chartPlot.mB}
                      x2={chartPlot.W - chartPlot.mR}
                      y2={chartPlot.H - chartPlot.mB}
                      stroke="#94A3B8"
                      strokeWidth={1}
                    />
                    <line
                      x1={chartPlot.mL}
                      y1={chartPlot.mT}
                      x2={chartPlot.mL}
                      y2={chartPlot.H - chartPlot.mB}
                      stroke="#94A3B8"
                      strokeWidth={1}
                    />
                    <line
                      x1={chartPlot.regLine.x1}
                      y1={chartPlot.regLine.y1}
                      x2={chartPlot.regLine.x2}
                      y2={chartPlot.regLine.y2}
                      stroke="#2563EB"
                      strokeWidth={1.8}
                      strokeDasharray="4 3"
                    />
                    {chartPlot.pts.map((pt, idx) => (
                      <g key={idx}>
                        <circle cx={pt.sx} cy={pt.sy} r={4.5} fill="#1D4ED8" />
                        {pt.label && (
                          <text
                            x={pt.sx + 7}
                            y={pt.sy + 3}
                            className="text-[9px] fill-slate-500 dark:fill-slate-400"
                          >
                            {pt.label}
                          </text>
                        )}
                      </g>
                    ))}
                    <text
                      x={chartPlot.W / 2}
                      y={chartPlot.H - 8}
                      textAnchor="middle"
                      className="text-[10px] fill-slate-500"
                    >
                      {regression.xCol}
                    </text>
                  </svg>

                  <div className="grid grid-cols-4 gap-4 font-mono-tabular text-xs">
                    <div>
                      <div className="text-slate-400">Pearson r</div>
                      <div className="font-semibold">{regression.r}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">R²</div>
                      <div className="font-semibold">{regression.rSquared}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Slope</div>
                      <div className="font-semibold">{regression.slope}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Intercept</div>
                      <div className="font-semibold">{regression.intercept}</div>
                    </div>
                  </div>
                </>
              )}
            </section>

            <section className="xl:col-span-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Data Analysis Agent & Reproducible Script
              </h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  className="flex-1 rounded-lg bg-slate-100/70 dark:bg-slate-900/60 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleRunAiInterpretation}
                  disabled={analyzing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {analyzing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  Analyze
                </button>
              </div>

              {aiAnalysis ? (
                <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto font-mono-tabular">
                  {aiAnalysis}
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  Run the Data Analysis Agent to interpret the computed statistics and generate a reproducible Python script (10 tokens).
                </p>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
