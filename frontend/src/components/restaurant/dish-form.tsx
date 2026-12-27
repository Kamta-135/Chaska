"use client";
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Pick } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/common/page-header";
import { ImageUpload } from "@/components/common/image-upload";
import { Chip, Segmented } from "@/components/common/segmented";
import { api, errMsg } from "@/lib/api";
import { cn, inr } from "@/lib/utils";

export interface MenuVariant { id?: string; name: string; price_delta: number; calories_delta: number; is_default: boolean }
export interface MenuAddonLink { addon_id: string; name?: string; price?: number; group_name: string; max_select: number; is_required: boolean }
export interface MenuItem {
  id: string; name: string; description: string; image_url: string | null; emoji: string; price: number; mrp: number | null; diet: "veg" | "non_veg" | "vegan" | "egg";
  jain_available: boolean; spice_level: number; spice_customizable: boolean; cuisine: string; tags: string[]; allergens: string[]; serves: number;
  calories: number | null; protein_g: number | null; carbs_g: number | null; fat_g: number | null; prep_time_min: number; is_available: boolean;
  stock_qty: number | null; low_stock_threshold: number; is_low_stock: boolean; is_bestseller: boolean; is_recommended: boolean; rating: number; order_count: number;
  section_id: string | null; food_category_id: string | null; variants: MenuVariant[]; addons: MenuAddonLink[]; updated_at: string | null;
}
export interface MenuAddon { id: string; name: string; price: number; is_veg: boolean; calories: number | null; is_available: boolean }
export interface MenuSection { id: string | null; name: string; sort_order: number; is_active: boolean; item_count: number; items: MenuItem[] }
export interface MenuData {
  sections: MenuSection[]; addons: MenuAddon[]; categories: { id: string; slug: string; name: string; emoji: string }[];
  stats: { total: number; available: number; out_of_stock: number; low_stock: number };
}

const TAGS = ["healthy", "comfort", "sweet", "breakfast", "spicy", "high_protein", "late_night", "jain", "budget", "street", "light"];
const ALLERGENS = ["peanuts", "tree_nuts", "dairy", "gluten", "eggs", "soy", "shellfish", "sesame", "fish", "mustard"];
const EMOJIS = ["🍛", "🍚", "🍗", "🥘", "🍕", "🍔", "🌮", "🥙", "🍜", "🍝", "🥗", "🍟", "🍰", "🍩", "🥤", "☕", "🧆", "🥟", "🍤", "🫓", "🍨", "🥪"];
const human = (s: string) => s.replace(/_/g, " ");
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

interface Form {
  name: string; description: string; price: string; mrp: string; diet: MenuItem["diet"]; emoji: string; image_url: string | null;
  section_id: string; food_category_id: string; cuisine: string; spice_level: string; spice_customizable: boolean; jain_available: boolean;
  serves: string; prep_time_min: string; calories: string; protein_g: string; carbs_g: string; fat_g: string;
  tags: string[]; allergens: string[]; unlimited: boolean; stock_qty: string; low_stock_threshold: string;
  is_bestseller: boolean; is_recommended: boolean; is_available: boolean; variants: MenuVariant[]; addons: MenuAddonLink[];
}

const blank = (sectionId: string | null): Form => ({
  name: "", description: "", price: "", mrp: "", diet: "veg", emoji: "🍽️", image_url: null, section_id: sectionId ?? "", food_category_id: "", cuisine: "", spice_level: "0", spice_customizable: false, jain_available: false,
  serves: "1", prep_time_min: "15", calories: "", protein_g: "", carbs_g: "", fat_g: "", tags: [], allergens: [], unlimited: true, stock_qty: "20", low_stock_threshold: "5",
  is_bestseller: false, is_recommended: false, is_available: true, variants: [], addons: [],
});
const fromItem = (i: MenuItem): Form => ({
  name: i.name, description: i.description, price: String(i.price), mrp: i.mrp ? String(i.mrp) : "", diet: i.diet, emoji: i.emoji || "🍽️", image_url: i.image_url, section_id: i.section_id ?? "", food_category_id: i.food_category_id ?? "",
  cuisine: i.cuisine, spice_level: String(i.spice_level), spice_customizable: i.spice_customizable, jain_available: i.jain_available, serves: String(i.serves), prep_time_min: String(i.prep_time_min),
  calories: i.calories?.toString() ?? "", protein_g: i.protein_g?.toString() ?? "", carbs_g: i.carbs_g?.toString() ?? "", fat_g: i.fat_g?.toString() ?? "", tags: i.tags, allergens: i.allergens,
  unlimited: i.stock_qty === null, stock_qty: String(i.stock_qty ?? 20), low_stock_threshold: String(i.low_stock_threshold), is_bestseller: i.is_bestseller, is_recommended: i.is_recommended, is_available: i.is_available,
  variants: i.variants.map((v) => ({ ...v })), addons: i.addons.map((a) => ({ ...a })),
});

function validate(f: Form, vegOnly: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (f.name.trim().length < 2) e.name = "Give the dish a name (at least 2 letters).";
  const price = Number(f.price);
  if (!f.price || !(price > 0) || price > 20000) e.price = "Enter a price between ₹1 and ₹20,000.";
  if (f.mrp && !(Number(f.mrp) >= price)) e.mrp = "MRP can't be lower than the selling price.";
  if (vegOnly && (f.diet === "non_veg" || f.diet === "egg")) e.diet = "Your restaurant is vegetarian-only.";
  const prep = Number(f.prep_time_min);
  if (!(prep >= 1 && prep <= 120)) e.prep_time_min = "Between 1 and 120 minutes.";
  if (!(Number(f.serves) >= 1 && Number(f.serves) <= 20)) e.serves = "Between 1 and 20.";
  for (const k of ["calories", "protein_g", "carbs_g", "fat_g"] as const) if (f[k] && !(Number(f[k]) >= 0)) e[k] = "Must be a positive number.";
  if (!f.unlimited && !(Number.isInteger(Number(f.stock_qty)) && Number(f.stock_qty) >= 0)) e.stock_qty = "Whole number, 0 or more.";
  if (f.variants.some((v) => v.name.trim().length < 1)) e.variants = "Every variant needs a name.";
  if (f.variants.filter((v) => v.is_default).length > 1) e.variants = "Only one variant can be the default.";
  return e;
}

/** Create / edit a dish. `item` null = create. Returns through onSaved so the caller can refresh. */
export function DishDialog({ open, onClose, item, menu, defaultSectionId, vegOnly }: { open: boolean; onClose: () => void; item: MenuItem | null; menu: MenuData; defaultSectionId?: string | null; vegOnly: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = React.useState<Form>(() => blank(null));
  const [errs, setErrs] = React.useState<Record<string, string>>({});
  const firstSection = React.useRef<string | null>(null);
  firstSection.current = menu.sections.find((x) => x.id)?.id ?? null;
  const itemRef = React.useRef(item);
  itemRef.current = item;
  // Reset only when the dialog opens (or switches dish) – never on background refetches, which would wipe what the user is typing.
  React.useEffect(() => {
    if (open) {
      const it = itemRef.current;
      setF(it ? fromItem(it) : blank(defaultSectionId ?? firstSection.current));
      setErrs({});
    }
  }, [open, item?.id, defaultSectionId]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const toggle = (k: "tags" | "allergens", v: string) => setF((p) => ({ ...p, [k]: p[k].includes(v) ? p[k].filter((x) => x !== v) : [...p[k], v] }));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(), description: f.description.trim(), price: Number(f.price), mrp: f.mrp ? Number(f.mrp) : null, diet: f.diet, jain_available: f.jain_available, spice_level: Number(f.spice_level), spice_customizable: f.spice_customizable,
        cuisine: f.cuisine.trim(), tags: f.tags, allergens: f.allergens, serves: Number(f.serves), calories: numOrNull(f.calories), protein_g: numOrNull(f.protein_g), carbs_g: numOrNull(f.carbs_g), fat_g: numOrNull(f.fat_g),
        prep_time_min: Number(f.prep_time_min), is_available: f.is_available, stock_qty: f.unlimited ? null : Number(f.stock_qty), low_stock_threshold: Number(f.low_stock_threshold || 5),
        is_bestseller: f.is_bestseller, is_recommended: f.is_recommended, section_id: f.section_id || null, food_category_id: f.food_category_id || null, emoji: f.emoji || "🍽️", image_url: f.image_url,
        variants: f.variants.map((v) => ({ name: v.name.trim(), price_delta: Number(v.price_delta) || 0, calories_delta: Number(v.calories_delta) || 0, is_default: v.is_default })),
        addons: f.addons.map((a) => ({ addon_id: a.addon_id, group_name: a.group_name.trim() || "Extras", max_select: Number(a.max_select) || 1, is_required: a.is_required })),
      };
      return item ? api.put(`/restaurant-portal/menu/items/${item.id}`, body) : api.post("/restaurant-portal/menu/items", body);
    },
    onSuccess: () => {
      toast.success(item ? "Dish updated." : "Dish added to your menu.");
      qc.invalidateQueries({ queryKey: ["rp-menu"] });
      qc.invalidateQueries({ queryKey: ["rp-inventory"] });
      qc.invalidateQueries({ queryKey: ["rp-me"] });
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const e = validate(f, vegOnly);
    setErrs(e);
    if (Object.keys(e).length) return toast.error(Object.values(e)[0]);
    save.mutate();
  };
  const usedAddons = new Set(f.addons.map((a) => a.addon_id));
  const freeAddons = menu.addons.filter((a) => !usedAddons.has(a.id));

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !save.isPending && onClose()}>
      <DialogContent size="xl" className="sm:max-h-[92dvh]">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{item ? `Edit ${item.name}` : "Add a dish"}</DialogTitle>
            <DialogDescription>Accurate details — especially allergens and spice — help customers order with confidence.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-6 pb-1">
            <section className="grid gap-4 sm:grid-cols-[auto_1fr]">
              <div className="flex flex-col items-start gap-2">
                <ImageUpload purpose="dish" value={f.image_url} onChange={(u) => set("image_url", u)} label="Dish photo" />
                {f.image_url && <Button type="button" size="sm" variant="ghost" onClick={() => set("image_url", null)}>Remove photo</Button>}
              </div>
              <div className="grid gap-4">
                <Field label="Dish name" htmlFor="d-name" error={errs.name} required>
                  <Input id="d-name" value={f.name} maxLength={140} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Paneer Butter Masala" />
                </Field>
                <Field label="Description" htmlFor="d-desc" hint="What’s in it, how it tastes, portion notes.">
                  <Textarea id="d-desc" rows={3} value={f.description} maxLength={1000} onChange={(e) => set("description", e.target.value)} />
                </Field>
              </div>
            </section>

            <section className="grid gap-4 sm:grid-cols-3">
              <Field label="Price (₹)" htmlFor="d-price" error={errs.price} required><Input id="d-price" inputMode="decimal" type="number" min={1} step="0.5" value={f.price} onChange={(e) => set("price", e.target.value)} /></Field>
              <Field label="MRP (₹)" htmlFor="d-mrp" error={errs.mrp} hint="Optional — shows a strike-through."><Input id="d-mrp" inputMode="decimal" type="number" min={1} step="0.5" value={f.mrp} onChange={(e) => set("mrp", e.target.value)} /></Field>
              <Field label="Serves" htmlFor="d-serves" error={errs.serves}><Input id="d-serves" type="number" min={1} max={20} value={f.serves} onChange={(e) => set("serves", e.target.value)} /></Field>
              <Field label="Diet" className="sm:col-span-3" error={errs.diet}>
                <Segmented label="Diet" value={f.diet} onChange={(v) => set("diet", v)} options={[{ value: "veg", label: "🟢 Veg" }, { value: "vegan", label: "🌱 Vegan" }, { value: "egg", label: "🟡 Egg" }, { value: "non_veg", label: "🔴 Non-veg" }]} />
              </Field>
              <Field label="Menu section" htmlFor="d-sec">
                <Pick id="d-sec" value={f.section_id || "none"} onChange={(v) => set("section_id", v === "none" ? "" : v)} options={[{ value: "none", label: "Uncategorised" }, ...menu.sections.filter((s) => s.id).map((s) => ({ value: s.id!, label: s.name }))]} />
              </Field>
              <Field label="Category" htmlFor="d-cat" hint="Used in customer search.">
                <Pick id="d-cat" value={f.food_category_id || "none"} onChange={(v) => set("food_category_id", v === "none" ? "" : v)} options={[{ value: "none", label: "None" }, ...menu.categories.map((c) => ({ value: c.id, label: `${c.emoji} ${c.name}` }))]} />
              </Field>
              <Field label="Cuisine" htmlFor="d-cuisine"><Input id="d-cuisine" value={f.cuisine} maxLength={60} onChange={(e) => set("cuisine", e.target.value)} placeholder="North Indian" /></Field>
            </section>

            <section>
              <p className="mb-2 text-sm font-semibold">Emoji (shown when there’s no photo)</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {EMOJIS.map((e) => (
                  <button key={e} type="button" onClick={() => set("emoji", e)} aria-label={`Use ${e}`} aria-pressed={f.emoji === e} className={cn("flex h-9 w-9 items-center justify-center rounded-lg border text-xl transition", f.emoji === e ? "border-primary bg-primary-soft" : "hover:bg-accent")}>{e}</button>
                ))}
                <Input aria-label="Custom emoji" className="h-9 w-16 text-center text-lg" maxLength={4} value={f.emoji} onChange={(e) => set("emoji", e.target.value)} />
              </div>
            </section>

            <section className="grid gap-4 sm:grid-cols-3">
              <Field label="Spice level" htmlFor="d-spice">
                <Pick id="d-spice" value={f.spice_level} onChange={(v) => set("spice_level", v)} options={[{ value: "0", label: "Not spicy" }, { value: "1", label: "Mild" }, { value: "2", label: "Medium" }, { value: "3", label: "Hot" }, { value: "4", label: "Extra hot" }]} />
              </Field>
              <Field label="Prep time (min)" htmlFor="d-prep" error={errs.prep_time_min}><Input id="d-prep" type="number" min={1} max={120} value={f.prep_time_min} onChange={(e) => set("prep_time_min", e.target.value)} /></Field>
              <div className="grid content-end gap-2 text-sm">
                <label className="flex items-center justify-between gap-2 font-medium">Customer can pick spice <Switch checked={f.spice_customizable} onCheckedChange={(v) => set("spice_customizable", v)} /></label>
                <label className="flex items-center justify-between gap-2 font-medium">Jain option available <Switch checked={f.jain_available} onCheckedChange={(v) => set("jain_available", v)} /></label>
              </div>
            </section>

            <section>
              <h3 className="mb-2 text-sm font-bold">Nutrition (optional)</h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {([["calories", "Calories (kcal)"], ["protein_g", "Protein (g)"], ["carbs_g", "Carbs (g)"], ["fat_g", "Fat (g)"]] as const).map(([k, label]) => (
                  <Field key={k} label={label} htmlFor={`d-${k}`} error={errs[k]}><Input id={`d-${k}`} type="number" min={0} step="any" value={f[k]} onChange={(e) => set(k, e.target.value)} /></Field>
                ))}
              </div>
            </section>

            <section className="grid gap-4">
              <div>
                <p className="mb-2 text-sm font-semibold">Tags <span className="font-normal text-muted-foreground">— help smart search find this dish</span></p>
                <div className="flex flex-wrap gap-1.5">{TAGS.map((t) => <Chip key={t} active={f.tags.includes(t)} onClick={() => toggle("tags", t)}>{human(t)}</Chip>)}</div>
              </div>
              <div>
                <p className="mb-2 text-sm font-semibold">Allergens present <span className="font-normal text-muted-foreground">— shown to customers as declared by you</span></p>
                <div className="flex flex-wrap gap-1.5">{ALLERGENS.map((t) => <Chip key={t} active={f.allergens.includes(t)} onClick={() => toggle("allergens", t)}>{human(t)}</Chip>)}</div>
              </div>
            </section>

            <section>
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold">Variants</h3>
                  <p className="text-xs text-muted-foreground">Sizes or types, e.g. Half / Full. The price change is added to the base price.</p>
                </div>
                <Button type="button" size="sm" variant="outline" disabled={f.variants.length >= 8} onClick={() => set("variants", [...f.variants, { name: "", price_delta: 0, calories_delta: 0, is_default: f.variants.length === 0 }])}><Plus /> Add variant</Button>
              </div>
              {errs.variants && <p role="alert" className="mb-2 text-xs font-medium text-destructive">{errs.variants}</p>}
              <div className="grid gap-2">
                {f.variants.map((v, i) => (
                  <div key={i} className="grid grid-cols-[1fr_auto] items-end gap-2 rounded-xl border p-3 sm:grid-cols-[1.4fr_1fr_1fr_auto_auto]">
                    <Field label="Name" className="col-span-2 sm:col-span-1"><Input aria-label={`Variant ${i + 1} name`} value={v.name} maxLength={60} onChange={(e) => set("variants", f.variants.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Full" /></Field>
                    <Field label="Price change (₹)"><Input aria-label={`Variant ${i + 1} price change`} type="number" step="0.5" value={v.price_delta} onChange={(e) => set("variants", f.variants.map((x, j) => (j === i ? { ...x, price_delta: Number(e.target.value) } : x)))} /></Field>
                    <Field label="Calories change"><Input aria-label={`Variant ${i + 1} calories change`} type="number" value={v.calories_delta} onChange={(e) => set("variants", f.variants.map((x, j) => (j === i ? { ...x, calories_delta: Number(e.target.value) } : x)))} /></Field>
                    <label className="flex items-center gap-1.5 pb-2 text-xs font-semibold"><input type="radio" name="default-variant" className="accent-[hsl(var(--primary))]" checked={v.is_default} onChange={() => set("variants", f.variants.map((x, j) => ({ ...x, is_default: j === i })))} /> Default</label>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove variant ${i + 1}`} onClick={() => set("variants", f.variants.filter((_, j) => j !== i).map((x, j, arr) => (x.is_default || arr.some((y) => y.is_default) ? x : { ...x, is_default: j === 0 })))}><Trash2 /></Button>
                  </div>
                ))}
              </div>
            </section>

            <section>
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">Add-ons</h3>
                  <p className="text-xs text-muted-foreground">Attach extras from your add-on library (extra cheese, raita, …). Manage the library from the Menu page.</p>
                </div>
                <div className="w-44">
                  <Pick value="" placeholder={freeAddons.length ? "Attach add-on…" : "No more add-ons"} disabled={!freeAddons.length || f.addons.length >= 20} onChange={(id) => { const a = menu.addons.find((x) => x.id === id); if (a) set("addons", [...f.addons, { addon_id: a.id, name: a.name, price: a.price, group_name: "Extras", max_select: 1, is_required: false }]); }} options={freeAddons.map((a) => ({ value: a.id, label: `${a.name} · ${inr(a.price)}` }))} />
                </div>
              </div>
              <div className="grid gap-2">
                {f.addons.map((a, i) => (
                  <div key={a.addon_id} className="grid grid-cols-2 items-end gap-2 rounded-xl border p-3 sm:grid-cols-[1.3fr_1fr_5rem_auto_auto]">
                    <p className="col-span-2 text-sm font-semibold sm:col-span-1">{a.name} <span className="font-normal text-muted-foreground">· {inr(a.price ?? 0)}</span></p>
                    <Field label="Group"><Input aria-label={`${a.name} group`} value={a.group_name} maxLength={40} onChange={(e) => set("addons", f.addons.map((x, j) => (j === i ? { ...x, group_name: e.target.value } : x)))} /></Field>
                    <Field label="Max"><Input aria-label={`${a.name} max selections`} type="number" min={1} max={10} value={a.max_select} onChange={(e) => set("addons", f.addons.map((x, j) => (j === i ? { ...x, max_select: Number(e.target.value) } : x)))} /></Field>
                    <label className="flex items-center gap-1.5 pb-2 text-xs font-semibold"><input type="checkbox" className="accent-[hsl(var(--primary))]" checked={a.is_required} onChange={(e) => set("addons", f.addons.map((x, j) => (j === i ? { ...x, is_required: e.target.checked } : x)))} /> Required</label>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Detach ${a.name}`} onClick={() => set("addons", f.addons.filter((_, j) => j !== i))}><Trash2 /></Button>
                  </div>
                ))}
              </div>
            </section>

            <section className="grid gap-4 rounded-xl bg-muted/50 p-4">
              <h3 className="text-sm font-bold">Stock &amp; visibility</h3>
              <label className="flex items-center justify-between gap-3 text-sm font-medium">Track stock for this dish <Switch checked={!f.unlimited} onCheckedChange={(v) => set("unlimited", !v)} /></label>
              {!f.unlimited && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Units in stock" htmlFor="d-stock" error={errs.stock_qty}><Input id="d-stock" type="number" min={0} value={f.stock_qty} onChange={(e) => set("stock_qty", e.target.value)} /></Field>
                  <Field label="Low-stock alert at" htmlFor="d-low"><Input id="d-low" type="number" min={0} value={f.low_stock_threshold} onChange={(e) => set("low_stock_threshold", e.target.value)} /></Field>
                </div>
              )}
              <div className="grid gap-2 text-sm sm:grid-cols-3">
                <label className="flex items-center justify-between gap-2 font-medium">Available now <Switch checked={f.is_available} onCheckedChange={(v) => set("is_available", v)} /></label>
                <label className="flex items-center justify-between gap-2 font-medium">Bestseller badge <Switch checked={f.is_bestseller} onCheckedChange={(v) => set("is_bestseller", v)} /></label>
                <label className="flex items-center justify-between gap-2 font-medium">Chef’s pick <Switch checked={f.is_recommended} onCheckedChange={(v) => set("is_recommended", v)} /></label>
              </div>
            </section>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" loading={save.isPending}>{item ? "Save changes" : "Add dish"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
