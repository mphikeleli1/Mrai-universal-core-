# Candidate matching profile — synthetic implementation boundary

## Purpose

Assemble the exact input required by deterministic vacancy matching from two sources:
- the candidate's **confirmed private CV** for skills and qualifications;
- explicit candidate statements for experience, current location and job preferences.

## Rules

- A CV must be in `CANDIDATE_CONFIRMED_PRIVATE` state, with `confirm_correct` and review text that exactly matches the draft.
- Only skills already included in the confirmed CV are used. The CV builder excludes suggestions the candidate rejected.
- Experience years and location are explicit candidate inputs. The helper never estimates experience from dates, job descriptions or CV wording.
- Preferred locations, work arrangements and employment types are candidate inputs. Empty preference arrays mean no preference was supplied; they do not create a preference.
- Candidate claims are not independently verified. Provenance is returned alongside the matching input.
- The result is an internal matching input only. It is not a CV export, vacancy recommendation, application approval or submission instruction.
- Candidate identity is supplied by the trusted Core; this helper does not authenticate a WhatsApp number or establish ownership.

## Scope

Pure deterministic helper and synthetic tests only. No real candidate records, storage, runtime registration, WhatsApp, vacancy fetching, employer contact, migration, deployment, live activation or spending. Any future live profile handling remains subject to the separate identity, privacy, retention and Jobs activation prerequisites.
