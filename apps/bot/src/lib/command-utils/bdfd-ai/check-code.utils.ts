import {
  ActionRowBuilder,
  AttachmentBuilder,
  Colors,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} from 'discord.js';
import type { BdscriptFunctionIndex } from '@application-bot/bdfd-core/ai/bdscript-function-index.js';
import { lintBdscript, type BdscriptDiagnostic } from '@application-bot/bdfd-core/ai/bdscript-validation.js';
import { DISCORD_EMBED_DESCRIPTION_MAX } from '@lib/bdfd-ai/response-utils.js';
import { Card, fileComponent, v2Message } from '@lib/components-v2.js';
import { CheckCodeCustomIDs } from '@lib/constants/custom-ids.js';

/** Discord's max length for a paragraph text input. */
export const CHECK_CODE_MAX_LENGTH = 4000;

const CODE_FENCE = /```[^\n`]*\n?([\s\S]*?)```/g;
const ATTACHMENT_FILENAME = 'bdscript-check.txt';

export function buildCheckCodeModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(CheckCodeCustomIDs.modals.code)
    .setTitle('Check BDScript code')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId(CheckCodeCustomIDs.inputs.code)
          .setLabel('Your BDScript code')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('$argsCheck[2;Usage: !pay [@user\\] [amount\\]]')
          .setMaxLength(CHECK_CODE_MAX_LENGTH)
          .setRequired(true)
      )
    );
}

/** Code fence bodies if the text has any (so prose around them is ignored), otherwise the whole text. */
export function extractBdscriptCode(text: string): string {
  const fences = [...text.matchAll(CODE_FENCE)].map((match) => match[1]!.trim());
  return fences.length ? fences.join('\n') : text.trim();
}

function formatDiagnostic(diagnostic: BdscriptDiagnostic): string {
  return `**Line ${diagnostic.line}:${diagnostic.column}** — ${diagnostic.message}`;
}

/** Private V2 reply (plus a .txt attachment if the report is too long) listing every problem found in `code`. */
export function buildCheckCodeResult(
  code: string,
  index: BdscriptFunctionIndex
): ReturnType<typeof v2Message> & { files?: AttachmentBuilder[] } {
  const card = new Card().setTitle('BDScript check');
  const reply = (...extra: Parameters<typeof v2Message>[0]) => v2Message([card, ...extra], { ephemeral: true });

  if (index.size === 0) {
    card.setColor(Colors.Grey).setDescription('The BDScript function list is unavailable right now. Try again later.');
    return reply();
  }

  const diagnostics = lintBdscript(code, index);
  if (!diagnostics.length) {
    card
      .setColor(Colors.Green)
      .setDescription(
        'No problems found. This checks function names, argument counts and `;` / `]` escaping only — ' +
          'it does not run your code.'
      );
    return reply();
  }

  const header = `Found **${diagnostics.length}** problem(s):\n\n`;
  const body = diagnostics.map(formatDiagnostic).join('\n');
  card.setColor(Colors.Red);

  if (header.length + body.length <= DISCORD_EMBED_DESCRIPTION_MAX) {
    card.setDescription(header + body);
    return reply();
  }

  const notice = `\n\n…full report attached as \`${ATTACHMENT_FILENAME}\`.`;
  const preview = body.slice(0, DISCORD_EMBED_DESCRIPTION_MAX - header.length - notice.length);
  const plain = diagnostics.map((d) => `Line ${d.line}:${d.column} — ${d.message}`).join('\n');
  card.setDescription(header + preview.slice(0, preview.lastIndexOf('\n') + 1) + notice);
  return {
    ...reply(fileComponent(ATTACHMENT_FILENAME)),
    files: [new AttachmentBuilder(Buffer.from(plain, 'utf-8'), { name: ATTACHMENT_FILENAME })]
  };
}
