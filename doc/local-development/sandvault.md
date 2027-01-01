# In an account of its own

Gunnar and Claude work on TaskFest in a separate macOS account, `taskfest`, made with
[SandVault](https://sandvault.codeofhonor.com). Claude can then do what the account can, and not
what Gunnar can: his files, logins and keys are out of reach. The apps need Xcode and the Android
emulator, so the account is on the Mac; the containers run in a Linux VM. None of this is needed to
run the application: [the other pages](index.md) work on any machine.

| | In the account |
| --- | --- |
| **Backend, website, browser suite** | As described in the other pages |
| **Containers** | `docker` and `docker compose` as usual. They reach Podman in the VM, which starts with the first call |
| **Android emulator, iPhone simulator** | Run in the account |
| **Network** | HTTPS to a list of hosts only, through a filter on the Mac |
| **AWS** | None. `infra`, and with it every `apply`, stays in Gunnar's account |

What follows from that:

- **`DOCKER_HOST`, `HTTPS_PROXY` and `TESTCONTAINERS_RYUK_DISABLED` are set** and have to stay.
- **Folders cannot be mounted into a container**, because the VM does not see them. Copy files in with
  a Dockerfile, as the [end-to-end stack](end-to-end-stack.md) does.
- **Published ports open at `localhost`** on the Mac, so browser, emulator and simulator find them as
  always.
- **A host that is not on the list is refused** with `Not in ~/.config/sandbox-net/allowed`. Gunnar
  decides about additions. Programs that ignore `HTTPS_PROXY` reach no host outside the Mac at all.
- **The emulator has no DNS.** `run-on-emulator.sh` therefore puts `s3.localhost` into its hosts file.
- **`docker` only answers while the session runs.** It is passed on by the session, not by the
  account.
- **The iOS flow `share-link` stays in CI.** `share-photo` passes in the account, `share-link` does
  not: there, `xcrun simctl openurl` gives up after 10 seconds on every web address, `localhost`
  included, although Safari may still show the page later. The app's own addresses open at once. Why
  was not followed further (tried on 2027-01-01, iOS 27.2); besides, the flow opens `example.com`,
  which is not on the list.
