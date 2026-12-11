import React, { useEffect, useRef } from 'react';

interface NetworkNode {
  xPct: number;
  yPct: number;
  vx: number;
  vy: number;
  radius: number;
  label: string;
  kind: 'discipline' | 'institution' | 'dataset' | 'paper';
}

const INITIAL_NODES: NetworkNode[] = [
  { xPct: 0.16, yPct: 0.22, vx: 0.00012, vy: 0.00008, radius: 4.5, label: 'AI & Labour Economics', kind: 'discipline' },
  { xPct: 0.42, yPct: 0.18, vx: -0.00009, vy: 0.00011, radius: 5, label: 'OpenAlex Corpus', kind: 'dataset' },
  { xPct: 0.72, yPct: 0.24, vx: -0.00011, vy: -0.00007, radius: 4, label: 'University Networks', kind: 'institution' },
  { xPct: 0.28, yPct: 0.44, vx: 0.0001, vy: -0.0001, radius: 5.5, label: 'Evidence Verification', kind: 'paper' },
  { xPct: 0.56, yPct: 0.42, vx: -0.00008, vy: 0.00009, radius: 4.5, label: 'Public Policy', kind: 'discipline' },
  { xPct: 0.82, yPct: 0.48, vx: -0.00012, vy: 0.00006, radius: 4, label: 'World Bank Open Data', kind: 'dataset' },
  { xPct: 0.18, yPct: 0.68, vx: 0.00009, vy: -0.00008, radius: 4, label: 'Climate & Energy', kind: 'discipline' },
  { xPct: 0.46, yPct: 0.66, vx: 0.00011, vy: 0.00007, radius: 5, label: 'Peer-Reviewed DOIs', kind: 'paper' },
  { xPct: 0.68, yPct: 0.72, vx: -0.0001, vy: -0.00009, radius: 4.5, label: 'African Observatory', kind: 'institution' },
  { xPct: 0.34, yPct: 0.84, vx: 0.00007, vy: -0.00011, radius: 3.8, label: 'Cross-Language Index', kind: 'dataset' },
  { xPct: 0.78, yPct: 0.84, vx: -0.00008, vy: -0.00008, radius: 3.8, label: 'ORCID Provenance', kind: 'institution' },
];

const EDGES: Array<[number, number]> = [
  [0, 1],
  [0, 3],
  [1, 2],
  [1, 3],
  [1, 4],
  [2, 4],
  [2, 5],
  [3, 4],
  [3, 6],
  [3, 7],
  [4, 5],
  [4, 7],
  [4, 8],
  [5, 8],
  [6, 7],
  [6, 9],
  [7, 8],
  [7, 9],
  [8, 10],
  [9, 10],
];

export const ResearchNetworkCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const nodes = INITIAL_NODES.map((n) => ({ ...n }));
    let animId = 0;
    let tick = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);

      if (!prefersReduced) {
        tick += 0.008;
        for (const node of nodes) {
          node.xPct += node.vx;
          node.yPct += node.vy;
          if (node.xPct < 0.08 || node.xPct > 0.92) node.vx *= -1;
          if (node.yPct < 0.12 || node.yPct > 0.9) node.vy *= -1;
        }
      }

      // Draw subtle edges
      for (let i = 0; i < EDGES.length; i++) {
        const [aIdx, bIdx] = EDGES[i];
        const a = nodes[aIdx];
        const b = nodes[bIdx];
        const ax = a.xPct * w;
        const ay = a.yPct * h;
        const bx = b.xPct * w;
        const by = b.yPct * h;

        const isGoldEdge = i % 4 === 0;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = isGoldEdge
          ? 'rgba(213, 180, 107, 0.22)'
          : 'rgba(71, 118, 168, 0.26)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Subtle traveling signal pulse along select edges
        if (!prefersReduced && i % 3 === 0) {
          const t = (tick + i * 0.27) % 1;
          const px = ax + (bx - ax) * t;
          const py = ay + (by - ay) * t;
          ctx.beginPath();
          ctx.arc(px, py, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = isGoldEdge
            ? 'rgba(213, 180, 107, 0.72)'
            : 'rgba(130, 174, 224, 0.68)';
          ctx.fill();
        }
      }

      // Draw nodes and delicate scientific labels
      for (const node of nodes) {
        const nx = node.xPct * w;
        const ny = node.yPct * h;
        const isGold = node.kind === 'paper' || node.kind === 'institution';

        // Outer halo
        ctx.beginPath();
        ctx.arc(nx, ny, node.radius + 5, 0, Math.PI * 2);
        ctx.fillStyle = isGold
          ? 'rgba(213, 180, 107, 0.10)'
          : 'rgba(71, 118, 168, 0.14)';
        ctx.fill();

        // Core node
        ctx.beginPath();
        ctx.arc(nx, ny, node.radius, 0, Math.PI * 2);
        ctx.fillStyle = isGold ? '#D5B46B' : '#4776A8';
        ctx.fill();

        // Label
        ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = 'rgba(245, 246, 248, 0.42)';
        ctx.fillText(node.label, nx + node.radius + 7, ny + 3.5);
      }

      if (!prefersReduced) {
        animId = window.requestAnimationFrame(draw);
      }
    };

    draw();

    return () => {
      window.removeEventListener('resize', resize);
      if (animId) window.cancelAnimationFrame(animId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none opacity-85"
    />
  );
};
