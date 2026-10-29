# Pull request checklist

## Change summary

- Behavioral scope:
- Risk and rollback notes:
- Migration or API contract impact: None / describe below
- Migration safety result: No migration / revision, classification, and checker output
- High-risk recovery-controlled release evidence: Not applicable / Recovery Point and validation IDs

## Verification

- Tests run:
- Coverage or changed-line evidence:
- Documentation updated:
- Production data used: None / describe approved isolated evidence below
- No production data, credentials, or provider payloads were used:

## Release safety

- [ ] Full release gates remain blocking; no retry, coverage, warning, or quarantine policy was weakened.
- [ ] Any deployment request is explicit and follows the exact Release Gate → Production CD SHA path.
- [ ] Critical-path reviewers are assigned through CODEOWNERS.
