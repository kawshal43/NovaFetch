#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
DESKTOP_DIR="${REPO_ROOT}/apps/desktop"
RELEASE_DIR="${REPO_ROOT}/release"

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

if [[ "${ARCH}" != "arm64" && "${ARCH}" != "x64" ]]; then
  echo "Unsupported macOS arch: ${ARCH}. Expected arm64 or x64." >&2
  exit 1
fi

mkdir -p "${RELEASE_DIR}"

echo "Packaging NovaFetch macOS (${ARCH}) DMG and ZIP..."
pushd "${DESKTOP_DIR}" >/dev/null

# Important: electron-builder's macPackager treats empty CSC_LINK="" as set; unset empty signing/notary env vars cleanly
if [[ -z "${CSC_LINK:-}" ]]; then
  unset CSC_LINK CSC_KEY_PASSWORD
  export CSC_IDENTITY_AUTO_DISCOVERY=false
fi
if [[ -z "${APPLE_ID:-}" ]]; then
  unset APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
fi

"${REPO_ROOT}/node_modules/.bin/electron-builder" --mac dmg zip "--${ARCH}" --publish never --config electron-builder.yml
popd >/dev/null

OUT_DIR="${DESKTOP_DIR}/release-out"
shopt -s nullglob
COPIED=0
for artifact in "${OUT_DIR}"/NovaFetch-*-mac-"${ARCH}".dmg "${OUT_DIR}"/NovaFetch-*-mac-"${ARCH}".zip; do
  base="$(basename "${artifact}")"
  cp -f "${artifact}" "${RELEASE_DIR}/${base}"
  echo "Copied release artifact: release/${base}"
  COPIED=$((COPIED + 1))
done

if [[ "${COPIED}" -eq 0 ]]; then
  echo "ERROR: Expected macOS (${ARCH}) DMG/ZIP artifacts not found in ${OUT_DIR}:" >&2
  ls -la "${OUT_DIR}" >&2 || true
  exit 1
fi
