/*
 * Focus Guard - demo footage recorder (Spec 10).
 *
 * Drives a real Chrome window with the presenter's own logged-in Jira session
 * and records ONE silent .webm per scene. Nothing here is fabricated: every
 * frame comes from the real app. Narration/editing happen later, elsewhere.
 *
 * Usage (from the repo root, after Chrome is fully closed):
 *   node tools/record-demo/record.js
 *
 * Required environment variables (dashboard URLs differ per site/dashboard):
 *   DEMO_DASHBOARD_URL  Focus Guard dashboard on the demo site (one-atlas-icrh.atlassian.net)
 *   TEST_DASHBOARD_URL  Dashboard with the Focus Guard widget on focus-guard-test.atlassian.net
 * Optional:
 *   CHROME_USER_DATA    Chrome profile dir (default: the real profile)
 *   SCENES              Comma list to record only some scenes, e.g. SCENES=3,4
 *
 * SAFETY: this script never types a password or touches a login form. If Jira
 * shows a login page it stops and tells you the profile was not picked up.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------- settings
const DEMO_URL = process.env.DEMO_DASHBOARD_URL;
const TEST_URL = process.env.TEST_DASHBOARD_URL;
const USER_DATA_DIR =
  process.env.CHROME_USER_DATA ||
  'C:\\Users\\LENOVO\\AppData\\Local\\Google\\Chrome\\User Data';

const VIDEO_DIR = path.join(__dirname, 'videos');
const RAW_DIR = path.join(VIDEO_DIR, '_raw'); // Playwright's random-named files land here

// Output is 1920x1080. To get the "125% zoom" look (readable text at small
// sizes) we render a 1536x864 viewport (1920/1.25 x 1080/1.25) and let the
// recorder scale it up to 1920x1080. This zooms iframes too, which
// Ctrl-plus cannot do under automation.
const VIDEO_SIZE = { width: 1920, height: 1080 };
const VIEWPORT = { width: 1536, height: 864 };

const HOLD_MS = 3000; // pause on each shot so the editor can cut cleanly

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ----------------------------------------------------------------- helpers

/** Fail early, with a plain message, if a required env var is missing. */
function requireEnv(name, value) {
  if (!value) {
    console.error(`Missing environment variable ${name}. See the header of record.js.`);
    process.exit(1);
  }
}

/** Smooth, human-speed mouse move so the cursor never "teleports" on video. */
async function moveMouse(page, x, y) {
  await page.mouse.move(x, y, { steps: 40 });
  await sleep(300);
}

/** Slow scroll: many small wheel ticks instead of one jump. */
async function slowScroll(page, totalPx, durationMs = 3500) {
  const ticks = 35;
  for (let i = 0; i < ticks; i++) {
    await page.mouse.wheel(0, totalPx / ticks);
    await sleep(durationMs / ticks);
  }
}

/** Stop if Jira/Atlassian is asking for a login (profile not picked up). */
async function assertLoggedIn(page) {
  const url = page.url();
  if (/id\.atlassian\.com|\/login|\/signin/i.test(url)) {
    throw new Error(
      'Jira shows a login page - the Chrome profile was not picked up. ' +
        'Not touching the login form. Close Chrome fully, or use the profile-copy fallback.'
    );
  }
}

/**
 * Forge gadgets render inside iframes, and Playwright locators do not pierce
 * iframes on their own. Poll every frame on the page until one contains the
 * text, and return that frame.
 */
async function findFrameWithText(page, text, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      try {
        if ((await frame.getByText(text, { exact: false }).count()) > 0) return frame;
      } catch (e) {
        /* frame navigating or detached - just retry */
      }
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for text "${text}" in the dashboard.`);
}

/** Scroll an element inside a frame into view, then hold on it. */
async function showText(frame, text) {
  const el = frame.getByText(text, { exact: false }).first();
  await el.scrollIntoViewIfNeeded();
  await sleep(HOLD_MS);
  return el;
}

/**
 * Open a page, run one scene, then close the page so Playwright finalises
 * exactly one .webm. The file is saved under the scene's final name.
 */
async function recordScene(context, finalName, sceneFn) {
  const page = await context.newPage();
  const video = page.video();
  try {
    await sceneFn(page);
  } finally {
    await page.close(); // flushes the recording
    const target = path.join(VIDEO_DIR, `${finalName}.webm`);
    await video.saveAs(target);
    await video.delete(); // remove the randomly named raw file
    console.log(`Saved ${target}`);
  }
}

/** Open a dashboard and make sure the gadget iframe has rendered. */
async function openDashboard(page, url, readyText) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await assertLoggedIn(page);
  await sleep(2000);
  await assertLoggedIn(page);
  return findFrameWithText(page, readyText);
}

// ------------------------------------------------------------------ scenes

/** Scene 2 - the fragmented week (demo site). */
async function scene2(page) {
  const frame = await openDashboard(page, DEMO_URL, '/100');
  await moveMouse(page, 960, 540);
  await sleep(HOLD_MS + 1000); // hero: score + tiles
  await slowScroll(page, 500);
  await sleep(HOLD_MS + 1000); // daily chart (28 Nov tall red bar vs 29 Nov short green)
  await slowScroll(page, 500);
  await showText(frame, 'quiet days'); // active-days list
  await showText(frame, 'Your work this week spans'); // goals line
}

/** Scene 3 - the Guard acts (test site alert, then demo-site focus blocks). */
async function scene3(page) {
  // Part 1: the alert banner on the test site. Steady shot, no scrolling.
  const testFrame = await openDashboard(page, TEST_URL, 'High fragmentation');
  await showText(testFrame, 'High fragmentation');
  await sleep(HOLD_MS * 2); // clean, steady hold on the banner

  // Part 2: suggested focus blocks on the demo site.
  const demoFrame = await openDashboard(page, DEMO_URL, '/100');
  await showText(demoFrame, '08:00');
  await sleep(HOLD_MS * 2);
}

/** Scene 4 - team view (demo site). Aggregates only, no member names. */
async function scene4(page) {
  const frame = await openDashboard(page, DEMO_URL, '/100');
  await showText(frame, 'Everyone'); // scroll to the Team section
  // Click each tab in turn, holding 3 s on each.
  for (const tab of ['Everyone', 'Team Pulse', 'Team Echo', 'Team Atlas']) {
    const el = frame.getByText(tab, { exact: true }).first();
    await el.scrollIntoViewIfNeeded();
    const box = await el.boundingBox();
    if (box) await moveMouse(page, box.x + box.width / 2, box.y + box.height / 2);
    await el.click();
    await sleep(HOLD_MS);
  }
  // Last-week comparison ("No data for last week yet." is fine).
  await slowScroll(page, 600);
  await sleep(HOLD_MS * 2);
}

const SCENES = [
  { id: '2', name: 'scene-2-fragmented', fn: scene2 },
  { id: '3', name: 'scene-3-guard', fn: scene3 },
  { id: '4', name: 'scene-4-team', fn: scene4 },
];

// -------------------------------------------------------------------- main
(async () => {
  requireEnv('DEMO_DASHBOARD_URL', DEMO_URL);
  requireEnv('TEST_DASHBOARD_URL', TEST_URL);
  fs.mkdirSync(VIDEO_DIR, { recursive: true });

  const wanted = (process.env.SCENES || '2,3,4').split(',').map((s) => s.trim());

  let context;
  try {
    context = await chromium.launchPersistentContext(USER_DATA_DIR, {
      channel: 'chrome',
      headless: false,
      viewport: VIEWPORT,
      recordVideo: { dir: RAW_DIR, size: VIDEO_SIZE },
    });
  } catch (err) {
    console.error(
      'Could not open the Chrome profile. Close Chrome COMPLETELY and retry.\n' +
        'If it still fails, copy "User Data\\Default" (and "Local State") to\n' +
        'tools/record-demo/profile-copy and rerun with CHROME_USER_DATA pointing at the copy.\n' +
        'Never edit or delete anything in the real profile.\n\n' + err.message
    );
    process.exit(1);
  }

  try {
    for (const scene of SCENES) {
      if (!wanted.includes(scene.id)) continue;
      console.log(`Recording ${scene.name} ...`);
      await recordScene(context, scene.name, scene.fn);
    }
    console.log('Done. Convert to mp4 with ffmpeg (see Spec 10) and review each clip.');
  } catch (err) {
    console.error('Recording stopped:', err.message);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
})();
