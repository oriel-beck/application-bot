import { Card } from '@lib/components-v2.js';
import { Colors } from 'discord.js';
import type { FunctionIndexDiff } from '@application-bot/bdfd-core/ai/bdscript-function-index.js';
import type { ReingestOutcome } from '@application-bot/bdfd-core/ai/reingest.js';

const EMBED_TITLE = 'Re-ingest';
/** Names listed per added/removed field before "and N more". */
const MAX_LISTED_NAMES = 15;

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

/** `$a`, `$b`, … and N more — kept short enough for an embed field. */
export function formatNameList(names: string[], max = MAX_LISTED_NAMES): string {
  if (!names.length) return 'none';
  const shown = names.slice(0, max).map((name) => `\`$${name}\``);
  const rest = names.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ');
}

export function formatDiffSummary(diff: FunctionIndexDiff): string {
  if (!diff.added.length && !diff.removed.length) return 'No functions added or removed.';
  return `**+${diff.added.length}** new, **−${diff.removed.length}** removed`;
}

export function buildReingestProgressEmbed(status: string, startedAt: number, now = Date.now()): Card {
  return new Card()
    .setTitle(EMBED_TITLE)
    .setColor(Colors.Blurple)
    .setDescription(`${status}\n-# Running for ${formatDuration(now - startedAt)}`);
}

export function buildReingestResultEmbed(outcome: ReingestOutcome): Card {
  const { stats, diff, reload } = outcome;
  const embed = new Card()
    .setTitle(EMBED_TITLE)
    .setColor(reload.ready && outcome.savedFunctionIndex ? Colors.Green : Colors.Yellow)
    .setDescription(
      `Done in ${formatDuration(outcome.durationMs)} (ran in the API). The site and the bot are using the new data now.`
    )
    .addFields(
      {
        name: 'Chunks',
        value: [
          `**${stats.totalChunks.toLocaleString('en-US')}** total`,
          `Wiki: ${stats.wikiChunks.toLocaleString('en-US')} from ${stats.wikiPages} pages`,
          `API: ${stats.functionChunks} functions, ${stats.callbackChunks} callbacks`,
          `Discord: ${stats.discordChunks} messages`
        ].join('\n'),
        inline: true
      },
      {
        name: 'Caches',
        value: [
          `Functions: **${reload.functionCount}** (${formatDiffSummary(diff)})`,
          `Wiki search: ${reload.wikiPages} pages`,
          `AI: ${reload.ready ? 'ready' : '**not ready**'}`
        ].join('\n'),
        inline: true
      }
    );

  if (diff.added.length) embed.addFields({ name: 'New functions', value: formatNameList(diff.added) });
  if (diff.removed.length) embed.addFields({ name: 'Removed functions', value: formatNameList(diff.removed) });
  if (!outcome.savedFunctionIndex) {
    embed.addFields({
      name: 'Warning',
      value:
        'Could not write `json/bdscript-functions.json`; the next restart will load the old list (is `json/` writable by the API?).'
    });
  }
  return embed;
}

export function buildReingestErrorEmbed(message: string): Card {
  return new Card()
    .setTitle(EMBED_TITLE)
    .setColor(Colors.Red)
    .setDescription(
      `Re-ingest failed; the site and the bot keep using the previous data.\n\`\`\`\n${message.slice(0, 1500)}\n\`\`\``
    );
}
