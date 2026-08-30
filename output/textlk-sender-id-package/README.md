# Text.lk Sender ID Package

This folder is the current **sender-ID application/NOC evidence package** for
ALPHA TRADE CENTRE (PVT) LTD. It is not an API credential bundle and does not
prove that Text.lk approved or activated the sender ID. Runtime SMS remains
disabled unless production sets `SMS_PROVIDER=textlk` with a valid
deployment-secret token and an approved `TEXTLK_SENDER_ID`.

Text.lk is the portal's SMS gateway (when `SMS_PROVIDER=textlk` is explicitly
enabled): buyer phone OTP, order-approval invoice download links, and the
mandatory promotional broadcast channel all route through it.
Admin verification is session-bound email OTP, and Super Admin uses a separate
email OTP elevation. Email OTP and all other email use the auth-service's
selected Resend HTTPS or SMTP provider; they are unrelated to this package. Do
not add API tokens, passwords, OTP values, or provider credentials here.

## Current portal context (main release candidate)

The Buyer Portal now presents phone verification through an accessible
segmented six-digit OTP control with paste and keyboard navigation. This is a
frontend usability change only: it does not enable Text.lk, approve a sender
ID, change the SMS API contract, or prove delivery. Runtime SMS still requires
the server-side `SMS_PROVIDER=textlk`, a deployment-secret API token, and an
approved sender ID. The package below remains supporting application evidence,
not an operational configuration source.

## Documents

- `documents/textlk_sender_id_noc_alpha_trade_centre_stamped.pdf` - completed NOC with company details, Business Owner signature, and blue company stamp.
- `documents/textlk_sender_id_noc_alpha_trade_centre.pdf` - fillable NOC version without the final signature/stamp treatment.

## Assets

- `assets/alpha-trade-centre-blue-logo-stamp.png` - final transparent blue company stamp.
- `assets/alpha-trade-centre-blue-logo-stamp-source.png` - green-background generation source.
- `assets/alpha-trade-centre-private-company-stamp.png` - transparent red company-stamp variant.
- `assets/alpha-trade-centre-private-company-stamp-source.png` - green-background generation source.
- `assets/mohamed-siraj-abdul-gaffoor-signature.png` - cropped transparent signature supplied for the NOC.
- `assets/atc-logo-transparent.png` - transparent ATC logo.
- `assets/atc-logo-white.png` - white-background ATC logo.

## Submission context

- Applicant/company: ALPHA TRADE CENTRE (PVT) LTD.
- The stamped document includes the Business Owner signature and supplied
  transparent blue company stamp.
- Submit the NOC and only supporting company/identity documents requested by
  Text.lk through its approved channel.
- Record approval and the exact sender ID in deployment operations, not in this
  artifact directory; secrets remain in the production environment only.
