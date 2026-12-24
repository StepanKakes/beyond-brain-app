import { useMemo } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import {
  BEYOND_FILE_SCHEME,
  fileDirname,
  parseBeyondFileHref,
  remarkBeyondFilePaths,
  resolveRelative,
} from '../components/beyond/beyondFilePaths';
import { rehypeWords } from '../components/beyond/chat/rehypeWords';

import { navigate } from './router';

/** Soubor v brainu, na který odkaz míří, nebo null u webu a kotvy. */
function brainFile(href: string, from?: string): string | null {
  const named = parseBeyondFileHref(href);
  if (named) return named;
  const local = href && !href.startsWith('#') && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href);
  if (!local || !from) return null;
  const target = href.split('#')[0];
  try {
    return resolveRelative(fileDirname(from), decodeURIComponent(target));
  } catch {
    return resolveRelative(fileDirname(from), target);
  }
}

const WORDS = [rehypeWords];

/**
 * `path` je soubor, ze kterého text pochází, podle něj se čtou relativní odkazy.
 * S `arriving` naskočí text po slovech.
 */
export default function Markdown({ text, path, arriving = false }: { text: string; path?: string; arriving?: boolean }) {
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        const file = brainFile(href || '', path);
        if (file) {
          const url = `/m/soubory?p=${encodeURIComponent(file)}`;
          return (
            <a
              href={url}
              onClick={(event) => {
                event.preventDefault();
                navigate(url);
              }}
            >
              {children}
            </a>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        );
      },
    }),
    [path],
  );
  return (
    <div className="m-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBeyondFilePaths]}
        urlTransform={(url) => (url.startsWith(BEYOND_FILE_SCHEME) ? url : defaultUrlTransform(url))}
        rehypePlugins={arriving ? WORDS : undefined}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
