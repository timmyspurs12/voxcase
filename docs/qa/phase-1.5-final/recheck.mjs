// Focused Chromium re-check of the five Phase 1.5 final-acceptance fixes.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";

const OUT = "/home/user/voxcase/docs/qa/phase-1.5-final";
const BASE = "http://localhost:5173";
const FS = "/tmp/shot/node_modules";
const fontFiles = {
  "manrope.woff2": `${FS}/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2`,
  "newsreader.woff2": `${FS}/@fontsource-variable/newsreader/files/newsreader-latin-opsz-normal.woff2`,
  "newsreader-italic.woff2": `${FS}/@fontsource-variable/newsreader/files/newsreader-latin-opsz-italic.woff2`,
  "jbmono.woff2": `${FS}/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2`,
};
const fontCss = `
@font-face{font-family:"Manrope";font-weight:200 800;font-display:block;src:url(https://fonts.gstatic.com/local/manrope.woff2) format("woff2")}
@font-face{font-family:"Newsreader";font-weight:200 800;font-style:normal;font-display:block;src:url(https://fonts.gstatic.com/local/newsreader.woff2) format("woff2")}
@font-face{font-family:"Newsreader";font-weight:200 800;font-style:italic;font-display:block;src:url(https://fonts.gstatic.com/local/newsreader-italic.woff2) format("woff2")}
@font-face{font-family:"JetBrains Mono";font-weight:100 800;font-display:block;src:url(https://fonts.gstatic.com/local/jbmono.woff2) format("woff2")}`;

const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), args: [...chromium.args, "--font-render-hinting=none"], headless: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function open(url, w = 1440, h = 900) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const u = req.url();
    if (u.startsWith("https://fonts.googleapis.com")) return req.respond({ status: 200, contentType: "text/css", body: fontCss });
    if (u.startsWith("https://fonts.gstatic.com/local/"))
      return req.respond({ status: 200, contentType: "font/woff2", headers: { "access-control-allow-origin": "*" }, body: fs.readFileSync(fontFiles[u.split("/").pop()]) });
    req.continue();
  });
  const errors = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && errors.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(BASE + url, { waitUntil: "networkidle0" });
  await page.evaluate(() => document.fonts.ready);
  await sleep(300);
  return { page, errors };
}
const noRepeat = (t) => {
  const s = t.split(/(?<=[.!?])\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  return new Set(s).size === s.length;
};
const report = {};

// 1. Consumer Status
report.consumerStatus = {};
for (const [id, w] of [["VC-2018", 1440], ["VC-2018", 390], ["VC-2024", 1440], ["VC-2024", 390], ["VC-2041", 1440], ["VC-2043", 1440]]) {
  const { page, errors } = await open(`/status?case=${id}`, w, w === 390 ? 844 : 900);
  const r = await page.evaluate(() => {
    const p = document.querySelector("[data-testid=consumer-status]");
    const sec = (name) => {
      const h = [...p.querySelectorAll("h3")].find((x) => x.textContent === name);
      return h ? h.nextElementSibling.innerText.replace(/\s+/g, " ").trim() : null;
    };
    return {
      title: p.querySelector("h2").textContent,
      steps: [...p.querySelectorAll(".steps li")].map((li) => (li.classList.contains("on") ? "✓ " : "· ") + li.firstChild.textContent),
      askedFor: sec("What we have asked you for"),
      mayAskFor: sec("We may also ask you for"),
      have: sec("What we have"),
      nextStep: p.querySelector("[data-testid=consumer-next-step]").textContent,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  r.nextStepHasNoRepeatedSentence = noRepeat(r.nextStep);
  r.consoleErrors = errors;
  report.consumerStatus[`${id}-${w}`] = r;
  if (["VC-2018", "VC-2024"].includes(id) || id === "VC-2041") await page.screenshot({ path: path.join(OUT, `recheck-consumer-${id}-${w}.png`), fullPage: true });
  await page.close();
}

// 2. Evidence interactions (VC-2046)
{
  const { page, errors } = await open("/cases/VC-2046");
  const statusOf = (label) =>
    page.evaluate((l) => {
      const box = [...document.querySelectorAll(".evidence-item input")].find((i) => i.closest("label").textContent.includes(l));
      return { checked: box.checked, status: document.getElementById(box.getAttribute("aria-describedby")).textContent, note: box.closest("label").innerText.replace(/\s+/g, " ") };
    }, label);
  const click = (label) =>
    page.evaluate((l) => [...document.querySelectorAll(".evidence-item input")].find((i) => i.closest("label").textContent.includes(l)).click(), label);
  const history = () => page.$$eval('main ol[aria-label="Case history"] li', (lis) => lis.slice(0, 3).map((li) => li.innerText.replace(/\s+/g, " ")));
  const meta = () => page.evaluate(() => [...document.querySelectorAll(".meta-grid dt")].find((d) => d.textContent === "Last updated").nextElementSibling.textContent);
  const summary = () => page.$eval(".evidence-summary", (e) => e.innerText.replace(/\s+/g, " "));
  const seq = [];
  seq.push({ step: "initial: Last payment receipt", ...(await statusOf("Last payment receipt")), summary: await summary(), lastUpdated: await meta() });
  await click("Last payment receipt"); await sleep(150);
  seq.push({ step: "after marking received", ...(await statusOf("Last payment receipt")), summary: await summary() });
  await page.screenshot({ path: path.join(OUT, "recheck-evidence-received-1440.png") });
  await click("Last payment receipt"); await sleep(150);
  seq.push({ step: "after un-marking", ...(await statusOf("Last payment receipt")), summary: await summary() });
  seq.push({ step: "initial: Previous bills for comparison", ...(await statusOf("Previous bills for comparison")) });
  await click("Previous bills for comparison"); await sleep(150);
  await click("Previous bills for comparison"); await sleep(150);
  seq.push({ step: "missing item after mark + un-mark", ...(await statusOf("Previous bills for comparison")) });
  report.evidence = { sequence: seq, historyTop3: await history(), lastUpdatedAfter: await meta(), consoleErrors: errors };
  await page.evaluate(() => document.querySelector("#evidence, .case-section:nth-child(3)")?.scrollIntoView());
  await page.screenshot({ path: path.join(OUT, "recheck-evidence-history-1440.png"), fullPage: true });
  await page.close();
}

// 3. Voice messaging
{
  const { page, errors } = await open("/voice");
  const r = { subtitle: await page.$eval("main .page-header .sub", (e) => e.textContent) };
  const click = (t) => page.evaluate((x) => [...document.querySelectorAll("main button")].find((b) => b.textContent.includes(x) && !b.disabled).click(), t);
  await click("Start call"); await sleep(1600);
  await click("Drop connection"); await sleep(200);
  r.reconnectingDescription = await page.$eval(".voice-desc", (e) => e.textContent);
  await sleep(2400);
  await click("End call"); await sleep(200);
  await page.evaluate(() => [...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.includes("End call")).click());
  await sleep(250);
  r.completedDescription = await page.$eval(".voice-desc", (e) => e.textContent);
  r.completionNote = await page.evaluate(() => [...document.querySelectorAll(".interrupt-note")].map((e) => e.textContent).at(-1));
  r.toast = await page.evaluate(() => document.querySelector(".toast")?.textContent ?? null);
  const bodyText = await page.evaluate(() => document.body.innerText);
  r.containsSaved = /\bsaved\b/i.test(bodyText);
  r.containsNothingIsRecorded = /nothing is recorded/i.test(bodyText);
  r.containsTwilio = /twilio/i.test(bodyText);
  r.consoleErrors = errors;
  report.voice = r;
  await page.screenshot({ path: path.join(OUT, "recheck-voice-completed-1440.png") });
  await page.close();
}

// 4. Rivers record
{
  const { page } = await open("/regulatory");
  report.rivers = { regulatoryRow: await page.evaluate(() => [...document.querySelectorAll(".data-table tbody tr")].find((tr) => tr.querySelector("th").textContent === "Rivers").innerText.replace(/\s+/g, " ")) };
  await page.close();
  const d = await open("/cases/VC-2024");
  report.rivers.caseDetail = await d.page.evaluate(() => [...document.querySelectorAll("main p")].find((p) => p.textContent.includes("Last checked"))?.textContent);
  await d.page.close();
}

// 5. Search accessibility (accessibility tree + behaviour)
{
  const { page, errors } = await open("/cases");
  const snap = await page.accessibility.snapshot({ interestingOnly: true });
  const found = [];
  (function walk(n) {
    if (!n) return;
    if (n.role === "searchbox" || n.role === "search") found.push(`${n.role}: "${n.name}"`);
    (n.children || []).forEach(walk);
  })(snap);
  const r = { accessibilityTree: found };
  await page.type('input[aria-label="Filter this list by reference, place or customer ID"]', "Ikeja");
  await sleep(200);
  r.localFilterIkeja = await page.$eval(".result-count", (e) => e.textContent);
  await page.click('input[aria-label="Filter this list by reference, place or customer ID"]', { clickCount: 3 });
  await page.keyboard.press("Backspace");
  await page.type('input[aria-label="Search all cases"]', "VC-2044");
  await page.keyboard.press("Enter");
  await sleep(300);
  r.globalSearchUrl = page.url().replace(BASE, "");
  r.globalSearchResult = await page.$eval(".result-count", (e) => e.textContent);
  r.localFieldValueAfterGlobal = await page.$eval('input[aria-label="Filter this list by reference, place or customer ID"]', (e) => e.value);
  r.consoleErrors = errors;
  report.search = r;
  await page.screenshot({ path: path.join(OUT, "recheck-search-1440.png") });
  await page.close();
}

// 6. Keyboard: 32 consecutive Tab stops on /cases (manual-inspection equivalent, saved)
{
  const { page } = await open("/cases");
  const stops = [];
  for (let i = 0; i < 32; i++) {
    await page.keyboard.press("Tab");
    stops.push(
      await page.evaluate(() => {
        const a = document.activeElement;
        const cs = getComputedStyle(a);
        const wrap = a.closest(".search-field");
        const ws = wrap ? getComputedStyle(wrap) : null;
        const ring = cs.outlineStyle !== "none" ? `own ${cs.outlineStyle} ${cs.outlineWidth}` : ws && ws.outlineStyle !== "none" ? `wrapper ${ws.outlineStyle} ${ws.outlineWidth}` : "NONE";
        return { tag: a.tagName.toLowerCase(), name: (a.getAttribute("aria-label") || a.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40), focusRing: ring };
      }),
    );
  }
  report.keyboard32 = { stops, stopsWithoutVisibleRing: stops.filter((s) => s.focusRing === "NONE").length };
  await page.close();
}

fs.writeFileSync(path.join(OUT, "recheck.json"), JSON.stringify(report, null, 2));
await browser.close();
console.log(JSON.stringify(report, null, 1));
