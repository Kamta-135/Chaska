import * as React from "react";
import { cn } from "@/lib/utils";

/** Chaska mark: a steaming bowl with a marigold coin rising from it. Pure SVG – no external assets. */
export function LogoMark({ className, animated = false }: { className?: string; animated?: boolean }) {
  const id = React.useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 64 64" className={cn("h-8 w-8", className)} role="img" aria-label="Chaska">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7a3fc4" />
          <stop offset="1" stopColor="#3a1670" />
        </linearGradient>
        <linearGradient id={`c${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffc93c" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill={`url(#g${id})`} />
      <g fill="none" stroke="#fff4dc" strokeWidth="2.4" strokeLinecap="round" opacity=".9">
        <path className={animated ? "animate-steam" : undefined} d="M22 31c-3.5-4 3.5-6.5 0-11" />
        <path className={animated ? "animate-steam [animation-delay:.8s]" : undefined} d="M42 31c-3.5-4 3.5-6.5 0-11" />
      </g>
      <circle cx="32" cy="22" r="7.2" fill={`url(#c${id})`} />
      <path d="M29.2 22.2h5.6M32 19.4v5.6" stroke="#b45309" strokeWidth="1.5" strokeLinecap="round" opacity=".55" />
      <path d="M13 35h38a19 19 0 0 1-38 0z" fill="#fff4dc" />
      <path d="M13 35h38" stroke="#e9d3a4" strokeWidth="1.6" />
      <rect x="23" y="53.5" width="18" height="3.2" rx="1.6" fill="#fff4dc" opacity=".85" />
    </svg>
  );
}

export function Logo({ className, markClassName, showText = true, animated }: { className?: string; markClassName?: string; showText?: boolean; animated?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark className={markClassName} animated={animated} />
      {showText && <span className="font-display text-[1.45rem] font-semibold leading-none tracking-tight text-foreground">Chaska</span>}
    </span>
  );
}
