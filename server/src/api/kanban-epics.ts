// ── Epics, over HTTP ─────────────────────────────────────────────────────────
//
// For the dashboard. Each epic comes back with its progress, worked out from
// its tickets (see mcp/kanban/epics.ts); agents use the board tools instead.

import { IncomingMessage, ServerResponse } from 'http';
import type { KanbanStore } from '../mcp/kanban/store.js';

export interface EpicRouteDeps {
  /** The board, or null when there is none. */
  store: KanbanStore | null;
  json(res: ServerResponse, status: number, body: unknown): void;
  readBody(req: IncomingMessage): Promise<string>;
  /** Tell the dashboard the board changed. */
  changed(): Promise<void>;
}

const EPIC_PATH = /^\/api\/kanban\/epics\/([^/]+)$/;

/** Handle an epic route; false when the path is not one. */
export async function handleEpicRoutes(
  pathname: string, method: string, req: IncomingMessage, res: ServerResponse, deps: EpicRouteDeps,
): Promise<boolean> {
  const { store, json, readBody } = deps;
  const isList = pathname === '/api/kanban/epics';
  const one = EPIC_PATH.exec(pathname);
  if (!isList && !one) return false;
  if (!store) { json(res, 404, { error: 'Kanban not configured' }); return true; }

  try {
    if (pathname === '/api/kanban/epics' && method === 'GET') {
      json(res, 200, { epics: await store.listEpics() });
      return true;
    }

    if (pathname === '/api/kanban/epics' && method === 'POST') {
      const { title, description } = JSON.parse(await readBody(req)) as { title?: string; description?: string };
      if (!title?.trim()) { json(res, 400, { error: 'Title is required' }); return true; }
      const epic = await store.createEpic({ title, description });
      await deps.changed();
      json(res, 201, (await store.listEpics()).find((e) => e.id === epic.id));
      return true;
    }

    if (pathname.match(/^\/api\/kanban\/epics\/[^/]+$/) && method === 'PATCH') {
      const id = decodeURIComponent(one![1]!);
      const fields = JSON.parse(await readBody(req)) as { title?: string; description?: string; closed?: boolean };
      const epic = await store.updateEpic(id, fields);
      await deps.changed();
      json(res, 200, (await store.listEpics()).find((e) => e.id === epic.id));
      return true;
    }

    if (pathname.match(/^\/api\/kanban\/epics\/[^/]+$/) && method === 'DELETE') {
      const { epic, released } = await store.deleteEpic(decodeURIComponent(one![1]!));
      await deps.changed();
      json(res, 200, { ok: true, id: epic.id, released });
      return true;
    }
  } catch (err) {
    const message = (err as Error).message;
    json(res, /not found/i.test(message) ? 404 : 400, { error: message });
    return true;
  }

  json(res, 405, { error: 'Method not allowed' });
  return true;
}
