# Sinhala and Tamil Localization Glossary

Use this glossary as the review baseline for approved Sinhala and Tamil
terminology in the Buyer and Admin portals. It does not hold the translation keys
themselves (`packages/shared/src/i18n/translations.ts`) or the manual acceptance
journey ([Translation UAT checklist](./TRANSLATION_UAT_CHECKLIST.md)).

This glossary is the review baseline for Buyer and Admin portal translations.
Super Admin is pinned to English by `<LanguageProvider fixedLanguage="en">`; the
shared locale provider is implemented and its English-only dictionaries are an
intentional product decision, not pending work.

| English concept       | Sinhala                   | Tamil                               | Usage                                                                 |
| --------------------- | ------------------------- | ----------------------------------- | --------------------------------------------------------------------- |
| Cart                  | කාට් එක                   | கார்ட்                              | Use for the buyer's shopping cart.                                    |
| Order                 | ඇණවුම                     | ஆர்டர்                              | Use for a buyer purchase and its lifecycle.                           |
| Account               | ගිණුම                     | கணக்கு                              | Use for a portal or buyer account.                                    |
| Submitted             | ඉදිරිපත් කර ඇත            | சமர்ப்பிக்கப்பட்டது                 | Initial order state awaiting review.                                  |
| Approved              | අනුමත කර ඇත               | அங்கீகரிக்கப்பட்டது                 | Admin-approved order or application.                                  |
| Rejected              | ප්‍රතික්ෂේප කර ඇත         | நிராகரிக்கப்பட்டது                  | Decision that does not permit processing.                             |
| Processing            | සැකසෙමින් පවතී            | செயலாக்கத்தில்                      | Approved order being prepared.                                        |
| Dispatched            | බෙදාහැරීමට පිටත් කර ඇත    | விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது | Order handed to delivery.                                             |
| Delivered             | භාර දී ඇත                 | வழங்கப்பட்டுள்ளது                   | Delivery completed.                                                   |
| Cancelled             | අවලංගු කර ඇත              | ரத்து செய்யப்பட்டது                 | Cancellation permitted by the lifecycle rules.                        |
| Buyer                 | ගැනුම්කරු                 | வாங்குபவர்                          | Use `வாங்குபவர்` consistently; do not use `வாங்குநர்`.                |
| Admin                 | Admin                     | Admin                               | Keep the familiar product role name unchanged.                        |
| Business account      | ව්‍යාපාර ගිණුම            | வணிகக் கணக்கு                       | Registered buyer organization.                                        |
| Product               | නිෂ්පාදනය                 | தயாரிப்பு                           | Catalog item.                                                         |
| Category              | ප්‍රවර්ගය                 | வகை                                 | Catalog grouping; `කාණ්ඩය` is reserved for a source-defined group.    |
| Delivery              | බෙදාහැරීම                 | விநியோகம்                           | Use for delivery service, policy, and status copy.                    |
| Delivery address      | බෙදාහැරීමේ ලිපිනය         | விநியோக முகவரி                      | Destination supplied with an order.                                   |
| Portal (proper label) | පෝර්ටලය                   | போர்டல்                             | Keep for named product labels such as “Buyer Portal”.                 |
| Portal (prose)        | ද්වාරය / පෝර්ටලය          | தளம்                                | Prefer a natural sentence, using `தளம்` for Tamil prose.              |
| Email                 | ඊමේල්                     | மின்னஞ்சல்                          | Use this practical term in UI and mail copy.                          |
| Email queue           | යැවීමට නියමිත ඊමේල් පෝලිම | அனுப்ப வேண்டிய மின்னஞ்சல் வரிசை     | Queue of emails waiting to be sent.                                   |
| Notification          | දැනුම්දීම                 | அறிவிப்பு                           | Use for in-app, SMS, and campaign notices.                            |
| Verification code     | සත්‍යාපන කේතය             | சரிபார்ப்புக் குறியீடு              | OTP or email verification code.                                       |
| Technical report      | තාක්ෂණික වාර්තාව          | தொழில்நுட்ப அறிக்கை                 | Buyer-facing feedback diagnostics and attached technical information. |

Use plain, professional Sri Lankan software language. Keep `Admin`, `Super Admin`,
`OTP`, `SMS`, `SKU`, `API`, brand names, URLs, codes, identifiers, product names,
reasons, and other user-entered values unchanged; translate the surrounding
wording naturally. Prefer familiar terms such as `කාට් එක` / `கார்ட்` for Cart,
`ඇණවුම` / `ஆர்டர்` for Order, and `ගිණුම` / `கணக்கு` for Account. Use natural
sentence forms when a term takes a case ending, for example `ஆர்டரை` in a Tamil
sentence, while preserving the approved base term. Avoid literal translations
such as a basket, outbox, or broadcast when a practical product term is clearer.

Support session uses `සහාය සැසිය` / `உதவி அமர்வு`. The support banner's
`{name}` value (including user identity/role/ID) stays unchanged. Instructions
referring back to Super Admin retain its English **Open as** control label;
the Buyer/Admin banner and session-end explanations are localized.
For lifecycle copy, use the full forms `අනුමත කර ඇත`, `බෙදාහැරීමට පිටත් කර ඇත`,
`භාර දී ඇත`, `අවලංගු කර ඇත`, `அங்கீகரிக்கப்பட்டது`,
`விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது`, `வழங்கப்பட்டுள்ளது`, and
`ரத்து செய்யப்பட்டது`; compact badges may shorten these only when the UI context
is unambiguous. Feedback diagnostics should say technical information, report
files, or additional error details rather than artwork or developer-only “stack
traces”. Email greetings without a recipient name must end at the greeting
(`ආයුබෝවන්,` / `வணக்கம்,`). Legacy `shipped` UI values use the same localized
wording as `dispatched`.
Translations are reviewed for Unicode NFC normalization, correct Sinhala/Tamil
script, no unintended English leakage in critical labels, and no machine-generated
copy. Super Admin remains English-only as a portal surface by an explicit
`fixedLanguage="en"` pin; its English terms are
an intentional exception to the Buyer/Admin localization baseline.
