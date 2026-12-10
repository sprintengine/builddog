# A light stand-in for Studio's container image (written by container-image.ts)
# for the container suites: the same user, home, logins folder, repository
# cache and server folder, the same idle command, and git, with no agent CLIs,
# so CI builds it in seconds. A suite adds the server's layers
# (withServerLayer) when it wants them. The chat that the suites drive runs on
# the built-in fake provider.
FROM debian:bookworm-slim
RUN apt-get -o Acquire::Retries=3 update \
 && apt-get -o Acquire::Retries=3 install -y --no-install-recommends ca-certificates git procps \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -u 1000 -s /bin/sh node \
 && mkdir -p /studio-logins/claude /studio-logins/config/git /studio-repos /opt/sprintengine-studio \
 && chown -R node:node /studio-logins /studio-repos /opt/sprintengine-studio
USER node
WORKDIR /home/node
RUN mkdir -p /home/node/work
CMD ["sleep", "infinity"]
