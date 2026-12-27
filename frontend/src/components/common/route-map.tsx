"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

type LL = { lat: number; lng: number };

/**
 * Self-contained SVG live map: restaurant → customer route with the rider's position.
 * Works without any third-party map key (the API's maps provider supplies the route geometry).
 */
export function RouteMap({ restaurant, customer, partner, route, toRestaurant, className, height = 300 }: { restaurant: LL & { emoji?: string; name?: string }; customer: LL & { label?: string }; partner?: LL | null; route?: [number, number][]; toRestaurant?: [number, number][]; className?: string; height?: number }) {
  const W = 640, H = height, PAD = 44;
  const pts: LL[] = [restaurant, customer, ...(partner ? [partner] : []), ...(route || []).map(([lat, lng]) => ({ lat, lng })), ...(toRestaurant || []).map(([lat, lng]) => ({ lat, lng }))];
  const minLat = Math.min(...pts.map((p) => p.lat)), maxLat = Math.max(...pts.map((p) => p.lat));
  const minLng = Math.min(...pts.map((p) => p.lng)), maxLng = Math.max(...pts.map((p) => p.lng));
  const kx = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180)); // equirectangular correction
  const spanX = Math.max((maxLng - minLng) * kx, 0.004), spanY = Math.max(maxLat - minLat, 0.004);
  const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
  const offX = (W - spanX * scale) / 2, offY = (H - spanY * scale) / 2;
  const P = (p: LL) => ({ x: offX + (p.lng - minLng) * kx * scale, y: H - (offY + (p.lat - minLat) * scale) });
  const path = (arr?: [number, number][]) => (arr && arr.length > 1 ? arr.map(([lat, lng], i) => `${i ? "L" : "M"}${P({ lat, lng }).x.toFixed(1)},${P({ lat, lng }).y.toFixed(1)}`).join(" ") : "");
  const r = P(restaurant), c = P(customer), p = partner ? P(partner) : null;
  const id = React.useId().replace(/:/g, "");

  return (
    <div className={cn("relative overflow-hidden rounded-2xl border bg-[hsl(var(--info-soft))]", className)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`Live map. ${partner ? "Your rider is on the way." : "Waiting for a rider."}`}>
        <defs>
          <pattern id={`g${id}`} width="46" height="46" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)">
            <path d="M0 23h46M23 0v46" stroke="hsl(var(--background))" strokeWidth="9" opacity=".75" />
            <path d="M0 0h46M0 0v46" stroke="hsl(var(--background))" strokeWidth="3" opacity=".6" />
          </pattern>
          <filter id={`s${id}`} x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.2" floodOpacity=".28" />
          </filter>
        </defs>
        <rect width={W} height={H} fill={`url(#g${id})`} />
        <ellipse cx={W * 0.82} cy={H * 0.2} rx="70" ry="38" fill="hsl(var(--success-soft))" opacity=".9" />
        <ellipse cx={W * 0.14} cy={H * 0.8} rx="60" ry="32" fill="hsl(var(--success-soft))" opacity=".9" />
        {path(toRestaurant) && <path d={path(toRestaurant)} fill="none" stroke="hsl(var(--muted-foreground))" strokeWidth="3" strokeDasharray="2 7" strokeLinecap="round" opacity=".7" />}
        {path(route) && (
          <>
            <path d={path(route)} fill="none" stroke="hsl(var(--background))" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
            <path d={path(route)} fill="none" stroke="hsl(var(--primary))" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {/* restaurant */}
        <g filter={`url(#s${id})`} transform={`translate(${r.x},${r.y})`}>
          <circle r="19" fill="hsl(var(--card))" stroke="hsl(var(--mango))" strokeWidth="3" />
          <text textAnchor="middle" dominantBaseline="central" fontSize="19">
            {restaurant.emoji || "🍽️"}
          </text>
        </g>
        {/* customer */}
        <g filter={`url(#s${id})`} transform={`translate(${c.x},${c.y})`}>
          <path d="M0 0c-13-15-17-20-17-28a17 17 0 0 1 34 0c0 8-4 13-17 28z" fill="hsl(var(--primary))" />
          <circle cy="-28" r="6.5" fill="hsl(var(--primary-foreground))" />
        </g>
        {/* rider */}
        {p && (
          <g transform={`translate(${p.x},${p.y})`}>
            <circle r="20" fill="hsl(var(--mango))" opacity=".35">
              <animate attributeName="r" values="14;30" dur="1.8s" repeatCount="indefinite" />
              <animate attributeName="opacity" values=".45;0" dur="1.8s" repeatCount="indefinite" />
            </circle>
            <g filter={`url(#s${id})`}>
              <circle r="16" fill="hsl(var(--card))" stroke="hsl(var(--primary))" strokeWidth="3" />
              <text textAnchor="middle" dominantBaseline="central" fontSize="17">
                🛵
              </text>
            </g>
          </g>
        )}
      </svg>
      <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
        <span className="rounded-full bg-card/90 px-2 py-0.5 shadow-soft">🍽️ {restaurant.name || "Restaurant"}</span>
        <span className="rounded-full bg-card/90 px-2 py-0.5 shadow-soft">📍 {customer.label || "You"}</span>
      </div>
    </div>
  );
}
