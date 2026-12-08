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
import type { RagMode } from '@application-bot/bdfd-core/ai/rag.service.js';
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
  /** When true, skips channel usage limits, thinking lock, and conversation persistence (`/ai`). */
  skipChannelTracking?: boolean;
  /** Mode prompt on top of the base prompt (default `assistant`; `/search ai` uses `wiki`). */
  mode?: RagMode;
  /** Set for mention/reply questions in support posts and tickets: the exchange is logged for the web chat. */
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
  const { container, channelId, userText, source, ignoreAiEnabled, skipChannelTracking, mode, exchangeLog } = options;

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

  if (!skipChannelTracking) {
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
    if (!skipChannelTracking) {
      await container.aiRate.clearThinking(channelId);
    }
    return;
  }

  const animation = startThinkingAnimation(thinkingSurface);

  try {
    const history = skipChannelTracking ? [] : await container.aiConversation.getHistory(channelId);
    const { answer, sources, sourceLinks } = await container.rag.query(userText, history, { mode });

    animation.stop();

    // Sources are shown but kept out of conversation history.
    await thinkingSurface.edit(formatAiPayload(answer + sources));

    if (!skipChannelTracking) {
      await container.aiConversation.addExchange(channelId, userText, answer);
      await container.aiConversation.trimChannel(channelId);
      await container.aiRate.incrementUsage(channelId);
    }

    if (exchangeLog && source.type === 'message') {
      await container.aiConversation
        .logExchange({
          guildId: source.message.guildId,
          channelId,
          kind: exchangeLog.kind,
          title: exchangeLog.title,
          ownerId: exchangeLog.ownerId,
          askerId: source.message.author.id,
          askerName: source.message.member?.displayName ?? source.message.author.displayName,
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
    if (!skipChannelTracking) {
      await container.aiRate.clearThinking(channelId);
    }
  }
}
