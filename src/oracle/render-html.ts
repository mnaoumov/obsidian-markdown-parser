/**
 * @file
 *
 * Renders a document with each adapter and compares the HTML with the reading view's DOM, as the oracle tests do: tags
 * without their `/`, attributes in name order, link targets decoded, and text quotes and spaces as the DOM gives them.
 */

import { micromark } from 'micromark';
import { gfmAutolinkLiteralHtml } from 'micromark-extension-gfm-autolink-literal';
import { gfmStrikethroughHtml } from 'micromark-extension-gfm-strikethrough';
import { gfmTableHtml } from 'micromark-extension-gfm-table';

import type {
  ObsidianQuirkFlags,
  ObsidianSyntaxOptions
} from '../syntax/options.ts';

import { NO_BREAK_SPACE } from '../shared/characters.ts';
import { ensureNonNullable } from '../shared/ensure-non-nullable.ts';
import { parseWithLinkReferences } from '../syntax/lezer/lezer-commonmark.ts';
import { renderLezerHtml } from '../syntax/lezer/lezer-html.ts';
import { createObsidianParser } from '../syntax/lezer/lezer.ts';
import { createObsidianMarkdownIt } from '../syntax/markdown-it/markdown-it.ts';
import { resolveObsidianQuirks } from '../syntax/options.ts';
import { micromarkQuirksHtml } from '../syntax/unified/micromark-quirks.ts';
import { createMicromarkObsidianMarkdown } from '../syntax/unified/micromark.ts';

/**
 * A parser adapter.
 */
export type Adapter = 'lezer' | 'markdown-it' | 'micromark';

/**
 * The options of {@link htmlRenderer}: the syntax and the quirks.
 */
export type HtmlRendererOptions = ObsidianSyntaxOptions;

/**
 * Every adapter.
 */
export const ADAPTERS: readonly Adapter[] = ['lezer', 'markdown-it', 'micromark'];

// The quirks an adapter cannot express: its flag changes nothing there.
const NOT_EXPRESSIBLE: Readonly<Partial<Record<Adapter, readonly (keyof ObsidianQuirkFlags)[]>>> = {
  lezer: ['listItem']
};
const TAG_RE = /<(?<name>[a-z][\da-z]*)(?<attributes>(?:\s+[^\s/=>]+(?:="[^"]*")?)*)\s*\/?>/gu;
const TAG_PARTS_RE = /<(?<name>[a-z][\da-z]*)(?<attributes>(?:\s+[^\s/=>]+(?:="[^"]*")?)*)\s*\/?>/u;
const ATTRIBUTE_RE = /[^\s/=>]+(?:="[^"]*")?/gu;
const BETWEEN_TAGS_RE = />\s+</gu;
const TARGET_ATTRIBUTE_RE = /^(?<name>href|src)="(?<value>[^"]*)"$/u;
const ATTRIBUTE_PARTS_RE = /^(?<name>[^\s/=>]+)(?:="(?<value>[^"]*)")?$/u;
const EMBED_RE = /<span(?<attributes>(?:\s+[^\s/=>]+(?:="[^"]*")?)*\s+class="(?:[^"]*\s)?internal-embed(?:\s[^"]*)?"(?:\s+[^\s/=>]+(?:="[^"]*")?)*)\s*>[\s\S]*?<\/span>/gu;
const CODE_BLOCK_RE = /<pre(?<attributes>(?:\s+[^\s/=>]+(?:="[^"]*")?)*)\s*>(?=<code[\s>])/gu;
const CLASS_LIST_RE = /\s+/u;

// The name and attributes of an opening tag.
interface TagParts {
  readonly attributes: string[];
  readonly name: string;
}

// What the oracle takes off the reading view's DOM: what the view adds to links, headings and blocks.
const DROPPED_ATTRIBUTES: ReadonlySet<string> = new Set(['aria-label', 'data-heading', 'data-href', 'data-tooltip-position', 'dir', 'referrerpolicy', 'rel', 'target']);
const DROPPED_CLASSES: ReadonlySet<string> = new Set(['external-link', 'internal-link', 'is-loaded', 'language-none']);

/**
 * Orders two keys.
 *
 * @param a - A key.
 * @param b - Another key.
 * @returns Their order.
 */
export function compareKeys(a: string, b: string): number {
  return a.localeCompare(b);
}

/**
 * A renderer of documents to HTML, with an adapter and options.
 *
 * @param adapter - The adapter.
 * @param options - The syntax and the quirks.
 * @returns The renderer.
 */
export function htmlRenderer(adapter: Adapter, options: HtmlRendererOptions): (markdown: string) => string {
  switch (adapter) {
    case 'lezer': {
      const parser = createObsidianParser(options);
      return (markdown) => renderLezerHtml(markdown, parseWithLinkReferences(parser, markdown), resolveObsidianQuirks(options));
    }
    case 'markdown-it': {
      const md = createObsidianMarkdownIt(options);
      return (markdown) => md.render(markdown);
    }
    case 'micromark': {
      const extensions = createMicromarkObsidianMarkdown(options);
      return (markdown) => micromark(markdown, { allowDangerousHtml: true, extensions, htmlExtensions: [gfmTableHtml(), gfmStrikethroughHtml(), gfmAutolinkLiteralHtml(), micromarkQuirksHtml] });
    }
    default: {
      throw new Error('Unknown adapter');
    }
  }
}

/**
 * Whether an adapter can express a quirk: `@lezer/markdown` keeps list item continuation internal, so `listItem`
 * changes nothing there.
 *
 * @param adapter - The adapter.
 * @param quirk - The quirk.
 * @returns Whether its flag works in the adapter.
 */
export function isExpressible(adapter: Adapter, quirk: keyof ObsidianQuirkFlags): boolean {
  return NOT_EXPRESSIBLE[adapter]?.includes(quirk) !== true;
}

/**
 * HTML as the DOM serializes it: tags without their `/`, attributes in name order, and text quotes and spaces as such.
 * Link targets are decoded, and what the reading view adds is taken off, as the oracle does: the attributes it puts on
 * links, headings and blocks, the classes of internal and external links, a code block's class, and an embed, which
 * is put back as the image it was.
 *
 * @param html - The HTML.
 * @returns The normalized HTML.
 */
export function normalizeHtml(html: string): string {
  return html
    .replaceAll(EMBED_RE, (embed) => embedImage(embed))
    .replaceAll(CODE_BLOCK_RE, (pre) => openingWithout(pre, 'class'))
    .replaceAll(TAG_RE, (tag) => normalizeTag(tag))
    .replaceAll('&quot;', '"')
    .replaceAll('&nbsp;', () => NO_BREAK_SPACE)
    .replaceAll(BETWEEN_TAGS_RE, '><')
    .trim();
}

// The attributes of the tag that opens `html`.
function attributesOf(html: string): string[] {
  return tagParts(html).attributes;
}

function decodeTarget(attribute: string): string {
  const groups = TARGET_ATTRIBUTE_RE.exec(attribute)?.groups;
  if (!groups) {
    return attribute;
  }
  try {
    return `${ensureNonNullable(groups['name'], 'the name of a target')}="${decodeURI(ensureNonNullable(groups['value'], 'the value of a target'))}"`;
  } catch {
    // A target that is not valid percent-encoding is compared as it is, as the oracle compares it.
    return attribute;
  }
}

// An embed as the image the oracle puts back: its `alt` and `src` alone.
function embedImage(embed: string): string {
  const kept = attributesOf(embed).filter((attribute) => attribute.startsWith('alt=') || attribute.startsWith('src='));
  return `<img${kept.map((attribute) => ` ${attribute}`).join('')}>`;
}

function normalizeAttribute(attribute: string): null | string {
  // `ATTRIBUTE_RE` found the attribute, and `ATTRIBUTE_PARTS_RE` reads the same shape.
  const groups = ensureNonNullable(ATTRIBUTE_PARTS_RE.exec(attribute)?.groups, 'the parts of an attribute');
  const name = ensureNonNullable(groups['name'], 'the name of an attribute');
  if (DROPPED_ATTRIBUTES.has(name)) {
    return null;
  }
  if (name === 'class') {
    const classes = (groups['value'] ?? '').split(CLASS_LIST_RE).filter((value) => value !== '' && !DROPPED_CLASSES.has(value));
    return classes.length > 0 ? `class="${classes.join(' ')}"` : null;
  }
  return decodeTarget(attribute);
}

function normalizeTag(tag: string): string {
  const parts = tagParts(tag);
  const attributes = parts.attributes.map((attribute) => normalizeAttribute(attribute)).filter((attribute) => attribute !== null);
  return `<${[parts.name, ...attributes.toSorted(compareKeys)].join(' ')}>`;
}

// An opening tag without one of its attributes.
function openingWithout(tag: string, name: string): string {
  const parts = tagParts(tag);
  const kept = parts.attributes.filter((attribute) => attribute !== name && !attribute.startsWith(`${name}=`));
  return `<${parts.name}${kept.map((attribute) => ` ${attribute}`).join('')}>`;
}

// The name and attributes of the tag that opens `html`: one `TAG_RE`, `EMBED_RE` or `CODE_BLOCK_RE` found, whose shape
// `TAG_PARTS_RE` reads too.
function tagParts(html: string): TagParts {
  const groups = ensureNonNullable(TAG_PARTS_RE.exec(html)?.groups, 'the parts of a tag');
  return { attributes: groups['attributes']?.match(ATTRIBUTE_RE) ?? [], name: ensureNonNullable(groups['name'], 'the name of a tag') };
}
