"use client";

import { useState } from "react";
import { RotateCcwIcon } from "@/components/icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { startNewTutorThread } from "@/lib/tutor-actions";

// The tutor chat's "start over" control: abandon this conversation and continue
// in a fresh thread. Clearing is confirmed first — a student can lose a long
// tutoring session with one mis-click, and there is no undo.
//
// The new thread comes from the server (lib/tutor-actions.ts): its ownership
// token is an HMAC the browser cannot compute, and a client-side transcript wipe
// would leave the same threadId — whose last 40 messages the tutor still recalls.
// On success the caller swaps the pair in and the chat provider remounts; a
// failure keeps the dialog open with its message and leaves the chat untouched.
//
// The icon is decorative (see components/icons.tsx): `aria-label` carries the
// accessible name and `title` doubles as the resting tooltip, the same pairing
// app/images/view-image-button.tsx uses — the app has no tooltip component.

// Two wordings, because what "starting over" costs differs: in an anonymous
// tutor the earlier conversation is gone for the student for good, in a per-user
// tutor it stays reopenable under "Previous conversations".
const WORDINGS = {
  anonymous: {
    title: "Start over?",
    text: "Your conversation so far will be cleared and the tutor starts fresh. It will not remember what you have discussed, and you cannot come back to this conversation later. Your teacher can still read it, but cannot see that it was yours.",
    action: "Start over",
  },
  perUser: {
    title: "Start a new conversation?",
    text: "The tutor starts fresh and will not remember what you have discussed here. Your current conversation is saved: you can reopen it under Previous conversations (the history button) and continue where you left off. Your teacher can see both conversations.",
    action: "Start new conversation",
  },
} as const;

export function StartOverButton({
  code,
  historyEnabled,
  onStarted,
}: {
  /** The tutor code — re-verified server-side before a thread is minted. */
  code: string;
  /** A per-user tutor (history on): the earlier conversation stays reopenable. */
  historyEnabled: boolean;
  /** Hands the caller the fresh thread to swap into the chat surface. */
  onStarted: (thread: { threadId: string; threadToken: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const wording = historyEnabled ? WORDINGS.perUser : WORDINGS.anonymous;

  async function startOver() {
    const result = await startNewTutorThread({ code });
    if (result.ok) onStarted({ threadId: result.threadId, threadToken: result.threadToken });
    return result;
  }

  return (
    <>
      <IconButton
        aria-label="Start over"
        title="Start over"
        className="text-foreground/70"
        onClick={() => setOpen(true)}
      >
        <RotateCcwIcon />
      </IconButton>

      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={wording.title}
        confirmLabel={wording.action}
        pendingLabel="Starting over"
        onConfirm={startOver}
      >
        {wording.text}
      </ConfirmDialog>
    </>
  );
}
