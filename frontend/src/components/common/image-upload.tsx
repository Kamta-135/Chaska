"use client";
import * as React from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";
import { cn, mediaUrl } from "@/lib/utils";

const MAX_BYTES = 5 * 1024 * 1024;

/** Uploads to the API (which validates the real image content) and returns the stored URL. Falls back to nothing if the user cancels. */
export function ImageUpload({ value, onChange, purpose, label = "Add photo", className, shape = "square" }: { value?: string | null; onChange: (url: string | null) => void; purpose: "avatar" | "review" | "dish" | "restaurant"; label?: string; className?: string; shape?: "square" | "circle" | "wide" }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const src = mediaUrl(value);

  async function pick(f?: File | null) {
    if (!f) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(f.type)) return void toast.error("Please choose a PNG, JPG, WEBP or GIF image.");
    if (f.size > MAX_BYTES) return void toast.error("That image is over 5 MB. Please pick a smaller one.");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("purpose", purpose);
      fd.append("file", f);
      const r = await api.upload<{ url: string }>("/uploads/image", fd);
      onChange(r.url);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  }

  const dims = shape === "circle" ? "h-24 w-24 rounded-full" : shape === "wide" ? "h-28 w-full max-w-xs rounded-xl" : "h-24 w-24 rounded-xl";
  return (
    <div className={cn("relative inline-block", className)}>
      <button type="button" onClick={() => ref.current?.click()} disabled={busy} aria-label={label} className={cn("group relative flex items-center justify-center overflow-hidden border-2 border-dashed bg-muted/40 text-muted-foreground transition hover:border-primary hover:text-primary", dims)}>
        {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : (
          <span className="flex flex-col items-center gap-1 text-[11px] font-semibold">
            <ImagePlus className="h-5 w-5" />
            {label}
          </span>
        )}
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center bg-background/70">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </span>
        )}
      </button>
      {src && !busy && (
        <button type="button" onClick={() => onChange(null)} aria-label="Remove image" className="absolute -right-2 -top-2 rounded-full border bg-card p-1 shadow-soft hover:bg-destructive hover:text-destructive-foreground">
          <X className="h-3 w-3" />
        </button>
      )}
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
    </div>
  );
}
