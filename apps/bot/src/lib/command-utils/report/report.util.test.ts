import { Colors, ComponentType, type APIContainerComponent, type Message, type User } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { Card, toComponents } from '../../components-v2.js';
import { buildResolvedReport, generateReportComponents } from './report.util.js';

const resolver = { toString: () => '<@1>' } as unknown as User;
const containerJson = (payload: ReturnType<typeof buildResolvedReport>) =>
  payload.components
    .map((c) => c.toJSON())
    .filter((c) => c.type === ComponentType.Container) as APIContainerComponent[];

describe('buildResolvedReport', () => {
  it('turns a V2 report green and drops its buttons', () => {
    const sent = toComponents([new Card().setTitle('New report').setColor(Colors.Red), ...generateReportComponents()]);
    const message = { embeds: [], components: sent.map((c) => ({ type: c.toJSON().type, toJSON: () => c.toJSON() })) };

    const payload = buildResolvedReport(message as unknown as Message, resolver);
    const types = payload.components.map((c) => c.toJSON().type);
    expect(types).toEqual([ComponentType.Container, ComponentType.TextDisplay]);
    expect(containerJson(payload)[0]!.accent_color).toBe(Colors.Green);
    expect(payload.components[1]!.toJSON()).toMatchObject({ content: 'Resolved by <@1>.' });
  });

  it('converts a report sent as an embed before the switch', () => {
    const message = {
      embeds: [{ title: 'New report from x', description: 'Jump', fields: [{ name: 'User', value: '<@2>' }] }],
      components: []
    };
    const payload = buildResolvedReport(message as unknown as Message, resolver);
    expect(payload).toMatchObject({ content: null, embeds: [] });
    const [container] = containerJson(payload);
    expect(container!.accent_color).toBe(Colors.Green);
    expect(JSON.stringify(container)).toContain('**User**');
  });
});
