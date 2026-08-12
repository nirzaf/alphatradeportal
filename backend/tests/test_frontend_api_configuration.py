from pathlib import Path


REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


def test_production_frontends_derive_and_verify_the_api_hostname():
    dockerfile = (REPOSITORY_ROOT / "nginx" / "Dockerfile").read_text(encoding="utf-8")

    assert 'resolved_api_url="${VITE_API_URL:-https://api.${VITE_BASE_DOMAIN}/api}"' in dockerfile
    assert dockerfile.count('grep -RqsF "$resolved_api_url"') == 3


def test_every_public_portal_has_a_same_origin_api_fallback():
    nginx = (REPOSITORY_ROOT / "nginx" / "nginx.conf").read_text(encoding="utf-8")

    # Buyer, Admin, Super Admin, and the dedicated API host each expose the
    # proxy in HTTP and HTTPS.
    assert nginx.count("include /etc/nginx/snippets/api.conf;") == 8


def test_frontends_do_not_bypass_the_shared_api_base():
    direct_same_origin_call = 'fetch(`/api/'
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
