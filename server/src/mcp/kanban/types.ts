export type Column =
  | 'backlog'
  | 'ready'       // ready to start
  | 'in_progress'
  | 'blocked'
  | 'review'      // awaiting review before completion
  | 'closed';

export type ClosedReason = 'completed' | 'cancelled';

export type Priority = 'low' | 'medium' | 'high' | 'critical';

export interface Comment {
  id: string;
  author: string;
  text: string;
  ts: string;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  column: Column;
  creator: string;
  assignee?: string;
  tags: string[];
  comments: Comment[];
  createdAt: string;
  updatedAt: string;
  blockedBy?: string[];    // ticket IDs that must complete before this one
  closedReason?: ClosedReason;  // set when column === 'closed'
  projectName?: string;    // human-readable project name
  projectFolder?: string;  // absolute path to the project working folder
  lastTaskId?: string;     // task UUID from the most recent dispatch (used to seed thread on re-dispatch)
  threadId?: string;       // conversation thread where this ticket originated (seeds first dispatch)
  longRunning?: boolean;   // expected to take a long time — never nudged as stale
  epicId?: string;         // the epic this ticket belongs to, if any
}

/** A larger piece of work that tickets can belong to. */
export interface Epic {
  id: string;              // EPIC-001
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  closed?: boolean;        // finished with; kept for its history
}

/** How far through an epic is: its tickets, counted by where they are. */
export interface EpicProgress {
  total: number;           // every ticket in it, cancelled ones included
  done: number;            // closed as completed
  cancelled: number;
  inProgress: number;      // in progress or in review
  /** Done as a share of the tickets that still count (not cancelled), 0–100. 0 when there are none. */
  percent: number;
}

export interface Board {
  tickets: Record<string, Ticket>;   // id → ticket
  nextSeq: number;                    // for human-readable IDs like TKT-001
  epics?: Record<string, Epic>;       // id → epic
  nextEpicSeq?: number;               // for EPIC-001 and on
}
