// ── Unsent replies to agents' requests ───────────────────────────────────────
//
// The Requests panel is redrawn from scratch whenever any request changes,
// which can be while someone is typing a reply to another one. Kept in the
// DOM, the reply went with the redraw. Kept here, by request id, each redraw
// puts it back.

/** One request's unsent reply. */
const EMPTY = Object.freeze({ text: '', open: false });

export class RequestDrafts {
  #drafts = new Map();

  /** The reply typed so far and whether its box is open. */
  get(id) {
    return this.#drafts.get(id) ?? EMPTY;
  }

  setText(id, text) {
    this.#put(id, { ...this.get(id), text });
  }

  setOpen(id, open) {
    this.#put(id, { ...this.get(id), open });
  }

  /** Forget a reply once it has been sent, or the request dismissed. */
  clear(id) {
    this.#drafts.delete(id);
  }

  /** Forget replies to requests that are no longer waiting for one. */
  keepOnly(ids) {
    const keep = new Set(ids);
    for (const id of this.#drafts.keys()) if (!keep.has(id)) this.#drafts.delete(id);
  }

  /** Store a draft, dropping it when there is nothing in it to keep. */
  #put(id, draft) {
    if (!draft.text && !draft.open) this.#drafts.delete(id);
    else this.#drafts.set(id, draft);
  }
}
