import { createCapabilityCatalogue } from "./registry.js";

export const CAPABILITY_CATALOGUE_VERSION = "v1";
export const CAPABILITY_CATALOGUE_ENTRIES = Object.freeze([
  Object.freeze({
    id:"worklife_os", kind:"os", jurisdictions:Object.freeze(["ZA"]),
    label:"WorkLife OS", status:"coming_soon",
    hint:"All South African working-life journeys.",
    description:Object.freeze({en:"Support across the working life journey, from job search and employment administration through workplace issues, benefits and retirement."})
  }),
  Object.freeze({
    id:"gov_services_os", kind:"os", open_scope:true, jurisdictions:Object.freeze(["ZA"]),
    label:"Government Services OS", status:"coming_soon",
    hint:"All SA government services, including unlisted ones.",
    description:Object.freeze({en:"One entry point for South African government departments, authorities, institutions and public services, including services not yet individually listed."})
  }),
  Object.freeze({
    id:"professional_os", kind:"os", jurisdictions:Object.freeze(["ZA"]),
    label:"Professional OS", status:"coming_soon",
    hint:"Professional practice and organisational work.",
    description:Object.freeze({en:"Support for professional practices and organisations, including clients, projects, teams, resources, commitments, budgets, deadlines and operational intelligence."})
  }),
  Object.freeze({
    id:"trades_os", kind:"os", jurisdictions:Object.freeze(["ZA"]),
    label:"Trades OS", status:"coming_soon",
    hint:"Trades, artisans and trade-business operations.",
    description:Object.freeze({en:"Support for tradespeople and trade businesses, including enquiries, quotations, jobs, scheduling, materials, labour, costing, invoices and business performance."})
  }),
  Object.freeze({
    id:"tenders_os", kind:"os", jurisdictions:Object.freeze(["ZA"]),
    label:"Tenders OS", status:"coming_soon",
    hint:"Discover and prepare tender opportunities.",
    description:Object.freeze({en:"Discover legitimate tender opportunities, understand requirements and eligibility, prepare documents, assemble submissions and track deadlines. Opportunities and eligibility are never invented."})
  }),
  Object.freeze({
    id:"marketplace_os", kind:"os", jurisdictions:Object.freeze(["ZA"]),
    label:"Marketplace OS", status:"coming_soon",
    hint:"Find merchants, products and services to buy.",
    description:Object.freeze({en:"Discover merchants and compare goods or services across food, groceries, retail, hardware and other legitimate providers, then prepare orders for user approval."})
  }),
  Object.freeze({
    id:"chief_of_staff", kind:"capability", serves:Object.freeze(["professional_os","trades_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"Chief of Staff", status:"coming_soon",
    hint:"Delegated operations and team coordination.",
    description:Object.freeze({en:"A Chief of Staff capability for organisations with staff, delegated roles and agents operating under defined authority and oversight, supported by Core-computed operational intelligence."})
  }),
  Object.freeze({
    id:"cv_and_applications", kind:"destination", serves:Object.freeze(["worklife_os","professional_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"CV and job applications", status:"intake_only",
    hint:"CVs and job applications.",
    description:Object.freeze({en:"I can start a CV or job-application request and ask for the details. Creating and submitting documents is not yet available."})
  }),
  Object.freeze({
    id:"email_assistant", kind:"destination", serves:Object.freeze(["worklife_os","professional_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"Email assistant", status:"unconfigured",
    hint:"Read and draft email with account permission.",
    description:Object.freeze({en:"Email reading and draft preparation require a connected mailbox and explicit permission. This capability is not configured yet."})
  }),
  Object.freeze({
    id:"nsfas", kind:"destination", serves:Object.freeze(["gov_services_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"NSFAS", status:"coming_soon",
    hint:"NSFAS student funding services.",
    description:Object.freeze({en:"Support for NSFAS student funding processes is coming soon."})
  }),
  Object.freeze({
    id:"sassa", kind:"destination", serves:Object.freeze(["gov_services_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"SASSA", status:"coming_soon",
    hint:"SASSA social assistance services.",
    description:Object.freeze({en:"Support for SASSA social assistance processes is coming soon."})
  }),
  Object.freeze({
    id:"home_affairs", kind:"destination", serves:Object.freeze(["gov_services_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"Home Affairs", status:"coming_soon",
    hint:"Home Affairs, identity and immigration services.",
    description:Object.freeze({en:"Support for Home Affairs identity, passport and immigration processes is coming soon. Authentication and OTPs remain directly between the user and the authority."})
  }),
  Object.freeze({
    id:"municipal_services", kind:"destination", serves:Object.freeze(["gov_services_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"Municipal services", status:"coming_soon",
    hint:"Municipal services and local government processes.",
    description:Object.freeze({en:"Support for municipal services and local-government processes is coming soon."})
  }),
  Object.freeze({
    id:"sars_business_admin", kind:"destination", serves:Object.freeze(["gov_services_os","professional_os","trades_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"SARS and business administration", status:"coming_soon",
    hint:"Tax and business administration services.",
    description:Object.freeze({en:"Support for tax and business-administration processes, including relevant government services, is coming soon."})
  }),
  Object.freeze({
    id:"accommodation", kind:"destination", serves:Object.freeze(["marketplace_os","worklife_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"Accommodation", status:"coming_soon",
    hint:"Accommodation discovery and booking preparation.",
    description:Object.freeze({en:"Discover accommodation and prepare booking choices for user approval. Booking availability and completion are only confirmed through supported providers."})
  }),
  Object.freeze({
    id:"food_and_groceries", kind:"destination", serves:Object.freeze(["marketplace_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"Food and groceries", status:"coming_soon",
    hint:"Food, takeaway, restaurants, groceries and orders.",
    description:Object.freeze({en:"Discover food and grocery merchants, including legitimate click-and-collect options, and prepare orders for user approval."})
  }),
  Object.freeze({
    id:"travel_bookings", kind:"destination", serves:Object.freeze(["marketplace_os","worklife_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"Travel bookings", status:"coming_soon",
    hint:"Bus, flight and travel booking preparation.",
    description:Object.freeze({en:"Discover travel options such as bus and flight journeys and prepare booking choices. A booking is not confirmed unless a supported provider confirms it."})
  }),
  Object.freeze({
    id:"ccma_help", kind:"destination", serves:Object.freeze(["worklife_os","gov_services_os"]), jurisdictions:Object.freeze(["ZA"]),
    label:"CCMA help", status:"coming_soon",
    hint:"CCMA information and dispute preparation only.",
    description:Object.freeze({en:"Help organise facts and prepare information for CCMA processes. This is preparation support only, not legal advice, representation or a substitute for a qualified professional."})
  })
]);
export const CAPABILITY_CATALOGUE = createCapabilityCatalogue(CAPABILITY_CATALOGUE_ENTRIES);
