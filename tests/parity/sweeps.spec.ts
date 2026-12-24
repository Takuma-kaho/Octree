import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { disposeSharedPrototype, launchAppSide, launchPrototypeSide, settleFrame } from "./harness";
import { KNOWN_SWEEP_ISSUES, type KnownSweepIssue } from "./known-differences";
import { enterCleanInbox } from "./scenes";

const SWEEP_WIDTHS = [700, 800, 900, 1024, 1280] as const;
const SWEEP_LANGS = ["ja", "en", "zh-Hans", "zh-Hant", "ko", "es", "pt", "fr", "de"] as const;
const CJK_LANGS = new Set<string>(["ja", "zh-Hans", "zh-Hant", "ko"]);

// 訳さなくてよい固有名詞・技術語・単位・モデル名など（言語見回りの誤検知を避ける）
const ALLOWED_ENGLISH_TERMS = new Set([
  "Octree",
  "Inbox",
  "Claude",
  "Claude Code",
  "Codex",
  "OpenCode",
  "Opus 5.5",
  "Sonnet 5.5",
  "Haiku 5.5",
  "Claude Opus 5.5",
  "Claude Sonnet 5.5",
  "Claude Haiku 5.5",
  "GPT-5.5",
  "GPT-5-Codex",
  "GPT-5-Codex mini",
  "Gmail",
  "Slack",
  "GitHub",
  "Google Calendar",
  "Notion",
  "Linear",
  "Discord",
  "Cursor",
  "Claude Desktop",
  "Claude Code (Terminal)",
  "Claude Max",
  "ChatGPT Plus",
  "MCP",
  "URL",
  "API",
  "FYI",
  "OK",
  "PR",
  "CI",
  "DMs",
  "DM",
  "Mac",
  "iPhone",
  "iPad",
  "Vite",
  "MIT",
  "MIT License",
  "CC0 1.0",
  "Logos",
  "Simple Icons",
  "figma",
  "my-tools",
  "playwright",
  "sentry",
  "kenji-o",
  "hiro_dev",
  "X",
  "ID",
  "AI",
  "MB",
  "Git",
  "Git URL",
  "npm",
  "sharp",
  "Version 0.1.0",
  "Auto",
  "Default",
  "Medium",
  "High",
  "Low",
  "Max",
  "XHigh",
  "Standard",
  "Fast",
  "Page",
  "Prompt",
  "Design",
  "Prototype",
  "Issues",
  "Labels",
  "Private",
  "Enter",
  "esc",
  "· Claude Max",
  "Claude Code, Codex",
  "· In Claude Code",
  "· In Claude Code, Codex"
]);

type SweepFinding = {
  scope: string;
  detail: string;
};

function isKnownIssue(sweep: KnownSweepIssue["sweep"], finding: SweepFinding): boolean {
  // 名前は表示の言語で変わるので、場所と部品で見分ける
  const part = (detail: string): string => detail.split(" label=")[0] ?? detail;
  return KNOWN_SWEEP_ISSUES.some(
    (k) => k.sweep === sweep && k.scope === finding.scope && part(k.detail) === part(finding.detail)
  );
}

async function setContentWidth(electron: ElectronApplication, page: Page, width: number): Promise<void> {
  await electron.evaluate(({ BrowserWindow }, w) => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) win.setContentSize(w, 800);
  }, width);
  await settleFrame(page);
}

// 1画面の横はみ出し・切れ・不自然な折り返しを調べる
async function inspectLayoutAtWidth(page: Page, width: number, screenName: string): Promise<SweepFinding[]> {
  await settleFrame(page);
  return page.evaluate(
    ({ w, screen }) => {
      const findings: Array<{ scope: string; detail: string }> = [];
      const seen = new Set<string>();
      const push = (detail: string): void => {
        const key = `${screen}|${detail}`;
        if (seen.has(key)) return;
        seen.add(key);
        findings.push({ scope: `${w}px:${screen}`, detail });
      };

      const vw = window.innerWidth;
      const vh = window.innerHeight;

      if (document.documentElement.scrollWidth > vw + 1) {
        push(`ルート横はみ出し: scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${vw}`);
      }

      const isVisible = (el: Element): boolean => {
        if (el.closest(".traffic, [hidden]")) return false;
        const st = getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1;
      };

      const labelOf = (el: Element): string => {
        const id = el.id ? `#${el.id}` : "";
        const cls = [...el.classList].slice(0, 2).join(".");
        const txt = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32);
        return `${el.tagName.toLowerCase()}${id}${cls ? `.${cls}` : ""}${txt ? `("${txt}")` : ""}`;
      };

      // ポップオーバー・メニュー・ダイアログが画面外にはみ出していないか
      for (const el of document.querySelectorAll(
        ".ak-menu, .ak-pop, .ak-tray, .st-modal, .st-dlg, .search-box, .keys .box, .pe"
      )) {
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) {
          push(
            `浮動UIが画面外: ${labelOf(el)} rect=(${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}) vw=${vw} vh=${vh}`
          );
        }
      }

      // 1行で収まるべきタブ・ボタン・メニュー項目が2行に折り返したり切れたりしていないか
      const singleLineSelector = [
        ".ibx-tab",
        ".ibx-chip",
        ".chrome-action",
        ".nt-opt",
        ".nt-tag",
        ".itm-pri",
        ".snd-chip",
        ".tr-go",
        ".tr-skipall",
        ".tr-back",
        ".st-btn",
        ".st-nv",
        ".ak-mi",
        ".pane-pagemenu button"
      ].join(", ");

      for (const el of document.querySelectorAll(singleLineSelector)) {
        if (!isVisible(el)) continue;
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();

        // 画面の左右からはみ出していないか（スクロール枠内の要素は枠との比較にする）
        const clipParent = el.closest(
          ".ibx-chips, .st-navlist, .st-scroll, .st-md-list, .st-md-detail, .itm-scroll, .nt-scroll"
        );
        if (!clipParent && (r.left < -1 || r.right > vw + 1)) {
          push(`ボタンが画面外: ${labelOf(el)} right=${Math.round(r.right)} > vw=${vw}`);
        }

        // テキストが要素幅からはみ出して切れていないか（ellipsis 指定は除く）
        const textTarget = el.matches(".ak-mi") ? (el.querySelector(".tx") ?? el) : el;
        const tst = getComputedStyle(textTarget);
        const isEllipsis = tst.textOverflow === "ellipsis";
        if (
          !isEllipsis &&
          textTarget.scrollWidth > textTarget.clientWidth + 2 &&
          textTarget.clientWidth > 0
        ) {
          push(
            `文字切れ: ${labelOf(el)} scrollWidth=${textTarget.scrollWidth} > clientWidth=${textTarget.clientWidth}`
          );
        }

        // 主ラベル（small 説明文を除く）が2行以上に折り返していないか
        if (el.matches(".st-nv") && el.closest(".st-modal.is-compact:not(.is-navopen)")) continue;
        const primaryNode = [...textTarget.childNodes].find(
          (n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").trim().length > 0
        );
        if (primaryNode) {
          const range = document.createRange();
          range.selectNodeContents(primaryNode);
          const rects = [...range.getClientRects()].filter((cr) => cr.width > 0.5 && cr.height > 0.5);
          // 異なる y 行が2行以上あれば折り返し
          const distinctLines = new Set(rects.map((cr) => Math.round(cr.top / 4)));
          if (distinctLines.size > 1) {
            push(`1行ラベルが折り返し (${distinctLines.size}行): ${labelOf(el)}`);
          }
        }
        // スタイル上で高すぎる単一行ボタン（48px超、.ak-mi は説明付きなので除外）
        if (!el.matches(".ak-mi") && st.whiteSpace !== "normal" && r.height > 48) {
          push(`ボタン高さ過大 (${Math.round(r.height)}px): ${labelOf(el)}`);
        }
      }

      return findings;
    },
    { w: width, screen: screenName }
  );
}

// 画面を巡って幅の見回りを実行する
async function runWidthSweep(electron: ElectronApplication, page: Page): Promise<SweepFinding[]> {
  const all: SweepFinding[] = [];

  // 初回画面（tour / welcome）
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "tour")));
  }
  await page.locator(".tr-skipall").click();
  await page.locator("#welcome:not([hidden])").waitFor({ state: "visible" });
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "welcome")));
  }

  // Inbox 以降
  await setContentWidth(electron, page, 1280);
  await page.locator("[data-wl-go]").click();
  await page.locator(".ibx-row").first().waitFor({ state: "visible" });
  const tipDismiss = page.locator("[data-tip-x]");
  if ((await tipDismiss.count()) > 0) await tipDismiss.click();

  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "inbox")));
  }

  // Item D01（成果物＋相談）
  await setContentWidth(electron, page, 1280);
  await page.locator('.ibx-row[data-id="itm_D01"]').click();
  await page.locator('#item [data-pane="0"]').click();
  await page.keyboard.press("a");
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "item-D01-pane-ask")));
  }

  // Item D04（下書き＋送信レベル）
  await setContentWidth(electron, page, 1280);
  await page.locator("#navBack").click();
  await page.locator('.ibx-row[data-id="itm_D04"]').click();
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "item-D04")));
  }

  // New thread
  await setContentWidth(electron, page, 1280);
  await page.locator("#navBack").click();
  await page.locator("#newThreadTop").click();
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "new-thread")));
  }

  // Thread P01
  await setContentWidth(electron, page, 1280);
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="progress"]').click();
  await page.locator('.ibx-row[data-id="itm_P01"]').click();
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "thread-P01")));
  }

  // Settings（General・Providers・Apps）
  await setContentWidth(electron, page, 1280);
  await page.locator('[data-nav="settings"]').click();
  await page.locator("#settings .st-modal").waitFor({ state: "visible" });
  for (const pg of ["general", "providers", "apps"] as const) {
    await setContentWidth(electron, page, 1280);
    await page.locator(`.st-toc [data-st-page="${pg}"]`).click();
    for (const w of SWEEP_WIDTHS) {
      await setContentWidth(electron, page, w);
      all.push(...(await inspectLayoutAtWidth(page, w, `settings-${pg}`)));
    }
  }
  await setContentWidth(electron, page, 1280);
  await page.locator("[data-st-close]").click();
  await page.locator("#settings").waitFor({ state: "hidden" });

  // Search
  await page.locator("#searchOpen").click();
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "search")));
  }
  await page.keyboard.press("Escape");

  // Keyboard shortcuts
  await page.locator("#keysOpen").click();
  for (const w of SWEEP_WIDTHS) {
    await setContentWidth(electron, page, w);
    all.push(...(await inspectLayoutAtWidth(page, w, "keys")));
  }

  return all;
}

// 開いているメニュー内の項目が1行で切れずに収まっているか調べる
async function inspectOpenMenus(page: Page, lang: string, menuName: string): Promise<SweepFinding[]> {
  await settleFrame(page);
  return page.evaluate(
    ({ l, name }) => {
      const findings: Array<{ scope: string; detail: string }> = [];
      const vw = window.innerWidth;
      const items = document.querySelectorAll(
        ".ak-menu .ak-mi, .pane-pagemenu button, .pe-ctx .ak-mi, .ak-pop .ak-rrow"
      );
      for (const item of items) {
        const st = getComputedStyle(item);
        if (st.display === "none" || st.visibility === "hidden") continue;
        const r = item.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) continue;

        const tx = item.querySelector(".tx") ?? item;
        const primary = [...tx.childNodes].find(
          (n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").trim().length > 0
        );
        const label = (primary?.nodeValue ?? tx.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!label) continue;

        // 1行で収まるか
        if (primary) {
          const range = document.createRange();
          range.selectNodeContents(primary);
          const rects = [...range.getClientRects()].filter((cr) => cr.width > 0.5 && cr.height > 0.5);
          const lines = new Set(rects.map((cr) => Math.round(cr.top / 4)));
          if (lines.size > 1) {
            findings.push({
              scope: `${l}:${name}`,
              detail: `メニュー名が複数行 (${lines.size}行): "${label}"`
            });
          }
        }

        // 途中で切れていないか
        if (tx.scrollWidth > tx.clientWidth + 2) {
          findings.push({
            scope: `${l}:${name}`,
            detail: `メニュー名が途中で切れ: "${label}" (${tx.scrollWidth}px > ${tx.clientWidth}px)`
          });
        }

        // 画面からはみ出ていないか
        if (r.left < -1 || r.right > vw + 1) {
          findings.push({ scope: `${l}:${name}`, detail: `メニュー項目が画面外: "${label}"` });
        }
      }
      return findings;
    },
    { l: lang, name: menuName }
  );
}

// 現在の画面から、UI の可視テキストと、読み上げ・乗せたとき・空のときに出る名前を採取する（デモデータ・固有名詞枠は除外）
async function collectVisibleUiTexts(page: Page): Promise<string[]> {
  await settleFrame(page);
  return page.evaluate(() => {
    const SKIP = [
      "textarea",
      "input",
      "[contenteditable='true']",
      "[contenteditable='']",
      "script",
      "style",
      "svg",
      "kbd",
      "code",
      "pre",
      ".st-mono",
      ".st-mask",
      "[translate='no']",
      ".traffic",
      // デモデータの本文・題・アカウント名など（仕様上訳さない）
      ".ibx-title",
      ".ibx-name",
      ".ibx-ai",
      ".itm-title",
      ".itm-p",
      ".itm-q",
      ".itm-file",
      ".itm-code",
      ".itm-tbl",
      ".nt-title",
      ".nt-p",
      ".nt-you p",
      ".nt-sg",
      ".side-name",
      ".sr-t",
      ".sr-d",
      ".st-news"
    ].join(", ");

    const out: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node: Node | null = walker.nextNode();
    while (node) {
      const text = node.nodeValue?.replace(/\s+/g, " ").trim() ?? "";
      const p = node.parentElement;
      if (text && p && !p.closest(SKIP) && !p.closest("[hidden]")) {
        const st = getComputedStyle(p);
        const r = p.getBoundingClientRect();
        if (
          st.display !== "none" &&
          st.visibility !== "hidden" &&
          Number(st.opacity) > 0 &&
          r.width > 0.5 &&
          r.height > 0.5
        ) {
          out.push(text);
        }
      }
      node = walker.nextNode();
    }
    for (const attr of ["title", "aria-label", "placeholder"])
      for (const el of document.querySelectorAll(`[${attr}]`)) {
        const text = el.getAttribute(attr)?.trim();
        if (text && el.checkVisibility() && !el.closest(".traffic, [translate='no']")) out.push(text);
      }
    return out;
  });
}

function isLikelyUntranslated(text: string, lang: string, englishSet: ReadonlySet<string>): boolean {
  if (lang === "en") return false;
  if (!englishSet.has(text)) return false;
  if (ALLOWED_ENGLISH_TERMS.has(text)) return false;
  // 日本語を含む文はデモデータ（人やエージェントが書いた文）なので翻訳対象外
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(text)) return false;
  // 数字・時刻・記号だけ・2文字以下は対象外
  if (!/[A-Za-z]{3,}/.test(text)) return false;
  // バージョン番号・URL・パス・メールアドレス・時刻表現
  if (/^(v?\d+(\.\d+)*|https?:\/\/|~\/|\S+@\S+|\d+[mhd]\b|\d+\s*MB\b|\d+\s*\/\s*\d+)/i.test(text))
    return false;
  // ファイルの場所（差分の見出し、コメントの場所）
  if (/^[\w./-]+\/[\w.-]+\.\w+(:\d+)?$/.test(text)) return false;
  // CJK 言語では英語のまま残った UI 語句をすべて未訳候補とする
  if (CJK_LANGS.has(lang)) return true;
  // 欧州言語では2語以上の英語句がそのまま残っている場合を未訳候補とする（1語の同形語 General / Email 等を避ける）
  return /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(text);
}

async function switchLanguage(page: Page, lang: string): Promise<void> {
  const settingsOpen = await page.locator("#settings").isVisible();
  if (!settingsOpen) {
    await page.locator('[data-nav="settings"]').click();
    await page.locator("#settings .st-modal").waitFor({ state: "visible" });
  }
  await page.locator('.st-toc [data-st-page="general"]').click();
  await page.locator('[data-st-menu="language"]').click();
  await page.locator(`[data-st-pick="language|${lang}"]`).click();
  await settleFrame(page);
}

// 9言語で未訳・メニュー1行/切れを見回る
async function runLanguageSweep(page: Page): Promise<SweepFinding[]> {
  const findings: SweepFinding[] = [];
  const englishByScreen = new Map<string, Set<string>>();

  // 相談の答え（絵が出るもの）と、描いているところで止めた画像を、先に用意しておく
  await page.locator('.ibx-row[data-id="itm_D11"]').click();
  await page.keyboard.press("a");
  await page.locator("[data-ak-chip]").nth(2).click();
  await page.locator(".itm-ask .ak-gen.is-revealed").waitFor({ timeout: 20_000 });
  await page.locator("#navBack").click();
  await page.keyboard.press("n");
  await page.locator("[data-ntin]").fill("ロゴの画像を作って");
  await page.locator("#newThreadView [data-ak-send]").click();
  await page.locator(".nt-img").waitFor();
  await page.locator("[data-nthalt]").click();
  await page.locator(".nt-img.is-stopped").waitFor();
  await page.locator("#navBack").click();
  await page.locator('.ibx-tab[data-tab="decide"]').click();

  // 先に英語で各画面の UI 文言を収集する
  const orderedLangs = ["en", ...SWEEP_LANGS.filter((l) => l !== "en")] as const;

  for (const lang of orderedLangs) {
    await switchLanguage(page, lang);

    const checkScreenTexts = async (screen: string): Promise<void> => {
      const texts = await collectVisibleUiTexts(page);
      if (lang === "en") {
        englishByScreen.set(screen, new Set(texts));
        return;
      }
      const enSet = englishByScreen.get(screen) ?? new Set<string>();
      const reported = new Set<string>();
      for (const tx of texts) {
        if (reported.has(tx)) continue;
        if (isLikelyUntranslated(tx, lang, enSet)) {
          reported.add(tx);
          findings.push({ scope: `${lang}:${screen}`, detail: `未訳の疑い: "${tx}"` });
        }
      }
    };

    // Settings 全10ページと主要ドロップダウンメニュー
    for (const pg of [
      "general",
      "appearance",
      "providers",
      "threads",
      "automations",
      "rules",
      "projects",
      "apps",
      "data",
      "about"
    ] as const) {
      await page.locator(`.st-toc [data-st-page="${pg}"]`).click();
      await checkScreenTexts(`settings-${pg}`);
      if (pg === "general") {
        // 通知の中身は、オンのときだけ出る
        const on = page.locator('[data-st-sw="notify"]');
        if ((await on.getAttribute("aria-checked")) === "false") await on.click();
        for (const m of ["notify", "open_to", "send_key"] as const) {
          await page.locator(`[data-st-menu="${m}"]`).click();
          findings.push(...(await inspectOpenMenus(page, lang, `settings-general-${m}`)));
          await page.keyboard.press("Escape");
        }
      } else if (pg === "providers") {
        await page.locator('[data-st-prov="outside"]').click();
        await checkScreenTexts("settings-outside");
        await page.locator('[data-st-menu^="lv-"]').first().click();
        findings.push(...(await inspectOpenMenus(page, lang, "settings-outside-level")));
        await page.keyboard.press("Escape");
      } else if (pg === "appearance") {
        for (const m of ["text_size", "inbox_rows", "time_format", "reduce_motion"] as const) {
          await page.locator(`[data-st-menu="${m}"]`).click();
          findings.push(...(await inspectOpenMenus(page, lang, `settings-appearance-${m}`)));
          await page.keyboard.press("Escape");
        }
      } else if (pg === "threads") {
        for (const m of ["fallback_model", "default_mode", "default_priority", "show_work"] as const) {
          await page.locator(`[data-st-menu="${m}"]`).click();
          findings.push(...(await inspectOpenMenus(page, lang, `settings-threads-${m}`)));
          await page.keyboard.press("Escape");
        }
      } else if (pg === "apps") {
        await page.locator('[data-st-app="con_01"]').click();
        await page.locator('[data-st-menu="feed-con_01"]').click();
        findings.push(...(await inspectOpenMenus(page, lang, "settings-apps-feed")));
        await page.keyboard.press("Escape");
        await page.locator('[data-st-app="mcp_02"]').click();
        await checkScreenTexts("settings-mcp");
        await page.locator('[data-st-dlg="addApp"]').click();
        await checkScreenTexts("settings-add");
        await page.keyboard.press("Escape");
      } else if (pg === "data") {
        await page.locator('[data-st-menu="keep_done"]').click();
        findings.push(...(await inspectOpenMenus(page, lang, "settings-data-keep")));
        await page.keyboard.press("Escape");
        await page.locator("[data-st-del]").click();
        await checkScreenTexts("settings-data-confirm");
        await page.locator("[data-cf-no]").click();
      }
    }

    await page.locator("[data-st-close]").click();
    await page.locator("#settings").waitFor({ state: "hidden" });

    // Inbox とメニュー
    await checkScreenTexts("inbox");
    await page.locator("#viewOptions").click();
    findings.push(...(await inspectOpenMenus(page, lang, "inbox-view")));
    await page.keyboard.press("Escape");

    await page.locator('.ibx-row[data-id="itm_D01"]').hover();
    await page.locator('.ibx-row[data-id="itm_D01"] [data-act="pri"]').click();
    findings.push(...(await inspectOpenMenus(page, lang, "inbox-pri")));
    await page.keyboard.press("Escape");

    await page.locator('[data-nav="project"][data-id="prj_01"]').click({ button: "right" });
    findings.push(...(await inspectOpenMenus(page, lang, "sidebar-project-ctx")));
    await page.keyboard.press("Escape");

    // プロジェクトを足す小窓
    await page.locator("#sideAddProject").click();
    await checkScreenTexts("project-add");
    for (const from of ["new", "url", "github"]) {
      await page.locator(`[data-pe-from="${from}"]`).click();
      await checkScreenTexts(`project-add-${from}`);
      await page.locator("[data-pe-back]").click();
    }
    await page.keyboard.press("Escape");

    // Item D01 と More メニュー
    await page.locator('.ibx-row[data-id="itm_D01"]').click();
    await checkScreenTexts("item-D01");
    await page.locator("#itemMore").click();
    findings.push(...(await inspectOpenMenus(page, lang, "item-more")));
    await page.keyboard.press("Escape");
    await page.locator("#navBack").click();

    // 差分の行へのコメント（書いている途中の欄と、追加したもの）
    await page.locator('.ibx-row[data-id="itm_D01"]').click();
    await page.locator('#item .itm-doc [data-pane="0"]').click();
    await page.locator("[data-difcm]").first().dispatchEvent("click");
    await page.locator("[data-difin]").fill("ここを直して");
    await checkScreenTexts("item-D01-comment");
    await page.keyboard.press("Enter");
    await checkScreenTexts("item-D01-comments");
    await page.locator("[data-difrm]").click();
    await page.locator("#navBack").click();

    // 相談の答えと絵
    await page.locator('.ibx-row[data-id="itm_D11"]').click();
    await page.keyboard.press("a");
    await page.locator(".itm-ask .ak-gen.is-revealed").waitFor();
    await checkScreenTexts("item-D11-ask");
    await page.locator("#navBack").click();

    // スレッド（作業中、描いているところで止めた画像、完了）
    for (const [tab, id] of [
      ["progress", "itm_P01"],
      ["progress", null],
      ["done", "itm_C01"]
    ] as const) {
      await page.locator(`.ibx-tab[data-tab="${tab}"]`).click();
      await (
        id ? page.locator(`.ibx-row[data-id="${id}"]`) : page.locator(".ibx-row", { hasText: "ロゴの画像" })
      ).click();
      await page.locator("#newThreadView .nt-doc").waitFor({ state: "visible" });
      await checkScreenTexts(`thread-${id ?? "image"}`);
      await page.locator("#navBack").click();
    }
    await page.locator('.ibx-tab[data-tab="decide"]').click();

    // Item D04 と送信レベルメニュー
    await page.locator('.ibx-row[data-id="itm_D04"]').click();
    await checkScreenTexts("item-D04");
    await page.locator(".snd-chip").click();
    findings.push(...(await inspectOpenMenus(page, lang, "item-D04-sending")));
    await page.keyboard.press("Escape");
    await page.locator("#navBack").click();

    // New thread と各メニュー
    await page.locator("#newThreadTop").click();
    await checkScreenTexts("new-thread");
    for (const m of ["proj", "pri", "mode"] as const) {
      await page.locator(`#newThreadView [data-ntmenu="${m}"]`).click();
      findings.push(...(await inspectOpenMenus(page, lang, `new-thread-${m}`)));
      await page.keyboard.press("Escape");
    }
    await page.locator("#navBack").click();

    // Search
    await page.locator("#searchOpen").click();
    await checkScreenTexts("search-empty");
    await page.locator("#searchInput").fill("zzzz_nomatch");
    await checkScreenTexts("search-no-result");
    await page.keyboard.press("Escape");

    // Keys
    await page.locator("#keysOpen").click();
    await checkScreenTexts("keys");
    await page.keyboard.press("Escape");
  }

  return findings;
}

// 指定範囲内のすべての有効ボタンを押し、何も起きないボタンを洗い出す
async function probeButtonsOnScreen(
  page: Page,
  screenName: string,
  scopeSelector: string,
  restoreScreen: () => Promise<void>,
  skipSelectors: readonly string[] = []
): Promise<SweepFinding[]> {
  const findings: SweepFinding[] = [];

  await restoreScreen();
  await settleFrame(page);

  // この画面で見えている有効ボタンの一覧を先に取る
  const candidates = await page.evaluate(
    ({ scope, skips }) => {
      const out: Array<{ idx: number; label: string; selectorHint: string }> = [];
      const buttons = [...document.querySelectorAll(`${scope} button`)];
      buttons.forEach((btn, idx) => {
        if (!(btn instanceof HTMLButtonElement) || btn.disabled) return;
        if (btn.closest(".traffic, [hidden]")) return;
        if (skips.some((s) => btn.matches(s))) return;
        const st = getComputedStyle(btn);
        if (
          st.display === "none" ||
          st.visibility === "hidden" ||
          Number(st.opacity) === 0 ||
          st.pointerEvents === "none"
        ) {
          return;
        }
        const r = btn.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return;
        if (r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight)
          return;
        const attrs = [...btn.attributes]
          .filter((a) => a.name.startsWith("data-") || a.name === "id")
          .map((a) => `${a.name}="${a.value}"`)
          .slice(0, 2)
          .join(" ");
        const text = (btn.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 28);
        const aria = btn.getAttribute("aria-label") ?? "";
        out.push({
          idx,
          label: text || aria || btn.title || "(no label)",
          selectorHint: `${btn.className ? `.${btn.className.split(/\s+/).slice(0, 2).join(".")}` : "button"}${attrs ? `[${attrs}]` : ""}`
        });
      });
      return out;
    },
    { scope: scopeSelector, skips: [...skipSelectors] }
  );

  for (const cand of candidates) {
    await restoreScreen();
    await settleFrame(page);

    const effect = await page.evaluate(
      async ({ scope, idx }) => {
        const btn = document.querySelectorAll(`${scope} button`)[idx];
        if (!(btn instanceof HTMLButtonElement) || btn.disabled) return { skipped: true, changed: true };

        const r = btn.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return { skipped: true, changed: true };

        let sideEffect = false;
        const origInputClickDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "click");
        Object.defineProperty(HTMLInputElement.prototype, "click", {
          configurable: true,
          writable: true,
          value: () => {
            sideEffect = true;
          }
        });
        const origOpen = window.open.bind(window);
        window.open = () => {
          sideEffect = true;
          return null;
        };
        const clipboardObj = navigator.clipboard as Clipboard | undefined;
        const origWriteDesc = clipboardObj
          ? Object.getOwnPropertyDescriptor(clipboardObj, "writeText")
          : undefined;
        if (clipboardObj) {
          try {
            Object.defineProperty(clipboardObj, "writeText", {
              configurable: true,
              writable: true,
              value: () => {
                sideEffect = true;
                return Promise.resolve();
              }
            });
          } catch {
            // 書き込み不可の環境は無視
          }
        }

        let mutated = false;
        const observer = new MutationObserver(() => {
          mutated = true;
        });
        observer.observe(document.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true
        });

        const beforeActive = document.activeElement;
        const beforeHtmlLen = document.body.innerHTML.length;
        const beforeScroll = [
          ...document.querySelectorAll(".ibx-list, .itm-scroll, .nt-scroll, .st-scroll")
        ].map((el) => el.scrollTop);
        const beforeStorage = JSON.stringify(localStorage);

        btn.click();
        await new Promise<void>((resolve) => setTimeout(resolve, 60));

        observer.disconnect();
        if (origInputClickDesc) {
          Object.defineProperty(HTMLInputElement.prototype, "click", origInputClickDesc);
        }
        window.open = origOpen;
        if (clipboardObj) {
          try {
            if (origWriteDesc) {
              Object.defineProperty(clipboardObj, "writeText", origWriteDesc);
            } else {
              Reflect.deleteProperty(clipboardObj, "writeText");
            }
          } catch {
            // 復元不可は無視
          }
        }

        const afterScroll = [
          ...document.querySelectorAll(".ibx-list, .itm-scroll, .nt-scroll, .st-scroll")
        ].map((el) => el.scrollTop);
        const scrollChanged = beforeScroll.some((v, i) => v !== afterScroll[i]);
        const changed =
          mutated ||
          sideEffect ||
          document.activeElement !== beforeActive ||
          document.body.innerHTML.length !== beforeHtmlLen ||
          scrollChanged ||
          JSON.stringify(localStorage) !== beforeStorage;

        return { skipped: false, changed };
      },
      { scope: scopeSelector, idx: cand.idx }
    );

    if (!effect.skipped && !effect.changed) {
      findings.push({
        scope: screenName,
        detail: `押しても変化なし: ${cand.selectorHint} label="${cand.label}"`
      });
    }
  }

  return findings;
}

test.describe("アプリ単体の見回り（幅・9言語・動かないボタン）", () => {
  test.afterAll(async () => {
    await disposeSharedPrototype();
  });
  test("幅の見回り: 700・800・900・1024・1280px ではみ出し・切れ・不自然な折り返しがない", async () => {
    const app = await launchAppSide();
    try {
      const rawFindings = await runWidthSweep(app.electron, app.page);
      const unexpected = rawFindings.filter((f) => !isKnownIssue("width", f));

      // 試作品にも同じ問題があるか確認できるように出力する
      if (unexpected.length > 0) {
        console.log("[width-sweep findings]", JSON.stringify(unexpected, null, 2));
      }
      expect(unexpected).toEqual([]);
      expect(app.problems).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("9言語の見回り: 未訳の画面文言がなく、メニュー名が1行で切れない", async () => {
    const app = await launchAppSide();
    try {
      await enterCleanInbox(app.page);
      const rawFindings = await runLanguageSweep(app.page);
      const unexpected = rawFindings.filter((f) => !isKnownIssue("language", f));

      if (unexpected.length > 0) {
        console.log("[language-sweep findings]", JSON.stringify(unexpected, null, 2));
      }
      expect(unexpected).toEqual([]);
      expect(app.problems).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test("動かないボタンの見回り: 押しても何も起きないボタンがない", async () => {
    const app = await launchAppSide();
    const findings: SweepFinding[] = [];
    // 前に押したボタンで変わったデータを、裏ごと、はじめに戻してから開く
    const fresh = async (done: Record<string, string> = {}): Promise<void> => {
      const reloaded = app.page.waitForEvent("load");
      await app.page.evaluate(() => {
        const { octree } = window as unknown as {
          octree: { call(op: string, input: object): Promise<unknown> };
        };
        void octree.call("delete_all", {});
      });
      await reloaded;
      await app.page.evaluate((entries) => {
        localStorage.clear();
        for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
      }, done);
      await app.page.reload({ waitUntil: "load" });
    };
    try {
      // 1. 練習とようこそ
      findings.push(
        ...(await probeButtonsOnScreen(app.page, "tour-open", "#tour", async () => {
          await fresh();
          await app.page.locator(".tr-card.is-open").waitFor({ state: "visible" });
        }))
      );

      findings.push(
        ...(await probeButtonsOnScreen(app.page, "welcome", "#welcome", async () => {
          await fresh({ "octree.tour.v1": "1" });
          await app.page.locator("#welcome:not([hidden])").waitFor({ state: "visible" });
        }))
      );

      // 2. Inbox（初回画面を済ませた状態で即座に Inbox を開く）
      const toInbox = async (): Promise<void> => {
        await fresh({ "octree.tour.v1": "1", "octree.welcome.v1": "1", "octree.keysTip.v1": "1" });
        await app.page.locator(".ibx-row").first().waitFor({ state: "visible" });
      };
      findings.push(
        ...(await probeButtonsOnScreen(app.page, "inbox", "header.chrome, aside.sidebar, #inbox", toInbox, [
          ".ibx-tab.is-on",
          ".ibx-chip.is-on",
          ".side-row.is-current",
          "[role='separator']"
        ]))
      );

      // 3. 案件 D01（コード差分パネル付き）
      findings.push(
        ...(await probeButtonsOnScreen(
          app.page,
          "item-D01-code-pane",
          "#chromeItem, #item",
          async () => {
            await toInbox();
            await app.page.locator('.ibx-row[data-id="itm_D01"]').click();
            await app.page.locator('#item [data-pane="0"]').click();
            await app.page.locator(".pane-canvas .dif").waitFor({ state: "visible" });
          },
          [".pane-seg button.is-on", ".pane-tabs button.is-on", ".itm-op.is-on"]
        ))
      );

      // 4. New thread
      findings.push(
        ...(await probeButtonsOnScreen(app.page, "new-thread", "#newThreadView", async () => {
          await toInbox();
          await app.page.locator("#newThreadTop").click();
          await app.page.locator(".nt-hero").waitFor({ state: "visible" });
        }))
      );

      // 5. Thread P01
      findings.push(
        ...(await probeButtonsOnScreen(app.page, "thread-P01", "#newThreadView", async () => {
          await toInbox();
          await app.page.locator('.ibx-tab[data-tab="progress"]').click();
          await app.page.locator('.ibx-row[data-id="itm_P01"]').click();
          await app.page.locator("#newThreadView .nt-doc").waitFor({ state: "visible" });
        }))
      );

      // 6. Settings の全10ページと鍵入力ダイアログ
      for (const pg of [
        "general",
        "appearance",
        "providers",
        "threads",
        "automations",
        "rules",
        "projects",
        "apps",
        "data",
        "about"
      ] as const) {
        findings.push(
          ...(await probeButtonsOnScreen(
            app.page,
            `settings-${pg}`,
            "#settings .st-doc",
            async () => {
              await toInbox();
              await app.page.locator('[data-nav="settings"]').click();
              await app.page.locator(`.st-toc [data-st-page="${pg}"]`).click();
              await app.page.locator(".st-doc").waitFor({ state: "visible" });
            },
            [".st-scheme.is-on"]
          ))
        );
      }

      // 鍵入力ダイアログ（Apps -> Add app -> Gmail）
      findings.push(
        ...(await probeButtonsOnScreen(app.page, "settings-app-key-dialog", "#settings .st-dlg", async () => {
          await toInbox();
          await app.page.locator('[data-nav="settings"]').click();
          await app.page.locator('.st-toc [data-st-page="apps"]').click();
          await app.page.locator('[data-st-dlg="addApp"]').click();
          await app.page.locator('[data-st-connect="gmail"]').click();
          await app.page.locator(".st-dlg.is-key").waitFor({ state: "visible" });
        }))
      );

      // 既知の問題を除外して判定
      const unexpected = findings.filter((f) => !isKnownIssue("button", f));
      if (unexpected.length > 0) {
        // 試作品にも同じ問題があるかを参考出力
        const proto = await launchPrototypeSide();
        try {
          console.log("[button-sweep findings]", JSON.stringify(unexpected, null, 2));
          expect(proto.problems).toEqual([]);
        } finally {
          await proto.close();
        }
      }
      expect(unexpected).toEqual([]);
      expect(app.problems).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
