// Derives the action-phrased nextActionText snapshot stored on a Contact
// (frontend-spec.md section 6.2). Never "review due", never "interval elapsed".
export function deriveNextActionText(contact) {
  const who = contact.contactName || "your contact";
  const where = contact.org || "them";
  const verb = contact.email ? "Email" : contact.phone ? "Call" : "Check in with";
  if (verb === "Check in with") {
    return contact.promise
      ? `Check in with ${who} at ${where} about ${contact.promise}.`
      : `Check in with ${who} at ${where}.`;
  }
  return contact.promise
    ? `${verb} ${who} at ${where} to follow up on ${contact.promise}.`
    : `${verb} ${who} at ${where} to follow up.`;
}
