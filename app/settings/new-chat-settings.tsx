"use client";

import { useId, useState } from "react";
import { FieldError } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { updateUserSettings } from "@/lib/user-settings-actions";

// The Settings page's "Chat" section: the "New chat (preview)" switch, shown to
// every signed-in user. On, the tutor runs on Novedu's new chat instead of the
// CopilotKit one (docs/chat.md); it applies from the next tutor page load. The
// switch updates optimistically and rolls back with a message when the save fails.

const SAVE_FAILED = "Your settings could not be saved right now. Please try again.";

export function NewChatSettings({ initialNewChat }: { initialNewChat: boolean }) {
  const [on, setOn] = useState(initialNewChat);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labelId = useId();
  const noticeId = useId();

  async function toggle() {
    if (switching) return;
    const next = !on;
    setOn(next);
    setSwitching(true);
    setError(null);
    const result = await updateUserSettings({ newChat: next }).catch(() => ({
      ok: false as const,
      message: SAVE_FAILED,
    }));
    setSwitching(false);
    if (!result.ok) {
      setOn(!next);
      setError(result.message);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span id={labelId} className="text-sm font-medium">
            New chat (preview)
          </span>
          <p id={noticeId} className="text-sm text-foreground/65">
            Tutors open in Novedu's new chat. It is a preview, so something may not work yet.
            Switching starts a new conversation.
          </p>
        </div>
        <Switch
          checked={on}
          aria-labelledby={labelId}
          aria-describedby={noticeId}
          disabled={switching}
          onClick={toggle}
          data-testid="new-chat-switch"
        />
      </div>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}
