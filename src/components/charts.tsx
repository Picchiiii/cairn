import { useRef, useState, type ReactNode } from 'react';

/**
 * Small SVG charts. Thin marks, 4px rounded data-ends on the baseline, recessive
 * grid, hover tooltips with hit targets larger than the marks, one axis only.
 */

type Tip = { x: number; y: number; content: ReactNode } | null;

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

export function BarChart({ data, height = 180, format = (v: number) => String(v), color = 'var(--ink)', label }: {
  data: { label: string; value: number; detail?: string }[]; height?: number; format?: (v: number) => string; color?: string; label: string;
}) {
  const [tip, setTip] = useState<Tip>(null);
  const [hover, setHover] = useState(-1);
  const ref = useRef<HTMLDivElement>(null);
  const W = 380, H = height, padL = 4, padB = 22, padT = 18;
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const bw = (W - padL) / Math.max(1, data.length);
  const barW = Math.min(44, bw * 0.56);
  const y = (v: number) => padT + (H - padB - padT) * (1 - v / max);
  const peak = data.reduce((m, d, i) => (d.value > (data[m]?.value ?? -1) ? i : m), 0);
  return (
    <div className="chart" ref={ref} onMouseLeave={() => { setTip(null); setHover(-1); }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {[0.5, 1].map((f) => <line key={f} className="grid-line" x1={0} x2={W} y1={y(max * f)} y2={y(max * f)} strokeDasharray="2 4" />)}
        <line className="grid-line" x1={0} x2={W} y1={H - padB} y2={H - padB} />
        {data.map((d, i) => {
          const x = padL + i * bw + (bw - barW) / 2;
          const top = y(d.value);
          const h = Math.max(0, H - padB - top);
          const r = Math.min(4, h / 2, barW / 2);
          return (
            <g key={i}>
              {h > 0 && (
                <path
                  d={`M${x},${H - padB} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${H - padB} Z`}
                  fill={color} opacity={hover === -1 || hover === i ? 1 : 0.35} style={{ transition: 'opacity .15s' }}
                />
              )}
              {i === peak && d.value > 0 && <text className="axis" x={x + barW / 2} y={top - 6} textAnchor="middle" style={{ fill: 'var(--ink-2)' }}>{format(d.value)}</text>}
              <text className="axis" x={x + barW / 2} y={H - 6} textAnchor="middle">{d.label}</text>
              <rect
                className="hit" x={padL + i * bw} y={0} width={bw} height={H}
                onMouseEnter={() => {
                  setHover(i);
                  const box = ref.current!.getBoundingClientRect();
                  setTip({ x: ((x + barW / 2) / W) * box.width, y: (top / H) * box.height, content: <><b>{format(d.value)}</b> · {d.detail ?? d.label}</> });
                }}
              />
            </g>
          );
        })}
      </svg>
      {tip && <div className="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.content}</div>}
    </div>
  );
}

export function LineChart({ points, height = 160, max: fixedMax, format = (v: number) => String(v), color = 'var(--ink)', label, xLabel }: {
  points: { x: string; y: number | null }[]; height?: number; max?: number; format?: (v: number) => string; color?: string; label: string; xLabel?: (x: string) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const W = 600, H = height, padB = 20, padT = 10;
  const vals = points.map((p) => p.y).filter((v): v is number => v != null);
  const max = fixedMax ?? niceMax(Math.max(...vals, 0));
  const step = W / Math.max(1, points.length - 1);
  const X = (i: number) => i * step;
  const Y = (v: number) => padT + (H - padB - padT) * (1 - v / max);
  // Break the line where data is missing instead of inventing values.
  const segs: string[] = [];
  let cur = '';
  points.forEach((p, i) => {
    if (p.y == null) { if (cur) segs.push(cur); cur = ''; return; }
    cur += `${cur ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`;
  });
  if (cur) segs.push(cur);
  const h = hover != null ? points[hover] : null;
  return (
    <div className="chart" ref={ref}
      onMouseMove={(e) => {
        const box = ref.current!.getBoundingClientRect();
        setHover(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - box.left) / box.width) * W / step))));
      }}
      onMouseLeave={() => setHover(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="none" style={{ height }}>
        {[0.5, 1].map((f) => <line key={f} className="grid-line" x1={0} x2={W} y1={Y(max * f)} y2={Y(max * f)} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />)}
        <line className="grid-line" x1={0} x2={W} y1={H - padB} y2={H - padB} vectorEffect="non-scaling-stroke" />
        {segs.map((d, i) => <path key={i} d={d} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />)}
        {hover != null && <line x1={X(hover)} x2={X(hover)} y1={padT} y2={H - padB} stroke="var(--ink-4)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      </svg>
      {h && h.y != null && (
        <>
          <span style={{ position: 'absolute', left: `${(X(hover!) / W) * 100}%`, top: Y(h.y), width: 9, height: 9, marginLeft: -4.5, marginTop: -4.5, borderRadius: 9, background: color, boxShadow: '0 0 0 2px var(--surface)' }} />
          <div className="tooltip" style={{ left: `${(X(hover!) / W) * 100}%`, top: Y(h.y) }}><b>{format(h.y)}</b> · {xLabel ? xLabel(h.x) : h.x}</div>
        </>
      )}
      <div className="row between small faint" style={{ marginTop: 2 }}>
        <span>{xLabel ? xLabel(points[0]?.x ?? '') : points[0]?.x}</span>
        <span>{xLabel ? xLabel(points[points.length - 1]?.x ?? '') : points[points.length - 1]?.x}</span>
      </div>
    </div>
  );
}
