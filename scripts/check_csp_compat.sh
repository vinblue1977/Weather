#!/usr/bin/env bash
# The CSP (infra/web.py) has no 'unsafe-inline': fails if the built index.html carries inline script or style that it
# would block. Style set from JavaScript through the CSSOM (element.style.x = ...) is allowed; style attributes in
# the HTML and <style> blocks are not. Revisit this and the CSP together when a map library arrives.
set -euo pipefail

dist="${1:-frontend/dist}"
html="$dist/index.html"
[ -f "$html" ] || { echo "::error::No $html; run the frontend build first"; exit 1; }

status=0
if grep -nE '<style|[[:space:]]style=' "$html"; then
  echo "::error::Inline style in $html would be blocked by the CSP (style-src 'self')"
  status=1
fi
# Every <script> must load a file (src=); an inline one would be blocked (script-src 'self').
if grep -E '<script' "$html" | grep -v 'src='; then
  echo "::error::Inline <script> in $html would be blocked by the CSP (script-src 'self')"
  status=1
fi
[ "$status" -eq 0 ] && echo "index.html is compatible with the CSP"
exit "$status"
