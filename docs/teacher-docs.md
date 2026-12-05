# Teacher docs: the guide corpus & its docs site

One folder, `teacher-docs/`, holds two coupled pieces. The **corpus**
(`teacher-docs/src/content/docs/`) is the teacher-facing guide as hand-maintained
Markdown. The **site** (the rest of the folder) is an Astro Starlight workspace that
renders it. Nothing in the Next.js app imports either, and the app does not serve
the guide: it is a separate public static site at **https://docs.novedu.at**.

To change a chapter, read its entry in `docs/teacher-docs-notes.md`, then edit it in
`teacher-docs/src/content/docs/`, by hand or via the `novedu-teacher-docs` skill.
Chapters are kept current by reasoning over the git diff of a code change, with
`teacher-docs/CHAPTERS.md` as the map from app area to chapter. `npm run docs:dev`
serves the guide at http://localhost:4321/.

## The corpus (`teacher-docs/src/content/docs/`)

The corpus is **human-owned** and the source of truth. It is edited directly, by
hand or by an agent running the skill, and reviewed by a human before it lands.
It is also **site-agnostic**: plain Markdown that would survive any renderer. The
site adapts to the corpus's conventions, never the reverse.

- `teacher-docs/CHAPTERS.md` is the chapter manifest and the information
  architecture authority; `teacher-docs/style.md` sets the voice.
- Per-chapter guardrails (each chapter's reader job and the facts that are easy to
  get wrong) live in `docs/teacher-docs-notes.md`.
- The maintenance rules (diff-driven patching, the frontmatter contract, the scope
  rule) live in the `novedu-teacher-docs` skill. `.claude` is a symlink to
  `.agents`, so the skill exists once on disk at
  `.agents/skills/novedu-teacher-docs/` and git tracks only that path.
- There is no glossary and no `[[term]]` marker syntax: technical terms are
  explained in place, in plain prose.

## The site (`teacher-docs/`)

Astro + Starlight + `starlight-theme-rapide`, the `@novedu/teacher-docs` npm
workspace next to `cli`. Root scripts: `docs:dev` / `docs:build` / `docs:preview`.

- **An empty or partial build must fail.** Starlight's `docsLoader()` yields an
  empty collection when the corpus is unreadable, and the site would still build
  green. So the `build` script ends with `teacher-docs/scripts/verify-dist.mjs`,
  which checks every chapter's page, its Markdown twin and its llms.txt entries
  against the corpus.
- **The origin is one seam.** `site` in `teacher-docs/astro.config.mjs` is
  hardcoded to `https://docs.novedu.at`, because the llms.txt table of contents
  needs absolute URLs. With `site` set, Starlight also emits a sitemap and
  canonical tags pointing there; neither can be switched off. The root README's
  "Changing the public domain" checklist lists every other place that names it.
- **Sections are declared once**, in `teacher-docs/src/lib/sections.ts`, mirroring
  `CHAPTERS.md`. The sidebar and the llms.txt table of contents both derive from it,
  and a corpus directory missing there fails the build.
- **URL slugs keep the numeric prefixes** (`/30-sharing-activities/01-creating-codes`)
  so they match `related:` slugs exactly. The site sits at the root of its origin
  (no Astro `base`), so internal links are plain `/<section>/<chapter>/` paths.
- **A dead `related:` slug fails the build**: the `MarkdownContent` override that
  renders the "Related chapters" cards throws on it. The primary check is the
  corpus-contract unit test (`teacher-docs/src/lib/corpus-contract.unit.test.ts`),
  which runs in `npm test`.

### llms.txt and the Markdown twins

For AI agents the site publishes three routes, built by `teacher-docs/src/lib/llms.ts`
and served from `teacher-docs/src/pages/`:

- `/llms.txt`: the table of contents. A preamble points agents at the
  `novedu-tutor-cli` skill chapter (`CLI_CHAPTER_ID`, build-verified), then one
  `- [Title](absolute .md URL): description` line per chapter, grouped by section.
- `/<section>/<chapter>.md`: each chapter's **Markdown twin**.
- `/llms-full.txt`: every chapter concatenated in reading order.

They are hand-rolled rather than plugin-driven. The corpus is plain Markdown with
no MDX or components, so the agent-facing output is the corpus **verbatim**, with no
HTML-to-Markdown round trip. `starlight-llms-txt` was rejected because its
`llms.txt` is only a list of bundle files; `@wave-rf/starlight-llm-tools`
peer-depends on `starlight-glossary`, which this site deliberately does not have.

Consequences:

- The only body transform is stripping a leading HTML comment. Twins therefore keep
  the source's straight quotes where the HTML pages show Starlight's smart quotes.
  That is intended: the twin is the text a teacher would edit.
- A chapter's frontmatter `title` and `description` become its link text and
  summary in the table of contents, which is why the chapter contract requires a
  `description`.

### Checks

- `npm test` runs the corpus-contract test. `npm run docs:build` adds schema
  validation (a contract violation fails with a zod error naming the file), the
  dead-slug failure, and `verify-dist.mjs`.
- **Each workspace gets its own leg in the root `typecheck` script**: every
  workspace is excluded from the root `tsc` program, so the site is checked by
  `astro check` (which also covers `.astro` files) next to `tsc` for the app and
  `tsc -p cli`. CI's `npm run typecheck` gates all three.
- Biome needs one override in `biome.json`, scoped to `teacher-docs/**/*.astro`:
  Biome parses only Astro frontmatter, so imports used only in the template would
  false-positive as unused. The narrow scope keeps the rules live for `.astro` files
  anywhere else.

## Hosting on docs.novedu.at

The guide is **public for everybody**, deliberately with no Entra sign-in in front of
it, and the Next.js app does not serve it.

- **Azure Static Web App `swa-novedu-docs`**, one version for both stages, with the
  custom domain `docs.novedu.at`. Resource, domain and the deploy identity's role
  are in `docs/azure-runtime-env.md`.
- **`teacher-docs/public/staticwebapp.config.json`** is the only host configuration
  (and `verify-dist.mjs` requires it in `dist/`). It sets the `.md` and `.txt` MIME
  types and serves `.md` with `Content-Disposition: inline`, because browsers would
  otherwise download the twins instead of showing them. Everything else is the
  host's default.
- **The app's `/docs` paths** permanently redirect to the same path on
  docs.novedu.at (`next.config.ts`, built from `TEACHER_GUIDE_URL` in
  `lib/teacher-guide.ts`, which the app's links use too).
- **Release = promotion.** `promote.yml` builds the guide from the commit of the
  image it promotes, so docs.novedu.at describes the app that app.novedu.at runs,
  and a rollback rolls the guide back too. Because the image version is the release
  unit, a guide-only change still needs an image of its own.
- **`cookie@2`**: npm cannot hoist every workspace dep to the root. A package whose
  root slot is taken by an incompatible version lands in the workspace's own
  `node_modules`. The site has exactly one such dep, `cookie@2`, shadowed at the
  root by express's `cookie@0.7.2` (via `@copilotkit/runtime`). It is declared in
  `teacher-docs/package.json` and pinned by the root `overrides`. Astro's static
  build resolves it from disk when it imports the prerender entry back out of
  `dist/`, so the docs build needs that workspace tree in place, which a plain
  `npm ci` provides.

### CI/CD

- `qa.yml` runs `npm run docs:build`. Docs-only PRs skip `qa.yml` (its `**.md`
  paths-ignore), so `.github/workflows/docs.yml`, a light **secret-free** gate, runs
  the site's unit tests, typecheck and build on `teacher-docs/**` changes.
- `docker-publish.yml` re-includes `teacher-docs/**` in its push paths, so a merged
  corpus change publishes a fresh image version for `promote.yml` to release. The
  image itself does not contain the guide.
- In `promote.yml`, the `docs-build` job runs `npm ci` and the Astro build
  (third-party code) and holds **no** `id-token`. Only the `promote` job obtains the
  prod OIDC identity; it builds nothing and uploads `dist/` with the Static Web
  App's deployment token, fetched at runtime and never stored in GitHub
  (`docs/ci-security.md`).
