"use client";
import * as React from "react";
import Link from "next/link";
import { ChevronRight, CreditCard, LifeBuoy, Mail, Phone, Receipt, Search, ShieldAlert, Sparkles } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/states";
import { SupportCentre } from "@/components/common/support-centre";
import { useAuth } from "@/lib/auth";
import { FAQ_GROUPS, POLICIES } from "@/lib/faq";
import { useConfig, useUrlParams } from "@/lib/hooks";
import { cn } from "@/lib/utils";

function HelpInner() {
  const { user } = useAuth();
  const { get } = useUrlParams();
  const contact = useConfig().data?.platform;
  const orderParam = get("order");
  const [term, setTerm] = React.useState("");
  const t = term.trim().toLowerCase();
  const groups = FAQ_GROUPS.map((g) => ({ ...g, items: g.items.filter((f) => !t || `${f.q} ${f.a}`.toLowerCase().includes(t)) })).filter((g) => g.items.length > 0);
  const isCustomer = user?.role === "customer";

  // scroll to an anchor such as /help#refunds once the content is rendered
  React.useEffect(() => {
    const id = typeof window !== "undefined" ? window.location.hash.slice(1) : "";
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  }, []);

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader eyebrow="Help centre" title="How can we help?" description="Quick answers first — and a real person if you need one." />
      <div className="relative mb-6">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search help — e.g. refund, coupon, OTP" className="h-12 rounded-xl pl-10 text-base" aria-label="Search help articles" />
      </div>

      {!t && (
        <nav aria-label="Quick help" className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { href: "/orders", label: "Track an order", icon: Receipt },
            { href: "/payments", label: "Refunds & wallet", icon: CreditCard },
            { href: "/ai-assistant", label: "Ask Chaska AI", icon: Sparkles },
            { href: "#tickets", label: "Contact support", icon: LifeBuoy },
          ].map((l) => (
            <Link key={l.label} href={l.href} className="flex items-center gap-3 rounded-2xl border bg-card p-3.5 transition hover:border-primary/40 hover:shadow-soft">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary"><l.icon className="h-5 w-5" /></span>
              <span className="flex-1 text-sm font-bold">{l.label}</span><ChevronRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          ))}
        </nav>
      )}

      <div className="mb-8 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-warning" role="note"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> Always verify ingredients with the restaurant if you have an allergy. Chaska AI can't guarantee any dish is allergy-safe and doesn't give medical advice.</div>

      <div className="grid gap-8">
        {groups.length === 0 && <EmptyState title="No answers match your search" description="Try a different word — or contact support below and we'll help." action={{ label: "Clear search", onClick: () => setTerm("") }} />}
        {groups.map((g) => (
          <section key={g.id} id={g.id} aria-labelledby={`${g.id}-h`} className="scroll-mt-24">
            <h2 id={`${g.id}-h`} className="mb-2 flex items-center gap-2 font-display text-xl font-semibold"><span aria-hidden>{g.emoji}</span> {g.title}</h2>
            <Accordion type="multiple" defaultValue={t ? g.items.map((_, i) => `${g.id}-${i}`) : undefined} className="rounded-2xl border bg-card px-4">
              {g.items.map((f, i) => (
                <AccordionItem key={f.q} value={`${g.id}-${i}`} className={cn(i === g.items.length - 1 && "border-b-0")}>
                  <AccordionTrigger className="text-left text-sm font-semibold">{f.q}</AccordionTrigger>
                  <AccordionContent className="text-sm leading-relaxed text-muted-foreground">{f.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </section>
        ))}
      </div>

      {contact && (contact.support_phone || contact.support_email) && (
        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border bg-card px-5 py-4 text-sm">
          <span className="font-semibold">Prefer to talk?</span>
          {contact.support_phone && <a href={`tel:${contact.support_phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"><Phone className="h-4 w-4" /> {contact.support_phone}</a>}
          {contact.support_email && <a href={`mailto:${contact.support_email}`} className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"><Mail className="h-4 w-4" /> {contact.support_email}</a>}
        </div>
      )}

      <div id="tickets" className="mt-12 scroll-mt-24">
        {user && isCustomer ? (
          <SupportCentre role="customer" presetOrder={orderParam || undefined} autoOpen={!!orderParam} />
        ) : (
          <div className="rounded-2xl border bg-card p-6 text-center">
            <LifeBuoy className="mx-auto mb-2 h-8 w-8 text-primary" />
            <h2 className="font-display text-xl font-semibold">Still need help?</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Sign in with your customer account to open a support ticket and follow the conversation.</p>
            <Link href="/login?next=/help%23tickets" className="mt-4 inline-flex h-10 items-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:brightness-110">Sign in</Link>
          </div>
        )}
      </div>

      <div className="mt-14 grid gap-8 border-t pt-10">
        <div><h2 className="font-display text-2xl font-semibold">Policies</h2><p className="text-sm text-muted-foreground">Plain-language summaries of how Chaska works.</p></div>
        {POLICIES.map((p) => (
          <section key={p.id} id={p.id} aria-labelledby={`${p.id}-h`} className="scroll-mt-24">
            <h3 id={`${p.id}-h`} className="mb-2 font-bold">{p.title}</h3>
            <div className="grid gap-2 text-sm leading-relaxed text-muted-foreground">{p.paras.map((x) => <p key={x.slice(0, 32)}>{x}</p>)}</div>
          </section>
        ))}
      </div>
    </div>
  );
}

export default function HelpPage() {
  return (
    <React.Suspense fallback={null}>
      <HelpInner />
    </React.Suspense>
  );
}
