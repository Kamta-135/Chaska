"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, Info, Loader2, Mic, MicOff, RotateCcw, ShieldAlert, Sparkles, Truck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/common/page-header";
import { MealOptionCard } from "@/components/customer/meal-option";
import { api, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLocation } from "@/lib/location";
import type { AiReply } from "@/lib/types";
import { cn } from "@/lib/utils";

type Msg = { id: number; role: "user"; text: string } | { id: number; role: "ai"; reply: AiReply; budget: number | null } | { id: number; role: "error"; text: string };

const SAFETY = "Always verify ingredients with the restaurant. Chaska AI can't guarantee any dish is allergy-safe and doesn't give medical advice.";

/* ------------------------------------------------------------------------------------------------ voice */
type SR = { start: () => void; stop: () => void; lang: string; interimResults: boolean; continuous: boolean; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };
function useVoice(onText: (t: string, final: boolean) => void) {
  const [listening, setListening] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const rec = React.useRef<SR | null>(null);
  const media = React.useRef<MediaRecorder | null>(null);
  const cb = React.useRef(onText);
  cb.current = onText;
  // Browser capabilities are only known on the client, so detect after mount (keeps server and first client render identical).
  const [caps, setCaps] = React.useState<{ Ctor: (new () => SR) | null; canRecord: boolean }>({ Ctor: null, canRecord: false });
  React.useEffect(() => {
    const W = window as any;
    setCaps({ Ctor: W.SpeechRecognition || W.webkitSpeechRecognition || null, canRecord: !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined" });
  }, []);
  const { Ctor, canRecord } = caps;
  const supported = !!Ctor || canRecord;

  const stop = React.useCallback(() => {
    rec.current?.stop();
    if (media.current && media.current.state !== "inactive") media.current.stop();
  }, []);
  const start = React.useCallback(async () => {
    if (Ctor) {
      const r: SR = new Ctor();
      r.lang = "en-IN";
      r.interimResults = true;
      r.continuous = false;
      r.onresult = (e: any) => {
        let text = "";
        for (let i = e.resultIndex; i < e.results.length; i++) text += e.results[i][0].transcript;
        cb.current(text, !!e.results[e.results.length - 1]?.isFinal);
      };
      r.onerror = (e: any) => { setListening(false); toast.error(e?.error === "not-allowed" ? "Microphone permission is blocked. Allow it in your browser and try again." : "Couldn't hear that. Try again or type instead."); };
      r.onend = () => setListening(false);
      rec.current = r;
      setListening(true);
      try { r.start(); } catch { setListening(false); }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const mr = new MediaRecorder(stream);
      media.current = mr;
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        setBusy(true);
        try {
          const type = (mr.mimeType || "audio/webm").split(";")[0];
          const fd = new FormData();
          fd.append("file", new Blob(chunks, { type }), `voice.${type.split("/")[1] || "webm"}`);
          const r = await api.upload<{ text: string }>("/ai/transcribe", fd);
          if (r.text) cb.current(r.text, true); else toast.info("I couldn't make out any words. Try again or type instead.");
        } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
      };
      mr.start();
      setListening(true);
      setTimeout(() => mr.state !== "inactive" && mr.stop(), 12_000);
    } catch { toast.error("Microphone permission is blocked. Allow it in your browser and try again."); }
  }, [Ctor]);
  React.useEffect(() => () => stop(), [stop]);
  return { supported, listening, busy, toggle: () => (listening ? stop() : void start()) };
}

/* ------------------------------------------------------------------------------------------------ bubbles */
function AiBubble({ m, onFollow }: { m: Extract<Msg, { role: "ai" }>; onFollow: (t: string) => void }) {
  const r = m.reply;
  return (
    <div className="flex gap-3">
      <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground" aria-hidden><Sparkles className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        <div className="max-w-[46rem] rounded-2xl rounded-tl-sm border bg-card px-4 py-3 text-sm leading-relaxed shadow-soft">{r.reply}</div>
        {r.understood.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="What I understood">
            {r.understood.map((c) => <li key={c.key + c.label} className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-primary">{c.label}</li>)}
          </ul>
        )}
        {r.safety_notes.map((n) => (
          <p key={n} role="note" className="mt-2 flex max-w-[46rem] items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft px-3 py-2 text-xs font-medium text-warning"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> {n}</p>
        ))}
        {r.order?.order_id && (
          <Button asChild size="sm" className="mt-3"><Link href={`/orders/${r.order.order_id}`}><Truck /> Open live tracking</Link></Button>
        )}
        {r.options.length > 0 && (
          <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{r.options.map((o, i) => <MealOptionCard key={o.restaurant.id + o.cart.map((c) => c.food_item_id).join()} o={o} budget={m.budget} rank={i} />)}</div>
        )}
        {r.near_misses.length > 0 && (
          <>
            <p className="mb-2 mt-4 text-xs font-bold uppercase tracking-wide text-muted-foreground">Slightly over budget</p>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{r.near_misses.map((o) => <MealOptionCard key={"nm" + o.restaurant.id + o.cart.map((c) => c.food_item_id).join()} o={o} budget={m.budget} nearMiss />)}</div>
          </>
        )}
        {r.used_preferences.length > 0 && <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Info className="h-3.5 w-3.5" /> Personalised using your saved preferences. <Link href="/settings" className="font-semibold text-primary hover:underline">Change</Link></p>}
        {r.follow_ups.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggested follow-ups">
            {r.follow_ups.map((f) => <button key={f} type="button" onClick={() => onFollow(f)} className="rounded-full border bg-card px-3 py-1.5 text-xs font-semibold transition hover:border-primary hover:text-primary">{f}</button>)}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ page */
export default function AiAssistantPage() {
  const { user } = useAuth();
  const { q: locQ } = useLocation();
  const [msgs, setMsgs] = React.useState<Msg[]>([]);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const ctxRef = React.useRef<Record<string, any> | null>(null);
  const idRef = React.useRef(0);
  const endRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const sugg = useQuery({ queryKey: ["ai-suggestions", !!user], queryFn: () => api.get<{ items: string[]; engine: string }>("/ai/suggestions"), staleTime: 5 * 60_000 });

  const voice = useVoice((t, final) => { setText(t); if (final) inputRef.current?.focus(); });

  React.useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs.length, busy]);

  const send = React.useCallback(async (raw: string) => {
    const message = raw.trim();
    if (!message || busy) return;
    const id = ++idRef.current;
    setMsgs((m) => [...m, { id, role: "user", text: message }]);
    setText("");
    setBusy(true);
    try {
      const r = await api.post<AiReply & { context: Record<string, any> | null }>("/ai/chat", { message, context: ctxRef.current, lat: locQ.lat, lng: locQ.lng });
      if (r.intent === "food") ctxRef.current = r.context; else if (r.intent === "greeting") ctxRef.current = null;
      const budget = (r.context?.budget_max as number | null | undefined) ?? null;
      setMsgs((m) => [...m, { id: ++idRef.current, role: "ai", reply: r, budget }]);
    } catch (e) {
      setMsgs((m) => [...m, { id: ++idRef.current, role: "error", text: errMsg(e, "I couldn't reach the kitchen brain. Please try again.") }]);
    } finally { setBusy(false); }
  }, [busy, locQ.lat, locQ.lng]);

  // /ai-assistant?ask=… (from the landing page) starts the conversation with that message
  const asked = React.useRef(false);
  React.useEffect(() => {
    if (asked.current || typeof window === "undefined") return;
    const ask = new URLSearchParams(window.location.search).get("ask");
    if (!ask) return;
    asked.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    void send(ask.slice(0, 500));
  }, [send]);

  const reset = () => { setMsgs([]); ctxRef.current = null; setText(""); };
  const submit = (e: React.FormEvent) => { e.preventDefault(); void send(text); };

  return (
    <div className="mx-auto flex max-w-5xl flex-col">
      <PageHeader eyebrow="Chaska AI" title="Tell me your craving" description="Give a budget, headcount, diet or mood — I'll build the meal from real menus near you, with the exact total payable." actions={msgs.length > 0 ? <Button variant="outline" size="sm" onClick={reset}><RotateCcw /> New chat</Button> : undefined} />

      <div className="mb-3 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-xs font-medium text-warning" role="note"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> <span>{SAFETY}</span></div>

      <div className="min-h-[46vh] flex-1 rounded-2xl border bg-muted/30 p-3 sm:p-5" aria-live="polite" aria-label="Conversation">
        {msgs.length === 0 && (
          <div className="flex flex-col items-center gap-5 py-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lift"><Sparkles className="h-8 w-8" /></div>
            <div><h2 className="font-display text-2xl font-semibold">What are you in the mood for{user ? `, ${user.full_name?.split(" ")[0]}` : ""}?</h2><p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Try a budget, a headcount and a vibe. You can refine in the same chat — “make it vegetarian”, “cheaper”, “add something sweet”.</p></div>
            <div className="flex max-w-2xl flex-wrap justify-center gap-2">
              {(sugg.data?.items ?? ["I have ₹300 and want spicy vegetarian food for two", "Healthy dinner for 2", "Something sweet after dinner"]).map((s) => (
                <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border bg-card px-3.5 py-2 text-sm font-medium shadow-soft transition hover:border-primary hover:text-primary">{s}</button>
              ))}
            </div>
          </div>
        )}
        <div className="grid gap-5">
          <AnimatePresence initial={false}>
            {msgs.map((m) => (
              <motion.div key={m.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
                {m.role === "user" && <div className="flex justify-end"><p className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-soft">{m.text}</p></div>}
                {m.role === "ai" && <AiBubble m={m} onFollow={(t) => void send(t)} />}
                {m.role === "error" && <p role="alert" className="mx-auto max-w-md rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-center text-sm font-medium text-destructive">{m.text}</p>}
              </motion.div>
            ))}
          </AnimatePresence>
          {busy && (
            <div className="flex items-center gap-3 text-sm text-muted-foreground" role="status"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground"><Loader2 className="h-4 w-4 animate-spin" /></span> Comparing menus and calculating totals…</div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <form onSubmit={submit} className="sticky bottom-[4.5rem] z-10 mt-3 flex items-end gap-2 rounded-2xl border bg-card p-2 shadow-lift lg:bottom-4" aria-label="Message Chaska AI">
        <textarea
          ref={inputRef}
          value={text}
          rows={1}
          maxLength={500}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }}
          placeholder={voice.listening ? "Listening…" : "e.g. ₹400 for 3, mild veg, under 40 minutes"}
          aria-label="Your message"
          className="max-h-32 min-h-[2.75rem] flex-1 resize-none bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground"
        />
        {voice.supported && (
          <Button type="button" variant={voice.listening ? "destructive" : "ghost"} size="icon" onClick={voice.toggle} loading={voice.busy} aria-label={voice.listening ? "Stop recording" : "Speak your craving"} aria-pressed={voice.listening}>{voice.listening ? <MicOff /> : <Mic />}</Button>
        )}
        <Button type="submit" size="icon" disabled={!text.trim() || busy} aria-label="Send message" className={cn("rounded-xl")}><ArrowUp /></Button>
      </form>
      <p className="mt-2 text-center text-[11px] text-muted-foreground">Suggestions use restaurant-declared menus, prices and allergens. {SAFETY}</p>
    </div>
  );
}
