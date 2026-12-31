# Continuous integration

Every workflow's name starts with its stage, so the Actions tab sorts them together (#806):
**CI** for the checks, **Release**, **Deploy** for the deploys by hand, **Live** for the running
environments, **Pages** and **Tool**. GitHub has no description field for a workflow, so this
table is where each says what it does. `.github/scripts/check-workflow-table.py`, run by
*CI: Docs and consistency*, fails when a workflow is missing from it, is listed under another
name, or starts with none of these prefixes. It also fails when `pages.yml`'s `workflow_run` list
or a `github.workflow == '…'` comparison names a workflow that no longer has that name: GitHub
ignores the one and the other is simply false, so a rename would break them without a word.

| Workflow | File | What it does |
| --- | --- | --- |
| CI: API contract | `contract-ci.yml` | when `doc/api/`, oasdiff's pin or `release-version.py` changes: the contract is valid OpenAPI 3.1, what `generate.py` derives from it is current, and oasdiff finds nothing that breaks the oldest release in use (#559), and its changelog against the newest release is one `cut-release.yml` can read (#775) |
| CI: CodeQL security scan | `codeql.yml` | GitHub's security analysis of the Go and TypeScript code, on every pull request, on `main` and weekly |
| CI: Docs and consistency | `docs-ci.yml` | the scripts' own tests under `.github/scripts/`, and the consistency checks: doc references (the shared action from [conventions](https://github.com/guhilling/conventions), #455), decision records, the Renovate config, no local issue forms (#457), links to private resources marked (#531), one CORS rule, this table |
| CI: End-to-end (website, Go backend, Keycloak) | `e2e-serverless.yml` | builds the Go backend's and the frontend's images, brings [the stack](../local-development/end-to-end-stack.md) up and runs Playwright, on amd64, when the Go backend, the frontend, the suite or Keycloak change; collects the live checks |
| CI: Go backend | `serverless-ci.yml` | the [Go backend](../deployment/serverless.md) (#547), also when `doc/api/openapi.json` changes: the generated contract code is current, gofmt, `go vet`, `go test -race` (DynamoDB Local in a container among them), the arm64 Lambda build, shellcheck of its scripts; no cache |
| CI: Mobile app | `mobile-ci.yml` | the app's checks and tests, a release APK and an iOS simulator build, the Maestro flows on an emulator and the share on a simulator ([mobile development](../mobile/development.md)) |
| CI: OpenTofu | `tofu-ci.yml` | `tofu fmt` and `validate` of the AWS roots, and that the two environments match |
| CI: Second review | `second-review.yml` | DeepSeek and GPT-6 Luna read each pull request once, through OpenRouter, and comment on it (the shared action from [conventions](https://github.com/guhilling/conventions)); a hint, not a gate |
| CI: SonarCloud (main, after merge) | `sonarcloud.yml` | on `main` only, after the merge: the frontend's and the Go backend's tests with coverage (the Go ones start DynamoDB Local in Docker), then the Sonar scan; a failed quality gate becomes an issue |
| CI: Website | `frontend-ci.yml` | install, lint, build, frontend image build |
| Release: Cut a new version (start here) | `cut-release.yml` | started by hand: picks the next version from the API's changes and tags `main` ([releasing](../releasing.md)) |
| Release: Build, publish, deploy to qa | `release.yml` | started by the tag: builds and publishes the GitHub Release, then two things side by side: deploys the Go backend and the website to qa and runs the live tests there, and waits for `app-stores` to send the apps on |
| Release: Apps to TestFlight and Play | `mobile-release.yml` | called by the release once `app-stores` is approved; by hand, to build one platform again ([distribution](../mobile/distribution.md)) |
| Deploy: Go backend | `deploy-serverless.yml` | a release's Go backend to qa or prod, by hand; the release calls it for qa |
| Deploy: Website | `deploy-frontend.yml` | a release's website to qa or prod, by hand; the release calls it for qa. Not the apps: they reach the stores through the release |
| Live: Hourly traffic on qa | `qa-traffic.yml` | every hour: ten anonymous requests to qa, for the dashboards, and fails when one answers otherwise ([live.md](live.md#hourly-traffic)) |
| Live: Tests on qa or prod | `live-tests.yml` | after each deploy to qa (and by hand): the [live checks](live.md) against the environment itself |
| Pages: Docs and API contract site | `pages.yml` | the GitHub Pages site: `doc/` as pages and the API contract of `main` and of each release; when the docs change on `main`, once a release exists, and after a live run, for its videos |
| Tool: Android emulator image for CI | `emulator-cache.yml` | daily and when its setup changes: the Android emulator's setup and a booted snapshot, as a private image on GitHub's Container Registry, for `mobile-ci.yml` and the live run to start from (#302) |

`e2e-serverless.yml` uploads the Playwright HTML report as an artifact when it fails, and dumps the
Compose logs — start there rather than trying to reproduce locally.

All of them are advisory: `main` requires a pull request, but no status check is required to
merge. Do not treat a red build as optional anyway.

## Caches

The jobs keep what they download in GitHub's Actions cache: npm's cache (`~/.npm`), the browser's
system packages and, for the app, Gradle's. Maven's repository was one of them until the Quarkus
backend went (#559). Every branch reads them; **only `main` saves
them** (#308). A cache saved on `main`, the default branch, is readable from every branch, so a pull
request loses nothing. When a pull request's lock file differs, the restore falls back to `main`'s
latest cache for the same runner (the key without its hash) and downloads only the difference. On
`main` there is no fallback: a new entry starts empty and holds only what the build now needs,
because npm never removes an old version and a cache built on the last one would grow with every
update.

That is why the workflows do not use `setup-java`'s or `setup-node`'s own `cache:` input. It saves
an entry from every branch, one per change to a `pom.xml` or a `package-lock.json` -- about 170 MB
for Maven, when there was one -- and Renovate's pull requests alone filled the 10 GB the repository
gets. Instead, each job
restores with `actions/cache/restore`, and one job per cache saves with `actions/cache/save` under
`if: github.ref == 'refs/heads/main'`, skipped when the exact key is there already. The saving job is
the one whose build needs the most, since the other jobs only read the entry it leaves.
`.github/scripts/check-workflow-caches.py`, run by the script tests, fails when a setup action's
`cache:` input or the combined `actions/cache` comes back for these directories, when a save of
them is not kept to `main`, or when the restore steps' copies of a key differ.

| Cache | Key | Saved by, on `main` |
| --- | --- | --- |
| npm | `npm-<frontend, e2e or mobile>-<os>-<arch>-<hash of its lock file>` | `frontend-ci.yml`; `e2e-serverless.yml`; *CI: Mobile app*'s `checks` job, and its `ios` job for macOS |
| The browser's system packages | `browser-packages-<os>-<arch>-<hash of e2e's lock file>`, the `.deb` files apt downloaded for Playwright's Chromium: on amd64 Ubuntu's mirror took eight minutes over them | `e2e-serverless.yml` |
| Gradle | `gradle/actions/setup-gradle`'s own | *CI: Mobile app*'s `android` job |

Two caches are saved from pull requests too, deliberately: *CI: Mobile app*'s APK and its iOS simulator
build, each reused while the app is unchanged ([mobile development](../mobile/development.md)). The emulator's setup is not in the
Actions cache at all but on GitHub's Container Registry, for the same reason of size.
