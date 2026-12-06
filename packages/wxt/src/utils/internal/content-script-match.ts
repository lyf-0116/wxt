export interface ContentScriptMatchOptions {
  matches?: string | string[];
  excludeMatches?: string | string[];
  includeGlobs?: string | string[];
  excludeGlobs?: string | string[];
  matchAboutBlank?: boolean;
}

export function toArray<T>(value: T | T[] | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * Convert a Chrome content script glob (`*`, `?`, and character classes) into a
 * regular expression. Globs are matched against the full URL.
 */
export function globToRegExp(glob: string): RegExp {
  let pattern = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    switch (char) {
      case '*':
        pattern += '.*';
        break;
      case '?':
        pattern += '.';
        break;
      case '[': {
        let end = i + 1;
        while (end < glob.length && glob[end] !== ']') end++;
        if (end >= glob.length) {
          pattern += '\\[';
          break;
        }

        let characterClass = glob.slice(i + 1, end);
        if (characterClass.startsWith('!')) {
          characterClass = `^${characterClass.slice(1)}`;
        }
        pattern += `[${characterClass}]`;
        i = end;
        break;
      }
      case '\\':
        if (i + 1 < glob.length) {
          pattern += escapeRegExp(glob[++i]);
        } else {
          pattern += '\\\\';
        }
        break;
      default:
        pattern += escapeRegExp(char);
    }
  }
  return new RegExp(`^${pattern}$`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesGlob(url: string, glob: string): boolean {
  return globToRegExp(glob).test(url);
}

/**
 * Returns true when a content script with the provided options should be
 * injected into the URL. This mirrors the manifest's matching rules, including
 * the options that the scripting API does not support (globs and
 * matchAboutBlank).
 */
export function isUrlMatchedByContentScript(
  url: string,
  options: ContentScriptMatchOptions,
): boolean {
  if (options.matchAboutBlank && url === 'about:blank') return true;

  const matches = toArray(options.matches);
  const isMatch =
    matches.length === 0
      ? true
      : matches.some((pattern) => safeMatchPatternIncludes(pattern, url));
  if (!isMatch) return false;

  const includeGlobs = toArray(options.includeGlobs);
  if (
    includeGlobs.length > 0 &&
    !includeGlobs.some((glob) => matchesGlob(url, glob))
  ) {
    return false;
  }

  const excludeMatches = toArray(options.excludeMatches);
  if (
    excludeMatches.some((pattern) => safeMatchPatternIncludes(pattern, url))
  ) {
    return false;
  }

  const excludeGlobs = toArray(options.excludeGlobs);
  if (excludeGlobs.some((glob) => matchesGlob(url, glob))) {
    return false;
  }

  return true;
}

export const matchesContentScriptUrl = isUrlMatchedByContentScript;
export const matchesContentScript = isUrlMatchedByContentScript;

function safeMatchPatternIncludes(pattern: string, url: string): boolean {
  try {
    return matchPatternIncludes(pattern, url);
  } catch {
    return false;
  }
}

const MATCH_PATTERN_PROTOCOLS = [
  'http',
  'https',
  'file',
  'ftp',
  'urn',
  'ws',
  'wss',
];

function matchPatternIncludes(pattern: string, url: string): boolean {
  const parsedUrl = new URL(url);
  if (pattern === '<all_urls>') {
    return MATCH_PATTERN_PROTOCOLS.includes(parsedUrl.protocol.slice(0, -1));
  }

  const match = /^(.*):\/\/(.*?)(\/.*)$/.exec(pattern);
  if (match == null) return false;
  const [, protocol, hostname, pathname] = match;
  const protocols =
    protocol === '*' ? ['http', 'https'] : [protocol.toLowerCase()];
  if (!protocols.includes(parsedUrl.protocol.slice(0, -1))) return false;

  const hostnameRegexes = [
    matchPatternPartToRegExp(hostname),
    matchPatternPartToRegExp(hostname.replace(/^\*\./, '')),
  ];
  if (!hostnameRegexes.some((regex) => regex.test(parsedUrl.hostname))) {
    return false;
  }

  return matchPatternPartToRegExp(pathname).test(parsedUrl.pathname);
}

function matchPatternPartToRegExp(value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\\\*/g, '.*')}$`);
}
