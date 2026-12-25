"use client";

import { markdown } from "@codemirror/lang-markdown";
import { StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { getCM, Vim, type CodeMirror as VimEditorHandle, vim } from "@replit/codemirror-vim";
import CodeMirror, { EditorView, Prec, type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";
import type { OpenEditor } from "../session/session";

// CodeMirror with vim keys, opened by `vim <file>` in place of the terminal. The ex
// commands are global in the vim package, so they act on the one open editor.

interface Active {
  editor: OpenEditor;
  view: () => EditorView | undefined;
  saved: string;
  onSaved: () => void;
}
let active: Active | null = null;

function say(cm: VimEditorHandle, text: string, color = "#fca5a5") {
  const line = document.createElement("div");
  line.textContent = text;
  line.style.color = color;
  cm.openNotification(line, { bottom: true, duration: 6000 });
}

type ExParams = { argString?: string } | undefined;
const forced = (params: ExParams) => params?.argString?.trim().startsWith("!") ?? false;

async function write(cm: VimEditorHandle): Promise<boolean> {
  if (!active) return false;
  const { editor } = active;
  const text = active.view()?.state.doc.toString() ?? "";
  if (editor.readOnly) {
    say(cm, `E45: ${editor.path} is read-only`);
    return false;
  }
  // Like vim, a file ends with a line break; a script's last line needs it.
  const problem = await editor.save(text === "" || text.endsWith("\n") ? text : `${text}\n`);
  if (problem) {
    say(cm, problem);
    return false;
  }
  if (active) {
    active.saved = text;
    active.onSaved();
  }
  return true;
}

function quit(cm: VimEditorHandle, force: boolean) {
  if (!active) return;
  const changed = active.view()?.state.doc.toString() !== active.saved;
  if (changed && !force) {
    say(cm, "E37: No write since last change (:wq saves, :q! throws the changes away)");
    return;
  }
  active.editor.close();
}

let defined = false;
function defineCommands() {
  if (defined) return;
  defined = true;
  // Search with vim's own patterns, where a bracket is just a bracket.
  Vim.setOption("pcre", false);
  const save = async (cm: VimEditorHandle) => {
    if ((await write(cm)) && active) say(cm, `"${active.editor.path}" written`, "#86efac");
  };
  Vim.defineEx("write", "w", (cm: VimEditorHandle) => void save(cm));
  Vim.defineEx("quit", "q", (cm: VimEditorHandle, params: ExParams) => quit(cm, forced(params)));
  const saveAndQuit = async (cm: VimEditorHandle) => {
    if (await write(cm)) quit(cm, true);
  };
  Vim.defineEx("wq", "wq", (cm: VimEditorHandle) => void saveAndQuit(cm));
  Vim.defineEx("xit", "x", (cm: VimEditorHandle) => void saveAndQuit(cm));
}

const SURFACE = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", fontSize: "14px" },
  ".cm-gutters": { backgroundColor: "transparent" },
  ".cm-scroller": { fontFamily: "var(--font-geist-mono), ui-monospace, monospace" },
  ".cm-vim-panel": { padding: "4px 16px", backgroundColor: "#1e293b", fontSize: "13px" },
  ".cm-panels": { backgroundColor: "#1e293b", color: "#e2e8f0" },
});

export function VimEditor({ editor }: { editor: OpenEditor }) {
  const ref = useRef<ReactCodeMirrorRef>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    defineCommands();
    active = {
      editor,
      view: () => ref.current?.view,
      saved: editor.content,
      onSaved: () => setDirty(false),
    };
    return () => {
      active = null;
    };
  }, [editor]);

  const extensions = useMemo(
    () => [
      Prec.highest(vim({ status: true })),
      editor.path.endsWith(".md") ? markdown() : StreamLanguage.define(shell),
      EditorView.lineWrapping,
      Prec.highest(SURFACE),
    ],
    [editor.path],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="flex shrink-0 gap-2 bg-slate-800 px-4 py-1.5 font-mono text-xs">
        {editor.path}
        {editor.readOnly ? " [read-only]" : dirty ? " [+]" : ""}
      </p>
      <CodeMirror
        ref={ref}
        className="min-h-0 flex-1 overflow-hidden"
        height="100%"
        theme="dark"
        autoFocus
        value={editor.content}
        readOnly={editor.readOnly}
        onChange={(text) => setDirty(text !== active?.saved)}
        extensions={extensions}
        basicSetup={{ foldGutter: false, autocompletion: false, searchKeymap: false }}
        onCreateEditor={(view) => getCM(view)?.focus()}
      />
      <p className="shrink-0 border-t border-white/10 px-4 py-2 text-xs text-slate-300">
        {editor.readOnly ? (
          <>
            This file is read-only now. <Key>:q</Key> and <Key>Enter</Key> closes vim.
          </>
        ) : (
          <>
            <Key>i</Key> to type. <Key>Esc</Key> then <Key>:wq</Key> and <Key>Enter</Key> saves the
            file and closes vim. <Key>:q!</Key> closes it without saving.
          </>
        )}
      </p>
    </div>
  );
}

function Key({ children }: { children: string }) {
  return (
    <kbd className="rounded-sm border border-white/30 px-1.5 font-mono font-semibold text-white">
      {children}
    </kbd>
  );
}
