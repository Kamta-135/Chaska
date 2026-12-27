import Link from "next/link";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <LogoMark className="h-16 w-16" />
      <p className="text-sm font-bold uppercase tracking-widest text-primary">Error 404</p>
      <h1 className="font-display text-3xl font-semibold">This plate is empty</h1>
      <p className="text-muted-foreground">The page you're looking for doesn't exist or has moved. Let's get you back to something delicious.</p>
      <div className="flex gap-2">
        <Button asChild>
          <Link href="/home">Go to home</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/restaurants">Browse restaurants</Link>
        </Button>
      </div>
    </main>
  );
}
