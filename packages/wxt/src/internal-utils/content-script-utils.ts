import type { Browser } from '@wxt-dev/browser';

import type { ContentScriptEntrypoint, ResolvedConfig } from '../types';
import { isUrlMatchedByContentScript } from '../utils/internal/content-script-match';
import type { ContentScriptMatchOptions } from '../utils/internal/content-script-match';
import { getEntrypointBundlePath } from './entrypoint-utils';
import type { ManifestContentScript } from './type-utils';

export {
  globToRegExp,
  isUrlMatchedByContentScript,
  matchesContentScript,
  matchesGlob,
  matchesContentScriptUrl,
  toArray,
} from '../utils/internal/content-script-match';
export type { ContentScriptMatchOptions };

export interface ContentScriptGroup {
  options: ContentScriptEntrypoint['options'];
  entrypoints: ContentScriptEntrypoint[];
}

/**
 * Returns a unique and consistent string hash based on a content scripts
 * options.
 *
 * It is able to recognize default values,
 */
export function hashContentScriptOptions(
  options: ContentScriptEntrypoint['options'],
): string {
  const simplifiedOptions = mapWxtOptionsToContentScript(
    options,
    undefined,
    undefined,
  );

  // Remove undefined fields and use defaults to generate hash
  Object.keys(simplifiedOptions).forEach((key) => {
    // @ts-expect-error: key not typed as keyof ...
    if (simplifiedOptions[key] == null) delete simplifiedOptions[key];
  });

  const withDefaults: ManifestContentScript = {
    exclude_globs: [],
    exclude_matches: [],
    include_globs: [],
    match_about_blank: false,
    run_at: 'document_idle',
    all_frames: false,
    match_origin_as_fallback: false,
    world: 'ISOLATED',
    ...simplifiedOptions,
  };
  return JSON.stringify(
    Object.entries(withDefaults)
      // Sort any arrays so their values are consistent
      .map<[string, unknown]>(([key, value]) => {
        if (Array.isArray(value)) return [key, [...value].sort()];
        else return [key, value];
      })
      // Sort all the fields alphabetically
      .sort((l, r) => l[0].localeCompare(r[0])),
  );
}

/**
 * Content scripts with the same manifest options are represented by a single
 * declaration in production builds. Use the same grouping everywhere a
 * declaration's identity is needed, instead of inventing a new identity from
 * the first JS file in the group.
 */
export function groupContentScriptsByOptions(
  contentScripts: ContentScriptEntrypoint[],
): ContentScriptGroup[] {
  const groups = new Map<string, ContentScriptGroup>();
  for (const script of contentScripts) {
    const hash = hashContentScriptOptions(script.options);
    const group = groups.get(hash);
    if (group) {
      group.entrypoints.push(script);
    } else {
      groups.set(hash, {
        options: script.options,
        entrypoints: [script],
      });
    }
  }
  return Array.from(groups.values());
}

export const groupContentScripts = groupContentScriptsByOptions;

/**
 * The stable identity of a content script is its entrypoint name (the same name
 * used by `ContentScriptContext`), not the first file in its generated JS
 * array.
 */
export function getContentScriptId(
  entrypoint: Pick<ContentScriptEntrypoint, 'name'>,
): string {
  return entrypoint.name;
}

export function getContentScriptRegistrationId(
  entrypoint: Pick<ContentScriptEntrypoint, 'name'>,
): string {
  return `wxt:${getContentScriptId(entrypoint)}`;
}

export function getContentScriptGroupId(
  entrypoints: Pick<ContentScriptEntrypoint, 'name'>[],
): string {
  return entrypoints
    .map((entrypoint) => getContentScriptId(entrypoint))
    .sort()
    .join('+');
}

export function getContentScriptGroupRegistrationId(
  entrypoints: Pick<ContentScriptEntrypoint, 'name'>[],
): string {
  return `wxt:${getContentScriptGroupId(entrypoints)}`;
}

/**
 * Checks a tab URL against the same options used to generate a manifest content
 * script declaration.
 */
export function contentScriptMatchesUrl(
  url: string,
  options: ContentScriptMatchOptions,
): boolean {
  return isUrlMatchedByContentScript(url, options);
}

export function mapWxtOptionsToContentScript(
  options: ContentScriptEntrypoint['options'],
  js: string[] | undefined,
  css: string[] | undefined,
): ManifestContentScript {
  return {
    matches: options.matches ?? [],
    all_frames: options.allFrames,
    match_about_blank: options.matchAboutBlank,
    exclude_globs: options.excludeGlobs,
    exclude_matches: options.excludeMatches,
    include_globs: options.includeGlobs,
    run_at: options.runAt,
    css,
    js,
    match_origin_as_fallback: options.matchOriginAsFallback,
    world: options.world,
  };
}

export function mapWxtOptionsToRegisteredContentScript(
  options: ContentScriptEntrypoint['options'],
  js: string[] | undefined,
  css: string[] | undefined,
): Omit<Browser.scripting.RegisteredContentScript, 'id'> &
  ContentScriptMatchOptions {
  return {
    allFrames: options.allFrames,
    excludeMatches: options.excludeMatches,
    matchOriginAsFallback: options.matchOriginAsFallback,
    matches: options.matches ?? [],
    runAt: options.runAt,
    js,
    css,
    world: options.world,
    ...(options.includeGlobs == null
      ? {}
      : { includeGlobs: options.includeGlobs }),
    ...(options.excludeGlobs == null
      ? {}
      : { excludeGlobs: options.excludeGlobs }),
    ...(options.matchAboutBlank == null
      ? {}
      : { matchAboutBlank: options.matchAboutBlank }),
  };
}

export function getContentScriptJs(
  config: ResolvedConfig,
  entrypoint: ContentScriptEntrypoint,
): string[] {
  return [getEntrypointBundlePath(entrypoint, config.outDir, '.js')];
}
