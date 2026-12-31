(function () {
  // Bumped whenever the offline sketch build changes, so the browser
  // doesn't keep a stale cache after we regenerate the sketches.
  var SKETCH_VERSION = 'r24'; // r24: 63 Costa Rican species and six redraws (#114), 83 mostly
                              // South African species (#116), Snowy Owl and Northern Shrike (#115).
                              // r23: 33 species for PA (#91) and New Zealand (#105), White-throated Sparrow flight pose (#102).
                              // r22: 73 southeastern US species (birds, frogs, insects, mammals, bats) (#103).
                              // r21: add Rusty Blackbird (Euphagus carolinus).
                              // r20: add Tui (Prosthemadera novaeseelandiae).
                              // r18: Middle Spotted Woodpecker flight pose fixed (#81).
                              // r16: Black-billed Magpie (#60).
                              // r15: 64 new Australian species (BirdNET-Go
                              // station list) + fox/frog non-bird detections.
                              // r14: silhouette masks for the 466 European
                              // (eBird DE) species so the collage can place
                              // them. r13: 2K House Sparrow flight + House Wren
                              // (both poses). r12: 2K House Sparrow perched.
  // Cache-bust for /api/img - bump whenever a bird gets re-rendered via
  // /api/regen or whenever you need every CF DC to drop its cached copy.
  // Cloudflare keys on the full URL incl. query, so bumping this is
  // equivalent to a global cache purge for /api/img. (caches.default
  // .delete() in the worker only affects ONE colo at a time, so a
  // versioned URL is the only reliable way to invalidate everywhere.)
  var IMG_VERSION = 'r24'; // r24: 63 Costa Rican species and six redraws (#114), 83 mostly
                           // South African species (#116), Snowy Owl and Northern Shrike (#115).
                           // r23: 33 species for PA (#91) and New Zealand (#105), White-throated Sparrow flight pose (#102).
                           // r22: 73 southeastern US species (birds, frogs, insects, mammals, bats) (#103).
                           // r21: add Rusty Blackbird (Euphagus carolinus).
                           // r20: add Tui (Prosthemadera novaeseelandiae).
                           // r18: Middle Spotted Woodpecker flight pose fixed (#81).
                           // r16: Black-billed Magpie (#60).
                           // r15: 64 new Australian species (BirdNET-Go
                           // station list) + fox/frog non-bird detections.
                           // r14: European (eBird DE) species masks land in
                           // the collage. r13: 2K House Sparrow flight + House
                           // Wren art - drop every cached copy. r12: 2K Sparrow
                           // perched.

  // ===========================================================================
  // BirdNET-Go adapter (Home Assistant build)
  // ===========================================================================
  // The original AvianVisitors frontend talks to BirdNET-Pi through the PHP
  // shims under ./avian/api/. This build is served as static files from Home
  // Assistant's /config/www and reads a BirdNET-Go instance's REST API v2
  // directly from the browser instead (BirdNET-Go ships permissive CORS by
  // default, and /api/v2/detections + /api/v2/analytics are public routes).
  //
  // To keep the rest of this file byte-comparable with upstream, the legacy
  // call sites are left intact and fetchJson() (defined further down, next to
  // the DATA cache) recognises the old birdnet-api.php / wiki.php URLs and
  // dispatches them here. Images come from the bundled ./assets/ folder;
  // audio comes from BirdNET-Go's /api/v2/audio/:id.
  //
  // Endpoint map (PHP action -> BirdNET-Go):
  //   stats       -> analytics/species/summary (all + last 7d) + species/daily (today)
  //   lifelist    -> analytics/species/summary
  //   recent N<=24h -> analytics/species/daily for today (+ yesterday), summing
  //                  the hourly_counts buckets that intersect the rolling window
  //   recent 7d   -> analytics/species/summary?start_date=<7d ago>
  //   recent ALL  -> analytics/species/summary
  //   activity    -> analytics/species/daily per covered date (max 7 days back),
  //                  keeping per-hour buckets for the stats heatmap
  //   timeseries  -> analytics/time/daily + analytics/species/diversity
  //                  + analytics/time/distribution/hourly
  //   firstseen   -> derived from the lifelist (sorted by first_heard desc)
  //   species     -> detections?queryType=search (exact sci-name filter client-side)
  //   wiki        -> en.wikipedia.org REST summary, fetched directly (CORS-open)

  var AV_CFG = window.AV_CONFIG || {};

  // ---- i18n runtime ----
  // Defined up front so it's available to every init-time and render-time
  // consumer below. Translation tables self-register into window.HABIRD_I18N
  // (one file per language under homeassistant/www/i18n/; the card build
  // inlines them all, the standalone page loads en + the detected language).
  // `en` is the complete key set and the fallback for every other language.
  var I18N = (typeof window !== 'undefined' && window.HABIRD_I18N) || { en: {} };
  // Resolve the active language once. Priority:
  //   1. explicit config override (AV_CFG.language)
  //   2. Home Assistant UI language (hass.language / hass.locale.language)
  //   3. navigator.language (standalone page)
  //   4. 'en'
  // The locale the user asked for (config -> hass -> browser), before any
  // fallback to the translation tables. Intl formatting keeps this tag, so
  // a locale with no translation table (en-GB, de, ...) retains its native
  // number/date/clock formatting exactly as before i18n; only the *strings*
  // fall back to English.
  function requestedLocale() {
    var hass = AV_CFG.__getHass && AV_CFG.__getHass();
    return String(AV_CFG.language
      || (hass && (hass.language || (hass.locale && hass.locale.language)))
      || (typeof navigator !== 'undefined' && navigator.language)
      || 'en');
  }
  function resolveLocale() {
    var want = requestedLocale().toLowerCase();  // 'pt-BR' -> 'pt-br'
    if (I18N[want]) return want;
    var base = want.split('-')[0];
    if (I18N[base]) return base;
    return 'en';
  }
  var LOCALE = resolveLocale();   // key into I18N ('da', 'en', ...)
  // Tag for the Intl.* APIs (used from Step 2): the requested locale,
  // guarded once against malformed tags (a bad config value would make
  // every toLocaleString throw RangeError).
  var BCP47 = (function () {
    var tag = requestedLocale();
    try { new Intl.NumberFormat(tag); return tag; } catch (e) { return 'en'; }
  })();
  // Wikipedia language subdomain for the active locale (used from Step 3).
  // Derive from the base subtag ('pt-br' -> 'pt'), with a small override
  // map for wikis whose code differs from the UI-language code (Norwegian
  // Bokmal/Nynorsk both live on no.wikipedia.org). 'en' means "current
  // behaviour" (English Wikipedia + English external link), so with no
  // hass.language (the test env) this stays byte-identical to before.
  var WIKI_LANG_OVERRIDES = { nb: 'no', nn: 'no' };
  var WIKI_LANG = (function () {
    var base = String(LOCALE || 'en').split('-')[0];
    return WIKI_LANG_OVERRIDES[base] || base || 'en';
  })();
  // Translate a key, falling back to the en table, then the key itself.
  // {name} placeholders are filled from the optional params object.
  function tt(key, params) {
    var table = I18N[LOCALE] || {};
    var en = I18N.en || {};
    var s = (key in table) ? table[key] : (en[key] != null ? en[key] : key);
    if (params) s = s.replace(/\{(\w+)\}/g, function (_, k) { return params[k] == null ? '' : params[k]; });
    return s;
  }
  // Relative-time formatter. Intl.RelativeTimeFormat localizes "5m ago",
  // "2d ago", ... for non-English locales. English is deliberately NOT
  // routed through it: the card's own compact "5m ago" wording is kept
  // byte-identical to the pre-i18n literals (RTF would say "5 min. ago").
  // So RTF stays null while the strings are English - i.e. whenever no
  // translation table matched (LOCALE='en') or Intl is unavailable - and
  // every site falls back to its plain-English string in that case.
  var RTF = null;
  try {
    if (LOCALE !== 'en' && typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) {
      RTF = new Intl.RelativeTimeFormat(BCP47, { numeric: 'always', style: 'short' });
    }
  } catch (e) { RTF = null; }
  // Format "<n> <unit> ago" via RTF when available, else the supplied
  // English fallback string. `unit` is an Intl RelativeTimeFormat unit
  // ('second'|'minute'|'hour'|'day'); the value is negated (past).
  function relTimeAgo(n, unit, enFallback) {
    if (RTF) { try { return RTF.format(-n, unit); } catch (e) {} }
    return enFallback;
  }
  // One DOM pass over the static template: data-i18n -> textContent,
  // data-i18n-html -> innerHTML (trusted rich strings), data-i18n-aria ->
  // aria-label, data-i18n-placeholder -> placeholder. The English literal
  // stays in the markup too (readable source + a no-JS default).
  // If a key resolves to itself (no table carried it - e.g. the i18n files
  // failed to load), keep the inline English literal rather than stamping
  // the raw key over it.
  function localizeStaticDom() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      var k = el.getAttribute('data-i18n'), v = tt(k);
      if (v !== k) el.textContent = v;
    });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      var k = el.getAttribute('data-i18n-html'), v = tt(k);
      if (v !== k) el.innerHTML = v;
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      var k = el.getAttribute('data-i18n-aria'), v = tt(k);
      if (v !== k) el.setAttribute('aria-label', v);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      var k = el.getAttribute('data-i18n-placeholder'), v = tt(k);
      if (v !== k) el.setAttribute('placeholder', v);
    });
  }
  if (typeof document !== 'undefined') localizeStaticDom();
  // Test hook: expose the resolved locale + helpers so the jsdom suite can
  // assert the fallback anchor (resolveLocale() === 'en' with no
  // hass.language) without reaching into this closure. Harmless in prod.
  try {
    window.__habirdI18n = { resolveLocale: resolveLocale, t: tt, get locale() { return LOCALE; }, get bcp47() { return BCP47; }, get wikiLang() { return WIKI_LANG; } };
  } catch (e) {}

  // '' -> same host the dashboard is served from, port 8080 (the stock
  // alexbelgium app (add-on) exposes BirdNET-Go there on the HA box itself).
  var BG_BASE = (AV_CFG.birdnetGoUrl || '').replace(/\/+$/, '') ||
    (location.protocol + '//' + location.hostname + ':8080');
  // Perched at/above this best-in-window confidence, flying below it.
  var SIT_CONFIDENCE = (typeof AV_CFG.sitConfidence === 'number') ? AV_CFG.sitConfidence : 0.90;

  function bgUrl(path) { return BG_BASE + '/api/v2' + path; }

  // ---- Bird Card Proxy (#73) ----
  // The optional habird_proxy integration
  // (github.com/adamoberley/HABirdDashboard-proxy) serves BirdNET-Go's API
  // on HA's own origin, so the card works anywhere HA does - remote, VPN,
  // https - with audio. When it's loaded, route EVERY BirdNET-Go call
  // through it (unless the card sets proxy: false): reads and audio via
  // hass.fetchWithAuth, the live stream via an HA signed URL. BirdNET-Go's
  // own token lives in the integration, so api_token isn't sent from here.
  var PROXY_BASE = '/api/habird_proxy';
  function proxyHass() {
    var h = AV_CFG.proxy !== false && AV_CFG.__getHass && AV_CFG.__getHass();
    var comps = (h && h.config && h.config.components) || [];
    return (h && h.fetchWithAuth && comps.indexOf('habird_proxy') >= 0) ? h : null;
  }
  var PROXY_MODE = !!proxyHass();
  if (PROXY_MODE) BG_BASE = PROXY_BASE;

  // ---- API token (Private Mode) ----
  // BirdNET-Go's "Private Mode" (Security.PrivateMode, mid-2026+) locks the
  // ENTIRE v2 API behind login - every unauthenticated request 401s, even
  // the previously-public detections/analytics routes this adapter relies
  // on. api_token carries a personal token minted in BirdNET-Go's own
  // settings; when set, every request that touches the BirdNET-Go API
  // (reads AND the review write-back) rides an Authorization: Bearer
  // header. This is the ONLY place that header gets added - Wikipedia,
  // Xeno-Canto and Home Assistant fetches call the platform fetch()
  // directly (see bgWiki, the XC helpers below, and haJson further down)
  // and never see it. With no token set this is a transparent passthrough.
  function bgFetch(url, opts) {
    opts = opts || {};
    if (PROXY_MODE && url.indexOf(PROXY_BASE + '/') === 0) {
      // HA login instead of BirdNET-Go's token (the proxy adds that).
      return proxyHass().fetchWithAuth(url, opts);
    }
    if (!AV_CFG.apiToken) return fetch(url, opts);
    var headers = {}, k;
    for (k in (opts.headers || {})) headers[k] = opts.headers[k];
    headers.Authorization = 'Bearer ' + AV_CFG.apiToken;
    var merged = {};
    for (k in opts) merged[k] = opts[k];
    merged.headers = headers;
    return fetch(url, merged);
  }

  function getCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }
  // Write-back: review a detection ('correct' | 'false_positive').
  // BirdNET-Go's CSRF guard is the stateless double-submit pattern: the
  // X-CSRF-Token header must equal the `csrf` cookie BirdNET-Go set. The
  // card never mints that cookie itself, so a write needs a path where
  // BirdNET-Go's own cookie reaches us: Bird Card Proxy (it does the CSRF
  // dance server-side), or a BirdNET-Go served on this page's own origin
  // (a same-origin reverse proxy). A cross-origin direct URL can't carry
  // cookies at all, so it's refused up front with a pointer to the proxy.
  function bgReview(id, verified) {
    if (PROXY_MODE) {
      // The proxy handles BirdNET-Go's CSRF check server-side (and only
      // lets HA admins write).
      return bgFetch(PROXY_BASE + '/api/v2/detections/' + encodeURIComponent(id) + '/review', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verified: verified, correct: verified }),
      }).then(function (r) { return r.ok ? r : Promise.reject(r.status); });
    }
    var sameOrigin = BG_BASE.indexOf(location.protocol + '//' + location.host) === 0 ||
      BG_BASE.charAt(0) === '/';
    if (!sameOrigin) return Promise.reject('needs-proxy');
    var headers = { 'Content-Type': 'application/json' };
    var tok = getCookie('csrf');
    if (tok) headers['X-CSRF-Token'] = tok;
    // Field name: BirdNET-Go's public API reference documents this
    // route (POST /detections/:id/review) but not its request body -
    // and the Apr 2026 release renamed the SEARCH response's verdict
    // field 'verified' -> 'correct'. Send both; BirdNET-Go ignores
    // unknown JSON fields, so this reads correctly on either side of
    // the rename without needing to sniff the server version first.
    return bgFetch(BG_BASE + '/api/v2/detections/' + encodeURIComponent(id) + '/review', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: headers,
      body: JSON.stringify({ verified: verified, correct: verified }),
    }).then(function (r) { return r.ok ? r : Promise.reject(r.status); });
  }

  // ---- Audio boost ----
  // Detection clips are quiet; an HTMLAudio element caps at 1.0, so the
  // boost routes playback through WebAudio: gain (configurable dB) into a
  // compressor so the louder signal limits instead of clipping. Needs
  // CORS-clean audio (crossOrigin=anonymous; BirdNET-Go's media endpoints
  // send permissive CORS, and the proxy is same-origin anyway).
  var _boostCtx = null;
  // Private Mode: a plain `<audio src>` can never carry the Authorization
  // header BirdNET-Go now requires (see bgFetch) - clip playback would 401
  // even with a correctly configured api_token, unlike the spectrogram
  // decode path (bgAudioFetch) which already goes through fetch(). Only
  // detour through a fetched blob when a token is actually configured -
  // the common (no token) case keeps the cheap direct <audio src>, and
  // reuses bgAudioFetch's 503+Retry-After retry for free.
  function makeAudio(url) {
    var audio = new Audio();
    var db = +AV_CFG.audioBoostDb || 0;
    if (db > 0) audio.crossOrigin = 'anonymous';
    // Through the proxy, the clip request needs HA's login header too.
    if (AV_CFG.apiToken || PROXY_MODE) {
      // Deliberately never revoke this object URL: the 'emptied' event
      // (the obvious hook) fires as part of the same load algorithm that
      // sets audio.src in the first place, which would revoke the blob
      // before the browser ever fetches it. Rows also keep their <audio>
      // around after playback ends so the user can replay without
      // re-fetching (see the 'ended' handler above), so there's no safe
      // "done with this clip" moment short of the element being GC'd -
      // one clip's worth of blob per play is an acceptable trade for
      // Private Mode installs actually being able to play clips at all.
      //
      // iOS only lets an element play if a tap touched it. The tap is over
      // by the time the clip arrives, so load() the still-empty element now;
      // that is enough for WebKit to allow play() later.
      try { audio.load(); } catch (e) {}
      // play() before there is a src is rejected by WebKit once the src
      // arrives (#118), so callers wait for this first.
      audio.srcReady = bgAudioFetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      }).then(function (blob) {
        audio.src = URL.createObjectURL(blob);
        audio.srcReady = null;
      });
      audio.srcReady.catch(function () {
        // Surface the same failure state a bare <audio src> 401/404 would -
        // existing 'error' listeners (e.g. the play button's "missing"
        // state) still fire even though this never touched audio.src.
        try { audio.dispatchEvent(new Event('error')); } catch (e2) {}
      });
    } else {
      audio.src = url;
    }
    if (db > 0) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        try {
          if (!_boostCtx) _boostCtx = new Ctx();
          if (_boostCtx.state === 'suspended') _boostCtx.resume();
          var srcNode = _boostCtx.createMediaElementSource(audio);
          var gain = _boostCtx.createGain();
          gain.gain.value = Math.pow(10, db / 20);
          var comp = _boostCtx.createDynamicsCompressor();
          srcNode.connect(gain);
          gain.connect(comp);
          comp.connect(_boostCtx.destination);
        } catch (e) { /* boost is best-effort; the element still plays */ }
      }
    }
    return audio;
  }

  function bgJson(path) {
    return bgFetch(bgUrl(path), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); });
  }
  // Short-TTL memo so one refreshAll() fan-out (stats + lifelist + recent +
  // firstseen all want the species summary) costs one HTTP request, while a
  // later poll still refetches. Failed promises are evicted immediately so
  // a transient error doesn't get cached for the TTL.
  var _bgMemo = {};
  function bgMemoJson(path, ttlMs) {
    ttlMs = ttlMs || 10000;
    var hit = _bgMemo[path];
    var now = Date.now();
    if (hit && (now - hit.t) < ttlMs) return hit.p;
    var p = bgJson(path);
    _bgMemo[path] = { t: now, p: p };
    p.catch(function () {
      if (_bgMemo[path] && _bgMemo[path].p === p) delete _bgMemo[path];
    });
    return p;
  }

  // Local-time YYYY-MM-DD (toISOString would shift the date in any
  // timezone west of UTC; BirdNET-Go's dates are server-local).
  function bgDateStr(d) {
    return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) +
      '-' + (d.getDate() < 10 ? '0' : '') + d.getDate();
  }

  // analytics/species/summary row -> the legacy lifelist/recent species shape.
  function bgSummaryRow(r) {
    return {
      sci: r.scientific_name,
      com: r.common_name,
      n: +r.count || 0,
      best_conf: +r.max_confidence || 0,
      first_seen: r.first_heard || null,   // "YYYY-MM-DD HH:MM:SS"
      last_seen: r.last_heard || null,
    };
  }

  function bgLifelist() {
    return bgMemoJson('/analytics/species/summary').then(function (rows) {
      var species = (rows || []).map(bgSummaryRow);
      species.sort(function (a, b) { return (a.first_seen || '').localeCompare(b.first_seen || ''); });
      return { species: species, as_of: new Date().toISOString() };
    });
  }

  // Species heard in the rolling window. Windows longer than a day use the
  // day-granular species summary; windows up to 24h are rebuilt from the
  // per-day hourly_counts buckets of today (and yesterday when the window
  // crosses midnight), so 1H/12H/24H stay rolling rather than calendar-day.
  // Hour-bucket resolution means the window edge is fuzzy by up to an hour -
  // fine for a collage sized by relative counts.
  function bgRecent(hours) {
    var now = new Date();
    if (hours > 24) {
      var path = '/analytics/species/summary';
      if (hours < 1000000) {
        path += '?start_date=' + bgDateStr(new Date(now.getTime() - hours * 3600000)) +
          '&end_date=' + bgDateStr(now);
      }
      return bgMemoJson(path).then(function (rows) {
        var species = (rows || []).map(bgSummaryRow);
        species.sort(function (a, b) { return (b.last_seen || '').localeCompare(a.last_seen || ''); });
        return { hours: hours, species: species, as_of: now.toISOString() };
      });
    }
    var windowStart = now.getTime() - hours * 3600000;
    var days = [bgDateStr(now)];
    var dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (windowStart < dayStart) days.push(bgDateStr(new Date(now.getTime() - 86400000)));
    return Promise.all(days.map(function (d) {
      // rows:null marks a FAILED fetch (vs an empty day) - if every day
      // failed the API is unreachable and the whole call must reject so
      // the 'auto' data-source routing can fall back to HA history.
      return bgMemoJson('/analytics/species/daily?date=' + d)
        .then(function (rows) { return { date: d, rows: rows || [] }; },
              function () { return { date: d, rows: null }; });
    })).then(function (perDay) {
      if (perDay.every(function (d) { return d.rows === null; })) {
        return Promise.reject('daily summary unreachable');
      }
      var bySci = {};
      perDay.forEach(function (day) {
        // Hour buckets for this date, as ms epochs, to test window overlap.
        var p = day.date.split('-');
        var dayBase = new Date(+p[0], +p[1] - 1, +p[2]).getTime();
        (day.rows || []).forEach(function (r) {
          var inWin = 0;
          var counts = r.hourly_counts || [];
          for (var h = 0; h < 24; h++) {
            var bStart = dayBase + h * 3600000;
            // Count a bucket if any part of it lies inside [windowStart, now].
            if (bStart + 3600000 > windowStart && bStart <= now.getTime()) {
              inWin += +counts[h] || 0;
            }
          }
          if (!inWin) return;
          var lastSeen = r.latest_heard ? (day.date + ' ' + r.latest_heard) : null;
          var rec = bySci[r.scientific_name];
          if (!rec) {
            bySci[r.scientific_name] = {
              sci: r.scientific_name,
              com: r.common_name,
              n: inWin,
              best_conf: +r.max_confidence || 0,
              last_seen: lastSeen,
            };
          } else {
            rec.n += inWin;
            rec.best_conf = Math.max(rec.best_conf, +r.max_confidence || 0);
            if (lastSeen && (!rec.last_seen || lastSeen > rec.last_seen)) rec.last_seen = lastSeen;
          }
        });
      });
      var species = Object.keys(bySci).map(function (k) { return bySci[k]; });
      species.sort(function (a, b) { return (b.last_seen || '').localeCompare(a.last_seen || ''); });
      // Older BirdNET-Go builds omit max_confidence from the daily
      // summary; backfill from the all-time species summary (memoized -
      // stats/lifelist fetch it anyway) so the sit/fly rule has a real
      // best-in-window... best-available confidence to work with.
      if (species.some(function (s) { return !s.best_conf; })) {
        return bgMemoJson('/analytics/species/summary').then(function (rows) {
          var bySci2 = {};
          (rows || []).forEach(function (r) { bySci2[r.scientific_name] = +r.max_confidence || 0; });
          species.forEach(function (s) {
            if (!s.best_conf && bySci2[s.sci]) s.best_conf = bySci2[s.sci];
          });
          return { hours: hours, species: species, as_of: now.toISOString() };
        }).catch(function () {
          return { hours: hours, species: species, as_of: now.toISOString() };
        });
      }
      return { hours: hours, species: species, as_of: now.toISOString() };
    });
  }

  // Per-species hourly activity for the stats heatmap: rows of
  // { sci, com, n, byHour[24] } where byHour buckets are hour-of-day.
  // Windows up to a day count only buckets inside the rolling window;
  // longer windows (7D/ALL) aggregate hour-of-day over the last 7 days -
  // the daily-summary endpoint is per-date, so wider spans would mean a
  // fetch per day. Past days never change, so they memo on a long TTL
  // and the steady-state poll only refetches today's summary.
  function bgActivity(hours) {
    var now = new Date();
    var winHours = Math.min(hours, 7 * 24);
    var windowStart = now.getTime() - winHours * 3600000;
    var todayStr = bgDateStr(now);
    var dates = [];
    for (var off = 0; off < 8; off++) {
      var base = new Date(now.getFullYear(), now.getMonth(), now.getDate() - off);
      if (base.getTime() + 86400000 <= windowStart) break;
      dates.push(bgDateStr(base));
    }
    return Promise.all(dates.map(function (d) {
      // rows:null marks a FAILED fetch (vs an empty day) - see bgRecent.
      return bgMemoJson('/analytics/species/daily?date=' + d, d === todayStr ? 10000 : 600000)
        .then(function (rows) { return { date: d, rows: rows || [] }; },
              function () { return { date: d, rows: null }; });
    })).then(function (perDay) {
      if (perDay.every(function (d) { return d.rows === null; })) {
        return Promise.reject('daily summary unreachable');
      }
      var bySci = {};
      perDay.forEach(function (day) {
        var p = day.date.split('-');
        var dayBase = new Date(+p[0], +p[1] - 1, +p[2]).getTime();
        (day.rows || []).forEach(function (r) {
          var counts = r.hourly_counts || [];
          for (var h = 0; h < 24; h++) {
            var n = +counts[h] || 0;
            if (!n) continue;
            // Count a bucket if any part of it lies inside [windowStart, now].
            var bStart = dayBase + h * 3600000;
            if (bStart + 3600000 <= windowStart || bStart > now.getTime()) continue;
            var rec = bySci[r.scientific_name];
            if (!rec) {
              rec = bySci[r.scientific_name] = {
                sci: r.scientific_name, com: r.common_name,
                n: 0, byHour: new Array(24).fill(0),
              };
            }
            rec.n += n;
            rec.byHour[h] += n;
          }
        });
      });
      var species = Object.keys(bySci).map(function (k) { return bySci[k]; });
      species.sort(function (a, b) { return b.n - a.n; });
      return { hours: hours, win_hours: winHours, species: species, as_of: now.toISOString() };
    });
  }

  function bgStats() {
    var now = new Date();
    var weekStart = bgDateStr(new Date(now.getTime() - 7 * 86400000));
    return Promise.all([
      bgMemoJson('/analytics/species/summary'),
      bgMemoJson('/analytics/species/daily?date=' + bgDateStr(now)).catch(function () { return []; }),
      bgMemoJson('/analytics/species/summary?start_date=' + weekStart + '&end_date=' + bgDateStr(now))
        .catch(function () { return []; }),
    ]).then(function (parts) {
      var all = parts[0] || [], today = parts[1] || [], week = parts[2] || [];
      function sumCounts(rows) {
        return rows.reduce(function (a, r) { return a + (+r.count || 0); }, 0);
      }
      // "Last hour" = the current clock-hour's bucket across all species.
      // (The PHP shim used a rolling 60 minutes; hour-bucket precision is
      // the best the daily-summary endpoint offers and reads the same.)
      var hr = now.getHours();
      var lastHour = today.reduce(function (a, r) {
        return a + (+((r.hourly_counts || [])[hr]) || 0);
      }, 0);
      var started = null;
      all.forEach(function (r) {
        var d = (r.first_heard || '').slice(0, 10);
        if (d && (!started || d < started)) started = d;
      });
      return {
        totals: { detections: sumCounts(all), species: all.length },
        today: { detections: sumCounts(today), species: today.length },
        last_hour: { detections: lastHour },
        week: { detections: sumCounts(week), species: week.length },
        started: started,
        as_of: now.toISOString(),
      };
    });
  }

  function bgFirstseen(limit) {
    return bgLifelist().then(function (j) {
      var rows = j.species.slice().sort(function (a, b) {
        return (b.first_seen || '').localeCompare(a.first_seen || '');
      }).slice(0, limit || 10).map(function (s) {
        return { sci: s.sci, com: s.com, first_seen: s.first_seen, total: s.n };
      });
      return { species: rows, as_of: new Date().toISOString() };
    });
  }

  function bgTimeseries(days) {
    days = days || 30;
    var now = new Date();
    var start = bgDateStr(new Date(now.getTime() - (days - 1) * 86400000));
    var end = bgDateStr(now);
    var range = '?start_date=' + start + '&end_date=' + end;
    return Promise.all([
      bgMemoJson('/analytics/time/daily' + range).catch(function () { return null; }),
      bgMemoJson('/analytics/species/diversity' + range).catch(function () { return null; }),
      bgMemoJson('/analytics/time/distribution/hourly' + range).catch(function () { return null; }),
    ]).then(function (parts) {
      // All three null = the API is unreachable (not just sparse data):
      // reject so 'auto' routing can fall back to HA history.
      if (!parts[0] && !parts[1] && !parts[2]) {
        return Promise.reject('analytics unreachable');
      }
      var byDate = {};
      (((parts[0] || {}).data) || []).forEach(function (r) {
        byDate[r.date] = { date: r.date, detections: +r.count || 0, species: 0 };
      });
      (((parts[1] || {}).data) || []).forEach(function (r) {
        if (!byDate[r.date]) byDate[r.date] = { date: r.date, detections: 0, species: 0 };
        byDate[r.date].species = +r.unique_species || 0;
      });
      var daily = Object.keys(byDate).sort().map(function (k) { return byDate[k]; });
      var by_hour = (parts[2] || []).map(function (r) {
        return { hour: +r.hour, detections: +r.count || 0 };
      });
      return { days: days, daily: daily, by_hour: by_hour, as_of: now.toISOString() };
    });
  }

  // DetectionResponse.source changed from a plain string to an object
  // {id, type, displayName} in BirdNET-Go's Aug 2026 release (per the API
  // docs, unauthenticated clients only ever get the anonymized id form
  // either way - full displayName needs an authenticated request). Route
  // every read of a detection's source through here so it resolves to a
  // display string regardless of which shape the server sends.
  function sourceDisplayName(source) {
    if (source == null) return '';
    if (typeof source === 'string') return source;
    return source.displayName || source.id || '';
  }

  // Per-species detail: the detection list that powers the modal's
  // Recordings section. queryType=search matches sci OR common name with
  // LIKE, so re-filter to the exact scientific name (keeps subspecies and
  // similarly-named species out). `file` carries the BirdNET-Go detection
  // ID - everything downstream treats it as an opaque audio key.
  function bgSpecies(sci) {
    return Promise.all([
      bgMemoJson('/detections?queryType=search&search=' + encodeURIComponent(sci) + '&numResults=100', 30000),
      bgLifelist(),
    ]).then(function (parts) {
      var dets = ((parts[0] || {}).data || []).filter(function (d) {
        return d.scientificName === sci;
      }).map(function (d) {
        return { d: d.date, t: d.time, file: String(d.id), conf: +d.confidence || 0, src: sourceDisplayName(d.source) };
      });
      var row = parts[1].species.filter(function (s) { return s.sci === sci; })[0] || {};
      return {
        sci: sci,
        summary: {
          com: row.com || null,
          total: row.n || dets.length,
          first_seen: row.first_seen || null,
          last_seen: row.last_seen || null,
          best_conf: row.best_conf || null,
        },
        detections: dets,
      };
    });
  }

  // Fetch a Wikipedia summary for a scientific name. The query key is the
  // Latin name (language-independent), and most non-English wikis carry a
  // redirect from it that the summary endpoint follows - so the localized
  // article can usually be fetched directly. Tries `lang` first, then
  // falls back to English on any 404 / network error / empty extract.
  // Returns { extract, title, lang, url } (title/url reflect the wiki the
  // extract actually came from). With lang omitted or 'en' this is the
  // original English-only behaviour.
  function bgWiki(sci, lang) {
    var L = lang || 'en';
    var tryLang = function (code) {
      return fetch('https://' + code + '.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(sci))
        .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
        .then(function (j) {
          if (!j.extract) return Promise.reject('empty');
          return {
            extract: j.extract,
            title: j.title || null,
            lang: code,
            url: (j.content_urls && j.content_urls.desktop && j.content_urls.desktop.page) || null,
          };
        });
    };
    return (L !== 'en')
      ? tryLang(L).catch(function () { return tryLang('en'); })
      : tryLang('en');
  }

  // BirdNET-Go serves each detection's clip at /api/v2/audio/:id.
  function bgAudioUrl(fileId) {
    return bgUrl('/audio/' + encodeURIComponent(fileId));
  }

  // Extended-capture clips answer 503 + Retry-After while BirdNET-Go is
  // still writing the file to disk. Wait the advertised delay (capped at
  // 10s so a bad/huge header can't hang the UI) and retry exactly once;
  // a second failure (or a 503 with no Retry-After) falls through to the
  // caller's existing error handling unchanged. Used for the spectrogram
  // decode fetches only - playback itself goes through a plain <audio>
  // element (see makeAudio), which can't retry a load this way.
  function bgAudioFetch(url) {
    return bgFetch(url).then(function (r) {
      if (r.status !== 503) return r;
      var ra = parseFloat(r.headers.get('Retry-After'));
      var wait = Math.min((ra > 0 ? ra : 1), 10) * 1000;
      return new Promise(function (res) { setTimeout(res, wait); })
        .then(function () { return bgFetch(url); });
    });
  }

  // Latest clip for a species (the atlas cards' play button). Resolved
  // lazily on first play and cached - the legacy recording.php?sci= shim
  // did this lookup server-side.
  var _speciesAudioCache = {};
  function resolveSpeciesAudio(sci) {
    if (_speciesAudioCache[sci]) return _speciesAudioCache[sci];
    var p = bgJson('/detections?queryType=search&search=' + encodeURIComponent(sci) + '&numResults=5')
      .then(function (j) {
        var hit = ((j || {}).data || []).filter(function (d) {
          return d.scientificName === sci;
        })[0];
        if (!hit) throw new Error('no recording');
        return bgAudioUrl(hit.id);
      });
    p.catch(function () {
      if (_speciesAudioCache[sci] === p) delete _speciesAudioCache[sci];
    });
    return (_speciesAudioCache[sci] = p);
  }

  // ---- Reference call (Xeno-Canto) ----
  // A canonical example call/song for a species, fetched from the
  // Xeno-Canto v3 API so it can be compared against BirdNET-Go's own
  // captures. This is a DIFFERENT thing from resolveSpeciesAudio above:
  // that returns what your mic recorded, this returns a clean reference.
  // Needs a free API key (AV_CFG.xenoCantoKey); the feature stays hidden
  // without one. v3 sends `access-control-allow-origin: *`, so the
  // browser can query it directly - no server proxy needed. Cached per
  // species (resolved metadata, including the playable audio URL).
  var _refCallCache = {};
  function refCallEnabled() { return !!(AV_CFG && AV_CFG.xenoCantoKey); }
  function _xcLenSeconds(s) {
    // XC `length` is "m:ss" (or occasionally bare seconds).
    if (s == null) return 0;
    s = String(s);
    if (s.indexOf(':') >= 0) {
      var a = s.split(':');
      return (+a[0] || 0) * 60 + (+a[1] || 0);
    }
    return +s || 0;
  }
  function _xcHttps(u) {
    // XC returns protocol-relative URLs (//xeno-canto.org/...).
    if (!u) return '';
    return u.indexOf('//') === 0 ? 'https:' + u : u;
  }
  // Fetch the XC API with bounded retry on 429 (rate limit) + transient
  // 5xx, honoring Retry-After. XC throttles free keys, so without this a
  // burst of taps makes some calls fail with a bare "unavailable".
  function _xcFetchWithRetry(url, attempt) {
    attempt = attempt || 0;
    return fetch(url).then(function (r) {
      if ((r.status === 429 || (r.status >= 500 && r.status < 600)) && attempt < 3) {
        var ra = parseFloat(r.headers.get('Retry-After'));
        var wait = (ra > 0 ? ra : Math.pow(2, attempt)) * 1000;  // ~1s, 2s, 4s
        return new Promise(function (res) { setTimeout(res, wait); })
          .then(function () { return _xcFetchWithRetry(url, attempt + 1); });
      }
      if (!r.ok) throw new Error('xc-http-' + r.status);
      return r.json();
    });
  }
  function resolveReferenceCall(sci) {
    if (!refCallEnabled()) return Promise.reject(new Error('no key'));
    if (_refCallCache[sci]) return _refCallCache[sci];
    var parts = String(sci).trim().split(/\s+/);
    // v3 query tags: gen:<genus> sp:<species>. Quote to keep them exact.
    var q = 'gen:"' + (parts[0] || '') + '"';
    if (parts[1]) q += ' sp:"' + parts[1] + '"';
    var url = 'https://xeno-canto.org/api/3/recordings?query='
      + encodeURIComponent(q) + '&key=' + encodeURIComponent(AV_CFG.xenoCantoKey);
    var p = _xcFetchWithRetry(url, 0)
      .then(function (j) {
        var recs = (j && j.recordings) || [];
        // Rank: real audio file first, then call/song over other types,
        // then short clips (<=30s), then best quality (q 'A' beats 'E').
        var scored = recs.filter(function (r) { return r && r.file; }).map(function (r) {
          var t = (r.type || '').toLowerCase();
          var len = _xcLenSeconds(r.length);
          return {
            r: r,
            pref: /\b(call|song)\b/.test(t) ? 0 : 1,
            shortish: (len > 0 && len <= 30) ? 0 : 1,
            qual: (r.q || 'E').charAt(0).toUpperCase()
          };
        });
        scored.sort(function (a, b) {
          return (a.pref - b.pref) || (a.shortish - b.shortish)
            || (a.qual < b.qual ? -1 : a.qual > b.qual ? 1 : 0);
        });
        // Return a ranked CANDIDATE LIST so playback can fall through to
        // the next recording if one won't play in the browser. Kept wide
        // (15) because high-volume species can have many in-browser-
        // unplayable files before a good one.
        var cands = scored.slice(0, 15).map(function (s) {
          var r = s.r;
          return {
            url: _xcHttps(r.file), page: _xcHttps(r.url), rec: r.rec || '',
            lic: _xcHttps(r.lic), type: r.type || '', q: r.q || '', id: r.id || ''
          };
        });
        if (!cands.length) throw new Error('no recording');
        return cands;
      });
    // Don't cache failures - a later open should retry (transient/quota).
    p.catch(function () { if (_refCallCache[sci] === p) delete _refCallCache[sci]; });
    return (_refCallCache[sci] = p);
  }

  // ---- Fallback data source: HA history of the BirdNET-Go MQTT sensors ----
  // BirdNET-Go's MQTT support gives each microphone a Home Assistant device
  // with "Scientific Name" / "Last Species" / "Confidence" sensors that
  // update on every detection. The sensors only hold the LATEST detection,
  // but HA's recorder keeps their state history - so the detection stream
  // (time + species + confidence) can be rebuilt from /api/history and
  // aggregated client-side into everything the views need. Used when
  // BirdNET-Go's REST API isn't reachable from the browser (dataSource
  // 'auto', the default) or when forced with dataSource 'ha'.
  //
  // Limits vs the REST API: no audio clips (recordings never travel over
  // MQTT), and history only reaches back as far as HA's recorder retention
  // (default ~10 days) - the ALL window and life list show that span.

  function haAvailable() {
    var hass = AV_CFG.__getHass && AV_CFG.__getHass();
    return !!((hass && hass.callApi) || AV_CFG.haToken || (AV_CFG.wall || {}).haToken);
  }
  // GET against HA's REST API ('states', 'history/period/...') - through
  // the card's authenticated hass connection when present, else a
  // long-lived token (static-page install).
  function haApi(path) {
    var hass = AV_CFG.__getHass && AV_CFG.__getHass();
    if (hass && hass.callApi) return Promise.resolve(hass.callApi('GET', path));
    var token = AV_CFG.haToken || (AV_CFG.wall || {}).haToken;
    if (!token) return Promise.reject('no HA access');
    return fetch('/api/' + path, {
      cache: 'no-store',
      headers: { 'Authorization': 'Bearer ' + token },
    }).then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); });
  }
  var _haMemo = {};
  function haMemo(key, ttlMs, make) {
    var hit = _haMemo[key];
    var now = Date.now();
    if (hit && (now - hit.t) < ttlMs) return hit.p;
    var p = make();
    _haMemo[key] = { t: now, p: p };
    p.catch(function () { if (_haMemo[key] && _haMemo[key].p === p) delete _haMemo[key]; });
    return p;
  }

  // How far back history-mode data reaches (bounded by HA's recorder
  // retention, default 10 days - fetching further just returns less).
  function hhDays() { return Math.max(1, +AV_CFG.historyDays || 10); }

  // The MQTT sensor trios, one per microphone. Explicit via AV_CFG.haSensors
  // (a list of *_scientific_name entity ids) or discovered by suffix. This
  // also picks up BirdNET-Go's native HA MQTT auto-discovery sensors
  // (shipped Jan 2026, e.g. via the alexbelgium add-on's mqtt_auto_config)
  // without any change - they publish the same *_scientific_name /
  // *_confidence suffix convention as a manually-wired MQTT sensor.
  //
  // Each returned set carries `offline`: true when the scientific-name
  // sensor's current HA state is 'unavailable' or 'unknown' - the state
  // native discovery's device availability topic flips it to when the
  // source (RTSP stream, USB mic, ...) drops. The mic stays listed (its
  // history is never dropped - hhJoinHistory already ignores unavailable/
  // unknown readings when it walks that history, offline or not) but
  // callers can use the flag to exclude it from "is everything live"
  // checks. `offline` is false when we have no current-state info to
  // judge from (the AV_CFG.haSensors override without a live hass).
  function hhSensorSets() {
    // Feeder-visit sensors (see vvSensorIds below) share the
    // *_scientific_name suffix but are a different stream - never count
    // a camera sighting as a microphone call.
    var skip = {};
    vvSensorIds().forEach(function (id) { skip[id] = 1; });
    function fromIds(ids, stateOf) {
      stateOf = stateOf || function () { return null; };
      return ids.filter(function (id) { return /_scientific_name$/.test(id) && !skip[id]; })
        .map(function (id) {
          var st = stateOf(id);
          return {
            sci: id,
            conf: id.replace(/_scientific_name$/, '_confidence'),
            com: id.replace(/_scientific_name$/, '_last_species'),
            offline: st === 'unavailable' || st === 'unknown',
          };
        });
    }
    var hass = AV_CFG.__getHass && AV_CFG.__getHass();
    var stateOfHass = (hass && hass.states)
      ? function (id) { return hass.states[id] && hass.states[id].state; }
      : null;
    if (AV_CFG.haSensors && AV_CFG.haSensors.length) {
      return Promise.resolve(fromIds(AV_CFG.haSensors, stateOfHass));
    }
    if (hass && hass.states) return Promise.resolve(fromIds(Object.keys(hass.states), stateOfHass));
    return haMemo('states', 60000, function () { return haApi('states'); })
      .then(function (all) {
        var byId = {};
        (all || []).forEach(function (e) { byId[e.entity_id] = e.state; });
        return fromIds((all || []).map(function (e) { return e.entity_id; }),
          function (id) { return byId[id]; });
      });
  }

  // The currently-offline microphones (see hhSensorSets' `offline` flag).
  // Resolves [] (never rejects) with no HA connection or no discovered
  // sensors, so callers can use it unconditionally to drive a UI note.
  function hhOfflineMics() {
    if (!haAvailable()) return Promise.resolve([]);
    return hhSensorSets().then(function (sets) {
      return sets.filter(function (s) { return s.offline; });
    }).catch(function () { return []; });
  }
  // A sensor entity's display name, preferring HA's own entity-name
  // formatter (hass.formatEntityName, added in HA 2026.6) over the raw
  // entity id - it follows the user's HA naming/language settings the
  // same way the picker itself does. Falls back to '' (not the id) so
  // callers can tell "no nicer name available" apart from a real one and
  // keep their own current behaviour in that case.
  function haEntityLabel(hass, id) {
    try {
      var st = hass && hass.states && hass.states[id];
      if (st && typeof hass.formatEntityName === 'function') {
        return hass.formatEntityName(st) || '';
      }
    } catch (e) { /* fall through to '' below */ }
    return '';
  }

  function hhFmtTs(ms) {
    var d = new Date(ms);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  // Detection events, oldest first: [{t(ms), sci, com, conf(0..1)}].
  // 'short' covers the rolling-24h windows on a fresh TTL; 'long' covers
  // lifelist/stats/charts on a slower one. One event per confidence-sensor
  // update (confidence differs detection to detection, so back-to-back
  // detections of the SAME species still register as separate events),
  // joined with the species names in force at that moment; species changes
  // the confidence stream missed count too.
  function hhEvents(kind) {
    var ttl = kind === 'short' ? 10000 : 240000;
    return haMemo('events:' + kind, ttl, function () {
      var sinceMs = kind === 'short'
        ? Date.now() - 25 * 3600000
        : Date.now() - hhDays() * 86400000;
      return hhSensorSets().then(function (sets) {
        if (!sets.length) return Promise.reject('no BirdNET-Go MQTT sensors found');
        return hhJoinHistory(sets, sinceMs);
      });
    });
  }

  // Fetch the HA history of the given sensor trios and join it back into
  // a detection-event stream. Shared by the microphone source above and
  // the feeder-visit source below - same sensors, same join.
  function hhJoinHistory(sets, sinceMs) {
    var ids = [];
    sets.forEach(function (s) { ids.push(s.sci, s.conf, s.com); });
    var path = 'history/period/' + new Date(sinceMs).toISOString() +
      '?filter_entity_id=' + encodeURIComponent(ids.join(',')) +
      '&end_time=' + encodeURIComponent(new Date().toISOString()) +
      '&minimal_response&no_attributes';
    return haApi(path).then(function (hist) {
      // hist: one array per entity; its first row carries entity_id,
      // later rows are minimal {state, last_changed}.
      var byId = {};
      (hist || []).forEach(function (rows) {
        if (rows && rows.length) byId[rows[0].entity_id] = rows;
      });
      function timeline(id) {
        var out = [];
        (byId[id] || []).forEach(function (r) {
          var st = r.state;
          if (st == null || st === '' || st === 'unknown' || st === 'unavailable' || st === 'None') return;
          var t = Date.parse(r.last_changed || r.last_updated);
          if (!isNaN(t)) out.push({ t: t, v: st });
        });
        out.sort(function (a, b) { return a.t - b.t; });
        return out;
      }
      function toConf(v) {
        var n = parseFloat(v);
        if (isNaN(n)) return 0;
        return n > 1 ? n / 100 : n;   // sensor publishes percent
      }
      // MQTT fans one detection out to three sensors within a few ms, but
      // HA can record them up to ~2 s apart. Two detections can also be
      // published < 2 s apart (two species in one audio chunk), so a
      // species change is paired with its NEAREST name / confidence change
      // inside that window - never "the latest value up to t + 2 s", which
      // handed the first bird the second one's name and counted it twice
      // (#104).
      var JITTER = 2000;
      function firstAtOrAfter(tl, t) {          // binary search, tl sorted by t
        var lo = 0, hi = tl.length;
        while (lo < hi) {
          var mid = (lo + hi) >> 1;
          if (tl[mid].t < t) lo = mid + 1; else hi = mid;
        }
        return lo;
      }
      function nearestIdx(tl, t) {             // nearest entry within JITTER, or -1
        var i = firstAtOrAfter(tl, t), best = -1, bestD = JITTER + 1;
        [i - 1, i].forEach(function (k) {
          if (k < 0 || k >= tl.length) return;
          var d = Math.abs(tl[k].t - t);
          if (d < bestD) { bestD = d; best = k; }
        });
        return best;
      }
      function lastAtOrBefore(tl, t) {         // index of the value in force at t, or -1
        return firstAtOrAfter(tl, t + 1) - 1;
      }
      var events = [];
      sets.forEach(function (s) {
        var confs = timeline(s.conf);
        var scis = timeline(s.sci);
        var coms = timeline(s.com);
        function comFor(sc) {
          var k = nearestIdx(coms, sc.t);
          if (k < 0) k = lastAtOrBefore(coms, sc.t);   // name unchanged since earlier
          return (k >= 0 && coms[k].v) || sc.v;
        }
        // Each species change claims its nearest confidence change.
        var claimedBy = {}, confOf = {};
        scis.forEach(function (sc, j) {
          var k = nearestIdx(confs, sc.t);
          if (k >= 0 && claimedBy[k] == null) { claimedBy[k] = j; confOf[j] = k; }
        });
        confs.forEach(function (c, k) {
          var j = claimedBy[k];
          // Unclaimed: a repeat detection of the species already in force
          // (no look-ahead, so a later species can't take it).
          if (j == null) j = lastAtOrBefore(scis, c.t);
          if (j < 0) return;
          var sc = scis[j];
          events.push({ t: c.t, sci: sc.v, com: comFor(sc), conf: toConf(c.v) });
        });
        // A species change whose confidence never changed (the same value
        // twice in a row records no new state) is still a detection.
        scis.forEach(function (sc, j) {
          if (confOf[j] != null) return;
          var k = lastAtOrBefore(confs, sc.t + JITTER);
          events.push({ t: sc.t, sci: sc.v, com: comFor(sc),
            conf: toConf(k >= 0 ? confs[k].v : null) });
        });
      });
      events.sort(function (a, b) { return a.t - b.t; });
      return events;
    });
  }

  // ---- Feeder visits (optional second detection stream) ----
  // A feeder camera (e.g. an LLM Vision automation) can publish sightings
  // as the same BirdNET-style MQTT sensor trio a microphone gets
  // (*_scientific_name / *_confidence / *_last_species). AV_CFG.visitsSensors
  // lists those *_scientific_name entity ids; their HA history is rebuilt
  // with the same joiner as the microphones and blended into the collage
  // tooltips, atlas cards and detail modal as per-species "visits" beside
  // the audio "calls". Never auto-discovered - a camera sensor picked up
  // by the microphone discovery would double-count every sighting as a
  // call, so hhSensorSets excludes these ids explicitly.
  function vvSensorIds() {
    var v = AV_CFG.visitsSensors;
    if (!v) return [];
    if (typeof v === 'string') v = v.split(',');
    if (!v.map) return [];
    return v.map(function (s) { return String(s).trim(); })
      .filter(function (s) { return /_scientific_name$/.test(s); });
  }
  function vvEnabled() { return vvSensorIds().length > 0 && haAvailable(); }
  function vvSensorSets() {
    return vvSensorIds().map(function (id) {
      return {
        sci: id,
        conf: id.replace(/_scientific_name$/, '_confidence'),
        com: id.replace(/_scientific_name$/, '_last_species'),
      };
    });
  }
  function vvEvents(kind) {
    var ttl = kind === 'short' ? 10000 : 240000;
    return haMemo('visits:' + kind, ttl, function () {
      var sinceMs = kind === 'short'
        ? Date.now() - 25 * 3600000
        : Date.now() - hhDays() * 86400000;
      return hhJoinHistory(vvSensorSets(), sinceMs);
    });
  }
  // Windowed per-species visit counts, keyed by lowercased scientific AND
  // common name so a camera stream that publishes only one of the two
  // still joins onto the audio species rows.
  function vvRecent(hours) {
    var since = hours >= 1000000 ? 0 : Date.now() - hours * 3600000;
    return vvEvents(hours <= 24 ? 'short' : 'long').then(function (ev) {
      var by = {};
      hhAgg(ev, since).forEach(function (r) {
        by[String(r.sci).toLowerCase()] = r;
        if (r.com) by[String(r.com).toLowerCase()] = r;
      });
      return { hours: hours, bySci: by, as_of: new Date().toISOString() };
    });
  }

  // Collapse events at/after sinceMs into the species rows the views expect.
  function hhAgg(events, sinceMs) {
    var by = {};
    events.forEach(function (e) {
      if (e.t < sinceMs) return;
      var r = by[e.sci];
      if (!r) r = by[e.sci] = { sci: e.sci, com: e.com, n: 0, best_conf: 0, _f: e.t, _l: e.t };
      r.n++;
      if (e.conf > r.best_conf) r.best_conf = e.conf;
      if (e.t < r._f) r._f = e.t;
      if (e.t >= r._l) { r._l = e.t; r.com = e.com; }
    });
    return Object.keys(by).map(function (k) {
      var r = by[k];
      r.first_seen = hhFmtTs(r._f);
      r.last_seen = hhFmtTs(r._l);
      delete r._f; delete r._l;
      return r;
    });
  }

  function hhRecent(hours) {
    var kind = hours <= 24 ? 'short' : 'long';
    var since = hours >= 1000000 ? 0 : Date.now() - hours * 3600000;
    return hhEvents(kind).then(function (ev) {
      var species = hhAgg(ev, since);
      species.sort(function (a, b) { return (b.last_seen || '').localeCompare(a.last_seen || ''); });
      return { hours: hours, species: species, as_of: new Date().toISOString() };
    });
  }

  // Per-species hourly activity from the MQTT event stream - same shape
  // and 7-day cap as bgActivity.
  function hhActivity(hours) {
    var winHours = Math.min(hours, 7 * 24);
    var since = Date.now() - winHours * 3600000;
    return hhEvents(hours <= 24 ? 'short' : 'long').then(function (ev) {
      var by = {};
      ev.forEach(function (e) {
        if (e.t < since) return;
        var r = by[e.sci];
        if (!r) r = by[e.sci] = { sci: e.sci, com: e.com, n: 0, byHour: new Array(24).fill(0) };
        r.n++;
        r.byHour[new Date(e.t).getHours()]++;
        r.com = e.com;
      });
      var species = Object.keys(by).map(function (k) { return by[k]; });
      species.sort(function (a, b) { return b.n - a.n; });
      return { hours: hours, win_hours: winHours, species: species, as_of: new Date().toISOString() };
    });
  }

  function hhLifelist() {
    return hhEvents('long').then(function (ev) {
      var species = hhAgg(ev, 0);
      species.sort(function (a, b) { return (a.first_seen || '').localeCompare(b.first_seen || ''); });
      return { species: species, as_of: new Date().toISOString() };
    });
  }

  function hhFirstseen(limit) {
    return hhLifelist().then(function (j) {
      var rows = j.species.slice().sort(function (a, b) {
        return (b.first_seen || '').localeCompare(a.first_seen || '');
      }).slice(0, limit || 10).map(function (s) {
        return { sci: s.sci, com: s.com, first_seen: s.first_seen, total: s.n };
      });
      return { species: rows, as_of: new Date().toISOString() };
    });
  }

  function hhStats() {
    return hhEvents('long').then(function (ev) {
      var now = new Date();
      var dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      function tally(since) {
        var n = 0, sp = {};
        ev.forEach(function (e) { if (e.t >= since) { n++; sp[e.sci] = 1; } });
        return { detections: n, species: Object.keys(sp).length };
      }
      var all = tally(0), today = tally(dayStart), week = tally(now.getTime() - 7 * 86400000);
      return {
        totals: all,
        today: today,
        last_hour: { detections: tally(now.getTime() - 3600000).detections },
        week: week,
        started: ev.length ? hhFmtTs(ev[0].t).slice(0, 10) : null,
        as_of: now.toISOString(),
      };
    });
  }

  function hhTimeseries(days) {
    days = days || 30;
    return hhEvents('long').then(function (ev) {
      var byDate = {}, byHour = new Array(24).fill(0);
      ev.forEach(function (e) {
        var key = hhFmtTs(e.t).slice(0, 10);
        var d = byDate[key];
        if (!d) d = byDate[key] = { date: key, detections: 0, _sp: {} };
        d.detections++;
        d._sp[e.sci] = 1;
        byHour[new Date(e.t).getHours()]++;
      });
      var daily = Object.keys(byDate).sort().map(function (k) {
        var d = byDate[k];
        return { date: d.date, detections: d.detections, species: Object.keys(d._sp).length };
      });
      return {
        days: days,
        daily: daily,
        by_hour: byHour.map(function (n, h) { return { hour: h, detections: n }; }),
        as_of: new Date().toISOString(),
      };
    });
  }

  function hhSpecies(sci) {
    return hhEvents('long').then(function (ev) {
      var mine = ev.filter(function (e) { return e.sci === sci; });
      var agg = hhAgg(mine, 0)[0] || {};
      var dets = mine.slice().reverse().slice(0, 100).map(function (e) {
        var ts = hhFmtTs(e.t);
        // file:'' - audio clips don't travel over MQTT; the modal's play
        // buttons no-op and the rows still show time + confidence.
        return { d: ts.slice(0, 10), t: ts.slice(11), file: '', conf: e.conf };
      });
      return {
        sci: sci,
        summary: {
          com: agg.com || null,
          total: agg.n || 0,
          first_seen: agg.first_seen || null,
          last_seen: agg.last_seen || null,
          best_conf: agg.best_conf || null,
        },
        detections: dets,
      };
    });
  }

  // ---- Static illustration resolver ----
  // The PHP cutout.php walked illustration -> photo-cutout -> Wikipedia
  // fallbacks server-side. Served statically, the <img> itself walks the
  // chain instead: start at the bundled illustration and step down on
  // each onerror. data-fb tracks the step so a missing file can't loop.
  function assetSrc(sci, pose) {
    return './assets/illustrations/' + slugify(sci) + (pose === 2 ? '-2' : '') + '.png';
  }
  window.__birdImgErr = function (img) {
    var slug = img.getAttribute('data-slug');
    var step = +(img.getAttribute('data-fb') || 0);
    img.setAttribute('data-fb', String(step + 1));
    if (!slug) { img.onerror = null; img.style.visibility = 'hidden'; return; }
    if (step === 0) {
      // Flight illustration missing -> perched illustration.
      img.src = './assets/illustrations/' + slug + '.png';
    } else if (step === 1) {
      // No illustration at all -> background-removed photo cutout.
      img.src = './assets/cutouts/' + slug + '.png';
    } else {
      // Nothing bundled for this species - hide rather than show the
      // browser's broken-image glyph. (Deliberately NOT falling back to
      // BirdNET-Go's photo proxy: photos break the kachō-e style and
      // have no silhouette masks. The pipeline in avian/scripts
      // generates style-matched art for any species instead.)
      img.onerror = null;
      img.style.visibility = 'hidden';
    }
  };
  // Attribute string for collage/atlas <img> tags built via innerHTML.
  // pose 1 starts at fallback step 1 (its first candidate IS the perched
  // illustration, so a failure should go straight to the photo cutout).
  function birdImgAttrs(sci, pose) {
    return ' data-slug="' + slugify(sci) + '" data-sci="' + esc(sci) +
      '" data-fb="' + (pose === 2 ? 0 : 1) + '" onerror="__birdImgErr(this)"';
  }
  // ======================= end BirdNET-Go adapter ==========================

  // ---- Sliding pill helper ----
  // Each segmented control has a single .seg-pill element that we move via
  // transform/width to whichever button currently has aria-current="true".
  // This gives an iOS-style smooth slide instead of a hard snap.
  function syncPill(container) {
    var pill = container.querySelector('.seg-pill');
    var active = container.querySelector('button[aria-current="true"]');
    if (!pill || !active) return;
    // offsetLeft is relative to the container (we set position:relative on it).
    pill.style.width = active.offsetWidth + 'px';
    pill.style.transform = 'translateX(' + active.offsetLeft + 'px)';
  }

  // Clicking the open space of a segmented toggle (not a specific option)
  // advances to the next available option, cycling. Clicking an option
  // still jumps straight to it - we just synthesize a click on the next
  // button so its existing handler runs.
  function wireToggleAdvance(container) {
    if (!container || container.__advanceWired) return;
    container.__advanceWired = true;
    container.addEventListener('click', function (ev) {
      if (ev.target.closest('button')) return;   // a specific option was clicked
      var btns = [].slice.call(container.querySelectorAll('button')).filter(function (b) {
        return !b.disabled && b.getAttribute('data-unavailable') !== 'true';
      });
      if (btns.length < 2) return;
      var cur = -1;
      for (var i = 0; i < btns.length; i++) {
        if (btns[i].getAttribute('aria-current') === 'true') { cur = i; break; }
      }
      btns[(cur + 1) % btns.length].click();
    });
  }

  // ---- Slider ----
  var views = document.getElementById('views');
  var slider = document.getElementById('slider');
  // Which views this page has (#94). The latest-bird view (#v3) is opt-in:
  // latestView: true (card: latest_view), view: 'latest', or on the static
  // page ?latest / ?view=latest. Without it, its section and switcher
  // button leave the DOM before anything indexes them, so the collage,
  // stats and atlas keep their places and the switcher its three tabs.
  var VIEW_NAMES = ['collage', 'stats', 'atlas', 'latest'];
  var START_VIEW = (function () {
    if (window.AV_CONFIG) {   // static page only: a card never reads the URL
      var m = location.search.match(/[?&]view=([a-z]+)/);
      if (m && VIEW_NAMES.indexOf(m[1]) >= 0) return m[1];
    }
    return VIEW_NAMES.indexOf(AV_CFG.view) >= 0 ? AV_CFG.view : 'collage';
  })();
  var LATEST_ON = AV_CFG.latestView === true || START_VIEW === 'latest' ||
    (!!window.AV_CONFIG && /[?&]latest(=|&|$)/.test(location.search));
  if (!LATEST_ON) {
    var __latestView = document.getElementById('v3');
    if (__latestView) __latestView.parentNode.removeChild(__latestView);
    var __latestBtn = slider.querySelector('button[data-i="3"]');
    if (__latestBtn) __latestBtn.parentNode.removeChild(__latestBtn);
  }
  var btns = [].slice.call(slider.querySelectorAll('button'));
  var winPick = document.getElementById('winPick');

  // Each view's title. The shared static-head shows one of these based on
  // the current view; identical adjacent values mean the title stays put
  // with no fade (collage and stats both say Heard Recently). Titles are
  // resolved through t() lazily (at view-switch time) so translations that
  // load with the app are picked up; a config `title` pins a custom string.
  var VIEW_TITLE_KEYS = ['title.heardRecently', 'title.heardRecently', 'title.avianVisitors', 'title.heardRecently'];
  var CUSTOM_TITLE = null;
  var staticHead = document.querySelector('.static-head');
  var staticTitle = document.getElementById('staticTitle');
  // Card builds pass a `title` key: '' hides the whole title block, a
  // non-empty value pins that custom title across every view (and hides
  // the "your birds" eyebrow - it's an About affordance, not part of a
  // user's chosen heading). Absent key (the static page) keeps the
  // original per-view titles.
  if (AV_CFG && 'title' in AV_CFG) {
    if (!AV_CFG.title) {
      if (staticHead) staticHead.style.display = 'none';
    } else {
      CUSTOM_TITLE = AV_CFG.title;
      if (staticTitle) staticTitle.textContent = AV_CFG.title;
      var __pre = staticHead && staticHead.querySelector('.pre');
      if (__pre) __pre.style.display = 'none';
      // Float the heading over the collage and let the packer treat it
      // as an obstacle - birds nest around the words like they do
      // around the clock (renderCollage measures the h1).
      document.body.classList.add('av-title-overlay');
    }
  }
  function viewTitle(i) {
    return CUSTOM_TITLE != null ? CUSTOM_TITLE : tt(VIEW_TITLE_KEYS[i]);
  }
  // The floated title shares the top row with the window picker. On a
  // narrow display (an iPad in portrait) the centred words run under the
  // pill, so measure the lettering itself (the h1 box spans the full
  // width) and step the title down below the picker when they'd touch
  // (#96). renderCollage calls this before stamping the h1 as an obstacle.
  function fitTitleOverlay() {
    var body = document.body;
    if (!body.classList.contains('av-title-overlay') || !staticTitle || !winPick) return;
    body.classList.remove('av-title-low');
    if (body.classList.contains('av-picker-top') || !winPick.offsetWidth) return;
    var range = staticTitle.ownerDocument.createRange();
    range.selectNodeContents(staticTitle);
    var a = range.getBoundingClientRect(), b = winPick.getBoundingClientRect();
    var M = 8;
    if (a.width && a.left < b.right + M && b.left - M < a.right &&
        a.top < b.bottom + M && b.top - M < a.bottom) {
      body.classList.add('av-title-low');
    }
  }
  function setTitleForView(i) {
    var next = viewTitle(i);
    if (!staticTitle || staticTitle.textContent === next) return;
    // Fade out -> swap text -> fade in. The opacity transition is 240ms;
    // we swap at ~half that so the eye doesn't catch the text change.
    staticHead.classList.add('swap-out');
    setTimeout(function () {
      staticTitle.textContent = next;
      // Force reflow before removing class so the transition restarts.
      void staticHead.offsetWidth;
      staticHead.classList.remove('swap-out');
    }, 220);
  }

  // The views slide horizontally over SLIDE_MS (see .views transition). For
  // stats + atlas we hold the load-in hidden until the slide has essentially
  // settled, so you watch the content populate *in* the view rather than it
  // finishing mid-slide. The lead is a touch under SLIDE_MS so the cascade
  // begins just as the view arrives - no dead pause, still snappy. Collage's
  // bloom reads fine mid-slide, so it starts immediately (no lead). Stats
  // reads as starting a hair slower than atlas, so it gets a shorter lead.
  var SLIDE_MS = 480;
  var SWITCH_LEAD = SLIDE_MS - 100;   // atlas
  var STATS_LEAD = SLIDE_MS - 200;    // stats - begin a touch sooner
  var currentView = 0;                // collage shows first (no go() needed)
  function go(i) {
    i = Math.max(0, Math.min(btns.length - 1, i));
    // Only a genuine view *switch* replays the entrance. go() also fires when
    // a card is expanded (it sets the #sci= hash, which routes through go(2))
    // while already on the atlas - that must not retrigger the load-in.
    var switching = (i !== currentView);
    currentView = i;
    // Stats + atlas drop the shared title so their content gets the full height.
    document.body.classList.toggle('av-view-stats', i === 1);
    document.body.classList.toggle('av-view-atlas', i === 2);
    // The latest-bird view prints its own name heading, so it drops the
    // shared title too (a floated custom title would sit on the bird).
    document.body.classList.toggle('av-view-latest', i === 3);
    views.style.transform = 'translateX(' + (getComputedStyle(views).direction === 'rtl' ? '' : '-') + (i * 100) + '%)';
    btns.forEach(function (b, j) { b.setAttribute('aria-current', j === i ? 'true' : 'false'); });
    syncPill(slider);
    setTitleForView(i);
    if (!switching) return;
    // Replay the view's entrance animation on switch (collage bloom,
    // stats left-to-right, atlas row-by-row).
    if (i === 0) playCollageEntrance();
    else if (i === 1) playStatsEntrance(STATS_LEAD);
    else if (i === 2) playAtlasEntrance(SWITCH_LEAD);
    else if (i === 3) playLatestEntrance(SWITCH_LEAD);
    // The latest view only works (confidence lookup, "ago" tick) while
    // it's the one on screen.
    if (i === 3) renderLatest(); else stopLatestTick();
  }
  btns.forEach(function (b) { b.addEventListener('click', function () { go(+b.dataset.i); }); });

  // ---- Window picker ----
  // Persist selections across reloads so a returning visitor lands on the
  // same view they left. Keys are namespaced so a future schema change
  // can be invalidated by bumping the prefix.
  function readLS(k, fallback) { try { return localStorage.getItem(k) || fallback; } catch (e) { return fallback; } }
  function writeLS(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  // ---- Single-audio coordinator ----
  // Only one source plays at a time across the whole app: atlas-card
  // playback, modal recording playback, and the live stream each call
  // audioClaim(theirStopFn) the moment they start, which stops whatever
  // else was playing, and audioRelease(theirStopFn) when they stop on
  // their own. Keeps "start a new one -> the old one pauses" true even
  // across those three independent players.
  var __audioActiveStop = null;
  function audioClaim(stopSelf) {
    if (__audioActiveStop && __audioActiveStop !== stopSelf) {
      var prev = __audioActiveStop;
      __audioActiveStop = null;
      try { prev(); } catch (e) {}
    }
    __audioActiveStop = stopSelf;
  }
  function audioRelease(stopSelf) {
    if (__audioActiveStop === stopSelf) __audioActiveStop = null;
  }

  // ---- Theme (light / charcoal dark) ----
  // No in-app toggle: the Home Assistant card follows HA's light/dark mode
  // (the card wrapper sets data-theme on the host), and the standalone
  // page follows the OS / browser color scheme.
  function applyTheme(name) {
    if (name === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
  }
  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }
  (function followOsTheme() {
    var mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    applyTheme(mq && mq.matches ? 'dark' : 'light');
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function (e) { applyTheme(e.matches ? 'dark' : 'light'); });
    }
  })();

  // ---- Optional paper colour + texture (config-driven, opt-in) ----
  // paperColor / paperColorDark override --paper per theme; paperTexture lays a
  // faint grayscale fractal-noise grain over the ground so the collage reads
  // like a print on washi rather than flat colour. Blank colour / 0 texture
  // leaves the theme's default --paper untouched. The colour is re-applied
  // whenever data-theme flips (OS scheme on the page, HA dark mode on the card).
  function applyPaperColour() {
    var pc = (currentTheme() === 'dark') ? AV_CFG.paperColorDark : AV_CFG.paperColor;
    if (pc) document.documentElement.style.setProperty('--paper', pc);
    else document.documentElement.style.removeProperty('--paper');
  }
  applyPaperColour();
  if (window.MutationObserver) {
    new MutationObserver(applyPaperColour).observe(
      document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  (function applyPaperTexture() {
    var amt = Math.max(0, Math.min(0.3, +AV_CFG.paperTexture || 0));
    if (amt <= 0 || AV_CFG.paperBg === false) return;   // needs a paper ground
    var svg = "<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'>"
      + "<filter id='p'><feTurbulence type='fractalNoise' baseFrequency='0.9' "
      + "numOctaves='2' stitchTiles='stitch'/>"
      + "<feColorMatrix type='saturate' values='0'/></filter>"
      + "<rect width='180' height='180' filter='url(#p)' opacity='" + amt + "'/></svg>";
    document.body.style.backgroundImage =
      'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
    document.body.style.backgroundRepeat = 'repeat';
  })();

  var winBtns = [].slice.call(winPick.querySelectorAll('button'));
  // "Today" (#85): the calendar day so far, reset at local midnight,
  // rather than the rolling 24 hours (which shows yesterday evening's birds
  // all morning). It's carried as hours-since-midnight in currentHours,
  // re-derived before every fetch, so every data path - the BirdNET-Go
  // API, the live feed and HA's MQTT history - works unchanged.
  var windowToday = false;
  function hoursSinceMidnight() {
    var now = new Date();
    var midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.max((now - midnight) / 3600000, 1 / 60);
  }
  function syncTodayWindow() { if (windowToday) currentHours = hoursSinceMidnight(); }
  // What a fetch was issued for: an in-flight response is dropped if the
  // window changed meanwhile. 'today' rather than its hour count, which
  // grows by the second.
  function windowKey() { return windowToday ? 'today' : currentHours; }
  var savedWindow = readLS('bird:window', '24');
  var currentHours = +savedWindow || 24;
  if (savedWindow === 'today') windowToday = true;
  // Card builds fix the time window from card config and hide the
  // segmented picker - the window is a card setting there, not an
  // on-screen control. 'all', 'today' or any hour count works.
  if (AV_CFG && AV_CFG.windowHours != null && AV_CFG.windowHours !== '') {
    windowToday = AV_CFG.windowHours === 'today';
    currentHours = AV_CFG.windowHours === 'all'
      ? 1000000
      : Math.max(1, +AV_CFG.windowHours || 24);
    if (winPick) winPick.style.display = 'none';
  }
  syncTodayWindow();
  // Card builds: pin the starting view, and optionally hide the
  // collage/stats/atlas selector so a card can BE a single view (one
  // dashboard can then mix a collage card, a stats card, an atlas card).
  // The static page takes the same from config.js view or ?view=.
  var __vi = VIEW_NAMES.indexOf(START_VIEW);
  if (__vi > 0 && __vi < btns.length) go(__vi);
  // A card locked to the latest view (no switcher) can't get back from
  // the atlas, so a #sci= deep link opens the details in place there.
  var LATEST_LOCKED = LATEST_ON && START_VIEW === 'latest' && AV_CFG.viewSelector === false;
  if (AV_CFG && AV_CFG.viewSelector === false && slider) {
    slider.style.display = 'none';
    // Lets the CSS reclaim the picker's clearance (paddings, wall
    // widget insets) when there's no picker to clear.
    document.body.classList.add('av-no-picker');
  }
  if (AV_CFG && AV_CFG.selectorPosition === 'top') {
    document.body.classList.add('av-picker-top');
  }
  winBtns.forEach(function (b) {
    var on = b.dataset.h === 'today' ? windowToday : (!windowToday && +b.dataset.h === currentHours);
    b.setAttribute('aria-current', on ? 'true' : 'false');
  });
  winBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      winBtns.forEach(function (x) { x.setAttribute('aria-current', x === b ? 'true' : 'false'); });
      windowToday = b.dataset.h === 'today';
      currentHours = windowToday ? hoursSinceMidnight() : +b.dataset.h;
      writeLS('bird:window', b.dataset.h);
      syncPill(winPick);
      // Actual data refresh is wired below via refreshRecent().
    });
  });

  // Initial pill placement (after layout settles) + on resize.
  // Atlas sort segmented control - same pill-on-recess pattern.
  var atlasSortEl = document.getElementById('atlasSort');
  var atlasSortBtns = atlasSortEl ? [].slice.call(atlasSortEl.querySelectorAll('button')) : [];
  window.__atlasSort = readLS('bird:atlasSort', 'count');
  atlasSortBtns.forEach(function (b) {
    b.setAttribute('aria-current', (b.dataset.sort === window.__atlasSort) ? 'true' : 'false');
  });
  atlasSortBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      atlasSortBtns.forEach(function (x) { x.setAttribute('aria-current', x === b ? 'true' : 'false'); });
      window.__atlasSort = b.dataset.sort;
      writeLS('bird:atlasSort', window.__atlasSort);
      syncPill(atlasSortEl);
      // Re-render the atlas with new sort, replaying the row-by-row
      // cascade so a filter change reads as a fresh stack load-in.
      renderAtlas(true);
    });
  });

  // Open-space click advances these segmented toggles to the next option.
  wireToggleAdvance(slider);
  wireToggleAdvance(winPick);
  wireToggleAdvance(atlasSortEl);
  wireToggleAdvance(document.getElementById('modalPoseToggle'));
  function syncAllPills() { syncPill(slider); syncPill(winPick); if (atlasSortEl) syncPill(atlasSortEl); }
  // The buttons size from text content; wait for fonts so width is correct.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(syncAllPills);
  }
  // Also sync after layout is definitely done.
  requestAnimationFrame(function () { requestAnimationFrame(syncAllPills); });
  var pillTimer;
  window.addEventListener('resize', function () {
    clearTimeout(pillTimer);
    pillTimer = setTimeout(syncAllPills, 80);
  });

  // ---- Raster-bitmask collage with bird-shaped nesting ----
  // Each species ships a low-res binary alpha mask (cutout_masks.ts) that
  // matches the bird's actual outline. The layout maintains an occupancy
  // grid at viewport resolution; for each tile we spiral outward from the
  // cluster centre and pick the closest position where the tile's mask
  // doesn't overlap any already-placed mask. Result: birds nest into each
  // other's concavities (wing arc cradles tail, etc.) with a small visual
  // gap baked into the mask via Python-side dilation. No bbox overlap, no
  // rectangles touching - actual polygon-aware packing.

  var collage = document.getElementById('collage');
  // DIMS and MASKS (the per-species aspect + silhouette tables) live
  // in the generated masks.js, loaded before this file - keeps this
  // source reviewable and artwork-regen diffs out of the app logic.

  // Tunables - Galliformes-poster-inspired. Raster-mask nesting.
  //
  // Layout discipline: tile areas are NORMALISED against a viewport
  // budget (sum of areas ≈ budgetFrac × vpArea) rather than each tile
  // being clamped to a per-tile maxArea. The old per-tile cap made every
  // loud bird look identical (Anna n=398, Crow n=31 and Phoebe n=26 all
  // hit ceiling and rendered the same size) AND it allowed total area to
  // overflow narrow viewports so birds got dropped off-screen.
  // Normalising fixes both - relative size tracks the relative call
  // ratio, and total area can never exceed what the iterative shrink
  // loop is willing to scale into the viewport.
  //
  // The budget FRACTION is set per render from collageFill + a count
  // offset (see renderCollage), not here.
  function tuning(n) {
    // Count -> area exponent ("size contrast"): how steeply a bird's area
    // grows with its detection count. Lower = sizes stay closer together;
    // higher = the loudest birds dominate. User-tunable via sizeContrast
    // (card slider / config.js). At 0.5 the loudest bird reads a few times
    // bigger than a quiet one without dwarfing the flock; was a fixed 0.65,
    // which made the top few birds feel oversized. At 0 the exponent is 0,
    // so every bird's score is 1 and the flock is drawn essentially uniform.
    var contrast = (typeof AV_CFG.sizeContrast === 'number') ? AV_CFG.sizeContrast : 0.5;
    contrast = Math.max(0, Math.min(0.8, contrast));
    return {
      countExp: contrast,
      // Floor: every species in the dataset must be visible, even
      // n=1. Tracks species count so a tiny rare bird stays
      // recognisable on a crowded plate.
      minTileAreaFrac: n <= 8 ? 0.0100 :
                        n <= 20 ? 0.0075 :
                                  0.0055,
      // Wider clusters for landscape viewports, more so as n grows.
      ellipseAspectBias: 2.1,
    };
  }
  var GRID_STRIDE = 4; // viewport px per occupancy cell; smaller = slower
  var LABEL_GAP_PX = 2; // px between a bird and its name caption (issue #97)
  // Search work (spots tested) allowed for re-packing a captioned flock
  // smaller after the first pass: ~50 ms - plenty of retries for a dozen
  // birds, none to speak of for a hundred.
  var CAPTION_RETRY_WORK = 60000;
  var COLLAGE_PAD = 3; // breathing room (grid cells) around each bird;
                       // eased on narrow screens where birds are smaller.
  // Pose is deterministic in this build: a species sits (perched pose) when
  // its best detection confidence in the current window is >= SIT_CONFIDENCE
  // (config.js, default 0.96), and flies otherwise - a clear, close bird has
  // settled in; a faint maybe is just passing through. Recomputed every
  // render, so a bird "lands" the moment a confident detection arrives.

  // Decode and cache each mask once. Sparse cell-list form (only "on"
  // cells) makes collision tests linear in opaque area, not total area.
  var maskCache = {};
  function loadMask(slug) {
    if (maskCache[slug]) return maskCache[slug];
    var rec = MASKS[slug];
    if (!rec) return null;
    var bytes = atob(rec.bits);
    var w = rec.w, h = rec.h;
    var cells = [];
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var i = y * w + x;
        var b = bytes.charCodeAt(i >> 3);
        if ((b >> (7 - (i & 7))) & 1) cells.push([x, y]);
      }
    }
    // Opaque bounding box in mask cells (x1/y1 exclusive): where the
    // drawn bird actually ends, so a name caption (issue #97) can hang
    // right under the feet/tail instead of under transparent margin.
    var ox0 = w, oy0 = h, ox1 = 0, oy1 = 0;
    for (var ci = 0; ci < cells.length; ci++) {
      var cc = cells[ci];
      if (cc[0] < ox0) ox0 = cc[0]; if (cc[0] + 1 > ox1) ox1 = cc[0] + 1;
      if (cc[1] < oy0) oy0 = cc[1]; if (cc[1] + 1 > oy1) oy1 = cc[1] + 1;
    }
    if (!cells.length) { ox0 = 0; oy0 = 0; ox1 = w; oy1 = h; }
    return (maskCache[slug] = { w: w, h: h, cells: cells,
                                opaque: { x0: ox0, y0: oy0, x1: ox1, y1: oy1 } });
  }

  // BirdNET-Go canonicalises some species to their current name instead
  // of the BirdNET V2.4 label (e.g. Corvus monedula -> Coloeus monedula),
  // so art filed under the other name was never found (#76). Pairs are
  // "V2.4 label": "current name", copied from BirdNET-Go's
  // internal/openfauna/data/aliases.json (tphakala/birdnet-go@5a94fc78),
  // CC BY-NC-SA 4.0 - see THIRD_PARTY_NOTICES.md.
  var TAXON_ALIASES = {
    "Acanthis cabaret": "Acanthis flammea",  // Lesser Redpoll (#105)
    "Accipiter badius": "Tachyspiza badia",
    "Accipiter bicolor": "Astur bicolor",
    "Accipiter cirrocephalus": "Tachyspiza cirrocephala",
    "Accipiter cooperii": "Astur cooperii",
    "Accipiter fasciatus": "Tachyspiza fasciata",
    "Accipiter gentilis": "Astur gentilis",
    "Accipiter gularis": "Tachyspiza gularis",
    "Accipiter hiogaster": "Tachyspiza hiogaster",
    "Accipiter melanoleucus": "Astur melanoleucus",
    "Accipiter minullus": "Tachyspiza minulla",
    "Accipiter novaehollandiae": "Tachyspiza novaehollandiae",
    "Accipiter soloensis": "Tachyspiza soloensis",
    "Accipiter superciliosus": "Microspizias superciliosus",
    "Accipiter tachiro": "Aerospiza tachiro",
    "Accipiter trinotatus": "Tachyspiza trinotata",
    "Accipiter trivirgatus": "Lophospiza trivirgata",
    "Accipiter virgatus": "Tachyspiza virgata",
    "Alophoixus finschii": "Iole finschii",
    "Amblyornis newtoniana": "Prionodura newtoniana",
    "Anthropoides paradiseus": "Grus paradiseus",
    "Anthropoides virgo": "Grus virgo", "Anthus lutescens": "Anthus chii",
    "Antilophia bokermanni": "Chiroxiphia bokermanni",
    "Antilophia galeata": "Chiroxiphia galeata",
    "Anurolimnas fasciatus": "Rufirallus fasciatus",
    "Anurolimnas viridis": "Rufirallus viridis",
    "Apus melba": "Tachymarptis melba",
    "Basileuterus lachrymosus": "Euthlypis lachrymosa",
    "Brachypodius eutilotus": "Microtarsus eutilotus",
    "Brachypodius melanocephalos": "Microtarsus melanocephalos",
    "Brachypodius melanoleucos": "Microtarsus melanoleucos",
    "Brachypodius priocephalus": "Microtarsus priocephalus",
    "Brachypodius urostictus": "Microtarsus urostictus",
    "Bubo coromandus": "Ketupa coromanda", "Bubo lacteus": "Ketupa lactea",
    "Bubo nipalensis": "Ketupa nipalensis",
    "Bubo sumatranus": "Ketupa sumatrana", "Bubulcus ibis": "Ardea ibis",
    "Buceros vigil": "Rhinoplax vigil",
    "Buphagus erythrorynchus": "Buphagus erythroryncha",
    "Burhinus bistriatus": "Hesperoburhinus bistriatus",
    "Burhinus superciliaris": "Hesperoburhinus superciliaris",
    "Cacomantis pallidus": "Heteroscenes pallidus",
    "Calocitta colliei": "Cyanocorax colliei",
    "Calocitta formosa": "Cyanocorax formosus",
    "Calyptorhynchus funereus": "Zanda funerea",
    "Calyptorhynchus latirostris": "Zanda latirostris",
    "Campethera cailliautii": "Campethera maculosa",
    "Cercotrichas barbata": "Tychaedon barbata",
    "Cercotrichas coryphoeus": "Tychaedon coryphoeus",
    "Cercotrichas quadrivirgata": "Tychaedon quadrivirgata",
    "Cercotrichas signata": "Tychaedon signata",
    "Charadrius alexandrinus": "Anarhynchus alexandrinus",
    "Charadrius bicinctus": "Anarhynchus bicinctus",
    "Charadrius collaris": "Anarhynchus collaris",
    "Charadrius dubius": "Thinornis dubius",
    "Charadrius falklandicus": "Anarhynchus falklandicus",
    "Charadrius javanicus": "Anarhynchus javanicus",
    "Charadrius leschenaultii": "Anarhynchus leschenaultii",
    "Charadrius modestus": "Zonibyx modestus",
    "Charadrius montanus": "Anarhynchus montanus",
    "Charadrius morinellus": "Eudromias morinellus",
    "Charadrius nivosus": "Anarhynchus nivosus",
    "Charadrius peronii": "Anarhynchus peronii",
    "Charadrius placidus": "Thinornis placidus",
    "Charadrius tricollaris": "Thinornis tricollaris",
    "Charadrius veredus": "Anarhynchus veredus",
    "Charadrius wilsonia": "Anarhynchus wilsonia",
    "Chloropicus fuscescens": "Dendropicos fuscescens",
    "Chloropicus goertae": "Dendropicos goertae",
    "Chloropicus griseocephalus": "Dendropicos griseocephalus",
    "Chloropicus spodocephalus": "Dendropicos spodocephalus",
    "Cholornis unicolor": "Paradoxornis unicolor",
    "Chrysococcyx basalis": "Chalcites basalis",
    "Chrysococcyx lucidus": "Chalcites lucidus",
    "Chrysococcyx osculans": "Chalcites osculans",
    "Ciccaba albitarsis": "Strix albitarsis",
    "Ciccaba huhula": "Strix huhula",
    "Ciccaba nigrolineata": "Strix nigrolineata",
    "Ciccaba virgata": "Strix virgata",
    "Cicinnurus magnificus": "Diphyllodes magnificus",
    "Cicinnurus respublica": "Diphyllodes respublica",
    "Clytolaema rubricauda": "Heliodoxa rubricauda",
    "Coccothraustes abeillei": "Hesperiphona abeillei",
    "Coccothraustes vespertinus": "Hesperiphona vespertina",
    "Columba larvata": "Aplopelia larvata",
    "Conostoma aemodium": "Paradoxornis aemodius",
    "Coracina caesia": "Ceblepyris caesius",
    "Coracina cinerea": "Ceblepyris cinereus",
    "Coracina pectoralis": "Ceblepyris pectoralis",
    "Corvus dauuricus": "Coloeus dauuricus",
    "Corvus monedula": "Coloeus monedula",
    "Corythaixoides concolor": "Crinifer concolor",
    "Corythaixoides leucogaster": "Crinifer leucogaster",
    "Cossypha anomala": "Dessonornis anomalus",
    "Cossypha archeri": "Dessonornis archeri",
    "Cossypha caffra": "Dessonornis caffer",
    "Cossypha humeralis": "Dessonornis humeralis",
    "Cossypha polioptera": "Sheppardia polioptera",
    "Cracticus quoyi": "Melloria quoyi",
    "Cranioleuca gutturata": "Thripophaga gutturata",
    "Crateroscelis murina": "Origma murina",
    "Crateroscelis robusta": "Origma robusta",
    "Cyornis concretus": "Leucoptilon concretum",
    "Cyornis hoevelli": "Eumyias hoevelli",
    "Dicaeum agile": "Pachyglossa agilis",
    "Dicaeum chrysorrheum": "Pachyglossa chrysorrhea",
    "Dicrurus divaricatus": "Dicrurus adsimilis",
    "Dinopium rafflesii": "Gecinulus rafflesii",
    "Dryobates affinis": "Veniliornis affinis",
    "Dryobates albolarvatus": "Leuconotopicus albolarvatus",
    "Dryobates arizonae": "Leuconotopicus arizonae",
    "Dryobates borealis": "Leuconotopicus borealis",
    "Dryobates callonotus": "Veniliornis callonotus",
    "Dryobates cassini": "Veniliornis cassini",
    "Dryobates dignus": "Veniliornis dignus",
    "Dryobates frontalis": "Veniliornis frontalis",
    "Dryobates fumigatus": "Leuconotopicus fumigatus",
    "Dryobates kirkii": "Veniliornis kirkii",
    "Dryobates lignarius": "Veniliornis lignarius",
    "Dryobates maculifrons": "Veniliornis maculifrons",
    "Dryobates mixtus": "Veniliornis mixtus",
    "Dryobates nigriceps": "Veniliornis nigriceps",
    "Dryobates passerinus": "Veniliornis passerinus",
    "Dryobates spilogaster": "Veniliornis spilogaster",
    "Dryobates stricklandi": "Leuconotopicus stricklandi",
    "Dryobates villosus": "Leuconotopicus villosus",
    "Dryotriorchis spectabilis": "Circaetus spectabilis",
    "Elseyornis melanops": "Thinornis melanops",
    "Eupodotis afra": "Afrotis afra",
    "Eupodotis afraoides": "Afrotis afraoides",
    "Eupodotis ruficrista": "Lophotis ruficrista",
    "Eupodotis vigorsii": "Heterotetrax vigorsii",
    "Glossopsitta concinna": "Trichoglossus concinnus",
    "Habia atrimaxillaris": "Driophlox atrimaxillaris",
    "Habia cristata": "Driophlox cristata",
    "Habia fuscicauda": "Driophlox fuscicauda",
    "Habia gutturalis": "Driophlox gutturalis",
    "Haliaeetus humilis": "Icthyophaga humilis",
    "Haliaeetus ichthyaetus": "Icthyophaga ichthyaetus",
    "Haliaeetus leucogaster": "Icthyophaga leucogaster",
    "Haliaeetus vocifer": "Icthyophaga vocifer",
    "Hapalocrex flaviventer": "Laterallus flaviventer",
    "Herpsilochmus sellowi": "Radinopsyche sellowi",
    "Hydropsalis maculicaudus": "Antiurus maculicaudus",
    "Hyliola regilla": "Pseudacris regilla",
    "Iole indica": "Acritillas indica",
    "Ixobrychus cinnamomeus": "Botaurus cinnamomeus",
    "Ixobrychus dubius": "Botaurus dubius",
    "Ixobrychus eurhythmus": "Botaurus eurhythmus",
    "Ixobrychus exilis": "Botaurus exilis",
    "Ixobrychus flavicollis": "Botaurus flavicollis",
    "Ixobrychus involucris": "Botaurus involucris",
    "Ixobrychus minutus": "Botaurus minutus",
    "Ixobrychus sinensis": "Botaurus sinensis",
    "Lanius corvinus": "Corvinella corvina",
    "Laterallus leucopyrrhus": "Rufirallus leucopyrrhus",
    "Laterallus xenopterus": "Rufirallus xenopterus",
    "Leucolia violiceps": "Ramosomyia violiceps",
    "Lophochroa leadbeateri": "Cacatua leadbeateri",
    "Lybius bidentatus": "Pogonornis bidentatus",
    "Melaenornis silens": "Sigelus silens",
    "Micropygia schomburgkii": "Rufirallus schomburgkii",
    "Milvago chimachima": "Daptrius chimachima",
    "Milvago chimango": "Daptrius chimango",
    "Mirafra affinis": "Plocealauda affinis",
    "Mirafra africana": "Corypha africana",
    "Mirafra apiata": "Corypha apiata",
    "Mirafra assamica": "Plocealauda assamica",
    "Mirafra cantillans": "Mirafra javanica",
    "Mirafra erythrocephala": "Plocealauda erythrocephala",
    "Mirafra erythroptera": "Plocealauda erythroptera",
    "Mirafra fasciolata": "Corypha fasciolata",
    "Mirafra rufocinnamomea": "Amirafra rufocinnamomea",
    "Montifringilla blanfordi": "Pyrgilauda blanfordi",
    "Montifringilla taczanowskii": "Onychostruthus taczanowskii",
    "Musophaga rossae": "Tauraco rossae",
    "Neocossyphus finschi": "Stizorhina finschi",
    "Neocossyphus fraseri": "Stizorhina fraseri",
    "Neopelma chrysolophum": "Protopelma chrysolophum",
    "Nyctibius bracteatus": "Phyllaemulor bracteatus",
    "Ochthoeca diadema": "Silvicultrix diadema",
    "Ochthoeca frontalis": "Silvicultrix frontalis",
    "Ochthoeca jelskii": "Silvicultrix jelskii",
    "Ochthoeca pulchella": "Silvicultrix pulchella",
    "Orocharis saltator": "Hapithus saltator",
    "Otocichla mupinensis": "Turdus mupinensis",
    "Parvipsitta porphyrocephala": "Psitteuteles porphyrocephalus",
    "Parvipsitta pusilla": "Psitteuteles pusillus",
    "Peneothello cyanus": "Melanodryas cyanus",
    "Peneothello sigillata": "Melanodryas sigillata",
    "Phaeomyias murina": "Nesotriccus murinus",
    "Philydor erythrocercum": "Neophilydor erythrocercum",
    "Philydor fuscipenne": "Neophilydor fuscipenne",
    "Phyllomyias burmeisteri": "Acrochordopus burmeisteri",
    "Phyllomyias cinereiceps": "Tyranniscus cinereiceps",
    "Phyllomyias nigrocapillus": "Tyranniscus nigrocapillus",
    "Phyllomyias uropygialis": "Tyranniscus uropygialis",
    "Phylloscartes difficilis": "Pogonotriccus difficilis",
    "Phylloscartes eximius": "Pogonotriccus eximius",
    "Phylloscartes lanyoni": "Pogonotriccus lanyoni",
    "Phylloscartes ophthalmicus": "Pogonotriccus ophthalmicus",
    "Phylloscartes paulista": "Pogonotriccus paulista",
    "Phylloscartes poecilotis": "Pogonotriccus poecilotis",
    "Pitangus lictor": "Philohydor lictor",
    "Platysteira castanea": "Dyaphorophyia castanea",
    "Porzana spiloptera": "Laterallus spiloptera",
    "Psephotus varius": "Psephotellus varius",
    "Pseudeos cardinalis": "Chalcopsitta cardinalis",
    "Psilorhinus morio": "Cyanocorax morio",
    "Psittiparus gularis": "Paradoxornis gularis",
    "Psophocichla litsitsirupa": "Turdus litsitsirupa",
    "Ptilinopus magnificus": "Megaloprepia magnifica",
    "Ptilinopus occipitalis": "Ramphiculus occipitalis",
    "Pycnonotus striatus": "Alcurus striatus",
    // Not in BirdNET-Go's aliases.json; the AOS/eBird genus split (#90).
    "Regulus calendula": "Corthylio calendula",
    "Reinwardtipicus validus": "Chrysocolaptes validus",
    "Rhodothraupis celaeno": "Periporphyrus celaeno",
    "Sakesphorus cristatus": "Sakesphoroides cristatus",
    "Sericornis citreogularis": "Neosericornis citreogularis",
    "Sericornis papuensis": "Aethomyias papuensis",
    "Sinosuthora webbiana": "Suthora webbiana",
    "Spodiornis rusticus": "Haplospiza rustica",
    "Sporophila murallae": "Sporophila americana",
    "Stactolaema olivacea": "Cryptolybia olivacea",
    "Streptopelia chinensis": "Spilopelia chinensis",
    "Streptopelia senegalensis": "Spilopelia senegalensis",
    "Systellura decussata": "Quechuavis decussata",
    "Tauraco leucotis": "Menelikornis leucotis",
    "Tauraco porphyreolophus": "Gallirex porphyreolophus",
    "Telophorus bocagei": "Chlorophoneus bocagei",
    "Telophorus nigrifrons": "Chlorophoneus nigrifrons",
    "Telophorus olivaceus": "Chlorophoneus olivaceus",
    "Telophorus sulfureopectus": "Chlorophoneus sulfureopectus",
    "Tregellasia capito": "Eopsaltria capito",
    "Tumbezia salvini": "Ochthoeca salvini",
    "Urosphena pallidipes": "Hemitesia pallidipes", "noise-us": "Noise"
  };
  var ALIAS_SLUG = {};
  Object.keys(TAXON_ALIASES).forEach(function (k) {
    var a = rawSlug(k), b = rawSlug(TAXON_ALIASES[k]);
    ALIAS_SLUG[a] = b; ALIAS_SLUG[b] = a;
  });
  function rawSlug(sci) {
    return sci.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }
  // The slug every artwork / mask / flight-direction lookup keys on: the
  // reported name's, unless only its alias has art in the library - either
  // direction, so it holds whichever name BirdNET-Go and the art use.
  function slugify(sci) {
    var s = rawSlug(sci);
    if (typeof DIMS === 'undefined' || DIMS[s]) return s;
    var alt = ALIAS_SLUG && ALIAS_SLUG[s];   // undefined if called before init
    return (alt && DIMS[alt]) ? alt : s;
  }
  function aspect(sci) {
    var d = DIMS[slugify(sci)];
    return d ? d[0] / d[1] : 1.4;
  }

  // Mask-aware nester. tiles: { fullW, fullH, mask, data }. Returns the
  // same tiles with .x, .y assigned (top-left in viewport coords).
  // `obstacles` ([{x,y,w,h}] in the same coords) are stamped into the
  // occupancy grid before any bird is placed, so the flock packs around
  // them exactly as it packs around another bird - used for the wall
  // clock/weather block and the card's configured title.
  // A tile may carry `label` ({w, h} px): its name caption (issue #97),
  // which hangs under the silhouette and is packed as part of the bird -
  // see labelBox below. Placed tiles get .lab = {dx, dy, w, h}, the
  // caption's box relative to the tile's top-left.
  // `opts` (captions only): abortOnMiss - give up and return null at the
  // first bird with no room at all (the caller shrinks or falls back, so
  // the remaining full-box searches would be wasted); lateLabels - pack the
  // birds with no captions (exactly the captions-off layout), then hang a
  // caption under each placed bird whose words have room where it sits;
  // work - a {n} counter of candidate spots tested, and budget - give up
  // and return null once work.n passes it.
  function maskPack(tiles, W, H, xBias, yBias, pad, obstacles, ringMode, opts) {
    opts = opts || {};
    var packLabels = !opts.lateLabels;
    var GW = Math.ceil(W / GRID_STRIDE) + 2;
    var GH = Math.ceil(H / GRID_STRIDE) + 2;
    var grid = new Uint8Array(GW * GH);
    (obstacles || []).forEach(function (ob) {
      var ox0 = Math.max(0, ob.x / GRID_STRIDE | 0);
      var oy0 = Math.max(0, ob.y / GRID_STRIDE | 0);
      var ox1 = Math.min(GW - 1, (ob.x + ob.w) / GRID_STRIDE | 0);
      var oy1 = Math.min(GH - 1, (ob.y + ob.h) / GRID_STRIDE | 0);
      // An `ellipse` obstacle (the ring-mode centre keep-out) blocks only
      // the cells inside the oval, so the flock packs into a rounded halo
      // instead of around a hard-edged box. Everything else is a rectangle.
      if (ob.ellipse) {
        var ecx = (ob.x + ob.w / 2) / GRID_STRIDE;
        var ecy = (ob.y + ob.h / 2) / GRID_STRIDE;
        var erx = (ob.w / 2) / GRID_STRIDE || 1;
        var ery = (ob.h / 2) / GRID_STRIDE || 1;
        for (var egy = oy0; egy <= oy1; egy++) {
          var eoff = egy * GW;
          var ndy = (egy - ecy) / ery;
          for (var egx = ox0; egx <= ox1; egx++) {
            var ndx = (egx - ecx) / erx;
            if (ndx * ndx + ndy * ndy <= 1) grid[eoff + egx] = 1;
          }
        }
        return;
      }
      for (var ogy = oy0; ogy <= oy1; ogy++) {
        var ooff = ogy * GW;
        for (var ogx = ox0; ogx <= ox1; ogx++) grid[ooff + ogx] = 1;
      }
    });
    var obGrid = opts.lateLabels ? grid.slice() : null;   // obstacles only

    function tileXf(tile, tx, ty) {
      // Flow rotation for `tile` centred at this candidate position, IDENTICAL
      // to the CSS transform render applies (scaleX(flip) then rotate). null =
      // upright. With it, collision/stamp pack the ROTATED silhouette, so a
      // rotated bird can never overlap a neighbour.
      if (!tile.flow) return null;
      var ccx = tx + tile.fullW / 2, ccy = ty + tile.fullH / 2;
      var phi = Math.atan2(ccy - cy, ccx - cx) * 180 / Math.PI;
      var tau = phi + tile.flow.dir * 90;
      var rightish = Math.cos(tile.headingDeg * Math.PI / 180) >= 0;
      var flip = (tile.flow.dir === 1) ? !rightish : rightish;
      var deg = flip ? (tau - 180 + tile.headingDeg) : (tau - tile.headingDeg);
      deg = ((((deg % 360) + 540) % 360) - 180) * tile.flow.strength;
      var rad = deg * Math.PI / 180;
      return { cos: Math.cos(rad), sin: Math.sin(rad), fx: flip ? -1 : 1, ox: ccx, oy: ccy,
               deg: deg, flip: flip };
    }
    function cellRange(tile, tx, ty, c, xf) {
      // Grid range [gx0, gy0, gx1, gy1] (inclusive, clamped) the mask cell
      // occupies. When `xf` is set the cell's footprint is rotated about the
      // tile centre first (conservative: bounds the rotated quad).
      var sx = tile.fullW / tile.mask.w;
      var sy = tile.fullH / tile.mask.h;
      var x0, y0, x1, y1;
      if (!xf) {
        x0 = (tx + c[0] * sx) / GRID_STRIDE | 0;
        y0 = (ty + c[1] * sy) / GRID_STRIDE | 0;
        x1 = (tx + (c[0] + 1) * sx) / GRID_STRIDE | 0;
        y1 = (ty + (c[1] + 1) * sy) / GRID_STRIDE | 0;
      } else {
        var hw = tile.fullW / 2, hh = tile.fullH / 2;
        var minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
        for (var k = 0; k < 4; k++) {
          var lx = ((c[0] + (k & 1)) * sx - hw) * xf.fx;
          var ly = (c[1] + (k >> 1)) * sy - hh;
          var px = xf.ox + lx * xf.cos - ly * xf.sin;
          var py = xf.oy + lx * xf.sin + ly * xf.cos;
          if (px < minx) minx = px; if (px > maxx) maxx = px;
          if (py < miny) miny = py; if (py > maxy) maxy = py;
        }
        x0 = minx / GRID_STRIDE | 0; y0 = miny / GRID_STRIDE | 0;
        x1 = maxx / GRID_STRIDE | 0; y1 = maxy / GRID_STRIDE | 0;
      }
      if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
      if (x1 >= GW) x1 = GW - 1; if (y1 >= GH) y1 = GH - 1;
      return [x0, y0, x1, y1];
    }
    // Name caption box (issue #97) for `tile` at this candidate position:
    // centred under the drawn bird's opaque extent, LABEL_GAP px below its
    // lowest point. With a flow rotation the opaque box's four corners are
    // rotated first, so a banked bird's wingtip can't dip into its own
    // words. null when the tile has no caption.
    var LABEL_GAP = LABEL_GAP_PX;
    function labelBox(tile, tx, ty, xf) {
      if (!tile.label || !packLabels) return null;
      var op = tile.mask.opaque;
      var sx = tile.fullW / tile.mask.w, sy = tile.fullH / tile.mask.h;
      var mid, bottom;
      if (!xf) {
        mid = tx + (op.x0 + op.x1) / 2 * sx;
        bottom = ty + op.y1 * sy;
      } else {
        var hw = tile.fullW / 2, hh = tile.fullH / 2;
        var minx = 1e9, maxx = -1e9, maxy = -1e9;
        for (var k = 0; k < 4; k++) {
          var lx = ((k & 1 ? op.x1 : op.x0) * sx - hw) * xf.fx;
          var ly = (k >> 1 ? op.y1 : op.y0) * sy - hh;
          var px = xf.ox + lx * xf.cos - ly * xf.sin;
          var py = xf.oy + lx * xf.sin + ly * xf.cos;
          if (px < minx) minx = px; if (px > maxx) maxx = px;
          if (py > maxy) maxy = py;
        }
        mid = (minx + maxx) / 2;
        bottom = maxy;
      }
      return { x: mid - tile.label.w / 2, y: bottom + LABEL_GAP,
               w: tile.label.w, h: tile.label.h };
    }
    function boxCells(b) {
      return [Math.max(0, b.x / GRID_STRIDE | 0), Math.max(0, b.y / GRID_STRIDE | 0),
              Math.min(GW - 1, (b.x + b.w) / GRID_STRIDE | 0),
              Math.min(GH - 1, (b.y + b.h) / GRID_STRIDE | 0)];
    }
    // True when this caption box can't go here: past the card edge (a
    // name cut off by the edge is no name) or on anything stamped already.
    function labelHits(lb) {
      if (lb.x < 0 || lb.y < 0 || lb.x + lb.w > W || lb.y + lb.h > H) return true;
      var lr = boxCells(lb);
      for (var ly = lr[1]; ly <= lr[3]; ly++) {
        var loff = ly * GW;
        for (var lx = lr[0]; lx <= lr[2]; lx++) {
          if (grid[loff + lx]) return true;
        }
      }
      return false;
    }
    // Where `tile` can go at this candidate position: 2 = bird and its
    // caption both fit, 1 = only the bare bird fits, 0 = not even that.
    // A tile without a caption scores 2 or 0, exactly as before captions.
    // needBare false: a bare-only spot is of no use to the caller, so a
    // caption that can't go here rules the spot out before the (dearer)
    // mask test.
    var work = opts.work || { n: 0 }, budget = opts.budget || Infinity;
    function fits(tile, tx, ty, needBare) {
      var xf = tileXf(tile, tx, ty);
      var lb = labelBox(tile, tx, ty, xf);
      var lbHit = lb ? labelHits(lb) : false;
      // Work: a spot ruled out by its caption alone costs about a third
      // of one that needs the silhouette test (measured).
      if (lbHit && !needBare) { work.n += 1 / 3; return 0; }
      work.n++;
      if (collides(tile, tx, ty, xf)) return 0;
      return lbHit ? 1 : 2;
    }
    // The bird alone, caption ignored (counted as search work too).
    function collidesBare(tile, tx, ty) {
      work.n++;
      return collides(tile, tx, ty, tileXf(tile, tx, ty));
    }
    function collides(tile, tx, ty, xf) {
      var cells = tile.mask.cells;
      for (var i = 0; i < cells.length; i++) {
        var r = cellRange(tile, tx, ty, cells[i], xf);
        for (var gy = r[1]; gy <= r[3]; gy++) {
          var off = gy * GW;
          for (var gx = r[0]; gx <= r[2]; gx++) {
            if (grid[off + gx]) return true;
          }
        }
      }
      return false;
    }
    // `bare`: place the bird without its caption (no room for the words
    // here); the tile keeps .label so the next pass tries again.
    function stamp(tile, tx, ty, bare) {
      var xf = tileXf(tile, tx, ty);
      // The angle this bird was packed at. Once the flock is re-centred
      // the renderer draws it at THIS angle (not one recomputed from the
      // shifted position), so the drawn outline is exactly the packed
      // one, moved - and still clear of its own and every other caption.
      tile.packRot = xf ? { deg: xf.deg, flip: xf.flip } : null;
      var cells = tile.mask.cells;
      for (var i = 0; i < cells.length; i++) {
        var r = cellRange(tile, tx, ty, cells[i], xf);
        // Dilate the stamped footprint by `pad` cells so the next bird can't
        // pack right up against this one - a uniform gap around every
        // silhouette. collides() stays unpadded, so the gap is added once.
        var gy0 = r[1] - pad, gy1 = r[3] + pad;
        var gx0 = r[0] - pad, gx1 = r[2] + pad;
        if (gy0 < 0) gy0 = 0; if (gx0 < 0) gx0 = 0;
        if (gy1 >= GH) gy1 = GH - 1; if (gx1 >= GW) gx1 = GW - 1;
        for (var gy = gy0; gy <= gy1; gy++) {
          var off = gy * GW;
          for (var gx = gx0; gx <= gx1; gx++) grid[off + gx] = 1;
        }
      }
      // The caption's box goes into the grid too, with the same air around
      // it, so the next bird packs around the words like another bird.
      var lb = bare ? null : labelBox(tile, tx, ty, xf);
      if (lb) {
        var lr = boxCells(lb);
        var ly0 = Math.max(0, lr[1] - pad), ly1 = Math.min(GH - 1, lr[3] + pad);
        var lx0 = Math.max(0, lr[0] - pad), lx1 = Math.min(GW - 1, lr[2] + pad);
        for (var ly = ly0; ly <= ly1; ly++) {
          var loff = ly * GW;
          for (var lx = lx0; lx <= lx1; lx++) grid[loff + lx] = 1;
        }
        tile.lab = { dx: lb.x - tx, dy: lb.y - ty, w: lb.w, h: lb.h };
      }
    }
    function offGrid(tile, tx, ty) {
      // True if the rendered tile bbox extends past the viewport.
      return tx < 0 || ty < 0 || tx + tile.fullW > W || ty + tile.fullH > H;
    }

    // CLUSTER search for `tile`: rings out to `limR`, stopping at the first
    // ring with any free spot (+2 rings), and keeping the free spot nearest
    // the flock's centre of mass. withLabel: the spot needs room for the
    // tile's caption too.
    function spiral(tile, step, limR, comX, comY, withLabel) {
      var bestCost = Infinity, found = null, foundRing = -1;
      var phase = rand() * Math.PI * 2;
      for (var r = 0; r <= limR; r += step) {
        if (foundRing >= 0 && r > foundRing + step * 2) break;
        var samples = Math.max(36, Math.floor(r / 1.6));
        for (var k = 0; k < samples; k++) {
          var theta = phase + (k / samples) * Math.PI * 2;
          // Elliptical ring - stretched per axis: xBias>yBias gives a wide
          // (landscape) cluster, yBias>xBias a tall (portrait) one.
          var px = cx + r * xBias * Math.cos(theta) - tile.fullW / 2;
          var py = cy + r * yBias * Math.sin(theta) - tile.fullH / 2;
          if (offGrid(tile, px, py)) continue;
          if (withLabel ? fits(tile, px, py, false) < 2 : collidesBare(tile, px, py)) continue;
          // Distance to existing cluster centre of mass + small noise.
          var dxx = (px + tile.fullW / 2 - comX);
          var dyy = (py + tile.fullH / 2 - comY);
          var cost = Math.hypot(dxx / xBias, dyy / yBias) + rand() * step * 0.5;
          if (cost < bestCost) { bestCost = cost; found = { x: px, y: py }; }
        }
        if (found && foundRing < 0) foundRing = r;
      }
      return found;
    }

    var cx = W / 2, cy = H / 2;
    // Largest first so the cluster grows around the anchor.
    tiles.sort(function (a, b) { return (b.fullW * b.fullH) - (a.fullW * a.fullH); });
    var placed = [];
    // Seeded PRNG keeps the layout stable across resizes.
    var seed = 0x9E3779B9;
    function rand() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      var tx, ty;
      t.lab = null;   // stamp() sets it when this pass places the bird
      // Anchor bird goes dead-centre - unless an obstacle (the wall
      // clock or title on a small screen) reaches that far, in which
      // case it falls through to the spiral search like everyone else.
      // Ring mode never centres the anchor: the open middle is the point.
      // A captioned anchor is checked too: its name must fit in the box.
      if (i === 0 && !ringMode && !(((obstacles && obstacles.length) || (t.label && packLabels)) && fits(t, cx - t.fullW / 2, cy - t.fullH / 2, false) < 2)) {
        tx = cx - t.fullW / 2;
        ty = cy - t.fullH / 2;
        t.x = tx; t.y = ty;
        stamp(t, tx, ty);
        placed.push(t);
        continue;
      }
      var best = null, bareBest = null;
      if (ringMode) {
        // RING: fill the whole frame around an open centre. The cluster
        // spiral below grows one compact blob (so a hole in it just reads
        // as "blob with a hole"); ring mode instead scatters birds across
        // the ENTIRE viewport with blue-noise spacing - sample many
        // positions, keep the one farthest from its nearest neighbour.
        // That reaches the corners and edges, so the flock reads as a
        // rectangle of birds; the centre keep-out (stamped already) holds
        // the void. Largest birds (placed first) stake out the open frame,
        // smaller ones fill the gaps in toward the rim - the look from the
        // original poster.
        // A captioned bird keeps the best spot with room for its words;
        // failing that, the best spot for the bare bird (captionless).
        var bestScore = -Infinity, bareScore = -Infinity;
        var rangeX = Math.max(0, W - t.fullW), rangeY = Math.max(0, H - t.fullH);
        for (var s = 0; s < 96; s++) {
          var sx = rand() * rangeX, sy = rand() * rangeY;
          var fit = fits(t, sx, sy, true);
          if (!fit) continue;
          var scx = sx + t.fullW / 2, scy = sy + t.fullH / 2;
          var nd = Infinity;
          for (var pi = 0; pi < placed.length; pi++) {
            var pp = placed[pi];
            if (pp.x < -1000) continue;       // skip the unplaced
            var d = Math.hypot(scx - (pp.x + pp.fullW / 2), scy - (pp.y + pp.fullH / 2));
            if (d < nd) nd = d;
          }
          if (fit === 2) {
            if (nd > bestScore) { bestScore = nd; best = { x: sx, y: sy }; }
          } else if (nd > bareScore) { bareScore = nd; bareBest = { x: sx, y: sy }; }
        }
      } else {
        // CLUSTER: spiral outward, stopping at the first ring with any
        // non-colliding spot (the tightest distance from centre). Within
        // that ring, pick the position closest to the centre of mass of
        // placed tiles, so the blob grows organically, not directionally.
        var comX = 0, comY = 0, comW = 0;
        placed.forEach(function (p) {
          var a = p.fullW * p.fullH;
          comX += (p.x + p.fullW / 2) * a;
          comY += (p.y + p.fullH / 2) * a;
          comW += a;
        });
        if (comW > 0) { comX /= comW; comY /= comW; }
        else { comX = cx; comY = cy; }       // nothing placed yet: grow from centre

        var step = Math.max(GRID_STRIDE, Math.min(t.fullW, t.fullH) * 0.05);
        var maxR = Math.max(W, H);
        if (t.label && packLabels) {
          // A captioned bird spirals out for a spot with room for bird AND
          // words - but only to just past the flock's current rim (the
          // farthest placed bird or caption, plus this bird and its
          // caption, plus air): out there nothing stands in the way, so
          // a caption that hasn't found room by then is blocked by the
          // card's edge or the clock, not by birds. Then it drops its
          // caption for this pass and spirals again for the bare bird.
          // Sweeping the whole box for every such caption took seconds
          // per repack at 100 birds.
          var rimR = 0;
          placed.forEach(function (p) {
            if (p.x < -1000) return;
            var bx = [p.x, p.x + p.fullW], by = [p.y, p.y + p.fullH];
            if (p.lab) {
              bx.push(p.x + p.lab.dx, p.x + p.lab.dx + p.lab.w);
              by.push(p.y + p.lab.dy + p.lab.h);
            }
            for (var xi = 0; xi < bx.length; xi++) {
              for (var yi = 0; yi < by.length; yi++) {
                var rr = Math.hypot((bx[xi] - cx) / xBias, (by[yi] - cy) / yBias);
                if (rr > rimR) rimR = rr;
              }
            }
          });
          var ext = Math.hypot(Math.max(t.fullW, t.label.w) / 2 / xBias,
                               (t.fullH / 2 + LABEL_GAP + t.label.h) / yBias);
          var capLim = Math.min(maxR, rimR + ext + (pad * GRID_STRIDE) / Math.min(xBias, yBias) + step * 2);
          best = spiral(t, step, capLim, comX, comY, true);
          if (!best) bareBest = spiral(t, step, maxR, comX, comY, false);
        } else {
          best = spiral(t, step, maxR, comX, comY, false);
        }
      }
      if (work.n > budget) return null;
      if (best) {
        t.x = best.x; t.y = best.y;
        stamp(t, best.x, best.y);
        placed.push(t);
      } else if (bareBest) {
        t.x = bareBest.x; t.y = bareBest.y;
        stamp(t, bareBest.x, bareBest.y, true);
        placed.push(t);
      } else {
        if (opts.abortOnMiss) return null;
        // Couldn't fit anywhere - hide off-screen rather than overlap.
        t.x = -99999; t.y = -99999;
        placed.push(t);
      }
    }
    if (opts.lateLabels) hangLateLabels(placed);
    return placed;

    // lateLabels: the birds are down; caption each one (largest first)
    // whose words fit right where it sits. A separate grid records which
    // bird owns each cell (first stamp wins, so every drawn cell keeps its
    // own bird and padding never claims a neighbour), letting a caption
    // sit close under its own bird - inside its padding - but never on
    // another bird, another caption, an obstacle or past the edge.
    function hangLateLabels(arr) {
      var own = new Uint16Array(GW * GH);
      var WALL = 65535;
      for (var gi = 0; gi < obGrid.length; gi++) if (obGrid[gi]) own[gi] = WALL;
      function claim(x0, y0, x1, y1, id) {
        if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
        if (x1 >= GW) x1 = GW - 1; if (y1 >= GH) y1 = GH - 1;
        for (var y = y0; y <= y1; y++) {
          var off = y * GW;
          for (var x = x0; x <= x1; x++) if (!own[off + x]) own[off + x] = id;
        }
      }
      arr.forEach(function (t, k) {
        if (t.x < -1000) return;
        var xf = tileXf(t, t.x, t.y), cells = t.mask.cells;
        for (var ci = 0; ci < cells.length; ci++) {
          var r = cellRange(t, t.x, t.y, cells[ci], xf);
          claim(r[0] - pad, r[1] - pad, r[2] + pad, r[3] + pad, k + 1);
        }
      });
      packLabels = true;
      function free(lb, id) {
        if (lb.x < 0 || lb.y < 0 || lb.x + lb.w > W || lb.y + lb.h > H) return false;
        var r = boxCells(lb);
        for (var y = r[1]; y <= r[3]; y++) {
          for (var x = r[0]; x <= r[2]; x++) {
            var o = own[y * GW + x];
            if (o && o !== id) return false;
          }
        }
        return true;
      }
      arr.forEach(function (t, k) {
        if (t.x < -1000 || !t.label) return;
        var lb0 = labelBox(t, t.x, t.y, tileXf(t, t.x, t.y));
        // Centred under the bird first; else slid left or right, as far as
        // keeps the caption's middle under the bird's drawn width.
        var reach = t.fullW * (t.mask.opaque.x1 - t.mask.opaque.x0) / t.mask.w / 2;
        var slides = [0, -0.5, 0.5, -1, 1];
        for (var si = 0; si < slides.length; si++) {
          var lb = { x: lb0.x + slides[si] * reach, y: lb0.y, w: lb0.w, h: lb0.h };
          if (!free(lb, k + 1)) continue;
          var r = boxCells(lb);
          claim(r[0] - pad, r[1] - pad, r[2] + pad, r[3] + pad, WALL);
          t.lab = { dx: lb.x - t.x, dy: lb.y - t.y, w: lb.w, h: lb.h };
          return;
        }
      });
      packLabels = false;
    }
  }

  var _collageSig = null;
  function renderCollage(items, animate) {
    fitTitleOverlay();
    if (!items.length) {
      // Blank rather than an empty-state message when there's simply
      // nothing heard yet - but a broken connection says so.
      var errText = apiErrorText();
      collage.innerHTML = errText ? '<p class="empty collage-error">' + esc(errText) + '</p>' : '';
      collagePlaced = [];
      _collageSig = 'empty';
      renderNameStrip(items);   // nothing heard -> no names either
      return;
    }
    var W = collage.clientWidth, H = collage.clientHeight;
    if (!W || !H) { setTimeout(function () { renderCollage(items, animate); }, 80); return; }

    // Obstacles the flock packs around: the wall clock/weather block and
    // (card builds) a configured title floated over the collage. Each box
    // gets a little air so birds don't kiss the letterforms.
    var obstacles = [];
    function addObstacle(el) {
      if (!el) return;
      var b = el.getBoundingClientRect();
      if (!b.width || !b.height) return;
      var cb = collage.getBoundingClientRect();
      var M = 12;
      obstacles.push({ x: b.left - cb.left - M, y: b.top - cb.top - M,
                       w: b.width + 2 * M, h: b.height + 2 * M });
    }
    var wwEl = document.getElementById('wallWidgets');
    if (wwEl && !wwEl.hidden) addObstacle(wwEl);
    // The optional species-name strip along the bottom (issue #69). Filled
    // from the same item list FIRST so its settled height is what gets
    // stamped into the grid - a long list on a busy day pushes the flock
    // up rather than hiding birds behind the names.
    renderNameStrip(items);
    var nsEl = document.getElementById('nameStrip');
    if (nsEl && !nsEl.hidden) addObstacle(nsEl);
    if (document.body.classList.contains('av-title-overlay') && staticTitle) addObstacle(staticTitle);
    // The view picker too: the collage view keeps no reserved band for
    // it (the box is the whole card, so the flock centres truly), and
    // birds simply pack around the pill.
    var slEl = document.getElementById('slider');
    if (slEl && slEl.style.display !== 'none') addObstacle(slEl);

    // Collage shape: 'ring' opens the centre into a halo of birds in
    // flight, 'cluster' (default) packs one solid blob. The open centre
    // is just an elliptical obstacle stamped dead-middle, so the same
    // nesting + shrink-to-fit that flows birds around the wall clock
    // forms the ring - and maskPack skips its centre anchor so nothing
    // fills the hole. Pushed here (not at pack time) so it lands in the
    // obstacle set the render signature is built from, and a live shape
    // change repacks. Static-page displays can override per-URL
    // (?ring / ?shape=cluster / ?hole=0.5); the card feeds its own config.
    var shape = AV_CFG.collageShape;
    var holeFrac = (typeof AV_CFG.collageHole === 'number') ? AV_CFG.collageHole : 0.5;
    if (window.AV_CONFIG) {
      if (/[?&]ring(=|&|$)/.test(location.search)) shape = 'ring';
      var mShape = location.search.match(/[?&]shape=([\w-]+)/);
      if (mShape) shape = mShape[1];
      var mHole = location.search.match(/[?&]hole=([\d.]+)/);
      if (mHole) holeFrac = parseFloat(mHole[1]);
    }
    var ringMode = shape === 'ring';
    // Flow: in ring mode, rotate in-flight birds so they fly along the ring's
    // tangent (a wheeling flock). 'cw'/'ccw' pick the direction; flowStrength
    // 0..1 scales from upright to fully tangential. Needs a per-illustration
    // heading DIRS[slug] (degrees, 0=right, 90=down). Static page can override
    // per-URL: ?flow=ccw&strength=1.
    var flow = AV_CFG.collageFlow || 'off';
    var flowStrength = (typeof AV_CFG.collageFlowStrength === 'number') ? AV_CFG.collageFlowStrength : 1;
    if (window.AV_CONFIG) {
      var mFlow = location.search.match(/[?&]flow=(cw|ccw|off)/);
      if (mFlow) flow = mFlow[1];
      var mFs = location.search.match(/[?&]strength=([\d.]+)/);
      if (mFs) flowStrength = parseFloat(mFs[1]);
    }
    flowStrength = Math.max(0, Math.min(1, flowStrength));
    var flowOn = ringMode && (flow === 'cw' || flow === 'ccw');
    var DIRTAB = (window.__DIRS) || (typeof DIRS !== 'undefined' ? DIRS : {});
    if (ringMode) {
      holeFrac = Math.max(0.1, Math.min(0.7, holeFrac));
      // A roundish void, sized off the SHORTER axis (so it stays an open
      // centre, not a slot) and stretched a touch wider for the landscape
      // look of the poster. Birds scatter to fill the frame around it.
      var holeR = Math.min(W, H) * 0.5 * holeFrac;
      var holeRx = holeR * 1.3;
      var holeRy = holeR;
      obstacles.push({ x: W / 2 - holeRx, y: H / 2 - holeRy,
                       w: holeRx * 2, h: holeRy * 2, ellipse: true });
    }

    // The silent poll mostly returns identical data - skip the whole
    // pack/render when nothing that affects layout changed, so the DOM
    // is left completely untouched (no flicker, no work).
    // Name captions beside each bird (issue #97): mode + size are part of
    // the layout, so a live settings change repacks.
    var labelMode = collageLabelMode();
    var labelSize = nameStripSize();
    var sig = W + 'x' + H + '|' + JSON.stringify(obstacles) + '|' +
      labelMode + ':' + labelSize + '|' +
      items.map(function (s) {
        var c0 = +s.best_conf || 0;
        return s.sci + ':' + (+s.n || 0) + ':' + ((c0 === 0 || c0 >= SIT_CONFIDENCE) ? 'p' : 'f');
      }).join(',');
    if (!animate && sig === _collageSig) return;
    _collageSig = sig;

    // Tuning depends on bird count - same viewport, very different
    // pack densities for 6 vs 48 birds.
    var T = tuning(items.length);
    var vpArea = W * H;
    // Collage fill: how much of the box the flock targets, as a fraction
    // of viewport area. `collageFill` (0.1-1.0, default 0.5) is the
    // user-facing control - the HA card exposes it as a slider, the
    // static page sets it in config.js. A count offset nudges it so a
    // BUSIER plate spreads a little wider and a sparse one pulls in
    // (more birds -> bigger footprint); at the 0.5 default that's
    // 0.45 / 0.50 / 0.55 by count. Birds always shrink to fit (the loop
    // below), so values near 1.0 just fill the box.
    var nBirds = items.length;
    var fill = (typeof AV_CFG.collageFill === 'number') ? AV_CFG.collageFill : 0.5;
    fill = Math.max(0.1, Math.min(1.0, fill));
    // Busier plates get a bigger area budget AND a tighter gap (pad, below),
    // so a large flock packs closer and each bird stays a bit larger instead
    // of shrinking to specks.
    var countOffset = nBirds <= 12 ? -0.05 : nBirds <= 24 ? 0 :
                      nBirds <= 48 ? 0.08 : nBirds <= 90 ? 0.18 : 0.28;
    var budgetFrac = Math.max(0.04, Math.min(1.2, fill + countOffset));
    var budget  = vpArea * budgetFrac;
    var minArea = vpArea * T.minTileAreaFrac;

    // Step 1: build tiles + assign each a count-weighted SCORE (not a
    // final area yet). area-from-count uses a sub-linear exponent so
    // a 400-detection bird is visibly larger than a 30-detection bird
    // without dwarfing it.
    var tiles = items.map(function (s) {
      var base = slugify(s.sci);
      // Pose: sitting when the window's best confidence clears the
      // SIT_CONFIDENCE bar, flying otherwise - and flight only if a flight
      // render exists. Flight uses the <slug>-2 mask/aspect/image so the
      // wings-spread silhouette nests correctly.
      // Flight needs a KNOWN low confidence: older BirdNET-Go builds omit
      // max_confidence from some analytics responses, and an unknown
      // (0) confidence must not read as "uncertain bird" - perch it.
      var __conf = +s.best_conf || 0;
      var pose = (DIMS[base + '-2'] && __conf > 0 && __conf < SIT_CONFIDENCE) ? 2 : 1;
      // Flow wants a coherent wheel of fliers: force the flight pose for any
      // species that has one (all bundled species do).
      if (flowOn && DIMS[base + '-2']) pose = 2;
      var slug = pose === 2 ? base + '-2' : base;
      var mask = loadMask(slug);
      if (!mask && pose === 2) { pose = 1; slug = base; mask = loadMask(slug); }
      if (!mask) return null;
      var d = DIMS[slug];
      var n = +s.n; if (!n || isNaN(n)) n = 1;
      var headDeg = DIRTAB[slug];
      return {
        mask: mask, data: s, pose: pose,
        ar: d ? d[0] / d[1] : 1.4,
        score: Math.pow(Math.max(1, n), T.countExp),
        // Flow heading for THIS tile so the packer can pack the ROTATED
        // silhouette (maskPack/tileXf), not the upright one - otherwise a
        // rotated bird's wings sweep into a neighbour the collision never saw.
        headingDeg: (typeof headDeg === 'number') ? headDeg : null,
        flow: (flowOn && pose === 2 && typeof headDeg === 'number')
          ? { dir: (flow === 'ccw') ? -1 : 1, strength: flowStrength } : null,
      };
    }).filter(Boolean);

    // Step 2: normalise so sum(area) ≈ budget. Then floor each tile
    // at minArea so even a 1-call bird stays legible.
    var sumScore = tiles.reduce(function (a, t) { return a + t.score; }, 0) || 1;
    tiles.forEach(function (t) {
      t.area = Math.max(minArea, budget * t.score / sumScore);
    });
    // After flooring, total may exceed budget; squeeze the over-budget
    // remainder out of the LARGER tiles (the ones above minArea) so
    // the floor on rare birds stays intact.
    var sumA = tiles.reduce(function (a, t) { return a + t.area; }, 0);
    if (sumA > budget) {
      var fixedSum = tiles.filter(function (t) { return t.area <= minArea + 1e-9; })
        .reduce(function (a, t) { return a + t.area; }, 0);
      var flexSum  = sumA - fixedSum;
      var flexBudget = Math.max(0, budget - fixedSum);
      var shrink = flexSum > 0 ? Math.min(1, flexBudget / flexSum) : 1;
      tiles.forEach(function (t) {
        if (t.area > minArea + 1e-9) t.area *= shrink;
      });
    }
    // Step 3: derive width/height from area + per-species aspect.
    tiles.forEach(function (t) {
      t.fullW = Math.sqrt(t.area * t.ar);
      t.fullH = t.fullW / t.ar;
    });
    // Name captions (issue #97): measure each bird's caption once. The
    // packer hangs the box under the silhouette and treats it as part of
    // the bird. Captions keep their size while birds shrink to fit.
    if (labelMode !== 'off') {
      collage.style.setProperty('--gl-size', labelSize + 'px');
      tiles.forEach(function (t) {
        t.labelText = collageLabelText(t.data, labelMode);
        t.label = measureCollageLabel(t.labelText, labelMode, W, H);
      });
    }

    // Width-responsive: wide screens get a horizontal ellipse at full padding;
    // narrow/portrait screens a vertical ellipse with slightly tighter padding.
    var narrow = W <= 700;
    var xBias = narrow ? 1 : T.ellipseAspectBias;
    var yBias = narrow ? 1.7 : 1;   // gentler than the desktop bias so the
                                    // portrait cluster stays a bit wider / less tall
    // Spacing: user-tunable gap around each bird. Collision never lets birds
    // overlap regardless; this only sets how much air sits between them - lower
    // packs them closer (bigger, denser), higher gives more breathing room.
    // collageSpacing 0-1 (0.5 = the default gap); ?spacing= overrides on the
    // static page.
    var spacing = (typeof AV_CFG.collageSpacing === 'number') ? AV_CFG.collageSpacing : 0;
    if (window.AV_CONFIG) {
      var mSp = location.search.match(/[?&]spacing=([\d.]+)/);
      if (mSp) spacing = parseFloat(mSp[1]);
    }
    spacing = Math.max(0, Math.min(1, spacing));
    var basePad = Math.max(1, Math.round(spacing * 2 * COLLAGE_PAD));  // 0->1 tight, 0.5->3 default, 1->6 airy
    var pad = narrow ? Math.max(1, basePad - 1) : basePad;
    // Scale-to-fit: iterate shrink + repack until every tile lands on
    // screen. The old single-pass version dropped birds when one pass
    // wasn't enough (narrow viewports + many species). Capped at 10
    // iterations - by then the linear scale is ~0.5 of original, more
    // than enough headroom for any viewport.
    function clusterBounds(arr) {
      var L = Infinity, R = -Infinity, T2 = Infinity, B = -Infinity;
      arr.forEach(function (t) {
        if (t.x < -1000) return;
        if (t.x < L) L = t.x;
        if (t.x + t.fullW > R) R = t.x + t.fullW;
        if (t.y < T2) T2 = t.y;
        if (t.y + t.fullH > B) B = t.y + t.fullH;
        if (t.lab) {   // a caption is part of the flock's footprint
          var lx = t.x + t.lab.dx, ly = t.y + t.lab.dy;
          if (lx < L) L = lx;
          if (lx + t.lab.w > R) R = lx + t.lab.w;
          if (ly < T2) T2 = ly;
          if (ly + t.lab.h > B) B = ly + t.lab.h;
        }
      });
      return { L: L, R: R, T: T2, B: B };
    }
    function packToFit(opts) {
      var placed = maskPack(tiles, W, H, xBias, yBias, pad, obstacles, ringMode, opts);
      var b = clusterBounds(placed);
      for (var iter = 0; iter < 10; iter++) {
        var missing  = placed.some(function (t) { return t.x < -1000; });
        var overflow = b.L < 0 || b.T < 0 || b.R > W || b.B > H;
        if (!missing && !overflow) break;
        // Base 0.93 linear shrink (≈ 0.86 area). If overflow, take the
        // tighter of cluster-to-viewport ratios so we converge fast.
        var scale = 0.93;
        if (overflow) {
          var clW = b.R - b.L, clH = b.B - b.T;
          var sx = (W * 0.96) / Math.max(clW, W * 0.96);
          var sy = (H * 0.94) / Math.max(clH, H * 0.94);
          scale = Math.min(scale, sx, sy);
        }
        tiles.forEach(function (t) { t.fullW *= scale; t.fullH *= scale; });
        placed = maskPack(tiles, W, H, xBias, yBias, pad, obstacles, ringMode, opts);
        b = clusterBounds(placed);
      }
      return { placed: placed, b: b };
    }
    var fit;
    if (labelMode === 'off') {
      fit = packToFit();
    } else {
      // Name captions (issue #97). Captions never shrink, so on a busy
      // plate they crowd the birds, and every search for room for the
      // words costs time. So:
      // 1. Shrink the birds up front so birds plus captions (with their
      //    air) take about the area the birds alone did - not below half
      //    of it - and pack once with the captions. A bird with no room
      //    for its caption goes in without it; a bird with no room at all
      //    ends the pass.
      // 2. Captions left off (or a bird left out): shrink 7% and pack
      //    again, but only within a small, fixed amount of search work, so
      //    a small flock gets several tries and a 100-bird plate none.
      // 3. Keep the pass that hung the most captions. If no pass placed
      //    every bird, lay the flock out exactly as with captions off and
      //    hang each caption that has room where its bird landed: a
      //    caption never costs a bird.
      var startSize = tiles.map(function (t) { return { t: t, w: t.fullW, h: t.fullH }; });
      var snapFit = function (f) {
        return { placed: f.placed, b: f.b, caps: f.placed.filter(function (t) { return t.lab; }).length,
                 tiles: tiles.map(function (t) {
                   return { t: t, x: t.x, y: t.y, w: t.fullW, h: t.fullH, lab: t.lab, rot: t.packRot };
                 }) };
      };
      var birdArea = 0, capArea = 0, padPx = pad * GRID_STRIDE;
      startSize.forEach(function (e) {
        birdArea += e.w * e.h;
        if (e.t.label) capArea += (e.t.label.w + 2 * padPx) * (e.t.label.h + LABEL_GAP_PX + 2 * padPx);
      });
      var pre = Math.sqrt(Math.max(0.5, 1 - capArea / birdArea));
      tiles.forEach(function (t) { t.fullW *= pre; t.fullH *= pre; });
      var nCaps = tiles.filter(function (t) { return t.label; }).length;
      var bestFit = null, work = { n: 0 }, capBudget = Infinity;
      for (var cp = 0; cp < 10; cp++) {
        var cPlaced = maskPack(tiles, W, H, xBias, yBias, pad, obstacles, ringMode,
                               { abortOnMiss: true, work: work, budget: capBudget });
        var cB = cPlaced && clusterBounds(cPlaced);
        if (cB && !(cB.L < 0 || cB.T < 0 || cB.R > W || cB.B > H)) {
          var cFit = snapFit({ placed: cPlaced, b: cB });
          if (!bestFit || cFit.caps > bestFit.caps) bestFit = cFit;
          if (cFit.caps === nCaps) break;
        }
        if (cp === 0) capBudget = work.n + CAPTION_RETRY_WORK;
        if (work.n > capBudget) break;
        tiles.forEach(function (t) { t.fullW *= 0.93; t.fullH *= 0.93; });
      }
      if (!bestFit) {
        // Back to exactly the captions-off input: sizes AND order. The
        // caption passes sorted `tiles` in place, and the packer's sort
        // keeps ties in input order, so a reordered tie packs differently
        // and can cost a bird the captions-off layout places.
        tiles.length = 0;
        startSize.forEach(function (e) { e.t.fullW = e.w; e.t.fullH = e.h; tiles.push(e.t); });
        bestFit = snapFit(packToFit({ lateLabels: true }));
      }
      bestFit.tiles.forEach(function (e) {
        e.t.x = e.x; e.t.y = e.y; e.t.fullW = e.w; e.t.fullH = e.h;
        e.t.lab = e.lab; e.t.packRot = e.rot;
      });
      fit = { placed: bestFit.placed, b: bestFit.b };
    }
    var placed = fit.placed, b = fit.b;

    // Re-centre the cluster in the FULL box so it doesn't drift to one
    // side from the spiral's center-of-mass bias. With obstacles (clock /
    // title) stamped, the shift is validated first - tried at full size,
    // then backed off by halves - and only applied when no bird's box
    // would land on an obstacle. So the flock centres in the whole card
    // and simply declines the shift in layouts where it can't.
    var dx = W / 2 - (b.L + b.R) / 2;
    var dy = H / 2 - (b.T + b.B) / 2;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      var shiftHits = function (sx, sy) {
        for (var oi = 0; oi < obstacles.length; oi++) {
          var ob = obstacles[oi];
          for (var ti = 0; ti < placed.length; ti++) {
            var t = placed[ti];
            if (t.x < -1000) continue;
            if (t.x + sx < ob.x + ob.w && t.x + sx + t.fullW > ob.x &&
                t.y + sy < ob.y + ob.h && t.y + sy + t.fullH > ob.y) return true;
            if (t.lab) {
              var lx = t.x + t.lab.dx + sx, ly = t.y + t.lab.dy + sy;
              if (lx < ob.x + ob.w && lx + t.lab.w > ob.x &&
                  ly < ob.y + ob.h && ly + t.lab.h > ob.y) return true;
            }
          }
        }
        return false;
      };
      var scale = 1;
      while (scale > 0.12 && shiftHits(dx * scale, dy * scale)) scale /= 2;
      if (scale > 0.12) {
        placed.forEach(function (t) {
          if (t.x > -1000) { t.x += dx * scale; t.y += dy * scale; }
        });
      }
    }

    // ---- Incremental DOM reconciliation ----
    // Tiles are keyed by species and REUSED across renders, so a poll
    // never tears the DOM down: an unchanged bird's styles are set to
    // identical values (a browser no-op - zero repaint), a moved or
    // resized bird glides on the .gtile CSS transition, a departed bird
    // fades out, and a new arrival blooms in on its own.
    var emptyMsg = collage.querySelector('.empty');
    if (emptyMsg) collage.removeChild(emptyMsg);
    var existing = {};
    [].slice.call(collage.querySelectorAll('.gtile')).forEach(function (el) {
      if (el.classList.contains('leaving')) {
        // A previous exit still mid-fade: finish it instantly so a
        // returning species gets a fresh entrance.
        if (el.parentNode) el.parentNode.removeChild(el);
        return;
      }
      existing[el.getAttribute('data-sci')] = el;
    });
    var hadTiles = Object.keys(existing).length > 0;
    var used = {};
    placed.forEach(function (r) {
      var s = r.data;
      var btn = existing[s.sci];
      var fresh = !btn;
      if (fresh) {
        btn = document.createElement('button');
        btn.className = 'gtile';
        btn.type = 'button';
        btn.setAttribute('data-sci', s.sci);
        btn.innerHTML = '<img loading="lazy" decoding="async" alt="">';
      }
      used[s.sci] = 1;
      btn.setAttribute('aria-label', s.com);
      // Fallback for keyboard / screen-reader users - the visible hover
      // pill below is the primary affordance for sighted mouse users.
      // "calls" (not "heard") because one bird can rack up dozens of
      // detections in a session; "heard" implies distinct individuals.
      var titleN = +s.n || 0;
      var titleV = visitCount(s.sci, s.com);
      btn.title = (s.com || s.sci) + ' · ' + fmtN(titleN) + ' ' +
        (titleN === 1 ? tt('unit.call') : tt('unit.calls')) +
        (titleV ? ' · ' + fmtN(titleV) + ' ' + (titleV === 1 ? tt('unit.visit') : tt('unit.visits')) : '') +
        ' ' + windowLabel(currentHours);
      btn.style.left   = r.x + 'px';
      btn.style.top    = r.y + 'px';
      btn.style.width  = r.fullW + 'px';
      btn.style.height = r.fullH + 'px';
      // Static bundled illustration; __birdImgErr walks the fallback
      // chain (flight -> perched -> photo cutout) if a file is missing.
      // Only touched when it actually changes (pose flip / new bird) -
      // re-assigning an identical src can restart the load in some
      // browsers, which is exactly the flash this avoids.
      var imgEl = btn.querySelector('img');
      var src = assetSrc(s.sci, r.pose) + '?v=' + IMG_VERSION;
      if (imgEl.getAttribute('src') !== src) {
        imgEl.setAttribute('alt', s.com);
        imgEl.setAttribute('data-slug', slugify(s.sci));
        imgEl.setAttribute('data-sci', s.sci);
        imgEl.setAttribute('data-fb', r.pose === 2 ? '0' : '1');
        imgEl.style.visibility = '';
        imgEl.onerror = function () { window.__birdImgErr(imgEl); };
        imgEl.setAttribute('src', src);
      }
      // Ring flow: rotate the IMG only (never the tile - the tile box stays
      // axis-aligned, so silhouette packing, alpha-mask hit-testing and the
      // tooltip are all untouched). Bank each bird INTO the ring: nose along
      // the tangent, BELLY toward the centre (the inside of the turn). The art
      // is drawn dorsal-up, so the belly sits 90deg clockwise of the nose for a
      // right-facing bird and ccw for a left-facing one; we mirror (flip) the
      // birds whose belly would otherwise face outward. Far-side birds roll
      // fully over - that's the wheel. Applied every render pass.
      var head = DIRTAB[slugify(s.sci) + (r.pose === 2 ? '-2' : '')];
      if (labelMode !== 'off' && r.packRot) {
        // With captions (issue #97), draw the bird at the exact angle the
        // packer reserved: re-centring shifted the flock after packing, and
        // an angle recomputed from the shifted position can swing a wing
        // into the bird's own caption.
        imgEl.style.transformOrigin = '50% 50%';
        imgEl.style.transform = 'rotate(' + r.packRot.deg.toFixed(1) + 'deg)' + (r.packRot.flip ? ' scaleX(-1)' : '');
      } else if (flowOn && r.pose === 2 && typeof head === 'number') {
        var phi = Math.atan2(r.y + r.fullH / 2 - H / 2, r.x + r.fullW / 2 - W / 2) * 180 / Math.PI;
        var dir = (flow === 'ccw') ? -1 : 1;
        var tau = phi + dir * 90;                          // nose rides the tangent
        var rightish = Math.cos(head * Math.PI / 180) >= 0;
        var flip = (dir === 1) ? !rightish : rightish;     // mirror if belly would face outward
        var rot = flip ? (tau - 180 + head) : (tau - head);
        rot = ((((rot % 360) + 540) % 360) - 180) * flowStrength;
        imgEl.style.transformOrigin = '50% 50%';
        imgEl.style.transform = 'rotate(' + rot.toFixed(1) + 'deg)' + (flip ? ' scaleX(-1)' : '');
      } else if (imgEl.style.transform) {
        imgEl.style.transform = '';
      }
      // Name caption (issue #97): a child of the tile, so it glides, blooms
      // and fades with its bird. Positioned where the packer reserved it.
      var capEl = btn.querySelector('.gtile-label');
      if (r.lab) {
        if (!capEl) {
          capEl = document.createElement('span');
          capEl.className = 'gtile-label';
          capEl.setAttribute('aria-hidden', 'true');
          capEl.setAttribute('dir', 'auto');
          btn.appendChild(capEl);
        }
        capEl.setAttribute('data-mode', labelMode);
        if (capEl.textContent !== r.labelText) capEl.textContent = r.labelText;
        capEl.style.left = r.lab.dx + 'px';
        capEl.style.top = r.lab.dy + 'px';
        capEl.style.width = r.lab.w + 'px';
        capEl.style.height = r.lab.h + 'px';
      } else if (capEl) {
        btn.removeChild(capEl);
      }
      if (fresh) {
        collage.appendChild(btn);
        // A mid-session arrival blooms in by itself; the full staggered
        // entrance (first load / window change / view switch) is handled
        // by playCollageEntrance below instead.
        if (!animate && hadTiles) {
          btn.style.animationDelay = '0ms';
          btn.classList.add('entering');
          setTimeout(function () {
            btn.classList.remove('entering');
            btn.style.animationDelay = '';
          }, 700);
        }
      }
      r.el = btn;
    });
    // Departures fade + shrink away, then leave the DOM.
    Object.keys(existing).forEach(function (sci) {
      if (used[sci]) return;
      var el = existing[sci];
      el.classList.add('leaving');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 560);
    });
    // Hover pill - one persistent node; mousemove populates its text
    // from hit.data so the count is whatever the current window says.
    var tip = collage.querySelector('.collage-tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'collageTip';
      tip.className = 'collage-tip';
      tip.setAttribute('aria-hidden', 'true');
      collage.appendChild(tip);
    }
    // Stash the placed tiles so the alpha-mask hit-tester (below) can
    // resolve which silhouette the cursor is actually over.
    collagePlaced = placed.filter(function (t) { return t.x > -1000; });

    // Bloom the birds in from the centre outward, but only when asked
    // (first load, window change, view switch) - never on the silent 30s
    // poll or a resize, which render without the animate flag.
    if (animate) playCollageEntrance();
  }

  // Staggered centre-out entrance: each tile fades + scales in, delayed by
  // its distance from the collage centre, so the flock blooms from the
  // middle out. Re-applied with a reflow reset so it can replay on demand
  // (e.g. switching back to the collage view).
  var collageEntranceT = null;
  function playCollageEntrance() {
    var tiles = [].slice.call(collage.querySelectorAll('.gtile'));
    if (!tiles.length) return;
    var cx = collage.clientWidth / 2, cy = collage.clientHeight / 2;
    var maxD = 1;
    var info = tiles.map(function (t) {
      var d = Math.hypot((t.offsetLeft + t.offsetWidth / 2) - cx,
                         (t.offsetTop + t.offsetHeight / 2) - cy);
      if (d > maxD) maxD = d;
      return { el: t, d: d };
    });
    var SPREAD = 520;   // ms from the centre bird to the outermost
    info.forEach(function (o) {
      o.el.classList.remove('entering');
      o.el.style.animationDelay = ((o.d / maxD) * SPREAD).toFixed(0) + 'ms';
    });
    void collage.offsetWidth;   // commit the reset so the animation replays
    info.forEach(function (o) { o.el.classList.add('entering'); });
    // Safety net: the keyframe starts the tiles hidden (backwards fill), so
    // if the animation never advances (a backgrounded/throttled tab where
    // CSS animation time is frozen), strip the class after the bloom's
    // worst-case duration so the birds always end visible. A no-op when the
    // animation ran normally - it's already at the base (visible) state.
    clearTimeout(collageEntranceT);
    collageEntranceT = setTimeout(function () {
      info.forEach(function (o) { o.el.classList.remove('entering'); o.el.style.animationDelay = ''; });
    }, SPREAD + 520);
  }

  // Atlas entrance: cards rise + fade in row by row, top to bottom. Cards
  // sharing an offsetTop are one row, so they appear together; each row
  // down adds a small delay (capped so a long lifelist doesn't crawl).
  var atlasEntranceT = null;
  // lead: ms to hold every card hidden before the cascade starts. On a view
  // switch this is set to ~the view-slide duration so the row-by-row load-in
  // begins as the view settles (not while it's still sliding in). The cards'
  // `backwards` fill keeps them hidden during the lead, so there's no flash.
  // In-place re-renders (sort change) pass no lead - they fire immediately.
  function playAtlasEntrance(lead) {
    lead = lead || 0;
    var grid = document.getElementById('atlasGrid');
    if (!grid) return;
    var cards = [].slice.call(grid.querySelectorAll('.bird-card'));
    if (!cards.length) return;
    var uniqTops = cards.map(function (c) { return c.offsetTop; })
      .sort(function (a, b) { return a - b; })
      .filter(function (v, i, a) { return i === 0 || v !== a[i - 1]; });
    var rowOf = {}; uniqTops.forEach(function (t, i) { rowOf[t] = i; });
    // Each row trails the one above by PER_ROW ms. At 90ms against the 480ms
    // card animation the rows clearly cascade top-to-bottom (a row starts when
    // the one above is ~1/5 in) instead of reading as one simultaneous fade.
    // MAX_ROW caps the stagger so a long lifelist's off-screen rows don't crawl.
    var PER_ROW = 90, MAX_ROW = 10;
    cards.forEach(function (c) {
      c.classList.remove('entering');
      c.style.animationDelay = (lead + Math.min(rowOf[c.offsetTop] || 0, MAX_ROW) * PER_ROW) + 'ms';
    });
    void grid.offsetWidth;
    cards.forEach(function (c) { c.classList.add('entering'); });
    clearTimeout(atlasEntranceT);
    atlasEntranceT = setTimeout(function () {
      cards.forEach(function (c) { c.classList.remove('entering'); c.style.animationDelay = ''; });
    }, lead + MAX_ROW * PER_ROW + 540);
  }

  // Stats entrance: heatmap rows fade in top -> bottom, with the side
  // panel fading in just behind. Opacity only.
  var statsEntranceT = null;
  // lead: see playAtlasEntrance. On a view switch the whole graph is held
  // hidden until the slide settles, then populates top-to-bottom; in-place
  // re-renders (window-picker change) pass no lead and animate immediately.
  function playStatsEntrance(lead) {
    lead = lead || 0;
    var plot = document.querySelector('.stats-hm');
    if (!plot) return;
    var SPREAD = 460;
    // The heatmap populates top-to-bottom: the hour header leads (delay
    // 0), then the species rows stagger down the list. animationDelay
    // carries the per-element offset.
    var items = [];
    var hmRows = [].slice.call(plot.querySelectorAll('.stats-hm-head, .stats-hm-row'));
    hmRows.forEach(function (el, i) {
      items.push({ el: el, d: (i / Math.max(1, hmRows.length - 1)) * SPREAD });
    });
    // Side panel loads in tandem: section headers + captions lead, then
    // their rows populate top-to-bottom over the same window as the graph.
    var side = document.querySelector('.stats-side');
    if (side) {
      [].slice.call(side.querySelectorAll('h3, small')).forEach(function (el) { items.push({ el: el, d: 40 }); });
      var rows = [].slice.call(side.querySelectorAll('li'));
      rows.forEach(function (el, i) { items.push({ el: el, d: 80 + (i / Math.max(1, rows.length - 1)) * SPREAD }); });
    }
    items.forEach(function (o) { o.el.classList.remove('entering'); o.el.style.animationDelay = Math.round(lead + o.d) + 'ms'; });
    void plot.offsetWidth;
    items.forEach(function (o) { o.el.classList.add('entering'); });
    clearTimeout(statsEntranceT);
    statsEntranceT = setTimeout(function () {
      items.forEach(function (o) { o.el.classList.remove('entering'); o.el.style.animationDelay = ''; });
    }, lead + SPREAD + 560);
  }

  // ---- Alpha-mask hover/click hit-testing ----
  // The .gtile buttons are rectangles and their bounding boxes overlap
  // (tight nesting). A plain :hover would light up whichever rectangle
  // is on top - often not the bird under the cursor. So we hit-test
  // the cursor against each tile's binary alpha mask and only the
  // genuinely-hit silhouette gets .is-hover / receives the click.
  var collagePlaced = [];
  var collageHovered = null;
  function maskHitTest(clientX, clientY) {
    var box = collage.getBoundingClientRect();
    var px = clientX - box.left, py = clientY - box.top;
    // Iterate topmost-first (later in DOM = painted on top).
    for (var i = collagePlaced.length - 1; i >= 0; i--) {
      var t = collagePlaced[i];
      // A bird's name caption (issue #97) is tappable as the bird.
      if (t.lab && px >= t.x + t.lab.dx && px <= t.x + t.lab.dx + t.lab.w &&
          py >= t.y + t.lab.dy && py <= t.y + t.lab.dy + t.lab.h) return t;
      if (px < t.x || py < t.y || px > t.x + t.fullW || py > t.y + t.fullH) continue;
      var mx = ((px - t.x) / t.fullW * t.mask.w) | 0;
      var my = ((py - t.y) / t.fullH * t.mask.h) | 0;
      // Build a fast lookup set once per mask.
      if (!t.mask._set) {
        var set = {};
        var cells = t.mask.cells;
        for (var c = 0; c < cells.length; c++) set[cells[c][0] + '|' + cells[c][1]] = 1;
        t.mask._set = set;
      }
      if (t.mask._set[mx + '|' + my]) return t;
    }
    return null;
  }
  // Adaptive tip placement: anchor the pill above the hovered bird,
  // centred on it; flip below if there's no room above; clamp to the
  // collage box; and lift it clear of the bottom switcher only when the
  // two would actually overlap. wasHidden suppresses the glide on first
  // appearance so it doesn't slide in from the corner.
  function positionCollageTip(tip, t, wasHidden) {
    var box = collage.getBoundingClientRect();
    var tipW = tip.offsetWidth, tipH = tip.offsetHeight;
    var half = tipW / 2;
    var cx = t.x + t.fullW / 2;
    cx = Math.max(half + 4, Math.min(cx, box.width - half - 4));
    var ty = t.y - tipH - 10;                 // prefer above the bird
    if (ty < 4) ty = t.y + t.fullH + 10;      // no room above -> go below
    ty = Math.max(4, Math.min(ty, box.height - tipH - 4));
    // Keep clear of the bottom switcher, but only if it's on screen and
    // the tip would actually land on top of it.
    var sw = document.querySelector('.slider');
    if (sw) {
      var sr = sw.getBoundingClientRect();
      var sLeft = sr.left - box.left, sRight = sr.right - box.left;
      var sTop = sr.top - box.top, sBot = sr.bottom - box.top;
      var overlaps = (cx - half) < sRight && (cx + half) > sLeft
        && ty < sBot && (ty + tipH) > sTop;
      if (overlaps) ty = Math.max(4, sTop - tipH - 8);
    }
    if (wasHidden) tip.style.transition = 'none';
    tip.style.transform = 'translate(' + cx + 'px,' + ty + 'px) translateX(-50%)';
    if (wasHidden) { void tip.offsetWidth; tip.style.transition = ''; }
  }
  collage.addEventListener('mousemove', function (ev) {
    var hit = maskHitTest(ev.clientX, ev.clientY);
    if (hit === collageHovered) return;
    if (collageHovered && collageHovered.el) collageHovered.el.classList.remove('is-hover');
    collageHovered = hit;
    if (hit && hit.el) hit.el.classList.add('is-hover');
    collage.style.cursor = hit ? 'pointer' : 'default';
    var tip = document.getElementById('collageTip');
    if (tip) {
      if (hit) {
        var wasHidden = tip.getAttribute('aria-hidden') !== 'false';
        var s = hit.data;
        var n = +s.n || 0;
        var noun = (n === 1) ? tt('unit.call') : tt('unit.calls');
        // Feeder blend: "12 calls · 3 visits today" when a visits stream
        // has sightings for this bird; the plain calls line otherwise.
        var v = visitCount(s.sci, s.com);
        tip.innerHTML = '<span class="ct-name">' + esc(s.com || s.sci) + '</span>'
          + '<span class="ct-w"> - </span>'
          + '<span class="ct-n">' + fmtN(n) + '</span>'
          + '<span class="ct-w"> ' + esc(noun) + (v ? '' : ' ' + esc(windowLabel(currentHours))) + '</span>'
          + (v
            ? '<span class="ct-w"> · </span><span class="ct-n">' + fmtN(v) + '</span>'
              + '<span class="ct-w"> ' + esc(v === 1 ? tt('unit.visit') : tt('unit.visits')) + ' ' + esc(windowLabel(currentHours)) + '</span>'
            : '');
        positionCollageTip(tip, hit, wasHidden);
        tip.setAttribute('aria-hidden', 'false');
      } else {
        tip.setAttribute('aria-hidden', 'true');
      }
    }
  });
  collage.addEventListener('mouseleave', function () {
    if (collageHovered && collageHovered.el) collageHovered.el.classList.remove('is-hover');
    collageHovered = null;
    var tip = document.getElementById('collageTip');
    if (tip) tip.setAttribute('aria-hidden', 'true');
  });
  collage.addEventListener('click', function (ev) {
    var hit = maskHitTest(ev.clientX, ev.clientY);
    if (!hit) return;
    // Tap a bird: info modal (default), reference call, or both, per
    // the tap_action setting. No detour through the atlas view.
    handleBirdTap(hit.data.sci);
  });

  // Debug hook - call __layout({ slugs, weights, n }) from devtools to
  // re-render the collage with a custom item set. Lets us prove the
  // nester handles 6/12/24/48 birds and varied size hierarchies without
  // touching the source.
  window.__layout = function (opts) {
    opts = opts || {};
    var allSlugs = Object.keys({"acanthis-flammea":[560,372],"accipiter-cooperii":[558,560],"accipiter-gentilis":[558,560],"accipiter-striatus":[375,560],"actitis-macularius":[560,409],"aechmophorus-occidentalis":[525,560],"aegolius-acadicus":[560,558],"aeronautes-saxatalis":[560,439],"agelaius-phoeniceus":[276,560],"aix-sponsa":[560,378],"ammodramus-savannarum":[560,436],"amphispiza-bilineata":[560,559],"anas-crecca":[560,288],"anas-platyrhynchos":[558,560],"anser-albifrons":[560,439],"anthus-rubescens":[375,560],"aphelocoma-californica":[560,373],"aphelocoma-woodhouseii":[468,560],"aquila-chrysaetos":[437,560],"archilochus-alexandri":[560,344],"ardea-alba":[560,465],"ardea-herodias":[560,373],"artemisiospiza-belli":[560,435],"asio-flammeus":[560,560],"asio-otus":[404,560],"athene-cunicularia":[560,373],"aythya-affinis":[560,372],"aythya-americana":[560,553],"aythya-collaris":[560,373],"aythya-valisineria":[560,373],"baeolophus-inornatus":[560,311],"bombycilla-cedrorum":[339,560],"bombycilla-garrulus":[560,559],"branta-canadensis":[560,559],"bubo-virginianus":[373,560],"bubulcus-ibis":[267,560],"bucephala-albeola":[560,408],"bucephala-clangula":[560,242],"buteo-jamaicensis":[560,374],"buteo-lagopus":[560,244],"buteo-lineatus":[463,560],"buteo-regalis":[408,560],"buteo-swainsoni":[560,408],"butorides-virescens":[555,560],"calamospiza-melanocorys":[560,374],"calidris-alba":[560,371],"calidris-alpina":[560,374],"callipepla-californica":[560,372],"calothorax-lucifer":[465,560],"calypte-anna":[560,344],"calypte-costae":[560,409],"cardellina-pusilla":[560,281],"cardellina-rubrifrons":[527,560],"cathartes-aura":[376,560],"catharus-guttatus":[560,333],"catharus-ustulatus":[560,408],"catherpes-mexicanus":[320,560],"certhia-americana":[201,560],"chaetura-vauxi":[560,374],"charadrius-vociferus":[560,408],"chondestes-grammacus":[560,559],"chordeiles-minor":[560,319],"cinclus-mexicanus":[560,465],"circus-hudsonius":[372,560],"cistothorus-palustris":[437,560],"coccothraustes-vespertinus":[560,466],"colaptes-auratus":[560,560],"columba-livia":[560,327],"columbina-passerina":[560,559],"contopus-sordidulus":[560,502],"coragyps-atratus":[560,557],"corvus-brachyrhynchos":[560,503],"corvus-corax":[343,560],"cyanocitta-stelleri":[363,560],"cygnus-buccinator":[560,370],"cypseloides-niger":[560,356],"dryobates-nuttallii":[560,321],"dryobates-pubescens":[560,558],"dryobates-villosus":[268,560],"dryocopus-pileatus":[492,560],"egretta-caerulea":[560,321],"egretta-thula":[560,374],"elanus-leucurus":[560,378],"empidonax-difficilis":[268,560],"empidonax-hammondii":[558,560],"empidonax-oberholseri":[495,560],"empidonax-traillii":[371,560],"empidonax-wrightii":[560,527],"eremophila-alpestris":[560,529],"euphagus-cyanocephalus":[560,371],"falco-columbarius":[560,408],"falco-mexicanus":[349,560],"falco-peregrinus":[465,560],"falco-sparverius":[560,370],"gavia-immer":[560,374],"geothlypis-tolmiei":[560,406],"geothlypis-trichas":[560,316],"glaucidium-gnoma":[560,560],"gymnogyps-californianus":[466,560],"haemorhous-mexicanus":[523,560],"haemorhous-purpureus":[560,387],"haliaeetus-leucocephalus":[560,434],"himantopus-mexicanus":[458,560],"hirundo-rustica":[560,410],"hydroprogne-caspia":[560,373],"icteria-virens":[560,293],"icterus-bullockii":[560,214],"icterus-cucullatus":[391,560],"icterus-galbula":[560,528],"icterus-parisorum":[560,266],"ixoreus-naevius":[560,558],"junco-hyemalis":[560,320],"lanius-ludovicianus":[408,560],"larus-californicus":[560,437],"larus-delawarensis":[560,376],"larus-glaucescens":[560,374],"larus-heermanni":[560,436],"larus-occidentalis":[560,412],"leiothlypis-celata":[522,560],"leiothlypis-lucidae":[351,560],"leucophaeus-atricilla":[560,373],"leucophaeus-pipixcan":[560,560],"leucosticte-tephrocotis":[560,465],"limosa-fedoa":[560,556],"lophodytes-cucullatus":[560,409],"loxia-curvirostra":[560,319],"mareca-americana":[560,375],"mareca-strepera":[560,372],"megaceryle-alcyon":[560,409],"megascops-kennicottii":[560,374],"melanerpes-formicivorus":[351,560],"melanerpes-lewis":[372,560],"meleagris-gallopavo":[560,373],"melospiza-georgiana":[320,560],"melospiza-lincolnii":[560,245],"melospiza-melodia":[560,352],"melozone-aberti":[560,268],"melozone-crissalis":[560,538],"melozone-fusca":[560,495],"mergus-merganser":[560,374],"mimus-polyglottos":[560,310],"mniotilta-varia":[560,351],"molothrus-ater":[560,505],"myadestes-townsendi":[560,436],"myiarchus-cinerascens":[560,532],"nucifraga-columbiana":[560,373],"numenius-americanus":[558,560],"nycticorax-nycticorax":[560,465],"oreothlypis-ruficapilla":[372,560],"pandion-haliaetus":[560,371],"passer-domesticus":[560,444],"passerculus-sandwichensis":[560,542],"passerella-iliaca":[560,350],"passerina-amoena":[560,465],"passerina-cyanea":[560,560],"patagioenas-fasciata":[560,500],"pelecanus-erythrorhynchos":[560,316],"pelecanus-occidentalis":[560,406],"perisoreus-canadensis":[560,349],"petrochelidon-pyrrhonota":[558,560],"phainopepla-nitens":[560,464],"phalacrocorax-auritus":[490,560],"phalaenoptilus-nuttallii":[560,373],"phasianus-colchicus":[560,409],"pheucticus-melanocephalus":[559,560],"pica-nuttalli":[560,320],"picoides-arcticus":[374,560],"pinicola-enucleator":[560,372],"pipilo-chlorurus":[560,318],"pipilo-erythrophthalmus":[352,560],"pipilo-maculatus":[443,560],"piranga-ludoviciana":[293,560],"piranga-rubra":[560,495],"plegadis-chihi":[560,372],"podiceps-nigricollis":[560,374],"podilymbus-podiceps":[560,374],"poecile-gambeli":[560,350],"poecile-rufescens":[560,339],"polioptila-caerulea":[560,557],"pooecetes-gramineus":[560,436],"progne-subis":[313,560],"psaltriparus-minimus":[560,428],"quiscalus-mexicanus":[560,269],"recurvirostra-americana":[268,560],"regulus-calendula":[496,560],"regulus-satrapa":[464,560],"riparia-riparia":[560,494],"rynchops-niger":[560,374],"salpinctes-obsoletus":[560,465],"sayornis-nigricans":[308,560],"sayornis-saya":[463,560],"selasphorus-platycercus":[560,497],"selasphorus-rufus":[560,436],"selasphorus-sasin":[434,560],"setophaga-coronata":[461,560],"setophaga-magnolia":[560,268],"setophaga-nigrescens":[560,350],"setophaga-occidentalis":[560,367],"setophaga-palmarum":[438,560],"setophaga-petechia":[560,268],"setophaga-ruticilla":[560,293],"setophaga-townsendi":[560,416],"sialia-currucoides":[558,560],"sialia-mexicana":[560,371],"sitta-canadensis":[560,379],"sitta-carolinensis":[436,560],"sitta-pygmaea":[560,407],"spatula-clypeata":[560,408],"spatula-discors":[560,493],"sphyrapicus-ruber":[560,558],"sphyrapicus-thyroideus":[374,560],"spinus-lawrencei":[560,373],"spinus-pinus":[560,516],"spinus-psaltria":[560,548],"spinus-tristis":[536,560],"spizella-atrogularis":[246,560],"spizella-breweri":[560,557],"spizella-passerina":[560,320],"spizelloides-arborea":[560,436],"stelgidopteryx-serripennis":[558,560],"sterna-forsteri":[560,373],"sterna-hirundo":[560,411],"streptopelia-decaocto":[560,393],"strix-occidentalis":[560,553],"sturnella-neglecta":[320,560],"sturnus-vulgaris":[560,545],"tachycineta-bicolor":[375,560],"tachycineta-thalassina":[560,435],"thalasseus-elegans":[560,407],"thryomanes-bewickii":[560,263],"toxostoma-redivivum":[560,298],"tringa-semipalmata":[560,464],"troglodytes-aedon":[560,494],"troglodytes-pacificus":[560,407],"turdus-migratorius":[560,402],"tyrannus-verticalis":[559,560],"tyrannus-vociferans":[495,560],"tyto-alba":[560,464],"urile-penicillatus":[296,560],"vireo-bellii":[560,559],"vireo-cassinii":[560,319],"vireo-gilvus":[464,560],"vireo-huttoni":[410,560],"xanthocephalus-xanthocephalus":[293,560],"zenaida-asiatica":[560,558],"zenaida-macroura":[522,560],"zonotrichia-atricapilla":[560,238],"zonotrichia-leucophrys":[560,313],"zonotrichia-querula":[560,294]});
    var slugs = opts.slugs || allSlugs.slice(0, opts.n || 12);
    var weights = opts.weights;
    var items = slugs.map(function (slug, i) {
      // Recover a sci name from the slug - capitalize first segment.
      var parts = slug.split('-');
      var sci = parts.slice(0, 2).map(function (p, j) { return j === 0 ? p[0].toUpperCase() + p.slice(1) : p; }).join(' ');
      var n;
      if (weights === 'uniform') n = 10;
      else if (weights === 'extreme') n = i === 0 ? 500 : 1;
      else if (Array.isArray(weights)) n = weights[i] || 1;
      else n = Math.pow(0.55, i) * 100; // default hierarchy
      var it = { sci: sci, com: sci, n: n };
      // Optional pose control for layout previews: a confidence below
      // sitConfidence flies the bird (wings-spread silhouette), at/above
      // it perches; omitted leaves the default (perched).
      if (typeof opts.conf === 'number') it.best_conf = opts.conf;
      return it;
    });
    renderCollage(items);
    return { rendered: items.length, mode: weights || 'hierarchy' };
  };

  // Collage renders whatever is in DATA.recent.species. When the picker
  // changes, refreshRecent() refetches and re-renders. Empty state shows
  // a "no detections in this window" message.
  function renderCollageFromData(animate) {
    var items = (DATA.recent && DATA.recent.species) || [];
    renderCollage(items, animate);
  }
  var rTimer;
  window.addEventListener('resize', function () {
    clearTimeout(rTimer);
    rTimer = setTimeout(function () {
      // (The activity heatmap reflows in pure CSS - no re-render needed.)
      renderCollageFromData();
    }, 120);
  });

  // ---- Stats / Atlas data ----
  // innerHTML setter that skips identical content - re-assigning the
  // same markup still recreates every node (a visible flash on the 30s
  // poll); comparing first makes the no-change case a true no-op.
  function setHtml(el, html) {
    if (!el || el.__lastHtml === html) return false;
    el.__lastHtml = html;
    el.innerHTML = html;
    return true;
  }
  function setRow(id, label, val) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = '<span>' + label + '</span><span>' + (val == null || val === '' ? '-' : val) + '</span>';
  }
  function liRow(yr, label, ct, sci) {
    var attr = sci ? ' data-sci="' + esc(sci) + '"' : '';
    return '<li' + attr + '><span class="yr">' + esc(yr) + '</span><span>' + esc(label) +
      '</span><span class="ct">' + (ct == null ? '-' : esc(ct)) + '</span></li>';
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  // HTML-escape for every string interpolated into markup. Species names
  // arrive from the BirdNET-Go API or MQTT sensor states - external data
  // rendered inside the HA frontend, so it must never carry markup.
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtN(n) {
    if (n == null) return '-';
    if (n >= 10000) return (n / 1000).toFixed(1) + 'k';
    return n.toLocaleString(BCP47);
  }

  // Human label for the current time-window picker selection - replaces
  // a bare "window" with the span it actually covers. Thresholds match
  // the winPick buttons (1H / 12H / 24H / 7D / ALL).
  function windowLabel(h) {
    if (windowToday) return tt('window.today');
    if (h <= 1) return tt('window.thisHour');
    if (h <= 12) return tt('window.past12h');
    if (h <= 24) return tt('window.past24h');
    if (h <= 168) return tt('window.thisWeek');
    return tt('window.allTime');
  }

  // ---- Live Pi data layer ----
  // All views read from this DATA object. Populated by fetchAll() on page
  // load and by refreshRecent() when the window picker changes.
  var STATS_DAYS = 30;
  var DATA = {
    stats: null,        // ./avian/api/birdnet-api.php?action=stats (totals/today/week/last_hour/started)
    lifelist: null,     // ./avian/api/birdnet-api.php?action=lifelist (every species ever detected)
    timeseries: null,   // ./avian/api/birdnet-api.php?action=timeseries (daily + hourly aggregates)
    firstseen: null,    // ./avian/api/birdnet-api.php?action=firstseen (newest lifelist additions)
    recent: null,       // ./avian/api/birdnet-api.php?action=recent&hours=N (refetched on picker change)
    activity: null,     // ./avian/api/birdnet-api.php?action=activity&hours=N (per-species hourly heatmap)
    visits: null,       // vvRecent(hours) - feeder-camera sightings, when configured
  };
  // Set by the most recent refreshAll() when the stats/lifelist fetches
  // (the primary summary/daily calls) came back 401 - BirdNET-Go's
  // "Private Mode" gating the whole API behind login with no api_token
  // configured. Read by renderAtlas to swap its normal empty state for a
  // message that says what's actually wrong, instead of a silent blank.
  var apiPrivateMode = false;
  // Same idea when those primary fetches failed for any other reason
  // (unreachable host, timeout, no HA fallback data) - the collage and
  // atlas say so instead of sitting blank (#73).
  var apiUnreachable = false;
  function apiErrorText() {
    if (apiPrivateMode) return tt('error.privateMode');
    if (!apiUnreachable) return '';
    // 'auto' tried HA history too: say when that found no sensors at all.
    return fetchJson.haWhy === 'no BirdNET-Go MQTT sensors found'
      ? tt('error.unreachableNoMqtt') : tt('error.unreachable');
  }

  // Derived chart arrays, backfilled so 30 buckets always exist.
  var STATS = {
    detPerDay:  new Array(STATS_DAYS).fill(0), // [day] total detections
    specPerDay: new Array(STATS_DAYS).fill(0), // [day] unique species
    byHour:     new Array(24).fill(0),         // [hour-of-day] detections
  };

  // Map sci -> all-time detection count, populated from lifelist for atlas.
  var speciesTotals = {};

  // Feeder-visit count for a species in the current window: 0 when no
  // visits stream is configured (or it has nothing for this species), so
  // every caller can render unconditionally and the "visits" chrome only
  // appears where there's a number to show.
  function visitCount(sci, com) {
    var by = DATA.visits && DATA.visits.bySci;
    if (!by) return 0;
    var r = by[String(sci == null ? '' : sci).toLowerCase()];
    if (!r && com != null) r = by[String(com).toLowerCase()];
    return r ? (+r.n || 0) : 0;
  }

  // Legacy-URL dispatcher (see the BirdNET-Go adapter block at the top of
  // this file). Call sites throughout this file still ask for the BirdNET-Pi
  // PHP shims; this recognises those URLs and answers them from BirdNET-Go's
  // REST API instead, returning the exact same JSON shapes. Anything else
  // falls through to a plain fetch. opts.quiet: a side lookup whose data
  // source (REST or HA history) must not change what the rest of the card
  // believes about where its data came from (fetchJson.viaHa / .haWhy).
  function fetchJson(url, opts) {
    var quiet = !!(opts && opts.quiet);
    var m = /avian\/api\/([a-z-]+)\.php(?:\?(.*))?$/.exec(url);
    if (m) {
      var q = {};
      (m[2] || '').split('&').forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf('=');
        if (i < 0) { q[decodeURIComponent(kv)] = ''; return; }
        q[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, '%20'));
      });
      if (m[1] === 'wiki') return bgWiki(q.sci || '', WIKI_LANG);
      if (m[1] === 'birdnet-api') {
        // Data-source routing: 'api' = BirdNET-Go REST only, 'ha' = HA
        // history of the MQTT sensors only, 'auto' (default) = REST first,
        // falling back to HA history when the REST call fails (e.g. the
        // add-on's port isn't reachable from this browser).
        var mode = AV_CFG.dataSource || 'auto';
        var API_TIMEOUT_MS = 15000;
        var pick = function (apiRaw, ha) {
          // A BirdNET-Go host that never answers (VPN without internal
          // DNS, a dropped LAN route) used to hang refreshAll() for a
          // minute or more with a blank card (#73). Give up after
          // API_TIMEOUT_MS so 'auto' can fall back to HA history and the
          // card can say what's wrong.
          var api = function () {
            return new Promise(function (resolve, reject) {
              var t = setTimeout(function () { reject('timeout'); }, API_TIMEOUT_MS);
              apiRaw().then(function (v) { clearTimeout(t); resolve(v); },
                            function (e) { clearTimeout(t); reject(e); });
            });
          };
          // fetchJson.viaHa: the data on screen came from HA's MQTT history,
          // which carries no audio - the atlas and detail view then say
          // recordings need the direct connection instead of offering play
          // buttons that can only fail (#73).
          var viaHa = function () {
            return ha().then(function (v) { if (!quiet) fetchJson.viaHa = true; return v; });
          };
          var viaApi = function () {
            return api().then(function (v) { if (!quiet) fetchJson.viaHa = false; return v; });
          };
          if (mode === 'ha') return haAvailable() ? viaHa() : Promise.reject('HA data source needs the card (hass) or a haToken');
          if (mode === 'api' || !haAvailable()) return viaApi();
          return viaApi().catch(function (apiErr) {
            // Keep the fallback's own reason so the card can explain why
            // it found nothing (#73) - read by apiErrorText().
            return viaHa().then(function (v) { if (!quiet) fetchJson.haWhy = ''; return v; },
              function (haErr) { if (!quiet) fetchJson.haWhy = haErr; return Promise.reject(apiErr); });
          });
        };
        var hours, sci2, days2, lim;
        switch (q.action || 'stats') {
          case 'stats':
            return pick(bgStats, hhStats);
          case 'lifelist':
            return pick(bgLifelist, hhLifelist);
          case 'recent':
            hours = Math.max(1 / 60, Math.min(1000000, +q.hours || 24));
            return pick(function () { return bgRecent(hours); }, function () { return hhRecent(hours); });
          case 'activity':
            hours = Math.max(1 / 60, Math.min(1000000, +q.hours || 24));
            return pick(function () { return bgActivity(hours); }, function () { return hhActivity(hours); });
          case 'species':
            sci2 = q.sci || '';
            return pick(function () { return bgSpecies(sci2); }, function () { return hhSpecies(sci2); });
          case 'timeseries':
            days2 = Math.max(1, Math.min(90, +q.days || 30));
            return pick(function () { return bgTimeseries(days2); }, function () { return hhTimeseries(days2); });
          case 'firstseen':
            lim = Math.max(1, Math.min(50, +q.limit || 10));
            return pick(function () { return bgFirstseen(lim); }, function () { return hhFirstseen(lim); });
        }
      }
      return Promise.reject(404);
    }
    return fetch(url, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); });
  }

  function backfillDaily(daily, days) {
    // Build a continuous array of (days) length, ending today.
    var byDate = {};
    (daily || []).forEach(function (row) { byDate[row.date] = row; });
    var out = new Array(days).fill(null).map(function () { return { detections: 0, species: 0 }; });
    var today = new Date();
    for (var i = 0; i < days; i++) {
      var d = new Date(today);
      d.setDate(today.getDate() - (days - 1 - i));
      var key = d.toISOString().slice(0, 10);
      if (byDate[key]) {
        out[i].detections = +byDate[key].detections || 0;
        out[i].species    = +byDate[key].species    || 0;
      }
    }
    return out;
  }

  function recomputeDerived() {
    var ts = DATA.timeseries || { daily: [], by_hour: [] };
    var ll = DATA.lifelist || { species: [] };
    var rows = backfillDaily(ts.daily, STATS_DAYS);
    STATS.detPerDay  = rows.map(function (r) { return r.detections; });
    STATS.specPerDay = rows.map(function (r) { return r.species; });
    var byHour = new Array(24).fill(0);
    (ts.by_hour || []).forEach(function (r) { byHour[+r.hour] = +r.detections; });
    STATS.byHour = byHour;
    speciesTotals = {};
    (ll.species || []).forEach(function (s) { speciesTotals[s.sci] = +s.n; });
  }

  // Activity heatmap (BirdNET-Go dashboard style): one row per species
  // (most-heard first), one cell per hour of day. A cell's tint deepens
  // with its detection count (5 log steps) and the number prints inside.
  // The panel scrolls vertically when there are many species and
  // horizontally on narrow screens (fixed cell width, sticky name
  // column). Windows longer than a day aggregate hour-of-day over the
  // last 7 days - the caption says which.
  function renderActivity(animate) {
    var tl = document.getElementById('statsTimeline');
    if (!tl) return;
    var act = DATA.activity || {};
    var species = (act.species || []).slice();
    if (!species.length) {
      setHtml(tl, '<div class="stats-hm-empty">' + esc(tt('stats.heatmapEmpty')) + '</div>');
      return;
    }
    var MAX_ROWS = 40;
    var trimmed = species.length > MAX_ROWS;
    if (trimmed) species = species.slice(0, MAX_ROWS);

    var winHours = act.win_hours || Math.min(currentHours, 7 * 24);
    var maxN = 1;
    species.forEach(function (s) {
      (s.byHour || []).forEach(function (n) { if (+n > maxN) maxN = +n; });
    });
    // 5 tint steps on a log scale, so one loud dawn chorus doesn't wash
    // every other cell down to the faintest shade.
    function shade(n) {
      return Math.max(1, Math.min(5, Math.ceil(5 * Math.log(1 + n) / Math.log(1 + maxN))));
    }

    // Hours of day inside the window: a rolling sub-day window covers a
    // contiguous (midnight-wrapping) hour range ending now; cells outside
    // it get .off so the window's extent reads at a glance.
    var inWin = new Array(24).fill(true);
    if (winHours < 24) {
      inWin.fill(false);
      var nowH = new Date().getHours();
      for (var k = 0; k < Math.min(24, Math.ceil(winHours)); k++) {
        inWin[(nowH - k + 24) % 24] = true;
      }
    }

    var head = '<div class="stats-hm-head"><span class="stats-hm-name"></span>';
    for (var hh = 0; hh < 24; hh++) head += '<span class="stats-hm-hr">' + pad(hh) + '</span>';
    head += '<span class="stats-hm-tot">' + esc(tt('stats.heatmapTotal')) + '</span></div>';

    var rows = species.map(function (s) {
      var cells = '';
      for (var h = 0; h < 24; h++) {
        var n = +((s.byHour || [])[h]) || 0;
        cells += '<span class="stats-hm-cell' + (n ? ' l' + shade(n) : '') +
          (inWin[h] ? '' : ' off') + '">' + (n ? fmtN(n) : '') + '</span>';
      }
      return '<div class="stats-hm-row" data-sci="' + esc(s.sci) + '">'
        + '<span class="stats-hm-name"><span class="com">' + esc(s.com || s.sci) + '</span></span>'
        + cells
        + '<span class="stats-hm-tot">' + fmtN(s.n) + '</span></div>';
    }).join('');

    // Past the 7-day cap (the ALL window) the matrix only covers the
    // last week - say so instead of implying all time.
    var cap = currentHours > 7 * 24
      ? tt('stats.byHourDayCap')
      : tt('stats.byHourCap', { window: windowLabel(currentHours) });
    if (trimmed) cap += ' · ' + tt('stats.heatmapTrim', { max: MAX_ROWS, total: act.species.length });

    setHtml(tl,
      '<div class="stats-hm">' + head + rows + '</div>'
      + '<div class="stats-hm-cap">' + esc(cap) + '</div>');
    if (animate) playStatsEntrance();
  }

  // Cross-highlight between the heatmap rows and the right-side
  // species lists. Delegated off the stats view so it survives the
  // periodic re-render of both halves.
  (function wireStatsHighlight() {
    var v1 = document.getElementById('v1');
    if (!v1) return;
    function setHi(sci, on) {
      if (!sci) return;
      var esc = sci.replace(/"/g, '\"');
      v1.querySelectorAll('.stats-hm-row[data-sci="' + esc + '"], .stats-side li[data-sci="' + esc + '"]')
        .forEach(function (el) { el.classList.toggle('sync-hi', on); });
    }
    v1.addEventListener('mouseover', function (ev) {
      var el = ev.target.closest && ev.target.closest('[data-sci]');
      if (el) setHi(el.getAttribute('data-sci'), true);
    });
    v1.addEventListener('mouseout', function (ev) {
      var el = ev.target.closest && ev.target.closest('[data-sci]');
      if (el) {
        // Only clear if we're actually leaving the element (not moving
        // to a child).
        var to = ev.relatedTarget;
        if (to && el.contains(to)) return;
        setHi(el.getAttribute('data-sci'), false);
      }
    });
  })();

  // ---- Side text lists (real Pi data) ----
  function renderStatsLists() {
    var stats = DATA.stats || {};
    var recent = DATA.recent || { species: [] };
    var firstseen = DATA.firstseen || { species: [] };

    // By Period - pulled directly from ./avian/api/birdnet-api.php?action=stats so the numbers
    // are authoritative (BirdNET-Pi's own counts).
    var last_hour = (stats.last_hour && stats.last_hour.detections) || 0;
    var today_det = (stats.today && stats.today.detections) || 0;
    var week_det = (stats.week && stats.week.detections) || 0;
    var all_det = (stats.totals && stats.totals.detections) || 0;
    setHtml(document.getElementById('statsByPeriod'),
        liRow(tt('stats.badgeNow'),   tt('stats.lastHour'),  fmtN(last_hour))
      + liRow(tt('stats.badgeToday'), tt('stats.today'),     fmtN(today_det))
      + liRow(tt('stats.badgeWeek'),  tt('stats.last7days'), fmtN(week_det))
      + liRow(tt('stats.badgeAll'),   tt('stats.allTime'),   fmtN(all_det)));

    // Top Species - top 5 species in the current window. ./avian/api/birdnet-api.php?action=recent
    // already returns species sorted by last_seen DESC; re-sort by count.
    var ranked = (recent.species || [])
      .slice()
      .sort(function (a, b) { return (+b.n) - (+a.n); })
      .slice(0, 5);
    setHtml(document.getElementById('statsTopSpec'), ranked.length
      ? ranked.map(function (s, i) { return liRow(pad(i + 1), s.com, fmtN(+s.n), s.sci); }).join('')
      : liRow('-', tt('stats.noneInWindow'), ''));
    document.getElementById('statsTopSpecCap').textContent =
      tt('stats.topSpecCap', { window: windowLabel(currentHours) });

    // First Detections - newest additions to the life list, with a
    // "Xd ago" label computed from first_seen.
    var fs = (firstseen.species || []).slice(0, 5);
    var now = Date.now();
    setHtml(document.getElementById('statsFirstSeen'), fs.length
      ? fs.map(function (s) {
          var t = Date.parse((s.first_seen || '').replace(' ', 'T'));
          var label = '-';
          if (!isNaN(t)) {
            var daysAgo = Math.floor((now - t) / 86400000);
            label = daysAgo === 0 ? tt('stats.today')
              : relTimeAgo(daysAgo, 'day', tt('stats.daysAgo', { n: daysAgo }));
          }
          return liRow(label, s.com, '', s.sci);
        }).join('')
      : liRow('-', tt('stats.noneYet'), ''));

    renderMicOfflineNote();
  }

  // Discovered-microphone availability note - a small muted line under
  // "By Period" that only appears while at least one auto-discovered mic
  // sensor is offline (native HA MQTT discovery flips it to 'unavailable'
  // when the source drops). Silent (element stays hidden) the rest of the
  // time, including when the card isn't using any HA sensors at all.
  function renderMicOfflineNote() {
    var el = document.getElementById('statsMicNote');
    if (!el) return;
    hhOfflineMics().then(function (offline) {
      if (!offline.length) {
        el.hidden = true;
        el.textContent = '';
        return;
      }
      el.hidden = false;
      // Name the mic when HA can format entity names and exactly one is
      // offline - a name reads better than a count of one. Any other
      // case (no formatter, or several mics down) keeps the plain count,
      // which also reads fine as a list of names would get long.
      var name = offline.length === 1
        ? haEntityLabel(AV_CFG.__getHass && AV_CFG.__getHass(), offline[0].sci)
        : '';
      el.textContent = name
        ? tt('stats.micOfflineNamed', { name: name })
        : tt('stats.micsOffline', { n: offline.length });
    });
  }

  // ---- Atlas: field-guide card grid ----
  // External "read more" link. Points at the active locale's Wikipedia so
  // the link lands on the same-language article as the fetched summary;
  // with WIKI_LANG='en' this is byte-identical to the original.
  function wikiUrl(sci, lang) {
    return 'https://' + (lang || WIKI_LANG) + '.wikipedia.org/wiki/' + encodeURIComponent(sci.replace(/ /g, '_'));
  }

  // Tiny inline icons - monochrome, ink-only, match the page palette.
  var ICON_PLAY = '<svg viewBox="0 0 12 12" fill="currentColor"><path d="M3 2 L10 6 L3 10 Z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 12 12" fill="currentColor"><rect x="3" y="2" width="2.5" height="8"/><rect x="6.5" y="2" width="2.5" height="8"/></svg>';

  // Atlas playback state lives at module level: the grid is rebuilt when
  // its data changes, and a per-render state would strand a playing clip
  // (and stack duplicate grid-level listeners).
  var currentAudio = null;
  var currentBtn = null;
  function renderAtlas(animate) {
    var grid = document.getElementById('atlasGrid');
    if (!grid) return;

    var lifelist = (DATA.lifelist && DATA.lifelist.species) || [];
    var recent = (DATA.recent && DATA.recent.species) || [];
    // Window count lookup: sci -> count in current window.
    var winBySci = {};
    recent.forEach(function (s) { winBySci[s.sci] = +s.n; });

    if (!lifelist.length) {
      // Private Mode (401 on the primary summary/daily fetches) gets its
      // own message instead of the generic "nothing yet" copy - the fix
      // (set api_token) is different from "wait for detections".
      setHtml(grid, apiErrorText()
        ? '<div class="atlas-empty"><p>' + esc(apiErrorText()) + '</p></div>'
        : '<div class="atlas-empty">' +
          '<p>' + esc(tt('atlas.emptyTitle')) + '</p>' +
          '<p class="hint">' + esc(tt('atlas.emptyHint')) + '</p>' +
          '</div>');
      return;
    }

    // Time-window filter: when a windowed view is selected, only show
    // species heard in that window. ALL preserves the full lifelist.
    var isAllWindow = currentHours >= 1000000;
    var filtered = isAllWindow
      ? lifelist
      : lifelist.filter(function (s) { return (winBySci[s.sci] || 0) > 0; });
    if (!filtered.length) {
      setHtml(grid, '<div class="atlas-empty">' +
        '<p>' + esc(tt('atlas.noWindowTitle')) + '</p>' +
        '<p class="hint">' + esc(tt('atlas.noWindowHint')) + '</p>' +
        '</div>');
      return;
    }

    // Sort by the atlas-sort segmented control (defaults to "count" =
    // most-heard all time).
    var sortMode = (window.__atlasSort) || 'count';
    var species = filtered.slice();
    if (sortMode === 'count') {
      species.sort(function (a, b) { return (+b.n) - (+a.n); });
    } else if (sortMode === 'recent') {
      species.sort(function (a, b) {
        return (b.last_seen || '').localeCompare(a.last_seen || '');
      });
    } else if (sortMode === 'alpha') {
      species.sort(function (a, b) {
        return (a.com || a.sci || '').localeCompare(b.com || b.sci || '');
      });
    }

    // A species is a "lifer" in the current view if its all-time first
    // detection falls inside the selected window - i.e. it was newly added
    // to the life list this 1h / 12h / 24h / 7d. Never shown for the ALL
    // window (every species would qualify against an open-ended span).
    var now = Date.now();
    var windowStartMs = now - (windowToday ? hoursSinceMidnight() : currentHours) * 3600000;
    var atlasHtml = species.map(function (s) {
      var total = +s.n || 0;
      var win = winBySci[s.sci] || 0;
      var firstMs = Date.parse((s.first_seen || '').replace(' ', 'T'));
      var isLifer = !isAllWindow && !isNaN(firstMs) && firstMs >= windowStartMs;
      var sketchSrc = assetSrc(s.sci, 1) + '?v=' + SKETCH_VERSION;
      // The "all time" window makes the windowed count identical to the
      // all-time count - collapse to a single stat rather than print the
      // same number twice. Otherwise label the count with its span.
      var statRows = currentHours >= 1000000
        ? '<div><span class="n">' + fmtN(total) + '</span><span class="lbl-inline">' + esc(tt('atlas.allTime')) + '</span></div>'
        : '<div><span class="n">' + fmtN(win) + '</span><span class="lbl-inline">' + esc(windowLabel(currentHours)) + '</span></div>'
          + '<div><span class="n">' + fmtN(total) + '</span><span class="lbl-inline">' + esc(tt('atlas.allTime')) + '</span></div>';
      // Feeder blend: a "visits" line under the call counts whenever the
      // camera stream saw this species in the same window.
      var visits = visitCount(s.sci, s.com);
      if (visits) {
        statRows += '<div><span class="n">' + fmtN(visits) + '</span><span class="lbl-inline">'
          + esc(visits === 1 ? tt('unit.visit') : tt('unit.visits')) + '</span></div>';
      }
      return ''
        + '<article class="bird-card" data-sci="' + esc(s.sci) + '">'
        +   (isLifer ? '<span class="lifer-badge" title="' + esc(tt('atlas.newTitle')) + '">' + esc(tt('atlas.new')) + '</span>' : '')
        +   '<div class="stat">' + statRows + '</div>'
        +   '<div class="img-wrap">'
        +     '<img loading="lazy" decoding="async" src="' + sketchSrc + '" alt="' + esc(s.com) + '"' + birdImgAttrs(s.sci, 1) + '>'
        +   '</div>'
        +   '<h3>' + esc(s.com) + '</h3>'
        +   '<div class="sci">' + esc(s.sci) + '</div>'
        +   '<div class="spectro-wrap" aria-hidden="true"></div>'
        +   '<div class="actions">'
        +     (fetchJson.viaHa
                ? '<button type="button" class="chip play" data-action="play" disabled title="' + esc(tt('audio.mqttOnly')) + '" aria-label="' + esc(tt('audio.mqttOnly')) + '">'
                : '<button type="button" class="chip play" data-action="play" aria-label="play recording">')
        +       ICON_PLAY + '<span>play</span>'
        +     '</button>'
        +   '</div>'
        + '</article>';
    }).join('');
    // Unchanged markup: leave the DOM (and its wired listeners) alone -
    // no flash on the silent poll. The entrance replay still runs when
    // a view switch asks for it.
    if (!setHtml(grid, atlasHtml)) {
      if (animate) playAtlasEntrance();
      return;
    }

    // Wire audio playback + spectrogram load.
    // - Only one card plays at a time. Clicking play on a different card
    //   stops the current one first.
    // - The spectrogram is lazily fetched on first play (saves a Pi hit
    //   for every card visible on initial render).
    // - If the recording endpoint 404s (no detection yet for this
    //   species), the button reverts and shows "no audio".
    function setBtnState(btn, state) {
      btn.setAttribute('data-state', state);
      if (state === 'playing') {
        btn.setAttribute('data-active', 'true');
        btn.innerHTML = ICON_PAUSE + '<span>stop</span>';
      } else if (state === 'loading') {
        btn.setAttribute('data-active', 'true');
        btn.innerHTML = ICON_PLAY + '<span>...</span>';
      } else if (state === 'missing') {
        btn.setAttribute('data-active', 'false');
        btn.innerHTML = ICON_PLAY + '<span>no audio</span>';
        setTimeout(function () {
          if (btn.getAttribute('data-state') === 'missing') {
            btn.innerHTML = ICON_PLAY + '<span>play</span>';
            btn.setAttribute('data-state', 'idle');
          }
        }, 2200);
      } else {
        btn.setAttribute('data-active', 'false');
        btn.innerHTML = ICON_PLAY + '<span>play</span>';
      }
    }
    function clearProgressOn(card) {
      if (!card) return;
      var sw = card.querySelector('.spectro-wrap');
      if (sw) sw.style.setProperty('--prog', '0%');
      card.removeAttribute('data-playing');
    }
    function stopCurrent() {
      audioRelease(stopCurrent);
      if (currentAudio) {
        try { currentAudio.pause(); } catch (e) {}
        currentAudio = null;
      }
      if (currentBtn) {
        var card = currentBtn.closest('.bird-card');
        clearProgressOn(card);
        setBtnState(currentBtn, 'idle');
        currentBtn = null;
      }
    }
    grid.querySelectorAll('[data-action="play"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var card = btn.closest('.bird-card');
        if (btn === currentBtn) { stopCurrent(); return; }
        stopCurrent();
        audioClaim(stopCurrent);   // stop any modal-recording / live-stream audio
        setBtnState(btn, 'loading');
        currentBtn = btn;
        // The PHP shim resolved sci -> newest recording server-side. Here we
        // first look up the species' latest BirdNET-Go detection (one cached
        // /detections query), then carry on with the resolved clip URL.
        resolveSpeciesAudio(card.dataset.sci).then(function (resolvedUrl) {
        if (currentBtn !== btn) return;   // user clicked away mid-resolve
        card.dataset.audio = resolvedUrl;
        // Render the spectrogram client-side from the recording's audio so
        // it matches the active theme. paintSpectrogram paints with the
        // --paper/--ink palette per data-theme (the same canvas the modal
        // recordings use), instead of a fixed-colour PNG that can't follow
        // light/dark mode. Decoded buffers are cached per URL.
        var spectroWrap = card.querySelector('.spectro-wrap');
        if (spectroWrap && !spectroWrap.firstChild) {
          var canvas = document.createElement('canvas');
          spectroWrap.appendChild(canvas);
          var aurl = card.dataset.audio;
          if (_decodedCache[aurl]) {
            paintSpectrogram(canvas, _decodedCache[aurl]);
          } else {
            var actx = getSpecCtx();
            if (actx) {
              bgAudioFetch(aurl)
                .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
                .then(function (b) { return actx.decodeAudioData(b); })
                .then(function (buf) {
                  _decodedCache[aurl] = buf;
                  // Guard on document containment, not spectroWrap.contains:
                  // a 30s refreshAll() poll can rebuild the atlas and detach
                  // this card mid-decode. The detached wrap still "contains"
                  // its canvas, but a detached node measures 0x0, which would
                  // trap paintSpectrogram in its size-retry loop forever.
                  if (document.contains(canvas)) paintSpectrogram(canvas, buf);
                })
                .catch(function () { if (spectroWrap.contains(canvas)) spectroWrap.removeChild(canvas); });
            } else {
              spectroWrap.removeChild(canvas);
            }
          }
        }
        // Start audio.
        var audio = makeAudio(card.dataset.audio);
        audio.addEventListener('canplay', function () {
          if (currentBtn !== btn) return; // user clicked away
          setBtnState(btn, 'playing');
          card.setAttribute('data-playing', 'true');
          audio.play();
        });
        // Progress bar on the spectrogram strip.
        audio.addEventListener('timeupdate', function () {
          if (currentBtn !== btn) return;
          var pct = audio.duration ? (audio.currentTime / audio.duration * 100) : 0;
          if (spectroWrap) spectroWrap.style.setProperty('--prog', pct.toFixed(1) + '%');
        });
        audio.addEventListener('ended', function () {
          if (currentBtn === btn) stopCurrent();
        });
        audio.addEventListener('error', function () {
          if (currentBtn === btn) {
            setBtnState(btn, 'missing');
            clearProgressOn(card);
            currentAudio = null; currentBtn = null;
          }
        });
        currentAudio = audio;
        audio.load();
        }).catch(function () {
          // No detection (or clip) for this species - mirror the old
          // 404-from-recording.php behaviour.
          if (currentBtn !== btn) return;
          clearProgressOn(card);
          setBtnState(btn, 'missing');
          currentBtn = null;
        });
      });
    });

    // Spectrogram click = scrub to that position (if playing) or restart.
    // Wired once - the listener lives on the grid (which survives
    // rebuilds) and reads the module-level playback state.
    if (!grid.__scrubWired) {
    grid.__scrubWired = true;
    grid.addEventListener('click', function (ev) {
      var sw = ev.target.closest && ev.target.closest('.spectro-wrap');
      if (!sw || !sw.firstChild) return;
      var card = sw.closest('.bird-card');
      var btn = card.querySelector('[data-action="play"]');
      // If this card is the active one, scrub.
      if (currentBtn === btn && currentAudio && currentAudio.duration) {
        var rect = sw.getBoundingClientRect();
        var pct = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        currentAudio.currentTime = pct * currentAudio.duration;
      } else {
        // Otherwise start playback from the top.
        btn.click();
      }
    });
    }
    if (animate) playAtlasEntrance();
  }

  // ---- Latest-bird view (#94) ----
  // Only the most recently heard species in the current window, drawn
  // large: its perched illustration, its name (common and/or scientific,
  // following the names setting), how long ago it was heard, and - when
  // that detection is in the species' detection list - how sure BirdNET
  // was. It reads DATA.recent like the collage, so every data source
  // (BirdNET-Go's API, HA's MQTT history) and every refresh trigger (the
  // poll, the live stream, an MQTT push) moves it on the same way. Tapping
  // the bird goes through the same tap dispatcher as the collage.
  var latestEl = document.getElementById('latestBird');
  // Local "YYYY-MM-DD HH:MM[:SS]" (or with a T) -> ms epoch; NaN if not one.
  function stampMs(v) {
    var m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?/.exec(String(v || ''));
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime() : NaN;
  }
  // Start of the selected window, exactly. The collage's hourly
  // aggregation (bgRecent) counts a whole hour bucket that overlaps the
  // window edge - fine for sizing a flock, but this view names one call,
  // so a call from before the edge must not be it.
  function latestCutoff() {
    if (windowToday) {
      var n = new Date();
      return new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    }
    return currentHours >= 1000000 ? -Infinity : Date.now() - currentHours * 3600000;
  }
  // The newest row by last_seen that lies inside the window. Rows are
  // only used when they were fetched for the window now selected - a
  // window change whose fetch failed leaves the previous window's rows
  // in DATA.recent, and its bird isn't this window's latest. Rows without
  // a timestamp only win when nothing has one, and never in a window
  // shorter than a day: there the rows come from hour buckets that can
  // overlap the window edge, and an undated row can't be checked.
  function latestSpecies() {
    if (!DATA.recent || DATA.recentKey !== windowKey()) return null;
    var rows = (DATA.recent.species || []).filter(function (s) { return s && s.sci; });
    var timed = rows.filter(function (s) { return !isNaN(stampMs(s.last_seen)); });
    if (!timed.length) return (windowToday || currentHours >= 24) ? (rows[0] || null) : null;
    var cutoff = latestCutoff(), best = null, bestT = -Infinity;
    timed.forEach(function (s) {
      var t = stampMs(s.last_seen);
      if (t >= cutoff && t > bestT) { best = s; bestT = t; }
    });
    return best;
  }
  // A timestamp in last_seen's format ("YYYY-MM-DD HH:MM:SS"). The API
  // splits a detection's into date + time; some builds send one ISO
  // string in the date field.
  function detectionStamp(d) {
    var ds = String(d.d || '');
    return (/[T ]\d\d:/.test(ds) ? ds.replace('T', ' ') : ds + ' ' + (d.t || '')).slice(0, 19);
  }
  // Confidence of the detection on show: the entry of the species'
  // detection list with last_seen's exact timestamp (to the second; when
  // last_seen only has minutes, the one call in that minute). Unknown (no
  // match, or the lookup failed) leaves the confidence off rather than
  // guessing - the window's best confidence would misstate this one call.
  // A failed or unmatched lookup (the list can lag the summary) is tried
  // again on a later render, up to LATEST_CONF_TRIES times per detection.
  // It runs only while the view is on screen, and its data source stays
  // its own: the quiet fetch doesn't touch the card-wide API-vs-MQTT flag
  // the atlas and the details modal read.
  // After an answer that had no match, the next try waits out the species
  // fetch's 30 s memo, so it's a fresh request rather than the same cached
  // answer counted again. A failed request isn't cached; it retries at once.
  var LATEST_CONF_TRIES = 3, LATEST_CONF_SPACING = 31000;
  var latestConf = { key: '', conf: null, tries: 0, busy: false, at: 0 };
  function lookupLatestConf(s, key) {
    if (latestConf.key !== key) latestConf = { key: key, conf: null, tries: 0, busy: false, at: 0 };
    var mine = latestConf;
    if (mine.conf != null || mine.busy || mine.tries >= LATEST_CONF_TRIES) return;
    if (mine.at && Date.now() - mine.at < LATEST_CONF_SPACING) return;
    if (currentView !== 3 || document.hidden || !latestEl || !latestEl.isConnected) return;
    var want = String(s.last_seen || '').replace('T', ' ').slice(0, 19);
    if (!/:\d\d:\d\d$/.test(want)) want = want.slice(0, 16);
    if (want.length < 16) return;
    mine.busy = true;
    mine.tries++;
    fetchJson('./avian/api/birdnet-api.php?action=species&sci=' + encodeURIComponent(s.sci), { quiet: true }).then(function (j) {
      mine.busy = false;
      mine.at = Date.now();               // answered: a retry must outlive the memo
      var hits = ((j && j.detections) || []).filter(function (d) {
        return detectionStamp(d).slice(0, want.length) === want;
      });
      var hit = (want.length === 19 || hits.length === 1) ? hits[0] : null;
      if (latestConf !== mine || !hit || !(+hit.conf > 0)) return;
      mine.conf = +hit.conf;
      renderLatest();
    }, function () { mine.busy = false; });
  }
  // "5m ago" keeps counting between detections: a 30 s re-render while
  // the view is on screen and the card is on the page. Leaving the view,
  // a hidden tab, removal and reconfigure (via the exposed stop) end it;
  // the next render of the shown view starts it again.
  var latestTickT = null;
  function stopLatestTick() { clearTimeout(latestTickT); latestTickT = null; }
  function scheduleLatestTick() {
    stopLatestTick();
    if (currentView !== 3 || document.hidden || !latestEl || !latestEl.isConnected) return;
    latestTickT = setTimeout(function () { latestTickT = null; renderLatest(); }, 30000);
  }
  function renderLatest() {
    if (!LATEST_ON || !latestEl) return;
    var s = latestSpecies();
    if (!s) {
      var err = apiErrorText();
      latestEl.__bird = '';
      setHtml(latestEl, '<div class="latest-empty">' + (err
        ? '<p>' + esc(err) + '</p>'
        : '<p>' + esc(tt('atlas.noWindowTitle')) + '</p><p class="hint">' + esc(tt('latest.emptyHint')) + '</p>')
        + '</div>');
      scheduleLatestTick();
      return;
    }
    var mode = nameStripMode();
    var com = s.com || s.sci;
    // The bird itself only rebuilds when the species (or the names
    // setting) changes; a new call from the same bird just updates the
    // line under it, so the artwork doesn't blink on every detection.
    var bird = s.sci + '|' + mode;
    if (latestEl.__bird !== bird) {
      var hadBird = !!latestEl.__bird;
      latestEl.__bird = bird;
      setHtml(latestEl, '<button type="button" class="latest-bird" data-sci="' + esc(s.sci) + '">'
        + '<span class="latest-img"><img decoding="async" src="' + sketchSrc(s.sci, 1) + '" alt=""' + birdImgAttrs(s.sci, 1) + '></span>'
        + '<span class="latest-eyebrow">' + esc(tt('latest.eyebrow')) + '</span>'
        + '<span class="latest-com">' + esc(mode === 'scientific' ? s.sci : com) + '</span>'
        + (mode === 'scientific' || mode === 'common' ? '' : '<span class="latest-sci">' + esc(s.sci) + '</span>')
        + '<span class="latest-meta"></span>'
        + '</button>');
      // A different bird arriving while the view is up fades it in.
      if (hadBird) playLatestEntrance();
    }
    lookupLatestConf(s, s.sci + '|' + (s.last_seen || ''));
    var meta = '';
    if (s.last_seen) {
      var d = s.last_seen.slice(0, 10), t = s.last_seen.slice(11);
      meta += '<span class="latest-ago">' + esc(fmtRecTime(d, t)) + '</span>'
        + '<span class="latest-clock">' + esc(fmtDateLine(d, t)) + '</span>';
    }
    if (latestConf.conf != null) {
      meta += '<span class="latest-conf">' + esc(tt('latest.confidence', { pct: Math.round(latestConf.conf * 100) })) + '</span>';
    }
    setHtml(latestEl.querySelector('.latest-meta'), meta);
    scheduleLatestTick();
  }
  // Fade + rise the bird in: on switching to the view (after the slide,
  // like the atlas) and when a different bird takes its place.
  var latestEntranceT = null;
  function playLatestEntrance(lead) {
    var el = latestEl && latestEl.firstElementChild;
    if (!el) return;
    el.classList.remove('entering');
    el.style.animationDelay = (lead || 0) + 'ms';
    void el.offsetWidth;
    el.classList.add('entering');
    clearTimeout(latestEntranceT);
    latestEntranceT = setTimeout(function () {
      el.classList.remove('entering');
      el.style.animationDelay = '';
    }, (lead || 0) + 700);
  }
  if (LATEST_ON && latestEl) {
    latestEl.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('.latest-bird');
      if (b) handleBirdTap(b.getAttribute('data-sci'));
    });
  }

  function renderWindowDependent(animate) {
    // renderStatsLists runs BEFORE renderActivity so the stats entrance
    // (fired at the end of renderActivity) can stagger the side-panel rows
    // that were just built, in tandem with the heatmap populating.
    renderCollageFromData(animate);
    renderStatsLists();
    renderActivity(animate);
    renderAtlas(animate);
    renderLatest();
  }
  function renderTimeIndependent(animate) {
    // Lists first, then the heatmap (see renderWindowDependent).
    renderStatsLists();
    renderActivity(animate);
    renderAtlas(animate);
  }

  // Issue order of the window-scoped fetches (refreshAll and
  // refreshRecent share it). Two refreshes of the same window can land out
  // of order (a slow response behind a push refresh): the older must not
  // put older rows back over newer ones - in the collage or the
  // latest-bird view. Tracked per window AND per slice, so an older
  // response for the window now showing still lands when the newer one
  // was for another window, or failed for that slice.
  var recentGen = 0, shownGen = {};
  function acceptSlice(slice, key, gen) {
    var k = slice + '|' + key;
    if (gen < (shownGen[k] || 0)) return false;
    shownGen[k] = gen;
    return true;
  }
  function sliceCurrent(slice, key, gen) {
    return gen >= (shownGen[slice + '|' + key] || 0);
  }
  function refreshRecent(animate) {
    // Capture the window this fetch was issued for. If the user
    // changes the picker again before it resolves - or a slower poll
    // lands later - we discard the stale response so the collage
    // never reverts to a different window.
    syncTodayWindow();
    var forHours = currentHours, forKey = windowKey(), gen = ++recentGen;
    return Promise.all([
      fetchJson('./avian/api/birdnet-api.php?action=recent&hours=' + forHours),
      fetchJson('./avian/api/birdnet-api.php?action=activity&hours=' + forHours)
        .catch(function () { return null; }),
      vvEnabled()
        ? vvRecent(forHours).catch(function () { return null; })
        : Promise.resolve(null),
    ]).then(function (parts) {
        if (forKey !== windowKey()) return; // window changed mid-flight
        if (!acceptSlice('recent', forKey, gen)) return;   // a newer fetch already landed
        DATA.recent = parts[0];
        DATA.recentKey = forKey;
        // A failed secondary slice still clears to null, as before - unless
        // a newer fetch has already filled it.
        if (parts[1] ? acceptSlice('activity', forKey, gen) : sliceCurrent('activity', forKey, gen)) DATA.activity = parts[1];
        if (parts[2] ? acceptSlice('visits', forKey, gen) : sliceCurrent('visits', forKey, gen)) DATA.visits = parts[2];
        renderWindowDependent(animate);
      })
      .catch(function (e) {
        console.warn('recent fetch failed', e);
        // The collage keeps the rows it has, but they belong to the
        // previous window - the latest-bird view stops naming one of them.
        renderLatest();
      });
  }
  function refreshAll(animate) {
    syncTodayWindow();
    var forHours = currentHours, forKey = windowKey(), gen = ++recentGen;
    // Only the primary summary/daily fetches (stats + lifelist) flip the
    // Private Mode message - a 401 from a secondary call (timeseries,
    // visits, ...) still means "not signed in", but stats/lifelist always
    // fire together and their failure alone is enough to tell the story.
    var authFailed = false, primaryFailed = 0;
    function watchAuth(p) {
      return p.catch(function (e) {
        if (e === 401) authFailed = true;
        primaryFailed++;
        return null;
      });
    }
    return Promise.all([
      watchAuth(fetchJson('./avian/api/birdnet-api.php?action=stats')),
      watchAuth(fetchJson('./avian/api/birdnet-api.php?action=lifelist')),
      fetchJson('./avian/api/birdnet-api.php?action=timeseries&days=30').catch(function () { return null; }),
      fetchJson('./avian/api/birdnet-api.php?action=firstseen&limit=10').catch(function () { return null; }),
      fetchJson('./avian/api/birdnet-api.php?action=recent&hours=' + forHours).catch(function () { return null; }),
      fetchJson('./avian/api/birdnet-api.php?action=activity&hours=' + forHours).catch(function () { return null; }),
      vvEnabled()
        ? vvRecent(forHours).catch(function () { return null; })
        : Promise.resolve(null),
    ]).then(function (parts) {
      apiPrivateMode = authFailed;
      apiUnreachable = !authFailed && primaryFailed === 2;
      if (apiUnreachable) { try { console.warn('[bird-card] BirdNET-Go API unreachable'); } catch (e) {} }
      DATA.stats = parts[0];
      DATA.lifelist = parts[1];
      DATA.timeseries = parts[2];
      DATA.firstseen = parts[3];
      // Only accept the window-scoped slices if the window hasn't changed
      // since this poll started, and no newer fetch has landed since -
      // otherwise keep what's there.
      if (forKey === windowKey()) {
        if (parts[4] && acceptSlice('recent', forKey, gen)) { DATA.recent = parts[4]; DATA.recentKey = forKey; }
        if (parts[5] && acceptSlice('activity', forKey, gen)) DATA.activity = parts[5];
        if (parts[6] && acceptSlice('visits', forKey, gen)) DATA.visits = parts[6];
      }
      recomputeDerived();
      renderTimeIndependent(animate);
      renderCollageFromData(animate);
      renderLatest();
      // Tells the Bird Frame add-on's screenshotter that the collage shows
      // BirdNET-Go's answer, even when that is "no birds". A failed fetch or
      // an error message doesn't count; the next poll may still get one.
      if (parts[4] && !collage.querySelector('.collage-error')) collage.setAttribute('data-loaded', '');
    });
  }

  // Kick off the initial fetch. Renders pull from DATA as soon as it
  // populates; until then the page sits with empty histograms + lists.
  // animate=true so the collage blooms in on first load. The live SSE
  // stream (below) only opens once this settles, so it never races the
  // very first render.
  refreshAll(true).then(function () { startLive(); });

  // Hook into the window picker so the data refetches on change. Pass
  // animate=true so the collage blooms (the silent poll passes nothing).
  winBtns.forEach(function (b) {
    b.addEventListener('click', function () { refreshRecent(true); });
  });

  // ---- Realtime polling ----
  // Every POLL_MS the page refetches the live data set so the collage,
  // stats, and atlas reflect new detections without a manual reload.
  // We use refreshAll() (cheap: 5 small JSON fetches) so the dependent
  // text/charts update too. Polling pauses when the tab is hidden and
  // resumes (with an immediate fetch) when it becomes visible again.
  // Card builds lengthen this (MQTT sensor updates push refreshes there,
  // so the timer is just a safety net); the static page keeps 30s.
  var POLL_MS = Math.max(10, +AV_CFG.pollSeconds || 30) * 1000;
  var pollTimer = null;
  function startPolling() {
    stopPolling();
    pollTimer = setInterval(function () {
      if (document.hidden) return;
      refreshAll();
    }, POLL_MS);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopPolling();
      stopLive();
      stopLatestTick();
    } else {
      // Force an immediate refresh on return so the user sees fresh
      // data right away, then resume normal polling cadence.
      refreshAll();
      startPolling();
      startLive();
    }
  });
  startPolling();

  // Shared "something changed, refetch" path: clears the short-TTL
  // response memos (they'd otherwise serve the pre-event answer) and
  // refreshes right away. Card builds reach this via a BirdNET-Go MQTT
  // sensor update (__exposeRefresh below); the live SSE stream (below)
  // reaches it too - both are just triggers, neither carries any data.
  function pushRefresh() {
    _bgMemo = {};
    _haMemo = {};
    refreshAll();
  }

  // Card builds call this when a BirdNET-Go MQTT sensor updates. No-op
  // on the static page.
  if (AV_CFG.__exposeRefresh) {
    AV_CFG.__exposeRefresh(pushRefresh);
  }

  // ---- Live detections (SSE) ----
  // BirdNET-Go's detections/stream endpoint (GET {base}/api/v2/detections/
  // stream, an EventSource) pushes a 'detection' event the instant a new
  // call lands. This is a REFRESH SIGNAL ONLY: the event payload is never
  // parsed into DATA - only the polling fetches above ever populate it -
  // so a server-version mismatch in the event's shape can't corrupt
  // state, it can only fail to speed up a refresh that would have
  // happened within POLL_MS anyway. Debounced 2s (a burst of near-
  // simultaneous calls should trigger one refetch, not several).
  var LIVE_ENABLED = AV_CFG.live !== false && typeof EventSource !== 'undefined';
  var liveSource = null;
  var liveReconnectT = null;
  var liveDebounceT = null;
  var liveReconnectDelay = 5000;  // 5s, doubles up to a 60s cap
  var liveFailures = 0;           // consecutive drops since the last open
  // Failing before the connection ever opens usually means a 404 (server
  // predates the stream endpoint) or 401 (BirdNET-Go Private Mode -
  // EventSource can't carry the Authorization header this page would
  // otherwise send) - EventSource exposes no HTTP status, so that's
  // indistinguishable from a one-off transient failure (BirdNET-Go/HA
  // still starting up, a brief network blip). Retry once with the normal
  // backoff before concluding it's permanent, so a startup race doesn't
  // silently disable the feature for the rest of this boot. Normal 30s
  // polling is unaffected either way.
  var livePreOpenFailures = 0;
  var liveGaveUp = false;

  function liveDebouncedRefresh() {
    clearTimeout(liveDebounceT);
    liveDebounceT = setTimeout(pushRefresh, 2000);
  }
  function stopLive() {
    clearTimeout(liveReconnectT);
    liveReconnectT = null;
    clearTimeout(liveDebounceT);
    liveDebounceT = null;
    if (liveSource) { liveSource.close(); liveSource = null; }
  }
  var liveSigning = false;
  function startLive() {
    if (!LIVE_ENABLED || liveGaveUp || liveSource || liveSigning || document.hidden) return;
    var ph = PROXY_MODE && proxyHass();
    if (PROXY_MODE) {
      // EventSource can't send HA's login header, so ask HA for a signed
      // URL (valid 5 minutes - it's only checked when the stream opens;
      // every reconnect signs a fresh one).
      if (!ph || !ph.callWS) { liveGaveUp = true; return; }
      liveSigning = true;
      ph.callWS({ type: 'auth/sign_path', path: bgUrl('/detections/stream'), expires: 300 })
        .then(function (r) { liveSigning = false; openLive(r.path); },
              function () { liveSigning = false; liveGaveUp = true; });
      return;
    }
    openLive(bgUrl('/detections/stream'));
  }
  function openLive(url) {
    if (liveSource || document.hidden) return;
    var opened = false;
    var es = new EventSource(url);
    liveSource = es;
    es.addEventListener('detection', liveDebouncedRefresh);
    es.onopen = function () {
      opened = true;
      liveFailures = 0;
      liveReconnectDelay = 5000;
    };
    es.onerror = function () {
      if (liveSource !== es) return; // superseded by a later attempt already
      stopLive();
      if (!opened) {
        livePreOpenFailures++;
        if (livePreOpenFailures >= 2) { liveGaveUp = true; return; }
        liveReconnectT = setTimeout(startLive, liveReconnectDelay);
        liveReconnectDelay = Math.min(60000, liveReconnectDelay * 2);
        return;
      }
      liveFailures++;
      if (liveFailures >= 5) return; // stop retrying until the next card boot
      liveReconnectT = setTimeout(startLive, liveReconnectDelay);
      liveReconnectDelay = Math.min(60000, liveReconnectDelay * 2);
    };
  }
  // Card builds call this from disconnectedCallback so a stream doesn't
  // linger once the card leaves the dashboard. No-op on the static page.
  if (AV_CFG.__exposeLiveStop) {
    AV_CFG.__exposeLiveStop(function () { stopLive(); stopLatestTick(); });
  }

  // ---- Menu dropdown ----
  // The drawer is an AvianVisitors (BirdNET-Pi) admin hook backed by
  // avian/api/*.php. Bird Card ships no PHP backend, so unless a config
  // opts back in (avianMenu: true) the button stays hidden and nothing
  // probes menu.php - on a plain static host it would only 404 (#96).
  var AVIAN_MENU = AV_CFG.avianMenu === true;
  var dd = document.getElementById('menu-dd');
  var menuBtn = document.getElementById('menuBtn');
  var locked  = document.getElementById('dd-locked');
  var items   = document.getElementById('dd-items');
  var lockHint= document.getElementById('lockHint');
  function openDd()  { dd.classList.add('open'); dd.setAttribute('aria-hidden','false'); setTimeout(function () { document.getElementById('lockPass').focus(); }, 100); }
  function closeDd() { dd.classList.remove('open'); dd.setAttribute('aria-hidden','true'); }
  function toggleDd(){ dd.classList.contains('open') ? closeDd() : openDd(); }
  if (!AVIAN_MENU) menuBtn.style.display = 'none';
  menuBtn.addEventListener('click', function (e) { e.stopPropagation(); toggleDd(); });
  document.addEventListener('click', function (e) { if (!dd.contains(e.target) && e.target !== menuBtn) closeDd(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDd(); });

  // Probe menu.php with no Authorization header. On a LAN deploy
  // (AV_REQUIRE_AUTH=0) it returns 200 immediately so the drawer
  // renders directly. On a forwarded deploy with Caddy basic_auth in
  // front, Caddy will already have validated credentials before this
  // request reaches PHP - so a 200 here means we're authed, a 401
  // means Caddy rejected and we need the lock-screen flow.
  function tryAutoUnlock() {
    fetch('./avian/api/menu.php', { credentials: 'same-origin' }).then(function (r) {
      if (r.status === 200) {
        return r.json().then(function (j) { renderMenu(j.items || []); });
      }
    }).catch(function () {});
  }
  if (AVIAN_MENU) tryAutoUnlock();

  document.getElementById('unlockForm').addEventListener('submit', function (e) {
    e.preventDefault();
    // BirdNET-Pi's upstream Caddyfile basicauth user is `birdnet`.
    // If your install changed it (custom Caddyfile), set window.AV_AUTH_USER
    // before this script loads - e.g. an inline <script> in index.html.
    var u = (window.AV_AUTH_USER || 'birdnet');
    var p = document.getElementById('lockPass').value;
    var hdr = 'Basic ' + btoa(u + ':' + p);
    // POST to menu.php with the header so the browser caches the basic
    // creds for every subsequent request. If Caddy basic_auth accepts
    // them we get a 200 and the drawer renders; 401 means wrong password.
    fetch('./avian/api/menu.php', {
      method: 'POST',
      headers: { 'Authorization': hdr },
      credentials: 'same-origin',
    }).then(function (r) {
      if (r.status === 200) {
        return r.json().then(function (j) { renderMenu(j.items || []); });
      } else if (r.status === 401) {
        lockHint.textContent = 'wrong password.';
        lockHint.classList.add('lock-err');
      } else {
        lockHint.textContent = 'auth unavailable.';
        lockHint.classList.add('lock-err');
      }
    }).catch(function () {
      lockHint.textContent = 'network error.';
      lockHint.classList.add('lock-err');
    });
  });

  // Render the unlocked drawer:
  //   - inline LIVE AUDIO player (streams icecast through the worker tunnel)
  //   - collapsible SETTINGS section (closed by default to avoid mis-clicks)
  //   - small ADVANCED TOOLS grid for the rest of BirdNET-Pi (still
  //     opens externally; rebuilding all of these in our design is on
  //     the follow-up list)
  function renderMenu(menu) {
    locked.style.display = 'none';
    items.classList.add('show');
    var liveAudioIcon = '<svg viewBox="0 0 12 12" fill="currentColor"><path d="M3 2 L10 6 L3 10 Z"/></svg>';
    var stopIcon = '<svg viewBox="0 0 12 12" fill="currentColor"><rect x="3" y="3" width="6" height="6"/></svg>';
    var specOnIcon = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 9 L4 5 L6 8 L8 3 L10 7"/></svg>';
    // Build the diagnostic shortcuts (system / logs / tools). With
    // native:true they navigate in-page; otherwise they keep the old
    // open-in-new-tab behavior for the legacy BirdNET-Pi screens.
    var linksHtml = menu.map(function (it) {
      var label = (it.label || '');
      var attrs = it.native ? '' : ' target="_blank" rel="noopener"';
      var cls = it.native ? '' : ' class="ext"';
      return '<a' + cls + ' href="' + it.href + '"' + attrs + '><span>' + label + '</span></a>';
    }).join('');
    items.innerHTML =
      '<div class="live-audio" id="liveAudio" data-on="false">'
      + '  <div class="pulse"></div>'
      + '  <div class="label">Live audio<span class="hint">stream from the mic</span></div>'
      + '  <button type="button" id="liveAudioBtn">'
      +     liveAudioIcon + '<span>listen</span>'
      + '  </button>'
      + '</div>'
      // Spectrogram canvas is always present; it stays a dark inert
      // strip until the stream is on, then the FFT loop paints it in
      // real time. No separate toggle.
      + '<canvas class="live-spectro" id="liveSpectro" width="600" height="120" aria-label="live spectrogram"></canvas>'
      + '<div class="live-status" id="liveStatus"></div>'
      + '<div class="menu-links">' + linksHtml + '</div>';

    // Clicking a nav link (settings / system / logs / tools) collapses the
    // menu back into the button - it has opened (or navigated to) its page,
    // so leaving the drawer open is just clutter. The listen button and the
    // built-by / GitHub links deliberately DON'T close it (you stay in the
    // drawer to keep the stream going; those links open a new tab).
    var menuLinks = items.querySelector('.menu-links');
    if (menuLinks) menuLinks.addEventListener('click', function (ev) {
      if (ev.target.closest('a')) closeDd();
    });

    // Live audio + realtime spectrogram. The audio element and the
    // FFT analyser share one AudioContext; once .play() is called the
    // analyser starts painting the canvas via rAF. No timeout - we
    // surface the natural error event or success ("playing") only.
    var liveBox = document.getElementById('liveAudio');
    var liveBtn = document.getElementById('liveAudioBtn');
    var spectroEl = document.getElementById('liveSpectro');
    var statusEl = document.getElementById('liveStatus');
    var liveEl = null, audioCtx = null, srcNode = null, analyser = null;
    var specRaf = null;

    function setStatus(msg, isErr) {
      statusEl.textContent = msg || '';
      statusEl.className = 'live-status' + (isErr ? ' err' : '');
    }
    function startAudio() {
      // Create the Audio element and resolve on the first "playing"
      // event (success). The browser will hang the network request
      // open for an icecast stream - that's normal - and "playing"
      // fires as soon as the first audio frame is decoded. We don't
      // race a timeout because icecast can take 1-10s to warm up
      // depending on tunnel + bitrate.
      return new Promise(function (resolve, reject) {
        liveEl = new Audio('/stream?t=' + Date.now());
        // No crossOrigin - the stream is same-origin via the worker
        // and crossOrigin='anonymous' would require CORS headers
        // icecast doesn't send.
        var settled = false;
        liveEl.addEventListener('playing', function () {
          if (settled) return;
          settled = true; resolve();
        });
        liveEl.addEventListener('error', function () {
          if (settled) return;
          settled = true;
          reject(new Error('stream error - check /#admin=system'));
        });
        audioClaim(stopAudio);   // stop any card / modal-recording audio
        liveEl.play().catch(function (e) {
          if (settled) return;
          settled = true; reject(e);
        });
      });
    }
    function stopAudio() {
      audioRelease(stopAudio);
      if (specRaf) { cancelAnimationFrame(specRaf); specRaf = null; }
      if (liveEl) { try { liveEl.pause(); } catch (e) {} liveEl.src = ''; liveEl = null; }
      if (srcNode) { try { srcNode.disconnect(); } catch (e) {} srcNode = null; }
      if (analyser) { try { analyser.disconnect(); } catch (e) {} analyser = null; }
      liveBox.setAttribute('data-on', 'false');
      liveBtn.innerHTML = liveAudioIcon + '<span>listen</span>';
      // Clear the spectrogram canvas so it returns to its quiet state.
      var ctx = spectroEl.getContext('2d');
      ctx.fillStyle = getComputedStyle(document.documentElement)
        .getPropertyValue('--paper-2').trim() || '#efe8d8';
      ctx.fillRect(0, 0, spectroEl.width, spectroEl.height);
    }
    function attachSpectrogram() {
      if (!liveEl) return;
      if (!audioCtx) {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      try {
        srcNode = audioCtx.createMediaElementSource(liveEl);
      } catch (e) {
        // MediaElementSource throws if the Audio is already wired up
        // (e.g. user toggled listen off then on). Best effort - let
        // the audio still play, just skip the spectrogram.
        return;
      }
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.7;
      srcNode.connect(analyser);
      analyser.connect(audioCtx.destination);
      drawSpectrogram();
    }
    // Convert a CSS colour token (hex or rgb()) to [r,g,b] by letting the 2d
    // context normalise whatever form the variable is authored in.
    function toRGB(str, fallback) {
      var c = spectroEl.getContext('2d');
      c.fillStyle = fallback; c.fillStyle = str;   // invalid str leaves fallback
      var s = c.fillStyle;
      if (s.charAt(0) === '#') return [parseInt(s.substr(1, 2), 16), parseInt(s.substr(3, 2), 16), parseInt(s.substr(5, 2), 16)];
      var m = s.match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
      return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0];
    }
    function drawSpectrogram() {
      var ctx = spectroEl.getContext('2d');
      var W = spectroEl.width, H = spectroEl.height;
      // Read palette tokens so the live spectrogram follows the theme - a
      // charcoal ground with a light trace in dark mode, not a hardcoded
      // light-mode ramp - matching the recording-row + card spectrograms.
      var cs = getComputedStyle(document.documentElement);
      var paper = cs.getPropertyValue('--paper-2').trim() || '#efe8d8';
      var bg = toRGB(paper, '#efe8d8');
      var fg = toRGB(cs.getPropertyValue('--ink').trim() || '#1a1612', '#1a1612');
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, W, H);
      var bins = new Uint8Array(analyser.frequencyBinCount);
      function tick() {
        if (!analyser) return;
        var img = ctx.getImageData(1, 0, W - 1, H);
        ctx.putImageData(img, 0, 0);
        ctx.clearRect(W - 1, 0, 1, H);
        analyser.getByteFrequencyData(bins);
        var n = bins.length;
        var lo = Math.floor(n * 250 / 24000);
        var hi = Math.floor(n * 12000 / 24000);
        for (var y = 0; y < H; y++) {
          var t = 1 - y / H;
          var idx = Math.round(lo + (hi - lo) * Math.pow(t, 1.6));
          var v = (bins[idx] || 0) / 255;
          var e = v * v * (3 - 2 * v);
          // Ground (paper) -> trace (ink) ramp, per the active theme.
          var r = bg[0] + Math.round((fg[0] - bg[0]) * e);
          var g = bg[1] + Math.round((fg[1] - bg[1]) * e);
          var b = bg[2] + Math.round((fg[2] - bg[2]) * e);
          ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
          ctx.fillRect(W - 1, y, 1, 1);
        }
        specRaf = requestAnimationFrame(tick);
      }
      tick();
    }

    // Paint the spectrogram in its quiet/initial state.
    (function () {
      var ctx = spectroEl.getContext('2d');
      var paper = getComputedStyle(document.documentElement)
        .getPropertyValue('--paper-2').trim() || '#efe8d8';
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, spectroEl.width, spectroEl.height);
    })();

    liveBtn.addEventListener('click', function (ev) {
      // Important: stop the click from propagating up to the
      // document-level "click outside drawer" handler, which would
      // close the dropdown.
      ev.stopPropagation();
      var on = liveBox.getAttribute('data-on') === 'true';
      if (on) { setStatus(''); stopAudio(); return; }
      liveBox.setAttribute('data-on', 'true');
      liveBtn.innerHTML = stopIcon + '<span>stop</span>';
      setStatus('connecting...');
      startAudio()
        .then(function () { setStatus('streaming from pi'); attachSpectrogram(); })
        .catch(function (err) {
          stopAudio();
          var msg = (err && err.message) || 'stream unavailable';
          if (msg.indexOf('NotAllowed') !== -1 || msg.indexOf('user') !== -1) {
            setStatus('browser blocked autoplay - tap listen again', true);
          } else {
            setStatus(msg, true);
          }
        });
    });
  }

  // Pending changes (key -> value), saved on click of the Save button.
  var pending = {};

  function setSaveState(msg, cls) {
    var el = document.getElementById('saveState');
    if (el) { el.textContent = msg || ''; el.className = 'save-state' + (cls ? ' ' + cls : ''); }
    var btn = document.getElementById('saveBtn');
    if (btn) btn.disabled = Object.keys(pending).length === 0;
  }

  function loadSettings() {
    fetch('./avian/api/config.php', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (cfg) {
        var v = cfg.values || {};
        var preserve = cfg.preserve;
        var html = ''
          + settingsToggle('preserve', 'Preserve all recordings', "don't auto-delete", preserve)
          + settingsSlider('CONFIDENCE',  'Confidence threshold', 'min score to log a detection', v.CONFIDENCE,  0.1, 0.95, 0.05, 2)
          + settingsSlider('SENSITIVITY', 'Sensitivity',          'analyzer sensitivity',          v.SENSITIVITY, 0.5, 1.5,  0.05, 2)
          + settingsSlider('OVERLAP',     'Chunk overlap',        'seconds analyzed per pass',     v.OVERLAP,     0,   2.5,  0.1,  1)
          + settingsSegmented('FULL_DISK', 'When disk fills', '', v.FULL_DISK, [
              { v: 'keep',  label: 'keep' },
              { v: 'purge', label: 'purge' },
            ])
          + '<div class="menu-save-row">'
          + '  <span class="save-state" id="saveState"></span>'
          + '  <button type="button" id="saveBtn" disabled>save</button>'
          + '</div>';
        var body = document.getElementById('settingsBody');
        if (body) body.innerHTML = html;
        wireSettingsControls();
        var saveBtn = document.getElementById('saveBtn');
        if (saveBtn) saveBtn.addEventListener('click', saveSettings);
      })
      .catch(function (err) {
        var body = document.getElementById('settingsBody');
        if (body) body.innerHTML =
          '<div class="menu-row"><span class="label">Failed to load <small class="hint">' + err + '</small></span></div>';
      });
  }

  function settingsToggle(key, label, hint, on) {
    return ''
      + '<div class="menu-row">'
      + '  <div><span class="label">' + label + '</span>'
      +     (hint ? '<span class="hint">' + hint + '</span>' : '')
      + '  </div>'
      + '  <button type="button" class="switch" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" data-key="' + key + '"></button>'
      + '</div>';
  }
  function settingsSlider(key, label, hint, val, min, max, step, digits) {
    return ''
      + '<div class="slider-row">'
      + '  <div class="head">'
      + '    <div class="label-block">'
      + '      <span class="label">' + label + '</span>'
      +       (hint ? '<span class="hint">' + hint + '</span>' : '')
      + '    </div>'
      + '    <span class="value" data-value-for="' + key + '">' + (+val).toFixed(digits) + '</span>'
      + '  </div>'
      + '  <div class="slider-track">'
      + '    <input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '" data-key="' + key + '" data-digits="' + digits + '">'
      + '  </div>'
      + '</div>';
  }
  function settingsSegmented(key, label, hint, val, opts) {
    var btns = opts.map(function (o) {
      return '<button type="button" data-v="' + o.v + '" aria-current="' + (o.v === val ? 'true' : 'false') + '">' + o.label + '</button>';
    }).join('');
    return ''
      + '<div class="menu-row">'
      + '  <div><span class="label">' + label + '</span>'
      +     (hint ? '<span class="hint">' + hint + '</span>' : '')
      + '  </div>'
      + '  <div class="seg" data-key="' + key + '">' + btns + '</div>'
      + '</div>';
  }
  function wireSettingsControls(scope) {
    scope = scope || document;
    scope.querySelectorAll('.switch').forEach(function (sw) {
      sw.addEventListener('click', function () {
        var on = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', on ? 'true' : 'false');
        pending[sw.dataset.key] = on;
        setSaveState('change pending');
      });
    });
    scope.querySelectorAll('input[type="range"]').forEach(function (sl) {
      sl.addEventListener('input', function () {
        var v = +sl.value;
        var digits = +sl.dataset.digits || 2;
        var label = scope.querySelector('[data-value-for="' + sl.dataset.key + '"]');
        if (label) label.textContent = v.toFixed(digits);
        pending[sl.dataset.key] = v;
        setSaveState('change pending');
      });
    });
    scope.querySelectorAll('.seg:not([data-theme-seg])').forEach(function (seg) {
      seg.querySelectorAll('button').forEach(function (b) {
        b.addEventListener('click', function () {
          seg.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-current', x === b ? 'true' : 'false'); });
          pending[seg.dataset.key] = b.dataset.v;
          setSaveState('change pending');
        });
      });
    });
  }

  function saveSettings() {
    if (Object.keys(pending).length === 0) return;
    var body = JSON.stringify(pending);
    setSaveState('saving...');
    fetch('./avian/api/config.php', {
      method: 'POST', body: body,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (res.ok && res.j.ok) {
          pending = {};
          setSaveState('saved ✓', 'ok');
          setTimeout(function () { setSaveState(''); }, 1800);
        } else {
          setSaveState('save failed', 'err');
        }
      })
      .catch(function () { setSaveState('network error', 'err'); });
  }

  // ---- Hash routing + atlas detail modal ----
  // When a collage tile or stats row is clicked it sets
  // location.hash = '#sci=<name>'. On arrival we switch to the atlas
  // view, highlight the matching card, AND open the detail modal with
  // expanded info (Wikipedia summary, taxonomy, all past recordings).
  function readHash() {
    var m = location.hash.match(/^#sci=([^&]+)/);
    if (!m) return null;
    return decodeURIComponent(m[1]);
  }
  function highlightAtlas(sci) {
    var grid = document.getElementById('atlasGrid');
    if (!grid) return;
    grid.querySelectorAll('.bird-card[data-active="true"]').forEach(function (c) {
      c.removeAttribute('data-active');
    });
    if (!sci) return;
    var attempts = 0;
    (function find() {
      var card = grid.querySelector('.bird-card[data-sci="' + sci.replace(/"/g, '\"') + '"]');
      if (!card) {
        if (attempts++ < 10) return setTimeout(find, 80);
        return;
      }
      card.setAttribute('data-active', 'true');
      card.setAttribute('data-pulse', 'true');
      setTimeout(function () { card.removeAttribute('data-pulse'); }, 520);
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    })();
  }

  // ---- Detail modal ----
  // Caches per-sci species info so opening the same modal twice doesn't
  // re-fetch. Wikipedia + per-species endpoints are slow over the
  // tunnel; one fetch per session is plenty.
  var SPECIES_CACHE = {};
  var WIKI_CACHE = {};
  var modalAudio = null;
  var modalPlayPending = null;   // the audio that should play once its clip loads
  var modalRecBtn = null;
  var __modalSci = null;   // species currently shown in the detail modal
  function fmtRecTime(d, t) {
    // Either a date "2026-05-15" with a separate time t="20:25:29", or a
    // single full timestamp that already carries its own time - e.g.
    // "2026-07-09T04:47:17+02:00" (ISO, offset) or "2026-07-09 04:47:17".
    // When d already holds a time, parse the whole string; otherwise the
    // ISO 'T'/offset would be mangled by appending 'T'+t.
    if (!d) return '-';
    var date = /[T ]\d\d:/.test(d) ? new Date(d) : new Date((d || '') + 'T' + (t || '00:00:00'));
    if (isNaN(date.getTime())) return t ? (d + ' ' + t) : d;
    var now = Date.now();
    var ago = Math.floor((now - date.getTime()) / 1000);
    if (ago < 60) return relTimeAgo(ago, 'second', ago + 's ago');
    var mins = Math.floor(ago / 60);
    if (ago < 3600) return relTimeAgo(mins, 'minute', mins + 'm ago');
    var hrs = Math.floor(ago / 3600);
    if (ago < 86400) return relTimeAgo(hrs, 'hour', hrs + 'h ago');
    var days = Math.floor(ago / 86400);
    return relTimeAgo(days, 'day', days + 'd ago');
  }
  function fmtDateLine(d, t) {
    if (!d) return '';
    try {
      var date = new Date(d + 'T' + (t || '00:00:00'));
      return date.toLocaleDateString(BCP47, { month: 'short', day: 'numeric' }) +
        ' · ' + (t ? t.slice(0, 5) : '');
    } catch (e) { return d + ' ' + (t || ''); }
  }
  function rarityLabel(total, firstSeenIso) {
    if (!total) return '-';
    var days = 1;
    if (firstSeenIso) {
      var t = Date.parse((firstSeenIso || '').replace(' ', 'T'));
      if (!isNaN(t)) days = Math.max(1, Math.ceil((Date.now() - t) / 86400000));
    }
    var perDay = total / days;
    if (perDay >= 5) return 'common';
    if (perDay >= 1) return 'regular';
    if (perDay >= 0.2) return 'occasional';
    return 'rare';
  }
  // rAF-driven cursor smoothing. timeupdate fires ~4Hz which feels
  // janky; we sample audio.currentTime every animation frame and
  // interpolate to a 60Hz update so the playback knob glides.
  var modalCursorRaf = null;
  function startCursorLoop() {
    if (modalCursorRaf) return;
    var tick = function () {
      if (!modalAudio || !modalRecBtn) { modalCursorRaf = null; return; }
      var row = modalRecBtn.closest('.rec-row');
      if (row && modalAudio.duration) {
        var strip = row.querySelector('.rec-spectro');
        var played = strip && strip.querySelector('.rec-spectro-played');
        var cursor = strip && strip.querySelector('.rec-spectro-cursor');
        var pct = (modalAudio.currentTime / modalAudio.duration) * 100;
        if (played) played.style.width = pct.toFixed(3) + '%';
        if (cursor) cursor.style.left = pct.toFixed(3) + '%';
      }
      modalCursorRaf = requestAnimationFrame(tick);
    };
    modalCursorRaf = requestAnimationFrame(tick);
  }
  function stopCursorLoop() {
    if (modalCursorRaf) { cancelAnimationFrame(modalCursorRaf); modalCursorRaf = null; }
  }

  // Pause the currently-playing modal recording but KEEP the audio
  // element alive so the user can scrub (audio.currentTime is still
  // mutable on a paused element) and then resume from the same spot.
  // The cursor stays visible at its last position.
  function pauseModalAudio() {
    modalPlayPending = null;
    stopCursorLoop();
    if (modalAudio) { try { modalAudio.pause(); } catch (e) {} }
    if (modalRecBtn) {
      modalRecBtn.removeAttribute('data-active');
      modalRecBtn.innerHTML = ICON_PLAY;
    }
  }
  // Play modalAudio, first waiting for its clip if that is still being
  // fetched (see makeAudio). Pausing, stopping or switching rows meanwhile
  // clears modalPlayPending, which cancels the wait.
  function playModalAudio() {
    var audio = modalAudio;
    if (!audio.srcReady) return audio.play();
    modalPlayPending = audio;
    return audio.srcReady.then(function () {
      if (modalPlayPending !== audio) return;
      modalPlayPending = null;
      return audio.play();
    });
  }
  // Hard-stop: pause + tear down the audio + clear cursor. Used when
  // switching rows or closing the modal.
  function stopModalAudio() {
    audioRelease(stopModalAudio);
    modalPlayPending = null;
    stopCursorLoop();
    if (modalAudio) { try { modalAudio.pause(); } catch (e) {} modalAudio = null; }
    if (modalRecBtn) {
      var prevRow = modalRecBtn.closest('.rec-row');
      if (prevRow) {
        var strip = prevRow.querySelector('.rec-spectro');
        if (strip) {
          strip.classList.remove('armed');
          var played = strip.querySelector('.rec-spectro-played');
          var cur = strip.querySelector('.rec-spectro-cursor');
          if (played) played.style.width = '0%';
          if (cur) cur.style.left = '0%';
        }
      }
      modalRecBtn.removeAttribute('data-active');
      modalRecBtn.innerHTML = ICON_PLAY;
      modalRecBtn = null;
    }
  }

  // ---- Reference-call playback ----
  // Plays the Xeno-Canto reference call resolved by resolveReferenceCall.
  // Shares the single-audio coordinator so starting it pauses any
  // capture / live stream and vice versa. Reference recordings play at
  // normal volume, so - unlike the quiet detection clips - they skip the
  // WebAudio boost (which also avoids needing CORS on the XC media CDN).
  var refAudio = null;
  var refBtn = null;       // the modal "reference call" button, when used
  var __refSci = null;     // species whose ref call is loaded (modal or tap)
  function _refBtnLabel(icon) { return icon + '<span>' + esc(tt('modal.refCall')) + '</span>'; }
  function stopRefCall() {
    audioRelease(stopRefCall);
    if (refAudio) { try { refAudio.pause(); } catch (e) {} refAudio = null; }
    if (refBtn) {
      refBtn.removeAttribute('data-active');
      refBtn.classList.remove('loading');
      refBtn.innerHTML = _refBtnLabel(ICON_PLAY);
      refBtn = null;
    }
    __refSci = null;
  }
  // Play the first candidate that loads; fall through to the next if one
  // won't play in the browser. onCredit(info) fires for the candidate
  // being attempted; onAllFail() when none of them play. Plain <audio>
  // (no boost / no crossOrigin): XC media plays fine direct.
  function _playRefCandidates(cands, idx, onPlaying, onAllFail) {
    idx = idx || 0;
    if (!cands || idx >= cands.length) { if (onAllFail) onAllFail(); return; }
    var info = cands[idx];
    var audio = new Audio(info.url);
    refAudio = audio;
    var moved = false;
    function advance() {
      if (moved || refAudio !== audio) return;   // already moved / superseded
      moved = true;
      clearTimeout(stallT);
      try { audio.pause(); } catch (e) {}
      _playRefCandidates(cands, idx + 1, onPlaying, onAllFail);
    }
    // A dead URL usually fires 'error' (we move on), but some hang or
    // return non-audio with no event at all - so also move on if nothing
    // has started playing within a few seconds. Short reference calls
    // start well under this, so a real one is never skipped.
    var stallT = setTimeout(advance, 6000);
    audio.addEventListener('ended', stopRefCall);
    // Credit the recording that ACTUALLY plays - not each one we skip
    // past - so the attribution never flickers through dead candidates.
    audio.addEventListener('playing', function () {
      clearTimeout(stallT);
      if (refAudio === audio && onPlaying) onPlaying(info);
    });
    audio.addEventListener('error', function () {
      if (refAudio !== audio) return;   // superseded by a newer play
      try { console.warn('[bird-card] ref call would not play, trying next:', info.url); } catch (e) {}
      advance();
    });
    audio.play().catch(function () { /* autoplay policy: needs a gesture */ });
  }
  // Map a resolve error to a user-facing line - distinguishes "none
  // exist", rate-limit, and other HTTP errors so the cause is obvious.
  function _refErrMsg(err) {
    var m = String((err && err.message) || err || '');
    if (/no recording/.test(m)) return tt('refcall.none');
    if (/xc-http-429/.test(m)) return tt('refcall.busy');
    var code = (m.match(/xc-http-(\d+)/) || [])[1];
    return code ? tt('refcall.unavailableCode', { code: code }) : tt('refcall.unavailable');
  }
  // Per-species memory of the recording that actually played, so repeat
  // presses (and later sessions) skip straight to it instead of falling
  // through the dead candidates again. Stored in localStorage by slug.
  function _refSaveWorking(sci, info) {
    if (info && info.url) writeLS('bird:refcall:' + slugify(sci), JSON.stringify(info));
  }
  function _refCallOrder(sci, cands) {
    var raw = readLS('bird:refcall:' + slugify(sci), '');
    if (!raw) return cands;
    var saved;
    try { saved = JSON.parse(raw); } catch (e) { return cands; }
    if (!saved || !saved.url) return cands;
    // Known-good recording first; drop its duplicate from the fetched
    // list. If it 404s later, playback falls through as usual and the
    // next winner overwrites the memory.
    return [saved].concat(cands.filter(function (c) { return c.url !== saved.url; }));
  }
  // Modal button: full play / pause toggle, with attribution credit.
  function toggleModalRefCall(btn, sci) {
    if (refBtn === btn && refAudio) {           // same button -> pause/resume
      if (refAudio.paused) {
        audioClaim(stopRefCall);
        refAudio.play().catch(function () {});
        btn.setAttribute('data-active', 'true');
        btn.innerHTML = _refBtnLabel(ICON_PAUSE);
      } else {
        refAudio.pause();
        btn.removeAttribute('data-active');
        btn.innerHTML = _refBtnLabel(ICON_PLAY);
      }
      return;
    }
    stopRefCall();
    stopModalAudio();              // stop a playing capture
    audioClaim(stopRefCall);       // and anything else (atlas / live stream)
    refBtn = btn;
    __refSci = sci;
    btn.classList.add('loading');
    btn.setAttribute('data-active', 'true');
    btn.innerHTML = _refBtnLabel(ICON_PAUSE);
    setRefCredit('');
    resolveReferenceCall(sci).then(function (cands) {
      if (refBtn !== btn) return;  // user moved on
      // Keep the loading state through any fall-through; clear it only
      // when a recording actually starts playing.
      _playRefCandidates(_refCallOrder(sci, cands), 0,
        function (info) { if (refBtn === btn) { btn.classList.remove('loading'); setRefCredit(info, true); _refSaveWorking(sci, info); } },
        function () { if (refBtn === btn) { stopRefCall(); setRefCredit(tt('refcall.cantPlay')); } });
    }).catch(function (err) {
      if (refBtn !== btn) return;
      stopRefCall();
      setRefCredit(_refErrMsg(err));
    });
  }
  // Tap-to-play (tap_action='call'): no modal, just play. Tapping the
  // same bird again restarts it; a different bird switches.
  function tapPlayRefCall(sci) {
    stopRefCall();
    stopModalAudio();
    audioClaim(stopRefCall);
    __refSci = sci;
    resolveReferenceCall(sci).then(function (cands) {
      if (__refSci !== sci) return;
      _playRefCandidates(_refCallOrder(sci, cands), 0,
        function (info) { _refSaveWorking(sci, info); },
        function () { try { console.warn('[bird-card] reference call: no candidate would play for', sci); } catch (e) {} });
    }).catch(function (err) {
      if (__refSci !== sci) return;
      try { console.warn('[bird-card] reference call:', _refErrMsg(err)); } catch (e) {}
    });
  }
  // Attribution line under the Recordings header. Xeno-Canto's CC
  // licenses require crediting the recordist + license. Pass an info
  // object with isInfo=true for a credit; pass a plain string for a
  // status message; pass '' to clear.
  function setRefCredit(infoOrMsg, isInfo) {
    var el = document.getElementById('modalRefCredit');
    if (!el) return;
    if (!infoOrMsg) { el.hidden = true; el.innerHTML = ''; return; }
    if (!isInfo) { el.hidden = false; el.textContent = infoOrMsg; return; }
    var info = infoOrMsg;
    // Only ever link http(s) URLs - never let an unexpected scheme
    // (e.g. javascript:) from the API become a clickable href.
    var httpUrl = function (u) { return /^https?:\/\//i.test(u || '') ? u : ''; };
    var lic = httpUrl(info.lic), page = httpUrl(info.page);
    var html = esc(tt('refcall.credit') + (info.rec ? tt('refcall.recBy', { rec: info.rec }) : ''));
    if (lic) html += ' · <a href="' + esc(lic) + '" target="_blank" rel="noopener">' + esc(tt('refcall.license')) + '</a>';
    if (page) html += ' · <a href="' + esc(page) + '" target="_blank" rel="noopener">XC' + esc(info.id) + '</a>';
    el.hidden = false;
    el.innerHTML = html;
  }

  // Bird-tap dispatcher - the collage and atlas grid route taps here.
  // tap_action picks the info modal (default), the reference call, or
  // both. 'call'/'both' fall back to the modal when no XC key is set.
  function handleBirdTap(sci) {
    if (!sci) return;
    var act = (AV_CFG && AV_CFG.tapAction) || 'info';
    if (act === 'call' && refCallEnabled()) { tapPlayRefCall(sci); return; }
    if (act === 'both') {
      openDetailModal(sci);
      if (refCallEnabled()) {
        var btn = document.getElementById('modalRefCall');
        if (btn) toggleModalRefCall(btn, sci);
      }
      return;
    }
    openDetailModal(sci);   // 'info', or call/both with no key configured
  }

  function sketchSrc(sci, pose) {
    // Bundled static illustration. The modal's HEAD probes hit these same
    // URLs, so a missing pose file 404s and its toggle button hides.
    return assetSrc(sci, +pose || 1) + '?v=' + SKETCH_VERSION;
  }
  function openDetailModal(sci) {
    if (!sci) return;
    var modal = document.getElementById('detail-modal');
    var img = document.getElementById('modalImg');
    var poseToggle = document.getElementById('modalPoseToggle');
    var poseBtns = [].slice.call(poseToggle.querySelectorAll('button'));

    // Reset the toggle: assume nothing's available, set pose 1 (perched
    // cutout - every species has it) as the optimistic default. HEAD
    // probes below toggle each button on/off and pick the best default.
    poseToggle.removeAttribute('data-unavailable');
    poseBtns.forEach(function (b) {
      b.setAttribute('data-unavailable', 'true');
      b.setAttribute('aria-current', 'false');
    });
    var p1 = poseToggle.querySelector('button[data-pose="1"]');
    if (p1) {
      p1.removeAttribute('data-unavailable');
      p1.setAttribute('aria-current', 'true');
    }
    // Reset the fallback chain - this <img> is reused across modal opens,
    // and a previous species may have ended hidden at the chain's end.
    img.style.visibility = '';
    img.setAttribute('data-slug', slugify(sci));
    img.setAttribute('data-sci', sci);
    img.setAttribute('data-fb', '1');   // perched start: next stop is the photo cutout
    img.onerror = function () { window.__birdImgErr(img); };
    img.src = sketchSrc(sci, 1);
    img.alt = sci;

    // Probe each pose's image with HEAD. Build a list of available
    // poses, then pick the highest-numbered as the default (in-flight
    // > perched, etc.). When only one pose remains, hide the toggle
    // entirely - no choice means no UI.
    var probes = poseBtns.map(function (b) {
      var pose = +b.dataset.pose;
      return fetch(sketchSrc(sci, pose), { method: 'HEAD', cache: 'no-store' })
        .then(function (r) { return { pose: pose, btn: b, ok: r.ok }; })
        .catch(function () { return { pose: pose, btn: b, ok: false }; });
    });
    Promise.all(probes).then(function (results) {
      var available = results.filter(function (r) { return r.ok; });
      available.forEach(function (r) { r.btn.removeAttribute('data-unavailable'); });
      results.filter(function (r) { return !r.ok; }).forEach(function (r) {
        r.btn.setAttribute('data-unavailable', 'true');
      });
      // Default to the highest-numbered available pose (in-flight if
      // present, else fall back to perched).
      var pick = available.sort(function (a, b) { return b.pose - a.pose; })[0];
      if (pick) {
        poseBtns.forEach(function (b) {
          b.setAttribute('aria-current', b === pick.btn ? 'true' : 'false');
        });
        img.src = sketchSrc(sci, pick.pose);
      }
      // Single-option => hide the chrome.
      if (available.length <= 1) {
        poseToggle.setAttribute('data-unavailable', 'true');
      }
      // Slide the white pill to the active button.
      syncPill(poseToggle);
    });
    document.getElementById('modalSci').textContent = sci;
    document.getElementById('modalGenus').textContent = (sci.split(' ')[0] || '-');
    document.getElementById('modalCommon').textContent = '-';
    document.getElementById('modalAllTime').textContent = '-';
    document.getElementById('modalWindow').textContent = '-';
    // Window stat label tracks the picker; the whole stat is hidden for
    // the "all time" window since it would just echo the all-time count.
    var modalWinStat = document.getElementById('modalWindowStat');
    if (currentHours >= 1000000) {
      modalWinStat.style.display = 'none';
    } else {
      modalWinStat.style.display = '';
      document.getElementById('modalWindowLbl').textContent = windowLabel(currentHours);
    }
    // Feeder visits: a stat cell that only exists when a visits stream is
    // configured and loaded. The count matches the selected window (like
    // the window stat), so the label carries the span; over the ALL
    // window it reads as a plain "visits" total.
    var modalVisitsStat = document.getElementById('modalVisitsStat');
    if (DATA.visits) {
      modalVisitsStat.style.display = '';
      document.getElementById('modalVisits').textContent = fmtN(visitCount(sci, null));
      document.getElementById('modalVisitsLbl').textContent =
        currentHours >= 1000000 ? tt('modal.visits') : tt('modal.visitsWindow', { window: windowLabel(currentHours) });
    } else {
      modalVisitsStat.style.display = 'none';
    }
    document.getElementById('modalFirstSeen').textContent = '-';
    document.getElementById('modalRarity').textContent = '-';
    document.getElementById('modalRarity').classList.remove('rare');
    document.getElementById('modalDesc').textContent = tt('modal.loadingDesc');
    document.getElementById('modalDesc').classList.add('placeholder');
    document.getElementById('modalRecordings').innerHTML = '<li class="rec-empty">' + esc(tt('modal.loadingRecordings')) + '</li>';
    document.getElementById('modalRecCount').textContent = '';
    // Reference-call button: stop any prior playback, reset it, and show
    // it only when an XC key is configured.
    stopRefCall();
    __modalSci = sci;
    var refBtnEl = document.getElementById('modalRefCall');
    if (refBtnEl) {
      refBtnEl.hidden = !refCallEnabled();
      refBtnEl.innerHTML = _refBtnLabel(ICON_PLAY);
      refBtnEl.removeAttribute('data-active');
      refBtnEl.classList.remove('loading');
    }
    setRefCredit('');
    document.getElementById('modalWiki').href = wikiUrl(sci);
    // FLIP-style morph: scale + translate the modal-card from the
    // clicked atlas card's position to its natural centered size, so
    // the card *expands* into the detail view instead of just fading
    // in. The outer modal MUST become visible (aria-hidden=false)
    // before we apply the initial transform - the browser skips
    // layout for opacity-0 trees, which would freeze the morph at the
    // starting frame.
    var sourceCard = atlasGridEl
      ? atlasGridEl.querySelector('.bird-card[data-sci="' + sci.replace(/"/g, '\"') + '"]')
      : null;
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    morphModalOpen(modal.querySelector('.modal-card'), sourceCard);

    // Species detail (lifelist row + every detection).
    var loadSpecies = SPECIES_CACHE[sci]
      ? Promise.resolve(SPECIES_CACHE[sci])
      : fetchJson('./avian/api/birdnet-api.php?action=species&sci=' + encodeURIComponent(sci)).then(function (j) {
          SPECIES_CACHE[sci] = j;
          return j;
        });
    loadSpecies.then(function (j) {
      var s = j.summary || {};
      document.getElementById('modalCommon').textContent = s.com || sci;
      document.getElementById('modalAllTime').textContent = fmtN(+s.total || 0);
      // Re-resolve visits now the common name is known - a camera stream
      // that publishes common names only joins through it.
      if (DATA.visits) {
        document.getElementById('modalVisits').textContent = fmtN(visitCount(sci, s.com));
      }
      var winRow = ((DATA.recent && DATA.recent.species) || []).filter(function (x) { return x.sci === sci; })[0];
      document.getElementById('modalWindow').textContent = fmtN(winRow ? +winRow.n : 0);
      document.getElementById('modalFirstSeen').textContent = s.first_seen ? fmtRecTime(s.first_seen) : '-';
      var rar = rarityLabel(+s.total || 0, s.first_seen);
      var rarEl = document.getElementById('modalRarity');
      rarEl.textContent = rar === '-' ? '-' : tt('rarity.' + rar);
      if (rar === 'rare') rarEl.classList.add('rare');
      var dets = j.detections || [];
      document.getElementById('modalRecCount').textContent = tt('modal.captured', { n: dets.length });
      document.getElementById('modalRecordings').innerHTML = (dets.length && fetchJson.viaHa
        ? '<li class="rec-empty rec-no-audio">' + esc(tt('audio.mqttOnly')) + '</li>' : '')
        + (dets.length
        ? dets.map(function (d) {
            return '<li class="rec-row" data-file="' + esc(d.file || '') + '" data-date="' + esc(d.d || '') + '"'
              // Multi-source stations (several RTSP/mic inputs) tag each
              // detection with which one heard it; exposed as a data
              // attribute (no dedicated UI yet) so it survives round-trip
              // and can be styled/queried later without another API audit.
              + (d.src ? ' data-source="' + esc(d.src) + '"' : '') + '>'
              // No clip file (MQTT history): no play button or spectrogram
              // strip - the note above the list says why.
              + (d.file ? '<button class="play" type="button" aria-label="' + esc(tt('modal.play')) + '">' + ICON_PLAY + '</button>' : '<span class="play-none" aria-hidden="true"></span>')
              + '<span class="when">' + esc(fmtRecTime(d.d, d.t)) + '<small>' + esc(fmtDateLine(d.d, d.t)) + '</small></span>'
              // Review write-back needs a detection id - present with the
              // API data source, absent over MQTT history. Sits just left
              // of the confidence; a ghost x that arms on first tap.
              + (d.file ? '<button class="flag" type="button" data-state="idle" title="' + esc(tt('flag.report')) + '" aria-label="' + esc(tt('flag.report')) + '">\u2715</button>' : '')
              + '<span class="conf">' + ((+d.conf || 0) * 100).toFixed(0) + '%</span>'
              + (d.file
              ? '<div class="rec-spectro" aria-hidden="true">'
              +   '<div class="rec-spectro-loading">' + esc(tt('spectro.loading')) + '</div>'
              +   '<div class="rec-spectro-played"></div>'
              +   '<div class="rec-spectro-cursor"></div>'
              +   '<div class="rec-spectro-scrub" role="slider" aria-label="' + esc(tt('modal.scrub')) + '" tabindex="0"></div>'
              + '</div>' : '')
              + '</li>';
          }).join('')
        : '<li class="rec-empty">' + esc(tt('modal.noRecordings')) + '</li>');
    }).catch(function () {
      document.getElementById('modalRecordings').innerHTML = '<li class="rec-empty">' + esc(tt('modal.recordingsFailed')) + '</li>';
    });

    // Wikipedia summary (description + genus / family). Cached per
    // scientific name AND resolved wiki language (language is fixed per
    // session, but the compound key is future-proof).
    var wikiKey = sci + '|' + WIKI_LANG;
    var loadWiki = WIKI_CACHE[wikiKey]
      ? Promise.resolve(WIKI_CACHE[wikiKey])
      : fetchJson('./avian/api/wiki.php?sci=' + encodeURIComponent(sci)).then(function (j) {
          WIKI_CACHE[wikiKey] = j; return j;
        });
    loadWiki.then(function (j) {
      var desc = document.getElementById('modalDesc');
      desc.textContent = j.extract || tt('modal.noDescription');
      desc.classList.toggle('placeholder', !j.extract);
      // Point the external link at the article the extract came from,
      // preferring the summary response's own url/title when present so a
      // localized (or English-fallback) fetch lands on the matching wiki.
      if (sci === __modalSci) {
        var wEl = document.getElementById('modalWiki');
        if (wEl) {
          if (j.url) wEl.href = j.url;
          else if (j.title) wEl.href = wikiUrl(j.title, j.lang || WIKI_LANG);
        }
      }
    }).catch(function () {
      var desc = document.getElementById('modalDesc');
      desc.textContent = tt('modal.noDescription');
      desc.classList.add('placeholder');
    });
  }
  function closeDetailModal() {
    var modal = document.getElementById('detail-modal');
    stopModalAudio();
    stopRefCall();
    // Reverse-morph back into the source atlas card so the modal
    // appears to *retract* to where it came from. Look the card up
    // fresh - the user may have switched the time window or sort
    // since opening the modal, so the source card may have moved.
    var sci = (document.getElementById('modalSci').textContent || '').trim();
    var sourceCard = sci && atlasGridEl
      ? atlasGridEl.querySelector('.bird-card[data-sci="' + sci.replace(/"/g, '\"') + '"]')
      : null;
    morphModalClose(modal.querySelector('.modal-card'), sourceCard, function () {
      modal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    });
  }

  // Shared-element morph: the modal-card scales+translates from the
  // clicked atlas card's exact rect to its natural centred rect, so the
  // little card appears to expand into the big one (and retract on
  // close). Only the card transforms; the container's opacity does the
  // single fade for backdrop + card together - no double-fade, and the
  // transform is cleared only once hidden so there's no mid-close snap.
  var atlasGridEl = document.getElementById('atlasGrid');
  function morphTransform(modalCard, sourceCard) {
    if (!modalCard || !sourceCard) return null;
    var s = sourceCard.getBoundingClientRect();
    // Source off-screen (opened from stats mid-slide, or scrolled away)
    // -> skip the morph and just fade, rather than fly in from nowhere.
    if (!s.width || s.bottom < 0 || s.top > window.innerHeight ||
        s.right < 0 || s.left > window.innerWidth) return null;
    var m = modalCard.getBoundingClientRect();
    if (!m.width) return null;
    var scale = Math.max(0.1, s.width / m.width);
    var dx = (s.left + s.width / 2) - (m.left + m.width / 2);
    var dy = (s.top + s.height / 2) - (m.top + m.height / 2);
    return 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(' + scale.toFixed(4) + ')';
  }
  // Run cb once the transform transition finishes, with a timeout
  // fallback for environments where transitionend doesn't fire.
  function onceTransformEnd(el, cb, fallbackMs) {
    var fired = false;
    function handler(ev) {
      if (ev && ev.propertyName && ev.propertyName !== 'transform') return;
      if (fired) return;
      fired = true;
      el.removeEventListener('transitionend', handler);
      cb();
    }
    el.addEventListener('transitionend', handler);
    setTimeout(handler, fallbackMs);
  }
  function morphModalOpen(modalCard, sourceCard) {
    var modal = document.getElementById('detail-modal');
    if (!modalCard) { modal.classList.add('is-open'); return; }
    // Identity first so we can measure the card's natural rect, then jump
    // it (no transition) to the source card's position + scale.
    modalCard.classList.remove('is-morphing');
    modalCard.style.transform = '';
    void modalCard.offsetWidth;
    var start = morphTransform(modalCard, sourceCard);
    if (start) {
      modalCard.style.transform = start;
      void modalCard.offsetWidth;
    }
    // Next tick: fade the container in and glide the card to identity.
    // setTimeout (not rAF) - rAF can stall in non-painting/headless
    // contexts; the forced reflow above already commits the start
    // transform so the transition interpolates cleanly from it.
    setTimeout(function () {
      modal.classList.add('is-open');
      if (start) {
        modalCard.classList.add('is-morphing');
        modalCard.style.transform = 'translate3d(0,0,0) scale(1)';
      }
    }, 0);
    if (start) {
      onceTransformEnd(modalCard, function () {
        modalCard.classList.remove('is-morphing');
        modalCard.style.transform = '';
      }, 360);
    }
  }
  function morphModalClose(modalCard, sourceCard, done) {
    var modal = document.getElementById('detail-modal');
    // Fade the container out (backdrop + card) and retract the card to
    // the source rect at the same time.
    modal.classList.remove('is-open');
    var end = modalCard ? morphTransform(modalCard, sourceCard) : null;
    var finish = function () {
      if (modalCard) {
        modalCard.classList.remove('is-morphing');
        modalCard.style.transform = '';
      }
      if (done) done();
    };
    if (modalCard && end) {
      modalCard.classList.add('is-morphing');
      void modalCard.offsetWidth;
      modalCard.style.transform = end;
      onceTransformEnd(modalCard, finish, 360);
    } else {
      // No morph -> let the container opacity fade run, then hide.
      setTimeout(finish, 280);
    }
  }

  // The narrow-layout description is clamped to a few lines - tapping
  // it toggles the full text.
  var __descEl = document.getElementById('modalDesc');
  if (__descEl) {
    __descEl.addEventListener('click', function () {
      __descEl.classList.toggle('expanded');
    });
  }

  // Pose toggle inside the modal - swaps the sketch between perched
  // (default) and in-flight alt pose. A short opacity transition makes
  // the swap feel intentional rather than a hard cut.
  document.getElementById('modalPoseToggle').addEventListener('click', function (ev) {
    var toggle = document.getElementById('modalPoseToggle');
    var btn = ev.target.closest && ev.target.closest('button');
    if (!btn || btn.getAttribute('data-unavailable') === 'true') return;
    // Doubles as a toggle: this control's two buttons tile its whole width,
    // so there's no open space for wireToggleAdvance to catch. Clicking the
    // already-active pose therefore advances to the other available one.
    if (btn.getAttribute('aria-current') === 'true') {
      var avail = [].slice.call(toggle.querySelectorAll('button')).filter(function (b) {
        return !b.disabled && b.getAttribute('data-unavailable') !== 'true';
      });
      if (avail.length < 2) return;   // only one pose exists - nothing to flip to
      btn = avail[(avail.indexOf(btn) + 1) % avail.length];
    }
    var pose = +btn.dataset.pose;
    [].slice.call(toggle.querySelectorAll('button')).forEach(function (b) {
      b.setAttribute('aria-current', b === btn ? 'true' : 'false');
    });
    syncPill(toggle);
    var img = document.getElementById('modalImg');
    var sci = document.getElementById('modalSci').textContent;
    img.classList.add('swapping');
    setTimeout(function () {
      img.src = sketchSrc(sci, pose);
      img.addEventListener('load', function once() {
        img.classList.remove('swapping');
        img.removeEventListener('load', once);
      });
    }, 180);
  });

  // Expose for debugging during dev - also lets the modal be opened
  // from outside the IIFE if needed.
  window.__openDetailModal = openDetailModal;
  window.__closeDetailModal = closeDetailModal;

  // Reference-call button in the detail modal: play/compare the canonical
  // Xeno-Canto call against the station's own captures listed beside it.
  (function () {
    var refBtnEl = document.getElementById('modalRefCall');
    if (refBtnEl) {
      refBtnEl.addEventListener('click', function () {
        if (__modalSci) toggleModalRefCall(refBtnEl, __modalSci);
      });
    }
  })();

  // ===== Admin overlay (settings / system / logs / tools) =====
  // Lives in the same shell as the rest of the app - the menu button
  // and return-to-atlas pill stay put. The slider hides; this overlay
  // takes over the body. Navigation is via the drawer menu, NOT
  // internal tabs (the drawer is the canonical nav surface).
  var adminEl = document.getElementById('adminScreen');
  var adminBody = document.getElementById('adminBody');
  var adminTitle = document.getElementById('adminTitle');
  var adminPollT = null;
  var adminSect = null;
  var ADMIN_TITLES = {
    settings: 'Settings',
    system: 'System',
    logs: 'Logs',
    tools: 'Tools',
  };
  function adminEsc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function adminFmtBytes(n) {
    if (!n) return '0 B';
    var u = ['B','KB','MB','GB','TB'];
    var i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return n.toFixed(n < 10 && i > 0 ? 1 : 0) + ' ' + u[i];
  }
  function adminFmtAge(s) {
    if (s == null) return '-';
    if (s < 60) return s + 's';
    if (s < 3600) return Math.round(s / 60) + 'm';
    if (s < 86400) return Math.round(s / 3600) + 'h';
    return Math.round(s / 86400) + 'd';
  }
  // Admin endpoints rely on the session cookie set by /api/auth/login -
  // no Authorization header needed (and nothing sensitive in JS-readable
  // storage). credentials: 'same-origin' is the default but spelled out
  // for clarity.
  function adminApi(url) {
    return fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  }
  function openAdmin(section) {
    document.body.classList.add('admin-on');
    adminEl.setAttribute('aria-hidden', 'false');
    adminTitle.textContent = ADMIN_TITLES[section] || section;
    if (adminPollT) { clearInterval(adminPollT); adminPollT = null; }
    adminSect = section;
    if (section === 'settings') renderAdminSettings();
    else if (section === 'system') renderAdminSystem();
    else if (section === 'logs') renderAdminLogs();
    else if (section === 'tools') renderAdminTools();
  }
  function closeAdmin() {
    document.body.classList.remove('admin-on');
    adminEl.setAttribute('aria-hidden', 'true');
    if (adminPollT) { clearInterval(adminPollT); adminPollT = null; }
    adminSect = null;
  }

  function adminCard(title, value, sub, cls) {
    return '<div class="admin-card ' + (cls || '') + '">'
      + '<h3>' + adminEsc(title) + '</h3>'
      + '<div class="v">' + adminEsc(value) + '</div>'
      + (sub ? '<div class="sub">' + adminEsc(sub) + '</div>' : '')
      + '</div>';
  }
  function adminUnreachableHtml(reason) {
    return '<div class="admin-unreachable">Pi unreachable - ' + adminEsc(reason || 'no data') + '</div>';
  }

  function renderAdminSettings() {
    adminBody.innerHTML = '<p style="font:11px ui-monospace,monospace;color:var(--ink-soft);text-align:center">loading settings...</p>';
    fetch('./avian/api/config.php', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (cfg) {
        var v = cfg.values || {};
        var preserve = cfg.preserve;
        adminBody.innerHTML =
          '<div class="admin-settings">'
          + settingsToggle('preserve', 'Preserve all recordings', "don't auto-delete", preserve)
          + settingsSlider('CONFIDENCE',  'Confidence threshold', 'min score to log a detection', v.CONFIDENCE,  0.1, 0.95, 0.05, 2)
          + settingsSlider('SENSITIVITY', 'Sensitivity',          'analyzer sensitivity',          v.SENSITIVITY, 0.5, 1.5,  0.05, 2)
          + settingsSlider('OVERLAP',     'Chunk overlap',        'seconds analyzed per pass',     v.OVERLAP,     0,   2.5,  0.1,  1)
          + settingsSegmented('FULL_DISK', 'When disk fills', '', v.FULL_DISK, [
              { v: 'keep',  label: 'keep' },
              { v: 'purge', label: 'purge' },
            ])
          + '<div class="menu-save-row">'
          + '  <span class="save-state" id="saveState"></span>'
          + '  <button type="button" id="saveBtn" disabled>save</button>'
          + '</div>'
          + '</div>';
        wireSettingsControls(adminBody);
        adminBody.querySelectorAll('.seg').forEach(wireToggleAdvance);   // open-space advance
        var saveBtn = document.getElementById('saveBtn');
        if (saveBtn) saveBtn.addEventListener('click', saveSettings);
      })
      .catch(function (err) {
        adminBody.innerHTML = adminUnreachableHtml('settings load failed (' + err + ')');
      });
  }

  function renderAdminSystem() {
    adminBody.innerHTML = '<p style="font:11px ui-monospace,monospace;color:var(--ink-soft);text-align:center">loading...</p>';
    function tick() {
      adminApi('./avian/api/birdnet-status.php?action=diag')
        .then(function (r) { return r.text().then(function (raw) { return { status: r.status, raw: raw }; }); })
        .then(function (res) {
          var j = null;
          try { j = JSON.parse(res.raw); } catch (e) {}
          if (res.status !== 200 || !j) {
            adminBody.innerHTML = adminUnreachableHtml(
              !j ? 'birdnet-status.php not installed on the pi' : (j.error || 'HTTP ' + res.status)
            );
            return;
          }
          adminBody.innerHTML = adminSystemMarkup(j);
          wireAdminRestarts();
        })
        .catch(function (e) { adminBody.innerHTML = adminUnreachableHtml(e.message); });
    }
    tick();
    adminPollT = setInterval(tick, 6000);
  }
  function adminSystemMarkup(j) {
    var sys = j.system || {}, svc = j.services || {}, recLogs = j.recent_logs || {};
    var stream = sys.stream_data || {}, db = sys.birds_db || {};
    var streamAlert = !stream.exists || stream.newest_age_s == null || stream.newest_age_s > 600;
    var dbAlert = db.exists && db.modified_s > 3600;
    var keySvcs = ['birdnet_recording', 'birdnet_analysis', 'birdnet_log'];
    var dead = keySvcs.filter(function (n) { return svc[n] && svc[n].active !== 'active'; });
    var html = '<div class="admin-grid">';
    html += adminCard('recording pipeline', dead.length === 0 ? 'live' : (dead.length + ' down'),
      dead.length === 0 ? 'all services active' : dead.join(', '),
      dead.length === 0 ? '' : 'alert');
    html += adminCard('newest live audio',
      stream.newest_age_s == null ? 'no chunks' : adminFmtAge(stream.newest_age_s) + ' ago',
      stream.newest_name || '',
      streamAlert ? 'alert' : '');
    html += adminCard('birds.db updated',
      db.exists ? adminFmtAge(db.modified_s) + ' ago' : 'missing',
      db.mtime || '',
      dbAlert ? 'warn' : '');
    html += adminCard('uptime', (sys.uptime || {}).pretty || '-',
      'load ' + ((sys.uptime || {}).load || []).map(function (n) { return n.toFixed(2); }).join(' / '));
    html += adminCard('cpu temp',
      sys.temp_c != null ? sys.temp_c.toFixed(1) + '°C' : '-',
      sys.hostname + ' · ' + sys.kernel,
      sys.temp_c != null && sys.temp_c > 75 ? 'warn' : '');
    html += adminCard('memory used', sys.mem ? sys.mem.used_pct + '%' : '-',
      sys.mem ? adminFmtBytes(sys.mem.used_bytes) + ' / ' + adminFmtBytes(sys.mem.total_bytes) : '',
      sys.mem && sys.mem.used_pct > 92 ? 'warn' : '');
    html += adminCard('disk (birdsongs)', sys.disk_birds ? sys.disk_birds.used_pct + '%' : '-',
      sys.disk_birds ? adminFmtBytes(sys.disk_birds.total_bytes - sys.disk_birds.free_bytes) + ' / ' + adminFmtBytes(sys.disk_birds.total_bytes) : '',
      sys.disk_birds && sys.disk_birds.used_pct > 92 ? 'warn' : '');
    var audio = sys.audio || {}, cards = audio.arecord_l || [];
    var mic = cards.find ? cards.find(function (c) { return /usb-audio|microphone|mic/i.test(c); }) : null;
    // Without a USB mic, /proc/asound/cards only lists the Pi's HDMI
    // audio outputs - which aren't an input source. Flag that clearly
    // rather than showing "audio device: vc4hdmi0" as if it were a mic.
    html += adminCard('audio device',
      mic || (cards.length ? 'no microphone attached' : 'no audio devices'),
      mic ? '' : (cards[0] || ''),
      mic ? '' : 'warn');
    html += '</div>';

    html += '<h2 class="admin-section-head">services</h2>';
    html += '<table class="admin-tbl"><thead><tr><th>unit</th><th>state</th><th>enabled</th><th>since</th><th></th></tr></thead><tbody>';
    Object.keys(svc).forEach(function (name) {
      var s = svc[name];
      var pill = (s.active === 'active') ? 'active' : (s.active === 'failed' ? 'failed' : 'inactive');
      html += '<tr>'
        + '<td>' + adminEsc(name) + '</td>'
        + '<td><span class="pill ' + pill + '">' + adminEsc(s.active) + '</span></td>'
        + '<td>' + adminEsc(s.enabled) + '</td>'
        + '<td>' + adminEsc(s.since || '-') + '</td>'
        + '<td><button class="restart" data-unit="' + adminEsc(name) + '">restart</button></td>'
        + '</tr>';
    });
    html += '</tbody></table>';

    var conf = (sys.conf || {}).values || {};
    var rows = Object.keys(conf).map(function (k) {
      return '<tr><td>' + adminEsc(k) + '</td><td>' + adminEsc(conf[k]) + '</td></tr>';
    }).join('');
    if (rows) {
      html += '<h2 class="admin-section-head">birdnet.conf</h2>';
      html += '<table class="admin-tbl"><tbody>' + rows + '</tbody></table>';
    }
    if (Object.keys(recLogs).length) {
      html += '<h2 class="admin-section-head">recent journal</h2>';
      Object.keys(recLogs).forEach(function (u) {
        html += '<h3 style="font:9.5px ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-soft);margin:12px 0 6px">' + adminEsc(u) + '</h3>';
        html += '<div class="admin-logs-pane">' + adminEsc(recLogs[u] || '(empty)') + '</div>';
      });
    }
    return html;
  }
  function wireAdminRestarts() {
    adminBody.querySelectorAll('button.restart').forEach(function (b) {
      b.addEventListener('click', function () {
        var unit = b.dataset.unit;
        if (!confirm('Restart ' + unit + '?')) return;
        b.disabled = true; var old = b.textContent; b.textContent = '...';
        fetch('./avian/api/birdnet-status.php?action=restart&unit=' + encodeURIComponent(unit), {
          method: 'POST', credentials: 'same-origin',
        })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            b.textContent = j.ok ? 'ok' : 'fail';
            setTimeout(function () { b.disabled = false; b.textContent = old; renderAdminSystem(); }, 1200);
          })
          .catch(function () { b.textContent = 'err'; b.disabled = false; setTimeout(function () { b.textContent = old; }, 1500); });
      });
    });
  }

  function renderAdminLogs() {
    var unit = 'birdnet_recording', lines = 120, autoScroll = true;
    adminBody.innerHTML =
      '<div class="admin-logs-toolbar">'
      + '  <label>unit</label><select id="adminLogsUnit">'
      // php-fpm unit name differs per Debian version (8.2 on Bookworm,
      // 8.4 on Trixie). List all three so the dropdown has the right one
      // regardless of host - birdnet-status.php's ALLOWED_UNITS already
      // skips ones systemd doesn't know about.
      + ['birdnet_recording','birdnet_analysis','birdnet_log','birdnet_stats','spectrogram_viewer','livestream','icecast2','caddy','php8.4-fpm','php8.3-fpm','php8.2-fpm']
          .map(function (u) { return '<option value="' + u + '">' + u + '</option>'; }).join('')
      + '  </select>'
      + '  <label>lines</label><input id="adminLogsLines" type="number" value="120" min="20" max="500" step="20">'
      + '</div>'
      + '<div class="admin-logs-pane" id="adminLogsOut">loading...</div>';
    var pane = document.getElementById('adminLogsOut');
    var sel = document.getElementById('adminLogsUnit');
    var linesIn = document.getElementById('adminLogsLines');
    sel.addEventListener('change', function () { unit = sel.value; tick(); });
    linesIn.addEventListener('change', function () { lines = +linesIn.value || 120; tick(); });
    pane.addEventListener('scroll', function () {
      autoScroll = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 20;
    });
    function tick() {
      adminApi('./avian/api/birdnet-status.php?action=logs&unit=' + encodeURIComponent(unit) + '&lines=' + lines)
        .then(function (r) { return r.text().then(function (raw) { return { status: r.status, raw: raw }; }); })
        .then(function (res) {
          var j = null;
          try { j = JSON.parse(res.raw); } catch (e) {}
          if (res.status !== 200 || !j) {
            pane.textContent = 'pi unreachable - ' + (j && j.error ? j.error : 'no data');
            return;
          }
          pane.textContent = j.text || '(empty)';
          if (autoScroll) pane.scrollTop = pane.scrollHeight;
        });
    }
    tick();
    adminPollT = setInterval(tick, 4000);
  }

  function renderAdminTools() {
    var actions = [
      ['restart birdnet_recording', 'picks up live audio from the mic. restart this first if detections stall.', 'birdnet_recording'],
      ['restart birdnet_analysis',  'runs the neural net on recorded chunks. restart if detections are stuck.', 'birdnet_analysis'],
      ['restart birdnet_log',       'writes the sqlite db. restart if api/stats stops updating.', 'birdnet_log'],
      ['restart spectrogram_viewer','live fft view (legacy) - used by /birdnet/spectrogram.', 'spectrogram_viewer'],
      ['restart livestream',        'icecast feed for the drawer live-audio button.', 'livestream'],
      ['restart icecast2',          'web audio streaming server (fronts livestream).', 'icecast2'],
    ];
    var html = '<div class="admin-actions-grid">';
    actions.forEach(function (a) {
      html += '<div class="admin-action">'
        + '<h4>' + adminEsc(a[0]) + '</h4>'
        + '<p>' + adminEsc(a[1]) + '</p>'
        + '<button class="run" type="button" data-unit="' + adminEsc(a[2]) + '">run</button>'
        + '<div class="out" data-out="' + adminEsc(a[2]) + '"></div>'
        + '</div>';
    });
    html += '</div>';
    html += '<h2 class="admin-section-head">heal / update</h2>';
    html += '<div class="admin-actions-grid">';
    function deployCard(title, desc, lines) {
      return '<div class="admin-action deploy">'
        + '<h4>' + adminEsc(title) + '</h4>'
        + '<p>' + adminEsc(desc) + '</p>'
        + '<pre>' + adminEsc(lines.join('\n')) + '</pre>'
        + '<button class="copy" type="button">copy</button>'
        + '</div>';
    }
    html += deployCard('pull latest from github',
      'fetches the newest AvianVisitors + BirdNET-Pi changes; the symlinks already in /BirdSongs/Extracted/ pick up new code on the next request.',
      [
        'cd ~/BirdNET-Pi && git pull',
        '# substitute the right php-fpm unit if your debian ships a different version:',
        'sudo systemctl reload caddy "$(systemctl list-unit-files \'php*-fpm.service\' --no-legend | awk \'{print $1; exit}\')"',
      ]);
    html += deployCard('rerun install_services.sh',
      'refreshes every symlink + service file. safe to run anytime; only takes ~10 seconds.',
      [
        'cd ~/BirdNET-Pi && ./scripts/install_services.sh',
      ]);
    html += '</div>';
    adminBody.innerHTML = html;
    // Wire restart buttons + copy buttons.
    adminBody.querySelectorAll('.admin-action button.run').forEach(function (b) {
      b.addEventListener('click', function () {
        var unit = b.dataset.unit;
        if (!confirm('restart ' + unit + '?')) return;
        b.disabled = true; var old = b.textContent; b.textContent = '...';
        var out = adminBody.querySelector('.out[data-out="' + unit.replace(/[^a-z0-9_.-]/gi,'_') + '"]');
        fetch('./avian/api/birdnet-status.php?action=restart&unit=' + encodeURIComponent(unit), {
          method: 'POST', credentials: 'same-origin',
        })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            b.textContent = j.ok ? 'restarted' : 'failed';
            if (out) out.textContent = (j.ok ? 'ok' : 'rc=' + j.rc) + (j.out ? '\n' + j.out : '');
            setTimeout(function () { b.disabled = false; b.textContent = old; }, 2000);
          })
          .catch(function (e) {
            b.textContent = 'error'; b.disabled = false;
            if (out) out.textContent = e.message || 'request failed';
            setTimeout(function () { b.textContent = old; }, 2000);
          });
      });
    });
    adminBody.querySelectorAll('.admin-action button.copy').forEach(function (b) {
      b.addEventListener('click', function () {
        var pre = b.previousElementSibling;
        if (!pre) return;
        navigator.clipboard.writeText(pre.textContent).then(function () {
          var old = b.textContent; b.textContent = 'copied ✓';
          setTimeout(function () { b.textContent = old; }, 1400);
        });
      });
    });
  }

  // Initial load: if URL has a sci hash, jump to atlas, highlight, and
  // open the modal.
  if (readHash()) {
    if (!LATEST_LOCKED) { go(2); highlightAtlas(readHash()); }
    openDetailModal(readHash());
  }
  // Admin overlay routing: #admin=system|logs|tools opens the admin
  // screen with that sub-tab. Clearing the hash closes it.
  function readAdminHash() {
    var m = location.hash.match(/^#admin=([a-z]+)/);
    return m ? m[1] : null;
  }
  // #about - brief explainer popup; reached via /about (302 -> /#about)
  // or the masthead eyebrow. aria-hidden drives the CSS fade/slide.
  function openAbout()  { document.getElementById('about-modal').setAttribute('aria-hidden', 'false'); }
  function closeAbout() { document.getElementById('about-modal').setAttribute('aria-hidden', 'true'); }
  function syncRouter() {
    window.__lastHashchange = Date.now();
    var sci = readHash();
    var adm = readAdminHash();
    if (location.hash === '#about') openAbout(); else closeAbout();
    if (adm) { openAdmin(adm); return; }
    closeAdmin();
    if (sci) {
      if (!LATEST_LOCKED) { go(2); highlightAtlas(sci); }
      openDetailModal(sci);
    }
    else     { highlightAtlas(null); closeDetailModal(); }
  }
  if (readAdminHash()) openAdmin(readAdminHash());
  if (location.hash === '#about') openAbout();
  window.addEventListener('hashchange', syncRouter);

  // Modal interactions: backdrop / close button -> clear the hash.
  document.getElementById('detail-modal').addEventListener('click', function (ev) {
    if (ev.target.dataset && ev.target.dataset.close === '1') {
      if (location.hash) { location.hash = ''; } else { closeDetailModal(); }
    }
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' &&
        document.getElementById('detail-modal').getAttribute('aria-hidden') === 'false') {
      if (location.hash) { location.hash = ''; } else { closeDetailModal(); }
    }
  });

  // About popup: backdrop / close / explore button all carry data-close,
  // which clears the hash and routes through syncRouter -> closeAbout.
  // The masthead eyebrow opens it; Escape dismisses it.
  document.getElementById('about-modal').addEventListener('click', function (ev) {
    if (ev.target.dataset && ev.target.dataset.close === '1') {
      if (location.hash) { location.hash = ''; } else { closeAbout(); }
    }
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' &&
        document.getElementById('about-modal').getAttribute('aria-hidden') === 'false') {
      if (location.hash) { location.hash = ''; } else { closeAbout(); }
    }
  });
  document.getElementById('aboutLink').addEventListener('click', function () {
    location.hash = '#about';
  });

  // Copy a link to the open bird (#87): this page's own address plus
  // #sci=<name> - what a notification's tap action needs to open it here.
  // HA served over plain http on a LAN has no async clipboard API, so fall
  // back to a selected textarea, and as a last resort show the link.
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      if (ok) resolve(); else reject();
    });
  }
  document.getElementById('modalLink').addEventListener('click', function () {
    var btn = this;
    var sci = (document.getElementById('modalSci').textContent || '').trim();
    if (!sci) return;
    var url = location.origin + location.pathname + location.search + '#sci=' + encodeURIComponent(sci);
    copyText(url).then(function () {
      btn.setAttribute('data-copied', 'true');
      btn.setAttribute('aria-label', tt('modal.linkCopied'));
      setTimeout(function () {
        btn.removeAttribute('data-copied');
        btn.setAttribute('aria-label', tt('modal.copyLink'));
      }, 1600);
    }, function () { window.prompt(tt('modal.copyLink'), url); });
  });

  // Shared decode context for spectrogram generation. Lives once for
  // the page; lazily created on first expand to avoid bootstrapping
  // WebAudio if no one ever opens a row.
  var _specAudioCtx = null;
  function getSpecCtx() {
    if (!_specAudioCtx) {
      var C = window.AudioContext || window.webkitAudioContext;
      if (C) _specAudioCtx = new C();
    }
    return _specAudioCtx;
  }

  // Cache decoded AudioBuffers per file so repeated expand/collapse on
  // the same row doesn't re-fetch + re-decode the mp3.
  var _decodedCache = {};

  // Minimal in-place Cooley-Tukey radix-2 FFT (n must be a power of 2).
  // Operates on parallel real/imag Float32Array buffers. ~30 lines and
  // fast enough for our ~1024-sample windows of 3-second clips.
  function _fft(real, imag) {
    var n = real.length;
    var j = 0;
    for (var i = 0; i < n - 1; i++) {
      if (i < j) {
        var tr = real[i]; real[i] = real[j]; real[j] = tr;
        var ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
      }
      var k = n >> 1;
      while (k <= j) { j -= k; k >>= 1; }
      j += k;
    }
    for (var stage = 2; stage <= n; stage *= 2) {
      var half = stage >> 1;
      var ang = -2 * Math.PI / stage;
      var wR = Math.cos(ang), wI = Math.sin(ang);
      for (var sBase = 0; sBase < n; sBase += stage) {
        var cR = 1, cI = 0;
        for (var sb = 0; sb < half; sb++) {
          var a = sBase + sb;
          var b = a + half;
          var trA = real[b] * cR - imag[b] * cI;
          var tiA = real[b] * cI + imag[b] * cR;
          real[b] = real[a] - trA;
          imag[b] = imag[a] - tiA;
          real[a] = real[a] + trA;
          imag[a] = imag[a] + tiA;
          var nR = cR * wR - cI * wI;
          cI = cR * wI + cI * wR;
          cR = nR;
        }
      }
    }
  }

  // Paint an STFT spectrogram onto the strip's canvas. y-axis is the
  // bird audible band (~200 Hz - ~10 kHz) on a mildly compressed log
  // scale; x-axis is time across the whole clip; colour is dB
  // magnitude mapped to our warm ink palette over the dark paper-ink
  // ground.
  function paintSpectrogram(canvas, audioBuffer) {
    // Defer to the next animation frame so the canvas has been laid out
    // (the parent strip may still be mid-transition expanding from 0).
    // Without this, subsequent expansions paint onto a zero-sized canvas.
    requestAnimationFrame(function () {
      _paintSpectrogramNow(canvas, audioBuffer);
    });
  }
  function _paintSpectrogramNow(canvas, audioBuffer) {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    // Read parent strip's box, not the canvas (canvas might be 0-sized
    // briefly during expansion). The strip's expanded height is 88px;
    // width is the row width.
    var strip = canvas.parentElement;
    var cssW = strip ? strip.clientWidth : (canvas.clientWidth || 600);
    var cssH = strip ? strip.clientHeight : (canvas.clientHeight || 88);
    if (cssW < 32 || cssH < 32) {
      // Strip still collapsing in. Retry a frame later.
      requestAnimationFrame(function () { _paintSpectrogramNow(canvas, audioBuffer); });
      return;
    }
    var W = Math.max(1, Math.floor(cssW * dpr));
    var H = Math.max(1, Math.floor(cssH * dpr));
    canvas.width = W; canvas.height = H;

    var ctx = canvas.getContext('2d');
    var samples = audioBuffer.getChannelData(0);
    var sr = audioBuffer.sampleRate;
    var FFT_SIZE = 1024;
    var bins = FFT_SIZE >> 1;
    var nyquist = sr / 2;

    // Frequency-band mapping (Hz -> bin) for the bird-relevant band.
    // Most North American songbirds + corvids range 250 Hz - 8 kHz, but
    // hummingbirds, kinglets, and warblers reach 12 kHz. Push the cap
    // up so we don't miss the high-frequency tail.
    var fLo = 200, fHi = Math.min(12000, nyquist);
    var binLo = Math.max(1, Math.floor(fLo / nyquist * bins));
    var binHi = Math.min(bins - 1, Math.ceil(fHi / nyquist * bins));

    // Hann window
    var win = new Float32Array(FFT_SIZE);
    for (var i = 0; i < FFT_SIZE; i++) {
      win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
    }

    // Choose a hop that lays exactly W columns over the whole clip.
    var hop = Math.max(1, Math.floor((samples.length - FFT_SIZE) / Math.max(1, W - 1)));
    var real = new Float32Array(FFT_SIZE);
    var imag = new Float32Array(FFT_SIZE);

    var imgData = ctx.createImageData(W, H);
    var data = imgData.data;

    // Paper ground; ink intensifies where there's audio energy. Theme-
    // aware so dark mode gets a charcoal ground with a light trace instead
    // of a glaring light rectangle (matches --paper / --ink per theme).
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    var BG_R = dark ? 23  : 245, BG_G = dark ? 24  : 240, BG_B = dark ? 28  : 230;
    var FG_R = dark ? 236 : 26,  FG_G = dark ? 232 : 22,  FG_B = dark ? 225 : 18;
    for (var p = 0; p < data.length; p += 4) {
      data[p] = BG_R; data[p + 1] = BG_G; data[p + 2] = BG_B; data[p + 3] = 255;
    }

    // Precompute row -> bin map (log-ish so low freqs get more space).
    var rowToBin = new Int32Array(H);
    for (var row = 0; row < H; row++) {
      var t = 1 - row / (H - 1); // 1 at top, 0 at bottom
      var bin = Math.round(binLo + (binHi - binLo) * Math.pow(t, 1.55));
      rowToBin[row] = Math.max(binLo, Math.min(binHi, bin));
    }

    for (var col = 0; col < W; col++) {
      var start = col * hop;
      if (start + FFT_SIZE > samples.length) break;
      for (var s = 0; s < FFT_SIZE; s++) {
        real[s] = samples[start + s] * win[s];
        imag[s] = 0;
      }
      _fft(real, imag);
      for (var row2 = 0; row2 < H; row2++) {
        var bin2 = rowToBin[row2];
        var re = real[bin2], im = imag[bin2];
        var mag = Math.sqrt(re * re + im * im);
        // log compress; -75 .. -10 dB -> 0 .. 1
        var db = 20 * Math.log10(mag + 1e-9);
        var v = (db + 75) / 65;
        if (v < 0) v = 0; else if (v > 1) v = 1;
        // Ink-on-paper palette: low energy -> paper, high energy -> ink.
        // Smoothstep for a softer falloff between the two extremes.
        var e = v * v * (3 - 2 * v);
        var r = BG_R + Math.round((FG_R - BG_R) * e);
        var g = BG_G + Math.round((FG_G - BG_G) * e);
        var b = BG_B + Math.round((FG_B - BG_B) * e);
        var px = (row2 * W + col) * 4;
        data[px] = r; data[px + 1] = g; data[px + 2] = b; data[px + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    canvas.classList.add('ready');
  }

  // Lazy-add + paint the canvas-based spectrogram for a row's strip.
  // Decoded buffers are cached per file so re-expanding is instant.
  function ensureSpectroImage(row) {
    var file = row && row.dataset.file;
    if (!file) return;
    var strip = row.querySelector('.rec-spectro');
    if (!strip) return;
    var loadingEl = strip.querySelector('.rec-spectro-loading');
    var canvas = strip.querySelector('canvas');
    if (canvas && canvas.classList.contains('ready')) {
      if (loadingEl) loadingEl.style.display = 'none';
      return;
    }
    if (!canvas) {
      canvas = document.createElement('canvas');
      var played = strip.querySelector('.rec-spectro-played');
      strip.insertBefore(canvas, played);
    }
    if (loadingEl) {
      loadingEl.style.display = '';
      loadingEl.textContent = tt('spectro.rendering');
    }

    function done() {
      if (loadingEl) loadingEl.style.display = 'none';
    }
    function fail(reason) {
      if (loadingEl) {
        loadingEl.style.display = '';
        loadingEl.textContent = reason || tt('spectro.unavailable');
      }
    }

    if (_decodedCache[file]) {
      paintSpectrogram(canvas, _decodedCache[file]);
      done();
      return;
    }
    var ctx = getSpecCtx();
    if (!ctx) { fail(tt('spectro.noWebAudio')); return; }
    bgAudioFetch(bgAudioUrl(file))
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      })
      .then(function (buf) { return ctx.decodeAudioData(buf); })
      .then(function (audioBuffer) {
        _decodedCache[file] = audioBuffer;
        paintSpectrogram(canvas, audioBuffer);
        done();
      })
      .catch(function (e) {
        fail(tt('spectro.failed') + (e && e.message ? e.message : ''));
      });
  }

  // Per-recording row interactions in the modal:
  //   - Clicking anywhere on the row toggles the spectrogram strip
  //     (independent of playback). Click again to collapse.
  //   - Clicking the play button toggles audio playback. Playback shows
  //     the moving cursor on whatever strip is already expanded; if the
  //     strip is collapsed, playing also expands it.
  //   - Clicking on the spectrogram itself scrubs (handled in the
  //     mousedown/touchstart wiring further down).
  document.getElementById('modalRecordings').addEventListener('click', function (ev) {
    if (!ev.target.closest) return;
    // Scrub-region clicks are handled by the mousedown wiring below.
    if (ev.target.closest('.rec-spectro-scrub')) return;

    // "not it?" - write a false-positive review back to BirdNET-Go.
    // Two-tap arm/confirm so a stray touch can't flag a detection.
    var flagBtn = ev.target.closest('.flag');
    if (flagBtn) {
      var frow = flagBtn.closest('.rec-row');
      var fid = frow && frow.getAttribute('data-file');
      if (!fid || flagBtn.disabled) return;
      var setFlag = function (state, text, title) {
        flagBtn.setAttribute('data-state', state);
        flagBtn.textContent = text;
        if (title) flagBtn.title = title;
      };
      if (flagBtn.getAttribute('data-state') === 'idle') {
        setFlag('armed', tt('flag.armed'), tt('flag.armedTitle'));
        setTimeout(function () {
          if (flagBtn.getAttribute('data-state') === 'armed') setFlag('idle', '\u2715', tt('flag.report'));
        }, 3500);
        return;
      }
      if (flagBtn.getAttribute('data-state') !== 'armed') return;
      flagBtn.disabled = true;
      setFlag('saving', '\u22ef');
      bgReview(fid, 'false_positive').then(function () {
        frow.classList.add('flagged');
        setFlag('done', '\u2713', tt('flag.done'));
        // BirdNET-Go's analytics fold reviews in - refetch so the
        // collage/counts follow the correction.
        _bgMemo = {};
        _haMemo = {};
        refreshAll();
      }).catch(function (err) {
        flagBtn.disabled = false;
        // Tooltips don't exist on touch - put a short reason IN the pill.
        var isPath = err === 'needs-proxy';
        // 403 is BirdNET-Go's Aug 2026 CSRF enforcement rejecting the
        // write (no csrf cookie yet, or a proxy that stripped it) -
        // distinct enough from a generic error code to say so.
        var isForbidden = err === 403;
        var label = isPath ? tt('flag.noPath')
          : isForbidden ? tt('flag.forbidden')
          : (typeof err === 'number' ? tt('flag.errCode', { code: err }) : tt('flag.failed'));
        var why = isPath
          ? tt('flag.needsProxy')
          : isForbidden ? tt('flag.forbiddenDetail')
          : tt('flag.refused', { err: err });
        try { console.warn('[bird-card] review write failed:', err); } catch (e) {}
        setFlag('failed', label, tt('flag.couldNotSave', { why: why }));
        setTimeout(function () {
          if (flagBtn.getAttribute('data-state') === 'failed') setFlag('idle', '\u2715', tt('flag.report'));
        }, 5000);
      });
      return;
    }

    var playBtn = ev.target.closest('.play');
    if (playBtn) {
      // Play / pause toggle. Three cases:
      //   (a) clicking the playing row's button -> pause (KEEP audio
      //       alive so the user can scrub then resume).
      //   (b) clicking a paused row's button (it's still modalRecBtn,
      //       audio still alive, just paused) -> resume from cursor.
      //   (c) clicking a different row's button -> stop the old, start
      //       the new.
      var prow = playBtn.closest('.rec-row');
      var pfile = prow && prow.dataset.file;
      if (!pfile) return;

      if (modalRecBtn === playBtn && modalAudio) {
        // Same row's button - toggle pause/resume.
        if (modalAudio.paused && modalPlayPending !== modalAudio) {
          playBtn.setAttribute('data-active', 'true');
          playBtn.innerHTML = ICON_PAUSE;
          audioClaim(stopModalAudio);   // stop any card / live-stream audio
          playModalAudio().catch(function () {});
        } else {
          pauseModalAudio();
        }
        return;
      }

      // Different row (or no current playback) - stop any current,
      // start fresh.
      stopModalAudio();
      audioClaim(stopModalAudio);   // stop any card / live-stream audio
      playBtn.setAttribute('data-active', 'true');
      playBtn.innerHTML = ICON_PAUSE;
      modalRecBtn = playBtn;
      prow.classList.add('expanded');
      ensureSpectroImage(prow);
      var strip = prow.querySelector('.rec-spectro');
      var audio = makeAudio(bgAudioUrl(pfile));
      modalAudio = audio;
      audio.addEventListener('loadedmetadata', function () {
        if (modalAudio !== audio) return;   // stopped while its clip loaded
        strip.classList.add('armed');
      });
      audio.addEventListener('playing', startCursorLoop);
      audio.addEventListener('pause', stopCursorLoop);
      audio.addEventListener('ended', function () {
        // Natural end: rewind cursor + keep audio so user can replay.
        stopCursorLoop();
        var p = strip.querySelector('.rec-spectro-played');
        var c = strip.querySelector('.rec-spectro-cursor');
        if (p) p.style.width = '0%';
        if (c) c.style.left = '0%';
        if (modalAudio) modalAudio.currentTime = 0;
        if (modalRecBtn) {
          modalRecBtn.removeAttribute('data-active');
          modalRecBtn.innerHTML = ICON_PLAY;
        }
      });
      audio.addEventListener('error', function () {
        if (modalAudio !== audio) return;   // another recording took over
        stopModalAudio();
        playBtn.innerHTML = '<span style="font-size:8px">!</span>';
        setTimeout(function () { playBtn.innerHTML = ICON_PLAY; }, 1500);
      });
      playModalAudio().catch(function () { if (modalAudio === audio) stopModalAudio(); });
      return;
    }

    // Row click anywhere else -> toggle strip open/closed.
    var row = ev.target.closest('.rec-row');
    if (!row) return;
    var willExpand = !row.classList.contains('expanded');
    if (willExpand) {
      row.classList.add('expanded');
      ensureSpectroImage(row);
    } else {
      // Collapsing the row where playback is happening also stops audio
      // (the cursor would just be hidden otherwise).
      if (modalRecBtn && modalRecBtn.closest('.rec-row') === row) stopModalAudio();
      row.classList.remove('expanded');
    }
  });

  // Scrub by clicking / dragging on the spectrogram strip.
  (function () {
    var dragRow = null;
    function seekFromEvent(row, clientX) {
      if (!modalAudio || !modalAudio.duration) return;
      var rowBtn = row.querySelector('.play');
      if (rowBtn !== modalRecBtn) return;
      var strip = row.querySelector('.rec-spectro');
      var rect = strip.getBoundingClientRect();
      var pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      modalAudio.currentTime = pct * modalAudio.duration;
      // Repaint cursor + played immediately so the user sees the scrub
      // even when audio is paused (rAF loop isn't running then).
      var pctStr = (pct * 100).toFixed(2) + '%';
      var played = strip.querySelector('.rec-spectro-played');
      var cur = strip.querySelector('.rec-spectro-cursor');
      if (played) played.style.width = pctStr;
      if (cur) cur.style.left = pctStr;
    }
    document.getElementById('modalRecordings').addEventListener('mousedown', function (ev) {
      var s = ev.target.closest && ev.target.closest('.rec-spectro-scrub');
      if (!s) return;
      var row = s.closest('.rec-row');
      if (!row || !row.classList.contains('expanded')) return;
      dragRow = row;
      seekFromEvent(row, ev.clientX);
      ev.preventDefault();
    });
    document.addEventListener('mousemove', function (ev) {
      if (!dragRow) return;
      seekFromEvent(dragRow, ev.clientX);
    });
    document.addEventListener('mouseup', function () { dragRow = null; });
    // Touch.
    document.getElementById('modalRecordings').addEventListener('touchstart', function (ev) {
      var s = ev.target.closest && ev.target.closest('.rec-spectro-scrub');
      if (!s) return;
      var row = s.closest('.rec-row');
      if (!row || !row.classList.contains('expanded')) return;
      dragRow = row;
      seekFromEvent(row, ev.touches[0].clientX);
      ev.preventDefault();
    }, { passive: false });
    document.addEventListener('touchmove', function (ev) {
      if (!dragRow) return;
      seekFromEvent(dragRow, ev.touches[0].clientX);
    });
    document.addEventListener('touchend', function () { dragRow = null; });
  })();

  // Any element with data-sci is a "jump to that bird's atlas card"
  // affordance: atlas cards themselves, stats list rows (top species /
  // first detections), stats heatmap rows, and any future surface
  // that wants to point at a bird. Action chips inside cards stop
  // propagation themselves.
  function jumpToSci(sci) {
    if (!sci) return;
    // Tap a bird from any surface (atlas card, stats row, heatmap):
    // info modal (default), reference call, or both, per tap_action.
    // (This used to navigate to the atlas first; with single-view cards
    // the current view stays put, and in-place feels better anyway.)
    handleBirdTap(sci);
  }
  document.addEventListener('click', function (ev) {
    if (!ev.target.closest) return;
    var card = ev.target.closest('.bird-card');
    if (card) {
      if (ev.target.closest('.actions, .spectro-wrap')) return;
      return jumpToSci(card.dataset.sci);
    }
    var row = ev.target.closest('li[data-sci]');
    if (row) return jumpToSci(row.dataset.sci);
    var hmRow = ev.target.closest('.stats-hm-row[data-sci]');
    if (hmRow) return jumpToSci(hmRow.dataset.sci);
  });

  // After the atlas re-renders (window change, fresh fetch), re-apply
  // any active hash so the highlight survives a rebuild.
  var _origRenderAtlas = renderAtlas;
  renderAtlas = function (animate) {
    _origRenderAtlas(animate);
    var s = readHash();
    if (s) highlightAtlas(s);
  };

  // ===========================================================================
  // Species-name strip (issue #69)
  // ===========================================================================
  // Optional line of species names along the bottom of the collage: every
  // species in the current window, most-heard first (the collage's own
  // order), each a button that does what tapping the bird does. A legend
  // for people who don't recognise every illustration - and the one place
  // on the collage view where a species the library has NO artwork for
  // still shows up (its tile is otherwise invisible). Nothing is flagged as
  // "missing art": BirdNET-Go's species list for a location is finite and
  // known up front, so the fix for a gap is generating that species' art
  // once (README: "Missing artwork for your area?"), not a permanent badge.
  //
  // Config (card: names / names_size; static page: AV_CONFIG.names /
  // namesSize): mode 'off' (default) | 'common' | 'scientific' | 'both',
  // and a font size in CSS px (default 13). Static-page URL overrides, so
  // one install can serve a desk browser and a wall display: ?names
  // (= common), ?names=both, ?names=scientific, ?names_size=18.
  // renderCollage fills the strip and stamps its box into the packing grid
  // as an obstacle, so birds pack above the names rather than under them.
  var NAME_MODES = ['off', 'common', 'scientific', 'both'];
  function nameStripMode() {
    var mode = String(AV_CFG.names || 'off').toLowerCase();
    if (window.AV_CONFIG) {
      var m = location.search.match(/[?&]names(?:=([a-z]*))?(?:&|$)/);
      if (m) mode = m[1] || 'common';
    }
    return NAME_MODES.indexOf(mode) > 0 ? mode : 'off';
  }
  function nameStripSize() {
    var size = +AV_CFG.namesSize;
    if (window.AV_CONFIG) {
      var m = location.search.match(/[?&]names_size=(\d+(?:\.\d+)?)/);
      if (m) size = parseFloat(m[1]);
    }
    if (!(size > 0)) size = 13;
    return Math.max(6, Math.min(200, size));
  }
  function renderNameStrip(items) {
    var el = document.getElementById('nameStrip');
    if (!el) return;
    var mode = nameStripMode();
    if (mode === 'off' || !items || !items.length) {
      if (!el.hidden) { el.hidden = true; el.innerHTML = ''; el.__lastHtml = ''; }
      return;
    }
    el.style.setProperty('--ns-size', nameStripSize() + 'px');
    el.setAttribute('data-mode', mode);
    var html = items.map(function (s) {
      var sci = s.sci || '', com = s.com || sci;
      var inner = '';
      if (mode !== 'scientific') inner += '<span class="ns-com">' + esc(com) + '</span>';
      if (mode !== 'common') inner += '<span class="ns-sci">' + esc(sci || com) + '</span>';
      return '<button type="button" class="ns-item" data-sci="' + esc(sci) + '">' + inner + '</button>';
    }).join('<i class="ns-sep" aria-hidden="true">\u00b7</i>');
    el.hidden = false;
    setHtml(el, html);   // identical list on the silent poll = no DOM churn
  }
  // Hovering a name lights up its bird (same .is-hover the mask hit-test
  // uses); tapping a name routes through the bird-tap dispatcher.
  (function nameStripEvents() {
    var el = document.getElementById('nameStrip');
    if (!el) return;
    var lit = null;
    function itemOf(target) {
      while (target && target !== el) {
        if (target.classList && target.classList.contains('ns-item')) return target;
        target = target.parentNode;
      }
      return null;
    }
    function tileFor(btn) {
      var sci = btn && btn.getAttribute('data-sci');
      if (!sci) return null;
      var tiles = collage.querySelectorAll('.gtile');
      for (var i = 0; i < tiles.length; i++) {
        if (tiles[i].getAttribute('data-sci') === sci) return tiles[i];
      }
      return null;
    }
    function unlight() { if (lit) { lit.classList.remove('is-hover'); lit = null; } }
    el.addEventListener('mouseover', function (ev) {
      var t = tileFor(itemOf(ev.target));
      if (t === lit) return;
      unlight();
      if (t) { t.classList.add('is-hover'); lit = t; }
    });
    el.addEventListener('mouseleave', unlight);
    el.addEventListener('click', function (ev) {
      var btn = itemOf(ev.target);
      if (btn) handleBirdTap(btn.getAttribute('data-sci'));
    });
  })();

  // ===========================================================================
  // Name captions beside each bird (issue #97)
  // ===========================================================================
  // Optional caption under every bird in the collage - its common or
  // scientific name - for people who'd rather read the name next to the
  // bird than match it up with the strip along the bottom. renderCollage
  // measures each caption and maskPack reserves its box like part of the
  // bird, so no neighbour, obstacle or edge lands on the words.
  //
  // Config (card: labels; static page: AV_CONFIG.labels): 'off' (default)
  // | 'common' | 'scientific'. Font size is the names size shared with the
  // strip (names_size / namesSize / ?names_size=). Static-page URL override,
  // so a wall tablet and a desktop can differ: ?labels (= common),
  // ?labels=scientific, ?labels=off.
  function collageLabelMode() {
    var modes = ['off', 'common', 'scientific'];
    var mode = String(AV_CFG.labels || 'off').toLowerCase();
    if (window.AV_CONFIG) {
      var m = location.search.match(/[?&]labels(?:=([a-z]*))?(?:&|$)/);
      if (m) mode = m[1] || 'common';
    }
    return modes.indexOf(mode) > 0 ? mode : 'off';
  }
  function collageLabelText(s, mode) {
    var sci = s.sci || '', com = s.com || sci;
    return mode === 'scientific' ? (sci || com) : com;
  }
  // Caption box in px. Measured off-screen in the collage itself, so the
  // real font, size and theme apply; where there's no layout yet (the view
  // is hidden, or no layout engine) it falls back to an estimate and isn't
  // cached, so the next render measures for real. Capped to the box, with
  // CSS ellipsis for a name longer than the whole card.
  var _labelSizes = {};
  function measureCollageLabel(text, mode, W, H) {
    var key = mode + '|' + nameStripSize() + '|' + text;
    var m = _labelSizes[key];
    if (!m) {
      var probe = document.createElement('span');
      probe.className = 'gtile-label';
      probe.setAttribute('data-mode', mode);
      probe.setAttribute('aria-hidden', 'true');
      probe.style.visibility = 'hidden';
      probe.style.width = 'auto';
      probe.textContent = text;
      collage.appendChild(probe);
      var b = probe.getBoundingClientRect();
      collage.removeChild(probe);
      if (b.width > 0 && b.height > 0) {
        // + a few px of slack for a web font that lands after measuring.
        m = _labelSizes[key] = { w: Math.ceil(b.width) + 4, h: Math.ceil(b.height) };
      } else {
        var px = nameStripSize();
        m = { w: Math.ceil(text.length * px * 0.56) + 8, h: Math.ceil(px * 1.3) };
      }
    }
    return { w: Math.min(m.w, Math.max(8, W - 8)), h: Math.min(m.h, Math.max(8, H - 8)) };
  }

  // ===========================================================================
  // Wall-display extras (HA build)
  // ===========================================================================
  // Opt-in widgets for wall-mounted dashboards: a clock + current weather
  // living in a corner of the collage itself (renderCollage stamps their
  // box into the packing grid so the birds nest around the numerals), and
  // idle cursor hiding for kiosk browsers. Enabled per-install via
  // config.js `wall: {...}`, or per-display via the URL - `?wall` turns on
  // clock + weather + cursor hiding, `?corner=top-left` repositions - so
  // one install can serve both a desk browser and a kiosk.
  //
  // Weather sources, in order of preference:
  //   1. Home Assistant itself (wall.haToken set): the page is served by
  //      HA, so /api/* is same-origin - we read the weather entity (HA's
  //      configured integration, in HA's configured units) and sun.sun
  //      for sunrise/sunset.
  //   2. BirdNET-Go's /api/v2/weather/latest (no token needed; yr.no by
  //      default). wall.fahrenheit converts its Celsius for display.
  (function wallDisplay() {
    var WALL = AV_CFG.wall || {};
    function urlFlag(name) {
      return new RegExp('[?&]' + name + '(=|&|$)').test(location.search);
    }
    function urlStr(name) {
      var m = location.search.match(new RegExp('[?&]' + name + '=([\\w-]+)'));
      return m ? m[1] : '';
    }
    var wallOn      = urlFlag('wall');
    var showClock   = !!WALL.clock || wallOn;
    var showWeather = !!WALL.weather || wallOn;
    var hideCursor  = !!WALL.hideCursor || wallOn;

    var wrap = document.getElementById('wallWidgets');
    if (!wrap) return;
    var corner = urlStr('corner') || WALL.corner || 'bottom-right';
    if (['top-left', 'top-right', 'bottom-left', 'bottom-right'].indexOf(corner) >= 0) {
      wrap.setAttribute('data-corner', corner);
    }
    if (showClock || showWeather) wrap.hidden = false;

    // The widget box is a packing obstacle, so whenever its size settles
    // or changes (first weather paint, mostly) the collage re-packs
    // around the new footprint. The 30s data poll re-packs anyway; this
    // just avoids a visibly-overlapped first half-minute.
    var lastW = 0, lastH = 0;
    function repackIfGrown() {
      var r = wrap.getBoundingClientRect();
      if (Math.abs(r.width - lastW) > 6 || Math.abs(r.height - lastH) > 6) {
        lastW = r.width; lastH = r.height;
        renderCollageFromData();
      }
    }

    // ---- Clock ----
    // Minute precision; re-renders on the minute boundary so it never
    // drifts visibly. Locale decides 12/24h and date wording.
    if (showClock) {
      var clockEl = document.getElementById('wwClock');
      var timeEl = document.getElementById('wwTime');
      var dateEl = document.getElementById('wwDate');
      clockEl.hidden = false;
      var drawClock = function () {
        var now = new Date();
        timeEl.textContent = now.toLocaleTimeString(BCP47, { hour: 'numeric', minute: '2-digit' });
        dateEl.textContent = now.toLocaleDateString(BCP47, { weekday: 'short', month: 'short', day: 'numeric' });
        setTimeout(drawClock, (61 - now.getSeconds()) * 1000);
      };
      drawClock();
    }

    // ---- Weather ----
    if (showWeather) {
      var wxEl = document.getElementById('wwWeather');
      var tempEl = document.getElementById('wwTemp');
      var condEl = document.getElementById('wwCond');
      var sunEl = document.getElementById('wwSun');
      var hhmm = function (iso) {
        var d = new Date(iso);
        return isNaN(d) ? '' : d.toLocaleTimeString(BCP47, { hour: 'numeric', minute: '2-digit' });
      };
      var paintWeather = function (temp, cond, rise, set) {
        if (typeof temp !== 'number' || isNaN(temp)) return;
        tempEl.textContent = Math.round(temp) + '\u00b0';
        condEl.textContent = (cond || '').toLowerCase();
        sunEl.textContent = (rise && set) ? ('sun ' + rise + ' \u2013 ' + set) : '';
        wxEl.hidden = false;
        var rule = document.getElementById('wwRule');
        if (rule && showClock) rule.hidden = false;
        repackIfGrown();
      };

      // -- Source 1: Home Assistant (same-origin /api with a long-lived
      // token). Weather entity comes from wall.weatherEntity, or is
      // auto-discovered as the first available weather.* entity.
      var haEntity = WALL.weatherEntity || '';
      var haJson = function (path) {
        return fetch('/api' + path, {
          cache: 'no-store',
          headers: { 'Authorization': 'Bearer ' + WALL.haToken },
        }).then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); });
      };
      // HA condition slugs -> printable words. Standalone/fallback path:
      // the weather.* table carries the standard HA condition slugs (en
      // reproduces the original wording verbatim); unknown slugs fall back
      // to plain de-hyphenation. The card build prefers hass's own
      // localized text before this (see drawWeatherHass).
      var haCond = function (s) {
        s = String(s || '');
        if (!s) return '';
        var key = 'weather.' + s;
        if (key in (I18N.en || {})) return tt(key);
        // Fallbacks (also cover the case where no i18n table is loaded):
        // the two multi-word slugs, then plain de-hyphenation.
        if (s === 'partlycloudy') return 'partly cloudy';
        if (s === 'windy-variant') return 'windy';
        return s.replace(/-/g, ' ');
      };
      var drawWeatherHA = function () {
        var entityP = haEntity
          ? Promise.resolve(haEntity)
          : haJson('/states').then(function (all) {
              var hit = (all || []).filter(function (e) {
                return /^weather\./.test(e.entity_id) && e.state !== 'unavailable';
              })[0];
              if (!hit) throw new Error('no weather entity');
              haEntity = hit.entity_id;
              return haEntity;
            });
        return entityP.then(function (ent) {
          return Promise.all([
            haJson('/states/' + ent),
            haJson('/states/sun.sun').catch(function () { return null; }),
          ]);
        }).then(function (parts) {
          var w = parts[0] || {}, attrs = w.attributes || {};
          var sun = (parts[1] || {}).attributes || {};
          paintWeather(
            attrs.temperature,
            haCond(w.state),
            sun.next_rising ? hhmm(sun.next_rising) : '',
            sun.next_setting ? hhmm(sun.next_setting) : ''
          );
        });
      };

      // -- Source 2: BirdNET-Go. Metric at the source; wall.fahrenheit
      // converts for display. HA values come already in HA's units.
      var drawWeatherBG = function () {
        return bgJson('/weather/latest').then(function (j) {
          var h = (j && j.hourly) || {};
          if (typeof h.temperature !== 'number') return;
          var t = WALL.fahrenheit ? (h.temperature * 9 / 5 + 32) : h.temperature;
          var daily = j.daily || {};
          paintWeather(
            t,
            h.weather_desc || h.weather_main || '',
            daily.sunrise ? hhmm(daily.sunrise) : '',
            daily.sunset ? hhmm(daily.sunset) : ''
          );
        });
      };

      // -- Source 0: an injected live `hass` object (the custom-card build
      // passes a getter via AV_CONFIG.__getHass). Same data as the token
      // path - HA's weather entity in HA's units, sun.sun for sun times -
      // but with the card's own authenticated connection, so no token.
      var drawWeatherHass = function () {
        var hass = AV_CFG.__getHass && AV_CFG.__getHass();
        if (!hass || !hass.states) return Promise.reject('no hass');
        var ent = haEntity;
        if (!ent) {
          var ids = Object.keys(hass.states);
          for (var i = 0; i < ids.length; i++) {
            if (ids[i].indexOf('weather.') === 0 && hass.states[ids[i]].state !== 'unavailable') {
              ent = ids[i];
              break;
            }
          }
        }
        var w = ent && hass.states[ent];
        if (!w) return Promise.reject('no weather entity');
        haEntity = ent;
        var attrs = w.attributes || {};
        var sun = (hass.states['sun.sun'] || {}).attributes || {};
        // Prefer HA's own localized condition text (it follows the HA UI
        // language); fall back to the card's weather.* table via haCond.
        var cond = '';
        try {
          if (typeof hass.formatEntityState === 'function') cond = hass.formatEntityState(w);
          else if (typeof hass.localize === 'function') {
            cond = hass.localize('component.weather.entity_component._.state.' + w.state);
          }
        } catch (e) { cond = ''; }
        if (!cond) cond = haCond(w.state);
        paintWeather(
          attrs.temperature,
          cond,
          sun.next_rising ? hhmm(sun.next_rising) : '',
          sun.next_setting ? hhmm(sun.next_setting) : ''
        );
        return Promise.resolve();
      };

      var drawWeather = function () {
        (AV_CFG.__getHass
          ? drawWeatherHass().catch(function () { return drawWeatherBG(); })
          : WALL.haToken ? drawWeatherHA()
          : drawWeatherBG())
          .catch(function () { /* source unavailable - widget stays hidden */ });
      };
      drawWeather();
      setInterval(drawWeather, 10 * 60 * 1000);
    }

    // ---- Idle cursor hiding ----
    // Kiosk browsers usually park the pointer dead-centre; hide it after
    // 8s of stillness and bring it back on any movement.
    if (hideCursor) {
      var idleT = null;
      var wake = function () {
        document.body.classList.remove('ww-cursor-hidden');
        clearTimeout(idleT);
        idleT = setTimeout(function () {
          document.body.classList.add('ww-cursor-hidden');
        }, 8000);
      };
      ['pointermove', 'pointerdown', 'keydown'].forEach(function (ev) {
        document.addEventListener(ev, wake, { passive: true });
      });
      wake();
    }
  })();
})();
