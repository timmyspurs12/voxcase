import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";

const OUT = "/home/user/voxcase/docs/qa/phase-1.5-final";
fs.mkdirSync(OUT, { recursive: true });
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

const ONLY = process.argv[2]; // optional filter
const WIDTHS = [
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
];
const PAGES = [
  ["overview", "/"],
  ["cases", "/cases"],
  ["case-detail", "/cases/VC-2044"],
  ["voice", "/voice"],
  ["regulatory", "/regulatory"],
  ["documents", "/documents?case=VC-2043"],
  ["consumer", "/status"],
  ["settings", "/settings"],
];

const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  args: [...chromium.args, "--font-render-hinting=none"],
  headless: true,
});

async function newPage(w, h) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const u = req.url();
    if (u.startsWith("https://fonts.googleapis.com")) return req.respond({ status: 200, contentType: "text/css", body: fontCss });
    if (u.startsWith("https://fonts.gstatic.com/local/")) {
      const f = fontFiles[u.split("/").pop()];
      return req.respond({ status: 200, contentType: "font/woff2", headers: { "access-control-allow-origin": "*" }, body: fs.readFileSync(f) });
    }
    req.continue();
  });
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return { page, errors };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(url, w, h) {
  const p = await newPage(w, h);
  await p.page.goto(BASE + url, { waitUntil: "networkidle0" });
  await p.page.evaluate(() => document.fonts.ready);
  await sleep(url === "/" ? 900 : 300);
  return p;
}

const audit = () => {
  const vw = document.documentElement.clientWidth;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") return false;
    if (el.closest("dialog:not([open])")) return false;
    return true;
  };
  const out = { vw, docScrollWidth: document.documentElement.scrollWidth };
  out.horizontalOverflow = out.docScrollWidth > vw;
  // Elements extending beyond the viewport (outside an intentional scroll container)
  const beyond = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 || r.left < -1) {
      if (getComputedStyle(el).position === "fixed") continue;
      if (el.closest(".wave")) continue;
      beyond.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} [${Math.round(r.left)}→${Math.round(r.right)}]`);
    }
  }
  out.beyondViewport = [...new Set(beyond)].slice(0, 15);
  // Any horizontally scrollable containers (unannounced sideways scroll)
  const scrollers = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    if ((cs.overflowX === "auto" || cs.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 1)
      scrollers.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} ${el.scrollWidth}/${el.clientWidth}`);
  }
  out.sidewaysScrollers = scrollers;
  // Clipped text
  const clipped = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el) || !el.textContent.trim()) continue;
    const cs = getComputedStyle(el);
    if ((cs.overflowX === "hidden" || cs.textOverflow === "ellipsis") && el.scrollWidth > el.clientWidth + 1 && el.children.length <= 2 && !el.closest(".wave") && !el.classList.contains("sr"))
      clipped.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")}: "${el.textContent.trim().slice(0, 50)}"`);
  }
  out.clippedText = clipped;
  // Small tap targets
  const small = [];
  for (const el of document.querySelectorAll("button, a, input, select, [role=button]")) {
    if (!visible(el) || el.classList.contains("skip-link")) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 24 || r.width < 24) small.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  out.smallTargets = [...new Set(small)];
  // Type usage
  const fams = {}, sizes = {};
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el)) continue;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const cs = getComputedStyle(el);
    const f = cs.fontFamily.split(",")[0].replace(/"/g, "");
    fams[f] = (fams[f] || 0) + 1;
    sizes[cs.fontSize] = (sizes[cs.fontSize] || 0) + 1;
  }
  out.fontFamilies = fams;
  out.fontSizes = Object.fromEntries(Object.entries(sizes).sort((a, b) => parseFloat(a[0]) - parseFloat(b[0])));
  const h1 = document.querySelector("main h1");
  out.h1 = h1 ? { text: h1.textContent.trim().slice(0, 60), family: getComputedStyle(h1).fontFamily.split(",")[0], size: getComputedStyle(h1).fontSize } : null;
  out.h1Count = document.querySelectorAll("main h1").length;
  out.breadcrumbCount = document.querySelectorAll("nav.breadcrumb").length;
  // Contrast (text on its effective background)
  const parse = (c) => {
    const m = c.match(/[\d.]+/g);
    return m ? m.map(Number) : null;
  };
  const lum = ([r, g, b]) => {
    const a = [r, g, b].map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  };
  const bgOf = (el) => {
    while (el) {
      const c = parse(getComputedStyle(el).backgroundColor);
      if (c && (c.length < 4 || c[3] > 0.5)) return c;
      el = el.parentElement;
    }
    return [255, 255, 255];
  };
  const low = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!visible(el)) continue;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (el.closest("button:disabled, del")) continue; // disabled controls & struck-through text are exempt (WCAG 1.4.3)
    const cs = getComputedStyle(el);
    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = bgOf(el);
    let alpha = fg.length === 4 ? fg[3] : 1;
    const mixed = fg.slice(0, 3).map((v, i) => v * alpha + bg[i] * (1 - alpha));
    const L1 = lum(mixed), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    if (ratio < need) low.push(`${ratio.toFixed(2)}:1 (need ${need}) ${size}px ${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${el.textContent.trim().slice(0, 40)}"`);
  }
  out.lowContrast = [...new Set(low)];
  // Case list mode
  const table = document.querySelector(".case-table");
  if (table) {
    const thead = table.querySelector("thead");
    out.caseListMode = thead && getComputedStyle(thead).display !== "none" ? "table" : "cards";
    const rows = [...table.querySelectorAll("tbody tr")];
    out.caseRowsVisible = rows.length;
    out.caseRowsWithNextAction = rows.filter((r) => {
      const n = r.querySelector(".cell-next");
      return n && visible(n) && n.textContent.trim();
    }).length;
    out.caseRowsWithActions = rows.filter((r) => {
      const b = r.querySelector(".cell-actions button");
      return b && visible(b);
    }).length;
  }
  out.mobileNavVisible = (() => {
    const m = document.querySelector(".mobile-nav");
    return m ? getComputedStyle(m).display !== "none" : false;
  })();
  out.sidebarVisible = (() => {
    const s = document.querySelector(".sidebar");
    return s ? getComputedStyle(s).display !== "none" : false;
  })();
  return out;
};

const report = { pages: {}, flows: {} };

// ---- 1. Every page at every width ----
for (const [w, h] of WIDTHS) {
  for (const [name, url] of PAGES) {
    const id = `${name}-${w}`;
    if (ONLY && !id.includes(ONLY)) continue;
    const core = ["overview", "cases", "case-detail", "voice", "regulatory"].includes(name);
    if (!core && w !== 1440 && w !== 390) continue;
    const { page, errors } = await open(url, w, h);
    await page.screenshot({ path: path.join(OUT, `${id}.png`), fullPage: true });
    report.pages[id] = { ...(await page.evaluate(audit)), consoleErrors: errors };
    await page.close();
    console.log("page", id);
  }
}

// ---- 2. Mobile navigation drawer at 390 ----
if (!ONLY || ONLY === "flows") {
  const { page, errors } = await open("/cases/VC-2041", 390, 844);
  const f = {};
  f.barText = await page.$eval(".mobile-bar", (e) => e.innerText.replace(/\s+/g, " "));
  await page.focus(".mobile-bar .menu-button");
  await page.keyboard.press("Enter");
  await sleep(300);
  f.openAfterEnter = await page.$eval("#mobile-nav-drawer", (d) => d.open);
  f.focusedInDrawer = await page.evaluate(() => document.activeElement?.textContent?.trim());
  f.drawerLinks = await page.$$eval("#mobile-nav-drawer .nav-list a", (as) =>
    as.map((a) => ({ text: a.innerText.replace(/\s+/g, " "), current: a.getAttribute("aria-current"), clipped: a.scrollWidth > a.clientWidth + 1, h: Math.round(a.getBoundingClientRect().height) })),
  );
  f.drawerWidth = await page.$eval("#mobile-nav-drawer", (d) => Math.round(d.getBoundingClientRect().width));
  await page.screenshot({ path: path.join(OUT, "flow-mobile-drawer-open-390.png") });
  // Tab cycling stays inside the modal
  for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
  f.focusStillInDrawer = await page.evaluate(() => !!document.activeElement?.closest("#mobile-nav-drawer"));
  await page.keyboard.press("Escape");
  await sleep(250);
  f.openAfterEscape = await page.$eval("#mobile-nav-drawer", (d) => d.open);
  f.focusAfterEscape = await page.evaluate(() => document.activeElement?.className);
  // Navigate via drawer
  await page.click(".mobile-bar .menu-button");
  await sleep(250);
  const links = await page.$$("#mobile-nav-drawer .nav-list a");
  for (const l of links) {
    const t = await l.evaluate((e) => e.textContent);
    if (t.includes("Regulatory")) {
      await l.click();
      break;
    }
  }
  await sleep(400);
  f.urlAfterNav = page.url().replace(BASE, "");
  f.openAfterNav = await page.$eval("#mobile-nav-drawer", (d) => d.open);
  f.barTextAfterNav = await page.$eval(".mobile-bar", (e) => e.innerText.replace(/\s+/g, " "));
  f.focusAfterNav = await page.evaluate(() => document.activeElement?.tagName);
  // Backdrop click closes
  await page.click(".mobile-bar .menu-button");
  await sleep(250);
  await page.mouse.click(380, 400);
  await sleep(250);
  f.openAfterBackdrop = await page.$eval("#mobile-nav-drawer", (d) => d.open);
  f.consoleErrors = errors;
  report.flows.mobileNav = f;
  await page.close();
  console.log("flow mobile nav");
}

// ---- 3. Voice states ----
if (!ONLY || ONLY === "flows") {
  for (const [w, h] of [
    [1440, 900],
    [390, 844],
  ]) {
    const { page, errors } = await open("/voice", w, h);
    const states = [];
    const clickText = async (text) => {
      const ok = await page.evaluate((t) => {
        const b = [...document.querySelectorAll("main button")].find((x) => x.textContent.trim().includes(t) && !x.disabled);
        if (b) b.click();
        return !!b;
      }, text);
      if (!ok) throw new Error(`button not available: ${text}`);
    };
    const snap = async (label) => {
      const s = await page.evaluate(() => {
        const btn = (t) => [...document.querySelectorAll("main .call-controls button")].find((x) => x.textContent.includes(t));
        const style = (b) => (b ? { disabled: b.disabled, bg: getComputedStyle(b).backgroundColor, border: getComputedStyle(b).borderStyle, color: getComputedStyle(b).color } : null);
        return {
          title: document.querySelector(".voice-title")?.textContent,
          step: document.querySelector(".step-current")?.textContent?.trim() ?? null,
          exception: document.querySelector(".voice-exception")?.textContent?.trim() ?? null,
          timer: document.querySelector(".voice-timer")?.textContent ?? null,
          transcriptShown: !!document.querySelector(".transcript"),
          start: style([...document.querySelectorAll("main .call-controls button")].find((x) => /Start|Try again/.test(x.textContent))),
          mute: style(btn("Mute") || btn("Unmute")),
          end: style(btn("End call")),
        };
      });
      states.push({ label, ...s });
      if (w === 1440 || ["idle", "listening", "failed", "completed"].includes(label))
        await page.screenshot({ path: path.join(OUT, `voice-${label}-${w}.png`), fullPage: w === 390 && label === "idle" });
    };
    await snap("idle");
    await clickText("Start call");
    await sleep(150);
    await snap("connecting");
    await sleep(1500);
    await snap("listening");
    await clickText("Agent checks details");
    await sleep(150);
    await snap("processing");
    await sleep(1900);
    await snap("speaking");
    await clickText("Caller interrupts");
    await sleep(150);
    await snap("interrupted");
    await sleep(1300);
    await clickText("Drop connection");
    await sleep(150);
    await snap("reconnecting");
    await sleep(2300);
    await clickText("End call");
    await sleep(200);
    await page.evaluate(() => [...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.includes("End call"))?.click());
    await sleep(250);
    await snap("completed");
    await clickText("Start new call");
    await sleep(150);
    await clickText("Fail the call");
    await sleep(150);
    await snap("failed");
    report.flows[`voice-${w}`] = { states, consoleErrors: errors };
    await page.close();
    console.log("flow voice", w);
  }
}

// ---- 4. Status update flow ----
if (!ONLY || ONLY === "flows") {
  const { page, errors } = await open("/cases/VC-2046", 1440, 900);
  const f = {};
  f.before = await page.$eval("main .page-title-aside", (e) => e.textContent.trim());
  await page.evaluate(() => [...document.querySelectorAll("main button")].find((b) => b.textContent.trim() === "Mark ready for review").click());
  await sleep(250);
  await page.screenshot({ path: path.join(OUT, "flow-status-confirm-1440.png") });
  await page.evaluate(() => [...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Mark ready").click());
  await sleep(400);
  f.after = await page.$eval("main .page-title-aside", (e) => e.textContent.trim());
  f.toast = await page.evaluate(() => document.querySelector(".toast")?.textContent ?? null);
  f.historyFirst = await page.$eval('main ol[aria-label="Case history"] li', (e) => e.innerText.replace(/\s+/g, " "));
  f.markReadyButtonStillShown = await page.evaluate(() => [...document.querySelectorAll("main button")].some((b) => b.textContent.trim() === "Mark ready for review"));
  // In-app navigation keeps the state (client-side routing)
  await page.evaluate(() => [...document.querySelectorAll(".sidebar a")].find((a) => a.textContent.includes("Cases")).click());
  await sleep(400);
  f.listRow = await page.evaluate(() => {
    const link = [...document.querySelectorAll("main .case-link")].find((a) => a.textContent === "VC-2046");
    const tr = link?.closest("tr");
    return tr ? tr.innerText.replace(/\s+/g, " ") : null;
  });
  await page.screenshot({ path: path.join(OUT, "flow-status-updated-cases-1440.png") });
  f.consoleErrors = errors;
  report.flows.statusUpdate = f;
  await page.close();
  console.log("flow status");
}

// ---- 5. Different cases render; filters on mobile ----
if (!ONLY || ONLY === "flows") {
  const f = {};
  for (const id of ["VC-2046", "VC-2044", "VC-2043", "VC-2041", "VC-2018", "VC-9999"]) {
    const { page, errors } = await open(`/cases/${id}`, 1440, 900);
    f[id] = await page.evaluate(() => ({
      h1: document.querySelector("main h1")?.textContent,
      sections: [...document.querySelectorAll("main .case-section h2")].map((h) => h.textContent),
      breadcrumb: document.querySelector("nav.breadcrumb")?.innerText.replace(/\s+/g, " "),
    }));
    f[id].consoleErrors = errors;
    if (id === "VC-9999") await page.screenshot({ path: path.join(OUT, "case-not-found-1440.png") });
    await page.close();
  }
  report.flows.caseDetails = f;

  const { page } = await open("/cases", 390, 844);
  await page.evaluate(() => [...document.querySelectorAll('[aria-label="Filter by status"] button')].find((b) => b.textContent.includes("Awaiting")).click());
  await sleep(200);
  report.flows.mobileFilter = await page.evaluate(() => ({
    result: document.querySelector(".result-count")?.textContent,
    rows: document.querySelectorAll(".case-table tbody tr").length,
  }));
  await page.screenshot({ path: path.join(OUT, "flow-cases-filtered-390.png"), fullPage: true });
  await page.close();

  // Keyboard focus visibility on Cases
  const k = await open("/cases", 1440, 900);
  const focusSamples = [];
  for (let i = 0; i < 14; i++) {
    await k.page.keyboard.press("Tab");
    focusSamples.push(
      await k.page.evaluate(() => {
        const a = document.activeElement;
        const cs = getComputedStyle(a);
        return `${a.tagName.toLowerCase()} "${(a.getAttribute("aria-label") || a.textContent || "").trim().slice(0, 28)}" outline=${cs.outlineStyle}/${cs.outlineWidth}`;
      }),
    );
  }
  report.flows.keyboardFocus = focusSamples;
  await k.page.screenshot({ path: path.join(OUT, "flow-keyboard-focus-1440.png") });
  await k.page.close();
  console.log("flow cases");
}

fs.writeFileSync(path.join(OUT, "audit.json"), JSON.stringify(report, null, 2));
await browser.close();
console.log("done");
