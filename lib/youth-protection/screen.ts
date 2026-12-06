import type { TokenCredential } from "@azure/identity";
import { z } from "zod";
import { buildYouthProtectionCredential } from "@/lib/azure-credential";
import { emitEvent, recordError } from "@/lib/telemetry";
import { recordYouthProtectionCheck } from "@/lib/usage-store";
import { type YouthProtectionConfig, youthProtectionConfig } from "@/lib/youth-protection/config";
import { recordHit, type YouthProtectionHit } from "@/lib/youth-protection/hits-store";
import { loadRules } from "@/lib/youth-protection/load";
import {
  blockTexts,
  inputFor,
  judgedText,
  type Mode,
  questionsFor,
  type Rules,
  type Surface,
  type Verdict,
  verdict,
} from "@/lib/youth-protection/rules";

// The youth protection check (docs/youth-protection.md): `screen()` judges ONE new
// student message, with the assistant's previous answer as context, in ONE Decisions
// call, and applies thresholds, precedence, observe-only rules and refusal handling
// (lib/youth-protection/rules.ts). Every hook (the chat input processor, the quiz
// actions, the coding proxy) goes through it.
//
// It NEVER throws, and it FAILS OPEN: a timeout, an HTTP error, a rejected credential
// or a malformed answer lets the message through and is counted (content-free) for
// the Diagnostics page. A small in-memory breaker keeps an outage from adding the
// timeout to every student message:
//
// - a failure that will not go away by itself (a rejected credential or tenant,
//   401/403, a 404 or an unknown host: `breaksCheck`) skips every call for 5 minutes
//   and marks the check "broken" for the teachers' start-page warning until the next
//   success;
// - 3 transient failures in a row (timeout, network, 429, 5xx, any other bad answer)
//   skip every call for 1 minute.
//
// Skipped checks fail open and are counted like failures. One replica per stage
// (docs/azure-runtime-env.md), so process memory is the whole state; a restart
// resets it.
//
// The state lives on `globalThis`: instrumentation.ts (the boot probe) and the app's
// routes, actions and pages are bundled separately, so a module-level variable would
// exist once per bundle and the start page could miss what a route recorded.
//
// A message on which a rule fired is handed to the hits store (`recordHit`), the only
// place its text is kept; telemetry stays content-free. Every answered check with a
// code is metered (`recordUsage`): one check and its input tokens on the code's
// usage bucket (docs/usage-metering.md).
//
// SERVER-ONLY: handles an Azure credential.

const TIMEOUT_MS = 3_000;
const BROKEN_PAUSE_MS = 5 * 60_000;
const TRANSIENT_PAUSE_MS = 60_000;
const TRANSIENT_LIMIT = 3;
const SCOPE = "https://cognitiveservices.azure.com/.default";

export type FailureKind =
  | "timeout"
  | "network"
  | "auth"
  | "not_found"
  | "rate_limited"
  | "server_error"
  | "http_error"
  | "malformed"
  | "skipped";

export interface ScreenInput {
  /** The student's newest message, whole; the rules decide how much of it is judged. */
  text: string;
  /** The assistant's previous answer (the quiz question for a quiz answer). */
  previous?: string;
  surface: Surface;
  /** The activity's code, kept with a hit and metered with the check (never a user id). */
  code?: string;
}

export type ScreenResult =
  | { outcome: "off" }
  | { outcome: "empty" }
  | { outcome: "failed"; failure: FailureKind }
  | { outcome: "checked"; verdict: Verdict; ms: number };

/** The text to show instead of an answer, or null when the message may pass. */
export function blockMessageOf(result: ScreenResult): string | null {
  return result.outcome === "checked" && result.verdict.blocked ? result.verdict.message : null;
}

/** For the teachers' start-page warning: off (unconfigured), broken (credential rejected), on. */
export type YouthProtectionStatus = "off" | "broken" | "on";

export interface Screener {
  screen(input: ScreenInput): Promise<ScreenResult>;
  status(): YouthProtectionStatus;
  /** Every text a block notice can carry, to recognise one in later model input. */
  blockTexts(): ReadonlySet<string>;
  /** Acquires a token once (boot), so a rejected secret shows before the first message. */
  probe(): Promise<void>;
}

export interface ScreenerDeps {
  rules: Rules;
  config: YouthProtectionConfig;
  /** Absent for the off and loopback configurations. */
  credential?: TokenCredential;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  /** Keeps a message on which a rule fired (lib/youth-protection/hits-store.ts). */
  recordHit?: (hit: YouthProtectionHit) => Promise<void>;
  /** Meters one answered check (lib/usage-store.ts). */
  recordUsage?: (usage: { code: string; module: string; inputTokens: number }) => Promise<void>;
}

/** The usage module a surface's checks are metered under. */
const MODULE_OF: Record<Surface, string> = {
  tutor: "tutor",
  writing: "writing",
  quiz: "quiz",
  quiz_discussion: "quiz",
  coding: "coding",
};

const AnswersSchema = z.object({
  answers: z.array(
    z.object({ type: z.string(), name: z.string(), probability: z.number().optional() }),
  ),
  usage: z.object({ input_tokens: z.number().int().nonnegative() }).partial().optional(),
});

class Failure extends Error {
  constructor(readonly kind: FailureKind) {
    super(kind);
  }
}

/**
 * A token request that cannot succeed as configured: the identity platform answered
 * with an error (MSAL `ServerError`, for example a wrong secret or client id), or the
 * tenant's sign-in endpoints could not be resolved (`CredentialUnavailableError`, for
 * example a wrong tenant id). The latter also covers the sign-in host being
 * unreachable; then the check cannot work either, and the next success clears it.
 */
function credentialRejected(error: unknown): boolean {
  const err = error as { name?: unknown; cause?: { name?: unknown } } | undefined;
  return err?.name === "CredentialUnavailableError" || err?.cause?.name === "ServerError";
}

/**
 * A failure that will not go away by itself: the credential or tenant is rejected
 * (`auth`), or the endpoint, path or deployment does not exist (`not_found`: a 404,
 * or a host name that does not resolve). It marks the check broken, which teachers
 * see on their start page, and pauses calls for 5 minutes.
 */
function breaksCheck(kind: FailureKind): boolean {
  return kind === "auth" || kind === "not_found";
}

/** A fetch that failed because the endpoint's host name does not resolve. */
function hostNotFound(error: unknown): boolean {
  return (error as { cause?: { code?: unknown } } | undefined)?.cause?.code === "ENOTFOUND";
}

function failureForStatus(status: number): FailureKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "http_error";
}

/** Rejects with a timeout once `signal` aborts, whether or not `work` honours it. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Failure("timeout"));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export function createScreener(deps: ScreenerDeps): Screener {
  const { rules, config } = deps;
  // Resolved per call, so the global `fetch` is whatever the server installed by then.
  const doFetch: typeof fetch = (input, init) => (deps.fetch ?? fetch)(input, init);
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const texts = blockTexts(rules);
  const mode: Mode = config.kind === "on" ? (config.modeOverride ?? rules.mode) : rules.mode;
  const breaker = { openUntil: 0, transientInRow: 0, broken: false };

  function countFailure(kind: FailureKind, surface: Surface | "probe"): void {
    recordError(new Error(`youth protection check failed: ${kind}`), {
      "novedu.area": "youth-protection",
      "novedu.youth.surface": surface,
      "novedu.youth.failure": kind,
    });
    if (surface !== "probe") {
      emitEvent("youth_protection.check", {
        "novedu.youth.surface": surface,
        "novedu.youth.outcome": kind === "skipped" ? "skipped" : "failed",
        "novedu.youth.mode": mode,
      });
    }
  }

  function noteFailure(kind: FailureKind): void {
    if (breaksCheck(kind)) {
      breaker.broken = true;
      breaker.transientInRow = 0;
      breaker.openUntil = now() + BROKEN_PAUSE_MS;
      return;
    }
    breaker.transientInRow += 1;
    if (breaker.transientInRow >= TRANSIENT_LIMIT) {
      breaker.transientInRow = 0;
      breaker.openUntil = now() + TRANSIENT_PAUSE_MS;
    }
  }

  function noteSuccess(): void {
    breaker.broken = false;
    breaker.transientInRow = 0;
  }

  async function token(signal: AbortSignal): Promise<string | null> {
    if (!deps.credential) return null;
    try {
      const access = await untilAborted(
        deps.credential.getToken(SCOPE, { abortSignal: signal }),
        signal,
      );
      if (!access?.token) throw new Failure("auth");
      return access.token;
    } catch (error) {
      if (error instanceof Failure) throw error;
      if (signal.aborted) throw new Failure("timeout");
      throw new Failure(credentialRejected(error) ? "auth" : "network");
    }
  }

  async function call(input: ScreenInput, signal: AbortSignal) {
    if (config.kind !== "on") throw new Failure("http_error");
    const bearer = await token(signal);
    const questions = questionsFor(rules, input.surface);
    let response: Response;
    try {
      response = await doFetch(`${config.endpoint}/decisions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({
          model: config.deployment,
          input: inputFor(rules, input),
          questions,
        }),
        signal,
        cache: "no-store",
      });
    } catch (error) {
      if (signal.aborted) throw new Failure("timeout");
      throw new Failure(hostNotFound(error) ? "not_found" : "network");
    }
    // The body of an error answer is never read: it may echo the student's text.
    // Cancelling it frees the connection without reading it.
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Failure(failureForStatus(response.status));
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new Failure(signal.aborted ? "timeout" : "malformed");
    }
    const parsed = AnswersSchema.safeParse(json);
    if (!parsed.success) throw new Failure("malformed");
    const probabilities: Record<string, number> = {};
    const refusals: string[] = [];
    for (const answer of parsed.data.answers) {
      if (answer.type === "refusal") refusals.push(answer.name);
      else if (answer.type === "predicate" && answer.probability !== undefined) {
        probabilities[answer.name] = answer.probability;
      }
    }
    const unanswered = questions.some(
      (q) => probabilities[q.name] === undefined && !refusals.includes(q.name),
    );
    if (unanswered) throw new Failure("malformed");
    const result = verdict(rules, { probabilities, refusals }, input.surface, mode);
    keepHit(input, result, probabilities);
    meter(input, parsed.data.usage?.input_tokens ?? 0);
    return result;
  }

  /** Meters an answered check on its code's usage bucket, without waiting for it. */
  function meter(input: ScreenInput, inputTokens: number) {
    if (!deps.recordUsage || !input.code) return;
    void deps
      .recordUsage({ code: input.code, module: MODULE_OF[input.surface], inputTokens })
      .catch(() => undefined);
  }

  /** Hands a message on which a rule fired to the hits store, without waiting for it. */
  function keepHit(input: ScreenInput, result: Verdict, probabilities: Record<string, number>) {
    if (!deps.recordHit || result.fired.length === 0) return;
    const fired: Record<string, number | "refused"> = {};
    for (const id of result.fired) fired[id] = probabilities[id] ?? "refused";
    const judged = judgedText(rules, input);
    void deps
      .recordHit({
        ...(input.code ? { code: input.code } : {}),
        surface: input.surface,
        mode,
        outcome: result.blocked ? "block" : result.category ? "would_block" : "count",
        category: result.category,
        rules: fired,
        message: judged.message,
        ...(judged.previous !== undefined ? { previous: judged.previous } : {}),
      })
      .catch(() => undefined);
  }

  function countVerdict(surface: Surface, result: Verdict): void {
    const outcome = result.blocked ? "block" : result.category ? "observe" : "pass";
    emitEvent("youth_protection.check", {
      "novedu.youth.surface": surface,
      "novedu.youth.outcome": outcome,
      "novedu.youth.mode": mode,
      ...(result.category ? { "novedu.youth.category": result.category } : {}),
    });
    for (const id of result.fired) {
      const rule = rules.rules.find((r) => r.id === id);
      const counted = result.observed.includes(id);
      emitEvent("youth_protection.rule", {
        "novedu.youth.surface": surface,
        "novedu.youth.rule": id,
        "novedu.youth.category": rule?.category ?? "",
        "novedu.youth.effect": counted ? "count" : mode === "block" ? "block" : "would_block",
      });
    }
  }

  return {
    async screen(input) {
      try {
        if (config.kind !== "on") return { outcome: "off" };
        if (input.text.trim() === "") return { outcome: "empty" };
        if (now() < breaker.openUntil) {
          countFailure("skipped", input.surface);
          return { outcome: "failed", failure: "skipped" };
        }
        const started = now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const result = await call(input, controller.signal);
          noteSuccess();
          countVerdict(input.surface, result);
          return { outcome: "checked", verdict: result, ms: now() - started };
        } finally {
          clearTimeout(timer);
        }
      } catch (error) {
        const kind = error instanceof Failure ? error.kind : "malformed";
        noteFailure(kind);
        countFailure(kind, input.surface);
        return { outcome: "failed", failure: kind };
      }
    },

    status() {
      if (config.kind !== "on") return "off";
      return breaker.broken ? "broken" : "on";
    },

    blockTexts() {
      return texts;
    },

    async probe() {
      if (config.kind !== "on" || !deps.credential) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        await token(controller.signal);
      } catch (error) {
        const kind = error instanceof Failure ? error.kind : "network";
        // Only a rejected credential changes anything: a slow or unreachable token
        // endpoint at boot says nothing about the secret.
        if (kind === "auth") {
          noteFailure(kind);
          countFailure(kind, "probe");
        }
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// ---- the process's screener -------------------------------------------------------

const STATE = Symbol.for("novedu.youth-protection");
type Holder = { [STATE]?: Screener };

function buildDefault(): Screener {
  const config = youthProtectionConfig();
  return createScreener({
    rules: loadRules(),
    config,
    credential:
      config.kind === "on" && config.servicePrincipal
        ? buildYouthProtectionCredential(config.servicePrincipal)
        : undefined,
    recordHit,
    recordUsage: recordYouthProtectionCheck,
  });
}

/**
 * The process's screener, built on first use. Throws on a broken rules file or a
 * partial configuration: instrumentation.ts calls this at boot so that never happens
 * later.
 */
export function youthProtection(): Screener {
  const holder = globalThis as Holder;
  holder[STATE] ??= buildDefault();
  return holder[STATE];
}

/**
 * The process's screener, or null when it cannot be built. Unreachable after a
 * successful boot (instrumentation.ts builds it first); it keeps the hooks from
 * throwing in a process that skipped the boot.
 */
function screenerOrNull(): Screener | null {
  try {
    return youthProtection();
  } catch {
    return null;
  }
}

/** Screens one new student message. Never throws; fails open. */
export async function screen(input: ScreenInput): Promise<ScreenResult> {
  const screener = screenerOrNull();
  if (screener) return screener.screen(input);
  recordError(new Error("youth protection check failed: malformed"), {
    "novedu.area": "youth-protection",
    "novedu.youth.surface": input.surface,
    "novedu.youth.failure": "malformed",
  });
  return { outcome: "failed", failure: "malformed" };
}

/** Every block notice text; none when the screener cannot be built. Never throws. */
export function blockTextsOrNone(): ReadonlySet<string> {
  return screenerOrNull()?.blockTexts() ?? new Set();
}

/** The check's status for the start-page warning; "broken" when it cannot be built. Never throws. */
export function youthProtectionStatus(): YouthProtectionStatus {
  return screenerOrNull()?.status() ?? "broken";
}

/** For tests only: forget the process's screener. */
export function resetYouthProtectionForTests(): void {
  delete (globalThis as Holder)[STATE];
}
