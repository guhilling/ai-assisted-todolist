# The build stage runs on the machine that builds (BUILDPLATFORM), once, whatever the image is
# for: its output is the same static files for amd64 and arm64 (#249), so nothing is emulated.
# The stage below only copies, and runs no command, so it needs no emulation either.
# Node from AWS's mirror of Docker's official images, which has no docker.io pull limit (#766).
FROM --platform=$BUILDPLATFORM public.ecr.aws/docker/library/node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
ARG VITE_API_BASE_URL=
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
# The version the footer shows; release.yml passes the tag's, every other build leaves it empty.
ARG VITE_TASKFEST_VERSION=
ENV VITE_TASKFEST_VERSION=$VITE_TASKFEST_VERSION
RUN npm run build

# Red Hat's hardened Apache image: non-root on 8080, and no shell in it at all, so anything
# the runtime needs has to be COPYed in rather than assembled with RUN. From quay.io, where Red Hat's
# Hummingbird project publishes the same image as registry.access.redhat.com/hi/, but without the
# login service a pull there depends on (#765). The digest pins one build, since Red Hat rebuilds
# about once a day under the same tag; Renovate moves both.
FROM quay.io/hummingbird/httpd:2.4.72@sha256:174f65de4ee43361a5558f6b0b20458090dc276b09d1917f140da3f1092acb9f
COPY docker/httpd.conf /etc/httpd/conf.d/taskfest.conf
# Where httpd.conf proxies /api/ to: the Go backend's plain HTTP server, as the end-to-end stack
# runs it, unless a stack names another.
ENV TASKFEST_BACKEND_URL=http://backend:8080
COPY --from=build /app/dist /var/www/html
EXPOSE 8080
