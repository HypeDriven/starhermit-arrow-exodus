import { localizedStyle as __l10nStyle } from "./l10n/font.js";
import { openLocalizedOptions as openMenu } from "./l10n/menu.js";
// The browser build's DOM screens as starhermit:ui, built every frame: the
// title (key art with its slow drift, the vignette, kicker, name, rule,
// tagline, account line, Play and the secondary grid), the mode list and the
// info panels (Journey, Practice, Challenge, Score Chase, Profile), the play
// HUD around the 3D plate (title and lesson text above it; caption, status
// line and actions below it, or beside it on a short landscape screen), and
// the pause, results, lesson and settings cards as modal dialogs over the
// plate. The browser's media queries are layouts picked by
// the window's logical size: phone width (≤ 640 px, the title's ≤ 760 px)
// and short landscape (≤ 500 px tall).
import { frame } from "starhermit:engine";
import { bindingLabel, primaryPointer } from "starhermit:input";
import * as ui from "starhermit:ui";
import { requestSignIn } from "starhermit:platform";
import * as audio from "./audio.js";
import * as game from "./game.js";
import { app, Content, round } from "./game.js";
import { t } from "./i18n.js";
import { copyInvite, displayName, signedIn } from "./online.js";
import * as render from "./render.js";
import { gameSettings, progress, setGameSetting, syncStatus } from "./save.js";
import { look } from "./look.js";
import { bandSummary, BOARD_BANDS, BOARD_COUNT, BOARDS_PER_BAND, BOARDS_PER_PAGE } from "./collection.js";

// -- helpers ------------------------------------------------------------------------------
interface View { w: number; h: number; s: number; narrow: boolean; short: boolean; phoneTitle: boolean }
function view(): View {
  const v = ui.viewport!();
  const w = Math.max(1, v.width), h = Math.max(1, v.height);
  return { w, h, s: v.scale, narrow: w <= 640, short: h <= 500 && w > h, phoneTitle: w <= 760 };
}
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
type Cls = string | ui.Style | false | null | undefined;

/** Plays the UI tap (every [data-action] button did) and runs the action. */
function act(fn: () => void): void { audio.play("ui"); fn(); }

/** A button whose label wraps (as a paragraph face) when it is wider than `width`. */
function button(id: string, text: string, styles: Cls[], width?: number): boolean {
  const s = ui.preferences().scale;
  if (width) {
    const w = ui.measureText(text, { kind: "button", style: styles.filter(Boolean) as (string | ui.Style)[] }).width / s;
    if (w > width) {
      const pad = w - ui.measureText(text, { style: styles.filter(Boolean) as (string | ui.Style)[] }).width / s;
      const align = styles.includes("btn-list") ? "start" : "center";
      return ui.style(...__l10nStyle(styles), __l10nStyle("wide")).id(id).button(text, { content: () => { ui.style(__l10nStyle({ text: { align } })).paragraph(text, Math.max(40, width - pad)); } });
    }
  }
  return ui.style(...__l10nStyle(styles)).id(id).button(text);
}

interface Btn { id: string; text: string; primary?: boolean; act: () => void }
/** Buttons in rows that wrap at `width` (the browser's flex-wrap .row). */
function buttonRows(label: string, list: Btn[], width: number, spacing: number, justify: ui.Align): ui.Rect {
  return ui.row(label, () => {
    for (const b of list) if (button(b.id, b.text, ["btn", ...(b.primary ? ["btn.primary"] : [])], width)) act(b.act);
  }, { wrap: true, width, gap: spacing, justify, align: "center" });
}

/** A key's label for the HUD hints, as the browser build printed it ("H", "Esc"). */
function keyLabel(label: string): string {
  if (/^Key[A-Z]$/.test(label)) return label.slice(3);
  if ([...label].length === 1) return label.toUpperCase();
  if (/^Digit\d$/.test(label)) return label.slice(5);
  if (label === "Escape") return "Esc";
  return label.replace(/^Arrow/, "");
}
/** "Hint (H)" with the player's own binding (the tables carry the default key). */
function withKey(key: string, action: string): string {
  const base = t(key).replace(/\s*\([^)]*\)\s*$/, "");
  if (primaryPointer() === "coarse") return base;
  const k = keyLabel(bindingLabel(action, "keyboard"));
  return k ? `${base} (${k})` : base;
}

const lastHeight = new Map<string, number>();
let openedAt = new Map<string, number>();
/** A modal card (the browser's .modal-backdrop + .modal.card), scrolling when
 * taller than the window; `back` runs on Escape / East (not on its first frame). */
function card(key: string, title: string, v: View, build: (inner: number) => void, back?: () => void): void {
  const f = frame();
  if (!openedAt.has(key)) openedAt = new Map([[key, f.frame]]);
  const width = Math.min(v.w * 0.92, 480);
  const inner = width - 32;
  const maxH = v.h * 0.86 - 32;
  const open = ui.dialog(key, title, true, () => {
    const body = (): void => {
      const r = ui.column(`${key}-body`, () => build(inner), { width: inner, spacing: 10, align: "stretch" });
      lastHeight.set(key, r.height / v.s);
    };
    const h = lastHeight.get(key) ?? 0;
    if (h > maxH) ui.scrollArea(`${key}-scroll`, { width: inner + 12, height: Math.max(80, maxH) }, body);
    else body();
  });
  if (!open && back && openedAt.get(key) !== f.frame) back();
}

// -- the title ------------------------------------------------------------------------------
let titleH = 0;
function titleScreen(v: View): void {
  const q = look();
  const full = { width: v.w, height: v.h };
  ui.place("menu-bg", "top-start", () => {
    ui.widget("", { role: "none", size: full, style: ["menu-bg", ...(q.background === "static" ? ["menu-bg-static"] : [])] });
  });
  ui.place("menu-vignette", "top-start", () => {
    ui.widget("", { role: "none", size: full, style: v.phoneTitle && !v.short ? "menu-vignette-phone" : "menu-vignette" });
  });
  const phone = v.phoneTitle && !v.short;
  const padV = v.short ? 14 : phone ? 32 : 48, padH = v.short ? 40 : phone ? 22 : 56;
  const width = Math.min(phone || v.short ? v.w : 600, v.w);
  const inner = Math.max(120, width - padH * 2);
  const s = v.s;
  ui.scrollArea("title-scroll", full, () => {
    ui.column("title-page", () => {
      const content = ui.column("menu-content", () => {
        ui.style(__l10nStyle("menu-kicker")).paragraph(t("kicker"), inner);
        let size = v.short ? 35.2 : phone ? clamp(v.w * 0.1, 33.6, 48) : clamp(v.w * 0.07, 41.6, 73.6);
        const tw = ui.measureText("Arrow Exodus", { style: ["menu-title", { text: { size } }] }).width / s;
        if (tw > inner) size = Math.max(20, size * inner / tw * 0.98);
        ui.style(__l10nStyle("menu-title"), __l10nStyle({ text: { size } })).label("Arrow Exodus");
        ui.widget("", { role: "none", size: { width: 88, height: 3 }, style: "menu-rule" });
        ui.style(__l10nStyle("menu-tagline"), __l10nStyle(v.short && { text: { size: 14.7 } })).paragraph(t("tagline"), Math.min(inner, 42 * 16));
        ui.style(__l10nStyle("menu-account")).id("account-line").paragraph(accountLine(), inner);
        const actionsW = Math.min(inner, v.short ? 520 : 340);
        ui.column("menu-actions", () => {
          if (button("btn-play", t("play"), ["menu-play", "wide", v.short && { padding: { top: 8, bottom: 8 } }], actionsW)) act(() => game.startJourney(game.nextJourneyIndex()));
          const cols = v.short ? 3 : 2;
          const gap = v.short ? 8 : 10;
          const cellW = (actionsW - gap * (cols - 1)) / cols;
          const list: Btn[] = [
            { id: "btn-daily", text: t("dailyChallenge"), act: game.startDaily },
            { id: "btn-journey", text: t("journey"), act: () => game.showScreen("journey-info") },
            { id: "btn-collection", text: t("collection.title"), act: game.openCollection },
            { id: "btn-profile", text: t("profile"), act: () => game.showScreen("profile-info") },
            { id: "btn-settings", text: t("settings"), act: () => { app.settings = true; } },
          ];
          if (signedIn()) list.push({ id: "btn-invite", text: t("starhermit.invite"), act: invite });
          else list.push({ id: "btn-sign-in", text: t("starhermit.signIn"), act: signIn });
          list.push({ id: "btn-trophies", text: t("daily.trophies", null, "Daily trophies"), act: game.openTrophies });
          const blur = q.preset === "high" || q.preset === "ultra";
          ui.grid("menu-secondary", () => {
            list.forEach((b, i) => {
              // an odd last item spans the row (its label is the longest)
              const span = i === list.length - 1 && list.length % cols ? cols - (list.length % cols) + 1 : 1;
              if (span > 1) ui.cell({ span });
              if (button(b.id, b.text, ["menu-secondary", blur && "menu-blur", "wide"], cellW * span + gap * (span - 1))) act(b.act);
            });
          }, { columns: cols, gap, width: actionsW });
        }, { width: actionsW, spacing: v.short ? 8 : 14, align: "stretch" });
      }, { width, padding: { top: padV, bottom: phone ? 56 : padV, start: padH, end: padH }, spacing: v.short ? 6 : 10 });
      titleH = content.height / s;
    }, { width: v.w, height: Math.max(v.h, titleH), justify: phone ? "end" : "center" });
  });
}

function accountLine(): string {
  if (!signedIn()) return signedOutNotice ? t("starhermit.signedOut") : t("p.offline");
  const st = syncStatus();
  const sync = st === "synced" ? t("p.synced") : st === "saving" ? t("p.saving") : t("p.syncOff");
  return t("p.playingAs", { name: displayName() || "…" }) + " · " + sync;
}
let signedOutNotice = false;
export function noteSignedOut(): void { signedOutNotice = true; game.toast(t("starhermit.signedOut")); }
let signingIn = false;
function signIn(): void {
  if (signingIn) return;
  signingIn = true;
  requestSignIn().then(() => { signingIn = false; signedOutNotice = false; }, () => { signingIn = false; });
}
function invite(): void {
  const r = copyInvite();
  game.toast(r.ok ? t("starhermit.inviteCopied") : r.link ? t("starhermit.inviteLink", { link: r.link }) : t("starhermit.inviteFailed"));
}

// -- the menu screens ---------------------------------------------------------------------
function page(v: View, key: string, build: (inner: number) => void): void {
  ui.place(`${key}-bg`, "top-start", () => { ui.widget("", { role: "none", size: { width: v.w, height: v.h }, style: "screen" }); });
  const padV = v.narrow ? 16 : 24, padH = v.narrow ? 14 : 32;
  const width = Math.min(1180, v.w);
  const inner = width - padH * 2;
  ui.scrollArea(`${key}-scroll`, { width: v.w, height: v.h }, () => {
    ui.column(`${key}-page`, () => {
      ui.column(key, () => build(inner), { width, padding: { top: padV, bottom: padV, start: padH, end: padH }, spacing: 12 });
    }, { width: v.w, align: "center" });
  });
}
const heading = (text: string, inner: number): void => { ui.style(__l10nStyle("heading2")).paragraph(text, inner); };
const para = (text: string, inner: number, ...cls: Cls[]): void => { ui.style(__l10nStyle("text"), ...__l10nStyle(cls)).paragraph(text, inner); };
function back(id: string, inner: number): void {
  if (button(id, t("backModes"), ["btn"], inner)) act(() => game.showScreen("modes"));
}

function modesScreen(v: View): void {
  page(v, "modes", (inner) => {
    heading(t("modes"), inner);
    const items: [string, string, () => void][] = [
      ["mode-learn", "modes.learn", () => game.startLesson(game.firstUnfinishedLesson())],
      ["mode-journey", "modes.journey", () => game.showScreen("journey-info")],
      ["mode-daily", "modes.daily", game.startDaily],
      ["mode-practice", "modes.practice", () => game.showScreen("practice-info")],
      ["mode-challenge", "modes.challenge", () => game.showScreen("challenge-info")],
      ["mode-collection", "collection.title", game.openCollection],
      ["mode-score", "modes.score", () => game.showScreen("score-chase-info")],
      ["mode-trophies", "daily.trophies", game.openTrophies],
    ];
    ui.column("mode-list", () => {
      for (const [id, key, fn] of items) if (button(id, t(key), ["btn", "btn-list"], inner)) act(fn);
    }, { spacing: 10 });
  });
}

function collectionScreen(v: View): void {
  const done = progress().collectionDone;
  const totalDone = Object.values(done).filter(Boolean).length;
  const pageCount = BOARDS_PER_BAND / BOARDS_PER_PAGE;
  page(v, "collection", (inner) => {
    heading(t("collection.title"), inner);
    para(t("collection.progress", { done: totalDone, total: BOARD_COUNT }), inner, "small");
    if (totalDone < BOARD_COUNT && button("collection-continue", t("collection.continue"), ["btn", "btn.primary"], inner)) act(game.continueCollection);
    const selectWidth = Math.min(inner, 230);
    ui.row("collection-select", () => {
      const difficulty = t("collection.difficulty");
      const bands = Array.from({ length: BOARD_BANDS }, (_, band) => t("collection.band", { n: band + 1 }));
      const band = ui.style({ width: selectWidth }).id("collection-band").select(difficulty, app.collectionBand, bands);
      if (band !== app.collectionBand) game.selectCollectionRange(band, 0);
      const base = app.collectionBand * BOARDS_PER_BAND;
      const ranges = Array.from({ length: pageCount }, (_, page) => {
        const start = base + page * BOARDS_PER_PAGE;
        return `${start + 1}–${start + BOARDS_PER_PAGE}`;
      });
      const page = ui.style({ width: selectWidth }).id("collection-page").select(
        t("collection.range"), app.collectionPage, ranges);
      game.selectCollectionRange(band, page);
    }, { width: inner, wrap: true, gap: 8 });
    const band = bandSummary(app.collectionBand);
    const name = t("collection.band", { n: app.collectionBand + 1 });
    const stats = t("pi.line", { name, rows: band.rows, cols: band.cols, arrows: band.arrows });
    para(stats + (band.bolts ? t("pi.bolts", { n: band.bolts }) : "") + (band.bigs ? t("pi.bigs", { n: band.bigs }) : ""), inner);
    const start = app.collectionBand * BOARDS_PER_BAND + app.collectionPage * BOARDS_PER_PAGE;
    const gap = 8;
    const columns = clamp(Math.floor((inner + gap) / 122), 2, 5);
    const cell = (inner - gap * (columns - 1)) / columns;
    ui.grid(t("collection.title"), () => {
      for (let i = start; i < start + BOARDS_PER_PAGE; i++) {
        const n = i + 1;
        const label = done[String(n)] ? t("collection.cleared", { n }) : t("collection.board", { n });
        if (button(`collection-board-${n}`, label, ["btn", "wide"], cell)) act(() => game.startCollectionBoard(i));
      }
    }, { columns, gap, width: inner });
    back("collection-back", inner);
  });
}

function trophyScreen(v: View): void {
  const month = app.month;
  const today = game.Content.utcDateString();
  const first = new Date(month + "-01T00:00:00Z");
  const end = new Date(first);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const total = Math.round((end.getTime() - first.getTime()) / 86400000);
  const record = progress().dailiesDone;
  const days = Array.from({ length: total }, (_, i) => month + "-" + String(i + 1).padStart(2, "0"));
  const available = days.filter((day) => day <= today);
  const count = available.filter((day) => record[day] != null).length;
  page(v, "daily-trophies", (inner) => {
    heading(t("daily.trophies", null, "Daily trophies"), inner);
    para(month + " · " + t("daily.trophyCount", { won: count, total: available.length }, "{won} of {total} trophies"), inner);
    const half = (inner - 10) / 2;
    ui.row("trophy-months", () => {
      if (button("previous-month", t("daily.previousMonth", null, "Previous month"), ["btn"], half)) act(() => game.changeTrophyMonth(-1));
      if (month < today.slice(0, 7)) {
        if (button("next-month", t("daily.nextMonth", null, "Next month"), ["btn"], half)) act(() => game.changeTrophyMonth(1));
      }
    }, { width: inner, spacing: 10 });
    const cols = inner >= 360 ? 7 : 5;
    const width = (inner - (cols - 1) * 5) / cols;
    ui.grid("trophy-days", () => {
      for (const [index, day] of days.entries()) {
        const complete = record[day] != null;
        const face = String(index + 1) + (complete ? " ★" : "");
        if (day > today) { para(face, width, "muted"); continue; }
        if (button("trophy-" + day, face, [complete ? "menu-secondary" : "btn"], width)) act(() => game.startDailyOn(day));
      }
    }, { columns: cols, gap: 5, width: inner });
    if (button("trophy-back", t("backModes"), ["btn"], inner)) act(() => game.showScreen("modes"));
  });
}

function journeyInfo(v: View): void {
  const p = progress();
  page(v, "journey-info", (inner) => {
    heading(t("journey"), inner);
    para(t("ji.summary", { n: game.nextJourneyIndex() + 1, total: Content.JOURNEY.length, done: Object.keys(p.journeyStars).length, stars: game.stars() }), inner);
    if (button("btn-begin-journey", t("beginJourney"), ["btn", "btn.primary", "btn-big"], inner)) act(() => game.startJourney(game.nextJourneyIndex()));
    back("btn-back", inner);
  });
}

function practiceInfo(v: View): void {
  page(v, "practice-info", (inner) => {
    heading(t("practice"), inner);
    para(t("practice.desc"), inner);
    for (const pr of Content.PRACTICE) {
      const text = t("pi.line", { name: game.practiceName(pr), rows: pr.board.rows, cols: pr.board.cols, arrows: pr.arrows ?? 0 }) +
        (pr.bolts ? t("pi.bolts", { n: pr.bolts }) : "") + (pr.bigs ? t("pi.bigs", { n: pr.bigs }) : "");
      if (button(`practice-${pr.id}`, text, ["btn"], inner)) act(() => game.startPractice(pr));
    }
    back("btn-back", inner);
  });
}

function challengeInfo(v: View): void {
  const p = progress();
  page(v, "challenge-info", (inner) => {
    heading(t("challenge"), inner);
    para(t("challenge.desc"), inner);
    for (const ch of Content.CHALLENGES) {
      const best = p.challengeBest[ch.id];
      const label = game.challengeName(ch) + (best ? t("ci.best", { n: best }) : "");
      const intro = game.challengeIntro(ch);
      const s = v.s;
      const bw = ui.measureText(label, { kind: "button", style: "btn" }).width / s;
      const side = !v.narrow && bw + 10 + 160 <= inner;
      (side ? ui.row : ui.column)(`ch-${ch.id}`, () => {
        if (button(`challenge-${ch.id}`, label, ["btn"], inner)) act(() => game.startChallenge(ch));
        para(intro, side ? inner - bw - 10 : inner, "muted", "small");
      }, { spacing: side ? 10 : 4, align: side ? "center" : "start" });
    }
    heading(t("oneTry", null, "One-try boards"), inner);
    para(t("oneTry.rule", null, "A blocked arrow resets the board."), inner, "muted");
    para(t("guide.instruction", null, "Hold an arrow to preview its lane."), inner, "muted");
    for (const board of Content.ONE_TRY) {
      const best = p.challengeBest[board.id];
      const label = game.challengeName(board) + (best ? t("ci.best", { n: best }) : "");
      if (button(board.id, label, ["btn"], inner)) act(() => game.startChallenge(board));
    }
    back("btn-back", inner);
  });
}

function scoreChaseInfo(v: View): void {
  page(v, "score-chase-info", (inner) => {
    heading(t("scoreChase"), inner);
    para(t("score.intro", null, Content.SCORE_CHASE.intro) + " " + t("sci.best", { n: progress().endlessBest || 0 }), inner);
    if (button("btn-begin-score", t("beginScore"), ["btn", "btn.primary", "btn-big"], inner)) act(game.startScoreChase);
    back("btn-back", inner);
  });
}

function profileInfo(v: View): void {
  const p = progress();
  page(v, "profile-info", (inner) => {
    heading(t("profile"), inner);
    para(t("pf.summary", {
      rounds: p.stats.rounds, wins: p.stats.wins, exits: p.stats.exits, combo: p.stats.bestCombo,
      a: Object.keys(p.achievements).length, total: Content.ACHIEVEMENTS.length,
    }), inner);
    if (button("btn-begin-profile", t("beginProfile"), ["btn", "btn.primary", "btn-big"], inner)) act(() => game.showScreen("title"));
    back("btn-back", inner);
  });
}

// -- the play HUD ---------------------------------------------------------------------------
function hudActions(): Btn[] {
  const r = round!;
  const list: Btn[] = [];
  if (r.cfg.mechanics?.hint) list.push(app.hint
    ? { id: "btn-hint", text: t("hint.launch"), primary: true, act: game.launchHint }
    : { id: "btn-hint", text: withKey("hud.hint", "hint"), act: game.hint });
  if (r.cfg.mechanics?.undo) list.push({ id: "btn-undo", text: withKey("hud.undo", "undo"), act: game.undo });
  list.push({ id: "btn-restart", text: t("restart"), act: game.restart });
  list.push({ id: "btn-pause", text: withKey("hud.pause", "pause"), act: game.pause });
  list.push({ id: "btn-text-board", text: t("board.text"), act: () => { app.textBoard = true; } });
  return list;
}

function playScreen(v: View): void {
  const r = round!;
  const f = frame();
  const caption = game.hintText() || (app.caption ? t(app.caption.key) : "");
  const pad = v.narrow ? 14 : v.short ? 12 : 24;
  let frameRect: { x: number; y: number; w: number; h: number };
  if (v.short) {
    // HUD beside the board so the board uses nearly the full height.
    const sideW = Math.min(240, (v.w - pad * 2) * 0.27);
    const left = ui.place("hud-left", { anchor: "top-start", x: pad, y: 8 }, () => {
      ui.style(__l10nStyle("hud-title"), __l10nStyle({ text: { size: 17.6 } })).id("hud-title").paragraph(r.ctx.label(), sideW);
      if (r.ctx.sub) ui.style(__l10nStyle("hud-subtitle")).id("hud-subtitle").paragraph(r.ctx.sub(), sideW);
    }, { spacing: 4, width: sideW });
    const right = ui.place("hud-right", { anchor: "top-end", x: pad, y: 8 }, () => {
      ui.style(__l10nStyle("caption-line")).id("caption-line").paragraph(caption || " ", sideW);
      ui.style(__l10nStyle("hud-status")).id("hud-status").paragraph(game.hudStatus(), sideW);
      ui.column("hud-actions", () => {
        for (const b of hudActions()) if (button(b.id, b.text, ["btn", "wide", b.primary && "btn.primary"], sideW)) act(b.act);
      }, { spacing: 6, width: sideW, align: "stretch" });
    }, { spacing: 6, width: sideW });
    frameRect = { x: left.x + left.width, y: 0, w: right.x - (left.x + left.width), h: f.height };
  } else {
    const width = Math.min(1180, v.w) - pad * 2;
    const top = ui.place("hud-top", { anchor: "top", y: v.narrow ? 12 : 18 }, () => {
      ui.style(__l10nStyle("hud-title"), __l10nStyle(v.narrow && { text: { size: 20 } })).id("hud-title").paragraph(r.ctx.label(), width);
      if (r.ctx.sub) ui.style(__l10nStyle("hud-subtitle")).id("hud-subtitle").paragraph(r.ctx.sub(), width);
    }, { spacing: 4, width });
    const bottom = ui.place("hud-bottom", { anchor: "bottom", y: v.narrow ? 12 : 18 }, () => {
      ui.style(__l10nStyle("caption-line"), __l10nStyle({ text: { align: "center" } })).id("caption-line").paragraph(caption || " ", width);
      ui.style(__l10nStyle("hud-status"), __l10nStyle({ text: { align: "center" } })).id("hud-status").paragraph(game.hudStatus(), width);
      buttonRows("hud-actions", hudActions(), width, 10, "center");
    }, { spacing: 6, width, align: "center" });
    frameRect = { x: 0, y: top.y + top.height, w: f.width, h: bottom.y - (top.y + top.height) };
  }
  // The plate in the free part (the browser build's square canvas host, at most 640 px of the
  // 1180 px page there, here up to 760 logical px).
  const side = Math.min(frameRect.w, frameRect.h, 760 * v.s);
  if (side > 4 && f.width > 0 && f.height > 0) {
    const cx = frameRect.x + frameRect.w / 2, cy = frameRect.y + frameRect.h / 2;
    const x0 = cx - Math.min(frameRect.w, Math.max(side, frameRect.w * 0.5)) / 2;
    const x1 = cx + Math.min(frameRect.w, Math.max(side, frameRect.w * 0.5)) / 2;
    const y0 = cy - side / 2, y1 = cy + side / 2;
    render.frameBoard({ x0: (x0 / f.width) * 2 - 1, x1: (x1 / f.width) * 2 - 1, y1: 1 - (y0 / f.height) * 2, y0: 1 - (y1 / f.height) * 2 }, f.width / f.height);
    if (!r.over && !r.state.terminal && !app.overlay && !app.settings && !app.textBoard) {
      for (const piece of r.state.pieces) {
        const rect = render.arrowTarget(piece.id, f.width, f.height, v.s);
        const cell = piece.cells[0];
        if (!rect || !cell) continue;
        ui.id(`arrow-${piece.id}`).target(t("board.arrow", { row: cell[0] + 1, col: cell[1] + 1 }), rect, { role: "button" });
      }
    }
  }
}

// -- cards ------------------------------------------------------------------------------------
const arrowDirections = ["↑", "→", "↓", "←"];
function textBoard(v: View): void {
  const st = round!.state;
  const close = (): void => { app.textBoard = false; };
  const pieces = st.pieces.flatMap(piece => {
    const cell = piece.cells[0];
    return cell ? [{ piece, row: cell[0] + 1, col: cell[1] + 1 }] : [];
  }).sort((a, b) => a.row - b.row || a.col - b.col);
  card("text-board", t("board.text"), v, inner => {
    if (button("close-text-board", t("close"), ["btn"], inner)) act(close);
    para(game.hudStatus(), inner);
    for (const { piece, row, col } of pieces) {
      const blocker = game.Rules.laneGuide(st, piece.id).find(path => path.blocker)?.blocker;
      const lane = blocker
        ? t("guide.blocked", { row: blocker[0] + 1, col: blocker[1] + 1 })
        : t("guide.clear");
      const label = [t("board.arrow", { row, col }), arrowDirections[piece.d], lane].join(" · ");
      const activated = ui.style(...__l10nStyle(["btn", "btn-list", "wide"])).id(`text-arrow-${piece.id}`).button(label, {
        content: () => ui.style(__l10nStyle({ text: { align: "start" } })).paragraph(label, inner - 36),
      });
      if (activated) act(() => game.tapPiece(piece.id));
    }
  }, close);
}

function pauseCard(v: View): void {
  card("pause", t("paused"), v, (inner) => {
    buttonRows("pause-actions", [
      { id: "btn-resume", text: t("resume"), primary: true, act: game.resume },
      { id: "btn-restart-p", text: t("restart"), act: game.restart },
      { id: "btn-settings-p", text: t("settings"), act: () => { app.settings = true; } },
      { id: "btn-resign", text: t("resign"), act: game.resign },
      round?.ctx.kind === "collection"
        ? { id: "btn-quit", text: t("collection.title"), act: game.openCollection }
        : { id: "btn-quit", text: t("quitTitle"), act: game.quitToTitle },
    ], inner, 10, "start");
  }, game.resume);
}

function scoreLines(lines: [string, string][], inner: number): void {
  ui.grid("score-lines", () => {
    lines.forEach(([k, val], i) => {
      ui.style(__l10nStyle("score-key")).id(`sk-${i}`).label(k);
      ui.style(__l10nStyle("score-val")).id(`sv-${i}`).label(val);
    });
  }, { columns: [{ fr: 1 }, { width: "auto", align: "end" }], gap: { row: 3, column: 16 }, width: inner });
}

function art(cls: string | null, inner: number, v: View): void {
  if (!cls) return;
  ui.widget("", { role: "image", size: { width: inner, height: Math.min(150, inner * 0.4, v.h * 0.22) }, style: ["result-art", cls] });
}

let resultsFocusFor: unknown = null;
function resultsCard(v: View): void {
  const r = round!;
  const st = r.state;
  const won = !!(st.terminal && st.terminal.won);
  const nextCollectionBoard = r.ctx.kind === "collection" && won && r.ctx.index! + 1 < BOARD_COUNT;
  const nextJourneyStage = r.ctx.kind === "journey" && won && r.ctx.index! + 1 < Content.JOURNEY.length;
  const nextLabel = nextCollectionBoard ? "collection.next" : nextJourneyStage ? "nextStage" : null;
  if (resultsFocusFor !== st) {
    resultsFocusFor = st;
    ui.setFocus(nextLabel ? "btn-next" : "btn-replay");
  }
  const cls = won ? "art-cleared" : st.terminal && st.terminal.reason === game.Rules.TERMINAL.LOCKED ? "art-locked" : null;
  // The dialog's title is the headline (a dialog always draws its title first), the art under it.
  card("results", game.terminalHeadline(st), v, (inner) => {
    art(cls, inner, v);
    scoreLines(game.scoreBreakdown(st), inner);
    const lb = game.leaderboardLine();
    if (lb) ui.style(__l10nStyle("small"), __l10nStyle("text")).id("results-lb").paragraph(lb, inner);
    const list: Btn[] = [];
    if (nextLabel) list.push({ id: "btn-next", text: t(nextLabel), primary: true, act: game.next });
    list.push({ id: "btn-replay", text: t("replay"), primary: !nextLabel, act: game.restart });
    if (r.ctx.kind === "collection") list.push({ id: "btn-results-collection", text: t("collection.title"), act: game.openCollection });
    if (r.ctx.kind === "daily") list.push({ id: "btn-results-trophies", text: t("daily.trophies"), act: game.openTrophies });
    list.push({ id: "btn-results-modes", text: t("backModes"), act: game.toModes });
    list.push({ id: "btn-results-title", text: t("titleBtn"), act: game.quitToTitle });
    buttonRows("results-actions", list, inner, 10, "start");
  });
}

function lessonCard(v: View): void {
  const r = round!;
  const lessons = Content.tutorialLessons();
  const hasNext = r.ctx.index! + 1 < lessons.length;
  if (resultsFocusFor !== r.lesson) { resultsFocusFor = r.lesson; ui.setFocus(hasNext ? "btn-next-lesson" : "btn-results-modes"); }
  card("lesson", t("lessonComplete"), v, (inner) => {
    art("art-cleared", inner, v);
    scoreLines([[game.lessonTitle(r.lesson!), t("done")]], inner);
    const list: Btn[] = [];
    if (hasNext) list.push({ id: "btn-next-lesson", text: t("nextLesson"), primary: true, act: game.next });
    list.push({ id: "btn-results-modes", text: t("backModes"), act: game.toModes });
    list.push({ id: "btn-results-title", text: t("titleBtn"), act: game.quitToTitle });
    buttonRows("lesson-actions", list, inner, 10, "start");
  });
}

function settingsCard(v: View): void {
  const close = (): void => { app.settings = false; };
  const st = gameSettings();
  const stars = game.stars();
  card("settings", t("settings"), v, (inner) => {
    const themes = Content.THEMES;
    const options: ui.SelectOption[] = themes.map((th) => stars < th.unlockStars
      ? { text: t("set.locked", { name: game.themeName(th), n: th.unlockStars }), disabled: true }
      : { text: game.themeName(th) });
    const i = Math.max(0, themes.findIndex((th) => th.id === st.theme));
    ui.column("set-theme-row", () => {
      ui.style(__l10nStyle("text")).label(t("set.theme"));
      const n = ui.id("set-theme").select(t("set.theme"), i, options);
      if (n !== i && themes[n] && stars >= themes[n]!.unlockStars) {
        setGameSetting("theme", themes[n]!.id);
        render.setTheme(themes[n]!);
      }
    }, { spacing: 4, width: inner, style: "set-row" });
    const cap = ui.id("set-captions").checkbox(t("set.captions"), st.captions);
    if (cap !== st.captions) setGameSetting("captions", cap);
    // Sound, graphics, language, controls and accessibility are the runtime's Options.
    if (button("btn-options", t("set.options"), ["btn"], inner)) act(openMenu);
    if (button("btn-settings-close", t("close"), ["btn", "btn.primary"], inner)) act(close);
  }, close);
}

// -- the frame ------------------------------------------------------------------------------
/** Builds this frame's UI (from onUpdate, so a press's frame may sign in or copy). */
export function buildUi(): void {
  const v = view();
  const { width, height, safeArea } = frame();
  ui.area({ x: safeArea.left, y: safeArea.top, width: width - safeArea.left - safeArea.right, height: height - safeArea.top - safeArea.bottom }, () => {
    switch (app.screen) {
      case "title": titleScreen(v); break;
      case "modes": modesScreen(v); break;
      case "journey-info": journeyInfo(v); break;
      case "collection": collectionScreen(v); break;
      case "practice-info": practiceInfo(v); break;
      case "challenge-info": challengeInfo(v); break;
      case "daily-trophies": trophyScreen(v); break;
      case "score-chase-info": scoreChaseInfo(v); break;
      case "profile-info": profileInfo(v); break;
      case "play":
        if (round && app.overlay !== "results" && (!app.textBoard || app.overlay || round.over)) playScreen(v);
        break;
    }
    if (app.settings) settingsCard(v);
    else if (app.screen === "play" && round) {
      if (app.overlay === "pause") pauseCard(v);
      else if (app.overlay === "results") resultsCard(v);
      else if (app.overlay === "lesson") lessonCard(v);
      else if (app.textBoard && !round.over) textBoard(v);
    }
    if (!app.settings && app.overlay === null && !app.textBoard) openedAt.clear();
  });
  // Back (Escape / East) on the menu screens: the screen's back button.
  if (!app.settings && app.screen !== "play" && app.screen !== "title" && ui.back()) {
    audio.play("ui");
    game.showScreen(app.screen === "modes" ? "title" : "modes");
  }
}
