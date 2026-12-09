import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMPONENT_EMBEDS, type ComponentEmbed, type DiscordComponent } from './discord-embed';

const ALLOWED_TYPES = new Set([1, 2, 9, 10, 11, 12, 14, 17]);
const BUTTON_KEYS = new Set(['id', 'type', 'url', 'style', 'label', 'emoji', 'disabled']);

function all(node: DiscordComponent): DiscordComponent[] {
  const children = (node.components as DiscordComponent[] | undefined) ?? [];
  const accessory = node.accessory as DiscordComponent | undefined;
  return [node, ...children.flatMap(all), ...(accessory ? all(accessory) : [])];
}

/** Discord's documented limits: an invalid card shows no preview at all. */
function expectValid(embed: ComponentEmbed, bytes: number) {
  const root = embed.component;
  const nodes = all(root);
  expect(Object.keys(embed)).toEqual(['component']);
  expect(root.type).toBe(17);
  expect(nodes.filter((n) => n.type === 17)).toHaveLength(1);
  expect(bytes).toBeLessThanOrEqual(3000);
  expect(nodes.length).toBeLessThanOrEqual(40);
  for (const node of nodes) expect(ALLOWED_TYPES.has(node.type)).toBe(true);
  for (const row of nodes.filter((n) => n.type === 1)) {
    expect((row.components as DiscordComponent[]).length).toBeLessThanOrEqual(5);
  }
  for (const button of nodes.filter((n) => n.type === 2)) {
    expect(button.style).toBe(5);
    expect(button.label || button.emoji).toBeTruthy();
    expect(String(button.url)).toMatch(/^https:\/\//);
    for (const key of Object.keys(button)) expect(BUTTON_KEYS.has(key)).toBe(true);
  }
  for (const node of nodes.filter((n) => n.type === 11)) {
    expect((node.media as { url: string }).url).toMatch(/^https:\/\/.+\.png$/);
  }
}

describe('Discord component embeds', () => {
  for (const [page, embed] of Object.entries(COMPONENT_EMBEDS)) {
    it(`bdfd-ai.com ${page} card is valid`, () => {
      expectValid(embed, Buffer.byteLength(JSON.stringify(embed)));
    });
  }

  // The bot's GitHub Pages site (docs/) carries its cards inline.
  for (const page of ['index.html', 'legal/index.html', 'legal/privacy-policy.html', 'legal/terms-of-service.html']) {
    it(`GitHub Pages ${page} card is valid and in <head>`, () => {
      const html = readFileSync(fileURLToPath(new URL(`../../../../docs/${page}`, import.meta.url)), 'utf8');
      const head = html.slice(0, html.indexOf('</head>'));
      const match = /<script id="discord:component-embed" type="application\/json">([\s\S]*?)<\/script>/.exec(head);
      expect(match).not.toBeNull();
      expectValid(JSON.parse(match![1]!) as ComponentEmbed, Buffer.byteLength(match![1]!));
    });
  }
});
