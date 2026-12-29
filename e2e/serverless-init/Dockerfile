# The AWS CLI with the script that sets up the end-to-end stack's table and bucket
# (docker-compose.e2e.serverless.yml). In the image rather than mounted, as Keycloak's realm.
FROM public.ecr.aws/aws-cli/aws-cli:2.39.2@sha256:ed0f6b551cd77b6f34e240488739e4cb90b7534409d404a0c9a2be05c4690ca1
COPY serverless-init.sh /init/serverless-init.sh
ENTRYPOINT ["bash", "/init/serverless-init.sh"]
