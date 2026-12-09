import { BaseManager } from '@lib/managers/base.manager.js';
import { container } from '@sapphire/framework';
import {
  ACCESS_VERSION_KEY,
  AccessRulesStore,
  type AccountRule,
  type LimitRule,
  type RoleRule
} from '@application-bot/db/access-rules.js';

export type AccessUserRule = AccountRule & { user: string };

/** Everything `/ai-access show` lists. */
export interface AccessRules {
  roles: Pick<RoleRule, 'role' | 'mode'>[];
  /** Accounts with a status, a limit override or premium. */
  users: AccessUserRule[];
  limits: LimitRule[];
}

/**
 * Web chat access rules (`/ai-access`), through the store the admin pages use too. They don't
 * apply to the bot's own AI.
 */
export default class AiAccessManager extends BaseManager {
  readonly rules = new AccessRulesStore(this.drizzle, {
    invalidate: () => container.redis.incr(ACCESS_VERSION_KEY),
    ownerId: process.env.OWNER
  });

  constructor() {
    super('aiAccess');
  }

  public async create() {
    throw new Error('Use aiAccess.rules');
  }

  public async delete() {
    throw new Error('Use aiAccess.rules');
  }

  public async get() {
    return this.getRules();
  }

  public async update() {
    throw new Error('Use aiAccess.rules');
  }

  public async getRules(): Promise<AccessRules> {
    const [roles, users, limits] = await Promise.all([this.rules.roles(), this.rules.accounts(), this.rules.limits()]);
    return { roles, users, limits };
  }
}
