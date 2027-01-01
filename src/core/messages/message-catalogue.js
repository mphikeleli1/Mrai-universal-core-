export const MESSAGES = Object.freeze({
  received_test: "Got your message. I haven't started anything yet.",
  unsupported_media: "I can't read voice notes or pictures yet. Please type your message.",
  clarification_fallback: "Can you tell me a bit more about what you need?",
  reply_fallback: "Sorry, I can't show that clearly right now. Send Hi to see what I can help with.",
  failure_allowance: "I can't help with that right now. Nothing was started or changed. Please try again later.",
  failure_timeout: "That took too long. Nothing was started or changed. Please try again.",
  failure_understand: "I couldn't understand your message. Nothing was started or changed. Please try again, in fewer words.",
  failure_expired: "I couldn't answer in time. Nothing was started or changed. Please send your message again.",
  failure_service: "Something went wrong on my side. Nothing was started or changed. Please try again.",
  failure_unreadable: "I couldn't read your message. Nothing was started or changed. Please send it again.",
  failure_deferred: "I couldn't answer just now. Nothing was started or changed. Please send your message again."
});

// Fixed reply wording used by the intake reply policy. Exposed to the rest of the code by
// src/core/intake/reply-templates.v1.js and reply-templates.v2.js, which hold no wording.
export const TEMPLATE_MESSAGES_V1 = Object.freeze({
  recorded: "I've recorded your request for {{capability_label}}.",
  clarification_fallback: "I need a bit more detail. Could you tell me more about what you need?",
  waiting: "I'm still waiting on your answer about {{capability_label}}. Please answer that first.",
  unsupported_capability: "I can't handle that request yet.",
  informational: "I can help you understand that. What would you like to know?",
  unsupported: "I can't help with that request yet.",
  refuse: "I can't assist with that request.",
  emergency: "If you or someone else is in danger, call 10111 (police), 10177 (ambulance and fire) or 112 from a mobile phone."
});

export const TEMPLATE_MESSAGES_V2 = Object.freeze({
  informational_intro: "Hi! I'm mrAI. I can help with:",
  informational_empty: "Hi! I'm mrAI. Tell me what you'd like help with.",
  unsupported: "I can't help with that request yet.",
  unsupported_hint: " Send Hi to see what I can help with.",
  refuse: "I can't assist with that request.",
  coming_soon: "{{capability_label}} is coming soon, so I can't help with that yet."
});

// Preferred-name wording. Names only ever contain letters, marks, apostrophes, spaces and
// hyphens, so wrapping one in asterisks (WhatsApp bold) is safe. The saved name is never changed.
export const NAME_TEXT = Object.freeze({
  welcome_ask: "Welcome! I'm *mrAI*, your personal AI assistant. What would you like me to call you? You can skip this if you prefer.",
  ask: "By the way, what would you like me to call you? You can skip this if you prefer.",
  greeting: name => "Welcome back, *" + name + "*. How may I help you?",
  nice_to_meet_you: (name, withMenu = false) => "Thanks, *" + name + "*. Nice to meet you! " +
    (withMenu ? "I can help with the following, or anything else you need:" : "How may I help you?"),
  updated: name => "Got it. I'll call you *" + name + "* from now on.",
  forgotten: "Done. I've forgotten your name.",
  skipped: "No problem. How may I help you?"
});

// Status words and group headings used in the "Hi" menu.
export const STATUS_LABELS = Object.freeze({
  available: "available",
  intake_only: "I can start this",
  coming_soon: "coming soon",
  unconfigured: "not set up yet"
});

export const STATUS_HEADINGS = Object.freeze({
  available: "Available:",
  intake_only: "What I can do now:",
  coming_soon: "Coming soon:",
  unconfigured: "Not set up yet:"
});

// Other wording used when the menu and service replies are put together.
export const COMPOSER_MESSAGES = Object.freeze({
  greeting_line: "Hi! I'm mrAI.",
  more_services: "…and other government services.",
  right_now_help: " Right now I can help with: ",
  right_now_prefix: "Right now: ",
  building_soon: " Building it is coming soon.",
  coming_soon_suffix: " It is coming soon and isn't available yet.",
  status_unavailable: "status unavailable",
  this_service: "This service",
  earlier_request: "your earlier request",
  and_join: " and ",
  recorded: label => "I've recorded your request for " + label + ".",
  not_set_up: label => label + " is not set up yet, so I can't use or start it.",
  for_services: labels => " (for " + labels + ")"
});

const FAILURE_BY_REASON = Object.freeze({
  ALLOWANCE_EXHAUSTED: "failure_allowance",
  JOB_EXPIRED: "failure_expired",
  ATTEMPTS_EXHAUSTED: "failure_understand",
  PROVIDER_TIMEOUT: "failure_timeout",
  PROVIDER_ERROR: "failure_service",
  PAYLOAD_INVALID: "failure_unreadable"
});

export function failureMessage(reason) {
  return MESSAGES[FAILURE_BY_REASON[reason] || "failure_service"];
}
