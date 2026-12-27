"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChefHat, Edit3, Eye, EyeOff, Layers, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FoodArt } from "@/components/common/food-art";
import { useConfirm } from "@/components/common/confirm";
import { Field, PageHeader, StatCard } from "@/components/common/page-header";
import { VegMark } from "@/components/common/marks";
import { Segmented } from "@/components/common/segmented";
import { EmptyState, ErrorState } from "@/components/common/states";
import { DishDialog, type MenuAddon, type MenuData, type MenuItem, type MenuSection } from "@/components/restaurant/dish-form";
import { useRestaurant } from "@/components/restaurant/context";
import { api, errMsg } from "@/lib/api";
import { cn, inr } from "@/lib/utils";

const KEY = ["rp-menu"];

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: KEY });
    qc.invalidateQueries({ queryKey: ["rp-inventory"] });
    qc.invalidateQueries({ queryKey: ["rp-me"] });
  };
}

/* --------------------------------------------------------------------------------- section dialog */
function SectionDialog({ open, onClose, section }: { open: boolean; onClose: () => void; section: MenuSection | null }) {
  const invalidate = useInvalidate();
  const [name, setName] = React.useState("");
  const [active, setActive] = React.useState(true);
  React.useEffect(() => { if (open) { setName(section?.name ?? ""); setActive(section?.is_active ?? true); } }, [open, section]);
  const m = useMutation({
    mutationFn: () => (section?.id ? api.put(`/restaurant-portal/menu/sections/${section.id}`, { name: name.trim(), is_active: active }) : api.post("/restaurant-portal/menu/sections", { name: name.trim(), is_active: active })),
    onSuccess: () => { toast.success(section ? "Section updated." : "Section created."); invalidate(); onClose(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const bad = name.trim().length < 2;
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="sm">
        <form onSubmit={(e) => { e.preventDefault(); if (!bad) m.mutate(); }} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{section ? "Rename section" : "New menu section"}</DialogTitle>
            <DialogDescription>Sections group dishes on your public menu — like “Biryani”, “Desserts” or “Beverages”.</DialogDescription>
          </DialogHeader>
          <Field label="Section name" htmlFor="sec-name" required error={name && bad ? "At least 2 characters." : null}>
            <Input id="sec-name" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
          </Field>
          <label className="flex items-center justify-between gap-3 text-sm font-medium">Visible to customers <Switch checked={active} onCheckedChange={setActive} /></label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={m.isPending} disabled={bad}>{section ? "Save" : "Create section"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* --------------------------------------------------------------------------------- add-on library */
function AddonLibrary({ open, onClose, addons, canEdit }: { open: boolean; onClose: () => void; addons: MenuAddon[]; canEdit: boolean }) {
  const invalidate = useInvalidate();
  const confirm = useConfirm();
  const blank = { id: "", name: "", price: "", is_veg: true, calories: "", is_available: true };
  const [f, setF] = React.useState(blank);
  React.useEffect(() => { if (open) setF(blank); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), price: Number(f.price || 0), is_veg: f.is_veg, calories: f.calories ? Number(f.calories) : null, is_available: f.is_available };
      return f.id ? api.put(`/restaurant-portal/menu/addons/${f.id}`, body) : api.post("/restaurant-portal/menu/addons", body);
    },
    onSuccess: () => { toast.success(f.id ? "Add-on updated." : "Add-on added."); setF(blank); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const del = async (a: MenuAddon) => {
    const { ok } = await confirm({ title: `Delete “${a.name}”?`, description: "It will be removed from every dish it’s attached to. Past orders are not affected.", confirmLabel: "Delete add-on", destructive: true });
    if (!ok) return;
    try { await api.del(`/restaurant-portal/menu/addons/${a.id}`); toast.success("Add-on deleted."); invalidate(); if (f.id === a.id) setF(blank); } catch (e) { toast.error(errMsg(e)); }
  };
  const bad = f.name.trim().length < 2 || !(Number(f.price || 0) >= 0);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Add-on library</DialogTitle>
          <DialogDescription>Create extras once, then attach them to any dish from the dish editor.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {canEdit && (
            <form onSubmit={(e) => { e.preventDefault(); if (!bad) save.mutate(); }} className="grid gap-3 rounded-xl border bg-muted/40 p-3 sm:grid-cols-[1.5fr_1fr_1fr]">
              <Field label={f.id ? "Editing add-on" : "New add-on"} htmlFor="ad-name"><Input id="ad-name" value={f.name} maxLength={80} placeholder="Extra cheese" onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label="Price (₹)" htmlFor="ad-price"><Input id="ad-price" type="number" min={0} step="0.5" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
              <Field label="Calories" htmlFor="ad-cal"><Input id="ad-cal" type="number" min={0} value={f.calories} onChange={(e) => setF({ ...f, calories: e.target.value })} /></Field>
              <div className="flex flex-wrap items-center gap-4 text-sm font-medium sm:col-span-3">
                <label className="flex items-center gap-2"><Switch checked={f.is_veg} onCheckedChange={(v) => setF({ ...f, is_veg: v })} /> Vegetarian</label>
                <label className="flex items-center gap-2"><Switch checked={f.is_available} onCheckedChange={(v) => setF({ ...f, is_available: v })} /> Available</label>
                <span className="ml-auto flex gap-2">
                  {f.id && <Button type="button" variant="ghost" size="sm" onClick={() => setF(blank)}>Cancel edit</Button>}
                  <Button type="submit" size="sm" loading={save.isPending} disabled={bad}>{f.id ? "Save add-on" : <><Plus /> Add</>}</Button>
                </span>
              </div>
            </form>
          )}
          {addons.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No add-ons yet. Extras like raita, extra cheese or a cold drink can lift your order value.</p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {addons.map((a) => (
                <li key={a.id} className="flex items-center gap-3 p-3">
                  <VegMark isVeg={a.is_veg} />
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm font-semibold", !a.is_available && "text-muted-foreground line-through")}>{a.name}</p>
                    <p className="text-xs text-muted-foreground">{inr(a.price)}{a.calories ? ` · ${a.calories} kcal` : ""}{!a.is_available ? " · unavailable" : ""}</p>
                  </div>
                  {canEdit && (
                    <>
                      <Button size="icon-sm" variant="ghost" aria-label={`Edit ${a.name}`} onClick={() => setF({ id: a.id, name: a.name, price: String(a.price), is_veg: a.is_veg, calories: a.calories?.toString() ?? "", is_available: a.is_available })}><Edit3 /></Button>
                      <Button size="icon-sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Delete ${a.name}`} onClick={() => del(a)}><Trash2 /></Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* --------------------------------------------------------------------------------- dish row */
function DishRow({ item, canEdit, onEdit, onDelete }: { item: MenuItem; canEdit: boolean; onEdit: () => void; onDelete: () => void }) {
  const invalidate = useInvalidate();
  const toggle = useMutation({
    mutationFn: (v: boolean) => api.patch(`/restaurant-portal/menu/items/${item.id}/availability`, { is_available: v }),
    onSuccess: (_d, v) => { toast.success(v ? `${item.name} is back on the menu.` : `${item.name} marked out of stock.`); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const outOfStock = item.stock_qty === 0;
  return (
    <li className="flex items-center gap-3 p-3 sm:gap-4">
      <FoodArt emoji={item.emoji} image={item.image_url} size="sm" className="h-14 w-14 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <VegMark diet={item.diet} />
          <h4 className={cn("truncate font-semibold", !item.is_available && "text-muted-foreground")}>{item.name}</h4>
          {item.is_bestseller && <Badge variant="mango">Bestseller</Badge>}
          {item.is_recommended && <Badge variant="soft">Chef’s pick</Badge>}
          {outOfStock ? <Badge variant="danger">Out of stock</Badge> : item.is_low_stock && <Badge variant="warning">Low stock · {item.stock_qty}</Badge>}
        </div>
        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{item.description || "No description yet"}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
          <span className="font-bold tabular-nums text-foreground">{inr(item.price, { always2: item.price % 1 !== 0 })}{item.mrp ? <span className="ml-1 font-normal text-muted-foreground line-through">{inr(item.mrp)}</span> : null}</span>
          {item.variants.length > 0 && <span>{item.variants.length} variants</span>}
          {item.addons.length > 0 && <span>{item.addons.length} add-ons</span>}
          {item.order_count > 0 && <span>{item.order_count} orders</span>}
          {item.rating > 0 && <span>⭐ {item.rating}</span>}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <label className="flex flex-col items-center gap-0.5 text-[10px] font-semibold text-muted-foreground">
          <Switch checked={item.is_available && !outOfStock} disabled={toggle.isPending || outOfStock} onCheckedChange={(v) => toggle.mutate(v)} aria-label={`${item.name} available`} />
          {item.is_available && !outOfStock ? "On" : "Off"}
        </label>
        {canEdit && (
          <>
            <Button size="icon-sm" variant="ghost" aria-label={`Edit ${item.name}`} onClick={onEdit}><Edit3 /></Button>
            <Button size="icon-sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Delete ${item.name}`} onClick={onDelete}><Trash2 /></Button>
          </>
        )}
      </div>
    </li>
  );
}

/* --------------------------------------------------------------------------------- page */
export default function RestaurantMenuPage() {
  const { me, can } = useRestaurant();
  const confirm = useConfirm();
  const invalidate = useInvalidate();
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<MenuData>("/restaurant-portal/menu") });
  const [term, setTerm] = React.useState("");
  const [filter, setFilter] = React.useState<"all" | "available" | "unavailable" | "low">("all");
  const [dish, setDish] = React.useState<{ item: MenuItem | null; sectionId: string | null } | null>(null);
  const [section, setSection] = React.useState<{ s: MenuSection | null } | null>(null);
  const [library, setLibrary] = React.useState(false);

  const removeItem = async (i: MenuItem) => {
    const { ok } = await confirm({ title: `Delete “${i.name}”?`, description: "Dishes that have been ordered before are archived (hidden) instead, so past orders keep their details.", confirmLabel: "Delete dish", destructive: true });
    if (!ok) return;
    try {
      const r = await api.del<{ archived: boolean; message?: string }>(`/restaurant-portal/menu/items/${i.id}`);
      toast.success(r.archived ? (r.message ?? "Dish archived.") : "Dish deleted.");
      invalidate();
    } catch (e) { toast.error(errMsg(e)); }
  };
  const removeSection = async (s: MenuSection) => {
    if (!s.id) return;
    const { ok } = await confirm({ title: `Delete section “${s.name}”?`, description: s.item_count ? `It still has ${s.item_count} dish(es). Move or delete them first.` : "This can’t be undone.", confirmLabel: "Delete section", destructive: true });
    if (!ok) return;
    try { await api.del(`/restaurant-portal/menu/sections/${s.id}`); toast.success("Section deleted."); invalidate(); } catch (e) { toast.error(errMsg(e)); }
  };
  const move = useMutation({
    mutationFn: (ids: string[]) => api.post("/restaurant-portal/menu/sections/reorder", { ids }),
    onSuccess: invalidate,
    onError: (e) => toast.error(errMsg(e)),
  });
  const toggleSection = useMutation({
    mutationFn: (s: MenuSection) => api.put(`/restaurant-portal/menu/sections/${s.id}`, { name: s.name, is_active: !s.is_active }),
    onSuccess: (_d, s) => { toast.success(s.is_active ? `“${s.name}” hidden from customers.` : `“${s.name}” is visible again.`); invalidate(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  if (q.isLoading) return <div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-40 rounded-2xl" />)}</div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const menu = q.data;
  const term1 = term.trim().toLowerCase();
  const pass = (i: MenuItem) => {
    if (term1 && !`${i.name} ${i.description} ${i.cuisine} ${i.tags.join(" ")}`.toLowerCase().includes(term1)) return false;
    if (filter === "available") return i.is_available && i.stock_qty !== 0;
    if (filter === "unavailable") return !i.is_available || i.stock_qty === 0;
    if (filter === "low") return i.is_low_stock && (i.stock_qty ?? 1) > 0;
    return true;
  };
  const real = menu.sections.filter((s) => s.id);
  const move1 = (idx: number, dir: -1 | 1) => {
    const ids = real.map((s) => s.id!);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    move.mutate(ids);
  };
  const filtering = term1 !== "" || filter !== "all";
  const shown = menu.sections.map((s) => ({ ...s, items: s.items.filter(pass) })).filter((s) => !filtering || s.items.length > 0);

  return (
    <div>
      <PageHeader
        title="Menu"
        description="Everything customers see — sections, dishes, prices, variants and add-ons. Changes go live instantly."
        actions={
          can.manage && (
            <>
              <Button variant="outline" size="sm" onClick={() => setLibrary(true)}><Layers /> Add-on library</Button>
              <Button variant="outline" size="sm" onClick={() => setSection({ s: null })}><Plus /> Section</Button>
              <Button size="sm" onClick={() => setDish({ item: null, sectionId: null })}><Plus /> Add dish</Button>
            </>
          )
        }
      />
      {!can.manage && <p className="mb-4 rounded-xl border bg-muted/50 p-3 text-sm text-muted-foreground">Kitchen access: you can switch dishes on or off when something runs out. Ask a manager to edit the menu.</p>}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Dishes" value={menu.stats.total} icon={<ChefHat />} />
        <StatCard label="Available" value={menu.stats.available} icon={<Eye />} tone="success" />
        <StatCard label="Out of stock" value={menu.stats.out_of_stock} icon={<EyeOff />} tone={menu.stats.out_of_stock ? "danger" : "default"} />
        <StatCard label="Low stock" value={menu.stats.low_stock} icon={<Layers />} tone={menu.stats.low_stock ? "warning" : "default"} />
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search dishes, cuisines or tags" className="pl-9" aria-label="Search your menu" />
        </div>
        <Segmented label="Filter dishes" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "available", label: "Available" }, { value: "unavailable", label: "Unavailable" }, { value: "low", label: "Low stock" }]} />
      </div>

      {menu.sections.length === 0 && (
        <EmptyState emoji="🍽️" title="Your menu is empty" description="Create a section (like “Starters”) and add your first dish. Customers can order as soon as you’re approved and have at least one available dish." action={can.manage ? { label: "Create first section", onClick: () => setSection({ s: null }) } : undefined} />
      )}
      {menu.sections.length > 0 && shown.length === 0 && <EmptyState title="No dishes match" description="Try a different search or filter." action={{ label: "Clear filters", onClick: () => { setTerm(""); setFilter("all"); } }} />}

      <div className="space-y-5">
        {shown.map((s) => {
          const idx = real.findIndex((x) => x.id === s.id);
          return (
            <section key={s.id ?? "uncategorised"} aria-label={s.name} className={cn("overflow-hidden rounded-2xl border bg-card", s.id && !s.is_active && "opacity-75")}>
              <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <h3 className="truncate font-display text-lg font-semibold">{s.name}</h3>
                  <span className="rounded-full bg-card px-2 py-0.5 text-xs font-bold tabular-nums">{s.item_count}</span>
                  {s.id && !s.is_active && <Badge variant="secondary">Hidden</Badge>}
                </div>
                {can.manage && (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setDish({ item: null, sectionId: s.id })}><Plus /> Dish</Button>
                    {s.id && (
                      <>
                        <Button size="icon-sm" variant="ghost" aria-label={`Move ${s.name} up`} disabled={idx <= 0 || move.isPending || filtering} onClick={() => move1(idx, -1)}><ArrowUp /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`Move ${s.name} down`} disabled={idx < 0 || idx >= real.length - 1 || move.isPending || filtering} onClick={() => move1(idx, 1)}><ArrowDown /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label={s.is_active ? `Hide ${s.name}` : `Show ${s.name}`} disabled={toggleSection.isPending} onClick={() => toggleSection.mutate(s)}>{s.is_active ? <Eye /> : <EyeOff />}</Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`Rename ${s.name}`} onClick={() => setSection({ s })}><Edit3 /></Button>
                        <Button size="icon-sm" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Delete ${s.name}`} onClick={() => removeSection(s)}><Trash2 /></Button>
                      </>
                    )}
                  </div>
                )}
              </header>
              {s.items.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">No dishes in this section yet.</p>
              ) : (
                <ul className="divide-y">{s.items.map((i) => <DishRow key={i.id} item={i} canEdit={can.manage} onEdit={() => setDish({ item: i, sectionId: i.section_id })} onDelete={() => removeItem(i)} />)}</ul>
              )}
            </section>
          );
        })}
      </div>

      <DishDialog open={!!dish} onClose={() => setDish(null)} item={dish?.item ?? null} defaultSectionId={dish?.sectionId} menu={menu} vegOnly={me.restaurant.is_veg_only} />
      <SectionDialog open={!!section} onClose={() => setSection(null)} section={section?.s ?? null} />
      <AddonLibrary open={library} onClose={() => setLibrary(false)} addons={menu.addons} canEdit={can.manage} />
    </div>
  );
}
