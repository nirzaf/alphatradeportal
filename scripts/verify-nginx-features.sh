#!/usr/bin/env sh
set -eu

image="${NGINX_IMAGE:-alphatrade-nginx:production}"
require_extras="${REQUIRE_NGINX_EXTRAS:-true}"
version_output="$(docker run --rm "$image" nginx -V 2>&1 || true)"

missing=""
printf '%s' "$version_output" | grep -q -- '--with-http_v3_module' || missing="$missing HTTP/3"
printf '%s' "$version_output" | grep -q 'brotli' || missing="$missing Brotli"

if [ -n "$missing" ]; then
  echo "Nginx image $image does not provide:$missing" >&2
  if [ "$require_extras" = "true" ]; then
    echo "Release blocked. Use a verified Nginx image or set REQUIRE_NGINX_EXTRAS=false only for a documented HTTP/2+gzip deployment." >&2
    exit 1
  fi
  echo "Continuing with the explicitly accepted baseline feature set." >&2
fi

echo "Nginx feature gate passed for $image"
