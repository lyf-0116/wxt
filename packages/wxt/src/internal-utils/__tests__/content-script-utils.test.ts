import { describe, expect, it, beforeEach } from 'vitest';

import type { ContentScriptEntrypoint } from '../../types';
import {
  groupContentScriptsByOptions,
  hashContentScriptOptions,
  isUrlMatchedByContentScript,
  mapWxtOptionsToRegisteredContentScript,
} from '../content-script-utils';
import { setFakeWxt } from '../testing/fake-objects';

function contentScript(
  name: string,
  matches: string[],
): ContentScriptEntrypoint {
  return {
    type: 'content-script',
    name,
    inputPath: `entrypoints/${name}.content.ts`,
    outputDir: 'content-scripts',
    options: { matches },
    skipped: false,
  };
}

describe('Content Script Utils', () => {
  beforeEach(() => {
    setFakeWxt();
  });

  describe('hashContentScriptOptions', () => {
    it('should return a string containing all the options with defaults applied', () => {
      const hash = hashContentScriptOptions({ matches: [] });

      expect(hash).toEqual(
        '[["all_frames",false],["exclude_globs",[]],["exclude_matches",[]],["include_globs",[]],["match_about_blank",false],["match_origin_as_fallback",false],["matches",[]],["run_at","document_idle"],["world","ISOLATED"]]',
      );
    });

    it('should be consistent regardless of the object ordering and default values', () => {
      const hash1 = hashContentScriptOptions({
        allFrames: true,
        matches: ['*://google.com/*', '*://example.com/*'],
        matchAboutBlank: false,
      });
      const hash2 = hashContentScriptOptions({
        matches: ['*://example.com/*', '*://google.com/*'],
        allFrames: true,
      });

      expect(hash1).toBe(hash2);
    });

    it('should not mutate the content script options while hashing', () => {
      const matches = ['*://b.example/*', '*://a.example/*'];
      hashContentScriptOptions({ matches });

      expect(matches).toEqual(['*://b.example/*', '*://a.example/*']);
    });
  });

  describe('groupContentScriptsByOptions', () => {
    it('should group content scripts that would share a manifest declaration', () => {
      const groups = groupContentScriptsByOptions([
        contentScript('one', ['*://example.com/*']),
        contentScript('two', ['*://example.com/*']),
        contentScript('three', ['*://other.example/*']),
      ]);

      expect(
        groups.map((group) => group.entrypoints.map((e) => e.name)),
      ).toEqual([['one', 'two'], ['three']]);
    });
  });

  describe('isUrlMatchedByContentScript', () => {
    it('should match <all_urls> and exclude matching patterns', () => {
      expect(
        isUrlMatchedByContentScript('https://example.com/page', {
          matches: ['<all_urls>'],
          excludeMatches: ['https://example.com/private/*'],
        }),
      ).toBe(true);
      expect(
        isUrlMatchedByContentScript('https://example.com/private/account', {
          matches: ['<all_urls>'],
          excludeMatches: ['https://example.com/private/*'],
        }),
      ).toBe(false);
    });

    it('should apply include and exclude globs', () => {
      expect(
        isUrlMatchedByContentScript('https://example.com/app', {
          matches: ['*://*/*'],
          includeGlobs: ['https://example.com/*'],
        }),
      ).toBe(true);
      expect(
        isUrlMatchedByContentScript('https://example.com/admin', {
          matches: ['*://*/*'],
          includeGlobs: ['https://example.com/*'],
          excludeGlobs: ['https://example.com/admin*'],
        }),
      ).toBe(false);
    });

    it('should allow a script to be matched by globs alone', () => {
      expect(
        isUrlMatchedByContentScript('https://example.com/app', {
          includeGlobs: ['https://example.com/*'],
        }),
      ).toBe(true);
    });
  });

  describe('mapWxtOptionsToRegisteredContentScript', () => {
    it('should map every option the scripting API supports', () => {
      const contentScript = mapWxtOptionsToRegisteredContentScript(
        {
          matches: ['*://example.com/*'],
          excludeMatches: ['*://example.com/private/*'],
          allFrames: true,
          matchOriginAsFallback: true,
          runAt: 'document_start',
          world: 'MAIN',
        },
        ['content-scripts/content.js'],
        ['content-scripts/content.css'],
      );

      expect(contentScript).toEqual({
        matches: ['*://example.com/*'],
        excludeMatches: ['*://example.com/private/*'],
        allFrames: true,
        matchOriginAsFallback: true,
        runAt: 'document_start',
        world: 'MAIN',
        js: ['content-scripts/content.js'],
        css: ['content-scripts/content.css'],
      });
    });
  });
});
