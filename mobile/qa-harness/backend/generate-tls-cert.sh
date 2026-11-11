#!/usr/bin/env bash
# Generates a throwaway self-signed TLS cert/key for nginx-mobile-tls, if one doesn't already
# exist. Not meant to validate against anything — see nginx-mobile-qa.conf's header comment and
# mobile/docs/NETWORK_ISOLATION.md §5 for why debug builds accept this without complaint.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

mkdir -p certs
if [ -f certs/mobile-qa-selfsigned.crt ] && [ -f certs/mobile-qa-selfsigned.key ]; then
  echo "Cert already exists at certs/mobile-qa-selfsigned.crt — skipping."
  exit 0
fi

# MSYS_NO_PATHCONV avoids Git Bash mangling the leading "/CN=..." into a Windows path.
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -days 3650 -nodes \
  -keyout certs/mobile-qa-selfsigned.key \
  -out certs/mobile-qa-selfsigned.crt \
  -subj "//CN=dayflow-mobile-qa" \
  -addext "subjectAltName=IP:10.0.2.2,DNS:localhost"

echo "Generated certs/mobile-qa-selfsigned.{crt,key}"
