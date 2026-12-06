import type { Browser } from '@wxt-dev/browser';
import { browser } from 'wxt/browser';

import {
  isUrlMatchedByContentScript,
  toArray,
} from '../../utils/internal/content-script-match';
import type { ReloadContentScriptPayload } from '../../utils/internal/dev-server-websocket';
import { logger } from '../../utils/internal/logger';

type ContentScript = ReloadContentScriptPayload['contentScript'];
type RegisteredContentScript = Browser.scripting.RegisteredContentScript;

const pendingReloads = new Set<Promise<void>>();

export function reloadContentScript(payload: ReloadContentScriptPayload): void {
  const manifest = browser.runtime.getManifest();
  const promise = (
    manifest.manifest_version == 2
      ? reloadContentScriptMv2(payload)
      : reloadContentScriptMv3(payload)
  ).catch((err) => {
    logger.error('Failed to reload content script:', err);
  });
  pendingReloads.add(promise);
  promise.finally(() => pendingReloads.delete(promise));
}

/** Wait for all content-script reloads currently in flight. */
export async function waitForPendingContentScriptReloads(): Promise<void> {
  await Promise.allSettled(pendingReloads);
}

export async function reloadContentScriptMv3({
  id,
  registration,
  contentScript,
}: ReloadContentScriptPayload) {
  if (registration === 'runtime') {
    await reloadRuntimeContentScriptMv3(contentScript);
  } else {
    await reloadManifestContentScriptMv3(contentScript, id);
  }
}

function getDefaultContentScriptId(contentScript: ContentScript): string {
  const [js] = toArray(contentScript.js);
  return js ? `wxt:${js}` : 'wxt:content-script';
}

/**
 * Reloads of one script run one after another. Two reloads that overlap can
 * both read an empty registration list and both register, and the second
 * registration throws "Duplicate script ID".
 */
const manifestReloads = new Map<string, Promise<void>>();

export async function reloadManifestContentScriptMv3(
  contentScript: ContentScript,
  id?: string,
) {
  const registrationId =
    id == null
      ? getDefaultContentScriptId(contentScript)
      : id.startsWith('wxt:')
        ? id
        : `wxt:${id}`;
  const previous = manifestReloads.get(registrationId) ?? Promise.resolve();
  const reload = previous.then(() =>
    reloadManifestContentScriptNow(registrationId, contentScript),
  );
  manifestReloads.set(
    registrationId,
    reload.catch(() => {}),
  );
  return reload;
}

async function reloadManifestContentScriptNow(
  id: string,
  contentScript: ContentScript,
) {
  logger.log('Reloading content script:', contentScript);
  const registered = await browser.scripting.getRegisteredContentScripts();
  logger.debug('Existing scripts:', registered);

  // Prefer the requested identity, but migrate gracefully from older
  // registrations that used the first JS file as their identity.
  const overlapping = registered.filter(
    (cs) => cs.id.startsWith('wxt:') && sharesAnyFile(cs, contentScript),
  );
  const existing = registered.find((cs) => cs.id === id) ?? overlapping[0];

  // Older WXT versions registered each entrypoint separately. If a group is
  // now being represented by one registration, remove the leftover per-file
  // registrations so the same script is not injected twice.
  const staleRegistrations = overlapping.filter((cs) => cs.id !== existing?.id);
  if (
    staleRegistrations.length > 0 &&
    browser.scripting.unregisterContentScripts
  ) {
    await browser.scripting.unregisterContentScripts({
      ids: staleRegistrations.map((cs) => cs.id),
    });
  }

  const registration = toRegisteredContentScript(
    contentScript,
    existing?.id ?? id,
    existing?.css,
  );

  if (existing) {
    logger.debug('Updating content script', existing);
    await browser.scripting.updateContentScripts([registration]);
  } else {
    logger.debug('Registering new content script...');
    await browser.scripting.registerContentScripts([registration]);
  }

  await reloadTabsForContentScript({
    ...contentScript,
    css: registration.css,
  });
}

export async function reloadRuntimeContentScriptMv3(
  contentScript: ContentScript,
) {
  logger.log('Reloading content script:', contentScript);
  const registered = await browser.scripting.getRegisteredContentScripts();
  logger.debug('Existing scripts:', registered);

  // Runtime registrations are created by the extension author, so their IDs
  // are arbitrary. Match them by the generated files instead of requiring the
  // author to know WXT's internal naming scheme.
  const matches = registered.filter((cs) => sharesAnyFile(cs, contentScript));

  if (matches.length === 0) {
    logger.log(
      'Content script is not registered yet, nothing to reload',
      contentScript,
    );
    return;
  }

  await browser.scripting.updateContentScripts(matches);
  const css = contentScript.css ?? matches.flatMap((cs) => toArray(cs.css));
  await reloadTabsForContentScript({
    ...contentScript,
    css: css.length > 0 ? css : undefined,
  });
}

function sharesAnyFile(
  registered: RegisteredContentScript,
  contentScript: ContentScript,
): boolean {
  const registeredJs = toArray(registered.js);
  const registeredCss = toArray(registered.css);
  const js = toArray(contentScript.js);
  const css = toArray(contentScript.css);
  return (
    js.some((file) => registeredJs.includes(file)) ||
    css.some((file) => registeredCss.includes(file))
  );
}

function toRegisteredContentScript(
  contentScript: ContentScript,
  id: string,
  existingCss: string[] | undefined,
): RegisteredContentScript {
  // includeGlobs, excludeGlobs, and matchAboutBlank are manifest-only options.
  // They are used to pick tabs to reload, but must not be passed to the
  // scripting API.
  const {
    includeGlobs: _includeGlobs,
    excludeGlobs: _excludeGlobs,
    matchAboutBlank: _matchAboutBlank,
    ...registered
  } = contentScript;
  return {
    ...registered,
    id,
    matches: toArray(contentScript.matches),
    css: contentScript.css ?? existingCss ?? [],
  };
}

async function reloadTabsForContentScript(contentScript: ContentScript) {
  const allTabs = await browser.tabs.query({});
  const matchingTabs = allTabs.filter((tab) => {
    const url = tab.url;
    if (!url) return false;
    return isUrlMatchedByContentScript(url, contentScript);
  });

  await Promise.all(
    matchingTabs.map(async (tab) => {
      try {
        const target = { tabId: tab.id! };
        const css = toArray(contentScript.css);
        if (css.length > 0 && browser.scripting.insertCSS) {
          if (browser.scripting.removeCSS) {
            await browser.scripting
              .removeCSS({ target, files: css })
              .catch(() => {});
          }
          await browser.scripting.insertCSS({ target, files: css });
        }

        const js = toArray(contentScript.js);
        if (js.length > 0 && browser.scripting.executeScript) {
          // Re-run the updated files in the existing page. A full navigation
          // can race the registration update and keep serving the previous
          // version from the browser's cache.
          await browser.scripting.executeScript({
            target,
            files: js,
            world: contentScript.world,
          });
        } else {
          await browser.tabs.reload(tab.id!, { bypassCache: true });
        }
      } catch (err) {
        logger.warn('Failed to reload tab:', err);
      }
    }),
  );
}

export async function reloadContentScriptMv2(
  _payload: ReloadContentScriptPayload,
) {
  // MV2 content scripts are declared in the manifest, so the only way to pick
  // up rebuilt files is to reload the extension itself.
  await browser.runtime.reload();
}
