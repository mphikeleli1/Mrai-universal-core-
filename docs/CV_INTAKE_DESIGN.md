# CV Intake: Design

**Status:** PROPOSED. Documentation only. It authorises no code, migration, deployment or collection of real CVs. Everything here needs B's approval. Items marked COUNSEL need a privacy lawyer.

## 1. What it does

A job seeker sends their CV on WhatsApp. We read it, show them what we understood, and save it only after they confirm. This is the first step of the job-seeker feature. Matching, applying and tracking come later.

## 2. What the current code does today

- A document sent on WhatsApp is recorded only as type, file name and size, and marked unsupported. The file is never downloaded (`src/infrastructure/channel/green-api.js`).
- Only approved senders on individual chats get through. Groups are ignored.
- Replies are text only.
- Work after the webhook reply has about 26 seconds (`src/worker.js`).
- Sealed content is stored in `protected_payloads` with an owner, a purpose and an expiry. The P2 erase function can blank it (`migrations/0010_erasure.sql`).
- The only profile data so far is a preferred name (`migrations/0009_user_profile.sql`).

This design has not yet checked the interpreter code or the Green API file-download call. Both must be checked before building.

## 3. The flow, step by step

1. **Notice first.** Before the first CV, the person gets a short message with what we keep, for how long (P3), and how to delete it (P4). They must reply yes before we accept a file.
2. **Receive.** They send a PDF or Word file. Anything else gets a polite text reply asking for PDF or Word.
3. **Check.** We check file type and size against a limit. Proposed limit: 5 MB. B to confirm.
4. **Download.** A new step fetches the file from the provider. It runs in the scheduled sweep or a background step, not inside the webhook reply.
5. **Read.** We pull out text, then pick out name, contact details, skills, work history, education and languages.
6. **Confirm.** We send a short text summary and ask the person to correct it or reply yes.
7. **Save.** Only after yes, the details are stored as sealed content with purpose `cv_profile`.
8. **Discard.** The downloaded file and raw text are removed once the confirmed details are saved, unless B decides to keep the original file.

If the person says no or does not reply, nothing is saved and the temporary copy is removed.

## 4. Rules

- The feature is behind a new setting, `CV_INTAKE`, which is off by default.
- CV content is never written to logs. Logs hold only counts, outcomes and timings.
- CV content is stored only as sealed payloads, so the P4 delete command and the P3 retention job can erase it through the same path.
- We do not ask for ID numbers, health details, religion, race or children's details. If a CV contains them, we do not store them. COUNSEL to confirm.
- Real people's CVs are not used until privacy work is approved. Tests use fake CVs only.

## 5. Open questions

- **Where the AI reads the CV.** Sending CV text to an outside AI provider may be a cross-border transfer under POPIA section 72. B and COUNSEL to decide the provider and region.
- **Keep the original file or not.** Proposed: do not keep it.
- **Accepted file types and size limit.** Proposed: PDF and Word, 5 MB.
- **Provider download call.** To be checked in Green API documentation.
- **Interpreter fit.** To be checked against the existing interpreter code.

## 6. Build order (later, each its own PR)

1. Database tables and the setting, off by default.
2. Fake-CV test set and a reader that runs offline.
3. Download step and confirmation conversation, tested with fake CVs.
4. Switch on for B's own test number only, after privacy approval.
