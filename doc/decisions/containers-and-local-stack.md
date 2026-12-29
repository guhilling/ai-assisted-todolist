# Containers and the local stack

## Compose files under `deployment/docker/`

*Accepted · 2026-09-30 · #94*

Revised in part on 2026-11-15 (#559): one stack is left there, the end-to-end one,
`docker-compose.e2e.serverless.yml`; the Quarkus backend's local stack, its end-to-end stack and
the monitoring overlay went with it.

**Decision.** Both Compose stacks moved from the repository root into `docker/`, each with
an explicit `name:`, and later into `deployment/docker/` when the AWS material arrived and
needed a sibling.

**Why.** Deployment artifacts get a home before AWS material arrives. The explicit project
names are load-bearing, and became more so with the second move: Compose otherwise derives
the project name from the containing directory, so without them the move would have
renamed the PostgreSQL volume and orphaned the existing one, and would have had the two
stacks treat each other's containers as strays. As written, the directory can move again
and the volumes do not notice.


## Compose probes live in scripts, not inline

*Accepted · 2026-09-27 · #51*

Revised in part on 2026-11-15 (#559): the backend's probe script, `e2e/backend-healthcheck.sh`, went
with the Quarkus stack; the Go stack's readiness is a `curl` container whose test is an exec-form
list, which nothing splits. The rule stands for the next multi-part command.

**Decision.** A healthcheck or other multi-part command in a Compose file goes in a script
file next to it, mounted read-only, and is referenced by path:
`test: ["CMD", "bash", "/config/healthcheck.sh"]`. The same will apply to Kubernetes
`command`/`args` when that arrives.

**Why.** The first version of the backend healthcheck was written inline as a YAML folded
scalar. Compose split it on whitespace into separate argv entries, so what actually ran was
`bash -c exec` — a no-op that exits 0. The healthcheck therefore passed instantly and always,
`up --wait` returned while the backend was still booting, and the browser suite met a 502 from
nginx. The failure mode is the dangerous kind: a check that can never fail is indistinguishable
from a service that is always healthy.

**Also.** A script can be read, commented and run by hand; an inline one-liner with nested
quoting can be none of those.

**Cost.** One more file, and a volume mount that has to stay in step with it.

## The frontend is served by Red Hat's hardened httpd

*Accepted · 2026-09-27 · #55*

Revised in part on 2026-12-13 (#765): the same image comes from quay.io, pinned by version tag
and digest, and the reason of a Red Hat base for both images lapsed with #559 ([the hardened httpd
comes from quay.io](#the-hardened-httpd-comes-from-quayio-pinned-by-version-tag-and-digest)).

**Decision.** The frontend image is `registry.access.redhat.com/hi/httpd:2` — Apache 2.4,
non-root on port 8080 — instead of `nginx:1.31-alpine`. The published port changes with it, so
the Compose files map `3000:8080`.

**Why.** It puts both images on a Red Hat maintained base, which is the point of the change.
The image is also hardened: it runs as `apache` rather than root, and it ships **no shell at
all**. That is worth knowing before debugging one — `podman exec ... sh` does not work, and
anything the runtime needs has to be `COPY`ed in, because `RUN` has nothing to run.

**What had to be carried across.** The nginx configuration was doing four things, and each has
an equivalent that is easy to get wrong:

| nginx | httpd | why it matters |
| --- | --- | --- |
| `root` + `index` | `DocumentRoot` | — |
| `try_files $uri /index.html` | `FallbackResource /index.html` | a deep link is a route, not a 404 |
| `proxy_set_header Host $http_host` | `ProxyPreserveHost On` | the backend builds `redirect_uri` from `Host`; without it sign-in returns the browser to the backend's port |
| `proxy_buffer_size 16k` and friends | `LimitRequestFieldSize 32768` | the chunked session cookie comes back as one long `Cookie` header |

The last one is headroom rather than a fix: measured, the cookies total about 5.2 KB against
Apache's 8190-byte default, so they fit today. It is raised because the size depends on how many
claims the provider puts in the token, and the failure would be a 400 on every request after
sign-in — a symptom that points nowhere near its cause.

**Verified rather than assumed.** The whole end-to-end suite passes against the new images,
including a real Keycloak sign-in through the proxy, which is what exercises `ProxyPreserveHost`.
Separately checked by hand: a deep link returns the app, a real asset still serves, and an
unknown `/api` path returns the *backend's* 404 rather than the index page, which is what
confirms `ProxyPass` is matched before the fallback.

**Cost.** `hi/httpd:2` is a moving major tag, so Renovate will only raise a pull request when a
`3` appears. Pinning it by digest would make it as reproducible as the backend's base, at the
price of a pull request every time the image is rebuilt upstream; that is a separate decision
and has not been taken. Taken since, by #765: see the next section.

## The hardened httpd comes from quay.io, pinned by version tag and digest

*Accepted · 2026-12-13 · #765*

**Decision** (Gunnar). The frontend image is `quay.io/hummingbird/httpd:2.4.72@sha256:…`
(`frontend/docker/Dockerfile`): the same hardened httpd as before, from quay.io instead of
`registry.access.redhat.com/hi/`, and pinned by its version tag and digest instead of the moving
`:2`.

**Why.** Red Hat's Hummingbird project, the upstream of Red Hat Hardened Images, publishes the
image on quay.io with the same digests. A pull from `registry.access.redhat.com` takes its token
from `registry.redhat.io`'s login service, which refused one with a 401 on 2026-12-11 and failed
the end-to-end job of an unrelated update (#755); Quay hands out its own, and limits anonymous pulls
only against abuse. docker.io is no option because of its pull limits (Gunnar); the images still
pulled from there are #766's. Red Hat rebuilds the image about once a day under the same tags, so
only the digest says which build a commit was tested with; the tag keeps httpd's version readable.
Red Hat's build-stamped tags, such as `2.4.72-1796945258`, exist only on its own registry.

The reason the decision above gave, both images on a Red Hat base, lapsed with #559, when the
backend moved to Google's distroless. The hardening is reason enough: non-root, no shell.

**Cost.** A pull request most weeks: Renovate moves the digest on a rebuild and the tag on a new
httpd release, on its Monday schedule, with no rule of its own (a dry run checked that it offers
neither the `-fips`, `-builder` nor `-source` tags), and the shared preset automerges both. Each
runs *CI: Website*, the end-to-end job and *CI: Mobile app*'s emulator, whose stack serves the
website from this image, so none can be left out; Actions' minutes are free for a public repository.
The image serves only the end-to-end and local stacks: in AWS the site comes from S3.

## The backend runs on our own jre-runtime: Temurin's JRE on UBI micro

*Superseded · 2026-10-06 · #66, #179 · by #559*

**Since #559 there is no jre-runtime.** It was the Quarkus backend's base image; the image,
`deployment/jre-runtime/` and `publish-jre-runtime.yml` went with the backend, and the tag
`pre-serverless` keeps them. What follows is why it was built.

**Decision** (#66, Gunnar). The backend image is built by Jib onto `quay.io/ghilling/jre-runtime`,
an image of our own: the full Eclipse Temurin JRE copied onto Red Hat **UBI 10 micro**. It is
built from `deployment/jre-runtime/Containerfile` by `publish-jre-runtime.yml`, for amd64 and
arm64, and is named generically because it is meant to be reused in other projects.

**Why.** Scanners reported a "CVE flood" for the backend, nearly all of it in the base image's OS
packages. Temurin's UBI image is UBI *minimal* with about 130 packages a JVM never uses —
binutils, systemd, dbus, curl, wget, gnupg, microdnf, fonts — 152 in all; UBI micro has 24. The
JRE needs only glibc from the OS and brings its own CA certificates and zlib. Quay's scanner
counted 32 High findings in the old base, all without a fix and none relevant to a Java service
(`mount` with `user` fstab entries, `nsenter`, OpenSSL's QUIC stack); with UBI micro the packages
behind them are simply not there. The compressed base also drops from 136 to 70 MB, which every
`env.sh up` and every deployment pulls.

**Measured before deciding**, on 2026-10-06: Temurin on Ubuntu, Alpine, Red Hat's
`ubi10/openjdk-25-runtime`, distroless Java 25 and Chainguard's JRE, plus two prototypes. A
prototype on UBI micro passed the whole Playwright suite against the `prod` profile.

**Rejected:**
- *A `jlink`'ed JRE* (prototyped, passed too): only 11 MB smaller to pull, because the JRE's own
  compression already does what gzip would, for a module list that would break at runtime,
  silently, whenever a dependency started needing another module. Possible later, nothing else
  would have to change.
- *A native image*: ruled out in the issue for its build times and restrictions in CI/CD.
- *Distroless* moves the noise to Debian's unfixed findings; *Alpine* swaps glibc for musl;
  *Chainguard*'s free tier only has `latest`, which the pinning rule in `backend/CLAUDE.md` forbids;
  *Red Hat's openjdk runtime* is UBI minimal again.
- *A Dockerfile build of the backend instead of Jib with a base of our own*: it would reverse "no
  Dockerfiles under `backend/`", which was deliberate.

**Consequence.** UBI micro has bash and coreutils but no package manager, no `grep` and no `curl`:
anything that runs inside the container — a health check script, a debugging session — has to make
do with those.

## The Go backend's local stack stores files in SeaweedFS

*Accepted · 2026-11-13 · #556*

Revised in part on 2026-12-13 (#766): its image is built from SeaweedFS's release, since its own is
on docker.io only
([images come from registries without docker.io's pull limit](#images-come-from-registries-without-dockerios-pull-limit-pinned-by-digest-where-they-can-be)).

**Decision.** The Go backend's end-to-end stack (`docker-compose.e2e.serverless.yml`) keeps its
attachments in SeaweedFS, with an access key set, beside DynamoDB Local for the table. LocalStack
Community, which the Quarkus stack still uses, was archived in March 2026, and MinIO's open-source
repository since. Before choosing, Claude checked SeaweedFS against what the suite needs of S3: a
presigned upload of another size or type is refused with a 403, the right one is taken, a download
link carries the file's name, and the bucket's CORS rule lets the site in and nobody else. Without
an access key it checks no signature at all, so the stack always sets one (`e2e/seaweedfs/s3.json`).
Claude's decision, as #556 left it to Claude; Gunnar confirmed it on 2026-11-13.

**Cost.** Two S3 stand-ins while both stacks run, and each stack's CORS rule kept in step with
AWS's by `check-cors-rule.py`. The Go code's own tests still start LocalStack.

**Rejected: Garage**, which needs a node layout set up before its first bucket, and **RustFS**,
younger than the others. **Rejected: one shared CORS file** for both stacks' scripts, as long as
the check keeps both copies in step.

## Images come from registries without docker.io's pull limit, pinned by digest where they can be

*Accepted · 2026-12-13 · #766*

Revised in part on 2026-12-13 (#770): oasdiff, the exception below, runs from its GitHub release
now (`.github/scripts/install-oasdiff.sh`), so CI pulls nothing from docker.io. Renovate moves its
version, and its archive is checked against the checksums.txt the same release publishes.

**Decision** (Gunnar). Every image the stacks, the builds, the tests and CI's actions pull comes
from a registry without docker.io's pull limit, pinned by its version tag and its digest:

| Image | From | Where |
| --- | --- | --- |
| Node, Go | `public.ecr.aws/docker/library/*`, AWS's mirror of Docker's official images | the build stages, `serverless/build.sh` |
| Alpine | the same mirror | SeaweedFS's fetch stage |
| DynamoDB Local, the AWS CLI, LocalStack | ECR Public, where AWS and LocalStack publish them | the end-to-end stack, the Go tests |
| curl | `quay.io/curl/curl`, the curl project's own | the end-to-end stack |
| httpd | `quay.io/hummingbird/httpd` (#765) | the frontend image |
| SeaweedFS | built from its GitHub release onto Google's distroless (`e2e/seaweedfs/Dockerfile`) | the end-to-end stack |
| Trivy | `public.ecr.aws/aquasecurity/trivy`, where Aqua publishes it | Tofu CI |
| Google's distroless, Keycloak | gcr.io and quay.io, as before | the backend's and SeaweedFS's images, the end-to-end stack's (`keycloak/Dockerfile`) |

Testcontainers' Ryuk, which cleans up after a Go test run that died, is on docker.io only, so CI
runs the Go tests without it (`TESTCONTAINERS_RYUK_DISABLED`): each test ends its own container, and
the runner goes with the job. oasdiff, whose image is on docker.io only too, is the one exception
left, until #770 runs it from its release.

**Why.** docker.io lets an address pull 100 times in six hours without an account, and CI's runners
pull without one; a refused pull fails a pull request that changed nothing about the image, as a
registry's login service did #755's. The mirrors serve the same images: their digests are
docker.io's. ECR Public lets an address pull 500 GB a month without an account, and quay.io limits
only abuse. SeaweedFS publishes its image on docker.io only, but its release is a static binary,
which needs nothing but distroless. The digest pins the image a commit was tested with, since tags
such as `24.24.0-alpine` are rebuilt under the same name; the tag keeps the version readable.

**Cost.** A pull request most weeks per image, which the shared preset automerges: Renovate's
dockerfile and docker-compose managers move tag and digest, and its custom managers the Go tests'
constants and SeaweedFS's version (`.github/renovate.json`), checked with a dry run. Go's version is
passed in from `go.mod`, so its image takes no digest. SeaweedFS's image is a little more to build:
Compose builds it on every start, from cache once it has been built, but BuildKit still asks GitHub
whether the release archive has changed, since it has no checksum: a stack does not start while
GitHub's releases cannot be reached. SeaweedFS's release archive is fetched by version without a
checksum, which Renovate could not move: it trusts GitHub's release over HTTPS, as the setup actions
do, so that its updates stay automerged (Gunnar).

**Rejected: mirroring SeaweedFS into ghcr.io** by a weekly workflow, which needs write access to
packages and still pulls docker.io; **keeping docker.io for SeaweedFS alone**, the one pull left to
fail.

## The end-to-end stack mounts nothing from the repository

*Accepted · 2026-12-29 · #830*

**Decision** (Gunnar). What the stack's services need of this repository, Keycloak's realm, SeaweedFS's
access key and the script that sets up both stores, is copied into images Compose builds on every
start, from cache once built, instead of being mounted.

**Why.** Claude works on TaskFest in a macOS account of its own, and the containers run in a Linux VM.
A container engine there does not see the account's files, and is not meant to.

**Cost.** Two more small Dockerfiles. A change to one of these files needs `up` again rather than a
restart of the container.

**Rejected: sharing the folder with the VM**, which would let either side change the other's files.
