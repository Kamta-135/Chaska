"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";

export interface ConfirmOptions {
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** ask for a free-text reason; the promise resolves with the text (or null when cancelled) */
  reason?: { label: string; placeholder?: string; required?: boolean; minLength?: number };
}
type Result = { ok: boolean; reason: string };
type Ask = (o: ConfirmOptions) => Promise<Result>;
const Ctx = React.createContext<Ask | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [opts, setOpts] = React.useState<ConfirmOptions | null>(null);
  const [text, setText] = React.useState("");
  const resolver = React.useRef<((r: Result) => void) | null>(null);

  const ask = React.useCallback<Ask>((o) => {
    setText("");
    setOpts(o);
    return new Promise<Result>((res) => {
      resolver.current = res;
    });
  }, []);
  const close = (ok: boolean) => {
    resolver.current?.({ ok, reason: text.trim() });
    resolver.current = null;
    setOpts(null);
  };
  const need = opts?.reason?.minLength ?? (opts?.reason?.required ? 1 : 0);
  const invalid = !!opts?.reason && text.trim().length < need;

  return (
    <Ctx.Provider value={ask}>
      {children}
      <Dialog open={!!opts} onOpenChange={(o) => !o && close(false)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{opts?.title}</DialogTitle>
            {opts?.description && <DialogDescription>{opts.description}</DialogDescription>}
          </DialogHeader>
          {opts?.reason && (
            <div className="grid gap-1.5">
              <label htmlFor="confirm-reason" className="text-sm font-semibold">
                {opts.reason.label}
                {opts.reason.required && <span className="text-destructive"> *</span>}
              </label>
              <Textarea id="confirm-reason" value={text} onChange={(e) => setText(e.target.value)} placeholder={opts.reason.placeholder} maxLength={500} autoFocus />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => close(false)}>
              {opts?.cancelLabel ?? "Cancel"}
            </Button>
            <Button variant={opts?.destructive ? "destructive" : "default"} disabled={invalid} onClick={() => close(true)}>
              {opts?.confirmLabel ?? "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}

/** `const confirm = useConfirm(); const { ok, reason } = await confirm({...})` */
export function useConfirm(): Ask {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return c;
}
