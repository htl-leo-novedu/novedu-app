# Publishing Novedu for Pi

`@novedu/pi` has its own version, Git tag and npm trusted publisher. Compare
the files shipped by `npm pack --dry-run -w @novedu/pi` with the last successful
Pi release. Changes confined to the server, CLI or tests do not change the
installed package. Deploy any required server changes before releasing the client.

## Trust boundary

Only release reviewed commits on `main`. Restrict creation, modification and
deletion of `pi-v*` tags to release maintainers in GitHub rulesets. npm trusts
the workflow filename, so a tag pointing to a modified workflow could bypass
checks in the workflow itself.

Pi loads TypeScript directly. Keep dependency installation and execution of
the extension in QA (`e2e/pi-extension.spec.ts`). The OIDC job publishes the
inspected tarball with lifecycle scripts disabled. When adding a shipped file,
review the package manifest and the workflow's file allowlist together.

## One-time setup for a new package

npm requires a package record before it can trust a workflow. An npm maintainer
with permission to create public packages in the `@novedu` scope can publish a
**public release candidate** with the `next` tag. Use a temporary copy so the
stable version stays available for the provenance-bearing GitHub release.
Run from the root of a clean checkout of the reviewed release commit.

```bash
npm whoami
(
  set -eu
  tmp="$(mktemp -d)"
  archive="$(npm pack -w @novedu/pi --silent --ignore-scripts --pack-destination "$tmp")"
  tar -xzf "$tmp/$archive" -C "$tmp"
  cd "$tmp/package"
  npm version "$(node -p 'require("./package.json").version')-rc.0" --no-git-tag-version --ignore-scripts
  npm publish --dry-run --access public --tag next --ignore-scripts
  echo "Review the package in $PWD"
)
```

In the printed directory, verify the name, release candidate version and files,
then run `npm publish --access public --tag next --ignore-scripts`. Complete
the npm account challenge there. This is the only manual publication.

Once the package exists and the workflow is on `main`, connect them with
[npm trust](https://docs.npmjs.com/cli/commands/npm-trust/).

```bash
npm trust github @novedu/pi --repo htl-leo-novedu/novedu-app --file publish-pi.yml --allow-publish
```

Alternatively, enter the same values on npmjs.com under **@novedu/pi →
Settings → Trusted publishing → GitHub Actions**. Leave the environment blank,
allow direct `npm publish` and leave dist-tag management disabled. No GitHub
secret is needed. Keep `repository.url` aligned with the repo for provenance.

Complete the first successful workflow publish **within two days** of creating
the connection. If it expires, delete it and recreate it. After verification,
enable **Require two-factor authentication and disallow tokens**.
See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

## Stable releases

Set the next stable version in `pi-extension/package.json` and sync
`package-lock.json` before the PR merges. For the first release use the
unpublished stable version already in the manifest. From the clean, tested
release commit on `main`, run the following commands.

```bash
version="$(node -p 'require("./pi-extension/package.json").version')"
git tag "pi-v$version" HEAD
git push origin "refs/tags/pi-v$version"
```

Monitor `.github/workflows/publish-pi.yml`. Check the default install and
the exact release's provenance with `npm view @novedu/pi version` and
`npm view "@novedu/pi@$version" dist.attestations`. If a run fails, check
the registry before retrying. Never move a release tag or reuse a published
version. The `next` tag is independent of `latest` and can be removed by a
maintainer after the first stable release.
