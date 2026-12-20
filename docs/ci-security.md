# CI / GitHub Actions security

How CI keeps secrets away from untrusted pull requests. Read it before touching
`.github/workflows/`, adding a secret to a workflow, or wiring real infrastructure
(Azure Postgres, an LLM provider, Azure Files) into CI.

These must hold:

- Workflows that run PR code (`qa.yml`, `docs.yml`) are **secret-free**: no
  `secrets.*`, no real credential, `env:` holds dummies only (The threat; The
  workflows).
- **No `pull_request_target`**, ever (GitHub's protections).
- Tests against real Azure Postgres, Azure Files or a real model run only on a
  trusted trigger, never on fork PR code (Real infrastructure).
- **No stored Azure credential.** Deploys authenticate by OIDC; never widen a
  federated subject or loosen the `production` environment's `main`-only branches
  (Azure deploys).
- No job that can obtain the production Azure identity runs `npm ci` or a build
  (The workflows).
- `permissions:` stay least-privilege, scoped to the job that needs more.
- No new CI job or step is added; CI is slow (`docs/testing.md`, "CI").

## The threat

Anyone can fork this repository and open a pull request, and a PR can change any
file CI executes: a test, a build step, a script. PR code is untrusted code running
on our runners. A secret in the environment of a job that runs PR code can be
exfiltrated by that PR.

So: **the workflows that run untrusted PR code have no secrets, and the workflows
that have secrets do not run untrusted PR code.**

## The workflows

| Workflow | Trigger | Runs PR code? | Credentials |
| --- | --- | --- | --- |
| `qa.yml` | `pull_request` to `main`, `workflow_call` | Yes | None |
| `docs.yml` | `pull_request` to `main` touching `teacher-docs/**` | Yes | None |
| `docker-publish.yml` | `push` to `main`, `workflow_dispatch` | No | `GITHUB_TOKEN` + OIDC, nothing stored |
| `promote.yml` | `workflow_dispatch`; job `promote` in environment `production` | No | OIDC, nothing stored |
| `publish-cli.yml` | push of a `cli-v*` tag | No | npm trusted publishing (OIDC), nothing stored (`docs/cli-publish.md`) |
| `publish-pi.yml` | push of a `pi-v*` tag | No | Separate npm publisher for `@novedu/pi` (`docs/pi-publish.md`) |

**`qa.yml`** is secret-free by construction: it references no `secrets.*`, sets
`permissions: contents: read`, and its `env:` holds only test dummies (the
workflow's header comment says why each is needed). Nothing real is there to
steal:

- The `e2e` and `e2e-demo` jobs run a throwaway `postgres:18` service container
  whose password is a non-secret literal, reached by password auth and discarded
  with the runner. The demo personas' password is a public constant too.
  `e2e-demo` blanks the workflow's Entra placeholders, because a demo build refuses
  any Entra setting (`docs/auth.md`, "Demo mode").
- The `prod-build` job builds the images with `push: false` and never logs in to a
  registry. It only reads the layer cache (`cache-from`, no `cache-to`): fork PR
  tokens cannot write the Actions cache. It runs only on `pull_request`; on a
  `main` push, `docker-publish.yml` does the real build.

**`docs.yml`** follows the same rule: no secrets, no `env:`, `contents: read`.
`qa.yml` skips a PR whose changed files are all Markdown or under `docs/` or
`activities/`. `docs.yml` runs on every PR touching `teacher-docs/**`, so a
teacher-guide change (Markdown) is still gated. A PR touching only other Markdown,
`docs/**` or `activities/**` runs no workflow.

**`docker-publish.yml`** pushes to GHCR with the run's `GITHUB_TOKEN`; no registry
credential is stored. Only its two publishing jobs get `packages: write`; the
called `qa.yml` gate stays read-only. A fork PR cannot produce a push to `main`, so
it never reaches the write token. A manual run needs repository write access and
may name any branch: it then publishes that branch's images under the same tags,
`:latest`, `:demo` and `:fake-llm` included (which `compose.yaml` users pull),
while `deploy-dev` still deploys only from `main`. Nothing deploys the demo or fake
LLM image: `promote.yml` rejects any suffixed version.

**`promote.yml`** runs no PR code: it deploys an image already in the Azure registry
(only `main` builds get there), and the teacher guide built from that image's
commit. Its `docs-build` job runs `npm ci` and the Astro build and holds
no `id-token`. Only the `promote` job can obtain the prod identity, and it builds
nothing, because install scripts and build code are third-party code. The Static
Web App's deployment token is fetched at runtime by that identity and masked; it
is never stored in GitHub.

## Azure deploys

No Azure credential exists in GitHub. `docker-publish.yml`'s `deploy-dev` and
`promote.yml`'s `promote` log in with a short-lived OIDC token that Azure exchanges
for access to a user-assigned identity, one per stage.

- `id-token: write` is granted per job to those two and the Pi publish job, and at
  workflow level in the single-job `publish-cli.yml`. A token is worthless without a
  matching federated subject on the other side.
- Each identity trusts one exact subject: dev only `main`, prod only the
  `production` environment (the subjects and roles are in
  `docs/azure-runtime-env.md`). The roles are minimal and stage-bound: prod can only
  pull, so a promotion can never introduce a new image. A
  fork PR runs under its own repository and a feature branch under its own ref, so
  neither produces a trusted subject and the exchange fails before any Azure call.
  The subjects carry the owner's and repository's numeric ids, so a repository that
  later takes over a freed name cannot match. `deploy-dev` also carries
  `if: github.ref == 'refs/heads/main'`.
- **The `production` environment is restricted to `main`** (deployment branches).
  That setting is what keeps the prod subject out of reach of every other ref, so
  it is part of the trust chain: do not loosen it. A required reviewer may be added
  on top.
- Client, tenant and subscription ids are plain `vars.*`, not secrets: without a
  trusted subject they authenticate nothing.
- Never store an Azure client secret or publish profile in GitHub.

## Real infrastructure

CI's `@live-db` tests run against the throwaway Postgres container, with the image
store in `e2e/.image-root` (wiped on every run) and LLM calls going to the fake LLM. All of these
are local and non-secret. `npm run test:e2e:ci` excludes `@live-llm`,
`@live-storage` and `@live-telemetry`, which need real infrastructure and run
locally (`docs/testing.md`).

A test against real Azure Postgres, an LLM provider, Azure Files or Application Insights may
run in CI only on a trusted trigger: a `push` to `main`, a `schedule`, or a
reviewer-gated GitHub Environment. Never on a fork `pull_request`.

## GitHub's protections

1. **Secrets are withheld from fork `pull_request` runs**, and their `GITHUB_TOKEN`
   is read-only. Even if `qa.yml` referenced a secret, a fork run would not get it.
   This is the backstop, not the defense.
2. **`pull_request_target` is banned.** It runs in the base repository's context
   with secrets, and becomes a secret leak the moment it checks out and runs PR
   code.
3. **Approval for external contributors.** The repository setting Actions → General
   → *Fork pull request workflows* is "Require approval for all external
   contributors": a maintainer must approve each outside contributor's run. This
   also guards the secret-free workflows against runner abuse such as mining. It is
   a GitHub setting, not in the repository; keep it on.
