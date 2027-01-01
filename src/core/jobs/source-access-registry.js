const SOURCES = Object.freeze([
  Object.freeze({
    id: "za_gov_jobs_directory",
    label: "South African Government jobs directory",
    sourceType: "OFFICIAL_GOVERNMENT",
    homepage: "https://www.gov.za/about-government/government-jobs",
    discoveryMode: "OFFICIAL_DIRECTORY",
    automationStatus: "NOT_AUTHORISED",
    verificationRule: "VERIFY_AT_ORIGINATING_DEPARTMENT",
    notes: "Directory of official department vacancy pages and the DPSA Public Service Vacancy Circular."
  }),
  Object.freeze({
    id: "za_dpsa_public_service_vacancy_circular",
    label: "DPSA Public Service Vacancy Circular",
    sourceType: "OFFICIAL_GOVERNMENT",
    homepage: "https://www.dpsa.gov.za/",
    discoveryMode: "OFFICIAL_DOCUMENT",
    automationStatus: "NOT_AUTHORISED",
    verificationRule: "RECHECK_WITH_ADVERTISING_DEPARTMENT",
    notes: "Official circular is a discovery document; DPSA states that enquiries must go to the advertising department."
  }),
  Object.freeze({
    id: "za_employment_labour_vacancies",
    label: "Department of Employment and Labour vacancies",
    sourceType: "OFFICIAL_GOVERNMENT",
    homepage: "https://www.labour.gov.za/Vacancies/Pages/Vacancies-List.aspx",
    discoveryMode: "OFFICIAL_LISTING",
    automationStatus: "NOT_AUTHORISED",
    verificationRule: "RECHECK_ORIGIN_AND_CLOSING_DATE",
    notes: "Official vacancy listing. An empty or unavailable listing must produce no vacancy records."
  }),
  Object.freeze({
    id: "za_essa",
    label: "Employment Services of South Africa",
    sourceType: "OFFICIAL_GOVERNMENT",
    homepage: "https://essa.labour.gov.za/",
    discoveryMode: "GUIDED_HANDOFF",
    automationStatus: "NOT_AUTHORISED",
    verificationRule: "CANDIDATE_COMPLETES_AUTHORITY_HANDOFF",
    notes: "Government employment-services platform; no supported automated vacancy interface has been established."
  }),
  Object.freeze({
    id: "za_pnet",
    label: "Pnet",
    sourceType: "JOB_BOARD",
    homepage: "https://www.pnet.co.za/",
    discoveryMode: "MANUAL_LINK_ONLY",
    automationStatus: "BLOCKED_PENDING_WRITTEN_PERMISSION",
    verificationRule: "INDEPENDENT_EMPLOYER_CONFIRMATION_REQUIRED",
    notes: "Pnet terms prohibit automated bots, crawlers, scraping and extraction without prior written consent."
  }),
  Object.freeze({
    id: "za_careers24",
    label: "Careers24",
    sourceType: "JOB_BOARD",
    homepage: "https://www.careers24.com/",
    discoveryMode: "MANUAL_LINK_ONLY",
    automationStatus: "NOT_ESTABLISHED",
    verificationRule: "INDEPENDENT_EMPLOYER_CONFIRMATION_REQUIRED",
    notes: "No supported vacancy API, feed or permission for automated extraction has been established."
  }),
  Object.freeze({
    id: "za_indeed",
    label: "Indeed South Africa",
    sourceType: "JOB_BOARD",
    homepage: "https://za.indeed.com/",
    discoveryMode: "MANUAL_LINK_ONLY",
    automationStatus: "BLOCKED_PENDING_WRITTEN_PERMISSION",
    verificationRule: "INDEPENDENT_EMPLOYER_CONFIRMATION_REQUIRED",
    notes: "Indeed terms prohibit unauthorised automated access and automated application activity outside official vendors and tooling."
  }),
  Object.freeze({
    id: "za_linkedin_jobs",
    label: "LinkedIn Jobs South Africa",
    sourceType: "JOB_BOARD",
    homepage: "https://za.linkedin.com/jobs",
    discoveryMode: "MANUAL_LINK_ONLY",
    automationStatus: "BLOCKED_PENDING_WRITTEN_PERMISSION",
    verificationRule: "INDEPENDENT_EMPLOYER_CONFIRMATION_REQUIRED",
    notes: "LinkedIn prohibits third-party scraping software, bots and unauthorised automated activity; use only permitted user-facing access."
  }),
  Object.freeze({
    id: "za_jobmail",
    label: "Job Mail",
    sourceType: "JOB_BOARD",
    homepage: "https://www.jobmail.co.za/",
    discoveryMode: "MANUAL_LINK_ONLY",
    automationStatus: "BLOCKED_PENDING_WRITTEN_PERMISSION",
    verificationRule: "INDEPENDENT_EMPLOYER_CONFIRMATION_REQUIRED",
    notes: "Job Mail's acceptable-use policy prohibits scraping or copying adverts/data without prior written consent."
  })
]);

const BY_ID = new Map(SOURCES.map(source => [source.id, source]));

function freezeResult(value) {
  return Object.freeze(value);
}

/** Return a source descriptor, or null when the source is not registered. */
export function getVacancySource(sourceId) {
  if (typeof sourceId !== "string") return null;
  return BY_ID.get(sourceId) ?? null;
}

/** Return the immutable, reviewed source directory. */
export function listVacancySources() {
  return SOURCES;
}

/**
 * Automation is denied unless a future, separately reviewed source-specific
 * connector changes the registry. A public URL is not an automation grant.
 */
export function evaluateVacancySourceAccess(sourceId) {
  const source = getVacancySource(sourceId);
  if (!source) {
    return freezeResult({
      sourceId: typeof sourceId === "string" ? sourceId : null,
      status: "UNKNOWN_SOURCE",
      automatedAccessAllowed: false,
      reason: "SOURCE_NOT_REGISTERED"
    });
  }
  const blocked = source.automationStatus === "BLOCKED_PENDING_WRITTEN_PERMISSION";
  return freezeResult({
    sourceId: source.id,
    status: blocked ? "BLOCKED_PENDING_WRITTEN_PERMISSION" : "MANUAL_OR_GUIDED_ONLY",
    automatedAccessAllowed: false,
    reason: blocked ? "WRITTEN_PERMISSION_REQUIRED" : "NO_APPROVED_AUTOMATED_ACCESS_METHOD"
  });
}

export const VACANCY_SOURCE_ACCESS_POLICY = Object.freeze({
  publicPageDoesNotGrantAutomationPermission: true,
  automatedAccessRequiresReviewedSourceSpecificConnector: true,
  jobBoardsRequireIndependentEmployerConfirmation: true,
  unknownSourcesAreDenied: true,
  candidateCredentialsAreNeverCollectedBySourceAdapters: true
});
