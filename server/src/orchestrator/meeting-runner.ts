import { v4 as uuidv4 } from 'uuid';
import { log } from '../../../packages/core/src/logger.js';
import { renderMarkdown } from '../human/markdown.js';
import { IAgent } from '../agent/iagent.js';
import { EventStore } from '../store/event-store.js';
import { MeetingRoom } from './meeting-room.js';
import { Meeting, MeetingTurn, TeamMessage } from './types.js';

export interface MeetingRunnerContext {
  meetings: Map<string, Meeting>;
  activeMeetingRooms: Map<string, MeetingRoom>;
  agents: Map<string, IAgent>;
  store: EventStore;
  projectDir: string | null;
  onMeetingTurnPaced: ((meetingId: string, participant: string) => Promise<void>) | null;
  onHumanMeetingTurn: ((meetingId: string, turns: MeetingTurn[], topic: string) => Promise<string | null>) | null;
}

export async function startMeeting(
  ctx: MeetingRunnerContext,
  facilitatorName: string,
  participants: string[],
  topic: string,
  agenda?: string,
): Promise<string> {
  // Asleep, an agent takes no part. Without its facilitator the meeting waits:
  // a scheduled one is tried again until they are awake.
  const asleep = new Set([...ctx.agents.values()].filter(a => a.isSleeping()).map(a => a.name));
  if (asleep.has(facilitatorName)) throw new Error(`${facilitatorName} is asleep, so cannot run a meeting`);
  const meetingId = uuidv4();
  // Remove the facilitator from participants and deduplicate — the facilitator
  // already speaks in every phase so including them again doubles their turns.
  const uniqueParticipants = [...new Set(participants.filter(p => p !== facilitatorName && !asleep.has(p)))];
  const meeting: Meeting = {
    id: meetingId,
    topic,
    agenda,
    facilitator: facilitatorName,
    participants: uniqueParticipants,
    status: 'open',
    turns: [],
    createdAt: new Date().toISOString(),
  };
  ctx.meetings.set(meetingId, meeting);

  await ctx.store.append('meeting_started', {
    meetingId,
    facilitator: facilitatorName,
    participants,
    topic,
    agenda,
  });

  log.info(`\n━━━ MEETING: ${topic} ━━━`);
  log.info(`Participants: ${[facilitatorName, ...participants].join(', ')}\n`);

  const agentsByName = new Map<string, IAgent>();
  for (const agent of ctx.agents.values()) {
    if (!asleep.has(agent.name)) agentsByName.set(agent.name, agent); // so none is called on
  }

  const room = new MeetingRoom(
    meeting,
    agentsByName,
    ctx.store,
    (transcript: MeetingTurn[], meetingTopic: string) =>
      getHumanMeetingInput(ctx, meetingId, transcript, meetingTopic),
    ctx.projectDir,
    ctx.onMeetingTurnPaced
      ? (id, participant) => ctx.onMeetingTurnPaced!(id, participant)
      : undefined,
  );

  ctx.activeMeetingRooms.set(meetingId, room);

  room.run().then(() => {
    ctx.activeMeetingRooms.delete(meetingId);
  }).catch((err) => {
    log.error(`[Meeting ${meetingId}] error:`, err);
    ctx.activeMeetingRooms.delete(meetingId);
  });

  return meetingId;
}

export async function getHumanMeetingInput(
  ctx: Pick<MeetingRunnerContext, 'onHumanMeetingTurn'>,
  meetingId: string,
  turns: MeetingTurn[],
  topic: string,
): Promise<string | null> {
  if (ctx.onHumanMeetingTurn) {
    return ctx.onHumanMeetingTurn(meetingId, turns, topic);
  }
  return null;
}

export interface ResponseHandlerContext {
  store: EventStore;
  deliverToAgent(name: string, msg: TeamMessage): void;
  buildMessage(from: string, to: string, type: TeamMessage['type'], content: string, extras?: Partial<TeamMessage>): TeamMessage;
  /** True once an agent has stepped back (disengaged or finished its task). */
  isResting?(name: string): boolean;
}

export function makeResponseHandler(ctx: ResponseHandlerContext) {
  return async (agentName: string, incomingMessage: TeamMessage, response: string): Promise<void> => {
    await ctx.store.append('agent_response', {
      from: agentName,
      inReplyTo: incomingMessage.id,
      content: response,
    });

    if (incomingMessage.from === 'human') {
      log.info(`\n\x1b[1m${agentName}\x1b[0m\n${renderMarkdown(response)}`);
    } else if (incomingMessage.from !== agentName && !ctx.isResting?.(agentName)) {
      // A resting agent's sign-off stays in the log: sent on, it would only
      // draw another "standing by" from the other agent, and so on.
      const replyMsg = ctx.buildMessage(agentName, incomingMessage.from, 'direct', response);
      ctx.deliverToAgent(incomingMessage.from, replyMsg);
    }
  };
}
