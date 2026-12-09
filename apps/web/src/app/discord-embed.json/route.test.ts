import { describe, expect, it } from 'vitest';
import { DISCORD_EMBED } from './route';

interface Node {
  type: number;
  components?: Node[];
  accessory?: Node;
  [key: string]: unknown;
}

const ALLOWED_TYPES = new Set([1, 2, 9, 10, 11, 12, 14, 17]);
const BUTTON_KEYS = new Set(['id', 'type', 'url', 'style', 'label', 'emoji', 'disabled']);

function all(node: Node): Node[] {
  return [node, ...(node.components ?? []).flatMap(all), ...(node.accessory ? all(node.accessory) : [])];
}

// Discord shows no preview at all for an invalid payload, so its documented limits are checked here.
describe('Discord component embed', () => {
  const root = DISCORD_EMBED.component as Node;
  const nodes = all(root);

  it('is one top-level container within 3,000 bytes and 40 components', () => {
    expect(Object.keys(DISCORD_EMBED)).toEqual(['component']);
    expect(root.type).toBe(17);
    expect(nodes.filter((n) => n.type === 17)).toHaveLength(1);
    expect(Buffer.byteLength(JSON.stringify(DISCORD_EMBED))).toBeLessThanOrEqual(3000);
    expect(nodes.length).toBeLessThanOrEqual(40);
  });

  it('uses only compatible components, and link buttons with allowed keys', () => {
    for (const node of nodes) expect(ALLOWED_TYPES.has(node.type)).toBe(true);
    for (const button of nodes.filter((n) => n.type === 2)) {
      expect(button.style).toBe(5);
      expect(button.label || button.emoji).toBeTruthy();
      expect(String(button.url)).toMatch(/^https:\/\//);
      for (const key of Object.keys(button)) expect(BUTTON_KEYS.has(key)).toBe(true);
    }
  });

  it('links absolute https media', () => {
    for (const node of nodes.filter((n) => n.type === 11)) {
      expect((node.media as { url: string }).url).toMatch(/^https:\/\/.+\.png$/);
    }
  });
});
