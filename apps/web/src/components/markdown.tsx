'use client';

import type { Element, ElementContent } from 'hast';
import { common, type LanguageFn } from 'lowlight';
import { memo, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { BDSCRIPT_LANGUAGES } from '@/lib/bdscript-highlight';
import { Highlighted } from './bdscript-editor';
import { CopyButton } from './ui';

/** BDScript for rehype-highlight, so the language is known; code blocks draw it with `Highlighted` instead. */
const bdscript: LanguageFn = () => ({
  name: 'BDScript',
  case_insensitive: true,
  contains: [
    { scope: 'title.function', match: /\$[A-Za-z_][\w]*/ },
    { scope: 'punctuation', match: /[[\];]/ },
    { scope: 'number', match: /\b\d+(\.\d+)?\b/ }
  ]
});

const LANGUAGES = { ...common, bdscript };
const ALIASES = { bdscript: ['bds', 'bdfd', 'bdscript2'] };

function textOf(node: ElementContent | Element): string {
  if (node.type === 'text') return node.value;
  if ('children' in node) return node.children.map((c) => textOf(c as ElementContent)).join('');
  return '';
}

export interface CodeAction {
  label: string;
  icon?: ReactNode;
  onClick: (code: string, language: string) => void;
}

/** Markdown with GFM, highlighted code blocks (copy + extra actions) and links in new tabs. */
export const Markdown = memo(function Markdown({
  text,
  codeActions = []
}: {
  text: string;
  codeActions?: CodeAction[];
}) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { languages: LANGUAGES, aliases: ALIASES, detect: false }]]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
          pre: ({ node, children }) => {
            const code = node?.children.find((c): c is Element => c.type === 'element' && c.tagName === 'code');
            const classes = (code?.properties.className as string[] | undefined) ?? [];
            const language = classes.find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? '';
            const raw = code ? textOf(code).replace(/\n$/, '') : '';
            return (
              <div className="code-block">
                <div className="code-head">
                  <span className="code-lang">{language || 'text'}</span>
                  <div className="code-actions">
                    {codeActions.map((action) => (
                      <button
                        key={action.label}
                        className="btn ghost small"
                        onClick={() => action.onClick(raw, language)}
                      >
                        {action.icon}
                        {action.label}
                      </button>
                    ))}
                    <CopyButton text={raw} />
                  </div>
                </div>
                <pre>
                  {language && BDSCRIPT_LANGUAGES.has(language.toLowerCase()) ? (
                    <code className="bdscript">
                      <Highlighted code={raw} />
                    </code>
                  ) : (
                    children
                  )}
                </pre>
              </div>
            );
          },
          table: ({ node: _node, ...props }) => (
            <div className="table-wrap">
              <table {...props} />
            </div>
          )
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
