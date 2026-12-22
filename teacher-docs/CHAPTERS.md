# Chapters (information architecture)

The chapter list **is** the IA. Module-spine reference corpus for now; a
jobs-to-be-done `recipes/` track can come later, seeded from real teacher questions.

This manifest is also the **map for keeping docs current**: given a code change, an
agent reads the git diff and uses the "Where to look" column to judge which chapters
a change plausibly affects, then patches those. That reasoning replaces any
per-chapter source list in the docs themselves.

## 00: Introduction
_What Novedu is. Concepts and pedagogy, no deep configuration detail._

| # | Chapter | Where to look (hints) |
| --- | --- | --- |
| 01 | What is Novedu | `README.md`, `activities/README.md`, `activities/tutors/README.md`, `docs/home.md` (achievements), `lib/achievements/catalog.ts` (the badges) |
| 02 | What is a shareable code | `docs/codes.md` (behavioral parts), `README.md` |
| 03 | Tutors overview | `activities/tutors/README.md` |
| 04 | Quizzes overview | `activities/quizzes/README.md` |
| 05 | Writing overview | `activities/writings/README.md` |
| 06 | Coding overview | `activities/coding/README.md` |
| 07 | DEV and PROD: the two environments | `docs/azure-runtime-env.md` (stages, data in the dev stage), `cli/src/server-url.ts` + `cli/README.md` (server selection) |
| 08 | Youth protection | `docs/youth-protection.md` (behaviour only), `youth-protection/rules.yaml` (the rules and notices), `youth-protection/REPORT.md` (how well the rules judge) |

## 10: YAML for teachers
_Enough YAML, tooling, and validation to author activities confidently._

| # | Chapter | Where to look (hints) |
| --- | --- | --- |
| 01 | The idea behind YAML | `activities/README.md`, module `README.md`s |
| 02 | YAML 101 | `activities/examples/**`, `activities/tutors/README.md` |
| 03 | JSON schemas in your editor | `activities/**/README.md` (modeline), the schema files, `https://github.com/redhat-developer/vscode-yaml` |
| 04 | Validating with the CLI | `cli/README.md`, `.agents/skills/novedu-tutor-cli/SKILL.md` |
| 05 | See the exact prompt | `cli/README.md` (`prompts`), the "See the exact prompt" section of each module `README.md` under `activities/`, `.agents/skills/novedu-tutor-cli/SKILL.md` |
| 06 | Testing how a quiz grades | `activities/evals/README.md`, the "Testing the grading itself" section of `activities/quizzes/README.md`, `cli/README.md` (`eval`), `docs/cli-eval.md` (behavior only), `cli/src/commands/eval.ts` + `cli/src/eval-run.ts` + `cli/src/report-md.ts` (the run and its report), `lib/quiz-feedback-judge.ts` (the feedback judge), `.agents/skills/novedu-tutor-cli/SKILL.md` |
| 07 | Testing how a tutor answers | the "Tutor evals" section of `activities/evals/README.md`, `activities/tutors/README.md` (tools), `cli/README.md` (`eval`), `docs/cli-eval.md` (behavior only), `cli/src/commands/eval.ts` + `cli/src/eval-run.ts` + `cli/src/report-md.ts` (the run and its report), `lib/tutor-judge.ts` (the judge), `.agents/skills/novedu-tutor-cli/SKILL.md`, `activities/examples/sorting-algorithms/**` |

## 20: Building activities
_What makes each activity, field by field, the YAML reference backbone._

| # | Chapter | Where to look (hints) |
| --- | --- | --- |
| 01 | Publishing your YAML (GitHub or upload) | `docs/files.md` (rules), `app/files/**` (list, upload form, editor and the question preview as teachers see them), `lib/file-name.ts` (the kinds), `lib/file-service.ts` + `lib/file-validators.ts` (what is accepted), `cli/README.md` (`files`), `activities/README.md` |
| 02 | Available AI models | `docs/ai-models.md` (teacher-visible parts), `lib/llm/provider.ts` (the reasoning levels), `activities/README.md` |
| 03 | Building a tutor | `activities/tutors/README.md`, `activities/examples/**`, `app/_tutor/board/board-frame.tsx` + `app/_tutor/board/sheet.ts` + `lib/board/calls.ts` (what students see on the board), `lib/tutor-tools/catalog.ts` (what the model is told about tools) |
| 04 | Building a quiz | `activities/quizzes/README.md`, `activities/examples/**`, `app/_quiz/**` (listening and reading material as students see it), `app/files/preview/**` (creating the audio), `docs/files.md` (*Quiz audio*) |
| 05 | Building a writing activity | `activities/writings/README.md`, `activities/examples/**` |
| 06 | Building a coding activity | `activities/coding/README.md`, `activities/examples/**` |
| 07 | Reusable fragments | `activities/tutors/README.md` (fragment sections), `activities/fragments/README.md`, module `README.md`s (fragment sections), `activities/examples/shared/**` |
| 08 | Hosting images | `docs/images.md` (rules), `app/images/**` (list, upload form, viewer as teachers see them), `lib/image-service.ts` (size and credit limits), `components/content-image.tsx` + `components/image-lightbox.tsx` (what students see), `cli/README.md` (`images`), the image sections of module `README.md`s |

## 30: Sharing activities
_Turning an activity into a code and handing it to a class._

| # | Chapter | Where to look (hints) |
| --- | --- | --- |
| 01 | Creating a shared code | `docs/codes.md` (rules), `app/codes/code-form.tsx` + `app/codes/**` (the form and list as teachers see them), `cli/README.md` (`codes create`, `codes generate-audio`) |
| 02 | Viewing code usage | `docs/dashboard.md` (behavior), `app/usage/**` (panels, labels, cost cards), `docs/codes.md`, `app/codes/[code]/**` (the stats page) |
| 03 | Time-limiting a code | `docs/codes.md` (window), `app/code-error.tsx` (what students see outside it), `cli/README.md` (`--start`/`--end`) |
| 04 | Anonymous vs. per-user | `docs/codes.md` (anonymity), `docs/writing.md` (writing default), `docs/home.md` (saved quiz results), `app/[code]/_quiz/save-result.tsx` (the Finish-page wording) |
| 05 | Deleting a code | `docs/codes.md`, `lib/code-stats-store.ts` (`deleteCodesAndData`: what a delete removes), `docs/usage-metering.md` (token usage outlives its code) |
| 06 | Connecting a coding activity to an outside tool | `docs/coding.md` (rules), `app/[code]/_coding/coding-connection.tsx` + `lib/coding-connection.ts` (the Pi steps and the settings for other tools), `app/[code]/render-coding.tsx` (the notice), `app/[code]/_coding/coding-detail.tsx` + `app/[code]/_coding/mint-key-button.tsx` (the teacher's keys), `lib/coding-key-store.ts` (stable key, no revocation), `activities/coding/README.md` |
| 07 | Student reports | `docs/reports.md` (behavior), `app/reports/**` (the inbox), `components/report-form.tsx` (the form), `components/report-button.tsx` + `components/problem-button.tsx` (the notices and wording), `lib/report-types.ts` (reactions, durations, limits), `docs/codes.md` (anonymity) |
| 08 | Many activities at once: the activity registry | `docs/registry.md` (format + sync semantics), `lib/registry-schema.ts` (the fields), `cli/src/sync.ts` + `cli/src/commands/codes.ts` (the sync report and lock file), `cli/README.md` (`codes sync`, `codes generate-audio`) |
| 09 | Your start page | `docs/home.md` (the *Teacher dashboard* section), `app/_home/**` (what the page shows), `lib/achievements/teacher.ts` + `lib/achievements/catalog.ts` (counters, thresholds, teacher badges) |
| 10 | Exporting a code's conversations | `docs/api.md` (the conversation export route), `docs/codes.md` (*Stats, transcripts & export*), `cli/README.md` (`codes export`) |
| 11 | Handing in quiz results to Moodle | `docs/moodle.md` (behavior: the switch, picker, account link, Finish-page box, stored data), `app/lti/done/page.tsx` + `lib/moodle-launch.ts` (the messages), `app/[code]/_quiz/hand-in.tsx` + `lib/moodle-score.ts` (the hand-in and score), `docs/codes.md` (the Moodle switch), `docs/registry.md` (`moodle`), `cli/README.md` (`codes create --moodle`) |

## 40: Working with AI agents
_Using AI assistants to prepare activities, work with a class, and review conversations._

| # | Chapter | Where to look (hints) |
| --- | --- | --- |
| 01 | The CLI and its AI skill | `cli/README.md` (intro), `.agents/skills/novedu-tutor-cli/SKILL.md`, `https://github.com/vercel-labs/skills#readme` |
| 01a | Using Pi for a coding lesson | `pi-extension/`, `app/device/`, `docs/coding.md` (attribution and access) |
| 02 | The guide for AI agents (llms.txt) | `docs/teacher-docs.md` (*llms.txt and the Markdown twins*), `teacher-docs/README.md`, `https://llmstxt.org` |
| 03 | Learning from real conversations | `cli/README.md` (`codes export`), `.agents/skills/novedu-tutor-cli/SKILL.md` (the improve-from-conversations job), `docs/codes.md` |

## 50: Develop and evaluate
_Running Novedu yourself: a local Novedu for evaluators, a development setup for contributors, and server setups for the people who run a school's Novedu. Written for a technical reader, so commands, settings, and file names are in scope here (see `docs/teacher-docs-notes.md`)._

| # | Chapter | Where to look (hints) |
| --- | --- | --- |
| 01 | Trying Novedu locally | `compose.yaml`, `README.md` ("Try Novedu locally"), `docs/auth.md` ("Demo mode"), `docs/testing.md` ("Fake LLM"), `fake-llm/**`, `lib/llm/presets.ts`, `https://openrouter.ai/docs` |
| 02 | Local development | `README.md` (prerequisites, "Demo login and the `:demo` image", scripts), `docs/testing.md` (scripts, "Demo login `@demo`", CI), `.github/workflows/qa.yml` (what CI runs), `playwright.config.ts` |
| 03 | Azure AI models with a hard budget | `docs/azure-runtime-env.md` (*OpenRouter*: the workspace, BYOK, guardrail, budget, per-stage keys), `docs/ai-models.md` (OpenRouter provider, the allowlist paragraph), `lib/llm/upstream-error.ts` (the messages teachers see), `lib/health.ts` (the OpenRouter probe), `lib/llm/presets.ts`, `https://openrouter.ai/docs/guides/overview/auth/byok`, `https://openrouter.ai/docs/guides/features/guardrails`, `https://openrouter.ai/docs/guides/best-practices/spend-controls`, `https://openrouter.ai/docs/guides/features/in-region-routing`, `https://openrouter.ai/data-processing-agreement` |
| 04 | Connecting Novedu to Moodle | `docs/moodle.md` (connection, key, the four settings, the public routes, pasted key), `docs/azure-runtime-env.md` (the settings on a stage), the Settings page's *Moodle connection* section, `.agents/skills/novedu-moodle-test/SKILL.md` (how the form was filled in a real run) |

> Scope reminder for every chapter: the "Where to look" entries are engineer
> references. Document only teacher-facing behavior, not how the app works inside
> (see the skill's `references/scope.md`). Per-chapter guardrails — each chapter's
> reader and the facts that are easy to get wrong — live in
> `docs/teacher-docs-notes.md`; read the chapter's entry before editing it.
