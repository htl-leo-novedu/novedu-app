"use client";

import { useState } from "react";
import { LocalTime } from "@/app/local-time";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { unlinkMoodleAccount } from "@/lib/moodle-actions";

// The Settings page's "Moodle account" section (docs/moodle.md), rendered only
// while the session user has a link. Novedu keeps no Moodle name or username,
// so it cannot say which account; it says since when. Unlinking is confirmed
// first and deletes the link and every hand-in target; nothing is sent to Moodle.

const UNLINK_FAILED = "Your Moodle account could not be unlinked right now. Please try again.";

export function MoodleAccount({ linkedAtSeconds }: { linkedAtSeconds: number }) {
  const [open, setOpen] = useState(false);
  const [unlinked, setUnlinked] = useState(false);

  async function unlink() {
    const result = await unlinkMoodleAccount().catch(() => ({
      ok: false as const,
      message: UNLINK_FAILED,
    }));
    if (result.ok) setUnlinked(true);
    return result;
  }

  if (unlinked) {
    return (
      <p className="text-sm" role="status">
        Your Moodle account is no longer linked.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">
        Your Novedu account is linked to a Moodle account since{" "}
        <LocalTime seconds={linkedAtSeconds} dateOnly />.
      </p>
      <Button variant="destructiveOutline" size="sm" onClick={() => setOpen(true)}>
        Unlink my Moodle account
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Unlink your Moodle account?"
        confirmLabel="Unlink"
        pendingLabel="Unlinking"
        destructive
        onConfirm={unlink}
      >
        You won&apos;t be able to hand in to Moodle until you open an activity from Moodle again and
        confirm your account. Results already in Moodle stay there.
      </ConfirmDialog>
    </div>
  );
}
