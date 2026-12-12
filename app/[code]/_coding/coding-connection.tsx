"use client";

import type { ReactNode } from "react";
import { CopyIconButton } from "@/components/copy-icon-button";
import { FieldHint } from "@/components/ui/field";
import { META_LABEL } from "@/components/ui/meta-label";
import { CODING_MODEL_ID, codingBaseUrl, piStartCommand } from "@/lib/coding-connection";
import { CODE_PANEL } from "./code-panel";

// How to work on a coding activity: the steps for Pi with the Novedu extension
// (pi-extension/), which fetches the personal key itself after sign-in, and, folded
// away, the values for any other OpenAI-compatible tool. Keep the steps in line with
// pi-extension/README.md and the teacher guide's Pi chapter.
// Shared by the student page (render-coding, which mints the key on visit) and the
// teacher detail (coding-detail, which only reads a stored key; minting there is the
// "Get my API key" button).
//
// Receives the personal `nvk-…` key as a plain prop (the caller already resolved it
// server-side) and the app origin. The teacher's system prompt and the real pinned
// model never reach this client component — the proxy pins the model server-side and
// ignores whatever the client sends.
export function CodingConnection({
  code,
  origin,
  apiKey,
}: {
  code: string;
  origin: string;
  apiKey: string;
}) {
  const startCommand = piStartCommand(origin);

  return (
    <section className="flex flex-col gap-6">
      <p className="text-foreground/70">
        Work on this activity with{" "}
        <a href="https://pi.dev/" target="_blank" rel="noreferrer" className="underline">
          Pi
        </a>
        , a coding assistant that runs in your terminal. The Novedu extension connects it to this
        activity.
      </p>

      <ol className="flex list-decimal flex-col gap-5 pl-5 marker:font-semibold">
        <Step title="Install the Novedu extension">
          <Command command="pi install npm:@novedu/pi" label="Copy install command" />
          <FieldHint>
            Run this in a terminal, once for your computer account. Pi itself must already be
            installed.
          </FieldHint>
        </Step>
        <Step title="Start Pi in the folder for your exercise">
          <Command command={startCommand} label="Copy start command" />
          {startCommand !== "pi" ? (
            <FieldHint>Start Pi with this command every time you work on this activity.</FieldHint>
          ) : null}
        </Step>
        <Step title="Sign in">
          <Command command="/login" label="Copy sign-in command" />
          <FieldHint>
            Type this in Pi, choose <b>Novedu</b> and open the link. Select <b>Approve</b> only if
            the browser shows <b>Novedu for Pi</b>, your account and the same sign-in code as Pi.
          </FieldHint>
        </Step>
        <Step title="Open this activity">
          <Command command={`/novedu ${code}`} label="Copy activity command" />
          <FieldHint>
            Wait until Pi confirms that the activity is active, then ask your first question. Use{" "}
            <code>/new</code> before you switch to another exercise.
          </FieldHint>
        </Step>
      </ol>

      <details>
        <summary className="cursor-pointer text-sm font-semibold">
          Connect a different coding tool
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <FieldHint>
            Any tool that works with OpenAI-compatible Chat Completions can use these settings. Keep
            your API key private.
          </FieldHint>
          <dl className="flex flex-col gap-2">
            <Setting name="Base URL" value={codingBaseUrl(origin)} copyLabel="Copy base URL" />
            <Setting name="API key" value={apiKey} copyLabel="Copy API key" />
            <Setting name="Model" value={CODING_MODEL_ID} copyLabel="Copy model" />
          </dl>
        </div>
      </details>
    </section>
  );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="pl-1">
      <p className="font-semibold">{title}</p>
      <div className="mt-1.5 flex flex-col gap-1.5">{children}</div>
    </li>
  );
}

function Command({ command, label }: { command: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <pre className={`min-w-0 flex-1 ${CODE_PANEL}`}>
        <code>{command}</code>
      </pre>
      <CopyIconButton text={command} label={label} />
    </div>
  );
}

function Setting({ name, value, copyLabel }: { name: string; value: string; copyLabel: string }) {
  return (
    <div className="flex items-center gap-3">
      <dt className={`w-24 shrink-0 ${META_LABEL}`}>{name}</dt>
      <dd className="flex min-w-0 flex-1 items-center gap-1.5">
        <code className="text-sm wrap-anywhere">{value}</code>
        <CopyIconButton text={value} label={copyLabel} />
      </dd>
    </div>
  );
}
