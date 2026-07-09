#!/usr/bin/env bash
# Self-signed TLS cert for LOCAL DEV ONLY (backend-spec.md section 8.2: TLS
# 1.2+ minimum, no plaintext HTTP anywhere in production). Production must
# terminate real TLS with a real certificate (reverse proxy or a managed
# cert); this script exists purely so the curl demonstration in this repo
# proves the httpOnly+Secure+SameSite cookie path over a REAL TLS connection
# instead of hand-waving past it on plain http.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/dev-cert
# MSYS_NO_PATHCONV: Git Bash on Windows otherwise mangles "/CN=localhost"
# into a filesystem path. No effect on real POSIX shells.
export MSYS_NO_PATHCONV=1
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout data/dev-cert/key.pem \
  -out data/dev-cert/cert.pem \
  -days 365 \
  -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  2>/dev/null
echo "Dev TLS cert written to backend/data/dev-cert/. Run npm start; it will pick these up automatically."
