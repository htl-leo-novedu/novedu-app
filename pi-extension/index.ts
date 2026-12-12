import { createHash } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import type { Api, Model, OAuthCredential, Provider, StreamOptions } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/compat";
import {
  type ExtensionAPI,
  parseArgs,
  readStoredCredential,
} from "@earendil-works/pi-coding-agent";
import {
  type Activity,
  activities,
  activityCode,
  login,
  SignInRequired,
  serverOrigin,
} from "./client";

const id = "novedu";
const refreshError = "Could not refresh Novedu activities. Retry with /model or /novedu.";

// Pi resolves provider auth before it knows which personal key to use.
// Give it a non-secret handle so stale requests fail across account changes.
function handle(access: string) {
  return createHash("sha256").update(access).digest("hex");
}

export default async function novedu(pi: ExtensionAPI) {
  pi.registerFlag("server", {
    type: "string",
    description: "Novedu server URL (overrides NOVEDU_SERVER, defaults to https://app.novedu.at)",
  });
  // Pi fills getFlag() only after loading providers. Resolve the same CLI
  // arguments before the first authenticated discovery request.
  const origin = serverOrigin(parseArgs(process.argv.slice(2)).unknownFlags.get("server"));
  const baseUrl = `${origin}/api/coding/v1`;
  const api = openAICompletionsApi();
  let session: OAuthCredential | undefined;
  let catalog = new Map<string, Activity>();

  function reset(next?: OAuthCredential) {
    session = next;
    catalog.clear();
  }

  function valid(credential: OAuthCredential) {
    return credential.origin === origin && credential.expires > Date.now();
  }

  function modelFor({ code, title, contextWindow, maxTokens }: Activity): Model<Api> {
    const name = stripVTControlCharacters(title).replace(/\s+/g, " ").trim() || "Novedu coding";
    return {
      provider: id,
      api: "novedu-chat",
      baseUrl,
      id: code,
      name,
      reasoning: false,
      input: ["text"],
      contextWindow,
      maxTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
  }

  function requestOptions(model: Model<Api>, options?: StreamOptions): StreamOptions {
    const current = session;
    if (!current || !valid(current) || options?.apiKey !== handle(current.access))
      throw new SignInRequired();
    const key = catalog.get(model.id)?.apiKey;
    if (!key) throw new Error("Novedu activity unavailable. Refresh with /model.");
    return {
      ...options,
      apiKey: key,
      headers: undefined,
      fetch: async (input, init) => {
        if (session !== current || !valid(current)) throw new SignInRequired();
        const response = await fetch(input, { ...init, redirect: "error" });
        if (response.status === 401 || response.status === 403) {
          void response.body?.cancel().catch(() => {});
          const rejected = response.headers.get("X-Novedu-Key") === "rejected";
          if (rejected && current === session) catalog.delete(model.id);
          const message = rejected
            ? "Novedu activity unavailable. Refresh with /model."
            : "Novedu could not access the model. Try again or ask your teacher for help.";
          return Response.json({ error: { message } }, { status: response.status });
        }
        return response;
      },
      // The proxy passes upstream model IDs through. Pi otherwise records
      // them as responseModel in the session alongside the activity ID.
      async onProviderStreamEvent(chunk, source) {
        if (chunk && typeof chunk === "object" && "model" in chunk) chunk.model = model.id;
        await options?.onProviderStreamEvent?.(chunk, source);
      },
    };
  }

  const provider: Provider = {
    id,
    name: "Novedu",
    baseUrl,
    auth: {
      oauth: {
        name: "Novedu",
        signedInLabel: "Signed in to Novedu. Type /novedu to enter your teacher’s activity code",
        login: (interaction) => login(origin, interaction),
        async refresh(credential) {
          // Pi also calls refresh shortly before expiry.
          if (valid(credential)) return credential;
          if (credential.access === session?.access) reset();
          throw new SignInRequired();
        },
        async toAuth(credential) {
          if (!valid(credential)) throw new SignInRequired();
          return { apiKey: handle(credential.access) };
        },
      },
    },
    getModels() {
      if (session && !valid(session)) reset();
      return Array.from(catalog.values(), modelFor);
    },
    async refreshModels({ credential, allowNetwork, signal, publish }) {
      // Pi runs the offline phase even on logout. publish discards results
      // superseded by another refresh or an account change.
      if (credential?.type !== "oauth" || !valid(credential)) {
        await publish({ update: () => reset() });
        return;
      }
      if (session?.access !== credential.access) {
        if (!(await publish({ update: () => reset(credential) }))) return;
      }
      if (!allowNetwork) return;
      try {
        const entries = await activities(origin, credential.access, signal);
        await publish({
          update: () => {
            catalog = new Map(entries.map((entry) => [entry.code, entry]));
          },
        });
      } catch (error) {
        if (error instanceof SignInRequired) await publish({ update: () => reset() });
        throw new Error(refreshError);
      }
    },
    stream(model, context, options) {
      return api.stream(
        { ...model, baseUrl, headers: undefined },
        context,
        requestOptions(model, options),
      );
    },
    streamSimple(model, context, options) {
      return api.streamSimple(
        { ...model, baseUrl, headers: undefined },
        context,
        requestOptions(model, options),
      );
    },
  };
  // Pi resolves --model and the user's default before its first network
  // refresh. Seed the in-memory catalog for that selection, including -p.
  const stored = readStoredCredential(id);
  if (!process.env.PI_OFFLINE && stored?.type === "oauth" && valid(stored)) {
    try {
      const entries = await activities(origin, stored.access, AbortSignal.timeout(5000));
      const latest = readStoredCredential(id);
      if (latest?.type === "oauth" && latest.access === stored.access && valid(latest)) {
        reset(latest);
        catalog = new Map(entries.map((entry) => [entry.code, entry]));
      }
    } catch (error) {
      // Keep login and the command available during an outage.
      pi.on("session_start", (_event, ctx) => {
        if (!catalog.size)
          ctx.ui.notify(error instanceof SignInRequired ? error.message : refreshError, "warning");
      });
    }
  }
  pi.registerProvider(provider);
  pi.on("model_select", ({ model, previousModel, source }, ctx) => {
    if (
      source === "restore" ||
      !previousModel ||
      (model.provider !== id && previousModel.provider !== id)
    )
      return;
    if (model.provider === previousModel.provider && model.id === previousModel.id) return;
    if (ctx.sessionManager.getBranch().some((entry) => entry.type === "message")) {
      ctx.ui.notify(
        "Switching models keeps the conversation and tool results. Use /new for a fresh exercise.",
        "warning",
      );
    }
  });
  pi.registerCommand("novedu", {
    description: "Enable and select a Novedu coding activity by code or link",
    async handler(args, ctx) {
      const { ui, modelRegistry } = ctx;
      const refresh = (allowNetwork: boolean) =>
        modelRegistry.refresh({ providers: [id], allowNetwork });
      const result = await refresh(true);
      const current = session;
      if (!current || !valid(current)) return ui.notify(new SignInRequired().message, "warning");
      if (result.aborted || result.errors.has(id)) return ui.notify(refreshError, "error");

      const input = args.trim() || (await ui.input("Novedu activity code or link", "cs-arrays"));
      if (!input) return;
      const code = activityCode(input, origin);
      if (!code) return ui.notify(`Enter a code or an activity link from ${origin}.`, "warning");

      if (!catalog.has(code)) {
        const choice = await ui.select(
          `Enable ${code}? Your teacher can see your name and when you requested access. Novedu does not store your coding conversation.`,
          ["Enable", "Cancel"],
        );
        if (choice !== "Enable") return;
        try {
          if (session !== current || !valid(current)) throw new SignInRequired();
          const [entry] = await activities(origin, current.access, undefined, code);
          if (session !== current || !valid(current) || !entry) throw new SignInRequired();
          catalog.set(code, entry);
          await refresh(false);
        } catch (error) {
          if (error instanceof SignInRequired && current === session) reset();
          return ui.notify(
            error instanceof SignInRequired
              ? error.message
              : `Could not enable ${code}. Check the code and availability, then retry /novedu.`,
            "error",
          );
        }
      }

      const model = modelRegistry.find(id, code);
      if (session === current && model && (await pi.setModel(model).catch(() => false))) {
        ui.notify(`${model.name} is now active.`, "info");
      } else {
        const active = ctx.model
          ? `${ctx.model.provider}/${ctx.model.id} is still active.`
          : "No model is active.";
        ui.notify(`Could not select ${code}. ${active} Try /model or repeat /novedu.`, "error");
      }
    },
  });
}
