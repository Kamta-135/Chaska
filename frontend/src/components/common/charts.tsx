"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

/* Dependency-free SVG charts. All colours come from CSS variables so they follow light/dark mode. */

export interface Point { label: string; value: number }
const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};
const short = (n: number) => (n >= 1e7 ? `${(n / 1e7).toFixed(1)}Cr` : n >= 1e5 ? `${(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(Math.round(n * 10) / 10));

function Frame({ height, children, label }: { height: number; children: React.ReactNode; label: string }) {
  return (
    <svg viewBox={`0 0 600 ${height}`} className="w-full" role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
      {children}
    </svg>
  );
}

function Grid({ max, h, pad, fmt }: { max: number; h: number; pad: { l: number; r: number; t: number; b: number }; fmt: (n: number) => string }) {
  return (
    <>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const y = pad.t + (h - pad.t - pad.b) * (1 - f);
        return (
          <g key={f}>
            <line x1={pad.l} x2={600 - pad.r} y1={y} y2={y} stroke="hsl(var(--border))" strokeDasharray={f === 0 ? undefined : "3 4"} />
            <text x={pad.l - 8} y={y + 4} textAnchor="end" fontSize="11" fill="hsl(var(--muted-foreground))">
              {fmt(max * f)}
            </text>
          </g>
        );
      })}
    </>
  );
}

export function BarChart({ data, height = 240, format = short, className, unit = "" }: { data: Point[]; height?: number; format?: (n: number) => string; className?: string; unit?: string }) {
  const pad = { l: 46, r: 10, t: 12, b: 28 };
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const [hover, setHover] = React.useState<number | null>(null);
  const bw = (600 - pad.l - pad.r) / Math.max(data.length, 1);
  const every = Math.ceil(data.length / 12);
  return (
    <div className={cn("relative", className)}>
      <Frame height={height} label={`Bar chart: ${data.map((d) => `${d.label} ${d.value}${unit}`).join(", ")}`}>
        <Grid max={max} h={height} pad={pad} fmt={format} />
        {data.map((d, i) => {
          const bh = ((height - pad.t - pad.b) * d.value) / max;
          const x = pad.l + i * bw + bw * 0.16;
          const w = bw * 0.68;
          const y = height - pad.b - bh;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${d.label}: ${d.value}${unit}`}>
              <rect x={pad.l + i * bw} y={pad.t} width={bw} height={height - pad.t - pad.b} fill="transparent" />
              <rect x={x} y={y} width={w} height={Math.max(bh, d.value > 0 ? 2 : 0)} rx={Math.min(6, w / 2)} fill={hover === i ? "hsl(var(--mango))" : "hsl(var(--primary))"} opacity={hover === null || hover === i ? 1 : 0.55} />
              {i % every === 0 && (
                <text x={x + w / 2} y={height - 9} textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
        {hover !== null && data[hover] && (
          <g pointerEvents="none">
            <rect x={Math.min(Math.max(pad.l + hover * bw + bw / 2 - 48, 4), 600 - 100)} y={4} width="96" height="24" rx="6" fill="hsl(var(--foreground))" />
            <text x={Math.min(Math.max(pad.l + hover * bw + bw / 2, 52), 600 - 52)} y={20} textAnchor="middle" fontSize="12" fontWeight="700" fill="hsl(var(--background))">
              {data[hover].label}: {format(data[hover].value)}
              {unit}
            </text>
          </g>
        )}
      </Frame>
    </div>
  );
}

export function AreaChart({ data, height = 240, format = short, className, unit = "" }: { data: Point[]; height?: number; format?: (n: number) => string; className?: string; unit?: string }) {
  const pad = { l: 46, r: 14, t: 14, b: 28 };
  const max = niceMax(Math.max(...data.map((d) => d.value), 0));
  const [hover, setHover] = React.useState<number | null>(null);
  const id = React.useId().replace(/:/g, "");
  const n = data.length;
  const X = (i: number) => pad.l + (n <= 1 ? (600 - pad.l - pad.r) / 2 : (i * (600 - pad.l - pad.r)) / (n - 1));
  const Y = (v: number) => pad.t + (height - pad.t - pad.b) * (1 - v / max);
  const line = data.map((d, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(d.value).toFixed(1)}`).join(" ");
  const area = n ? `${line} L${X(n - 1).toFixed(1)},${Y(0)} L${X(0).toFixed(1)},${Y(0)} Z` : "";
  const every = Math.ceil(n / 10);
  return (
    <div className={className}>
      <Frame height={height} label={`Line chart: ${data.map((d) => `${d.label} ${d.value}${unit}`).join(", ")}`}>
        <defs>
          <linearGradient id={`a${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="hsl(var(--primary))" stopOpacity=".28" />
            <stop offset="1" stopColor="hsl(var(--primary))" stopOpacity="0" />
          </linearGradient>
        </defs>
        <Grid max={max} h={height} pad={pad} fmt={format} />
        {n > 0 && <path d={area} fill={`url(#a${id})`} />}
        {n > 0 && <path d={line} fill="none" stroke="hsl(var(--primary))" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        {data.map((d, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${d.label}: ${d.value}${unit}`}>
            <rect x={X(i) - 600 / Math.max(n, 1) / 2} y={pad.t} width={600 / Math.max(n, 1)} height={height - pad.t - pad.b} fill="transparent" />
            <circle cx={X(i)} cy={Y(d.value)} r={hover === i ? 5.5 : n > 30 ? 0 : 3} fill="hsl(var(--card))" stroke="hsl(var(--primary))" strokeWidth="2" />
            {i % every === 0 && (
              <text x={X(i)} y={height - 9} textAnchor="middle" fontSize="11" fill="hsl(var(--muted-foreground))">
                {d.label}
              </text>
            )}
          </g>
        ))}
        {hover !== null && data[hover] && (
          <g pointerEvents="none">
            <line x1={X(hover)} x2={X(hover)} y1={pad.t} y2={height - pad.b} stroke="hsl(var(--primary))" strokeDasharray="3 3" opacity=".5" />
            <rect x={Math.min(Math.max(X(hover) - 52, 4), 600 - 108)} y={2} width="104" height="24" rx="6" fill="hsl(var(--foreground))" />
            <text x={Math.min(Math.max(X(hover), 56), 600 - 56)} y={18} textAnchor="middle" fontSize="12" fontWeight="700" fill="hsl(var(--background))">
              {data[hover].label}: {format(data[hover].value)}
              {unit}
            </text>
          </g>
        )}
      </Frame>
    </div>
  );
}

const PALETTE = ["hsl(var(--primary))", "hsl(var(--mango))", "hsl(var(--success))", "hsl(var(--info))", "hsl(var(--destructive))", "hsl(268 30% 60%)", "hsl(28 80% 55%)", "hsl(180 50% 40%)"];
export const paletteColor = (i: number) => PALETTE[i % PALETTE.length];

export function Donut({ data, center, size = 160, className, format = short }: { data: Point[]; center?: React.ReactNode; size?: number; className?: string; format?: (n: number) => string }) {
  const total = data.reduce((a, d) => a + d.value, 0);
  const r = 52, c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className={cn("flex flex-wrap items-center gap-5", className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 140 140" width={size} height={size} role="img" aria-label={`Breakdown: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`}>
          <circle cx="70" cy="70" r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth="18" />
          {total > 0 &&
            data.map((d, i) => {
              const len = (d.value / total) * c;
              const el = <circle key={i} cx="70" cy="70" r={r} fill="none" stroke={paletteColor(i)} strokeWidth="18" strokeDasharray={`${Math.max(len - 1.5, 0)} ${c}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />;
              acc += len;
              return el;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">{center ?? <span className="text-lg font-bold tabular-nums">{format(total)}</span>}</div>
      </div>
      <ul className="grid min-w-[8rem] flex-1 gap-1.5 text-sm">
        {data.map((d, i) => (
          <li key={d.label} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: paletteColor(i) }} />
              {d.label}
            </span>
            <span className="font-semibold tabular-nums">
              {format(d.value)} <span className="text-xs font-normal text-muted-foreground">{total ? Math.round((d.value / total) * 100) : 0}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HBars({ data, format = short, className, color = "hsl(var(--primary))" }: { data: Point[]; format?: (n: number) => string; className?: string; color?: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <ul className={cn("grid gap-2.5", className)}>
      {data.map((d) => (
        <li key={d.label} className="grid gap-1">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="truncate font-medium">{d.label}</span>
            <span className="font-semibold tabular-nums">{format(d.value)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="presentation">
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(d.value / max) * 100}%`, background: color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Sparkline({ values, className, positive = true }: { values: number[]; className?: string; positive?: boolean }) {
  if (values.length < 2) return null;
  const max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / Math.max(max - min, 1)) * 24}`).join(" ");
  return (
    <svg viewBox="0 0 100 32" className={cn("h-8 w-24", className)} aria-hidden preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke={positive ? "hsl(var(--success))" : "hsl(var(--destructive))"} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
