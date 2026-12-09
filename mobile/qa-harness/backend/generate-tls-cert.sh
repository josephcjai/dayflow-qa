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

# MSYS_NO_PATHCONV avoids Git Bash mangling the leading "/CN=..." into a Windows path. The subject
# must use a single leading slash ("/CN=...") — an earlier "//CN=..." here was a second, redundant
# workaround for the same path-mangling problem, but openssl parses consecutive slashes as DN
# component separators with an empty component between them, silently producing a cert with a
# completely blank Subject/Issuer DN. That never broke debug-build testing (OkHttp's trust-all
# X509TrustManager in SslConfigHelper skips path validation entirely), but a release build's
# standard PKIX path validation can't recognize a blank-subject cert as a valid trust anchor at
# all, confirmed via a real release-build CertPathValidatorException and `openssl x509 -subject`
# on the generated cert showing a blank result.
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -days 3650 -nodes \
  -keyout certs/mobile-qa-selfsigned.key \
  -out certs/mobile-qa-selfsigned.crt \
  -subj "/CN=dayflow-mobile-qa" \
  -addext "subjectAltName=IP:10.0.2.2,DNS:localhost"

echo "Generated certs/mobile-qa-selfsigned.{crt,key}"
