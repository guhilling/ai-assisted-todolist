# Purpose

## What this is

A todo list, on the web and as an app for iOS and Android. A signed-in user keeps a small
board of tasks, each with a description, a due date, perhaps a time of day, an importance and a
workflow state, and files attached to it. The website and the apps show the same board; the apps also remind on the
day a task is due, keep the board readable offline, and turn what another app shares into a
task. Tasks are private to their owner. That is the whole product.

## Why it exists

The todo list is not the point. This repository exists to build up practical experience
with **AI-assisted software development** — what works, what does not, and which
conventions make a codebase pleasant for a human and a model to work in together.

That goal shapes several things that would otherwise look like over-engineering for an
application this small:

- **The domain is deliberately modest** so that attention goes to the process rather than
  to domain complexity. There is no sharing between users, no recurrence, and no reminder
  beyond the apps' one on the due day.
- **The stack is deliberately current** — Go on AWS Lambda, React 19, TypeScript 7, and Expo
  for the apps — because working near the edge is where the friction, and therefore the
  learning, is. Renovate keeps it there.
- **Clarity beats speed.** Explanations and commit messages are expected to say *why*, not
  just *what*. A change that works but leaves nobody wiser has missed the point.

## Working conventions

These follow from the goal. Those this repository shares with Gunnar's other repositories are
stated in full in the
[shared rules](https://github.com/guhilling/conventions/blob/main/plugins/conventions/rules.md)
of the `conventions` Claude Code plugin from the conventions repository, and the rest in the
`CLAUDE.md` files at the repository root and in `serverless/`, `frontend/` and `mobile/`:

- **Ask, don't guess.** An underspecified requirement is surfaced, not silently resolved
  with a plausible default. A wrong guess that compiles is the expensive failure mode.
- **Test-driven implementation.** A failing test first, then the minimal code to pass it.
  This holds on both sides of the stack.
- **Domain-driven planning.** Features are thought about in domain terms — language,
  entities, aggregates — before endpoints, tables or components.
- **Automate every check that can be automated.** Tests, coverage, linting, style, the
  browser end-to-end run and the apps' runs on an emulator and a simulator all execute in
  GitHub Actions. A convention that only lives in a
  document is one nobody will enforce at three in the afternoon.
- **Documentation is part of the change**, not a follow-up: Javadoc and TSDoc saying what
  a type is *for*, and this folder for anything larger than a single type.

`.claude/settings.json` turns the plugin on, pinned to a tag of conventions that Renovate
moves. Its SessionStart hook puts the shared rules into the context of every local session; its
`plan-only.py` hook refuses `tofu` commands that would change infrastructure, and asks first
before `env.sh up`, `down` or `account`. The documentation site shows the same `rules.md`, at
the same tag, as *Shared rules* next to the `CLAUDE.md` files (#471): `build-site.py` fetches
it while building, so a reader's browser makes no request to GitHub, and a Renovate bump of the
pin is all it takes to change the page.

**A cloud session on claude.ai/code does not get the plugin.** Claude Code does not install
the plugins a repository declares in a cloud session, because adding a repository's marketplace
waits for the workspace trust dialog, and a cloud session never shows one
([what carries over to a cloud session](https://code.claude.com/docs/en/cloud-environments#what-carries-over-from-your-setup)).
The hooks in `.claude/settings.json` do run there, so this repository has one of its own for it:
`.claude/hooks/cloud-session-rules.py` runs only when `CLAUDE_CODE_REMOTE` is `true`, fetches
`rules.md` at the tag the settings file pins, and prints it into the session's context. The
tag is read from that file, so Renovate's pin stays the only one. If the fetch fails, the
session gets a warning instead of the rules. A cloud session still has no `plan-only.py` hook;
the deploy roles cannot apply infrastructure, so what is lost there is the hook, not the
guarantee. This is what Claude Code's documentation says (#458); it has not been tried in a
cloud session.

**A second hook of its own keeps the dates of the issues labelled `watching`** (#558).
`.claude/hooks/watching-issues.py` runs at the start of every local session, a resumed one too,
reads the open issues with that label with the GitHub CLI, and tells the session which are due,
from the `Watching until 2026-12-14` line on each. A timer set in a session dies with it; the date
on the issue does not. CLAUDE.md's *Issues* says what the label means and what is done when one is
due. Where there is no GitHub CLI, it says nothing; where the CLI fails, one line of warning.

## What is deliberately absent

No user registration, no password handling, no roles or permissions beyond ownership, and no
multi-tenancy. It runs on AWS, in a `qa` and a `prod` environment
([deployment](deployment/index.md)). The apps reach testers through TestFlight and Play's
internal testing, and the Android app is public on Google Play too
([distribution](mobile/distribution.md)); the App Store is still to come.
