import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReloadContentScriptPayload } from '../../../utils/internal/dev-server-websocket';

type ContentScript = ReloadContentScriptPayload['contentScript'];
type Registered = ContentScript & { id: string };

const mockBrowser = vi.hoisted(() => ({
  runtime: {
    getManifest: () => ({ manifest_version: 3 }),
  },
  scripting: {} as Record<string, unknown>,
  tabs: {} as Record<string, unknown>,
}));

vi.mock('wxt/browser', () => ({ browser: mockBrowser }));

const {
  reloadContentScript,
  reloadManifestContentScriptMv3,
  waitForPendingContentScriptReloads,
} = await import('../reload-content-scripts');

const contentScript = (overrides?: Partial<ContentScript>): ContentScript => ({
  js: ['content-scripts/content.js'],
  matches: ['https://example.com/*'],
  ...overrides,
});

function installFakeBrowser() {
  const registered = new Map<string, Registered>();
  const executedTabs: number[] = [];
  const removedCss: Array<{ tabId: number; files: string[] }> = [];
  const insertedCss: Array<{ tabId: number; files: string[] }> = [];

  mockBrowser.scripting = {
    async getRegisteredContentScripts() {
      return [...registered.values()];
    },
    async registerContentScripts(scripts: Registered[]) {
      for (const script of scripts) registered.set(script.id, script);
    },
    async updateContentScripts(scripts: Registered[]) {
      for (const script of scripts) registered.set(script.id, script);
    },
    async executeScript({ target }: { target: { tabId: number } }) {
      executedTabs.push(target.tabId);
    },
    async removeCSS({
      target,
      files,
    }: {
      target: { tabId: number };
      files: string[];
    }) {
      removedCss.push({ tabId: target.tabId, files });
    },
    async insertCSS({
      target,
      files,
    }: {
      target: { tabId: number };
      files: string[];
    }) {
      insertedCss.push({ tabId: target.tabId, files });
    },
  };
  mockBrowser.tabs = {
    async query() {
      return [
        { id: 1, url: 'https://example.com/page' },
        { id: 2, url: 'https://example.com/admin' },
        { id: 3, url: 'https://other.example/page' },
      ];
    },
  };

  return { registered, executedTabs, removedCss, insertedCss };
}

describe('content script tab reloads', () => {
  let fake: ReturnType<typeof installFakeBrowser>;

  beforeEach(() => {
    fake = installFakeBrowser();
  });

  it('should skip excluded matches and globs', async () => {
    await reloadManifestContentScriptMv3(
      contentScript({
        matches: ['https://*/*'],
        excludeMatches: ['https://example.com/admin*'],
        excludeGlobs: ['https://other.example/*'],
      }),
    );

    expect(fake.executedTabs).toEqual([1]);
  });

  it('should include tabs that only match include globs', async () => {
    await reloadManifestContentScriptMv3(
      contentScript({
        matches: ['https://*/*'],
        includeGlobs: ['https://example.com/*'],
      }),
    );

    expect(fake.executedTabs).toEqual([1, 2]);
  });

  it('should replace previously injected CSS before re-running the script', async () => {
    await reloadManifestContentScriptMv3(
      contentScript({ css: ['content-scripts/content.css'] }),
    );

    expect(fake.removedCss).toEqual([
      { tabId: 1, files: ['content-scripts/content.css'] },
      { tabId: 2, files: ['content-scripts/content.css'] },
    ]);
    expect(fake.insertedCss).toEqual([
      { tabId: 1, files: ['content-scripts/content.css'] },
      { tabId: 2, files: ['content-scripts/content.css'] },
    ]);
    expect(fake.executedTabs).toEqual([1, 2]);
  });
});

describe('reloadContentScript', () => {
  beforeEach(() => {
    installFakeBrowser();
  });

  it('should catch reload failures and settle pending reloads', async () => {
    mockBrowser.scripting.getRegisteredContentScripts = async () => {
      throw new Error('boom');
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    reloadContentScript({
      registration: 'manifest',
      contentScript: contentScript(),
    });

    await expect(waitForPendingContentScriptReloads()).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
