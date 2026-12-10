export interface NumericColumnStats {
  column: string;
  count: number;
  mean: number;
  median: number;
  stdDev: number;
  min: number;
  max: number;
}

export interface RegressionResult {
  xCol: string;
  yCol: string;
  n: number;
  slope: number;
  intercept: number;
  r: number;
  rSquared: number;
  points: { x: number; y: number; label?: string }[];
}

export function parseCsvText(csvText: string): {
  columns: string[];
  rows: Record<string, string | number>[];
} {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { columns: [], rows: [] };
  }

  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const columns = splitLine(lines[0]).map((c, idx) => c || `col_${idx + 1}`);
  const rows: Record<string, string | number>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const vals = splitLine(lines[i]);
    const row: Record<string, string | number> = {};
    columns.forEach((col, cIdx) => {
      const raw = vals[cIdx] ?? '';
      const num = Number(raw);
      row[col] = raw !== '' && !Number.isNaN(num) ? num : raw;
    });
    rows.push(row);
  }

  return { columns, rows };
}

export function getNumericColumns(
  columns: string[],
  rows: Record<string, string | number>[]
): string[] {
  return columns.filter((col) => {
    const numericCount = rows.filter((r) => typeof r[col] === 'number' && !Number.isNaN(r[col] as number)).length;
    return numericCount >= Math.max(2, Math.floor(rows.length * 0.6));
  });
}

export function computeColumnStats(
  columns: string[],
  rows: Record<string, string | number>[]
): NumericColumnStats[] {
  const numericCols = getNumericColumns(columns, rows);
  return numericCols.map((col) => {
    const vals = rows
      .map((r) => r[col])
      .filter((v): v is number => typeof v === 'number' && !Number.isNaN(v))
      .sort((a, b) => a - b);

    const n = vals.length;
    const sum = vals.reduce((acc, v) => acc + v, 0);
    const mean = n > 0 ? sum / n : 0;
    const median =
      n === 0
        ? 0
        : n % 2 === 1
          ? vals[(n - 1) / 2]
          : (vals[n / 2 - 1] + vals[n / 2]) / 2;
    const variance =
      n > 1
        ? vals.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (n - 1)
        : 0;

    return {
      column: col,
      count: n,
      mean: Number(mean.toFixed(3)),
      median: Number(median.toFixed(3)),
      stdDev: Number(Math.sqrt(variance).toFixed(3)),
      min: n > 0 ? vals[0] : 0,
      max: n > 0 ? vals[n - 1] : 0,
    };
  });
}

export function computeLinearRegression(
  rows: Record<string, string | number>[],
  xCol: string,
  yCol: string,
  labelCol?: string
): RegressionResult | null {
  const points: { x: number; y: number; label?: string }[] = [];
  for (const r of rows) {
    const x = r[xCol];
    const y = r[yCol];
    if (typeof x === 'number' && typeof y === 'number' && !Number.isNaN(x) && !Number.isNaN(y)) {
      points.push({
        x,
        y,
        label: labelCol ? String(r[labelCol] ?? '') : undefined,
      });
    }
  }
  const n = points.length;
  if (n < 2) return null;

  const meanX = points.reduce((s, p) => s + p.x, 0) / n;
  const meanY = points.reduce((s, p) => s + p.y, 0) / n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const slope = sxx !== 0 ? sxy / sxx : 0;
  const intercept = meanY - slope * meanX;
  const denom = Math.sqrt(sxx * syy);
  const r = denom !== 0 ? sxy / denom : 0;

  return {
    xCol,
    yCol,
    n,
    slope: Number(slope.toFixed(4)),
    intercept: Number(intercept.toFixed(4)),
    r: Number(r.toFixed(4)),
    rSquared: Number((r * r).toFixed(4)),
    points,
  };
}
