"use client";
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/common/page-header";
import { api, errMsg } from "@/lib/api";
import { passwordProblem } from "@/lib/utils";

/** Change-password card shared by the restaurant, delivery and admin portals. */
export function PasswordCard() {
  const [cur, setCur] = React.useState("");
  const [next, setNext] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [err, setErr] = React.useState<Record<string, string>>({});
  const change = useMutation({
    mutationFn: () => api.post("/auth/password", { current_password: cur, new_password: next }),
    onSuccess: () => { toast.success("Password changed."); setCur(""); setNext(""); setErr({}); },
    onError: (e) => setErr({ form: errMsg(e) }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!cur) er.cur = "Enter your current password.";
    const pw = passwordProblem(next);
    if (pw) er.next = pw;
    else if (next === cur) er.next = "Choose a password different from the current one.";
    setErr(er);
    if (!Object.keys(er).length) change.mutate();
  };
  return (
    <section id="security" className="scroll-mt-24 rounded-2xl border bg-card p-4 sm:p-5">
      <header className="mb-4 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary"><KeyRound className="h-4 w-4" /></span>
        <div><h2 className="font-display text-lg font-semibold">Password</h2><p className="text-sm text-muted-foreground">Use a strong password you don’t use anywhere else.</p></div>
      </header>
      <form onSubmit={submit} className="grid max-w-md gap-4" noValidate>
        {err.form && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{err.form}</p>}
        <Field label="Current password" htmlFor="pw-cur" error={err.cur}><Input id="pw-cur" type={show ? "text" : "password"} value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="New password" htmlFor="pw-new" error={err.next} hint="8+ characters with an uppercase letter and a number.">
          <div className="relative">
            <Input id="pw-new" type={show ? "text" : "password"} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" className="pr-10" />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide passwords" : "Show passwords"} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground">{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
          </div>
        </Field>
        <div><Button type="submit" loading={change.isPending}>Change password</Button></div>
      </form>
    </section>
  );
}
