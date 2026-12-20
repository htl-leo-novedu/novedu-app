"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { retryMediaAction } from "@/lib/media-actions";

export function RefreshMedia() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 10000);
    return () => clearInterval(timer);
  }, [router]);
  return (
    <Button variant="outline" onClick={() => router.refresh()}>
      Refresh
    </Button>
  );
}

export function RetryMedia({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError("");
            const result = await retryMediaAction(id).catch(() => ({
              ok: false,
              message: "Could not start recording. Try again.",
            }));
            if (!result.ok) setError(result.message);
            else router.refresh();
          })
        }
      >
        {pending ? "Starting…" : "Retry"}
      </Button>
      {error ? (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  );
}
