"use client";

import { WTerm } from "@wterm/dom";
import { BashShell } from "@wterm/just-bash";
import { strToU8, zipSync } from "fflate";
import { type Bash, defineCommand } from "just-bash/browser";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MISSION_FILE } from "../activity/schema";
import { DISK_BYTES, HOME } from "../session/disk";
import type { RobotSession } from "../session/session";
import { FoldingPanel, Meter, useSession } from "./panel";
import { VimEditor } from "./vim-editor";

// The student's terminal: @wterm draws it and edits the line, just-bash runs the command
// on the robot's disk. `vim` opens an editor in the same place.

const PROMPT = (cwd: string) =>
  `\x1b[32mrobot\x1b[0m:${cwd === HOME ? "~" : cwd.replace(`${HOME}/`, "~/")}$ `;

const NOTICE_MS = 8_000;

function downloadFile(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function registerScreenCommands(session: RobotSession) {
  const fail = (stderr: string) => ({ stdout: "", stderr: `${stderr}\n`, exitCode: 1 });
  const vim = async (args: string[], ctx: Parameters<Parameters<typeof defineCommand>[1]>[1]) => {
    const [file] = args;
    if (!file) return fail("usage: vim <file>");
    const path = ctx.fs.resolvePath(ctx.cwd, file);
    const stat = await ctx.fs.stat(path).catch(() => null);
    if (stat?.isDirectory) return fail(`vim: ${file} is a directory`);
    const content = stat ? await ctx.fs.readFile(path) : "";
    await session.edit(path, content, (text) => ctx.fs.writeFile(path, text));
    return { stdout: "", stderr: "", exitCode: 0 };
  };
  session.terminal.registerCommand(defineCommand("vim", vim));
  session.terminal.registerCommand(defineCommand("vi", vim));
  session.terminal.registerCommand(
    defineCommand("download", async (args, ctx) => {
      const [file] = args;
      if (!file) return fail("usage: download <file>");
      try {
        const content = await ctx.fs.readFile(ctx.fs.resolvePath(ctx.cwd, file));
        downloadFile(file.split("/").at(-1) ?? file, content, "text/plain");
      } catch {
        return fail(`download: ${file}: No such file`);
      }
      return { stdout: "", stderr: "", exitCode: 0 };
    }),
  );
}

export function TerminalPanel({
  session,
  open,
  setOpen,
}: {
  session: RobotSession;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  useSession(session);
  const [notice, setNotice] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  /** The files a reset deletes, while the dialog asks about it. */
  const [doomed, setDoomed] = useState<string[]>([]);
  const [resetting, setResetting] = useState(false);
  const { mission, editor } = session;

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  async function upload(files: File[]) {
    if (files.length === 0) return;
    const problem = await session.upload(files);
    const names = files.map((file) => file.name).join(", ");
    setNotice(problem ?? `Uploaded: ${names}`);
  }

  async function askReset() {
    setDoomed(await session.newFiles());
    setResetting(true);
  }

  async function downloadAll() {
    const files = {
      [MISSION_FILE]: (await session.disk.read(MISSION_FILE)) ?? "",
      ...(await session.disk.files()),
    };
    const zip = zipSync(
      Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])),
    );
    downloadFile("robot-files.zip", new Uint8Array(zip), "application/zip");
  }

  return (
    <FoldingPanel
      title="Terminal"
      side="left"
      open={open}
      setOpen={setOpen}
      info={
        // A narrow panel has no room for it beside all three buttons.
        <span className={mission ? undefined : "@max-xl:hidden"}>
          <Meter
            value={session.disk.used / DISK_BYTES}
            label={`${Math.ceil(session.disk.used / 1000)} of ${DISK_BYTES / 1000} KB`}
          />
        </span>
      }
      actions={
        <>
          {mission ? null : (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={session.busy}
                onClick={() => void askReset()}
              >
                Reset
              </Button>
              <Button variant="outline" size="sm" onClick={() => picker.current?.click()}>
                Upload
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={() => void downloadAll()}>
            Download
          </Button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              void upload([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
        </>
      }
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping files is a shortcut for the Upload button. */}
      <div
        className="relative flex min-h-0 flex-1 flex-col bg-slate-900 text-slate-200"
        onDragOver={(event) => {
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDropping(false);
          void upload([...event.dataTransfer.files]);
        }}
      >
        <TerminalScreen session={session} hidden={editor !== null} />
        {editor ? <VimEditor key={editor.path} editor={editor} /> : null}
        {dropping ? (
          <p className="pointer-events-none absolute inset-2 grid place-items-center rounded-lg border-2 border-dashed border-slate-400 bg-slate-900/90 text-sm">
            Drop files here to put them on the robot
          </p>
        ) : null}
        <p
          role="status"
          hidden={editor !== null}
          className="shrink-0 border-t border-white/10 px-4 py-2 text-xs text-slate-300"
        >
          {notice ??
            (mission
              ? "Files are read-only until the robot is back at the base."
              : session.terminalDrive
                ? `Running ${session.terminalDrive}. The output comes when the whole command is done.`
                : "help shows all commands. Ctrl+C stops a running one.")}
        </p>
      </div>
      <ConfirmDialog
        open={resetting && mission === null}
        onClose={() => setResetting(false)}
        title="Reset all files?"
        confirmLabel="Reset files"
        pendingLabel="Resetting"
        destructive
        onConfirm={async () => {
          const problem = await session.resetFiles();
          if (problem) return { ok: false, message: problem };
          setNotice("All files are back in their original state.");
          return { ok: true };
        }}
      >
        <p>
          All files on the robot go back to their original state. Everything you or the agent
          changed is lost.
        </p>
        {doomed.length > 0 ? (
          <>
            <p className="mt-2">These new files are deleted:</p>
            <ul className="mt-1 max-h-40 overflow-y-auto font-mono text-[13px] break-all">
              {doomed.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="mt-2">
          This can&apos;t be undone. To keep a copy, cancel and use Download first. The chat and the
          map stay as they are.
        </p>
      </ConfirmDialog>
    </FoldingPanel>
  );
}

function TerminalScreen({ session, hidden }: { session: RobotSession; hidden: boolean }) {
  const element = useRef<HTMLDivElement>(null);
  const terminal = useRef<WTerm | null>(null);

  useEffect(() => {
    const host = element.current;
    if (!host) return;
    let active = true;
    // The terminal takes over the element it gets and leaves it changed, so every
    // mount (React mounts twice in development) brings its own.
    const inner = document.createElement("div");
    inner.className =
      "absolute inset-0 rounded-none px-4 py-3 shadow-none [--term-bg:var(--color-slate-900)] [--term-color-1:#fca5a5] [--term-color-2:#86efac] [--term-cursor:#e2e8f0] [--term-fg:#e2e8f0] [--term-font-family:var(--font-geist-mono),ui-monospace,monospace]";
    host.append(inner);
    registerScreenCommands(session);
    const shell = new BashShell({
      cwd: HOME,
      prompt: PROMPT,
      greeting: `The goal of your mission is in ${MISSION_FILE}. Try: \x1b[1mcat ${MISSION_FILE}\x1b[0m`,
    });
    // BashShell drops keys while a command runs and takes one line at a time, so typing
    // ahead and pasted lines wait here.
    const waiting: string[] = [];
    let running = false;
    const feed = async () => {
      if (running) return;
      running = true;
      for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
        await shell.handleInput(next);
      }
      running = false;
    };
    const term = new WTerm(inner, {
      cursorBlink: true,
      onData: (data) => {
        if (session.editor) return;
        if (running && data === "\x03") {
          waiting.length = 0;
          void shell.handleInput(data);
          return;
        }
        waiting.push(...data.replace(/\r?\n/g, "\r").split(/(\r)/).filter(Boolean));
        void feed();
      },
    });
    terminal.current = term;
    void (async () => {
      await term.init();
      if (!active) return;
      await shell.attach((data) => {
        // `clear` also forgets the lines above, or the last ones stay in view.
        if (active) term.write(data.replaceAll("\x1b[2J", "\x1b[2J\x1b[3J"));
      });
      // BashShell always builds its own shell; ours has the robot's disk and commands.
      (shell as unknown as { _bash: Bash })._bash = new Proxy(session.terminal, {
        get: (bash, property) =>
          property === "exec" ? session.runInTerminal : Reflect.get(bash, property, bash),
      });
      term.focus();
    })();
    return () => {
      active = false;
      terminal.current = null;
      term.destroy();
      inner.remove();
    };
  }, [session]);

  useEffect(() => {
    if (!hidden) terminal.current?.focus();
  }, [hidden]);

  return (
    <div
      ref={element}
      className={hidden ? "invisible absolute inset-0" : "relative min-h-0 flex-1"}
    />
  );
}
