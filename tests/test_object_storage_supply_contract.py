from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCKERFILE = (ROOT / "infrastructure/object-storage/Dockerfile").read_text(encoding="utf-8")
COMPOSE = (ROOT / "infrastructure/compose/compose.central.yaml").read_text(encoding="utf-8")
OFFLINE = (ROOT / "infrastructure/offline/compose.central.offline.yaml").read_text(encoding="utf-8")
HELPER = (ROOT / "scripts/object-storage-s3.py").read_text(encoding="utf-8")
TELEMETRY_WORKFLOW = (ROOT / ".github/workflows/telemetry-service.yml").read_text(encoding="utf-8")
OFFLINE_AUTH_ACCEPTANCE = (ROOT / "scripts/run-offline-auth-acceptance.sh").read_text(encoding="utf-8")


def test_versitygw_source_and_fixed_sdk_are_exact_for_both_architectures() -> None:
    assert "VERSITYGW_VERSION=1.8.0" in DOCKERFILE
    assert "fd04bc1df2656298577b82667a4195c77f8c7563" in DOCKERFILE
    assert 'test "$(git rev-parse HEAD)" = "$VERSITYGW_COMMIT"' in DOCKERFILE
    assert "GO_VERSION=1.27.5" in DOCKERFILE
    assert "174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91" in DOCKERFILE
    assert "6646f0fca41f88090aef3ebbfc2b93a80b33c329f16f8a140302809eea0ebbdb" in DOCKERFILE
    assert "sha256sum -c -" in DOCKERFILE
    assert "GOTOOLCHAIN=local" in DOCKERFILE
    assert "CGO_ENABLED=0" in DOCKERFILE
    assert "golang.org/x/net@v0.64.0" in DOCKERFILE
    assert r"golang.org/x/net[[:space:]]+v0\.64\.0[[:space:]]" in DOCKERFILE
    # #2269: CVE-2026-116591 is fixed in klauspost/compress 1.20.2; the built binary is checked for that version
    assert "github.com/klauspost/compress@v1.20.2" in DOCKERFILE
    assert "github.com/klauspost/compress[[:space:]]+v1\\.20\\.2[[:space:]]" in DOCKERFILE
    assert "go mod verify" in DOCKERFILE
    assert "go mod download" in DOCKERFILE
    assert "-o /out/versitygw ./cmd/versitygw" in DOCKERFILE
    assert "-o /tmp/versitygw-cross ./cmd/versitygw" in DOCKERFILE
    assert 'GOOS=linux GOARCH="$TARGETARCH"' in DOCKERFILE
    assert "amd64|arm64)" in DOCKERFILE
    assert "releases/download" not in DOCKERFILE
    assert "FROM scratch" in DOCKERFILE
    runtime = DOCKERFILE.split("FROM scratch", 1)[1]
    assert "RUN " not in runtime
    assert 'ENTRYPOINT ["/usr/local/bin/versitygw"]' in runtime
    assert 'CMD ["posix", "/data"]' in runtime


def test_central_runtime_uses_local_versitygw_build_not_external_minio_images() -> None:
    assert "../object-storage" in COMPOSE
    assert "nexolab/object-storage:versitygw-v1.8.0" in COMPOSE
    assert "quay.io/minio/" not in COMPOSE
    assert "minio/minio:" not in COMPOSE
    assert "minio/mc:" not in COMPOSE
    assert "ROOT_ACCESS_KEY_ID" in COMPOSE
    assert 'VGW_HEALTH: "/health"' in COMPOSE


def test_bootstrap_uses_repository_s3_helper_not_mc() -> None:
    assert "object-storage-s3.py" in COMPOSE
    assert "mc alias" not in COMPOSE
    assert "mc mb" not in COMPOSE
    assert "mc anonymous" not in COMPOSE
    assert "boto3" in HELPER
    assert "assert-private" in HELPER
    assert "mirror-upload" in HELPER
    assert "mirror-download" in HELPER


def test_offline_runtime_reuses_telemetry_image_for_s3_bootstrap() -> None:
    assert "OFFLINE_OBJECT_STORAGE_IMAGE" in OFFLINE
    assert "OFFLINE_TELEMETRY_IMAGE" in OFFLINE
    assert "OFFLINE_MINIO_CLIENT_IMAGE" not in OFFLINE


def test_telemetry_ci_provides_ephemeral_posix_root_to_versitygw() -> None:
    assert "--tmpfs /data:rw,nosuid,nodev,noexec" in TELEMETRY_WORKFLOW
    assert "posix /data" in TELEMETRY_WORKFLOW


def test_offline_auth_acceptance_builds_local_object_storage_before_no_build_start() -> None:
    assert "compose build minio telemetry-service telemetry-migrate" in OFFLINE_AUTH_ACCEPTANCE
    assert "compose up --detach --no-build" in OFFLINE_AUTH_ACCEPTANCE
