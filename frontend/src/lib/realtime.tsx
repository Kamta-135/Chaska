"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { parseJson, tokenStore } from "./api";
import { WS_URL } from "./config";
import { useAuth } from "./auth";
import { chime } from "./sound";

export type RtMessage = { type: string; [k: string]: any };
type Listener = (m: RtMessage) => void;
export type RtStatus = "idle" | "connecting" | "open" | "closed";

interface RtState {
  status: RtStatus;
  subscribe: (channel: string) => () => void;
  on: (fn: Listener) => () => void;
}
const Ctx = React.createContext<RtState | null>(null);

const beep = () => chime();

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [status, setStatus] = React.useState<RtStatus>("idle");
  const wsRef = React.useRef<WebSocket | null>(null);
  const listeners = React.useRef(new Set<Listener>());
  const wanted = React.useRef(new Map<string, number>());
  const open = React.useRef(false);

  const sendSub = (ch: string) => {
    if (open.current && wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify({ action: "subscribe", channel: ch }));
  };

  const handle = React.useCallback(
    (m: RtMessage) => {
      switch (m.type) {
        case "notification":
          qc.invalidateQueries({ queryKey: ["notifications"] });
          qc.invalidateQueries({ queryKey: ["unread"] });
          if (m.notification?.title) toast(m.notification.title, { description: m.notification.body });
          break;
        case "order_update":
          qc.invalidateQueries({ queryKey: ["orders"] });
          qc.invalidateQueries({ queryKey: ["order", m.order_id] });
          qc.invalidateQueries({ queryKey: ["tracking", m.order_id] });
          qc.invalidateQueries({ queryKey: ["rp-orders"] });
          qc.invalidateQueries({ queryKey: ["rp-me"] });
          qc.invalidateQueries({ queryKey: ["admin", "orders"] });
          qc.invalidateQueries({ queryKey: ["dp"] });
          break;
        case "new_order":
          qc.invalidateQueries({ queryKey: ["rp-orders"] });
          qc.invalidateQueries({ queryKey: ["rp-me"] });
          qc.invalidateQueries({ queryKey: ["admin", "dashboard"] });
          if (user?.role === "restaurant") beep();
          break;
        case "delivery_request":
          qc.invalidateQueries({ queryKey: ["dp"] });
          if (user?.role === "delivery") beep();
          break;
        case "delivery_cancelled":
          qc.invalidateQueries({ queryKey: ["dp"] });
          break;
        case "group_update":
          qc.invalidateQueries({ queryKey: ["group", m.code] });
          qc.invalidateQueries({ queryKey: ["groups"] });
          break;
        case "sos":
          toast.error("SOS from a delivery partner", { description: m.partner });
          qc.invalidateQueries({ queryKey: ["admin"] });
          break;
        case "payout_requested":
        case "restaurant_document":
          qc.invalidateQueries({ queryKey: ["admin"] });
          break;
      }
      listeners.current.forEach((fn) => fn(m));
    },
    [qc, user?.role],
  );

  React.useEffect(() => {
    if (!user) {
      wsRef.current?.close();
      setStatus("idle");
      return;
    }
    let stop = false;
    let attempt = 0;
    let ping: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const token = tokenStore.get();
      if (stop || !token) return;
      setStatus("connecting");
      const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;
      ws.onmessage = (ev) => {
        try {
          const m = parseJson<RtMessage>(String(ev.data));
          if (m.type === "ready") {
            open.current = true;
            attempt = 0;
            setStatus("open");
            wanted.current.forEach((_, ch) => sendSub(ch));
            return;
          }
          if (m.type === "pong" || m.type === "subscribed" || m.type === "unsubscribed") return;
          handle(m);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        open.current = false;
        clearInterval(ping);
        if (stop) return;
        setStatus("closed");
        attempt += 1;
        retry = setTimeout(connect, Math.min(30000, 800 * 2 ** Math.min(attempt, 6)));
      };
      ws.onerror = () => ws.close();
      ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ action: "ping" })), 25000);
    };
    connect();
    return () => {
      stop = true;
      clearInterval(ping);
      clearTimeout(retry);
      open.current = false;
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const subscribe = React.useCallback((ch: string) => {
    wanted.current.set(ch, (wanted.current.get(ch) || 0) + 1);
    sendSub(ch);
    return () => {
      const n = (wanted.current.get(ch) || 1) - 1;
      if (n <= 0) {
        wanted.current.delete(ch);
        if (open.current && wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify({ action: "unsubscribe", channel: ch }));
      } else wanted.current.set(ch, n);
    };
  }, []);
  const on = React.useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);
  const value = React.useMemo<RtState>(() => ({ status, subscribe, on }), [status, subscribe, on]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRealtime() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useRealtime must be used inside <RealtimeProvider>");
  return c;
}

/** Subscribe to a channel (e.g. `order:<id>`) and receive its messages. */
export function useChannel(channel: string | null | undefined, onMessage?: Listener) {
  const { subscribe, on, status } = useRealtime();
  const cb = React.useRef(onMessage);
  cb.current = onMessage;
  React.useEffect(() => {
    if (!channel) return;
    const off1 = subscribe(channel);
    const off2 = on((m) => cb.current?.(m));
    return () => {
      off1();
      off2();
    };
  }, [channel, subscribe, on]);
  return status;
}
