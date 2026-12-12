---
name: novedu-publish
description: Prepare and publish Novedu releases. Use for production promotion and for independent releases of the Novedu CLI or Pi extension to npm.
---

Match the user's requested scope. For setup or dry runs, keep everything local. For a package-only release, skip app deployment. Push or publish only with the user's authorization.

## Before the release PR

**Prerequisite for release.** Run full QA including live e2e tests. For a change that touches many tests, also run `npm run test:unit` with the top-level `env:` of `.github/workflows/qa.yml` exported (e.g. CI sets `DATABASE_URL`), so a test that silently depends on the local environment fails before the push.

Prepare each selected package's version in its manifest before merging, and sync `package-lock.json`. Leave the other package's version alone. Follow the package's release instructions in the table below.

**Check whether the CLI must be republished** — but *not* by "are there changes under `./cli`". The CLI's `validate`, `prompts` and `eval` commands bundle app code (`lib/prompt-fragments`, the `*-validate` modules, `lib/tutors`, the prompt builders and eval schemas) into `dist/main.js` at build time, so the published `@novedu/cli` goes stale whenever those change, even with no `./cli` diff. Republish if the release touches any module the CLI imports (`grep -rhoE "@/lib/[^\"']+" cli/src`) or anything they import. If the user already decided, follow that; if borderline, ask.

**Check Pi independently.** Read `docs/pi-publish.md`. Compare the files listed by `npm pack --dry-run -w @novedu/pi` with the last successful `pi-v*` release. Server-only, test-only and CLI-only changes do not require a Pi release. Check `npm run test:unit -- pi-extension lib/api-auth.unit.test.ts` and the installed package and access tests in `e2e/pi-extension.spec.ts` and `e2e/pi-access.spec.ts`. For a first release, coordinate the one-time npm setup with the maintainer before pushing any Pi tag.

**Moodle hand-in:** CI tests it only against a fake platform. When the release changes the Moodle code (`lib/moodle-*`, `app/lti`, `app/api/lti`, the quiz Finish page or receipts in `submitAnswer`, sign-in or `proxy.ts`, the `jose` package), say so and offer a run of the `novedu-moodle-test` skill against a local Moodle; Rainer decides.

**Note:** the teacher guide (`teacher-docs/`) is not in the image — `promote.yml` builds it from the promoted image's commit and uploads it to https://docs.novedu.at, so no extra publish step exists for docs. A `teacher-docs/**` change still needs this whole flow to reach docs.novedu.at: `docker-publish.yml` builds an image for it by design (the image version is the release unit), and the promotion publishes the guide. Verify with `https://docs.novedu.at/version.txt` (the commit the guide was built from).

## Production promotion
1. Create a new branch with a fitting name
2. Commit changes to the branch
3. Create a PR based on the branch
4. Monitor the QA GH Action using `gh` CLI and wait for it to complete
5. If the QA run is successful, merge the PR
6. Monitor `docker-publish.yml` and ensure it completes successfully — the image build and the `deploy-dev` job, which deploys it to the dev stage (green = `https://dev.novedu.at/api/version` reports the new version).
7. Promote the same version to production (the prod stage, `app.novedu.at`): `gh workflow run promote.yml` (an empty `version` takes what dev runs) and monitor the run — green = `https://app.novedu.at/api/version` reports the new version. Promotion rebuilds no image (it builds only the teacher guide); rollback is the same workflow with an older version (`docs/azure-runtime-env.md`).

## npm releases

For each package selected above, tag the exact reviewed commit merged to `main` using that package's version. Wait for any required server changes to reach production before publishing Pi. Monitor the corresponding workflow to completion and verify both the default version and `dist.attestations` for the published version with `npm view`.

| Package | Manifest | Tag | Workflow | Instructions |
| --- | --- | --- | --- | --- |
| `@novedu/cli` | `cli/package.json` | `cli-v<version>` | `publish-cli.yml` | `docs/cli-publish.md` |
| `@novedu/pi` | `pi-extension/package.json` | `pi-v<version>` | `publish-pi.yml` | `docs/pi-publish.md` |
