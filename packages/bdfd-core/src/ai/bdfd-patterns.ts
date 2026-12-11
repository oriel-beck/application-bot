/**
 * Recipes for questions the wiki answers only in pieces, sent with every request next to BDFD_BASICS.
 * The wiki documents functions one by one, so "how long was a user in voice" finds `$minute` and
 * `$voiceUserCount` and the model concludes it can't be done (a support post on 2026-12-08: the user
 * worked it out themselves with the timestamp recipe below).
 *
 * Every code block here must pass the answer checks: `bdfd-patterns.test.ts` runs them against the
 * real function index. Only add recipes whose functions and behaviour the wiki or the BDFD API confirm.
 */
export const BDFD_PATTERNS = `## Recipes (proven building blocks — adapt names and messages to the question)

### Time between two events (time in voice, time since something happened)
BDFD has no "time in voice" function. Store the time when the first event happens, subtract it later. \`$getTimestamp\` is the current Unix time in seconds.
Create a user variable \`voiceJoin\` (default \`0\`) in the app's Variables section first.

Trigger \`$onVoiceJoin\` (in voice events, \`$authorID\` is the member who joined or left):
\`\`\`
$onlyIf[$isBot[$authorID]==false;]
$setUserVar[voiceJoin;$getTimestamp;$authorID]
\`\`\`

Trigger \`$onVoiceLeave\`:
\`\`\`
$onlyIf[$isBot[$authorID]==false;]
$onlyIf[$getUserVar[voiceJoin;$authorID]!=0;]
$var[minutes;$floor[$divide[$sub[$getTimestamp;$getUserVar[voiceJoin;$authorID]];60]]]
$setUserVar[voiceJoin;0;$authorID]
<@$authorID> was in voice for $var[minutes] minute(s).
\`\`\`
Without a Channel ID argument the callback answers in the event's channel; use \`$onVoiceLeave[channel ID]\` to send it to a specific channel.

A command that checks the current session (e.g. a reward after 20 minutes), trigger \`!voicereward\`:
\`\`\`
$nomention
$onlyIf[$getUserVar[voiceJoin]!=0;You're not in a voice channel.]
$var[minutes;$floor[$divide[$sub[$getTimestamp;$getUserVar[voiceJoin]];60]]]
$if[$var[minutes]>=20]
$setUserVar[coins;$sum[$getUserVar[coins];10]]
$setUserVar[voiceJoin;$getTimestamp]
You were in voice for $var[minutes] minutes and earned 10 coins!
$else
You've been in voice for $var[minutes] minute(s). Stay 20 minutes to earn the reward.
$endif
\`\`\`
(Needs a \`coins\` user variable too. Resetting \`voiceJoin\` to now starts the next 20 minutes.)

### Ignore bots in event callbacks
Put \`$onlyIf[$isBot[$authorID]==false;]\` first in callbacks like \`$onVoiceJoin\`, \`$onVoiceLeave\` or \`$onJoined\`, so other bots (music bots) don't trigger them. An empty error message stops silently.

### Cooldowns
\`$cooldown[duration;message]\` limits how often one user can run a command; \`%time%\` in the message is the time left. Put it before anything that changes variables or sends messages: in BDScript 2 the functions above it still run.
\`\`\`
$nomention
$cooldown[1h;Wait %time% before working again.]
$setUserVar[coins;$sum[$getUserVar[coins];5]]
You worked and earned 5 coins.
\`\`\``;
