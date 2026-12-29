# SeaweedFS, the end-to-end stack's S3 (docker-compose.e2e.serverless.yml), from its own release
# rather than its image: that image is published on docker.io only, whose pull limits rule it out
# (#766). The release's binary is static, so Google's distroless image, as the Go backend's, is
# all it needs: no shell, not root.

# Fetched and unpacked on the machine that builds, whatever the image is for: an ADD from a URL
# is not unpacked, and the image below has no tar.
FROM --platform=$BUILDPLATFORM public.ecr.aws/docker/library/alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc AS fetch
# Renovate moves it (.github/renovate.json).
ARG SEAWEEDFS_VERSION=4.51
ARG TARGETARCH
ADD https://github.com/seaweedfs/seaweedfs/releases/download/${SEAWEEDFS_VERSION}/linux_${TARGETARCH}.tar.gz /tmp/weed.tar.gz
RUN tar -xzf /tmp/weed.tar.gz -C /usr/local/bin weed

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=fetch /usr/local/bin/weed /usr/local/bin/weed
# The access key, without which it checks no signature.
COPY s3.json /etc/seaweedfs/s3.json
# Its data in /tmp, the default, which the nonroot user may write; the stack keeps none of it.
ENTRYPOINT ["/usr/local/bin/weed"]
