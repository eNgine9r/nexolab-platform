FROM python:3.13-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY bin/package-mosquitto-ctrl /tmp/package-mosquitto-ctrl

# Refresh packages already inherited from the mutable Debian base tag before
# installing runtime additions. This keeps fixed Debian security updates in the
# produced image instead of relying on a future upstream base-image rebuild.
# Omit the broker and system login, mount and terminal tools from the runtime.
# The `openssl` command-line tool and its legacy provider are not used by the
# service (Python links libssl directly); removing them keeps CVE-2026-124709
# scope to the shared library only. The CA bundle stays in place (#1685).
RUN apt-get update \
    && apt-get upgrade --yes --no-install-recommends \
    && /bin/sh /tmp/package-mosquitto-ctrl /tmp/nexolab-mosquitto-ctrl.deb \
    && apt-get install --yes --no-install-recommends \
        fonts-dejavu-core \
        /tmp/nexolab-mosquitto-ctrl.deb \
    && apt-get purge --yes --autoremove --allow-remove-essential \
        bsdutils login mount ncurses-bin perl-base util-linux \
    && dpkg --purge --force-depends openssl openssl-provider-legacy \
    && ! command -v openssl >/dev/null \
    && ! dpkg -l openssl openssl-provider-legacy | grep -q "^ii" \
    && test -s /etc/ssl/certs/ca-certificates.crt \
    && command -v mosquitto_ctrl >/dev/null \
    && ! command -v mosquitto_pub >/dev/null \
    && ! command -v mosquitto >/dev/null \
    && linked_libraries="$(ldd /usr/bin/mosquitto_ctrl)" \
    && ! printf '%s\n' "$linked_libraries" | grep -q 'not found' \
    && rm /tmp/package-mosquitto-ctrl /tmp/nexolab-mosquitto-ctrl.deb \
    && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/*

COPY requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt \
    && python -m pip uninstall --yes setuptools \
    && ! python -m pip show setuptools >/dev/null 2>&1 \
    && test "$(python -c 'import msgpack; print(msgpack.__version__)')" = "1.2.3" \
    && python -m pip check \
    && python -m pip uninstall --yes pip \
    && python -c 'import importlib.util; assert importlib.util.find_spec("pip") is None'

# #1978: the runtime needs no package manager. apt and libapt-pkg are the only users of libudev1 (a HIGH finding
# without a Debian fix), so it leaves the image with them. libsystemd0 stays: coreutils and PAM depend on it, and
# dpkg refuses to purge a library that something still depends on (no forced removal here).
RUN dpkg --purge apt libapt-pkg7.0 debian-archive-keyring \
    && dpkg --purge libudev1 \
    && ! command -v apt-get >/dev/null \
    && ! dpkg -l libudev1 2>/dev/null | grep -q "^ii"

COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app
COPY bin/nexolab-dynsec-admin /usr/local/bin/nexolab-dynsec-admin

# Build contexts can originate from hosts with a restrictive umask. Normalize
# application source modes before dropping privileges so Alembic and Uvicorn
# remain readable by the dedicated runtime account.
RUN find /app -type d -exec chmod 0755 {} + \
    && find /app -type f -exec chmod 0644 {} + \
    && chmod 0755 /usr/local/bin/nexolab-dynsec-admin \
    && useradd --create-home --uid 10001 nexolab \
    && mkdir -p /app/data/telemetry-ingestion /app/data/version-management \
    && chown -R nexolab:nexolab /app/data
USER nexolab

EXPOSE 8082

CMD ["uvicorn", "app.application:app", "--host", "0.0.0.0", "--port", "8082"]
