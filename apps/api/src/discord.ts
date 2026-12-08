const API = 'https://discord.com/api/v10';

export interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

export class DiscordError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** Discord OAuth (login with `identify` only) and bot-token member lookups. */
export class DiscordClient {
  constructor(
    private readonly options: { clientId: string; clientSecret: string; botToken: string; redirectUri: string }
  ) {}

  authorizeUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.options.clientId,
      response_type: 'code',
      redirect_uri: this.options.redirectUri,
      scope: 'identify',
      state,
      prompt: 'none'
    });
    return `https://discord.com/oauth2/authorize?${params}`;
  }

  /** Exchange an OAuth code and return the user it belongs to. */
  async userFromCode(code: string): Promise<DiscordUser> {
    const tokenRes = await fetch(`${API}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.options.redirectUri,
        client_id: this.options.clientId,
        client_secret: this.options.clientSecret
      }),
      signal: AbortSignal.timeout(15_000)
    });
    if (!tokenRes.ok) throw new DiscordError(`OAuth token exchange failed: HTTP ${tokenRes.status}`, tokenRes.status);
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    const userRes = await fetch(`${API}/users/@me`, {
      headers: { Authorization: `Bearer ${access_token}` },
      signal: AbortSignal.timeout(15_000)
    });
    if (!userRes.ok) throw new DiscordError(`Fetching the user failed: HTTP ${userRes.status}`, userRes.status);
    return (await userRes.json()) as DiscordUser;
  }

  /** The member's role IDs, or null if they aren't in the guild. */
  async memberRoles(guildId: string, userId: string): Promise<string[] | null> {
    const res = await fetch(`${API}/guilds/${guildId}/members/${userId}`, {
      headers: { Authorization: `Bot ${this.options.botToken}` },
      signal: AbortSignal.timeout(15_000)
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new DiscordError(`Fetching the member failed: HTTP ${res.status}`, res.status);
    return ((await res.json()) as { roles: string[] }).roles;
  }

  private rolesCache: { at: number; roles: DiscordRole[] } | null = null;

  /** The guild's roles, highest first, cached for 5 minutes (for the admin pages' pickers). */
  async guildRoles(guildId: string): Promise<DiscordRole[]> {
    if (this.rolesCache && Date.now() - this.rolesCache.at < 300_000) return this.rolesCache.roles;
    const res = await fetch(`${API}/guilds/${guildId}/roles`, {
      headers: { Authorization: `Bot ${this.options.botToken}` },
      signal: AbortSignal.timeout(15_000)
    });
    if (!res.ok) throw new DiscordError(`Fetching the roles failed: HTTP ${res.status}`, res.status);
    const roles = ((await res.json()) as DiscordRole[])
      .filter((role) => role.id !== guildId)
      .map(({ id, name, color, position, managed }) => ({ id, name, color, position, managed }))
      .sort((a, b) => b.position - a.position);
    this.rolesCache = { at: Date.now(), roles };
    return roles;
  }

  /** A user's public profile (for accounts that never signed in), or null. */
  async user(userId: string): Promise<DiscordUser | null> {
    const res = await fetch(`${API}/users/${userId}`, {
      headers: { Authorization: `Bot ${this.options.botToken}` },
      signal: AbortSignal.timeout(15_000)
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new DiscordError(`Fetching the user failed: HTTP ${res.status}`, res.status);
    return (await res.json()) as DiscordUser;
  }
}

export interface DiscordRole {
  id: string;
  name: string;
  color: number;
  position: number;
  managed: boolean;
}

export function avatarUrl(user: { id: string; avatar: string | null }): string {
  if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(user.id) >> 22n) % 6n)}.png`;
}
