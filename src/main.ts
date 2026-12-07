import { showCursor } from "./cursor.js";
import { withLanguageRender as __l10nRender } from "./l10n/menu.js";
// Arrow Exodus on the StarHermit engine: the entry module (starhermit.txt
// engine.entry), played natively by the StarHermit client and in browsers by
// the engine's web runtime. Clear a metal plate of enamel arrows by
// launching each one whose lane to the edge is open. The rules, content,
// seeds and save document are the browser build's classic scripts (js/);
// the controller is game.ts, the plate render.ts, the screens screens.ts.
import { frame, onPreferencesChange, onStart, onSuspend, onUpdate, preferences } from "starhermit:engine";
import { onAction, onPointerButton, onPointerMove, onTouch } from "starhermit:input";
import * as ui from "starhermit:ui";
import { onSessionEnded } from "starhermit:platform";
import { saves } from "starhermit:storage";
import * as audio from "./audio.js";
import * as game from "./game.js";
import { app, round } from "./game.js";
import { look } from "./look.js";
import { refresh } from "./online.js";
import * as render from "./render.js";
import { initSave, onSettingsChange } from "./save.js";
import { buildUi, noteSignedOut } from "./screens.js";
import { initStyles } from "./style.js";

onStart(() => {
  showCursor();
  initStyles();
  initSave();
  refresh();
  audio.loadSfx();
  audio.startBeds(); // the room tone and pad start with the mixer (a browser's at the first press)
  render.init(game.RNG);
  render.setReducedMotion(preferences().reducedMotion);
  render.setTheme(game.themeRow());
  game.showScreen("title");
});
onPreferencesChange((p) => render.setReducedMotion(p.reducedMotion));
onSettingsChange(() => { if (round) render.setTheme(game.themeRow()); });
onSessionEnded(() => noteSignedOut());
onSuspend(() => {
  // A hidden window pauses the round, as the browser build's visibilitychange did.
  game.pause();
  void saves.flush();
});

// -- the manifest's actions (players rebind them in the runtime's Options) ---------------------
let pausedFrame = -1;
onAction((e) => {
  if (!e.pressed || ui.capturingKeys()) return;
  if (app.screen !== "play" || !round) return;
  if (app.settings) { if (e.action === "pause") app.settings = false; return; }
  if (app.overlay === "pause") {
    if (e.action === "pause" && frame().frame !== pausedFrame) game.resume();
    return;
  }
  if (app.overlay) return;
  if (app.textBoard) {
    if (e.action === "pause") app.textBoard = false;
    return;
  }
  const dirs: Record<string, [number, number]> = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
  const d = dirs[e.action];
  if (d) { ui.setFocus(null); game.moveCursor(d[0], d[1]); return; }
  switch (e.action) {
    // Enter / Space on a focused HUD button is the button's.
    case "launch": if (!ui.focused()) game.launchCursor(); break;
    case "hint": game.hint(); break;
    case "guide": if (!ui.focused()) game.guideCursor(); break;
    case "undo": game.undo(); break;
    case "pause": pausedFrame = frame().frame; game.pause(); break;
  }
});

// -- tapping and holding an arrow ---------------------------------------------------------------
const HOLD_MS = 380;
let hold: { source: number | "mouse"; piece: string; x: number; y: number; at: number; guided: boolean; round: NonNullable<typeof round> } | null = null;
let lastTouch = -Infinity;
const ms = (): number => frame().time * 1000;
const canPress = (): boolean => app.screen === "play" && !!round && !round.over && !app.overlay && !app.settings && !app.textBoard;
function beginPress(source: number | "mouse", x: number, y: number): void {
  if (!canPress() || ui.pointerOver()) return;
  const piece = render.pickPiece(x, y);
  if (piece && round) hold = { source, piece, x, y, at: ms(), guided: false, round };
}
function movePress(source: number | "mouse", x: number, y: number): void {
  if (hold?.source === source && Math.hypot(x - hold.x, y - hold.y) > 12) hold = null;
}
function updatePress(): void {
  if (!hold) return;
  if (hold.round !== round || !canPress()) { hold = null; return; }
  if (hold.guided) { game.keepGuideVisible(); return; }
  if (!hold.guided && ms() - hold.at >= HOLD_MS) {
    hold.guided = true;
    game.guidePiece(hold.piece);
  }
}
function endPress(source: number | "mouse", x: number, y: number): void {
  if (hold?.source !== source) return;
  movePress(source, x, y);
  updatePress();
  const press = hold;
  hold = null;
  if (!press || ui.pointerOver() || render.pickPiece(x, y) !== press.piece) return;
  if (!press.guided) game.tapPiece(press.piece);
}
// Ignore the synthetic mouse event that follows a touch.
onPointerButton((e) => {
  if (e.button !== 0 || ms() - lastTouch < 600) return;
  if (e.pressed) beginPress("mouse", e.x, e.y);
  else endPress("mouse", e.x, e.y);
});
onPointerMove((x, y) => movePress("mouse", x, y));
onTouch((e) => {
  if (!e.primary || e.control) return;
  lastTouch = ms();
  if (e.phase === "start") beginPress(e.id, e.x, e.y);
  else if (e.phase === "move") movePress(e.id, e.x, e.y);
  else if (e.phase === "end") endPress(e.id, e.x, e.y);
  else if (hold?.source === e.id) hold = null;
});

// -- the frame ----------------------------------------------------------------------------------
onUpdate(__l10nRender((dt) => {
  render.applyLook(look());
  game.tick();
  updatePress();
  audio.pollBeds();
  buildUi();
  render.update(dt);
}));

// localization-runtime:menu
import { installLanguageMenu as __installLanguageMenu } from "./l10n/menu.js";
__installLanguageMenu(true);
