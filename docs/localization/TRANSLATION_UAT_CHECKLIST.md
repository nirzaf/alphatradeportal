# Sinhala and Tamil Translation UAT Checklist

Use this checklist with a real Buyer and Admin account before a localized
release. Record the tested language, browser, viewport, release SHA, and date.

- [ ] At a narrow phone width check the Buyer filter actions and section search
      in Admin. In Marketing Hub use **All tools** to open Quick Publish.
      Check the optional note, short-note feedback and review step in both
      languages. Cancel before publication.
- [ ] Switch Buyer language to Sinhala and verify navigation, auth, catalog,
      cart, checkout, orders, notifications, and account settings.
- [ ] Switch Buyer language to Tamil and repeat the same journey.
- [ ] Use Super Admin Open as with Tamil/Sinhala users. Verify the support
      banner, real-account warning, session-end button, and expired-session
      screen use the selected user's language while identity placeholders stay
      unchanged; the original Super Admin dashboard remains English.
- [ ] Verify order states `submitted`, `approved`, `processing`, `dispatched`,
      `delivered`, `rejected`, and `cancelled` display in the selected language.
- [ ] Add a product with Tamil and Sinhala name/pack/category values. Verify the
      cart displays the selected-language name and pack, including image alt text,
      remove/quantity labels, and the removal confirmation.
- [ ] Open Saved Products in both languages. Verify the product name, category,
      card text, and accessible card label use stored translations and fall back
      field-by-field to English when one field is missing.
- [ ] Verify Admin language tabs edit and save product/category translations.
- [ ] Verify Admin business-content translations are editable and appear in the
      Buyer portal without changing canonical values.
- [ ] Verify in-app notification title/body variables are localized for both
      Buyer and Admin recipients, including order numbers, business names, and
      reasons. Confirm an unknown translation key shows the server-provided
      English fallback rather than `[missing:...]`.
- [ ] Verify feedback consent copy in Tamil and Sinhala mentions screenshots,
      technical information, masked contact details, and acknowledgement that
      the submission is understood and accepted.
- [ ] Verify the feedback diagnostic summary uses plain technical-report and
      detailed-error wording, without developer-only stack-trace terminology or
      a misleading zero count before the absent-state label.
- [ ] Verify order, application, campaign, OTP, password-reset, and account
      status email/SMS messages use the recipient preference where available.
- [ ] Verify email templates without a name use `ආයුබෝවන්,` / `வணக்கம்,` greeting
      lines without an inserted pronoun, and preserve every code, URL, order
      number, reason, and product name.
- [ ] Verify missing or unsupported translations fall back to English and do
      not show blank labels, replacement glyphs, or raw translation keys.
- [ ] Compare the same order status in the Buyer UI, notification, email, and
      SMS channels and confirm the Sinhala/Tamil terminology is consistent.
- [ ] Verify keyboard navigation, responsive layout, and readable line wrapping
      for Sinhala and Tamil on mobile and desktop.
- [ ] Attach screenshots and note any glossary exceptions for product approval.

## UAT record

Record one row for each language and surface. A native Sinhala/Tamil reviewer
must sign off the wording before the release is considered linguistically
approved; automated tests confirm wiring and fallback behavior but do not replace
that review.

| Language | Surface / journey | Browser + viewport | Release SHA | Date | Reviewer | Result / notes |
| -------- | ----------------- | ------------------ | ----------- | ---- | -------- | -------------- |
|          |                   |                    |             |      |          |                |
|          |                   |                    |             |      |          |                |

Required evidence: screenshots for cart, Saved Products, notifications, and
feedback consent in both locales; one email/SMS sample per channel; and any
intentional glossary exception.

Automated prerequisites: `pnpm run check:i18n`, backend non-integration tests,
auth-service typecheck/tests, frontend typechecks, `pnpm run check:docs`, and
`pnpm run check:api-contract` must pass before UAT is scheduled.
