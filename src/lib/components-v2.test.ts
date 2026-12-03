import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  MessageFlagsBitField,
  type APIContainerComponent,
  type APISectionComponent,
  type APITextDisplayComponent,
  type Message
} from 'discord.js';
import { describe, expect, it } from 'vitest';
import { Card, fileComponent, text, v2Edit, v2Message, withoutActionRows } from './components-v2.js';

const json = (card: Card) => card.toContainer().toJSON() as APIContainerComponent;
const texts = (container: APIContainerComponent) =>
  container.components
    .filter((c): c is APITextDisplayComponent => c.type === ComponentType.TextDisplay)
    .map((c) => c.content);

describe('Card', () => {
  it('renders title, linked title, description, fields and footer as text', () => {
    const container = json(
      new Card()
        .setTitle('Title')
        .setURL('https://example.com')
        .setDescription('Body')
        .addFields({ name: 'A', value: '1' }, [{ name: 'B', value: '2', inline: true }])
        .setFooter({ text: 'Foot' })
        .setColor(0xff0000)
    );
    expect(container.accent_color).toBe(0xff0000);
    expect(texts(container)).toEqual(['## [Title](https://example.com)\nBody', '**A**\n1\n\n**B**\n2', '-# Foot']);
    expect(container.components.some((c) => c.type === ComponentType.Separator)).toBe(true);
  });

  it('puts a thumbnail next to the header in a section', () => {
    const container = json(new Card().setTitle('T').setThumbnail('https://example.com/a.png'));
    const section = container.components[0] as APISectionComponent;
    expect(section.type).toBe(ComponentType.Section);
    expect(section.accessory.type).toBe(ComponentType.Thumbnail);
  });

  it('adds a timestamp to the footer line and keeps action rows inside', () => {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('x').setLabel('X').setStyle(ButtonStyle.Primary)
    );
    const container = json(new Card().setFooter('F').setTimestamp(new Date(1_000_000)).addActionRows(row));
    expect(texts(container).at(-1)).toBe('-# F · <t:1000:f>');
    expect(container.components.some((c) => c.type === ComponentType.ActionRow)).toBe(true);
  });

  it('is never empty (Discord rejects an empty container)', () => {
    expect(json(new Card()).components).toHaveLength(1);
  });

  it('exposes what was set via toData', () => {
    const data = new Card().setTitle('T').setDescription('D').setFooter('F').toData();
    expect(data).toMatchObject({ title: 'T', description: 'D', footer: { text: 'F' }, fields: [] });
  });
});

describe('payloads', () => {
  it('v2Message sets the V2 flag, plus ephemeral when asked', () => {
    expect(v2Message([text('hi')]).flags).toBe(MessageFlags.IsComponentsV2);
    expect(v2Message([text('hi')], { ephemeral: true }).flags).toBe(
      MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    );
  });

  it('v2Message turns cards into containers and drops empty parts', () => {
    const { components } = v2Message([new Card().setTitle('T'), null, false, fileComponent('a.txt')]);
    expect(components.map((c) => c.toJSON().type)).toEqual([ComponentType.Container, ComponentType.File]);
    expect(components[1]!.toJSON()).toMatchObject({ file: { url: 'attachment://a.txt' } });
  });

  it('never pings: mentions in V2 text would, unlike embeds', () => {
    expect(v2Message([text('<@1>')]).allowedMentions).toEqual({ parse: [] });
    expect(v2Edit([text('<@1>')]).allowedMentions).toEqual({ parse: [] });
  });

  it('v2Edit clears content and embeds of an old message', () => {
    expect(v2Edit([text('x')])).toMatchObject({ content: null, embeds: [], flags: MessageFlags.IsComponentsV2 });
  });
});

describe('withoutActionRows', () => {
  const fakeMessage = (flags: number, types: ComponentType[]) =>
    ({ flags: new MessageFlagsBitField(flags), components: types.map((type) => ({ type })) }) as unknown as Message;

  it('keeps the non-button parts of a V2 message', () => {
    const payload = withoutActionRows(
      fakeMessage(MessageFlags.IsComponentsV2, [ComponentType.Container, ComponentType.ActionRow])
    );
    expect(payload.components.map((c) => c.type)).toEqual([ComponentType.Container]);
  });

  it('clears every component of an old message', () => {
    expect(withoutActionRows(fakeMessage(0, [ComponentType.ActionRow])).components).toEqual([]);
  });
});
