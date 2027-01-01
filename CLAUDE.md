# CLAUDE.md

Guidance for Claude Code when working in this repository.

The rules this repository shares with Gunnar's other repositories — asking instead of guessing,
the pull request workflow and its reviews, branches, `/doc` and its chapters, secrets, Renovate,
issues, TDD and existing tests — come from the `conventions` plugin of
[conventions](https://github.com/guhilling/conventions/blob/main/plugins/conventions/rules.md),
which `.claude/settings.json` turns on, pinned to a tag. Its SessionStart hook puts them into
every session's context. This file holds what is particular to this repository, and wins where
the two differ. A cloud session on claude.ai/code does not load the plugin; there this
repository's own SessionStart hook, `.claude/hooks/cloud-session-rules.py`, prints the rules from
the same tag, and `doc/purpose.md` says what is still missing.

## About this project

This is `ai-assisted-todolist`, home of **TaskFest**: a browser-based task list app (Go backend on
AWS Lambda, React + TypeScript frontend, a React Native app, DynamoDB persistence). It is
primarily a **demo project** — its main purpose is to build up experience with AI-assisted
software development, not to ship production software. Favor clarity and
learning value in explanations and commits over maximal speed.

## About the developer

Gunnar Hilling. Experienced software developer, especially with Java and
Quarkus. Do not over-explain Java/Quarkus/backend fundamentals — assume that
knowledge. Frontend (React/TypeScript) and AI-assisted workflows are areas
where more context and explanation are welcome.

## Ask, don't guess

In this repository, stopping to ask applies especially to:

- Domain rules and business logic for the todo model (states, transitions,
  validation rules).
- Auth/OIDC provider behavior and configuration.

## Workflow

- The `main-branch` ruleset enforces that every change reaches `main` through a pull request,
  and rejects direct pushes. No approving review is required, so you can merge your own pull
  request once CI is green.
- **Green means every check, and that there are checks.** Right after a push GitHub may list none
  yet, which is not green. A failure that is expected, unrelated or about to be fixed is still red:
  merging anyway is Gunnar's call. So is a workflow that a pull request cannot run, one triggered by
  `main`, a release or by hand alone: say that it is untried, and let him decide.
- **No check moves off pull requests to save time**: make it faster or more reliable instead
  (`doc/testing/index.md`).
- **Claude merges Dependabot's security updates** once every check is green (#783). A red one is
  fixed or told to Gunnar.
- **The pull requests that get `/code-review high` also get one CodeRabbit review, requested by
  hand** once `/code-review high`'s fixes are pushed: a comment `@coderabbitai review` (`gh pr comment <n> --body "@coderabbitai review"`).
  `.coderabbit.yaml` keeps it from reviewing on its own, because a review on every push of every
  pull request, Renovate's included, is what used up Copilot's monthly quota before. What it looks
  for is in `.github/REVIEW.md`, alongside the CLAUDE.md files it reads. Its findings
  are gone through with Gunnar one by one, like any other review's, and need not hold up the merge.
- **DeepSeek and GPT-6 Luna read each pull request once**, through OpenRouter, and comment on it
  (`second-review.yml`; Gunnar, 2026-12-30). It is a hint, not a gate. How its findings are
  answered is in the shared rules.
- `/doc` is the source of truth because the README had already drifted into documenting
  endpoints and task states that no longer existed.
- **A change to the application's architecture changes the start page's diagrams with it**, in
  the same pull request (Gunnar, #701): *How the application fits together*
  (`doc/images/architecture-*.svg`), *How a change reaches main* (`workflow-*.svg`), or both,
  whichever the change touches. Both come from `doc/images/generate.py`, in colours from
  [the palette](https://github.com/guhilling/design/blob/main/palette/README.md) only, and a
  change to them is shown to Gunnar as rendered screenshots, light and dark, before the merge.
- **`doc/message-from-gunnar.md` is Gunnar's own page, written by him alone.** Claude never edits
  it: no typo, no rewrapping, no link a rename broke. Claude reads it and points out mistakes,
  English included, for Gunnar to fix. `.claude/settings.json` denies Claude's file edits on it:
  `Edit(/doc/message-from-gunnar.md)`, which covers Write and shell redirects too.
- **A link to a private resource is followed by the plain text ` (private)`**: a private
  repository, the GitHub project, a console such as App Store Connect, Play Console or the AWS
  console. The project is open source, and outsiders cannot open those. `doc/README.md` says why.
  *CI: Docs and consistency* checks the links to GitHub repositories by asking GitHub, and flags a
  marker on a public one; the consoles and the project are a list in
  `.github/scripts/check-private-links.py`, to be extended when a new one is first linked.
- **A decision is recorded in `doc/decisions/`** with a status line under its heading (date,
  issues, `Accepted`); one that is revised is marked `Superseded · by …`, keeps a short summary
  and gets a new section, rather than being edited in place. `doc/decisions/index.md` says how, and
  CI checks it.
- **The API contract is the source, and everything else is generated from it and drift-gated.**
  `doc/api/openapi.json` is edited by hand (#559); `doc/api/generate.py` checks it is valid
  OpenAPI 3.1 and derives `openapi.yaml` and the per-type JSON Schemas under `doc/api/schema/`;
  the frontend's wire types and response validators under `frontend/src/generated/` come from
  `npm run generate:api`; the Go backend's routes and wire types
  (`serverless/internal/api/api.gen.go`) come from `go generate ./...` in `serverless/`.
  *CI: API contract*, *CI: Website* and *CI: Go backend* each regenerate their part and fail on any
  difference, so none can go stale and nothing derived is hand-edited. A wire change starts at
  `openapi.json`.
- **No real email addresses** in code, fixtures or docs, only `example.com` and `example.org`
  (`.github/REVIEW.md` names the one exception).
- Code-level documentation is Go doc comments and TSDoc in the code itself, saying what a type
  is *for*. The conventions are in `serverless/CLAUDE.md`, `frontend/CLAUDE.md` and
  `mobile/CLAUDE.md`.
- Deployment artifacts live under `/deployment`, never at the repository root:
  `deployment/docker/` holds the Compose stacks and `deployment/aws-tofu/` the AWS
  infrastructure. The AWS code is **OpenTofu**, not Terraform — the binary is `tofu`,
  and `deployment/aws-tofu/README.md` says what that changes.
- **The two AWS environment roots are byte-identical apart from `terraform.tfvars`**, and
  `deployment/aws-tofu/check-environments-match.py` fails CI when they are not. Every
  resource belongs in `modules/environment/`; anything that must differ between `qa` and
  `prod` becomes a module variable. Never add a resource to an environment root.
- `deployment/aws-tofu/account/` is the exception, and is a root with resources in it: it holds
  what there is one of per AWS account, such as the GitHub OIDC provider. **Apply it before
  either environment** — they look the OIDC provider up by URL and cannot plan until it exists.
- **Every IAM role in the module carries `permissions_boundary = local.permissions_boundary`, and an
  action new to a role's policy goes into `account/boundary.tf` too.** Forgotten, it applies and is
  refused at run time; `deployment/aws-tofu/check-boundary.py` fails CI on it.
- **Container images come from `quay.io` or ECR Public, not from docker.io**, because of its pull
  limits, and are pinned by tag and digest. `doc/decisions/containers-and-local-stack.md` has the
  few exceptions.
- **A longer command for a container goes into a script** that its Dockerfile copies in, not into the
  Compose file: an inline healthcheck was once split into arguments and always passed. Not mounted,
  since the containers may run on another machine (#830).
- **Infrastructure is applied by a human, never by CI.** The deploy identities are OIDC roles
  scoped to redeploying the application. What can run `tofu apply` on an environment is the
  `taskfest-maintainer` role, which only Gunnar can assume, with MFA; nothing unattended can.
  `doc/decisions/deployment-and-aws.md` explains why. The plugin's `plan-only.py` hook refuses
  commands that would change infrastructure or its state, through `tofu` or through `infra`, Gunnar's
  private command around it.
- **Never hand-edit a version.** A release is a git tag (`v1.2.3`); the release build gives
  it to the Go backend (`TASKFEST_VERSION` in `serverless/build.sh`) and to the frontend build.
  `main` stays `1.0.0-SNAPSHOT` permanently, and the frontend's `package.json` version is unused
  because the package is never published. `doc/releasing.md` has the whole procedure.
- **A pre-release npm dependency is refused** by `npm run check:deps`
  (`frontend/scripts/check-no-prerelease-deps.mjs`), which *CI: Website* and *CI: Mobile app* run on
  every pull request. Do not move either into a release-only path — the point is to fail when the
  dependency is added.
- Renovate's configuration is `.github/renovate.json`, which extends the shared preset from
  [conventions](https://github.com/guhilling/conventions) and adds this repository's own
  rules to it. `main` requires no status checks because the `main-branch` ruleset names none.
  Renovate also moves the plugin's tag in `.claude/settings.json`.
- The project is licensed **Apache-2.0** (`LICENSE`, verbatim). There are
  deliberately no per-file license headers — see `doc/decisions/build-and-dependencies.md`.
- **The work happens in a macOS account of its own**, not in Gunnar's: the SandVault account
  `taskfest`, with a clone of its own. `doc/local-development/sandvault.md` says what is different
  there. The clone in Gunnar's account is for `infra` only.
- **No Podman machine on the Mac.** The containers run in a Linux VM, and `docker` and
  `docker compose` in the account reach them while the session runs. Never run `podman machine`:
  it would make a second one. Take the stack down when you no longer need it.

## Issues

- **The issue forms are account defaults** from the public
  [guhilling/.github](https://github.com/guhilling/.github) repository (`.github/ISSUE_TEMPLATE/`
  there), used by every repository of the account that has none of its own. Change them there.
  A local `.github/ISSUE_TEMPLATE/` turns every default off, `config.yml` included, so
  `docs-ci.yml` fails on one. GitHub drops a label that does not exist without a word, so `story`
  and `epic` must exist in each repository that takes the forms.
- The GitHub project that holds the priorities is the
  [TaskFest project](https://github.com/users/guhilling/projects/2) (private), number 2
  (`gh project item-add 2 --owner guhilling --url …`).
- **An issue labelled `won't finish` gets no priority**: it stays open for good, as Renovate's
  Dependency Dashboard (#22) does, and is no work to plan. Gunnar's issue views leave it out.
- **`needs: Gunnar` marks an issue whose next step is Gunnar's**: a decision, an answer, or
  something only he can do or provide. Claude adds it in the same step that leaves the issue
  waiting for him, with a comment or section saying exactly what is needed, and removes it as soon
  as he has answered and the next step is Claude's again. An issue waiting on someone else, or on
  another issue, does not get it. Gunnar's list:
  [open issues with the label](https://github.com/guhilling/ai-assisted-todolist/issues?q=is%3Aopen+label%3A%22needs%3A+Gunnar%22).
- **`watching` marks an issue whose work is done and merged, kept open only to see the fix hold**
  (Gunnar, #699): a flaky failure that has to stay away for a while, say. The pull request that
  leaves it so counts as finishing the issue and gets `/code-review high`, though it says
  `Part of`. Claude adds the label with a comment saying what is watched, and the date on a line
  of its own: `Watching until 2026-12-14`; the newest such line counts. The issue keeps its
  priority, so it stays in Gunnar's views, but is no work to pick: the next issue is the first one
  without the label. **Every session starts with the due ones**: the SessionStart hook
  `.claude/hooks/watching-issues.py` reads
  [open issues with the label](https://github.com/guhilling/ai-assisted-todolist/issues?q=is%3Aopen+label%3Awatching)
  and lists those whose date has come, so a date outlives the session that set it. Claude tells
  Gunnar, and once his request at hand is done, closes those that passed without the failure.
  Should it come back, during the watch or after, the issue is reopened if needed, the label goes
  and the work goes on. **An issue that can only go on from a date** gets it too (Gunnar, #558): a
  review that needs a month of the bill, say. On its date the label goes and the work goes on,
  rather than the issue being closed. A pull request never names such an issue after "close",
  "fix" or "resolve" in any form: GitHub closes it on the merge, as #719 did #558.

## Development methodology

- TDD holds for backend (`go test`), frontend (Vitest) and mobile work alike, and the code's own
  documentation that is part of each change is its Go doc comment or TSDoc.
- **DDD for planning.** When planning a feature or change, think in terms of
  the domain first: ubiquitous language, entities, value objects, aggregates,
  and bounded contexts, before jumping to REST endpoints, database schema, or
  UI components. Surface domain modeling questions to Gunnar rather than
  assuming an answer.
