/**
 * Components V2 helpers. Every bot message is built from `Card`s (one container each, with an
 * embed-like API) plus optional action rows and file components, then wrapped with `v2Message`
 * (send / reply / editReply / update) or `v2Edit` (editing a message that may still be an old
 * embed message).
 *
 * V2 rules worth knowing: a V2 message has no `content` and no `embeds`; text across the whole
 * message is capped at 4000 characters and components at 40; attachments are only shown when a
 * file / media component references them (`attachment://name`).
 */
import {
  ActionRowBuilder,
  ContainerBuilder,
  FileBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  ComponentType,
  type Message,
  type MessageActionRowComponentBuilder,
  type TopLevelComponent
} from 'discord.js';

/** Discord's cap on text across all text displays in one V2 message. */
export const V2_TEXT_MAX = 4000;
/** Discord's cap on components (nested ones included) in one V2 message. */
export const V2_COMPONENTS_MAX = 40;

export interface CardField {
  name: string;
  value: string;
  /** Kept for call-site compatibility with embed fields; V2 has no columns, so it's ignored. */
  inline?: boolean;
}

/** Embed-like builder that renders to a single V2 container. */
export class Card {
  private title?: string;
  private titleUrl?: string;
  private author?: string;
  private description?: string;
  private readonly fields: CardField[] = [];
  private footer?: string;
  private timestamp?: Date;
  private color?: number;
  private thumbnailUrl?: string;
  private imageUrl?: string;
  private readonly rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];

  setTitle(title: string | null | undefined): this {
    this.title = title ?? undefined;
    return this;
  }

  setURL(url: string | null | undefined): this {
    this.titleUrl = url ?? undefined;
    return this;
  }

  /** Shown as a small line above the title. */
  setAuthor(author: string | { name: string } | null | undefined): this {
    this.author = typeof author === 'string' ? author : author?.name;
    return this;
  }

  setDescription(description: string | null | undefined): this {
    this.description = description ?? undefined;
    return this;
  }

  addFields(...fields: (CardField | CardField[])[]): this {
    this.fields.push(...fields.flat());
    return this;
  }

  setFields(...fields: (CardField | CardField[])[]): this {
    this.fields.length = 0;
    return this.addFields(...fields);
  }

  /** Small grey line at the bottom. */
  setFooter(footer: string | { text: string } | null | undefined): this {
    this.footer = typeof footer === 'string' ? footer : footer?.text;
    return this;
  }

  setTimestamp(timestamp: Date | number | null | undefined = new Date()): this {
    this.timestamp = timestamp === null || timestamp === undefined ? undefined : new Date(timestamp);
    return this;
  }

  /** Accent bar colour on the left of the container. */
  setColor(color: number | null | undefined): this {
    this.color = color ?? undefined;
    return this;
  }

  setThumbnail(url: string | null | undefined): this {
    this.thumbnailUrl = url ?? undefined;
    return this;
  }

  setImage(url: string | null | undefined): this {
    this.imageUrl = url ?? undefined;
    return this;
  }

  /** Buttons / select menus shown inside the card, at the bottom. */
  addActionRows(...rows: ActionRowBuilder<MessageActionRowComponentBuilder>[]): this {
    this.rows.push(...rows);
    return this;
  }

  /** Embed-shaped view of what was set (for tests and size checks). */
  toData(): {
    title?: string;
    url?: string;
    author?: string;
    description?: string;
    fields: CardField[];
    footer?: { text: string };
    color?: number;
    thumbnail?: string;
    image?: string;
  } {
    return {
      title: this.title,
      url: this.titleUrl,
      author: this.author,
      description: this.description,
      fields: [...this.fields],
      footer: this.footer ? { text: this.footer } : undefined,
      color: this.color,
      thumbnail: this.thumbnailUrl,
      image: this.imageUrl
    };
  }

  /** The header block: author, title and description, as markdown. */
  private headerText(): string {
    const parts: string[] = [];
    if (this.author) parts.push(`-# ${this.author}`);
    if (this.title) parts.push(this.titleUrl ? `## [${this.title}](${this.titleUrl})` : `## ${this.title}`);
    if (this.description) parts.push(this.description);
    return parts.join('\n');
  }

  private footerText(): string | undefined {
    const parts: string[] = [];
    if (this.footer) parts.push(this.footer);
    if (this.timestamp) parts.push(`<t:${Math.floor(this.timestamp.getTime() / 1000)}:f>`);
    return parts.length ? `-# ${parts.join(' · ')}` : undefined;
  }

  /** All text this card displays, for size checks against `V2_TEXT_MAX`. */
  textLength(): number {
    return [this.headerText(), ...this.fields.map(fieldText), this.footerText() ?? ''].reduce(
      (sum, text) => sum + text.length,
      0
    );
  }

  toContainer(): ContainerBuilder {
    const container = new ContainerBuilder();
    if (this.color !== undefined) container.setAccentColor(this.color);

    const header = this.headerText();
    if (this.thumbnailUrl) {
      // A section needs at least one text display next to its thumbnail.
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(header || '​'))
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(this.thumbnailUrl))
      );
    } else if (header) {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(header));
    }

    if (this.fields.length) {
      if (header || this.thumbnailUrl) container.addSeparatorComponents(smallSeparator());
      // Fields share text displays to save components (each counts toward the 40 cap).
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(this.fields.map(fieldText).join('\n\n')));
    }

    if (this.imageUrl) {
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(this.imageUrl))
      );
    }

    if (this.rows.length) container.addActionRowComponents(...this.rows);

    const footer = this.footerText();
    if (footer) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(footer));

    if (!container.components.length) {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent('​'));
    }
    return container;
  }
}

function fieldText(field: CardField): string {
  return `**${field.name}**\n${field.value}`;
}

function smallSeparator(): SeparatorBuilder {
  return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

/** Plain text block (what used to be message `content`). */
export function text(content: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(content);
}

/** Shows an attachment sent with the message (`files`) as a downloadable file. */
export function fileComponent(name: string): FileBuilder {
  return new FileBuilder().setURL(`attachment://${name}`);
}

/**
 * Mentions in embeds never pinged, but mentions in V2 text displays do. Text here often includes
 * user input (application answers, report reasons, AI output, tips), so nothing pings by default.
 * A reply still notifies the replied-to user (`repliedUser` is unaffected).
 */
export const NO_PINGS = { parse: [] as [] };

export type V2Part =
  Card | ContainerBuilder | TextDisplayBuilder | FileBuilder | ActionRowBuilder<MessageActionRowComponentBuilder>;

export type V2Component = Exclude<V2Part, Card>;

export function toComponents(parts: (V2Part | null | undefined | false)[]): V2Component[] {
  return parts.filter((p): p is V2Part => Boolean(p)).map((p) => (p instanceof Card ? p.toContainer() : p));
}

/**
 * Payload for a new V2 message: `send`, `reply`, `followUp`, `editReply` and `update`.
 * Pass `ephemeral` only where the call accepts it (not `editReply`/`update`, which keep the
 * original message's visibility).
 */
export function v2Message(
  parts: (V2Part | null | undefined | false)[],
  options: { ephemeral?: boolean } = {}
): { components: V2Component[]; flags: number; allowedMentions: typeof NO_PINGS } {
  return {
    components: toComponents(parts),
    flags: MessageFlags.IsComponentsV2 | (options.ephemeral ? MessageFlags.Ephemeral : 0),
    allowedMentions: NO_PINGS
  };
}

/**
 * Payload for editing a message that may still be a pre-V2 embed message: clears its content
 * and embeds and sets the V2 flag. Callers `.catch()` the edit so that a message Discord won't
 * convert stays as it is (fails silently).
 */
export function v2Edit(parts: (V2Part | null | undefined | false)[]): {
  content: null;
  embeds: [];
  components: V2Component[];
  flags: number;
  allowedMentions: typeof NO_PINGS;
} {
  return {
    content: null,
    embeds: [],
    components: toComponents(parts),
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: NO_PINGS
  };
}

/**
 * Edit payload that removes a message's buttons and selects but keeps the rest. A V2 message
 * can't be left with no components, so only its top-level action rows are dropped; an old
 * (embed) message just loses all components.
 */
export function withoutActionRows(message: Message): { components: TopLevelComponent[] | [] } {
  if (!message.flags.has(MessageFlags.IsComponentsV2)) return { components: [] };
  return { components: message.components.filter((component) => component.type !== ComponentType.ActionRow) };
}
