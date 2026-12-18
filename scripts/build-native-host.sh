#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
MANIFEST_PATH="${REPO_ROOT}/apps/native-host/Cargo.toml"

ARCH=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --arch)
      ARCH="$2"
      shift 2
      ;;
    --arch=*)
      ARCH="${1#*=}"
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "${ARCH}" ]]; then
  HOST_ARCH="$(uname -m)"
  if [[ "${HOST_ARCH}" == "arm64" || "${HOST_ARCH}" == "aarch64" ]]; then
    ARCH="arm64"
  else
    ARCH="x64"
  fi
fi

if [[ "${ARCH}" == "arm64" ]]; then
  RUST_TARGET="aarch64-apple-darwin"
elif [[ "${ARCH}" == "x64" ]]; then
  RUST_TARGET="x86_64-apple-darwin"
else
  echo "Unsupported macOS arch: ${ARCH}. Expected arm64 or x64." >&2
  exit 1
fi

OUT_DIR="${REPO_ROOT}/resources/engines/mac-${ARCH}"
mkdir -p "${OUT_DIR}"

export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-${REPO_ROOT}/apps/native-host/target}"

echo "Building macOS Rust native host (${RUST_TARGET})..."
rustup target add "${RUST_TARGET}" >/dev/null 2>&1 || true
cargo build --manifest-path "${MANIFEST_PATH}" --release --target "${RUST_TARGET}"

BUILT_BIN="${CARGO_TARGET_DIR}/${RUST_TARGET}/release/novafetch-native-host"
DEST_BIN="${OUT_DIR}/novafetch-native-host"
cp "${BUILT_BIN}" "${DEST_BIN}"
chmod +x "${DEST_BIN}"

if command -v codesign >/dev/null 2>&1; then
  codesign --force --sign - "${DEST_BIN}" >/dev/null 2>&1 || true
fi

HOST_ARCH="$(uname -m)"
if [[ ("${ARCH}" == "arm64" && "${HOST_ARCH}" == "arm64") || ("${ARCH}" == "x64" && "${HOST_ARCH}" == "x86_64") ]]; then
  VER="$("${DEST_BIN}" --version)"
  echo "Built macOS native host: ${DEST_BIN} (${VER})"
else
  echo "Built macOS native host: ${DEST_BIN} (cross-compiled for ${RUST_TARGET})"
fi
