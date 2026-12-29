import { createCapabilityCatalogue } from "./registry.js";

export const CAPABILITY_CATALOGUE_VERSION = "v1";
export const CAPABILITY_CATALOGUE_ENTRIES = Object.freeze([
  Object.freeze({
    id:"cv_and_applications",
    label:"CV and job applications",
    status:"intake_only",
    description:Object.freeze({
      en:"I can start a CV request and ask you for the details. Building the CV is coming soon."
    })
  })
]);
export const CAPABILITY_CATALOGUE = createCapabilityCatalogue(CAPABILITY_CATALOGUE_ENTRIES);
