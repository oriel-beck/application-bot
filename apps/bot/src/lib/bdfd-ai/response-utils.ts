import { Card, fileComponent, V2_TEXT_MAX, v2Message, type V2Component } from '@lib/components-v2.js';
import { AttachmentBuilder, Colors } from 'discord.js';

/** V2 payload for AI output — valid for slash `reply` / `editReply` and message `reply` / `edit`. */
export interface AiReplyPayload {
  components: V2Component[];
  flags: number;
  allowedMentions: { parse: [] };
  files?: AttachmentBuilder[];
}

/**
 * Longest answer shown inline; longer ones are attached as .txt. V2 caps text at 4000 characters
 * per message, and the title and disclaimer footer share that budget.
 */
export const DISCORD_EMBED_DESCRIPTION_MAX = V2_TEXT_MAX - 200;
export const AI_EMBED_ATTACH_THRESHOLD = DISCORD_EMBED_DESCRIPTION_MAX;

const AI_EMBED_PREVIEW_MAX = 500;
const ATTACHMENT_NOTICE = '\n\n**Full response is attached as `bdfd-ai-response.txt`.**';
const ATTACHMENT_FILENAME = 'bdfd-ai-response.txt';

/** Shown on successful RAG replies (not rate-limit / unavailable notices). */
export const AI_RESPONSE_DISCLAIMER =
  'AI-generated from the wiki — may be inaccurate. Verify important details or ask staff.';

export function shouldAttachAiResponse(text: string): boolean {
  return text.length > DISCORD_EMBED_DESCRIPTION_MAX;
}

export const THINKING_STATUSES = [
  'Thinking...',
  'Searching the wiki...',
  'Analyzing your message...',
  'Preparing a response...'
] as const;

export function buildThinkingEmbed(status: string): Card {
  return new Card().setColor(Colors.Grey).setTitle('BDFD AI').setDescription(status);
}

export function buildAiEmbed(description: string): Card {
  return new Card().setColor(Colors.Blurple).setTitle('BDFD AI').setDescription(description);
}

/** V2 payload for a single AI notice card (thinking, busy, unavailable, …). */
export function aiCardPayload(card: Card): AiReplyPayload {
  return v2Message([card]);
}

export function buildAiResponseEmbed(description: string): Card {
  return buildAiEmbed(description).setFooter({ text: AI_RESPONSE_DISCLAIMER });
}

export function buildRateLimitEmbed(limit: number): Card {
  return buildAiEmbed(
    `You've used all **${limit}** AI responses allowed in this channel. Please wait for a staff member, or open a new ticket/post if you still need help.`
  );
}

export function buildBusyEmbed(): Card {
  return buildAiEmbed(
    "I'm still working on your previous question. Please wait until I finish before sending another reply."
  );
}

export function buildUnavailableEmbed(): Card {
  return buildAiEmbed('The AI assistant is currently unavailable. Please wait for a staff member to help you.');
}

export function buildValidationFailedEmbed(): Card {
  return buildAiEmbed(
    "I couldn't put together a verified answer. Please try asking again with more detail " +
      "(e.g. the exact command or reply code you're working with) — this attempt did not count against your usage limit. " +
      'If a previous answer in this conversation looks wrong, ask a staff member to clear it with `/ai-limit`.'
  );
}

export function buildDisabledEmbed(): Card {
  return buildAiEmbed('The AI assistant is currently turned off. Please wait for a staff member to help you.');
}

export function formatAiPayload(text: string): AiReplyPayload {
  if (!shouldAttachAiResponse(text)) {
    return v2Message([buildAiResponseEmbed(text)]);
  }

  const previewBody = text.slice(0, AI_EMBED_PREVIEW_MAX) + (text.length > AI_EMBED_PREVIEW_MAX ? '\n\n…' : '');
  const previewMax = DISCORD_EMBED_DESCRIPTION_MAX - ATTACHMENT_NOTICE.length;
  const description = (previewBody + ATTACHMENT_NOTICE).slice(0, previewMax);

  const file = new AttachmentBuilder(Buffer.from(text, 'utf-8'), {
    name: ATTACHMENT_FILENAME
  });

  return {
    ...v2Message([buildAiResponseEmbed(description), fileComponent(ATTACHMENT_FILENAME)]),
    files: [file]
  };
}

export interface ThinkingSurface {
  edit: (options: AiReplyPayload) => Promise<unknown>;
}

export function startThinkingAnimation(surface: ThinkingSurface, intervalMs = 2500): { stop: () => void } {
  let index = 0;
  const interval = setInterval(() => {
    index = (index + 1) % THINKING_STATUSES.length;
    surface.edit(aiCardPayload(buildThinkingEmbed(THINKING_STATUSES[index]!))).catch(() => null);
  }, intervalMs);

  return {
    stop: () => clearInterval(interval)
  };
}
