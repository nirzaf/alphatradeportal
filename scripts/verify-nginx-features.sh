#!/usr/bin/env sh
set -eu

root_dir="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
grep -q 'zone=admin_upload:10m rate=30r/m' "$root_dir/nginx/nginx.conf"
grep -q 'limit_req zone=admin_upload burst=20 nodelay' "$root_dir/nginx/snippets/api.conf"
grep -Fq 'location ~ ^/api/(?:v1/)?admin/upload/' "$root_dir/nginx/snippets/api.conf"
grep -Fq 'location ~ ^/api/(?:v1/)?admin/upload/' "$root_dir/nginx/nginx.dev.conf"
grep -q 'limit_req zone=admin_upload burst=20 nodelay' "$root_dir/nginx/nginx.dev.conf"
grep -q 'zone=auth_limit:10m rate=30r/m' "$root_dir/nginx/nginx.conf"
grep -q 'limit_req zone=auth_limit burst=10 nodelay' "$root_dir/nginx/snippets/api.conf"
grep -q 'zone=order_submit:10m rate=30r/m' "$root_dir/nginx/nginx.conf"
grep -Fq 'location ~ ^/api/(?:v1/)?orders$' "$root_dir/nginx/snippets/api.conf"
grep -Fq 'location ~ ^/api/(?:v1/)?orders$' "$root_dir/nginx/nginx.dev.conf"
grep -q 'limit_req zone=order_submit burst=10 nodelay' "$root_dir/nginx/snippets/api.conf"
grep -q 'limit_req zone=order_submit burst=10 nodelay' "$root_dir/nginx/nginx.dev.conf"
grep -q 'zone=super_admin_mutation:10m rate=60r/m' "$root_dir/nginx/nginx.conf"
grep -Fq 'location ~ ^/api/(?:v1/)?super-admin/' "$root_dir/nginx/snippets/api.conf"
grep -Fq 'location ~ ^/api/(?:v1/)?super-admin/' "$root_dir/nginx/nginx.dev.conf"
grep -q 'limit_req zone=super_admin_mutation burst=20 nodelay' "$root_dir/nginx/snippets/api.conf"
grep -q 'limit_req zone=super_admin_mutation burst=20 nodelay' "$root_dir/nginx/nginx.dev.conf"
grep -q 'zone=usesend_webhook:10m rate=10r/s' "$root_dir/nginx/nginx.conf"
grep -q 'location = /api/v1/webhooks/usesend' "$root_dir/nginx/snippets/api.conf"
grep -q 'location = /api/webhooks/usesend' "$root_dir/nginx/snippets/api.conf"
grep -q 'client_max_body_size 300k' "$root_dir/nginx/snippets/api.conf"
grep -q 'limit_req zone=usesend_webhook burst=20 nodelay' "$root_dir/nginx/snippets/api.conf"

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
