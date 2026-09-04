// AlphaTrade Buyers Portal – C4 System Context
// Evidence: README.md, AGENTS.md, docker-compose.yml, docs/PROJECT_FEATURES.md
// Date: 2026-09-04
// Skills: system-modeler + c4model

workspace "AlphaTrade Buyers Portal" {

    model {

        // ── Actors ──────────────────────────────────────────────
        buyer = person "Buyer" "Wholesale buyer who browses catalog, places orders, and tracks order history"
        admin = person "Admin" "Distributor staff who approves buyers, manages catalog, and processes orders"
        superAdmin = person "Super Admin" "Elevated operator with user management, system oversight, and support access"

        // ── System Boundary ─────────────────────────────────────
        portal = softwareSystem "AlphaTrade Buyers Portal" "B2B wholesale ordering platform for the Sri Lankan market"

        // ── External Systems ────────────────────────────────────
        usesend = softwareSystem "UseSend API" "Primary transactional email delivery gateway"
        resend = softwareSystem "Resend" "Fallback email delivery provider"
        textlk = softwareSystem "Text.lk" "SMS delivery for buyer OTP, invoice links, and broadcasts"
        cloudflare = softwareSystem "Cloudflare" "CDN, DDoS protection, and Tunnel for production traffic"
        gemini = softwareSystem "Google Gemini" "AI product image enhancement"
        azureMAI = softwareSystem "Azure MAI" "Microsoft Foundry image editing (alternative provider)"

        // ── Relationships ───────────────────────────────────────
        buyer -> portal "Browses catalog, places orders, tracks history (en/si/ta)"
        admin -> portal "Approves buyers, manages catalog, fulfils orders"
        superAdmin -> portal "User management, system settings, audit, health, support"

        portal -> usesend "Sends transactional email (primary)"
        portal -> resend "Sends transactional email (fallback)"
        portal -> textlk "Sends SMS (buyer OTP, invoices, broadcasts)"
        portal -> cloudflare "Production traffic via Tunnel to 127.0.0.1:8081"
        portal -> gemini "Product image enhancement (Flash Lite/Flash)"
        portal -> azureMAI "Image editing (MAI alternative)"
    }

    views {
        systemContext portal "SystemContext" {
            include *
            autoLayout LR
            title "AlphaTrade Buyers Portal – System Context (L1)"
        }
    }
}
