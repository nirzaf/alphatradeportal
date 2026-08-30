# Sinhala and Tamil Translation UAT Checklist

Use this checklist with a real Buyer and Admin account before a localized
release. Record the tested language, browser, viewport, release SHA, and date.

- [ ] Switch Buyer language to Sinhala and verify navigation, auth, catalog,
      cart, checkout, orders, notifications, and account settings.
- [ ] Switch Buyer language to Tamil and repeat the same journey.
- [ ] Verify order states `submitted`, `approved`, `processing`, `dispatched`,
      `delivered`, `rejected`, and `cancelled` display in the selected language.
- [ ] Verify product name, pack, description, and category translations use
      stored catalog translations and fall back field-by-field to English.
- [ ] Verify Admin language tabs edit and save product/category translations.
- [ ] Verify Admin business-content translations are editable and appear in the
      Buyer portal without changing canonical values.
- [ ] Verify in-app notification title/body variables are localized for both
      Buyer and Admin recipients.
- [ ] Verify order, application, campaign, OTP, password-reset, and account
      status email/SMS messages use the recipient preference where available.
- [ ] Verify missing or unsupported translations fall back to English and do
      not show blank labels, replacement glyphs, or raw translation keys.
- [ ] Verify keyboard navigation, responsive layout, and readable line wrapping
      for Sinhala and Tamil on mobile and desktop.
- [ ] Attach screenshots and note any glossary exceptions for product approval.

Automated prerequisites: `pnpm run check:i18n`, backend non-integration tests,
auth-service typecheck/tests, frontend typechecks, `pnpm run check:docs`, and
`pnpm run check:api-contract` must pass before UAT is scheduled.
