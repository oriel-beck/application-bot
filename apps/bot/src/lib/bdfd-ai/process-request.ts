import type { Container } from '@sapphire/pieces';
import type { Command } from '@sapphire/framework';
import type { Message } from 'discord.js';
import type { AiReplyPayload } from './response-utils.js';
import {
  aiCardPayload,
  buildBusyEmbed,
  buildDisabledEmbed,
  buildRateLimitEmbed,
  buildThinkingEmbed,
  buildUnavailableEmbed,
  buildValidationFailedEmbed,
  formatAiPayload,
  startThinkingAnimation,
  THINKING_STATUSES
} from './response-utils.js';
import { BdscriptValidationError } from '@application-bot/bdfd-core/ai/bdscript-validation.js';
import { type RagMode, UNANSWERED_TURN } from '@application-bot/bdfd-core/ai/rag.service.js';
import type { BdfdAiChannelKind } from './channel-utils.js';

export type AiRequestSource =
  | { type: 'message'; message: Message<true> }
  | { type: 'interaction'; interaction: Command.ChatInputCommandInteraction };

export interface ProcessAiRequestOptions {
  container: Container;
  channelId: string;
  userText: string;
  source: AiRequestSource;
  /** When true, skips `settings.ai_enabled` (used by `/ai`). */
  ignoreAiEnabled?: boolean;
  /** When true, skips channel usage limits, thinking lock, and conversation persistence (`/ai`, `/search ai`). */
  skipChannelTracking?: boolean;
  /**
   * When true, the channel's conversation history is used and saved (under its thinking lock) even with
   * `skipChannelTracking`: `/ai` in a support post or ticket is part of that conversation. Usage limits stay skipped.
   */
  conversation?: boolean;
  /** Mode prompt on top of the base prompt (default `assistant`; `/search ai` uses `wiki`). */
  mode?: RagMode;
  /** Set for questions in support posts and tickets (mentions, replies, `/ai`): the exchange is logged for the web chat. */
  exchangeLog?: { kind: BdfdAiChannelKind; ownerId: string; title: string };
}

type EditableMessage = {
  edit: (options: AiReplyPayload) => Promise<unknown>;
};

async function replyInteraction(interaction: Command.ChatInputCommandInteraction, options: AiReplyPayload) {
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(options).catch(() => null);
  } else {
    await interaction.reply(options).catch(() => null);
  }
}

function askerOf(source: AiRequestSource): { guildId: string; id: string; name: string } | null {
  if (source.type === 'message') {
    const { message } = source;
    return {
      guildId: message.guildId,
      id: message.author.id,
      name: message.member?.displayName ?? message.author.displayName
    };
  }
  const { interaction } = source;
  if (!interaction.inCachedGuild()) return null;
  return {
    guildId: interaction.guildId,
    id: interaction.user.id,
    name: interaction.member.displayName
  };
}

async function createThinkingSurface(source: AiRequestSource): Promise<EditableMessage | null> {
  if (source.type === 'message') {
    const thinking = aiCardPayload(buildThinkingEmbed(THINKING_STATUSES[0]!));
    const msg = await source.message.reply(thinking).catch(() => null);
    if (!msg) return null;
    return {
      edit: (options) => msg.edit(options)
    };
  }

  await source.interaction.deferReply();
  await source.interaction.editReply(aiCardPayload(buildThinkingEmbed(THINKING_STATUSES[0]!))).catch(() => null);

  return {
    edit: (options) => source.interaction.editReply(options)
  };
}

export async function processAiRequest(options: ProcessAiRequestOptions): Promise<void> {
  const {
    container,
    channelId,
    userText,
    source,
    ignoreAiEnabled,
    skipChannelTracking,
    conversation,
    mode,
    exchangeLog
  } = options;
  // History and the thinking lock go together: two answers at once would interleave the saved turns.
  const useHistory = !skipChannelTracking || Boolean(conversation);

  const settings = await container.settings.get(container.config.guild).catch(() => null);
  if (!ignoreAiEnabled && !settings?.at(0)?.aiEnabled) {
    const payload = aiCardPayload(buildDisabledEmbed());
    if (source.type === 'message') {
      await source.message.reply(payload).catch(() => null);
    } else {
      await replyInteraction(source.interaction, payload);
    }
    return;
  }

  if (!skipChannelTracking) {
    const gate = await container.aiRate.canRespond(channelId);
    if (!gate.ok) {
      const embed = gate.reason === 'busy' ? buildBusyEmbed() : buildRateLimitEmbed(gate.limit);
      const payload = aiCardPayload(embed);
      if (source.type === 'message') {
        await source.message.reply(payload).catch(() => null);
      } else {
        await replyInteraction(source.interaction, payload);
      }
      return;
    }
  }

  if (!container.rag.isReady) {
    const payload = aiCardPayload(buildUnavailableEmbed());
    if (source.type === 'message') {
      await source.message.reply(payload).catch(() => null);
    } else {
      await replyInteraction(source.interaction, payload);
    }
    return;
  }

  if (useHistory) {
    const acquired = await container.aiRate.setThinking(channelId);
    if (!acquired) {
      const payload = aiCardPayload(buildBusyEmbed());
      if (source.type === 'message') {
        await source.message.reply(payload).catch(() => null);
      } else {
        await replyInteraction(source.interaction, payload);
      }
      return;
    }
  }

  const thinkingSurface = await createThinkingSurface(source);
  if (!thinkingSurface) {
    if (useHistory) {
      await container.aiRate.clearThinking(channelId);
    }
    return;
  }

  const animation = startThinkingAnimation(thinkingSurface);

  try {
    const history = useHistory ? await container.aiConversation.getHistory(channelId) : [];
    const { answer, sources, sourceLinks } = await container.rag.query(userText, history, { mode });

    animation.stop();

    // Sources are shown but kept out of conversation history.
    await thinkingSurface.edit(formatAiPayload(answer + sources));

    if (useHistory) {
      await container.aiConversation.addExchange(channelId, userText, answer);
      await container.aiConversation.trimChannel(channelId);
    }
    if (!skipChannelTracking) {
      await container.aiRate.incrementUsage(channelId);
    }

    const asker = askerOf(source);
    if (exchangeLog && asker) {
      await container.aiConversation
        .logExchange({
          guildId: asker.guildId,
          channelId,
          kind: exchangeLog.kind,
          title: exchangeLog.title,
          ownerId: exchangeLog.ownerId,
          askerId: asker.id,
          askerName: asker.name,
          question: userText,
          answer,
          sources: sourceLinks
        })
        .catch((dbErr: unknown) => console.error('[bdfd-ai] failed to log the exchange for the web chat:', dbErr));
    }
  } catch (err) {
    const userId = source.type === 'message' ? source.message.author.id : source.interaction.user.id;
    const isValidation = err instanceof BdscriptValidationError;
    console.error(`[bdfd-ai] query failed (channel ${channelId}, user ${userId}, mode ${mode ?? 'assistant'}):`, err);
    console.error(`[bdfd-ai] question was:\n${userText}`);
    animation.stop();
    const embed = isValidation ? buildValidationFailedEmbed() : buildUnavailableEmbed();
    await thinkingSurface.edit(aiCardPayload(embed)).catch(() => null);
    // Keep the question in the history: a follow-up ("and the slash version?") refers to it.
    if (useHistory) {
      await container.aiConversation
        .addExchange(channelId, userText, UNANSWERED_TURN)
        .catch((dbErr: unknown) => console.error('[bdfd-ai] failed to save the unanswered question:', dbErr));
    }
    await container.aiConversation
      .recordFailure({
        channelId,
        userId,
        question: userText,
        reason: isValidation ? 'validation' : 'error',
        error: err instanceof Error ? (err.stack ?? err.message) : String(err),
        attempts: isValidation ? err.attempts : undefined
      })
      .catch((dbErr: unknown) => console.error('[bdfd-ai] failed to record AI failure:', dbErr));
  } finally {
    if (useHistory) {
      await container.aiRate.clearThinking(channelId);
    }
  }
}
