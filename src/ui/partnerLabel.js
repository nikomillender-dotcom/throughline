// Person-first everywhere (B4, frontend-spec-v2.1.md section 6): every
// partner picker/dropdown reads "Name (Organization)", not org-first. This
// is a networking app, the person outranks the org. One shared helper so
// every picker (interaction form, activity form, and any future one) stays
// byte-identical.

/**
 * @param {{contactName?: string, org?: string}} contact
 * @returns {string} "Name (Org)", or bare "Org" when contactName is "" (never empty parens)
 */
export function partnerLabel(contact) {
  const name = contact && contact.contactName ? contact.contactName.trim() : "";
  const org = contact && contact.org ? contact.org : "";
  return name ? `${name} (${org})` : org;
}

/**
 * Case-insensitive match on BOTH name and org, so typing either finds the
 * partner (section 6: "Sorting/searching in those pickers should match on
 * BOTH name and org").
 */
export function partnerMatches(contact, query) {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const name = (contact.contactName || "").toLowerCase();
  const org = (contact.org || "").toLowerCase();
  return name.includes(q) || org.includes(q);
}
