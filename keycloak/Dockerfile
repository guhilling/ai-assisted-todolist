# The end-to-end stack's Keycloak (docker-compose.e2e.serverless.yml) with TaskFest's realm in it. In
# the image rather than mounted: a container engine on another machine does not see this folder.
FROM quay.io/keycloak/keycloak:26.7@sha256:37dbaf6f0722c9ec246335f36e1ef8b2e6cb960f7c27e0d8c615121a3d475a85
COPY realm-taskfest.json /opt/keycloak/data/import/realm-taskfest.json
