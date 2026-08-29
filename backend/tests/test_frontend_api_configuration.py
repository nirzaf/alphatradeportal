from pathlib import Path

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


def test_production_frontends_default_to_the_same_origin_api_proxy():
    dockerfile = (REPOSITORY_ROOT / "nginx" / "Dockerfile").read_text(encoding="utf-8")

    assert "COPY tsconfig.json ./tsconfig.json" in dockerfile
    assert 'resolved_api_url="${VITE_API_URL:-/api}"' in dockerfile
    assert 'case "$resolved_api_url" in /api|https://*/api|http://localhost*/api)' in dockerfile
    assert dockerfile.count('grep -RqsF "$resolved_api_url"') == 3


def test_every_public_portal_has_a_same_origin_api_fallback():
    nginx = (REPOSITORY_ROOT / "nginx" / "nginx.conf").read_text(encoding="utf-8")

    # Buyer, Admin, Super Admin, and the dedicated API host each expose the
    # proxy in HTTP and HTTPS.
    assert nginx.count("include /etc/nginx/snippets/api.conf;") == 8


def test_legacy_buyer_invoice_links_redirect_to_the_pdf_api():
    static_locations = (REPOSITORY_ROOT / "nginx" / "snippets" / "static.conf").read_text(
        encoding="utf-8"
    )
    development_nginx = (REPOSITORY_ROOT / "nginx" / "nginx.dev.conf").read_text(encoding="utf-8")

    for configuration in (static_locations, development_nginx):
        assert "location ~ ^/invoices/(.+)$" in configuration
        assert "return 302 /api/v1/invoices/$1;" in configuration


def test_auth_proxy_precedes_general_api_proxy_and_forwards_https_scheme():
    nginx = (REPOSITORY_ROOT / "nginx" / "snippets" / "api.conf").read_text(encoding="utf-8")

    auth_location = nginx.index("location ^~ /api/auth/")
    general_api_location = nginx.index("location /api/")
    assert auth_location < general_api_location
    assert "proxy_set_header X-Forwarded-Proto $fwd_proto;" in nginx


def test_frontends_do_not_bypass_the_shared_api_base():
    direct_same_origin_call = "fetch(`/api/"
    frontend_roots = [
        REPOSITORY_ROOT / "buyers-frontend" / "src",
        REPOSITORY_ROOT / "admin-frontend" / "src",
        REPOSITORY_ROOT / "super-admin-frontend" / "src",
    ]

    offenders = []
    for frontend_root in frontend_roots:
        for source_file in frontend_root.rglob("*.ts*"):
            if direct_same_origin_call in source_file.read_text(encoding="utf-8"):
                offenders.append(source_file.relative_to(REPOSITORY_ROOT).as_posix())

    assert offenders == []
