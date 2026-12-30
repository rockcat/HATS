// ── Holding tool calls to the email allowlist ───────────────────────────────
//
// An agent may only send to addresses a human has approved. Before an MCP
// tool runs, the email addresses in its arguments are checked against the
// project's allowlist, and the call is refused if any is not approved.
//
// Only calls that could reach someone are checked. A tool its server labels
// read-only (the MCP readOnlyHint), or any tool of a server whose catalogue
// entry says it sends nothing (the CRM, which only keeps addresses), is not.
// A server that labels nothing can have its read tools listed in its entry.
// Anything unlabelled is checked, so a new server is covered until it says
// otherwise.

const EMAIL_STANDALONE_RE = /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/;

/** What is known about the tool being called. */
export interface EmailCheckFacts {
  /** Its server labels it as only reading, or its catalogue entry lists it so. */
  readOnly: boolean;
  /** Its server's catalogue entry: false when the server cannot contact anyone. */
  sendsMessages?: boolean;
}

/** Every email address in a call's arguments, lower-cased: whole values, or comma/semicolon lists. */
export function extractEmailsFromArgs(args: Record<string, unknown>): string[] {
  const emails = new Set<string>();
  const scan = (v: unknown): void => {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (EMAIL_STANDALONE_RE.test(trimmed)) {
        emails.add(trimmed.toLowerCase());
      } else if (trimmed.includes(',') || trimmed.includes(';')) {
        for (const part of trimmed.split(/[,;]/).map(s => s.trim())) {
          if (EMAIL_STANDALONE_RE.test(part)) emails.add(part.toLowerCase());
        }
      }
    } else if (Array.isArray(v)) {
      v.forEach(scan);
    } else if (v && typeof v === 'object') {
      Object.values(v as Record<string, unknown>).forEach(scan);
    }
  };
  scan(args);
  return [...emails];
}

/** Whether the server's catalogue entry lists the tool (mcp__<server>__<tool>) as only reading. */
export function listedReadOnly(entry: { id: string; readOnlyTools?: string[] } | undefined, toolName: string): boolean {
  const prefix = entry ? `mcp__${entry.id}__` : '';
  return !!entry?.readOnlyTools && toolName.startsWith(prefix) && entry.readOnlyTools.includes(toolName.slice(prefix.length));
}

/** Whether the call's addresses must be on the allowlist. */
export function needsEmailCheck(facts: EmailCheckFacts): boolean {
  return !facts.readOnly && facts.sendsMessages !== false;
}

/** The addresses in the call that stop it, or none when it may go ahead. */
export function blockedEmails(
  args: Record<string, unknown>, facts: EmailCheckFacts, isApproved: (email: string) => boolean,
): string[] {
  if (!needsEmailCheck(facts)) return [];
  return extractEmailsFromArgs(args).filter(e => !isApproved(e));
}
