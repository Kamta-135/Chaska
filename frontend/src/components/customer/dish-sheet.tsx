"use client";
import * as React from "react";
import { useRouter, usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Clock, Flame, Info, ShieldAlert, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { FoodArt } from "@/components/common/food-art";
import { SpiceMeter, VegMark, dietOf } from "@/components/common/marks";
import { QtyStepper } from "@/components/common/qty-stepper";
import { useConfirm } from "@/components/common/confirm";
import { api, ApiError, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { DISCLAIMER } from "@/lib/config";
import { useCartActions, type AddInput } from "@/lib/hooks";
import { useLocation } from "@/lib/location";
import type { Dish, DishDetail } from "@/lib/types";
import { cn, inr } from "@/lib/utils";

/* ---------------------------------------------------------------------------------------------- add-to-cart hook */
/** Shared "add a dish to the cart" flow: auth guard, restaurant-switch confirmation, toasts. */
export function useAddToCart() {
  const actions = useCartActions();
  const { user } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const confirm = useConfirm();

  return React.useCallback(
    async (input: AddInput, name?: string): Promise<boolean> => {
      if (!user) {
        toast.info("Sign in to start your order");
        router.push(`/login?next=${encodeURIComponent(path || "/")}`);
        return false;
      }
      if (user.role !== "customer") {
        toast.error("Only customer accounts can place orders. Use a customer account to try the cart.");
        return false;
      }
      try {
        await actions.add(input);
        toast.success(name ? `${name} added` : "Added to cart", { action: { label: "View cart", onClick: () => router.push("/cart") } });
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.code === "cart_restaurant_conflict") {
          const { ok } = await confirm({ title: "Start a new cart?", description: e.message, confirmLabel: "Clear & add", destructive: true });
          if (!ok) return false;
          try {
            await actions.add({ ...input, replace: true });
            toast.success(name ? `${name} added` : "Added to cart", { action: { label: "View cart", onClick: () => router.push("/cart") } });
            return true;
          } catch (e2) {
            toast.error(errMsg(e2));
            return false;
          }
        }
        toast.error(errMsg(e));
        return false;
      }
    },
    [actions, user, router, path, confirm],
  );
}

/* ---------------------------------------------------------------------------------------------- provider */
interface OpenOpts {
  /** custom submit (e.g. add to a group order). Return true to close the sheet. */
  submit?: (payload: AddInput) => Promise<boolean>;
  ctaLabel?: string;
  note?: string;
}
const Ctx = React.createContext<{ open: (d: Pick<Dish, "id"> & Partial<Dish>, o?: OpenOpts) => void } | null>(null);
export const useDishSheet = () => {
  const c = React.useContext(Ctx);
  if (!c) throw new Error("useDishSheet must be used inside <DishSheetProvider>");
  return c;
};

export function DishSheetProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<{ dish: Pick<Dish, "id"> & Partial<Dish>; opts?: OpenOpts } | null>(null);
  const open = React.useCallback((dish: Pick<Dish, "id"> & Partial<Dish>, opts?: OpenOpts) => setState({ dish, opts }), []);
  return (
    <Ctx.Provider value={{ open }}>
      {children}
      <Dialog open={!!state} onOpenChange={(o) => !o && setState(null)}>
        {state && <DishSheetBody key={state.dish.id} dish={state.dish} opts={state.opts} onClose={() => setState(null)} />}
      </Dialog>
    </Ctx.Provider>
  );
}

/* ---------------------------------------------------------------------------------------------- body */
function DishSheetBody({ dish, opts, onClose }: { dish: Pick<Dish, "id"> & Partial<Dish>; opts?: OpenOpts; onClose: () => void }) {
  const { loc } = useLocation();
  const add = useAddToCart();
  const { data, isLoading, error } = useQuery({ queryKey: ["dish", dish.id, loc.lat.toFixed(3), loc.lng.toFixed(3)], queryFn: () => api.get<{ item: DishDetail }>(`/food/${dish.id}`, { lat: loc.lat, lng: loc.lng }) });
  const item = data?.item;

  const [variantId, setVariantId] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<Record<string, string[]>>({});
  const [spice, setSpice] = React.useState<number | null>(null);
  const [note, setNote] = React.useState("");
  const [jain, setJain] = React.useState(false);
  const [qty, setQty] = React.useState(1);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!item) return;
    setVariantId(item.variants.find((v) => v.is_default)?.id ?? item.variants[0]?.id ?? null);
    setSpice(item.spice_customizable ? item.spice_level : null);
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const addonIds = Object.values(picked).flat();
  const missing = item?.addon_groups.find((g) => g.required && (picked[g.name]?.length ?? 0) === 0);
  const instructions = [jain ? "Jain preparation (no onion, no garlic)" : "", note.trim()].filter(Boolean).join(". ") || null;

  const price = useQuery({
    queryKey: ["dish-price", dish.id, variantId, [...addonIds].sort().join(","), spice, qty],
    queryFn: () => api.post<{ unit_price: number; total: number; calories: number | null; prep_time_min: number }>(`/food/${dish.id}/price`, { variant_id: variantId, addon_ids: addonIds, spice_level: spice, quantity: qty }),
    enabled: !!item,
    placeholderData: (p) => p,
  });

  function toggle(group: string, id: string, max: number) {
    setPicked((cur) => {
      const list = cur[group] ?? [];
      if (list.includes(id)) return { ...cur, [group]: list.filter((x) => x !== id) };
      if (max === 1) return { ...cur, [group]: [id] };
      if (list.length >= max) {
        toast.info(`You can pick up to ${max} in “${group}”.`);
        return cur;
      }
      return { ...cur, [group]: [...list, id] };
    });
  }

  async function submit() {
    if (!item) return;
    setBusy(true);
    const payload: AddInput = { food_item_id: item.id, quantity: qty, variant_id: variantId, addon_ids: addonIds, spice_level: spice, instructions };
    const ok = opts?.submit ? await opts.submit(payload) : await add(payload, item.name);
    setBusy(false);
    if (ok) onClose();
  }

  const closed = item && !item.restaurant.is_open;
  const disabled = !item || !item.is_available || !!missing || !!closed;

  return (
    <DialogContent size="md" className="gap-0 p-0" aria-describedby={undefined}>
      {isLoading || !item ? (
        <div className="grid gap-4 p-5">
          <DialogTitle className="sr-only">Loading dish</DialogTitle>
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-full" />
          {error && <p role="alert" className="text-sm text-destructive">{errMsg(error)}</p>}
        </div>
      ) : (
        <>
          <DialogBody className="mx-0 px-0">
            <FoodArt emoji={item.emoji} hue={item.brand_hue} image={item.image_url} size="xl" rounded="rounded-none" className="h-40 w-full sm:h-48" label={item.name} />
            <div className="grid gap-5 p-5">
              <DialogHeader>
                <div className="flex items-start gap-2">
                  <VegMark diet={dietOf(item)} className="mt-1.5" />
                  <DialogTitle>{item.name}</DialogTitle>
                </div>
                <DialogDescription>
                  {item.restaurant.name} · {item.serves > 1 ? `Serves ${item.serves}` : "Serves 1"}
                </DialogDescription>
                <p className="text-sm text-muted-foreground">{item.description}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-muted-foreground">
                  <SpiceMeter level={item.spice_level} />
                  <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> ~{price.data?.prep_time_min ?? item.prep_time_min} min prep</span>
                  {(price.data?.calories ?? item.calories) != null && <span className="inline-flex items-center gap-1"><Flame className="h-3.5 w-3.5" /> {price.data?.calories ?? item.calories} kcal</span>}
                  {item.serves > 1 && <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" /> Good for {item.serves}</span>}
                </div>
              </DialogHeader>

              {!item.is_available && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm font-medium text-destructive">This dish is unavailable right now.</p>}
              {closed && <p role="alert" className="rounded-lg bg-warning-soft p-3 text-sm font-medium text-warning">{item.restaurant.name} is closed right now, so you can't order yet.</p>}
              {opts?.note && <p className="rounded-lg bg-primary-soft p-3 text-sm text-primary">{opts.note}</p>}

              {item.variants.length > 0 && (
                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-bold">Choose size / type <span className="ml-1 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">Required</span></legend>
                  {item.variants.map((v) => (
                    <label key={v.id} className={cn("flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-sm transition", variantId === v.id ? "border-primary bg-primary-soft" : "hover:bg-accent/50")}>
                      <span className="flex items-center gap-2.5">
                        <input type="radio" name="variant" checked={variantId === v.id} onChange={() => setVariantId(v.id)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                        <span className="font-medium">{v.name}</span>
                      </span>
                      <span className="tabular-nums text-muted-foreground">{v.price_delta ? `${v.price_delta > 0 ? "+" : "−"}${inr(Math.abs(v.price_delta))}` : "Included"}</span>
                    </label>
                  ))}
                </fieldset>
              )}

              {item.addon_groups.map((g) => (
                <fieldset key={g.name} className="grid gap-2">
                  <legend className="mb-1 text-sm font-bold">
                    {g.name}{" "}
                    <span className="ml-1 text-xs font-medium text-muted-foreground">{g.required ? "Required · " : "Optional · "}{g.max_select === 1 ? "pick 1" : `up to ${g.max_select}`}</span>
                  </legend>
                  {g.options.map((o) => {
                    const on = picked[g.name]?.includes(o.id);
                    return (
                      <label key={o.id} className={cn("flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-sm transition", on ? "border-primary bg-primary-soft" : "hover:bg-accent/50")}>
                        <span className="flex items-center gap-2.5">
                          <input type={g.max_select === 1 ? "radio" : "checkbox"} name={g.name} checked={!!on} onChange={() => toggle(g.name, o.id, g.max_select)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                          <VegMark diet={o.is_veg ? "veg" : "non_veg"} />
                          <span className="font-medium">{o.name}</span>
                        </span>
                        <span className="tabular-nums text-muted-foreground">+{inr(o.price)}</span>
                      </label>
                    );
                  })}
                </fieldset>
              ))}

              {item.spice_customizable && spice !== null && (
                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-bold">Spice level</legend>
                  <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Spice level">
                    {["None", "Mild", "Medium", "Hot", "Extra hot"].map((l, i) => (
                      <button key={l} type="button" role="radio" aria-checked={spice === i} onClick={() => setSpice(i)} className={cn("flex flex-col items-center gap-0.5 rounded-lg border px-1 py-2 text-[11px] font-semibold transition", spice === i ? "border-destructive bg-destructive/10 text-destructive" : "hover:bg-accent/50")}>
                        <span aria-hidden>{i === 0 ? "🙂" : "🌶️".repeat(Math.min(i, 3))}</span>
                        {l}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}

              {item.jain_available && (
                <label className={cn("flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-sm", jain && "border-success bg-success-soft")}>
                  <span>
                    <span className="font-bold">Jain preparation</span>
                    <span className="block text-xs text-muted-foreground">No onion or garlic. The restaurant confirms feasibility.</span>
                  </span>
                  <input type="checkbox" checked={jain} onChange={(e) => setJain(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                </label>
              )}

              <div className="grid gap-1.5">
                <label htmlFor="dish-note" className="text-sm font-bold">Cooking instructions <span className="text-xs font-normal text-muted-foreground">(optional)</span></label>
                <Textarea id="dish-note" value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder="e.g. less oil, extra crispy" className="min-h-[64px]" />
              </div>

              {(item.nutrition.protein_g != null || item.allergens.length > 0) && (
                <div className="grid gap-2 rounded-xl bg-muted/60 p-3 text-xs">
                  {item.nutrition.protein_g != null && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 font-medium">
                      <span>Protein {item.nutrition.protein_g}g</span>
                      <span>Carbs {item.nutrition.carbs_g ?? "—"}g</span>
                      <span>Fat {item.nutrition.fat_g ?? "—"}g</span>
                    </div>
                  )}
                  {item.allergens.length > 0 && (
                    <p className="flex items-start gap-1.5"><ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" /> Restaurant lists: {item.allergens.map((a) => a.replace(/_/g, " ")).join(", ")}</p>
                  )}
                </div>
              )}
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {item.disclaimer || DISCLAIMER}</p>
            </div>
          </DialogBody>
          <DialogFooter className="items-center border-t bg-card p-4 sm:flex-row sm:justify-between">
            <QtyStepper value={qty} onChange={setQty} min={1} max={item.stock_qty ? Math.min(20, item.stock_qty) : 20} label={item.name} />
            <Button size="lg" className="w-full sm:w-auto sm:min-w-52" disabled={disabled} loading={busy} onClick={submit}>
              {missing ? `Choose ${missing.name}` : `${opts?.ctaLabel ?? "Add"} · ${inr(price.data?.total ?? item.price * qty)}`}
            </Button>
          </DialogFooter>
        </>
      )}
    </DialogContent>
  );
}
