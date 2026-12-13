# Source-only candidate: patch upstream CVE-2026-19445 without Debian's
# vulnerable distroless/python3 interpreter or a larger full Python image.
FROM python:3.13.16-slim-trixie AS builder

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /opt/app
COPY requirements.txt ./
RUN python -m pip install --target /opt/app/site-packages -r requirements.txt \
    && PYTHONPATH=/opt/app/site-packages python -m pip check
COPY app ./app

# Keep only application deps and fixed CPython, not build-time package tooling.
# SQLite is needed by the rootless delivery outbox; pydantic-core also needs libgcc_s. Both are absent from distroless/base.
RUN mkdir -p /opt/runtime-data /opt/runtime-libs \
    && find /opt/app -type d -exec chmod 0755 {} + \
    && find /opt/app -type f -exec chmod 0644 {} + \
    && for soname in libsqlite3.so.0 libgcc_s.so.1; do \
         source_lib="$(find /usr/lib -name "$soname" -print -quit)"; \
         test -n "$source_lib"; \
         cp -L "$source_lib" "/opt/runtime-libs/$soname"; \
         chmod 0644 "/opt/runtime-libs/$soname"; \
       done \
    && rm -rf /usr/local/lib/python3.13/site-packages/pip \
              /usr/local/lib/python3.13/site-packages/pip-*.dist-info \
              /usr/local/lib/python3.13/site-packages/setuptools \
              /usr/local/lib/python3.13/site-packages/setuptools-*.dist-info \
              /usr/local/bin/pip /usr/local/bin/pip3 /usr/local/bin/pip3.13

# CVE-2026-124851 (#1743): gcr.io/distroless/base-debian13 still ships the
# vulnerable libzstd1 1.5.7+dfsg-1. Install Debian's exact security build in
# distroless's own package layout (library files, status.d control record and
# md5sums), so the library itself is replaced, not only its metadata. Remove
# this stage once the upstream distroless base ships the fixed version.
FROM python:3.13.16-slim-trixie AS libzstd-fix
ARG LIBZSTD1_VERSION=1.5.7+dfsg-1+deb13u1
RUN set -eu; \
    apt-get update; \
    cd /tmp; \
    apt-get download "libzstd1=${LIBZSTD1_VERSION}"; \
    deb="$(ls libzstd1_*.deb)"; \
    test "$(dpkg-deb -f "$deb" Package)" = "libzstd1"; \
    test "$(dpkg-deb -f "$deb" Version)" = "$LIBZSTD1_VERSION"; \
    test "$(dpkg-deb -f "$deb" Architecture)" = "$(dpkg --print-architecture)"; \
    mkdir -p /opt/libzstd/root/var/lib/dpkg/status.d /opt/libzstd/control; \
    dpkg-deb -x "$deb" /opt/libzstd/root; \
    dpkg-deb -e "$deb" /opt/libzstd/control; \
    dpkg-deb -f "$deb" > /opt/libzstd/root/var/lib/dpkg/status.d/libzstd1; \
    cp /opt/libzstd/control/md5sums /opt/libzstd/root/var/lib/dpkg/status.d/libzstd1.md5sums; \
    (cd /opt/libzstd/root && md5sum --quiet -c var/lib/dpkg/status.d/libzstd1.md5sums); \
    rm -rf /var/lib/apt/lists/* "/tmp/$deb"

# CVE-2026-107494 / CVE-2026-124709 (#1692): Debian fixed both in libssl3t64
# 3.5.10-1~deb13u1 (DSA-6682-1), but gcr.io/distroless/base-debian13 still
# ships 3.5.9-1~deb13u1. Same overlay as libzstd1: Debian's exact security
# build in distroless's package layout, so the library itself is replaced.
# Remove this stage once the upstream distroless base ships the fixed version.
FROM python:3.13.16-slim-trixie AS libssl-fix
ARG LIBSSL3T64_VERSION=3.5.10-1~deb13u1
RUN set -eu; \
    apt-get update; \
    cd /tmp; \
    apt-get download "libssl3t64=${LIBSSL3T64_VERSION}"; \
    deb="$(ls libssl3t64_*.deb)"; \
    test "$(dpkg-deb -f "$deb" Package)" = "libssl3t64"; \
    test "$(dpkg-deb -f "$deb" Version)" = "$LIBSSL3T64_VERSION"; \
    test "$(dpkg-deb -f "$deb" Architecture)" = "$(dpkg --print-architecture)"; \
    mkdir -p /opt/libssl/root/var/lib/dpkg/status.d /opt/libssl/control; \
    dpkg-deb -x "$deb" /opt/libssl/root; \
    dpkg-deb -e "$deb" /opt/libssl/control; \
    dpkg-deb -f "$deb" > /opt/libssl/root/var/lib/dpkg/status.d/libssl3t64; \
    cp /opt/libssl/control/md5sums /opt/libssl/root/var/lib/dpkg/status.d/libssl3t64.md5sums; \
    (cd /opt/libssl/root && md5sum --quiet -c var/lib/dpkg/status.d/libssl3t64.md5sums); \
    rm -rf /var/lib/apt/lists/* "/tmp/$deb"

FROM gcr.io/distroless/base-debian13:nonroot

# Fixed libzstd1 (CVE-2026-124851, #1743) over the base image's vulnerable copy.
COPY --from=libzstd-fix /opt/libzstd/root/ /
# Fixed libssl3t64 (CVE-2026-107494, CVE-2026-124709, #1692) over the base image's vulnerable copy.
COPY --from=libssl-fix /opt/libssl/root/ /

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/site-packages \
    LD_LIBRARY_PATH=/usr/local/lib

WORKDIR /app
COPY --from=builder --chown=nonroot:nonroot /usr/local /usr/local
# Preserve existing operational scripts that invoke Debian's old interpreter path.
# Same patched interpreter binary, no second Python package manager/runtime.
COPY --from=builder --chown=nonroot:nonroot /usr/local/bin/python3.13 /usr/bin/python3
COPY --from=builder --chown=nonroot:nonroot /usr/local/bin/python3.13 /usr/bin/python3.13
COPY --from=builder --chown=nonroot:nonroot /opt/runtime-libs /usr/local/lib
COPY --from=builder --chown=nonroot:nonroot /opt/app /app
COPY --from=builder --chown=nonroot:nonroot /opt/runtime-data /app/data/telegram-delivery

USER nonroot
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/usr/local/bin/python3", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8090/health/ready', timeout=3)"]
CMD ["/usr/local/bin/python3", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090"]
