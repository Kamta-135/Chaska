"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Horizontal scroll-snap rail with a section heading, "see all" link and desktop arrows. */
export function Rail({ title, description, href, hrefLabel = "See all", children, itemClassName, id }: { title: React.ReactNode; description?: React.ReactNode; href?: string; hrefLabel?: string; children: React.ReactNode; itemClassName?: string; id?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const scroll = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * (ref.current.clientWidth * 0.85), behavior: "smooth" });
  const items = React.Children.toArray(children);
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={id} className="mt-9 first:mt-0">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="font-display text-xl font-semibold sm:text-2xl">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {href && (
            <Button asChild variant="ghost" size="sm" className="text-primary">
              <Link href={href}>
                {hrefLabel} <ArrowRight />
              </Link>
            </Button>
          )}
          <div className="hidden gap-1 md:flex">
            <Button variant="outline" size="icon-sm" onClick={() => scroll(-1)} aria-label={`Scroll ${typeof title === "string" ? title : "section"} left`}>
              <ChevronLeft />
            </Button>
            <Button variant="outline" size="icon-sm" onClick={() => scroll(1)} aria-label={`Scroll ${typeof title === "string" ? title : "section"} right`}>
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>
      <div ref={ref} className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3.5 overflow-x-auto scroll-smooth px-4 pb-2">
        {items.map((c, i) => (
          <div key={i} className={cn("w-[15.5rem] shrink-0 snap-start sm:w-[17rem]", itemClassName)}>
            {c}
          </div>
        ))}
      </div>
    </section>
  );
}
