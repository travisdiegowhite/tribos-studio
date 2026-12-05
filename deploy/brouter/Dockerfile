# Tribos BRouter: BRouter built from a pinned release, the Tribos profiles, a
# contiguous-US tile sync and an entrypoint that keeps the tiles fresh.
# Built and deployed by Fly.io from deploy/brouter/fly.toml — see
# docs/brouter-self-host-runbook.md.
#
# Why not FROM ghcr.io/abrensch/brouter:latest: that image (checked
# 2026-12-05) ships BRouter 1.7.8 with lookup version 10 on Debian 11, while
# brouter.de's segments4 tiles are lookup version 11, so every route request
# answers "lookup version mismatch". Its Debian 11 security archive also 404s
# on apt-get. Building the tag ourselves pins a version that reads the tiles.
# When brouter.de's lookups.dat bumps its major lookupversion again, bump
# BROUTER_REF to a release whose misc/profiles2/lookups.dat matches.
ARG BROUTER_REF=v1.7.9

FROM gradle:8-jdk17-jammy AS build
ARG BROUTER_REF
RUN git clone --depth 1 --branch "${BROUTER_REF}" https://github.com/abrensch/brouter /tmp/brouter
WORKDIR /tmp/brouter
RUN sed -i 's/\r$//' gradlew \
  && ./gradlew --no-daemon :brouter-server:build -x test \
  && cp brouter-server/build/libs/brouter-*-all.jar /tmp/brouter.jar

FROM eclipse-temurin:17-jre-jammy

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /tmp/brouter.jar /app/brouter.jar
# Stock profiles and lookups.dat from the same release as the jar, then the
# named Tribos profiles next to them (custom uploads still work).
COPY --from=build /tmp/brouter/misc/profiles2/ /profiles2/
COPY routing-profiles/*.brf /profiles2/
COPY deploy/brouter/sync-segments.sh deploy/brouter/entrypoint.sh /app/
RUN chmod 755 /app/sync-segments.sh /app/entrypoint.sh

# The Fly volume mounts root-owned; this container does one thing behind
# Fly's proxy, so it runs as root rather than adding a privilege-drop shim.
ENV SEGMENTSPATH=/segments4 \
    PROFILESPATH=/profiles2 \
    CUSTOMPROFILESPATH=/customprofiles \
    PORT=17777 \
    MAXTHREADS=4 \
    JAVA_OPTS="-Xmx1400M -Xms512M -DmaxRunningTime=60 -DuseRFCMimeType=false" \
    RESYNC_INTERVAL_S=604800

EXPOSE 17777
CMD ["/app/entrypoint.sh"]
