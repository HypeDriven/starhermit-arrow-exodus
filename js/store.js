/* Arrow Exodus — persistence: versioned, checksummed local save document.
 * Never stores credentials or tokens. Browser global: window.AXStore.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AXStore = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var SAVE_VERSION = 1;
  var KEY = 'arrowexodus.save.v1';
  var LB_KEY = 'arrowexodus.leaderboards.v1';

  var DEFAULT_SETTINGS = {
    music: 0.6, effects: 0.9, ambience: 0.5, voice: 0.8,
    muted: false, captions: false,
    graphicsTier: 'auto',       // quality preset: auto | low | balanced | high | ultra ('medium' = balanced)
    graphics: {},               // per-category overrides + render_scale, adaptive, show_fps (js/gfx.js)
    theme: 'foundry',
    reducedMotion: false,
    highContrast: false,
    colorPalette: 'standard',   // standard | high-visibility
    largeText: false,
    leftHanded: false,
    haptics: true,
    boardMirror: false,         // always-visible DOM board
    confirmExits: false         // timing assistance: tap a piece twice to launch
  };

  function defaultProgress() {
    return {
      tutorialDone: {},        // lessonId -> true
      journeyStars: {},        // levelId -> 0..3
      journeyBest: {},         // levelId -> score
      collectionDone: {},      // board number -> true
      challengeBest: {},       // challengeId -> score
      dailiesDone: {},         // dateStr -> score
      endlessBest: 0,
      achievements: {},        // key -> unlockedAtMs
      stats: { rounds: 0, wins: 0, exits: 0, bestCombo: 0, flawlessWins: 0, playMs: 0 },
      cosmetics: { theme: 'foundry' }
    };
  }

  function checksum(str) { // FNV-1a, decimal string
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }

  function migrate(doc) {
    // v1 is current; older shapes are upgraded field-by-field here.
    if (!doc || typeof doc !== 'object') return null;
    if (doc.v > SAVE_VERSION) return null; // future format: don't clobber
    doc.v = SAVE_VERSION;
    doc.settings = Object.assign({}, DEFAULT_SETTINGS, doc.settings || {});
    var dp = defaultProgress();
    var prev = doc.progress || {};
    // nested objects merge field-by-field so a partial older save can
    // never leave counters undefined (which would turn into NaN)
    doc.progress = Object.assign(dp, prev);
    doc.progress.collectionDone = Object.assign({}, prev.collectionDone);
    doc.progress.stats = Object.assign({ rounds: 0, wins: 0, exits: 0, bestCombo: 0, flawlessWins: 0, playMs: 0 },
      prev.stats || {});
    doc.progress.cosmetics = Object.assign({ theme: 'foundry' }, prev.cosmetics || {});
    return doc;
  }

  function fresh() {
    return { v: SAVE_VERSION, settings: Object.assign({}, DEFAULT_SETTINGS), progress: defaultProgress() };
  }

  var memoryFallback = null; // used when localStorage is unavailable

  // Parses a wrapped {sum, payload} string into a migrated doc; null if the
  // checksum fails or the shape is unrecognizable. Used for both the local
  // cache and the cloud mirror (remote-preferred load goes through here).
  function loadRaw(raw) {
    if (raw == null) return null;
    try {
      var doc = JSON.parse(raw);
      if (!doc || doc.sum !== checksum(doc.payload)) return null; // corrupt
      return migrate(JSON.parse(doc.payload));
    } catch (e) { return null; }
  }

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
    if (raw == null && memoryFallback) raw = memoryFallback;
    var doc = loadRaw(raw);
    return doc || fresh();
  }

  function save(doc) {
    doc.v = SAVE_VERSION;
    var payload = JSON.stringify(doc);
    var wrapped = JSON.stringify({ sum: checksum(payload), payload: payload });
    memoryFallback = wrapped;
    try { localStorage.setItem(KEY, wrapped); } catch (e) { /* memory fallback keeps session */ }
    if (root.AXPlatform && typeof root.AXPlatform.onLocalSave === 'function')
      root.AXPlatform.onLocalSave(wrapped); // host adapter mirrors to the cloud slot
  }

  // Another device saved the cloud slot since this one loaded it: combine the
  // two documents so neither side's progress is lost. Every record keeps the
  // better value (stars, best scores, counters), unlock maps are unioned, and
  // this device's settings win (they are what the player is looking at).
  function mergeDocs(remote, local) {
    var r = migrate(remote ? JSON.parse(JSON.stringify(remote)) : null);
    var l = migrate(local ? JSON.parse(JSON.stringify(local)) : null);
    if (!r) return l || fresh();
    if (!l) return r;
    var rp = r.progress, lp = l.progress, out = l;
    function maxMap(a, b) {
      var m = {}, k;
      for (k in a) m[k] = a[k];
      for (k in b) m[k] = typeof b[k] === 'number' && typeof m[k] === 'number' ? Math.max(m[k], b[k]) : (m[k] || b[k]);
      return m;
    }
    ['tutorialDone', 'journeyStars', 'journeyBest', 'collectionDone', 'challengeBest', 'dailiesDone'].forEach(function (k) {
      out.progress[k] = maxMap(rp[k] || {}, lp[k] || {});
    });
    // achievements keep the earliest unlock time
    var ach = {}, key;
    for (key in rp.achievements) ach[key] = rp.achievements[key];
    for (key in lp.achievements) ach[key] = ach[key] ? Math.min(ach[key], lp.achievements[key]) : lp.achievements[key];
    out.progress.achievements = ach;
    out.progress.endlessBest = Math.max(rp.endlessBest || 0, lp.endlessBest || 0);
    var st = {};
    Object.keys(Object.assign({}, rp.stats, lp.stats)).forEach(function (k) {
      st[k] = Math.max(Number(rp.stats[k]) || 0, Number(lp.stats[k]) || 0);
    });
    out.progress.stats = st;
    return out;
  }

  // ---------- leaderboards (local; host adapter may sync) ----------
  function loadBoards() {
    try {
      var raw = localStorage.getItem(LB_KEY);
      return raw ? JSON.parse(raw) : { entries: [] };
    } catch (e) { return { entries: [] }; }
  }
  function saveBoards(b) {
    try { localStorage.setItem(LB_KEY, JSON.stringify(b)); } catch (e) {}
  }

  // Ties: higher score, then fewer invalid actions, then lower elapsed,
  // then stable session id. Returns sorted copy.
  function sortEntries(entries) {
    return entries.slice().sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if ((a.invalid || 0) !== (b.invalid || 0)) return (a.invalid || 0) - (b.invalid || 0);
      if ((a.durationMs || 0) !== (b.durationMs || 0)) return (a.durationMs || 0) - (b.durationMs || 0);
      return String(a.sessionId).localeCompare(String(b.sessionId));
    });
  }

  return {
    SAVE_VERSION: SAVE_VERSION,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    load: load, save: save, fresh: fresh, migrate: migrate,
    checksum: checksum, loadRaw: loadRaw, mergeDocs: mergeDocs,
    loadBoards: loadBoards, saveBoards: saveBoards, sortEntries: sortEntries
  };
});
