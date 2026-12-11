import type { ChatTurn } from './types.js';

/** Extra searches planned per question, on top of the search with the user's own words. */
export const MAX_PLANNED_SEARCHES = 3;
/** Earlier turns the planner sees: enough to resolve a follow-up ("still doesn't work", "the slash version"). */
const PLAN_HISTORY_TURNS = 6;
const PLAN_TURN_CHARS = 600;
const PLAN_QUESTION_CHARS = 2000;
const PLAN_QUERY_CHARS = 200;

/**
 * The search with the user's own words matches words, not techniques: "how many minutes is the user on
 * voice" finds `$minute` and `$voiceUserCount`, not the voice callbacks and `$getTimestamp` the answer
 * needs, and a follow-up like "but it still detects music bots" finds nothing about the earlier code.
 * The planner names the building blocks first; its queries are searched alongside the original.
 */
export const SEARCH_PLAN_PROMPT = `You plan searches for a BDFD (Bot Designer for Discord) assistant. The searches run over the BDFD wiki and the official docs of every BDScript $function and callback (callbacks are command triggers for events, like a member joining, a message being deleted or someone joining voice).

Read the conversation and the user's latest message. Work out what they actually want to build, fix or understand — for a follow-up ("still not working", "the slash version", "no, I mean…"), take the topic from the earlier turns. Then write 1 to ${MAX_PLANNED_SEARCHES} short search queries for the building blocks a correct answer needs: the event callback that should trigger it, the $functions involved, and the wiki guide that covers it. Name the techniques, not the user's wording.

Example — "how can the bot count how many minutes a user is in voice?":
["callbacks when a user joins or leaves a voice channel", "current unix timestamp $getTimestamp", "user variables $setUserVar $getUserVar"]

Reply with only a JSON array of strings.`;

/** Planner input: recent turns (trimmed) and the latest message, as one user message. */
export function buildSearchPlanInput(question: string, history: ChatTurn[]): string {
  const recent = history.slice(-PLAN_HISTORY_TURNS).map((turn) => {
    const text = turn.content.length > PLAN_TURN_CHARS ? `${turn.content.slice(0, PLAN_TURN_CHARS)}…` : turn.content;
    return `${turn.role === 'user' ? 'User' : 'Assistant'}: ${text}`;
  });
  const latest = question.length > PLAN_QUESTION_CHARS ? `${question.slice(0, PLAN_QUESTION_CHARS)}…` : question;
  return `${recent.length ? `Conversation so far:\n${recent.join('\n\n')}\n\n` : ''}Latest message:\n${latest}`;
}

/** The queries in the planner's reply; [] when it isn't a JSON array of strings (search then uses the question only). */
export function parseSearchPlan(reply: string | null | undefined, question: string): string[] {
  if (!reply) return [];
  const start = reply.indexOf('[');
  const end = reply.lastIndexOf(']');
  if (start === -1 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set([question.trim().toLowerCase()]);
  const queries: string[] = [];
  for (const item of parsed) {
    if (typeof item !== 'string') continue;
    const query = item.trim().slice(0, PLAN_QUERY_CHARS);
    if (!query || seen.has(query.toLowerCase())) continue;
    seen.add(query.toLowerCase());
    queries.push(query);
    if (queries.length === MAX_PLANNED_SEARCHES) break;
  }
  return queries;
}
