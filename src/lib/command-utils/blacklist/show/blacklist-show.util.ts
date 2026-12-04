import { Card } from '@lib/components-v2.js';
import { Colors } from 'discord.js';
import type { Blacklist } from '../../../types.js';

export function generateBlacklistShowEmbed(blacklist: Blacklist) {
  return [
    new Card()
      .setTitle('Blacklist info')
      .setDescription(
        `**User**: <@${blacklist.user}> (${blacklist.user})\n**Reason**: ${blacklist.reason}\n**Blacklisted by**: <@${blacklist.mod}> (${blacklist.mod})`
      )
      .setColor(Colors.DarkBlue)
  ];
}
