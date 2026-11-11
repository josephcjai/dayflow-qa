#!/usr/bin/env bash
# Creates the QA-owned AVD. Never touches a developer's own AVDs (per mobile/docs/GROUND_RULES.md
# rule 5) — this is a brand-new, distinctly-named device, created with --force only against its
# own name so re-running this script is idempotent without clobbering anything else.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
source ./env.sh

echo "no" | "$AVDMANAGER" create avd \
  --name "$AVD_NAME" \
  --package "$AVD_SYSTEM_IMAGE" \
  --device "$AVD_DEVICE_PROFILE" \
  --force

echo "Created AVD '$AVD_NAME'. Existing AVDs on this machine, for comparison:"
"$AVDMANAGER" list avd
