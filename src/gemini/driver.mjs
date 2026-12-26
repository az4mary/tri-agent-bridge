import fs from 'node:fs';
import path from 'node:path';
import { connectGeminiBrowser } from './browser.mjs';
import { htmlToMarkdown } from './markdown.mjs';
import {
  ensureDataDirs,
  getBrowserDisplayName,
  getBrowserEngine,
  getCooldownStatePath,
  getDebugDir,
} from './paths.mjs';
import {
  buildGemUrl,
  extractGemIdFromUrl,
  extractThreadIdFromUrl,
  loadThreads,
  resolveThreadTarget,
  saveThread,
  withBrowserLock,
} from './store.mjs';

const GEMINI_HOME = 'https://gemini.google.com/app';
const GEMINI_GEMS_URL = 'https://gemini.google.com/gems/view';
const DEFAULT_BOT_CHALLENGE_COOLDOWN_MS = 5 * 60 * 1000;

const TRANSIENT_ERROR_PATTERNS = [
  /^I encountered an error doing what you asked\.?(?:\s+Could you try again\??)?$/i,
  /^Something went wrong\.?(?:\s+Please try again(?: later)?\.?)?$/i,
  /^An error occurred while generating (?:a|the) response\.?$/i,
  /^I(?:'m| am) having trouble responding right now\.?(?:\s+Please try again(?: later| in a moment)?\.?)?$/i,
  /^(?:(?:I(?:'m| am) )?sorry,?\s*)?I(?:'m| am) having a hard time fulfilling your request(?: right now)?\.?(?:\s+(?:(?:Please|Could you)\s+)?try again(?: later| in a moment)?[.?!]?)?$/i,
  /^I(?:'m| am) sorry,?\s*(?:I(?:'m| am)\s+)?experiencing unusually high traffic(?: right now)?(?:\s+and\s+(?:am\s+)?at (?:full )?capacity)?\.?(?:\s+Please try again(?: later| in a moment)?\.?)?$/i,
  /^(?:I(?:'m| am) sorry,?\s*)?(?:I(?:'m| am)|Gemini is)\s+(?:currently\s+)?at (?:full )?capacity\.?(?:\s+Please try again(?: later| in a moment)?\.?)?$/i,
];

const SHORT_ENCOUNTERING_ERROR_RE =
  /^I seem to be encountering an error\.?(?:\s+Can I (?:try something else for you|help you with something else(?: instead)?)\??)?$/i;

export function detectTransientGeminiError(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || trimmed.length > 260) return null;
  if (trimmed.length <= 220 && SHORT_ENCOUNTERING_ERROR_RE.test(trimmed)) {
    return trimmed;
  }
  for (const re of TRANSIENT_ERROR_PATTERNS) {
    if (re.test(trimmed)) return trimmed;
  }
  return null;
}

export function readBotChallengeCooldown({ engine = null } = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  const filePath = getCooldownStatePath(resolvedEngine);
  try {
    if (!fs.existsSync(filePath)) return null;
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!data || typeof data.cooldownUntil !== 'number') return null;
    if (Date.now() >= data.cooldownUntil) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore
      }
      return null;
    }
    return {
      ...data,
      engine: resolvedEngine,
      remainingMs: Math.max(0, data.cooldownUntil - Date.now()),
    };
  } catch {
    return null;
  }
}

export function recordBotChallengeCooldown({
  engine = null,
  url = '',
  reason = '',
  durationMs = DEFAULT_BOT_CHALLENGE_COOLDOWN_MS,
} = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  ensureDataDirs(resolvedEngine);
  const filePath = getCooldownStatePath(resolvedEngine);
  const now = Date.now();
  const payload = {
    engine: resolvedEngine,
    recordedAt: new Date(now).toISOString(),
    cooldownUntil: now + Math.max(1000, durationMs),
    cooldownUntilIso: new Date(now + Math.max(1000, durationMs)).toISOString(),
    url: String(url || ''),
    reason: String(reason || ''),
  };
  const tmp = `${filePath}.${process.pid}.${now}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
  return payload;
}

export function clearBotChallengeCooldown({ engine = null } = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  const filePath = getCooldownStatePath(resolvedEngine);
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

export function assertNoBotChallengeCooldown({ engine = null } = {}) {
  const active = readBotChallengeCooldown({ engine });
  if (!active) return null;
  const remainingSec = Math.ceil(active.remainingMs / 1000);
  const err = new Error(
    `Gemini Web bot-challenge cooldown is active for ${active.engine} (${remainingSec}s remaining until ${active.cooldownUntilIso}). Refusing to open or retry tabs during cooldown.`
  );
  err.code = 'GEMINI_BOT_CHALLENGE';
  err.retryable = false;
  err.details = active;
  throw err;
}

export function evaluatePromptDeliveryPolicy(
  prompt,
  {
    inlineMaxChars = 8000,
    inlineMaxLines = 150,
    spillChars = 12000,
    spillLines = 300,
    fallbackMaxChars = 60000,
  } = {}
) {
  const text = String(prompt || '');
  const charCount = text.length;
  const lineCount = text ? text.split(/\r?\n/).length : 0;

  if (charCount > spillChars || lineCount > spillLines) {
    return {
      mode: 'attach-txt',
      extension: '.txt',
      charCount,
      lineCount,
      canInlineFallback: charCount <= fallbackMaxChars,
      fallbackMaxChars,
    };
  }

  if (charCount <= inlineMaxChars && lineCount <= inlineMaxLines) {
    return {
      mode: 'inline',
      extension: null,
      charCount,
      lineCount,
      canInlineFallback: true,
      fallbackMaxChars,
    };
  }

  return {
    mode: 'inline-prefer',
    extension: null,
    charCount,
    lineCount,
    canInlineFallback: charCount <= fallbackMaxChars,
    fallbackMaxChars,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error('Gemini job cancelled by caller.');
    err.code = 'CANCELLED';
    throw err;
  }
}

function sleepAbortable(ms, signal) {
  if (!signal) return sleep(ms);
  if (signal.aborted) {
    return Promise.reject(Object.assign(new Error('Gemini job cancelled by caller.'), { code: 'CANCELLED' }));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Gemini job cancelled by caller.'), { code: 'CANCELLED' }));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function saveDebugScreenshot(page, label) {
  try {
    const file = path.join(getDebugDir(), `${label}-${Date.now()}.png`);
    await page.screenshot({ path: file, fullPage: false });
    return file;
  } catch {
    return null;
  }
}

async function firstVisibleLocator(page, selectors, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const sel of selectors) {
      try {
        const loc = typeof sel === 'function' ? sel(page) : page.locator(sel).first();
        if ((await loc.count()) > 0 && (await loc.isVisible())) {
          return loc;
        }
      } catch {
        // continue
      }
    }
    await sleep(150);
  }
  return null;
}

const PROMPT_SELECTORS = [
  (p) => p.getByRole('textbox', { name: /enter a prompt|ask gemini|what do you want to research/i }).first(),
  'rich-textarea .ql-editor[contenteditable="true"]',
  'rich-textarea div[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'div[role="textbox"][contenteditable="true"]',
];

const SEND_SELECTORS = [
  'button[aria-label*="Send message" i]',
  'button[aria-label="Send" i]',
  'button.send-button',
  'button:has(mat-icon[fonticon="send"])',
  'button[aria-label*="Send" i]',
];

const STOP_SELECTORS = [
  'button[aria-label*="Stop response" i]',
  'button[aria-label*="Stop generating" i]',
  'button[aria-label="Stop" i]',
  'button.stop-button',
  'button:has(mat-icon[fonticon="stop"])',
  'button:has(.stop-icon)',
];

async function checkAuthState(page, { engine = null } = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  const displayName = getBrowserDisplayName(resolvedEngine);
  const url = page.url();

  if (/google\.com\/sorry/i.test(url)) {
    const reason = `Google bot/unusual-traffic challenge detected at ${url}. Entering 5-minute cooldown with zero retries; never auto-bypass.`;
    const cooldown = recordBotChallengeCooldown({ engine: resolvedEngine, url, reason });
    return {
      authenticated: false,
      code: 'GEMINI_BOT_CHALLENGE',
      retryable: false,
      url,
      reason,
      cooldown,
    };
  }

  if (/accounts\.google\.com|consent\.google\.com/i.test(url)) {
    return {
      authenticated: false,
      code: 'AUTH_REQUIRED',
      url,
      reason: `Redirected to ${url}. Run "gemini-web login --browser ${resolvedEngine}" to sign in interactively in ${displayName}.`,
    };
  }

  // Wait for SPA hydration (either prompt box or sign-in wall)
  const promptBox = await firstVisibleLocator(page, PROMPT_SELECTORS, 12000);

  // IMPORTANT: Late-2026 gemini.google.com renders a guest prompt box even when signed out!
  // Always inspect for explicit Sign-In buttons, guest banners, SNlM0e token presence, model badge, and challenges BEFORE declaring authenticated.
  const diag = await page
    .evaluate(() => {
      const text = (document.body?.innerText || '').slice(0, 3000);
      const visibleSignInEl = Array.from(
        document.querySelectorAll('a, button, [role="button"]')
      ).find((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        const label = ((el.innerText || el.getAttribute('aria-label') || '').trim());
        const href = el.getAttribute('href') || '';
        return /^Sign in$/i.test(label) || /accounts\.google\.com\/(ServiceLogin|v3\/signin)/i.test(href);
      });
      const hasSignInBanner = /Sign in to save activity/i.test(text);
      const hasAccountAvatar = !!document.querySelector(
        'a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], img[src*="googleusercontent.com"]'
      );
      const hasCaptcha = /unusual traffic|verify you are human|captcha|not a robot/i.test(text);
      const wiz = window.WIZ_global_data;
      const hasSnlm0e = Boolean(wiz && typeof wiz.SNlM0e === 'string' && wiz.SNlM0e.length > 0);
      const modeBtn =
        document.querySelector('button[data-test-id="bard-mode-menu-button"]') ||
        document.querySelector('bard-mode-switcher button');
      const modelBadge = modeBtn ? (modeBtn.innerText || '').replace(/\s+/g, ' ').trim() : null;
      return {
        title: document.title,
        hasVisibleSignIn: !!visibleSignInEl,
        hasSignInBanner,
        hasAccountAvatar,
        hasSnlm0e,
        modelBadge,
        hasCaptcha,
        snippet: text.slice(0, 400),
      };
    })
    .catch(() => ({
      title: '',
      hasVisibleSignIn: false,
      hasSignInBanner: false,
      hasAccountAvatar: false,
      hasSnlm0e: false,
      modelBadge: null,
      hasCaptcha: false,
      snippet: '',
    }));

  if (diag.hasCaptcha) {
    const reason = `Google presented a verification/challenge page. Entering 5-minute cooldown with zero retries; never auto-bypass — verify manually via "gemini-web login --browser ${resolvedEngine}".`;
    const cooldown = recordBotChallengeCooldown({ engine: resolvedEngine, url: page.url(), reason });
    return {
      authenticated: false,
      code: 'GEMINI_BOT_CHALLENGE',
      retryable: false,
      url: page.url(),
      reason,
      diag,
      cooldown,
    };
  }

  if (diag.hasVisibleSignIn || diag.hasSignInBanner) {
    return {
      authenticated: false,
      code: 'AUTH_REQUIRED',
      url: page.url(),
      reason: `Gemini Web is in signed-out guest mode ("Sign in" button detected). Run "gemini-web login --browser ${resolvedEngine} --wait" to sign into your Google account in the dedicated ${displayName} profile.`,
      diag,
    };
  }

  // Auth-downgrade guard: if neither SNlM0e CSRF token nor account avatar is present while promptBox rendered,
  // treat as silent guest downgrade rather than sending into a signed-out session.
  if (promptBox && !diag.hasSnlm0e && !diag.hasAccountAvatar) {
    return {
      authenticated: false,
      code: 'AUTH_REQUIRED',
      url: page.url(),
      reason: `Gemini Web session appears downgraded (missing SNlM0e session token and account avatar). Run "gemini-web login --browser ${resolvedEngine} --wait" to re-authenticate in ${displayName}.`,
      diag,
    };
  }

  if (promptBox) {
    return { authenticated: true, url: page.url(), promptBox, diag };
  }

  return {
    authenticated: false,
    code: 'UI_NOT_READY',
    url: page.url(),
    reason: `Gemini prompt input did not become visible on ${page.url()}.`,
    diag,
  };
}

async function getOrOpenPage(context, targetUrl, { isNewChat = false } = {}) {
  const pages = context.pages();
  // ONLY skip navigation when resuming a specific existing thread URL (never for a brand-new /app or /gem chat!)
  if (!isNewChat && targetUrl) {
    const normalizedTarget = targetUrl.replace(/\/+$/, '');
    for (const p of pages) {
      if (!p.isClosed() && p.url().replace(/\/+$/, '') === normalizedTarget) {
        return { page: p, alreadyOnUrl: true };
      }
    }
  }
  // Reuse any existing gemini.google.com tab or about:blank tab so we don't leak tabs
  for (const p of pages) {
    if (!p.isClosed() && (/gemini\.google\.com/i.test(p.url()) || p.url() === 'about:blank')) {
      return { page: p, alreadyOnUrl: false };
    }
  }
  const page = await context.newPage();
  return { page, alreadyOnUrl: false };
}

export async function waitForExistingThreadHydration(
  page,
  { timeoutMs = 20000, settleMs = 250, pollMs = 150, maxSettleWindowMs = 2000 } = {}
) {
  // Use { state: 'attached' } because 10-turn DOM virtualization keeps older turns off-screen/hidden;
  // default { state: 'visible' } would stall the full timeout even when turns are already hydrated.
  const attached = await page
    .waitForSelector('user-query, model-response', { state: 'attached', timeout: timeoutMs })
    .then(() => true)
    .catch(() => false);

  const countNodes = async () => {
    const userCount = await page.locator('user-query').count().catch(() => 0);
    const modelCount = await page.locator('model-response').count().catch(() => 0);
    return { userCount, modelCount };
  };

  if (!attached) {
    const counts = await countNodes();
    return { hydrated: counts.userCount + counts.modelCount > 0, ...counts };
  }

  let prev = await countNodes();
  let stableSince = Date.now();
  const settleDeadline = Date.now() + Math.min(maxSettleWindowMs, Math.max(settleMs, timeoutMs));

  while (Date.now() < settleDeadline) {
    await sleep(pollMs);
    const cur = await countNodes();
    if (cur.userCount !== prev.userCount || cur.modelCount !== prev.modelCount) {
      prev = cur;
      stableSince = Date.now();
    } else if (cur.userCount + cur.modelCount > 0 && Date.now() - stableSince >= settleMs) {
      return { hydrated: true, ...cur };
    }
  }

  return { hydrated: prev.userCount + prev.modelCount > 0, ...prev };
}

async function navigateToGemini(context, targetUrl, { isNewChat = false, engine = null } = {}) {
  const { page, alreadyOnUrl } = await getOrOpenPage(context, targetUrl, { isNewChat });
  page.setDefaultTimeout(30000);
  if (!alreadyOnUrl) {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  }
  const auth = await checkAuthState(page, { engine });
  if (!auth.authenticated) {
    const screenshot = await saveDebugScreenshot(page, 'auth-check');
    const err = new Error(auth.reason);
    err.code = auth.code;
    if (typeof auth.retryable === 'boolean') err.retryable = auth.retryable;
    err.details = { ...auth, screenshot };
    throw err;
  }
  // Wait briefly for mode switcher / controls to hydrate
  await page.waitForSelector('button[data-test-id="bard-mode-menu-button"]', { timeout: 12000 }).catch(() => {});

  // For existing threads, wait for hNvQHb turn hydration before measuring baseline counts (BUG-009)
  if (!isNewChat && extractThreadIdFromUrl(targetUrl)) {
    await waitForExistingThreadHydration(page);
  }

  // If starting a brand-new chat, verify we are not sitting on an old conversation with existing turns
  if (isNewChat && targetUrl === GEMINI_HOME) {
    const existingResponses = await page.locator('model-response').count().catch(() => 0);
    if (existingResponses > 0) {
      const newChatBtn = await firstVisibleLocator(page, ['a[href="/app"]', 'a[aria-label="New chat"]'], 3000);
      if (newChatBtn) {
        await newChatBtn.click();
        await sleep(1000);
      } else {
        await page.goto(`${GEMINI_HOME}?new=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForSelector('rich-textarea .ql-editor[contenteditable="true"]', { timeout: 15000 }).catch(() => {});
      }
    }
  }

  return { page, promptBox: auth.promptBox };
}

async function waitForActiveModelMatch(page, tokens, { timeoutMs = 1500, pollMs = 150 } = {}) {
  const wanted = (tokens || []).filter(Boolean).map((t) => String(t).trim().toLowerCase());
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let active = await readActiveModel(page);
  while (Date.now() < deadline) {
    const lower = String(active || '').toLowerCase();
    if (wanted.length > 0 && wanted.every((t) => lower.includes(t))) {
      return active;
    }
    await sleep(pollMs);
    active = await readActiveModel(page);
  }
  return active;
}

async function selectModelMode(page, requestedModel, thinkingLevel = null) {
  let changed = false;
  let activeModel = await readActiveModel(page);

  const openPicker = async () => {
    const trigger = await firstVisibleLocator(
      page,
      [
        'button[data-test-id="bard-mode-menu-button"]',
        'bard-mode-switcher button',
        'button[aria-label*="Open mode picker" i]',
        (p) => p.locator('button').filter({ hasText: /^(Auto|Helium|Neon|Carbon|Fast|Thinking|Pro|Flash)/i }).first(),
      ],
      15000
    );
    if (!trigger) {
      throw new Error(`Could not locate model switcher button.`);
    }
    await trigger.click();
    await sleep(450);
    return trigger;
  };

  if (requestedModel) {
    const target = requestedModel.trim().toLowerCase();
    const combinedWanted =
      thinkingLevel && activeModel
        ? activeModel.toLowerCase().includes(target) &&
          activeModel.toLowerCase().includes(thinkingLevel.trim().toLowerCase())
        : false;
    if (!combinedWanted && (!activeModel || !activeModel.toLowerCase().includes(target))) {
      await openPicker();
      const menuItems = page.locator(
        '.cdk-overlay-pane gem-menu-item[role="menuitemradio"], .cdk-overlay-pane [role="menuitemradio"], .cdk-overlay-pane [role="menuitem"], .mat-mdc-menu-panel button'
      );
      const count = await menuItems.count();
      const seen = [];
      let matched = false;
      const tlTarget = thinkingLevel ? thinkingLevel.trim().toLowerCase() : null;

      // Prefer an exact "<model> <thinkingLevel>" flat option if present
      if (tlTarget) {
        for (let i = 0; i < count; i++) {
          const item = menuItems.nth(i);
          if (!(await item.isVisible().catch(() => false))) continue;
          const text = ((await item.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
          if (!text || /^Thinking level$/i.test(text)) continue;
          const lower = text.toLowerCase();
          if (lower.includes(target) && lower.includes(tlTarget)) {
            await item.click();
            activeModel = await waitForActiveModelMatch(page, [target, tlTarget], { timeoutMs: 1500 });
            changed = true;
            matched = true;
            return { changed, activeModel, thinkingLevel };
          }
        }
      }

      for (let i = 0; i < count; i++) {
        const item = menuItems.nth(i);
        if (!(await item.isVisible().catch(() => false))) continue;
        const text = ((await item.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
        if (!text || /^Thinking level$/i.test(text)) continue;
        seen.push(text);
        if (text.toLowerCase().includes(target)) {
          await item.click();
          activeModel = await waitForActiveModelMatch(page, [target], { timeoutMs: 1500 });
          changed = true;
          matched = true;
          break;
        }
      }
      if (!matched) {
        await page.keyboard.press('Escape').catch(() => {});
        throw new Error(
          `Model "${requestedModel}" not found in switcher menu. Available options seen: ${seen.join(' | ') || '(none)'}`
        );
      }
    }
  }

  let selectedThinkingLevel = null;
  if (thinkingLevel) {
    const tlTarget = thinkingLevel.trim().toLowerCase();
    const modelTarget = requestedModel ? requestedModel.trim().toLowerCase() : null;
    if (
      activeModel &&
      activeModel.toLowerCase().includes(tlTarget) &&
      (!modelTarget || activeModel.toLowerCase().includes(modelTarget))
    ) {
      return { changed, activeModel, thinkingLevel };
    }

    const optionSelectors = [
      (p) =>
        p
          .locator(
            '.cdk-overlay-pane gem-menu-item[role="menuitemradio"], .cdk-overlay-pane [role="menuitemradio"], .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button'
          )
          .filter({ hasText: new RegExp(`^${tlTarget}\\b|\\b${tlTarget}\\b`, 'i') })
          .first(),
    ];

    await openPicker();

    // First check if a direct flat option matching "<model> <level>" or "^<level>" is already visible
    let option = null;
    if (modelTarget) {
      option = await firstVisibleLocator(
        page,
        [
          (p) =>
            p
              .locator(
                '.cdk-overlay-pane gem-menu-item[role="menuitemradio"], .cdk-overlay-pane [role="menuitemradio"], .cdk-overlay-pane [role="menuitem"]'
              )
              .filter({ hasText: new RegExp(modelTarget, 'i') })
              .filter({ hasText: new RegExp(`\\b${tlTarget}\\b`, 'i') })
              .first(),
        ],
        800
      );
    }

    if (!option) {
      const tlItem = await firstVisibleLocator(
        page,
        [
          (p) =>
            p
              .locator(
                '.cdk-overlay-pane gem-menu-item, .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane [role="menuitemcheckbox"], .cdk-overlay-pane button'
              )
              .filter({ hasText: /Thinking level/i })
              .first(),
        ],
        3000
      );
      if (tlItem) {
        await tlItem.hover();
        await sleep(500);
        option = await firstVisibleLocator(page, optionSelectors, 1800);
        if (!option) {
          // Existing threads sometimes need click or ArrowRight to expand the Thinking level submenu
          await tlItem.click().catch(() => {});
          await sleep(450);
          option = await firstVisibleLocator(page, optionSelectors, 1800);
        }
        if (!option) {
          await tlItem.focus().catch(() => {});
          await page.keyboard.press('ArrowRight').catch(() => {});
          await sleep(450);
          option = await firstVisibleLocator(page, optionSelectors, 1800);
        }
      } else {
        // No "Thinking level" submenu — check direct "^<level>" item in the open pane
        option = await firstVisibleLocator(
          page,
          [
            (p) =>
              p
                .locator(
                  '.cdk-overlay-pane gem-menu-item[role="menuitemradio"], .cdk-overlay-pane [role="menuitemradio"]'
                )
                .filter({ hasText: new RegExp(`^${tlTarget}\\b`, 'i') })
                .first(),
          ],
          1500
        );
      }
    }

    if (option) {
      await option.click();
      selectedThinkingLevel = thinkingLevel;
      changed = true;
      activeModel = await waitForActiveModelMatch(page, [modelTarget, tlTarget], { timeoutMs: 1500 });
    } else {
      await page.keyboard.press('Escape').catch(() => {});
      await page.keyboard.press('Escape').catch(() => {});
    }
  }

  return { changed, activeModel, thinkingLevel: selectedThinkingLevel };
}

async function readActiveModel(page) {
  return page
    .evaluate(() => {
      const btn =
        document.querySelector('button[data-test-id="bard-mode-menu-button"]') ||
        document.querySelector('bard-mode-switcher button') ||
        document.querySelector('bard-mode-switcher');
      if (!btn) return null;
      return (btn.innerText || '').replace(/\s+/g, ' ').trim() || null;
    })
    .catch(() => null);
}

async function activateDeepResearch(page) {
  // Check if Deep Research chip/pill is already active in prompt bar
  const alreadyActive = await page
    .evaluate(() => {
      const els = Array.from(document.querySelectorAll('button, [role="button"], [aria-pressed="true"], mat-chip'));
      return els.some((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        const txt = (el.innerText || el.getAttribute('aria-label') || '').toLowerCase();
        return (
          txt.includes('deep research') &&
          (el.getAttribute('aria-pressed') === 'true' ||
            txt.includes('deselect') ||
            txt.includes('remove') ||
            !!el.closest('[class*="selected"], [class*="active"], mat-chip'))
        );
      });
    })
    .catch(() => false);

  if (alreadyActive) return { activated: true, alreadyActive: true };

  // 2026 UI: Open "Upload & tools" (+) menu -> hover "More tools" -> click "Deep research"
  const plusBtn = await firstVisibleLocator(
    page,
    [
      'button[aria-label="Upload & tools"]',
      'button[aria-label*="Upload & tools" i]',
      'toolbox-drawer button',
      (p) => p.getByRole('button', { name: /Tools/i }).first(),
    ],
    5000
  );

  if (!plusBtn) {
    throw new Error('Could not find "Upload & tools" (+) button in Gemini prompt bar.');
  }

  await plusBtn.click();
  await sleep(450);

  // Check if "Deep research" is immediately visible in pane 0
  let drOption = await firstVisibleLocator(
    page,
    [
      (p) => p.locator('.cdk-overlay-pane gem-menu-item', { hasText: /Deep research/i }).first(),
      (p) => p.getByRole('menuitemcheckbox', { name: /Deep research/i }).first(),
      (p) => p.getByRole('menuitem', { name: /Deep research/i }).first(),
    ],
    800
  );

  if (!drOption) {
    // Hover "More tools" to expand submenu pane
    const moreTools = await firstVisibleLocator(
      page,
      [
        (p) => p.locator('.cdk-overlay-pane gem-menu-item', { hasText: /More tools/i }).first(),
        (p) => p.getByRole('menuitem', { name: /More tools/i }).first(),
      ],
      3000
    );
    if (!moreTools) {
      await page.keyboard.press('Escape').catch(() => {});
      throw new Error('Opened "Upload & tools" menu, but neither "Deep research" nor "More tools" was found.');
    }
    await moreTools.hover();
    await sleep(600);

    drOption = await firstVisibleLocator(
      page,
      [
        (p) => p.locator('.cdk-overlay-pane gem-menu-item', { hasText: /Deep research/i }).first(),
        (p) => p.getByRole('menuitemcheckbox', { name: /Deep research/i }).first(),
        (p) => p.getByRole('menuitem', { name: /Deep research/i }).first(),
      ],
      3000
    );

    if (!drOption) {
      await moreTools.focus().catch(() => {});
      await page.keyboard.press('ArrowRight').catch(() => {});
      await sleep(500);
      drOption = await firstVisibleLocator(
        page,
        [(p) => p.locator('.cdk-overlay-pane gem-menu-item', { hasText: /Deep research/i }).first()],
        2000
      );
    }
  }

  if (!drOption) {
    await page.keyboard.press('Escape').catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    throw new Error('Expanded "More tools", but "Deep research" option was not found.');
  }

  await drOption.click();
  await sleep(600);
  return { activated: true, via: 'upload-and-tools-submenu' };
}

export const UPLOAD_PREVIEW_SELECTOR =
  'uploader-file-preview, button[aria-label*="Remove file" i]';

export const UPLOAD_SPINNER_SELECTOR =
  'uploader-file-preview mat-progress-spinner, uploader-file-preview [role="progressbar"], [class*="upload"] [role="progressbar"]';

export function inferMediaExtension(mimeType = '', url = '', kind = 'image') {
  const mime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const map = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/avif': '.avif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
  };
  if (map[mime]) return map[mime];
  try {
    const cleanPath = new URL(url).pathname;
    const ext = path.extname(cleanPath).toLowerCase();
    if (/^\.(png|jpe?g|webp|gif|avif|mp4|webm|mov)$/.test(ext)) {
      return ext === '.jpeg' ? '.jpg' : ext;
    }
  } catch {
    // ignore non-URL strings (data:/blob:)
  }
  return kind === 'video' ? '.mp4' : '.png';
}

export async function waitForIdleComposer(page, { waitMs = 5000, pollMs = 300, signal = null } = {}) {
  const startedAt = Date.now();
  throwIfAborted(signal);
  if (!(await isGenerating(page))) {
    return { busy: false, waitedMs: 0 };
  }
  const deadline = startedAt + Math.max(0, waitMs);
  while (Date.now() < deadline) {
    await sleepAbortable(Math.min(pollMs, Math.max(10, deadline - Date.now())), signal);
    if (!(await isGenerating(page))) {
      return { busy: false, waitedMs: Date.now() - startedAt };
    }
  }
  const err = new Error(
    `Gemini thread is already generating a response (Stop button still active after ${waitMs}ms); aborting send instead of typing into a locked composer.`
  );
  err.code = 'GEMINI_BUSY';
  err.retryable = true;
  throw err;
}

export async function attachFiles(page, filePaths) {
  if (!filePaths || filePaths.length === 0) return [];
  const resolved = filePaths.map((p) => {
    const abs = path.resolve(p);
    if (!fs.existsSync(abs)) {
      throw new Error(`Attachment file not found: ${abs}`);
    }
    return abs;
  });

  // Measure visible preview chips before upload so prior turns or stale chips never false-trigger
  const baselinePreviewCount = await page
    .evaluate((sel) => {
      const isVis = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
        if (r.width === 0 || r.height === 0) return false;
        const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
        return !cs || (cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0');
      };
      return Array.from(document.querySelectorAll(sel)).filter(isVis).length;
    }, UPLOAD_PREVIEW_SELECTOR)
    .catch(() => 0);

  // 2026 UI: Click "Upload & tools" (+) -> "Upload files" -> filechooser (handles docs, code, PDFs, images cleanly)
  const plusBtn = await firstVisibleLocator(
    page,
    [
      'button[aria-label="Upload & tools"]',
      'button[aria-label*="Upload & tools" i]',
      'upload-card-button button',
      'button[aria-label*="Add files" i]',
    ],
    5000
  );

  let uploaded = false;
  if (plusBtn) {
    const directChooserPromise = page.waitForEvent('filechooser', { timeout: 1200 }).catch(() => null);
    await plusBtn.click();
    let chooser = await directChooserPromise;

    if (chooser) {
      await chooser.setFiles(resolved);
      uploaded = true;
    } else {
      await sleep(350);
      const uploadMenuItem = await firstVisibleLocator(
        page,
        [
          (p) => p.locator('.cdk-overlay-pane gem-menu-item', { hasText: /Upload files/i }).first(),
          (p) => p.getByRole('menuitem', { name: /Upload files/i }).first(),
        ],
        3500
      );
      if (uploadMenuItem) {
        const menuChooserPromise = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
        await uploadMenuItem.click();
        chooser = await menuChooserPromise;
        if (chooser) {
          await chooser.setFiles(resolved);
          uploaded = true;
        }
      } else {
        await page.keyboard.press('Escape').catch(() => {});
      }
    }
  }

  // Fallback: direct hidden input[type="file"] matched by file type (image/video vs doc/code)
  if (!uploaded) {
    const isMediaOnly = resolved.every((f) => /\.(png|jpe?g|gif|webp|bmp|mp4|mov|webm)$/i.test(f));
    const preferredInput = isMediaOnly
      ? page.locator('input[type="file"][accept*="image"]').first()
      : page.locator('images-files-uploader input[type="file"], input[type="file"]').first();
    if ((await preferredInput.count()) > 0) {
      await preferredInput.setInputFiles(resolved);
      uploaded = true;
    } else {
      throw new Error('Could not upload files: neither Upload files menu chooser nor input[type="file"] succeeded.');
    }
  }

  // Wait for upload preview chips to appear and all spinners to finish (up to 60s)
  const deadline = Date.now() + 60000;
  const minSettleAt = Date.now() + 2500;
  let sawPreviewOrSpinner = false;
  let uploadCompleted = false;

  await sleep(600);
  while (Date.now() < deadline) {
    const state = await page
      .evaluate(
        ({ spinnerSel, previewSel }) => {
          const isVis = (el) => {
            if (!el) return false;
            const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
            if (r.width === 0 || r.height === 0) return false;
            const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
            return !cs || (cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0');
          };
          const spinners = Array.from(document.querySelectorAll(spinnerSel)).filter(isVis);
          const previews = Array.from(document.querySelectorAll(previewSel)).filter(isVis);
          return { uploading: spinners.length > 0, previewCount: previews.length };
        },
        { spinnerSel: UPLOAD_SPINNER_SELECTOR, previewSel: UPLOAD_PREVIEW_SELECTOR }
      )
      .catch(() => ({ uploading: false, previewCount: 0 }));

    if (state.uploading || state.previewCount > baselinePreviewCount) {
      sawPreviewOrSpinner = true;
    }

    if (!state.uploading && (sawPreviewOrSpinner || Date.now() >= minSettleAt)) {
      uploadCompleted = true;
      break;
    }
    await sleep(400);
  }

  if (!uploadCompleted) {
    throw new Error(`Timed out after 60000ms waiting for file upload to finish (${resolved.length} file(s)).`);
  }

  return resolved;
}

export async function enterPromptAndSend(
  page,
  promptBox,
  prompt,
  { idleWaitMs = 5000, signal = null } = {}
) {
  // Pre-send guard: refuse to type into a locked composer while a prior turn is still generating
  await waitForIdleComposer(page, { waitMs: idleWaitMs, signal });

  const tryInsert = async (targetBox) => {
    await targetBox.click({ force: true });
    await sleep(200);
    await page.keyboard.press('Control+A').catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await sleep(100);
    await page.keyboard.insertText(prompt);
    await sleep(350);
    const len = await targetBox
      .evaluate((el) => (el.innerText || el.textContent || '').trim().length)
      .catch(() => 0);
    if (len > 0) return true;
    await targetBox.fill(prompt).catch(() => {});
    await sleep(350);
    const len2 = await targetBox
      .evaluate((el) => (el.innerText || el.textContent || '').trim().length)
      .catch(() => 0);
    return len2 > 0;
  };

  let inserted = await tryInsert(promptBox);
  if (!inserted) {
    const fallbackBox = page.locator('rich-textarea .ql-editor[contenteditable="true"]').first();
    if ((await fallbackBox.count()) > 0) {
      inserted = await tryInsert(fallbackBox);
    }
  }
  if (!inserted) {
    throw new Error('Failed to enter prompt text into Gemini composer.');
  }

  // Wait for send button to become enabled
  const sendBtn = await firstVisibleLocator(page, SEND_SELECTORS, 6000);
  if (sendBtn) {
    const deadline = Date.now() + 10000;
    let isEnabled = false;
    while (Date.now() < deadline) {
      const disabled = await sendBtn
        .evaluate((el) => el.disabled || el.getAttribute('aria-disabled') === 'true')
        .catch(() => true);
      if (!disabled) {
        isEnabled = true;
        break;
      }
      await sleep(200);
    }
    if (!isEnabled) {
      throw new Error('Gemini send button remained disabled after 10000ms (check prompt or attachment state).');
    }
    await sendBtn.click();
  } else {
    await promptBox.focus();
    await page.keyboard.press('Enter');
  }

  // Confirm submission took effect (composer cleared or generating started)
  const submitDeadline = Date.now() + 5000;
  let submitted = false;
  while (Date.now() < submitDeadline) {
    const [boxLen, generating] = await Promise.all([
      promptBox
        .evaluate((el) => (el.innerText || el.textContent || '').trim().length)
        .catch(() => 0),
      isGenerating(page),
    ]);
    if (boxLen === 0 || generating) {
      submitted = true;
      break;
    }
    await sleep(200);
  }
  if (!submitted) {
    await promptBox.focus().catch(() => {});
    await page.keyboard.press('Enter').catch(() => {});
  }
}

export async function isGenerating(page) {
  for (const sel of STOP_SELECTORS) {
    try {
      const loc = page.locator(sel).first();
      if ((await loc.count()) > 0 && (await loc.isVisible())) {
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

async function extractLatestResponseRaw(page, { preferImmersive = false, ignoreImmersiveText = '' } = {}) {
  return page.evaluate(({ preferImmersive, ignoreImmersiveText }) => {
    const cleanCloneHtml = (rootEl) => {
      if (!rootEl) return '';
      const clone = rootEl.cloneNode(true);
      const removeSelectors = [
        'model-thoughts',
        '.thoughts-container',
        '.thought-container',
        'message-actions',
        '.response-footer',
        '.buttons-container',
        'tts-control',
        '.sr-only',
        '.cdk-visually-hidden',
        '.visually-hidden',
        'h2.cdk-visually-hidden',
      ];
      for (const s of removeSelectors) {
        clone.querySelectorAll(s).forEach((n) => n.remove());
      }
      return clone.innerHTML || '';
    };

    const stripGeminiStub = (txt) =>
      (txt || '').replace(/^Gemini said\s*/i, '').trim();

    if (preferImmersive) {
      const immersive =
        document.querySelector('deep-research-immersive-panel .markdown') ||
        document.querySelector('immersive-panel .markdown') ||
        document.querySelector('[class*="immersive"] .markdown') ||
        document.querySelector('deep-research-immersive-panel message-content') ||
        document.querySelector('immersive-panel message-content') ||
        document.querySelector('deep-research-immersive-panel') ||
        document.querySelector('immersive-panel');

      const immersiveText = immersive ? stripGeminiStub(immersive.innerText) : '';
      if (immersive && immersiveText.length > 80 && (!ignoreImmersiveText || immersiveText !== ignoreImmersiveText)) {
        const hasExportOrCopy = !!document.querySelector(
          'immersive-panel button[aria-label*="Copy" i], deep-research-immersive-panel button[aria-label*="Copy" i], [class*="immersive"] button[aria-label*="Share" i], [class*="immersive"] button[aria-label*="Export" i]'
        );
        return {
          source: 'immersive-panel',
          count: document.querySelectorAll('model-response').length,
          answerHtml: cleanCloneHtml(immersive),
          answerText: immersiveText,
          thoughtsHtml: '',
          hasActionBar: hasExportOrCopy,
          isThinkingSpinner: false,
          hasPlanWidget: false,
        };
      }
    }

    const responses = Array.from(document.querySelectorAll('model-response'));
    if (responses.length === 0) {
      return {
        source: 'none',
        count: 0,
        answerHtml: '',
        answerText: '',
        thoughtsHtml: '',
        hasActionBar: false,
        isThinkingSpinner: false,
        hasPlanWidget: false,
      };
    }

    const last = responses[responses.length - 1];
    const thoughtsEl =
      last.querySelector('model-thoughts') ||
      last.querySelector('.thoughts-container') ||
      last.querySelector('[class*="thought-content"]');
    const contentEl =
      last.querySelector('message-content .markdown') ||
      last.querySelector('.model-response-text .markdown') ||
      last.querySelector('message-content') ||
      last.querySelector('.model-response-text');
    const planWidget = last.querySelector('deep-research-confirmation-widget');

    const hasActionBar = !!last.querySelector(
      'copy-button, button[aria-label*="Copy" i], message-actions button, button[aria-label*="Good response" i], button[aria-label*="More" i]'
    );

    const isElementVisible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    };

    const spinnerCandidates = last.querySelectorAll(
      'mat-progress-spinner, [role="progressbar"], .avatar_spinner_animation, [class*="thinking-spinner"], bard-avatar[class*="loading"]'
    );
    const isThinkingSpinner = Array.from(spinnerCandidates).some(isElementVisible);

    const answerHtml =
      (contentEl ? cleanCloneHtml(contentEl) : '') +
      (planWidget ? '\n' + cleanCloneHtml(planWidget) : '');
    const answerText = (
      (contentEl ? stripGeminiStub(contentEl.innerText) : '') +
      (planWidget ? '\n' + (planWidget.innerText || '').trim() : '')
    ).trim();

    return {
      source: 'model-response',
      count: responses.length,
      answerHtml,
      answerText,
      thoughtsHtml: thoughtsEl ? thoughtsEl.innerHTML || '' : '',
      hasActionBar,
      isThinkingSpinner,
      hasPlanWidget: !!planWidget,
    };
  }, { preferImmersive, ignoreImmersiveText });
}

export async function captureResponseMedia(page, { mediaDir = null, threadId = 'gemini', turnCount = 0 } = {}) {
  if (!mediaDir) return [];

  const candidates = await page
    .evaluate(() => {
      const responses = Array.from(document.querySelectorAll('model-response'));
      if (responses.length === 0) return [];
      const last = responses[responses.length - 1];

      const isExcluded = (el) =>
        !!el.closest(
          'model-thoughts, .thoughts-container, .thought-container, message-actions, .response-footer, .buttons-container, tts-control, bard-avatar, [data-test-id*="avatar" i]'
        );

      const isIgnoredUrl = (src) =>
        !src ||
        /^data:image\/svg\+xml/i.test(src) ||
        /googleusercontent\.com\/a\//i.test(src) ||
        /\/_\/static\//i.test(src) ||
        /fonts\.gstatic\.com/i.test(src);

      const items = [];
      const seen = new Set();

      for (const video of Array.from(last.querySelectorAll('video'))) {
        if (isExcluded(video)) continue;
        const src =
          video.currentSrc ||
          video.getAttribute('src') ||
          video.querySelector('source')?.getAttribute('src') ||
          '';
        if (!src || seen.has(src)) continue;
        seen.add(src);
        const r = video.getBoundingClientRect ? video.getBoundingClientRect() : { width: 0, height: 0 };
        items.push({
          type: 'video',
          src,
          mimeType: video.querySelector('source')?.getAttribute('type') || '',
          width: video.videoWidth || Math.round(r.width) || null,
          height: video.videoHeight || Math.round(r.height) || null,
          alt: video.getAttribute('aria-label') || '',
        });
      }

      for (const img of Array.from(last.querySelectorAll('img'))) {
        if (isExcluded(img)) continue;
        const src = img.currentSrc || img.getAttribute('src') || '';
        if (isIgnoredUrl(src) || seen.has(src)) continue;
        const r = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0 };
        const w = Math.max(img.naturalWidth || 0, Math.round(r.width) || 0);
        const h = Math.max(img.naturalHeight || 0, Math.round(r.height) || 0);
        const inGeneratedContainer = !!img.closest(
          'generated-image, single-image, .generated-image, [class*="generated-image"], [class*="image-container"]'
        );
        if (!inGeneratedContainer && (w < 128 || h < 128)) continue;
        seen.add(src);
        items.push({
          type: 'image',
          src,
          mimeType: '',
          width: w || null,
          height: h || null,
          alt: (img.getAttribute('alt') || '').trim(),
        });
      }

      return items;
    })
    .catch(() => []);

  if (!candidates || candidates.length === 0) return [];

  const targetDir = path.resolve(mediaDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const safeThread = String(threadId || 'gemini').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'gemini';
  const stamp = Date.now();
  const saved = [];

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    try {
      let buf = null;
      let mimeType = item.mimeType || '';

      if (item.src.startsWith('data:')) {
        const m = item.src.match(/^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,(.+)$/i);
        if (!m) continue;
        mimeType = m[1] || mimeType;
        buf = Buffer.from(m[2], 'base64');
      } else if (item.src.startsWith('blob:')) {
        const fetched = await page.evaluate(async (blobUrl) => {
          const resp = await fetch(blobUrl);
          const blob = await resp.blob();
          const ab = await blob.arrayBuffer();
          const bytes = new Uint8Array(ab);
          let binary = '';
          for (let j = 0; j < bytes.length; j += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(j, j + 0x8000));
          }
          return { mimeType: blob.type || '', base64: btoa(binary) };
        }, item.src);
        mimeType = fetched.mimeType || mimeType;
        buf = Buffer.from(fetched.base64, 'base64');
      } else if (/^https?:\/\//i.test(item.src) && page.request?.get) {
        const resp = await page.request.get(item.src, { timeout: 60000 });
        if (!resp.ok()) continue;
        const headers = typeof resp.headers === 'function' ? resp.headers() : {};
        mimeType = headers['content-type'] || headers['Content-Type'] || mimeType;
        buf = await resp.body();
      } else {
        continue;
      }

      if (!buf || buf.length === 0) continue;
      const ext = inferMediaExtension(mimeType, item.src, item.type);
      const filename = `${safeThread}-turn${turnCount}-media${i + 1}-${stamp}${ext}`;
      const outPath = path.join(targetDir, filename);
      fs.writeFileSync(outPath, buf);

      saved.push({
        path: outPath,
        type: item.type,
        mimeType: String(mimeType || '').split(';')[0].trim() || null,
        width: item.width,
        height: item.height,
        alt: item.alt || null,
        bytes: buf.length,
        sourceUrl: item.src.startsWith('data:') ? 'data:...' : item.src,
      });
    } catch {
      // Do not discard replyMarkdown if a single media download fails
    }
  }

  return saved;
}

export async function waitForStandardReply(
  page,
  baselineCount,
  {
    timeoutMs = 420000,
    stabilityMs = 2000,
    silentStallReloadMs = 30000,
    generatingReloadMs = 300000,
    baselineUserCount = 0,
    baselineLastAnswerText = '',
    baselineLastUserText = '',
    signal = null,
    onProgress = null,
  } = {}
) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let sawStart = false;
  let sawGenerating = false;
  let lastSnapshot = '';
  let lastProgressKey = '';
  let lastProgressEmitAt = 0;
  let lastActivityAt = startedAt;
  let stableSince = null;
  let reloadAttempts = 0;

  while (Date.now() < deadline) {
    throwIfAborted(signal);
    const generating = await isGenerating(page);
    const extracted = await extractLatestResponseRaw(page, { preferImmersive: false });
    const userCount = await page.locator('user-query').count().catch(() => 0);
    const lastUserText = await page
      .locator('user-query')
      .last()
      .innerText()
      .then((t) => (t || '').trim())
      .catch(() => '');

    const answerChangedFromBaseline =
      !!extracted.answerText &&
      extracted.answerText.length > 0 &&
      extracted.answerText !== baselineLastAnswerText;
    const userTurnAdvanced =
      userCount > baselineUserCount ||
      (!!lastUserText && !!baselineLastUserText && lastUserText !== baselineLastUserText);

    if (generating) {
      sawGenerating = true;
    }
    if (generating || extracted.count > baselineCount || answerChangedFromBaseline || userTurnAdvanced) {
      sawStart = true;
    }

    // Only let an action bar override a thinking spinner if we're actually looking at a new response
    const isNewResponseNode = extracted.count > baselineCount || answerChangedFromBaseline;
    const stillWorking = generating || (extracted.isThinkingSpinner && !(extracted.hasActionBar && isNewResponseNode));
    const hasNewAnswer =
      (extracted.count > baselineCount && extracted.answerText.length > 0) ||
      (userTurnAdvanced && answerChangedFromBaseline) ||
      (sawGenerating && !generating && extracted.hasActionBar && isNewResponseNode && extracted.answerText.length > 0);
    const snapshot = `${extracted.count}:${extracted.answerHtml.length}:${extracted.answerText.slice(-120)}`;
    const activitySig = `${extracted.count}:${extracted.answerHtml.length}:${extracted.thoughtsHtml.length}`;

    if (activitySig !== lastProgressKey) {
      lastActivityAt = Date.now();
      lastProgressKey = activitySig;
    }

    const now = Date.now();
    if (onProgress && (now - lastProgressEmitAt >= 2000 || snapshot !== lastSnapshot)) {
      lastProgressEmitAt = now;
      onProgress({
        phase: 'waiting-reply',
        hasStopBtn: generating,
        userCount,
        baselineUserCount,
        modelCount: extracted.count,
        baselineCount,
        partialLen: isNewResponseNode ? extracted.answerText.length : 0,
        isThinkingSpinner: isNewResponseNode ? extracted.isThinkingSpinner : false,
        reloadAttempts,
      });
    }

    // Safe silent SSE stall recovery:
    // - If Stop button is GONE (!generating) with no new reply, reload after silentStallReloadMs (30s).
    // - If Stop button is ACTIVE (generating), do NOT abort long Neon High thinking turns at 120s;
    //   wait until generatingReloadMs (300s) before attempting a last-resort reload.
    const reloadAfterMs = generating ? generatingReloadMs : silentStallReloadMs;
    if (
      reloadAttempts < 1 &&
      (userCount > baselineUserCount || userTurnAdvanced) &&
      extracted.count <= baselineCount &&
      !answerChangedFromBaseline &&
      (!isNewResponseNode || (!extracted.thoughtsHtml && !extracted.isThinkingSpinner)) &&
      extractThreadIdFromUrl(page.url()) &&
      now - lastActivityAt >= reloadAfterMs
    ) {
      reloadAttempts++;
      if (onProgress) {
        onProgress({
          phase: 'reloading-stalled',
          hasStopBtn: generating,
          userCount,
          modelCount: extracted.count,
          partialLen: 0,
          reloadAttempts,
        });
      }
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await page.waitForSelector('user-query, model-response', { state: 'attached', timeout: 15000 }).catch(() => {});
      await sleepAbortable(1200, signal);

      // Post-reload check: if the submitted turn vanished server-side and nothing is generating, fail fast
      const postGenerating = await isGenerating(page);
      const postExtracted = await extractLatestResponseRaw(page, { preferImmersive: false });
      const postUserCount = await page.locator('user-query').count().catch(() => 0);
      const postLastUserText = await page
        .locator('user-query')
        .last()
        .innerText()
        .then((t) => (t || '').trim())
        .catch(() => '');
      const postAnswerChanged =
        !!postExtracted.answerText &&
        postExtracted.answerText.length > 0 &&
        postExtracted.answerText !== baselineLastAnswerText;
      const postUserPersisted =
        postUserCount > baselineUserCount ||
        (!!postLastUserText && !!baselineLastUserText && postLastUserText !== baselineLastUserText);

      if (
        !postGenerating &&
        postExtracted.count <= baselineCount &&
        !postAnswerChanged &&
        !postUserPersisted
      ) {
        const err = new Error(
          `Gemini Web reload completed but submitted user turn was not persisted server-side (userCount=${postUserCount}, baseline=${baselineUserCount}).`
        );
        err.code = 'GEMINI_TURN_NOT_PERSISTED';
        err.retryable = true;
        throw err;
      }

      lastSnapshot = '';
      stableSince = null;
      lastActivityAt = Date.now();
      continue;
    }

    if (sawStart && hasNewAnswer && !stillWorking) {
      if (snapshot === lastSnapshot) {
        if (!stableSince) stableSince = Date.now();
        // Thinking models pause briefly between thought collapse and final text; require action bar + 2s stability,
        // or 6s stability if action bar markup changes.
        const requiredWait = extracted.hasActionBar ? stabilityMs : Math.max(stabilityMs, 6000);
        if (Date.now() - stableSince >= requiredWait) {
          return extracted;
        }
      } else {
        lastSnapshot = snapshot;
        stableSince = Date.now();
      }
    } else {
      lastSnapshot = snapshot;
      stableSince = null;
    }

    await sleepAbortable(400, signal);
  }

  const screenshot = await saveDebugScreenshot(page, 'timeout-standard');
  const partial = await extractLatestResponseRaw(page, { preferImmersive: false });
  const err = new Error(
    `Timed out after ${timeoutMs}ms waiting for Gemini response (responses=${partial.count}, baseline=${baselineCount}, partialLen=${partial.answerText.length}).`
  );
  err.code = 'TIMEOUT';
  err.details = { screenshot, partialTextPreview: partial.answerText.slice(0, 400) };
  throw err;
}

const START_RESEARCH_SELECTORS = [
  'button:has-text("Start research")',
  'button[data-test-id*="confirm" i]',
];

async function isStartResearchButtonActionable(item) {
  if (!(await item.isVisible().catch(() => false))) return false;
  if (typeof item.isDisabled === 'function') {
    if (await item.isDisabled().catch(() => false)) return false;
  }
  if (typeof item.getAttribute === 'function') {
    const ariaDisabled = await item.getAttribute('aria-disabled').catch(() => null);
    if (ariaDisabled === 'true') return false;
  }
  return true;
}

export async function countVisibleStartResearchButtons(page) {
  let total = 0;
  for (const sel of START_RESEARCH_SELECTORS) {
    try {
      const loc = page.locator(sel);
      const count = await loc.count();
      for (let i = 0; i < count; i++) {
        const item = typeof loc.nth === 'function' ? loc.nth(i) : loc.last();
        if (await isStartResearchButtonActionable(item)) total++;
      }
      if (total > 0) return total;
    } catch {
      // continue
    }
  }
  return 0;
}

export async function findVisibleStartResearchButton(
  page,
  { isNewResponseNode = false, baselineStartBtnCount = 0, allowExisting = false } = {}
) {
  // Prefer an actionable button scoped to the newest <model-response> container when it belongs to the new turn
  if (isNewResponseNode || allowExisting) {
    try {
      const responses = page.locator('model-response');
      const respCount = await responses.count();
      if (respCount > 0 && typeof responses.last === 'function') {
        const lastResp = responses.last();
        if (typeof lastResp?.locator === 'function') {
          for (const sel of START_RESEARCH_SELECTORS) {
            const scoped = lastResp.locator(sel).last();
            if ((await scoped.count()) > 0 && (await isStartResearchButtonActionable(scoped))) {
              return scoped;
            }
          }
        }
      }
    } catch {
      // fall through to global check
    }
  }

  // Fallback for confirmation widgets rendered outside <model-response> (only if newly appeared or allowExisting)
  for (const sel of START_RESEARCH_SELECTORS) {
    try {
      const loc = page.locator(sel);
      const count = await loc.count();
      if (count === 0) continue;
      let actionableCount = 0;
      let lastActionable = null;
      for (let i = 0; i < count; i++) {
        const item = typeof loc.nth === 'function' ? loc.nth(i) : loc.last();
        if (await isStartResearchButtonActionable(item)) {
          actionableCount++;
          lastActionable = item;
        }
      }
      if (lastActionable && (allowExisting || actionableCount > baselineStartBtnCount)) {
        return lastActionable;
      }
    } catch {
      // continue
    }
  }

  if (allowExisting && typeof page.getByRole === 'function') {
    try {
      const roleBtn = page.getByRole('button', { name: /Start research/i }).last();
      if ((await roleBtn.count()) > 0 && (await isStartResearchButtonActionable(roleBtn))) {
        return roleBtn;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

async function waitForStartResearchButton(page, timeoutMs = 15000, { signal = null } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    throwIfAborted(signal);
    const btn = await findVisibleStartResearchButton(page, { allowExisting: true });
    if (btn) return btn;
    await sleepAbortable(Math.min(250, Math.max(20, deadline - Date.now())), signal);
  }
  return null;
}

export async function isDeepResearchInProgress(page) {
  return page
    .evaluate(() => {
      const isVis = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
        if (r.width === 0 || r.height === 0) return false;
        const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
        return !cs || (cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0');
      };

      const progressEls = Array.from(
        document.querySelectorAll(
          'deep-research-immersive-panel [role="progressbar"], immersive-panel [role="progressbar"], deep-research-immersive-panel mat-progress-bar, immersive-panel mat-progress-bar, deep-research-immersive-panel mat-progress-spinner, immersive-panel mat-progress-spinner'
        )
      );
      if (progressEls.some(isVis)) return true;

      // Scope status phrases strictly to progress/status headers — NEVER document.body.innerText or rendered report markdown
      const statusSelectors = [
        'deep-research-immersive-panel header',
        'immersive-panel header',
        'deep-research-thinking-status',
        '[data-test-id*="research-progress" i]',
        '[class*="research-status"]',
        '[class*="progress-header"]',
        '[class*="deep-research-header"]',
        '[class*="research-progress"]',
        '[class*="thinking-progress"]',
        'deep-research-entry-chip',
      ];
      const statusRe =
        /\b(generating research plan|researching websites|analyzing results|creating report|searching the web|reading sources)\b/i;
      const reportBodySelector =
        'message-content .markdown, .model-response-text .markdown, deep-research-immersive-panel .markdown, immersive-panel .markdown';

      for (const sel of statusSelectors) {
        for (const el of Array.from(document.querySelectorAll(sel))) {
          if (!isVis(el)) continue;
          if (typeof el.closest === 'function' && el.closest(reportBodySelector)) continue;
          if (statusRe.test(el.innerText || '')) return true;
        }
      }
      return false;
    })
    .catch(() => false);
}

async function peekThreadTerminalState(
  page,
  {
    baselineCount = 0,
    baselineLastAnswerText = '',
    baselineImmersiveText = '',
    baselineStartBtnCount = 0,
    planText = '',
    signal = null,
  } = {}
) {
  const context = typeof page.context === 'function' ? page.context() : null;
  const url = typeof page.url === 'function' ? page.url() : '';
  if (!context || typeof context.newPage !== 'function' || !extractThreadIdFromUrl(url)) {
    return { terminal: false, reason: 'unavailable' };
  }
  throwIfAborted(signal);
  let peekPage = null;
  try {
    peekPage = await context.newPage();
    if (typeof peekPage.setDefaultTimeout === 'function') {
      peekPage.setDefaultTimeout(20000);
    }
    await peekPage.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    throwIfAborted(signal);
    if (typeof peekPage.waitForSelector === 'function') {
      await peekPage.waitForSelector('user-query, model-response', { state: 'attached', timeout: 12000 }).catch(() => {});
    }
    await sleepAbortable(800, signal);

    const [peekGenerating, peekInProgress, peekExtracted] = await Promise.all([
      isGenerating(peekPage),
      isDeepResearchInProgress(peekPage),
      extractLatestResponseRaw(peekPage, {
        preferImmersive: true,
        ignoreImmersiveText: baselineImmersiveText,
      }),
    ]);

    const peekAnswerChanged =
      Boolean(peekExtracted.answerText) &&
      peekExtracted.answerText !== baselineLastAnswerText &&
      (!planText || peekExtracted.answerText !== planText);
    const peekIsNew =
      (peekExtracted.source === 'immersive-panel' &&
        Boolean(peekExtracted.answerText) &&
        peekExtracted.answerText !== baselineImmersiveText) ||
      peekExtracted.count > baselineCount ||
      peekAnswerChanged;

    if (peekIsNew && detectTransientGeminiError(peekExtracted.answerText)) {
      return { terminal: true, reason: 'transient-error', preview: peekExtracted.answerText.slice(0, 160) };
    }

    if (!planText) {
      const peekStartBtn = await findVisibleStartResearchButton(peekPage, {
        isNewResponseNode: peekIsNew,
        baselineStartBtnCount,
      });
      if (peekStartBtn) {
        return { terminal: true, reason: 'start-research-ready' };
      }
    }

    if (
      !peekGenerating &&
      !peekInProgress &&
      peekIsNew &&
      peekExtracted.answerText.length > 0 &&
      (peekExtracted.source === 'immersive-panel' || peekExtracted.hasActionBar)
    ) {
      return { terminal: true, reason: 'completed-reply', len: peekExtracted.answerText.length };
    }

    return { terminal: false, reason: peekGenerating ? 'still-generating' : 'not-terminal' };
  } catch (err) {
    if (err?.code === 'CANCELLED') throw err;
    return { terminal: false, reason: `peek-error:${err.message}` };
  } finally {
    if (peekPage) {
      await peekPage.close({ runBeforeUnload: false }).catch(() => {});
    }
  }
}

export async function waitForDeepResearchReport(
  page,
  baselineCount,
  {
    timeoutMs = 25 * 60 * 1000,
    stabilityMs = 4500,
    clarificationStabilityMs = 5000,
    silentStallReloadMs = 45000,
    frozenProbeMs = 120000,
    frozenProbeIntervalMs = 60000,
    generatingReloadMs = 300000,
    postStartGraceMs = 15000,
    pollIntervalMs = 1500,
    baselineUserCount = 0,
    baselineLastAnswerText = '',
    baselineLastUserText = '',
    baselineImmersiveText = '',
    baselineStartBtnCount = 0,
    autoConfirm = true,
    planOnly = false,
    alreadyConfirmed = false,
    signal = null,
    onProgress = null,
  } = {}
) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let startClicked = Boolean(alreadyConfirmed);
  let startClickedAt = alreadyConfirmed ? startedAt : 0;
  let planText = '';
  let lastSnapshot = '';
  let lastActivitySig = '';
  let lastActivityAt = startedAt;
  let lastProgressEmitAt = 0;
  let stableSince = null;
  let sawActivity = Boolean(alreadyConfirmed);
  let sawGenerating = false;
  let reloadAttempts = 0;
  let lastPeekAt = 0;

  while (Date.now() < deadline) {
    throwIfAborted(signal);
    const generating = await isGenerating(page);
    if (generating) sawGenerating = true;
    const inProgressIndicator = await isDeepResearchInProgress(page);
    const extracted = await extractLatestResponseRaw(page, {
      preferImmersive: true,
      ignoreImmersiveText: baselineImmersiveText,
    });
    const userCount = await page.locator('user-query').count().catch(() => 0);
    const lastUserText = await page
      .locator('user-query')
      .last()
      .innerText()
      .then((t) => (t || '').trim())
      .catch(() => '');

    const answerChangedFromBaseline =
      Boolean(extracted.answerText) && extracted.answerText !== baselineLastAnswerText;
    const immersiveIsNew =
      extracted.source === 'immersive-panel' &&
      Boolean(extracted.answerText) &&
      extracted.answerText !== baselineImmersiveText;
    const isNewResponseNode = immersiveIsNew || extracted.count > baselineCount || answerChangedFromBaseline;
    const userTurnAdvanced =
      userCount > baselineUserCount ||
      (Boolean(lastUserText) && Boolean(baselineLastUserText) && lastUserText !== baselineLastUserText);
    const contentBeyondPlan = !planText || (Boolean(extracted.answerText) && extracted.answerText !== planText);
    const hasNewResearchOutput = startClicked ? immersiveIsNew || (isNewResponseNode && contentBeyondPlan) : isNewResponseNode;

    // Check for "Start research" confirmation button (catches both fast and late >120s cards)
    const startBtn = !startClicked
      ? await findVisibleStartResearchButton(page, {
          isNewResponseNode,
          baselineStartBtnCount,
        })
      : null;
    const hasStartBtn = Boolean(startBtn);

    if (hasStartBtn) {
      sawActivity = true;
      if (!planOnly && autoConfirm) {
        planText = extracted.answerText || '';
        await startBtn.click();
        startClicked = true;
        startClickedAt = Date.now();
        lastActivityAt = startClickedAt;
        stableSince = null;
        lastSnapshot = '';
        lastPeekAt = 0;
        if (onProgress) {
          onProgress({
            phase: 'deep-research-confirmed',
            hasStopBtn: true,
            inProgressIndicator,
            startClicked: true,
            userCount,
            baselineUserCount,
            modelCount: extracted.count,
            baselineCount,
            partialLen: 0,
            reloadAttempts,
          });
        }
        await sleepAbortable(Math.min(1000, pollIntervalMs), signal);
        continue;
      }
    }

    if (generating || inProgressIndicator || immersiveIsNew || isNewResponseNode || userTurnAdvanced) {
      sawActivity = true;
    }

    const now = Date.now();
    // Only reset stall clock on real forward progress — NOT on empty-output DOM virtualization count drops
    const effectiveHtmlLen = hasNewResearchOutput ? extracted.answerHtml.length : 0;
    const effectiveSource = hasNewResearchOutput ? extracted.source : 'baseline';
    const activitySig = `${effectiveSource}:${effectiveHtmlLen}:${extracted.thoughtsHtml.length}:${inProgressIndicator ? 1 : 0}:${startClicked ? 1 : 0}`;
    if (activitySig !== lastActivitySig || inProgressIndicator) {
      lastActivityAt = now;
      lastActivitySig = activitySig;
    }

    if (onProgress && now - lastProgressEmitAt >= 4000) {
      lastProgressEmitAt = now;
      onProgress({
        phase: startClicked ? 'waiting-deep-research' : 'waiting-deep-research-plan',
        hasStopBtn: generating,
        inProgressIndicator,
        startClicked,
        userCount,
        baselineUserCount,
        modelCount: extracted.count,
        baselineCount,
        partialLen: hasNewResearchOutput ? extracted.answerText.length : 0,
        reloadAttempts,
      });
    }

    // Check transient Gemini errors FIRST — before any >300-char report length gate.
    // Also handles back-to-back identical error strings on 10-turn virtualized threads once sawGenerating clears.
    const sameRepeatedErrorOnVirtualizedThread =
      sawGenerating && !generating && userTurnAdvanced && now - startedAt >= 2000;
    if (
      (hasNewResearchOutput || sameRepeatedErrorOnVirtualizedThread) &&
      !generating &&
      !inProgressIndicator &&
      detectTransientGeminiError(extracted.answerText)
    ) {
      return { ...extracted, deepResearchOutcome: 'transient-error' };
    }

    // Stall recovery A: silent stall (!generating && !inProgressIndicator) with user turn advanced and no new response
    if (
      reloadAttempts < 1 &&
      !alreadyConfirmed &&
      !generating &&
      !inProgressIndicator &&
      userTurnAdvanced &&
      !isNewResponseNode &&
      !hasStartBtn &&
      extractThreadIdFromUrl(page.url()) &&
      now - lastActivityAt >= silentStallReloadMs
    ) {
      reloadAttempts++;
      if (onProgress) {
        onProgress({
          phase: 'reloading-stalled',
          hasStopBtn: false,
          inProgressIndicator: false,
          startClicked,
          userCount,
          modelCount: extracted.count,
          partialLen: 0,
          reloadAttempts,
        });
      }
      throwIfAborted(signal);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await page.waitForSelector('user-query, model-response', { state: 'attached', timeout: 15000 }).catch(() => {});
      await sleepAbortable(1200, signal);
      throwIfAborted(signal);

      const [postGenerating, postInProgress, postExtracted] = await Promise.all([
        isGenerating(page),
        isDeepResearchInProgress(page),
        extractLatestResponseRaw(page, { preferImmersive: true, ignoreImmersiveText: baselineImmersiveText }),
      ]);
      const postUserCount = await page.locator('user-query').count().catch(() => 0);
      const postLastUserText = await page
        .locator('user-query')
        .last()
        .innerText()
        .then((t) => (t || '').trim())
        .catch(() => '');
      const postAnswerChanged =
        Boolean(postExtracted.answerText) && postExtracted.answerText !== baselineLastAnswerText;
      const postImmersiveIsNew =
        postExtracted.source === 'immersive-panel' &&
        Boolean(postExtracted.answerText) &&
        postExtracted.answerText !== baselineImmersiveText;
      const postUserPersisted =
        postUserCount > baselineUserCount ||
        (Boolean(postLastUserText) && Boolean(baselineLastUserText) && postLastUserText !== baselineLastUserText);

      if (
        !postGenerating &&
        !postInProgress &&
        !postImmersiveIsNew &&
        postExtracted.count <= baselineCount &&
        !postAnswerChanged &&
        !postUserPersisted
      ) {
        const err = new Error(
          `Gemini Web reload completed during Deep Research but submitted user turn was not persisted server-side (userCount=${postUserCount}, baseline=${baselineUserCount}).`
        );
        err.code = 'GEMINI_TURN_NOT_PERSISTED';
        err.retryable = true;
        throw err;
      }

      lastSnapshot = '';
      stableSince = null;
      lastActivityAt = Date.now();
      continue;
    }

    // Stall recovery B: frozen SPA tab (Stop button stuck active, zero progress/output/thoughts/Start button)
    const isDarkActiveStall =
      reloadAttempts < 1 &&
      generating &&
      !inProgressIndicator &&
      !hasNewResearchOutput &&
      !extracted.thoughtsHtml &&
      !hasStartBtn &&
      Boolean(extractThreadIdFromUrl(page.url()));

    if (isDarkActiveStall) {
      let shouldReloadFrozen = false;
      let peekReason = 'dark-timeout';

      if (now - lastActivityAt >= frozenProbeMs && now - lastPeekAt >= frozenProbeIntervalMs) {
        lastPeekAt = now;
        if (onProgress) {
          onProgress({
            phase: 'probing-stalled-tab',
            hasStopBtn: true,
            inProgressIndicator: false,
            startClicked,
            modelCount: extracted.count,
            baselineCount,
            partialLen: 0,
            reloadAttempts,
          });
        }
        const peek = await peekThreadTerminalState(page, {
          baselineCount,
          baselineLastAnswerText,
          baselineImmersiveText,
          baselineStartBtnCount,
          planText,
          signal,
        });
        if (peek.terminal) {
          shouldReloadFrozen = true;
          peekReason = peek.reason;
        }
      }

      if (!shouldReloadFrozen && now - lastActivityAt >= generatingReloadMs) {
        shouldReloadFrozen = true;
      }

      if (shouldReloadFrozen) {
        reloadAttempts++;
        if (onProgress) {
          onProgress({
            phase: 'reloading-frozen-tab',
            peekReason,
            hasStopBtn: true,
            inProgressIndicator: false,
            startClicked,
            modelCount: extracted.count,
            baselineCount,
            partialLen: 0,
            reloadAttempts,
          });
        }
        throwIfAborted(signal);
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
        await page.waitForSelector('user-query, model-response', { state: 'attached', timeout: 15000 }).catch(() => {});
        await sleepAbortable(1200, signal);
        throwIfAborted(signal);
        lastSnapshot = '';
        stableSince = null;
        lastActivityAt = Date.now();
        continue;
      }
    }

    const planReadyCandidate =
      planOnly &&
      !generating &&
      !inProgressIndicator &&
      isNewResponseNode &&
      extracted.answerText.length > 0 &&
      (hasStartBtn || extracted.hasPlanWidget || extracted.hasActionBar);

    const postStartGraceSatisfied =
      !startClicked || immersiveIsNew || now - startClickedAt >= postStartGraceMs;

    const reportReadyCandidate =
      !planOnly &&
      !generating &&
      !inProgressIndicator &&
      !hasStartBtn &&
      contentBeyondPlan &&
      postStartGraceSatisfied &&
      ((immersiveIsNew && extracted.answerText.length > 200) ||
        (isNewResponseNode && extracted.answerText.length > 300 && extracted.hasActionBar && !extracted.hasPlanWidget));

    const clarificationCandidate =
      !planOnly &&
      !startClicked &&
      !generating &&
      !inProgressIndicator &&
      !hasStartBtn &&
      !extracted.hasPlanWidget &&
      !immersiveIsNew &&
      isNewResponseNode &&
      extracted.hasActionBar &&
      extracted.answerText.length > 0;

    const readyCandidate = planReadyCandidate || reportReadyCandidate || clarificationCandidate;
    const requiredStabilityMs = planReadyCandidate
      ? Math.min(stabilityMs, 2500)
      : reportReadyCandidate
        ? stabilityMs
        : clarificationStabilityMs;

    const snapshot = `${extracted.source}:${extracted.count}:${extracted.answerHtml.length}:${extracted.answerText.slice(-160)}`;

    if (sawActivity && readyCandidate) {
      if (snapshot === lastSnapshot) {
        if (!stableSince) stableSince = now;
        if (now - stableSince >= requiredStabilityMs) {
          const outcome = planReadyCandidate
            ? 'plan'
            : reportReadyCandidate
              ? 'report'
              : 'clarification';
          return { ...extracted, deepResearchOutcome: outcome };
        }
      } else {
        lastSnapshot = snapshot;
        stableSince = now;
      }
    } else {
      lastSnapshot = snapshot;
      stableSince = null;
    }

    await sleepAbortable(pollIntervalMs, signal);
  }

  const screenshot = await saveDebugScreenshot(page, 'timeout-deep-research');
  const err = new Error(`Timed out after ${timeoutMs}ms waiting for Deep Research report to complete.`);
  err.code = 'TIMEOUT';
  err.details = { screenshot };
  throw err;
}

async function waitForThreadUrl(page, initialUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cur = page.url();
    if (extractThreadIdFromUrl(cur)) {
      return cur;
    }
    if (cur !== initialUrl && !/\/app\/?$/i.test(cur)) {
      return cur;
    }
    await sleep(300);
  }
  return page.url();
}

async function readPageTitle(page) {
  return page
    .evaluate(() => {
      const heading =
        document.querySelector('.conversation-title') ||
        document.querySelector('[data-test-id="conversation-title"]');
      if (heading && heading.textContent?.trim()) {
        return heading.textContent.trim();
      }
      return (document.title || '').replace(/\s*[-–|]\s*Google Gemini\s*$/i, '').trim() || null;
    })
    .catch(() => null);
}

export async function runDoctor({ headless = true, screenshot = false, browser = null, disableQuic = null } = {}) {
  const resolvedEngine = getBrowserEngine(browser);
  assertNoBotChallengeCooldown({ engine: resolvedEngine });
  return withBrowserLock(async () => {
    const conn = await connectGeminiBrowser({ headless, engine: resolvedEngine, disableQuic });
    try {
      const { page } = await navigateToGemini(conn.context, GEMINI_HOME, { engine: resolvedEngine });
      // Wait for mode switcher & prompt bar controls to finish hydrating
      await page.waitForSelector('button[data-test-id="bard-mode-menu-button"]', { timeout: 8000 }).catch(() => {});
      await sleep(400);
      const activeModel = await readActiveModel(page);

      const probe = await page.evaluate(() => {
        const count = (sel) => document.querySelectorAll(sel).length;
        const buttons = Array.from(document.querySelectorAll('button'))
          .filter((b) => b.getBoundingClientRect().width > 0)
          .map((b) => ({
            text: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60),
            ariaLabel: b.getAttribute('aria-label') || '',
            testId: b.getAttribute('data-test-id') || '',
            tagParent: b.parentElement?.tagName?.toLowerCase() || '',
          }))
          .filter((b) => b.text || b.ariaLabel || b.testId)
          .slice(0, 50);

        return {
          url: window.location.href,
          title: document.title,
          counts: {
            richTextarea: count('rich-textarea'),
            qlEditor: count('.ql-editor[contenteditable="true"]'),
            roleTextbox: count('[role="textbox"]'),
            bardModeMenuButton: count('button[data-test-id="bard-mode-menu-button"]'),
            uploadAndToolsButton: count('button[aria-label="Upload & tools"]'),
            fileInputs: count('input[type="file"]'),
            modelResponse: count('model-response'),
          },
          visibleButtons: buttons,
        };
      });

      // Peek at model switcher options without changing selection
      let modelOptions = [];
      const switcherBtn = await firstVisibleLocator(
        page,
        ['button[data-test-id="bard-mode-menu-button"]', 'bard-mode-switcher button'],
        3000
      );
      if (switcherBtn) {
        await switcherBtn.click();
        await sleep(400);
        modelOptions = await page
          .evaluate(() => {
            const items = Array.from(
              document.querySelectorAll(
                '.cdk-overlay-pane gem-menu-item[role="menuitemradio"], .cdk-overlay-pane [role="menuitemradio"], .cdk-overlay-pane [role="menuitem"]'
              )
            );
            return items
              .filter((el) => el.getBoundingClientRect().width > 0)
              .map((el) => (el.innerText || '').replace(/\s+/g, ' ').trim())
              .filter(Boolean);
          })
          .catch(() => []);
        await page.keyboard.press('Escape').catch(() => {});
      }

      const shotPath = screenshot ? await saveDebugScreenshot(page, 'doctor') : null;

      return {
        ok: true,
        authenticated: true,
        daemon: {
          engine: conn.daemon.engine || resolvedEngine,
          port: conn.daemon.port,
          headless: conn.daemon.headless,
          disableQuic: Boolean(conn.daemon.disableQuic),
          browserVersion: conn.daemon.browserVersion,
        },
        activeModel,
        modelOptions,
        probe,
        screenshot: shotPath,
      };
    } finally {
      await conn.disconnect();
    }
  }, { engine: resolvedEngine });
}

export async function sendMessage({
  prompt,
  thread = null,
  name = null,
  gem = null,
  model = null,
  thinkingLevel = null,
  attach = [],
  mediaDir = null,
  deepResearch = false,
  planOnly = false,
  confirmResearch = false,
  includeThoughts = false,
  timeoutMs = null,
  headless = true,
  browser = null,
  disableQuic = null,
  signal = null,
  onProgress = null,
}) {
  if (!confirmResearch && (!prompt || !prompt.trim())) {
    throw new Error('Prompt is required unless --confirm-research is set.');
  }
  throwIfAborted(signal);
  const resolvedEngine = getBrowserEngine(browser);
  assertNoBotChallengeCooldown({ engine: resolvedEngine });

  const startedAt = Date.now();
  const effectiveTimeout = timeoutMs || (deepResearch || confirmResearch ? 25 * 60 * 1000 : 420000);
  const emit = (p) => {
    if (onProgress) onProgress(p);
  };

  return withBrowserLock(
    async () => {
      throwIfAborted(signal);
      emit({ phase: 'connecting', engine: resolvedEngine });
      const conn = await connectGeminiBrowser({ headless, engine: resolvedEngine, disableQuic });
      try {
        throwIfAborted(signal);
        let targetUrl = GEMINI_HOME;
        let existingMeta = null;
        const isNewChat = !thread;

        if (thread) {
          existingMeta = resolveThreadTarget(thread);
          targetUrl = existingMeta.url;
        } else if (gem) {
          targetUrl = buildGemUrl(gem);
        }

        emit({ phase: 'navigating', targetUrl });
        const { page, promptBox } = await navigateToGemini(conn.context, targetUrl, {
          isNewChat,
          engine: resolvedEngine,
        });
        const initialUrl = page.url();
        throwIfAborted(signal);

        if (confirmResearch) {
          const baselineCount = await page.locator('model-response').count();
          const baselineUserCount = await page.locator('user-query').count().catch(() => 0);
          const baselineRaw = await extractLatestResponseRaw(page, { preferImmersive: false });
          const baselineImmersiveRaw = await extractLatestResponseRaw(page, { preferImmersive: true });
          const baselineImmersiveText =
            baselineImmersiveRaw.source === 'immersive-panel' ? baselineImmersiveRaw.answerText || '' : '';
          const baselineLastUserText = await page
            .locator('user-query')
            .last()
            .innerText()
            .then((t) => (t || '').trim())
            .catch(() => '');
          const startBtn = await waitForStartResearchButton(page, 15000, { signal });
          if (!startBtn) {
            throw new Error('No visible "Start research" button found on this Gemini thread.');
          }
          await startBtn.click();
          const report = await waitForDeepResearchReport(page, baselineCount, {
            timeoutMs: effectiveTimeout,
            baselineUserCount,
            baselineLastAnswerText: baselineRaw.answerText || '',
            baselineLastUserText,
            baselineImmersiveText,
            alreadyConfirmed: true,
            signal,
            onProgress,
          });
          const finalUrl = page.url();
          const threadId = extractThreadIdFromUrl(finalUrl) || existingMeta?.threadId;
          const title = await readPageTitle(page);
          const replyMarkdown = htmlToMarkdown(report.answerHtml);
          const saved = saveThread({
            threadId: threadId || finalUrl,
            url: finalUrl,
            alias: name || existingMeta?.alias,
            title,
            model: await readActiveModel(page),
            gem: existingMeta?.gem || extractGemIdFromUrl(finalUrl),
            lastTurnCount: report.count,
          });
          const transientError = detectTransientGeminiError(replyMarkdown);
          if (transientError) {
            const err = new Error(
              `Gemini Web returned a transient error during Deep Research: "${transientError}"`
            );
            err.code = 'GEMINI_TRANSIENT_ERROR';
            err.retryable = true;
            err.details = {
              threadId: saved.threadId,
              url: saved.url,
              model: saved.model || null,
              replyMarkdown,
            };
            throw err;
          }
          emit({ phase: 'done', modelCount: report.count });
          return {
            ok: true,
            mode: 'deep-research',
            threadId: saved.threadId,
            alias: saved.alias || null,
            url: saved.url,
            title: saved.title,
            model: saved.model,
            replyMarkdown,
            durationMs: Date.now() - startedAt,
          };
        }

        let modelSelection = { changed: false, activeModel: await readActiveModel(page) };
        if (model || thinkingLevel) {
          emit({ phase: 'selecting-model', requestedModel: model, thinkingLevel });
          modelSelection = await selectModelMode(page, model, thinkingLevel);
        }

        if (deepResearch) {
          await activateDeepResearch(page);
        }

        if (attach.length > 0) {
          await waitForIdleComposer(page, { waitMs: 5000, signal });
          emit({ phase: 'attaching', count: attach.length });
        }
        const attachedFiles = await attachFiles(page, attach);
        const baselineCount = await page.locator('model-response').count();
        const baselineUserCount = await page.locator('user-query').count().catch(() => 0);
        const baselineRaw = await extractLatestResponseRaw(page, { preferImmersive: false });
        const baselineLastAnswerText = baselineRaw.answerText || '';
        const baselineImmersiveRaw = deepResearch
          ? await extractLatestResponseRaw(page, { preferImmersive: true })
          : null;
        const baselineImmersiveText =
          baselineImmersiveRaw?.source === 'immersive-panel' ? baselineImmersiveRaw.answerText || '' : '';
        const baselineStartBtnCount = deepResearch ? await countVisibleStartResearchButtons(page) : 0;
        const baselineLastUserText = await page
          .locator('user-query')
          .last()
          .innerText()
          .then((t) => (t || '').trim())
          .catch(() => '');

        // Re-locate prompt box in case switching mode or enabling Deep Research re-rendered the composer
        const freshPromptBox = (await firstVisibleLocator(page, PROMPT_SELECTORS, 6000)) || promptBox;
        throwIfAborted(signal);
        emit({ phase: 'sending', baselineCount, baselineUserCount });
        await enterPromptAndSend(page, freshPromptBox, prompt, { signal });

        // Wait for URL to settle into /app/<id> or /gem/<gem>/<id> on new threads
        const settledUrlPromise = waitForThreadUrl(page, initialUrl, 20000);

        let extracted;
        let mode = 'standard';

        if (deepResearch) {
          extracted = await waitForDeepResearchReport(page, baselineCount, {
            timeoutMs: effectiveTimeout,
            baselineUserCount,
            baselineLastAnswerText,
            baselineLastUserText,
            baselineImmersiveText,
            baselineStartBtnCount,
            autoConfirm: !planOnly,
            planOnly,
            signal,
            onProgress,
          });
          if (planOnly) {
            mode = 'deep-research-plan';
          } else if (extracted.deepResearchOutcome === 'clarification') {
            mode = 'deep-research-clarification';
          } else {
            mode = 'deep-research';
          }
        } else {
          extracted = await waitForStandardReply(page, baselineCount, {
            timeoutMs: effectiveTimeout,
            baselineUserCount,
            baselineLastAnswerText,
            baselineLastUserText,
            signal,
            onProgress,
          });
        }

        emit({ phase: 'extracting', modelCount: extracted.count });

        // Re-check page.url() AFTER reply finishes so long thinking turns still capture /app/<chatId>
        let finalUrl = page.url();
        if (!extractThreadIdFromUrl(finalUrl)) {
          finalUrl = (await waitForThreadUrl(page, initialUrl, 6000)) || (await settledUrlPromise) || page.url();
        }
        const threadId = extractThreadIdFromUrl(finalUrl) || existingMeta?.threadId || finalUrl;
        const title = await readPageTitle(page);
        const activeModel = await readActiveModel(page);
        const replyMarkdown = htmlToMarkdown(extracted.answerHtml);
        const thoughtsMarkdown =
          includeThoughts && extracted.thoughtsHtml ? htmlToMarkdown(extracted.thoughtsHtml) : undefined;

        const saved = saveThread({
          threadId,
          url: finalUrl,
          alias: name || existingMeta?.alias,
          title,
          gem: extractGemIdFromUrl(gem) || existingMeta?.gem || extractGemIdFromUrl(finalUrl),
          model: activeModel || modelSelection.activeModel,
          lastTurnCount: extracted.count,
        });

        const transientError = detectTransientGeminiError(replyMarkdown);
        if (transientError) {
          const err = new Error(
            `Gemini Web returned a transient error instead of a reply: "${transientError}"`
          );
          err.code = 'GEMINI_TRANSIENT_ERROR';
          err.retryable = true;
          err.details = {
            threadId: saved.threadId,
            url: saved.url,
            model: saved.model || null,
            replyMarkdown,
          };
          throw err;
        }

        const mediaFiles = mediaDir
          ? await captureResponseMedia(page, {
              mediaDir,
              threadId: saved.threadId,
              turnCount: extracted.count,
            })
          : [];

        return {
          ok: true,
          mode,
          threadId: saved.threadId,
          alias: saved.alias || null,
          url: saved.url,
          title: saved.title,
          gem: saved.gem || null,
          model: saved.model || null,
          attachedFiles,
          ...(mediaDir || mediaFiles.length > 0 ? { mediaFiles } : {}),
          turnCount: extracted.count,
          replyMarkdown,
          ...(includeThoughts ? { thoughtsMarkdown: thoughtsMarkdown || '' } : {}),
          durationMs: Date.now() - startedAt,
        };
      } finally {
        await conn.disconnect();
      }
    },
    { timeoutMs: effectiveTimeout + 60000, engine: resolvedEngine }
  );
}

export async function readThread({
  thread,
  limit = 10,
  includeThoughts = false,
  headless = true,
  browser = null,
  disableQuic = null,
}) {
  const target = resolveThreadTarget(thread);
  const resolvedEngine = getBrowserEngine(browser);
  assertNoBotChallengeCooldown({ engine: resolvedEngine });
  return withBrowserLock(async () => {
    const conn = await connectGeminiBrowser({ headless, engine: resolvedEngine, disableQuic });
    try {
      const { page } = await navigateToGemini(conn.context, target.url, { engine: resolvedEngine });
      // Wait for at least one turn to hydrate (attached, not visible, for 10-turn virtualized threads)
      await page.waitForSelector('user-query, model-response', { state: 'attached', timeout: 15000 }).catch(() => {});
      await sleep(800);

      const rawTurns = await page.evaluate(() => {
        const cleanCloneHtml = (rootEl) => {
          if (!rootEl) return '';
          const clone = rootEl.cloneNode(true);
          for (const s of ['model-thoughts', 'message-actions', '.buttons-container', 'tts-control', '.sr-only']) {
            clone.querySelectorAll(s).forEach((n) => n.remove());
          }
          return clone.innerHTML || '';
        };

        const nodes = Array.from(document.querySelectorAll('user-query, model-response'));
        return nodes.map((el) => {
          const tag = el.tagName.toLowerCase();
          if (tag === 'user-query') {
            const clone = el.cloneNode(true);
            clone.querySelectorAll('.cdk-visually-hidden, .sr-only, button').forEach((n) => n.remove());
            return {
              role: 'user',
              text: (clone.innerText || '').trim(),
            };
          }
          const thoughtsEl = el.querySelector('model-thoughts');
          const contentEl =
            el.querySelector('message-content .markdown') ||
            el.querySelector('message-content') ||
            el;
          return {
            role: 'assistant',
            html: cleanCloneHtml(contentEl),
            thoughtsHtml: thoughtsEl ? thoughtsEl.innerHTML || '' : '',
          };
        });
      });

      const sliced = limit > 0 ? rawTurns.slice(-limit) : rawTurns;
      const messages = sliced.map((t) => {
        if (t.role === 'user') {
          return { role: 'user', content: t.text };
        }
        return {
          role: 'assistant',
          content: htmlToMarkdown(t.html),
          ...(includeThoughts ? { thoughts: htmlToMarkdown(t.thoughtsHtml) } : {}),
        };
      });

      return {
        ok: true,
        threadId: extractThreadIdFromUrl(page.url()) || target.threadId,
        url: page.url(),
        title: await readPageTitle(page),
        totalMessages: rawTurns.length,
        messages,
      };
    } finally {
      await conn.disconnect();
    }
  }, { engine: resolvedEngine });
}

export async function listGems({ headless = true, browser = null, disableQuic = null } = {}) {
  const resolvedEngine = getBrowserEngine(browser);
  assertNoBotChallengeCooldown({ engine: resolvedEngine });
  return withBrowserLock(async () => {
    const conn = await connectGeminiBrowser({ headless, engine: resolvedEngine, disableQuic });
    try {
      const { page } = await navigateToGemini(conn.context, GEMINI_GEMS_URL, { engine: resolvedEngine });
      await sleep(1500);

      const gems = await page.evaluate(() => {
        const links = Array.from(document.querySelectorAll('a[href*="/gem/"]'));
        const seen = new Map();
        for (const a of links) {
          const href = a.href;
          const m = href.match(/\/gem\/([^/?#]+)/);
          if (!m) continue;
          const gemId = m[1];
          if (gemId === 'view' || gemId === 'create') continue;
          const text = (a.innerText || '').replace(/\s+/g, ' ').trim();
          if (!seen.has(gemId)) {
            seen.set(gemId, { gemId, name: text || gemId, url: href });
          }
        }
        return Array.from(seen.values());
      });

      return { ok: true, count: gems.length, gems };
    } finally {
      await conn.disconnect();
    }
  }, { engine: resolvedEngine });
}

export async function listThreads({
  remote = false,
  limit = 20,
  headless = true,
  browser = null,
  disableQuic = null,
} = {}) {
  const local = Object.values(loadThreads()).sort((a, b) =>
    (b.updatedAt || '').localeCompare(a.updatedAt || '')
  );

  if (!remote) {
    return { ok: true, localCount: local.length, local };
  }

  const resolvedEngine = getBrowserEngine(browser);
  assertNoBotChallengeCooldown({ engine: resolvedEngine });
  return withBrowserLock(async () => {
    const conn = await connectGeminiBrowser({ headless, engine: resolvedEngine, disableQuic });
    try {
      const { page } = await navigateToGemini(conn.context, GEMINI_HOME, { engine: resolvedEngine });
      await page.waitForSelector('a[href*="/app/"]', { timeout: 6000 }).catch(() => {});

      // Expand sidebar if collapsed
      const menuBtn = await firstVisibleLocator(
        page,
        ['button[aria-label*="Open sidebar" i]', 'button[aria-label*="Main menu" i]', 'button[aria-label*="Expand menu" i]'],
        1500
      );
      const sidebarLinksBefore = await page.locator('a[href*="/app/"]').count();
      if (sidebarLinksBefore === 0 && menuBtn) {
        await menuBtn.click();
        await page.waitForSelector('a[href*="/app/"]', { timeout: 5000 }).catch(() => {});
      }

      const remoteThreads = await page.evaluate((maxItems) => {
        const links = Array.from(document.querySelectorAll('a[href*="/app/"]'));
        const out = [];
        const seen = new Set();
        for (const a of links) {
          const m = a.href.match(/\/app\/([^/?#]+)/);
          if (!m) continue;
          const threadId = m[1];
          if (seen.has(threadId)) continue;
          seen.add(threadId);
          out.push({
            threadId,
            title: (a.innerText || '').replace(/\s+/g, ' ').trim() || '(untitled)',
            url: a.href,
          });
          if (out.length >= maxItems) break;
        }
        return out;
      }, limit);

      return {
        ok: true,
        localCount: local.length,
        local,
        remoteCount: remoteThreads.length,
        remote: remoteThreads,
      };
    } finally {
      await conn.disconnect();
    }
  }, { engine: resolvedEngine });
}
