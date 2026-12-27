"use client";
import * as React from "react";
import { cn, mediaUrl } from "@/lib/utils";

/**
 * Original, generated "photo" tile: a plated emoji on a hue-tinted, glossy gradient with a soft
 * plate shadow, a deterministic hand-placed tilt and (on the bigger sizes) a steam accent — a
 * designed illustration rather than a flat sticker. If a restaurant uploaded a real image it takes
 * over instantly (with graceful fallback to the art on load errors), which is the normal path once
 * an owner adds their own photos through the restaurant portal.
 */
export function FoodArt({ emoji, hue = 30, image, className, size = "md", label, rounded = "rounded-xl" }: { emoji?: string | null; hue?: number; image?: string | null; className?: string; size?: "xs" | "sm" | "md" | "lg" | "xl"; label?: string; rounded?: string }) {
  const [failed, setFailed] = React.useState(false);
  const src = !failed ? mediaUrl(image) : null;
  const text = { xs: "text-xl", sm: "text-3xl", md: "text-5xl", lg: "text-6xl", xl: "text-7xl sm:text-8xl" }[size];
  const plated = size === "md" || size === "lg" || size === "xl"; // small avatars stay flat – no room for a plate to read
  // A stable, hand-placed-looking tilt derived from the hue so it never shifts between renders.
  const tilt = ((hue % 13) - 6) * 0.7;
  return (
    <div
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ ["--h" as any]: hue }}
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden bg-[linear-gradient(150deg,hsl(var(--h)_88%_93%),hsl(calc(var(--h)+34)_78%_86%)_55%,hsl(calc(var(--h)+50)_70%_80%))] dark:bg-[linear-gradient(150deg,hsl(var(--h)_42%_23%),hsl(calc(var(--h)+34)_38%_17%)_55%,hsl(calc(var(--h)+50)_34%_13%))]",
        rounded,
        className,
      )}
    >
      {src ? (
        <img src={src} alt={label || ""} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      ) : (
        <>
          {/* fine grain for texture */}
          <span className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(hsl(var(--h)_70%_45%/0.16)_1.2px,transparent_1.2px)] [background-size:14px_14px]" />
          {/* glossy diagonal sheen, top-left to bottom-right */}
          <span className="pointer-events-none absolute inset-0 opacity-70 [background-image:linear-gradient(115deg,white_0%,transparent_28%)] dark:opacity-20" />
          {/* ambient light + a cooler shadow pooling opposite it, for depth */}
          <span className="pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-white/35 blur-xl dark:bg-white/5" />
          <span className="pointer-events-none absolute -bottom-8 -left-6 h-28 w-28 rounded-full bg-black/10 blur-2xl dark:bg-black/25" />
          {plated && (
            // a soft plate the "dish" sits on, so it reads as served food rather than a floating sticker
            <svg viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 h-full w-full opacity-90" aria-hidden>
              <ellipse cx="50" cy="63" rx="34" ry="10" fill="hsl(var(--h) 30% 20% / 0.14)" className="dark:opacity-60" />
              <ellipse cx="50" cy="60" rx="33" ry="15" fill="white" opacity="0.55" className="dark:opacity-[0.08]" />
              <ellipse cx="50" cy="60" rx="33" ry="15" fill="none" stroke="hsl(var(--h) 40% 40% / 0.25)" strokeWidth="0.8" />
              <ellipse cx="50" cy="58.5" rx="24" ry="9.5" fill="none" stroke="hsl(var(--h) 40% 40% / 0.18)" strokeWidth="0.6" />
            </svg>
          )}
          {plated && (size === "lg" || size === "xl") && (
            // a wisp of steam for warmth on the largest, most prominent tiles (hero, dish header)
            <svg viewBox="0 0 64 64" className="pointer-events-none absolute left-1/2 top-[8%] h-[34%] w-[34%] -translate-x-1/2 opacity-50" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" aria-hidden>
              <path d="M22 46c-6-7 6-11 0-20" className="animate-steam" />
              <path d="M42 46c-6-7 6-11 0-20" className="animate-steam [animation-delay:.7s]" />
            </svg>
          )}
          <span
            style={{ transform: `rotate(${tilt}deg)` }}
            className={cn("relative select-none drop-shadow-[0_10px_14px_rgba(0,0,0,0.22)] transition-transform duration-300 group-hover:scale-110", plated && "-translate-y-[6%]", text)}
          >
            {emoji || "🍽️"}
          </span>
        </>
      )}
    </div>
  );
}
