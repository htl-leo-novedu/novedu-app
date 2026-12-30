"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { BlockNotice } from "@/app/block-notice";
import { MarkdownRenderer } from "@/app/markdown-renderer";
import { ClockIcon, InfoIcon, LockIcon, StopIcon, ZapIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { onChatEnter } from "@/lib/keyboard-shortcuts";
import { cn } from "@/lib/utils";
import { clock } from "@/robot-package/src/core/world-clock";
import type { MissionTokens } from "../core/messages";
import type { ChatItem, EventIcon } from "../session/chat";
import type { RobotSession } from "../session/session";
import { Meter, PANEL, PANEL_HEAD, useSession } from "./panel";

// The conversation with the agent: messages at the base, only watching on a mission.

const MAX_MESSAGE_CHARS = 8_000;

export function AgentPanel({ session }: { session: RobotSession }) {
  useSession(session);
  const { mission, busy, items } = session;
  const [forgetting, setForgetting] = useState(false);
  return (
    <section className={PANEL} aria-label="Agent">
      <div className={PANEL_HEAD}>
        <h2 className="text-sm font-semibold">Agent</h2>
        <span className="text-xs text-foreground/70">
          {session.thinking
            ? "Thinking"
            : busy
              ? mission && !session.robot.driving
                ? "On a mission"
                : "Working"
              : "At the base"}
        </span>
        <div className="mr-1.5 ml-auto flex items-center gap-3">
          {!busy && items.length > 0 ? (
            <Button variant="link" className="text-xs" onClick={() => setForgetting(true)}>
              New conversation
            </Button>
          ) : null}
          <span title="When the conversation is full, a new one starts. The agent then knows only its files.">
            <Meter
              value={session.conversation}
              label={`Conversation ${Math.round(session.conversation * 100)}% full`}
            />
          </span>
        </div>
      </div>
      {mission ? (
        <div className="max-h-40 shrink-0 overflow-y-auto border-t border-foreground/10 bg-canvas px-4 pt-2.5 pb-3 text-sm">
          <h3 className="mb-0.5 text-xs font-semibold">Mission {mission.number}</h3>
          <p className="whitespace-pre-wrap">{mission.text}</p>
        </div>
      ) : null}
      <Log session={session} />
      {mission ? (
        <p className="mx-3 mb-3 flex shrink-0 items-center gap-2.5 rounded-2xl bg-foreground/5 px-4 py-3 text-sm text-foreground/70 [&_svg]:size-4">
          <LockIcon />
          You can&apos;t reach the robot until it is back at the base.
        </p>
      ) : (
        <Composer session={session} />
      )}
      <ConfirmDialog
        open={forgetting}
        onClose={() => setForgetting(false)}
        title="Start a new conversation?"
        confirmLabel="Start new conversation"
        pendingLabel="Starting"
        onConfirm={async () => {
          session.newConversation();
          return { ok: true };
        }}
      >
        The chat is cleared and the agent forgets what you talked about. All files stay.
      </ConfirmDialog>
    </section>
  );
}

function Log({ session }: { session: RobotSession }) {
  const { items, thinking } = session;
  const { description } = session.activity;
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const last = items.at(-1);

  // Follows the newest entry unless the student scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the log grows.
  useEffect(() => {
    const element = scroller.current;
    if (element && last && pinned.current) element.scrollTop = element.scrollHeight;
  }, [last, thinking]);

  return (
    <div
      ref={scroller}
      role="log"
      className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto border-t border-foreground/10 px-4 pt-3 pb-4 text-sm"
      onScroll={(event) => {
        // Reading the teacher's text to its start must not stop the log from following later.
        if (!last) return;
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        pinned.current = scrollHeight - scrollTop - clientHeight < 40;
      }}
    >
      {items.length > 0 ? null : description ? (
        <MarkdownRenderer content={description} className="m-auto max-w-sm text-sm" />
      ) : (
        <div className="m-auto max-w-sm text-center text-foreground/70">
          <p>
            Prepare the files in the terminal, ask the agent what it understands, then describe the
            mission and start it.
          </p>
          <p className="mt-2">
            The agent does only what you tell it. Instructions that should always apply can go into
            a file <code>AGENTS.md</code> that you create: the agent reads it with every step.
          </p>
          <p className="mt-2">
            It cannot see the map. It knows only your messages, its files and what its sensors and
            its camera tell.
          </p>
          <p className="mt-2">
            Every mission starts with a new conversation. What the agent should still know then has
            to be in the mission text or in a file.
          </p>
        </div>
      )}
      {items.map((item) => (
        <Entry
          key={item.id}
          item={item}
          picture={item.kind === "photo" ? session.pictures[item.name] : undefined}
        />
      ))}
      {thinking ? (
        <p className="animate-pulse text-foreground/70 motion-reduce:animate-none">Thinking…</p>
      ) : null}
    </div>
  );
}

const EVENT_ICONS: Record<EventIcon, ReactNode> = {
  bump: <ZapIcon />,
  clock: <ClockIcon />,
  tag: <TagIcon />,
  info: <InfoIcon />,
};

function TagIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="fill-none stroke-current stroke-2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="6" cy="12" r="1.5" />
      <path d="M10.500 8a6 6 0 0 1 0 8M14 5.500a10 10 0 0 1 0 13M17.500 3a14 14 0 0 1 0 18" />
    </svg>
  );
}

function Time({ at }: { at?: number }) {
  return at === undefined ? null : (
    <time className="ml-auto shrink-0 pl-2 font-sans text-xs font-normal text-foreground/70 tabular-nums">
      {clock(at)}
    </time>
  );
}

function Entry({ item, picture }: { item: ChatItem; picture?: string }) {
  switch (item.kind) {
    case "student":
      return (
        <p className="max-w-[85%] self-end rounded-2xl bg-foreground/10 px-4 py-2 whitespace-pre-wrap">
          {item.text}
        </p>
      );
    case "mission":
      return (
        <div className="max-w-[85%] self-end rounded-2xl bg-foreground/10 px-4 py-2">
          <h3 className="text-xs font-semibold">Mission {item.mission}</h3>
          {item.text ? (
            <p className="whitespace-pre-wrap">{item.text}</p>
          ) : (
            <p className="text-foreground/70">No message</p>
          )}
        </div>
      );
    case "agent":
      return <MarkdownRenderer content={item.text} className="text-sm" />;
    case "command":
      return <CommandEntry item={item} />;
    case "photo":
      return (
        <figure className="shrink-0">
          {picture ? (
            // biome-ignore lint/performance/noImgElement: a data URL made in this browser.
            <img
              src={picture}
              alt={item.caption}
              width={768}
              height={480}
              className="h-auto w-full rounded-lg border border-foreground/15"
            />
          ) : (
            <p className="rounded-lg border border-foreground/15 px-3 py-2 text-foreground/70">
              This picture is no longer kept.
            </p>
          )}
          <figcaption className="mt-1 flex text-xs text-foreground/70">
            {item.caption}
            {item.by === "student" ? ". From your terminal, the agent does not get it." : ""}
            <Time at={item.at} />
          </figcaption>
        </figure>
      );
    case "event":
      return (
        <p className="flex items-center gap-2.5 font-semibold">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-deep/15 text-brand-deep [&_svg]:size-4">
            {EVENT_ICONS[item.icon]}
          </span>
          {item.text}
          <Time at={item.at} />
        </p>
      );
    case "blocked":
      return <BlockNotice text={item.text} />;
    case "error":
      return (
        <p role="alert" className="text-destructive">
          {item.text}
        </p>
      );
    case "fresh":
      return (
        <p className="border-y border-foreground/15 py-2 text-center text-xs text-foreground/70">
          {item.why === "full" ? "The conversation was full. " : ""}
          {item.why === "full"
            ? "A new one starts here, the agent knows only its files."
            : "A new conversation starts here. The agent knows only the mission text and its files."}
        </p>
      );
    case "result":
      return (
        <div
          className={cn(
            "rounded-lg border px-4 py-3",
            item.passed
              ? "border-success/50 bg-success/10"
              : "border-destructive/40 bg-destructive/5",
          )}
        >
          <h3 className="flex font-semibold">
            Mission {item.mission} {item.passed ? "succeeded" : "failed"}
            {item.seconds > 0 ? <Time at={item.seconds} /> : null}
          </h3>
          <p>
            {item.reason}
            {item.passed ? "" : " Ask the agent what it did not know."}
          </p>
          {item.goals.length > 0 ? (
            <ul className="mt-1.5 flex flex-col gap-1">
              {item.goals.map((goal) => (
                <li key={goal.label}>
                  <span
                    className={cn(
                      "font-semibold",
                      goal.passed ? "text-success" : "text-destructive",
                    )}
                  >
                    {goal.passed ? "Passed" : "Failed"}
                  </span>{" "}
                  {goal.label}. {goal.passed ? "" : goal.detail}
                </li>
              ))}
            </ul>
          ) : null}
          {item.tokens ? <Tokens tokens={item.tokens} /> : null}
        </div>
      );
  }
}

/** What the mission cost, so that students can compare ways to solve it. */
function Tokens({ tokens }: { tokens: MissionTokens }) {
  const { toolCalls, input, cached, output } = tokens;
  if (input + output === 0) {
    return <p className="mt-2 text-xs text-foreground/70">No tokens were counted.</p>;
  }
  const values: [string, number][] = [
    ["Tokens", input + output],
    ["Input", input],
    ["Input from cache", cached],
    ["Output", output],
  ];
  if (toolCalls !== undefined) values.push(["Tool calls", toolCalls]);
  return (
    <dl
      aria-label="Tokens of the mission"
      className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 border-t border-foreground/15 pt-2 tabular-nums"
    >
      {values.map(([name, value]) => (
        <div key={name}>
          <dt className="text-xs text-foreground/70">{name}</dt>
          <dd className="font-semibold">{value.toLocaleString("en-US")}</dd>
        </div>
      ))}
    </dl>
  );
}

function CommandEntry({ item }: { item: ChatItem & { kind: "command" } }) {
  const output = item.output?.trimEnd();
  const box = useRef<HTMLPreElement>(null);
  // Opens at the end, where a long output says what came of it.
  useEffect(() => {
    if (output) box.current?.scrollTo(0, box.current.scrollHeight);
  }, [output]);
  const lines = output?.split("\n") ?? [];
  // Only the last line says that it failed; what the command printed before is not wrong.
  const failure = item.failed ? lines.pop() : undefined;
  return (
    <div className="shrink-0 overflow-hidden rounded-lg border border-foreground/15 font-mono text-[13px]">
      <div className="flex items-baseline gap-2 px-3 py-1.5">
        {item.tool ? (
          <span className="shrink-0 font-sans text-xs text-foreground/70">Tool call</span>
        ) : (
          <span className="text-foreground/60" aria-hidden="true">
            $
          </span>
        )}
        <pre className="max-h-40 min-w-0 overflow-y-auto font-mono break-words whitespace-pre-wrap">
          {item.command}
        </pre>
        <Time at={item.at} />
      </div>
      {output ? (
        <pre
          ref={box}
          className="max-h-40 overflow-y-auto border-t border-foreground/10 bg-canvas px-3 pt-1.5 pb-2 font-mono break-words whitespace-pre-wrap"
        >
          {lines.join("\n")}
          {failure ? (
            <span className="text-destructive">
              {lines.length > 0 ? "\n" : ""}
              {failure}
            </span>
          ) : null}
        </pre>
      ) : item.output === undefined ? (
        <p className="animate-pulse border-t border-foreground/10 bg-canvas px-3 py-1.5 text-foreground/70 motion-reduce:animate-none">
          running
        </p>
      ) : null}
    </div>
  );
}

function Composer({ session }: { session: RobotSession }) {
  const [text, setText] = useState("");
  const { busy } = session;
  const empty = text.trim() === "";

  function submit(run: (text: string) => Promise<void>) {
    if (busy) return;
    setText("");
    void run(text.trim());
  }

  function sendMessage() {
    if (!empty) submit((message) => session.send(message));
  }

  return (
    <div className="mx-3 mb-3 shrink-0 rounded-2xl border border-foreground/25 px-3.5 pt-2.5 pb-2.5 focus-within:outline-2 focus-within:outline-ring">
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onChatEnter(sendMessage)}
        maxLength={MAX_MESSAGE_CHARS}
        aria-label="Message to the agent, or the description of a mission"
        placeholder="Ask the agent something, or describe the mission"
        className="block h-20 w-full resize-none bg-transparent text-sm outline-none placeholder:text-foreground/60"
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-32 text-xs text-foreground/70">
          When a mission starts, the agent forgets this chat.
        </p>
        <div className="ml-auto flex shrink-0 gap-2">
          {busy ? (
            <Button variant="outline" onClick={() => session.stopAgent()}>
              <StopIcon /> Stop
            </Button>
          ) : (
            <>
              <Button variant="outline" disabled={empty} onClick={sendMessage}>
                Ask at the base
              </Button>
              <Button onClick={() => submit((mission) => session.startMission(mission))}>
                Start mission
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
