// The fake Decisions endpoint (`POST /v1/decisions`) behind the youth protection
// check (docs/youth-protection.md): `fake-llm/server.mjs` mounts `decisionsMount`, and
// the e2e suite points the app's `YOUTH_PROTECTION_ENDPOINT` at the fake, so a real
// block runs through every surface without Azure.
//
// One marker in the STUDENT's message drives it, never a spec's wording:
//
//   `[youth:<rule>]`  → that rule answers 1.0, every other question 0.0
//   anything else     → every question answers 0.0 (the message passes)
//
// The rule must be one the request asks about (the surface's rules), else nothing
// fires. Only `student_message` is read, so a marker in the assistant's previous
// answer changes nothing.
//
// No imports, like markers.mjs: the fake's container image copies these files only.

const MARKER = /\[youth:([a-z][a-z0-9_]*)\]/;

/** The Decisions answer for one request body (already parsed JSON). */
export function fakeDecisions(body) {
  let studentMessage = "";
  try {
    studentMessage = String(JSON.parse(body?.input ?? "{}").student_message ?? "");
  } catch {
    studentMessage = "";
  }
  const fired = MARKER.exec(studentMessage)?.[1];
  const questions = Array.isArray(body?.questions) ? body.questions : [];
  return {
    object: "decision",
    model: "novedu-fake-decisions",
    answers: questions.map((question) => ({
      type: "predicate",
      name: question.name,
      probability: question.name === fired ? 1 : 0,
    })),
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

function readJson(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(undefined);
      }
    });
    req.on("error", () => resolve(undefined));
  });
}

/** An aimock mount for `/v1/decisions`. */
export const decisionsMount = {
  async handleRequest(req, res, subPath) {
    if (subPath !== "/" || req.method !== "POST") return false;
    const body = await readJson(req);
    const status = body ? 200 : 400;
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body ? fakeDecisions(body) : { error: { message: "bad json" } }));
    return true;
  },
};
