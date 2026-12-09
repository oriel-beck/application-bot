/** Response shapes of the API (apps/api). Dates arrive as ISO strings. */

export type Scope =
  | 'usage.view'
  | 'settings.maintenance'
  | 'settings.models'
  | 'settings.limits'
  | 'access.roles'
  | 'access.accounts'
  | 'accounts.premium'
  | 'audit.view'
  | 'feedback.view'
  | 'admins.grant';

export interface WindowUsage {
  usedUsd: number;
  limitUsd: number;
  resetsAt: string | null;
}

export interface Usage {
  session: WindowUsage;
  week: WindowUsage;
}

export interface Me {
  user: { id: string; username: string; displayName: string | null; avatar: string | null };
  scopes: Scope[];
  maintenance: { enabled: boolean; message: string };
  access:
    | { allowed: true; canAsk: boolean; message?: string; reason?: string | null }
    | { allowed: false; reason: string; message: string };
  premium?: boolean;
  usage?: Usage;
  defaultModel?: string;
}

export interface ChatSummary {
  id: string;
  title: string;
  model: string | null;
  source: 'web' | 'discord';
  discordKind: 'support_thread' | 'intl_thread' | 'ticket' | null;
  /** Pinned to the top of the list since then. */
  pinnedAt: string | null;
  updatedAt: string;
}

export interface Chat extends ChatSummary {
  discordChannel: string | null;
  createdAt: string;
}

export interface Source {
  title: string;
  url: string;
}

export interface Message {
  id: string;
  chat: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'complete' | 'error' | 'stopped';
  model: string | null;
  sources: Source[] | null;
  cost: number | null;
  askedById: string | null;
  askedByName: string | null;
  /** User messages: saved code attached with @. */
  refs?: CodeRef[] | null;
  /** Assistant messages: the user's rating. */
  feedback?: Feedback | null;
  createdAt: string;
}

export type FeedbackReason = 'wrong_code' | 'made_up' | 'not_answered' | 'unclear' | 'other';

export interface Feedback {
  rating: 'up' | 'down';
  reasons: FeedbackReason[];
  comment: string | null;
}

/** A rating on the admin review page. */
export interface FeedbackEntry extends Feedback {
  id: string;
  user: string;
  userName: string | null;
  question: string;
  refs: CodeRef[] | null;
  answer: string;
  model: string | null;
  sources: Source[] | null;
  answeredAt: string;
  updatedAt: string;
  reviewedAt: string | null;
  reviewedByName: string | null;
  note: string | null;
}

export interface CodeRef {
  id: string;
  title: string;
  version: number;
  language: string;
  code: string;
}

export interface WebModel {
  id: string;
  name: string;
  contextLength: number;
  promptPerM: number;
  completionPerM: number;
  premium: boolean;
  recommended: boolean;
}

export interface ArtifactSummary {
  id: string;
  title: string;
  trigger: string | null;
  language: string;
  updatedAt: string;
  deletedAt: string | null;
  versions: number | null;
}

export interface Artifact {
  id: string;
  title: string;
  /** The BDFD command trigger, when known (imported commands). */
  trigger: string | null;
  language: string;
  sourceMessage: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ArtifactVersion {
  id: string;
  artifact: string;
  version: number;
  code: string;
  note: string | null;
  createdAt: string;
  /** When a newer version replaced it (it's deleted 30 days later); null for the latest. */
  supersededAt: string | null;
}

export interface Diagnostic {
  kind: string;
  name: string;
  line: number;
  column: number;
  message: string;
}

export interface SimEmbed {
  title?: string;
  description?: string;
  color?: number;
  url?: string;
  footer?: string;
  footerIcon?: string;
  author?: string;
  authorIcon?: string;
  authorUrl?: string;
  thumbnail?: string;
  image?: string;
  timestamp?: string;
  fields: { name: string; value: string; inline: boolean }[];
}

export interface SimButton {
  id: string;
  label: string;
  style: 'primary' | 'secondary' | 'success' | 'danger' | 'link';
  disabled?: boolean;
  emoji?: string;
}

export interface SimSelectMenu {
  id: string;
  placeholder?: string;
  options: { label: string; value: string; description?: string }[];
}

export type SimComponentRow = { type: 'buttons'; buttons: SimButton[] } | { type: 'select'; menu: SimSelectMenu };

export interface SimResult {
  content: string;
  embeds: SimEmbed[];
  components: SimComponentRow[];
  stoppedBy?: 'stop' | 'onlyIf' | 'argsCheck' | 'error' | 'unsupported';
  unsupportedReason?: string;
  sideEffects: string[];
  notSimulated: string[];
  notes: string[];
}

export interface Limits {
  sessionUsd: number;
  weeklyUsd: number;
}

export interface Settings {
  maintenance: { enabled: boolean; message: string };
  models: {
    defaultModel: string;
    recommended: string[];
    maxPromptPerM: number;
    maxCompletionPerM: number;
    premiumBlocklist: string[];
  };
  limits: { premiumSessionUsd: number; premiumWeeklyUsd: number; dailyCapUsd: number };
}

export interface GuildRole {
  id: string;
  name: string;
  color: number;
  position: number;
  managed: boolean;
}

export interface AccountRule {
  user: string;
  status: 'allowed' | 'blocked' | 'restricted' | null;
  reason: string | null;
  sessionUsd: number | null;
  weeklyUsd: number | null;
  premium: boolean;
  premiumUntil: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface AccountRow {
  id: string;
  username: string | null;
  displayName: string | null;
  avatar: string | null;
  lastSeenAt: string | null;
  status: AccountRule['status'];
  reason: string | null;
  sessionUsd: number | null;
  weeklyUsd: number | null;
  premium: boolean;
  premiumUntil: string | null;
  spentLast7Days: number;
}

export type AccessDecision =
  | {
      allowed: true;
      canAsk: boolean;
      restrictedReason?: string | null;
      premium: boolean;
      limits: Limits;
      scopes: Scope[];
    }
  | { allowed: false; reason: string; detail?: string | null; scopes: Scope[] };

export interface AccountDetail {
  profile: {
    id: string;
    username: string;
    displayName: string | null;
    avatar?: string | null;
    createdAt?: string;
    lastSeenAt?: string;
  } | null;
  signedIn: boolean;
  rule: AccountRule | null;
  access: AccessDecision | null;
  usage: Usage | null;
  recentUsage: { model: string; cost: number; repairCost: number; createdAt: string }[];
  totals: { chats: number; savedCode: number; spent: number };
}

export interface Grant {
  subjectType: 'user' | 'role';
  subjectId: string;
  username: string | null;
  scopes: Scope[];
  grantedBy: string;
  updatedAt: string;
}

export interface AuditEntry {
  id: string;
  actor: string;
  actorName: string | null;
  action: string;
  target: string | null;
  details: unknown;
  createdAt: string;
}

export interface Overview {
  spent: { today: number; last7Days: number; last30Days: number };
  dailyCapUsd: number;
  users: { total: number; activeLast7Days: number };
  answersLast7Days: number;
  topModelsLast7Days: { model: string; answers: number; cost: number }[];
  openRouter: { keyUsage: number | null; keyLimit: number | null; balance: number | null };
}
