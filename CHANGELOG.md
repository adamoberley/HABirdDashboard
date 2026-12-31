# Changelog

## v1.12.0 — 2026-12-30

### Added
- **63 Costa Rican species**
  ([#114](https://github.com/adamoberley/HABirdDashboard/pull/114), by
  @GuiAlDuS), perched and in flight: parrots and macaws, motmots, trogons,
  toucans, potoos, owls, flycatchers and more.
- **83 more species, mostly South African**
  ([#116](https://github.com/adamoberley/HABirdDashboard/pull/116), by
  @heinrichBlig), from Cape White-eye and Malachite Sunbird to Secretarybird
  and Verreaux's Eagle, 165 illustrations. Their flight poses have no flight
  heading yet, so the ring flow layout draws them upright.
- **Snowy Owl and Northern Shrike**
  ([#115](https://github.com/adamoberley/HABirdDashboard/pull/115), by
  @jeremydenlinger), perched and in flight.

### Changed
- **Six library birds redrawn to match their species**
  ([#114](https://github.com/adamoberley/HABirdDashboard/pull/114), by
  @GuiAlDuS): Baird's Sandpiper, Black-billed Cuckoo, Western Wood-Pewee,
  Vermilion Flycatcher, Caspian Tern, and the flying Barn Owl.

### Fixed
- **Recordings play on iPhone and iPad through Bird Card Proxy**
  ([#118](https://github.com/adamoberley/HABirdDashboard/issues/118),
  reported and diagnosed by @nat45928). With the proxy or an `api_token`
  the clip is fetched first, but the popup pressed play before it arrived,
  which Safari's engine refuses. It now waits for the clip, and tapping
  again while it loads cancels it.
- **A recording that fails to load no longer stops the one you tapped next.**
- **Bird Frame no longer gets stuck when one request hangs**
  ([#117](https://github.com/adamoberley/HABirdDashboard/pull/117), by
  @tom-fleming). It waited for the page's network to go quiet, so a single
  stalled request failed every render. It now waits for the birds and their
  artwork. If BirdNET-Go is down, the TV keeps its last picture.
- **Bird Frame sets its configured time window before the page loads**
  instead of clicking it afterwards, which a slow page could miss.

## v1.11.0 — 2026-11-27

### Added
- **A latest-bird view**
  ([#94](https://github.com/adamoberley/HABirdDashboard/issues/94),
  requested by @tismofied). An optional fourth view shows only the most
  recently heard bird, full size, instead of the collage: its perched
  illustration, its name (following `names`), how long ago it was heard and
  that detection's confidence. It follows the time window, moves on as new
  detections arrive, and tapping the bird opens its details. Turn it on
  with `latest_view: true`, or `view: latest` to open on it (with
  `view_selector: false` for a card that is only the latest bird). On the
  standalone page: `latestView` / `view` in `config.js`, or `?latest` and
  `?view=latest` in the URL. Off by default, so existing dashboards don't
  change.
- **Optional name beside each bird in the collage**
  ([#97](https://github.com/adamoberley/HABirdDashboard/issues/97),
  requested by @max-elman). New `labels` option (card and visual editor;
  `labels` in the standalone page's `config.js`): `off` (default),
  `common` or `scientific`. Each bird's name sits right under it, at the
  names-strip size (`names_size`). The packer reserves each name's box as
  part of its bird, so a name never lands on another bird, the clock, the
  title or the names strip, including rotated birds in the ring flow
  layout. On a crowded plate a bird with no room for its name goes without
  it rather than being left out. Tapping a name opens its bird. On the
  standalone page `?labels`,
  `?labels=scientific` or `?labels=off` overrides `config.js` per display.
- **73 southeastern US species**
  ([#103](https://github.com/adamoberley/HABirdDashboard/pull/103), by
  @praxis88): birds, frogs and toads, insects, mammals and bats from north
  Alabama BirdNET-Go range lists, 120 illustrations. Mammals and frogs
  run, leap or glide instead of flying.
- **Rusty Blackbird**
  ([#101](https://github.com/adamoberley/HABirdDashboard/pull/101), by
  @audreyhommes).
- **33 more species for Pennsylvania and New Zealand**
  ([#91](https://github.com/adamoberley/HABirdDashboard/issues/91),
  requested by @nowagner;
  [#105](https://github.com/adamoberley/HABirdDashboard/issues/105),
  requested by @garethamyes-spec). The seven PA birds still missing (Bay-breasted
  Warbler, Boat-tailed Grackle, Royal Tern, American Oystercatcher, Clapper
  Rail, Philadelphia Vireo, Short-billed Dowitcher; the rest of that list
  arrived with #101 and #103) and all 26 NZ birds on the request, from
  Tomtit and Kōkako to Morepork, Kākā and the North Island Brown Kiwi.
  Kiwi and Weka are drawn standing, perched pose only. Lesser Redpoll
  (*Acanthis cabaret*) now shows the Common Redpoll's art. These were
  made with the new Codex backend.
- **Generate artwork with a ChatGPT plan instead of a Gemini key.**
  `pregen.py --backend codex` renders through the Codex CLI's built-in
  image tool on whatever account `codex` is signed in with, so a ChatGPT
  plan covers it with no per-image bill. Same prompt, references and
  cream ground as the Gemini path. Gemini stays the default;
  `--backend auto` picks Codex when no `GEMINI_API_KEY` is set. AGENTS.md
  and the pipeline README cover both.
- **Docker setup for the standalone page**
  ([#96](https://github.com/adamoberley/HABirdDashboard/issues/96),
  suggested by @max-elman and @razorfrog). `docker/` runs the page in
  nginx beside BirdNET-Go, with no Home Assistant and no clone: the image
  downloads only the page for a chosen release, fetches artwork from the
  CDN and caches it, and proxies `/api/v2/` to BirdNET-Go on the same
  origin, adding a Private Mode token server-side when one is set.

### Fixed
- **Bird Card installs from the Home Assistant 2026.11 Marketplace again**
  ([#99](https://github.com/adamoberley/HABirdDashboard/issues/99),
  reported by @audreyhommes, with help from @beercpd831 and
  @MichelfrancisBustillos). For a card in the default catalog, the
  Marketplace installs the file attached to the GitHub release; ours had
  none, so it fell back to the repository archive, which the artwork puts
  over its 100 MB limit ("has no content the Marketplace can install").
  Every release now carries `habird-card.js`, attached by a workflow; it
  was added to v1.10.0 by hand.
- **The flying White-throated Sparrow has two wings again**
  ([#102](https://github.com/adamoberley/HABirdDashboard/issues/102),
  reported by @patrickkettner). Its flight pose is redrawn.
- **`pregen.py` finds Wikipedia reference photos again.** Wikipedia now
  appends `?utm_…` to image URLs, so the extension check rejected every
  reference (found by @praxis88 in #103).
- **Birds heard within 2 seconds of each other keep their own names**
  ([#104](https://github.com/adamoberley/HABirdDashboard/issues/104),
  reported with a fix by @GuiAlDuS). With `data_source: ha`, two
  detections published less than 2 s apart (two species in one audio
  chunk) could swap common names, and the second was counted twice. The
  history join now pairs each species change with its nearest name and
  confidence change, so a bird heard once no longer keeps the wrong name.

## v1.10.0 — 2026-10-22

### Removed
- **The card no longer goes through the BirdNET-Go add-on's ingress.** It
  used to open Supervisor ingress sessions of its own on `https://`
  dashboards to reach BirdNET-Go's API. Ingress sessions belong to Home
  Assistant's own add-on panels, so this was flagged in the HACS review
  ([hacs/default#11399](https://github.com/hacs/default/pull/11399)). The
  card now makes no Supervisor API calls and sets no cookies of its own.
  For `https://`, Nabu Casa or other remote access, install
  [Bird Card Proxy](https://github.com/adamoberley/HABirdDashboard-proxy),
  which works for every user, not only admins, and on Docker / Core too.
  An `https://` reverse proxy in front of BirdNET-Go, set as
  `birdnet_url`, also works. Without either, birds still show from MQTT
  history, but recordings can't play.
- **The "not it?" review button needs Bird Card Proxy** (or BirdNET-Go
  served from the page's own address). The card no longer creates
  BirdNET-Go's CSRF cookie itself; it only sends back the one BirdNET-Go
  set. Without a write path the pill says `no path` and the tooltip says
  what to install.

### Added
- **Tui (*Prosthemadera novaeseelandiae*) artwork**
  ([#95](https://github.com/adamoberley/HABirdDashboard/pull/95), by
  @jensbri). Perched and flight poses with masks and a flight heading.
  Cache-bust r19 -> r20.

### Fixed
- **A custom title no longer runs under the time-window picker**
  ([#96](https://github.com/adamoberley/HABirdDashboard/issues/96),
  reported by @razorfrog). On a narrow display such as an iPad in portrait,
  the centred title now steps down below the picker. The card measures the
  title instead of guessing a breakpoint.
- **The standalone page no longer requests `avian/api/*.php`**
  ([#96](https://github.com/adamoberley/HABirdDashboard/issues/96)). The
  leftover Avian Visitors admin menu is hidden and doesn't probe
  `menu.php` unless a config sets `avianMenu: true`.
- **The README explains hosting the standalone page anywhere**
  ([#96](https://github.com/adamoberley/HABirdDashboard/issues/96)),
  including a same-origin reverse proxy for CORS and Private Mode.

## v1.9.0 — 2026-10-08

### Changed
- **The eBird and wiki buttons are gone from a bird's details**
  ([#92](https://github.com/adamoberley/HABirdDashboard/issues/92),
  requested by @JosHarink). The Wikipedia article now opens from an info
  button (ⓘ) beside the link button next to ×, and the eBird link is
  removed. The atlas cards drop their wiki and eBird chips too; tapping a
  card opens its details, info button included.

### Fixed
- **Ruby-crowned Kinglet shows up again**
  ([#90](https://github.com/adamoberley/HABirdDashboard/issues/90),
  reported by @nowagner). BirdNET-Go reports it as *Corthylio calendula*
  (the AOS/eBird genus split), while its artwork is filed under *Regulus
  calendula*, so it silently dropped out of the collage and atlas. The two
  names are now aliased.
- **Stats and Atlas work in right-to-left languages**
  ([#89](https://github.com/adamoberley/HABirdDashboard/pull/89), by
  @bjesus). With an RTL dashboard the view carousel slid the wrong way,
  leaving those tabs blank.

## v1.8.0 — 2026-10-05

### Added
- **A "today" time window**
  ([#85](https://github.com/adamoberley/HABirdDashboard/issues/85),
  requested by @karhumusta). `window: today` (or **Today (since midnight)**
  in the card editor, **TODAY** on the standalone page's picker, and
  `window_hours: today` in the Frame TV app) shows the calendar day so far
  and starts over at local midnight. The rolling 24 hours is still there,
  and is still the default.
- **Link straight to a bird**
  ([#87](https://github.com/adamoberley/HABirdDashboard/issues/87),
  requested by @nowagner). A dashboard address ending in
  `#sci=<scientific name>` opens that bird's details, as if it had been
  tapped in the collage. That makes it possible to send a notification that
  lands on the bird it's about. It works when the dashboard opens and when
  you're already on it (HA's in-app navigation). The card only reads the
  address, never writes it. On a dashboard with several bird cards only the
  first one opens the link. New option `deep_link: false` makes a card
  ignore links. The README has an example notification.
- **Copy a link to any bird.** A link button next to × in a bird's details
  copies the address that opens it, ready to paste into a notification. It
  also works on plain `http://` installs, where the browser's clipboard API
  isn't available.

### Fixed
- **The Eurasian Magpie's white body is no longer see-through**
  ([#86](https://github.com/adamoberley/HABirdDashboard/issues/86), reported
  by @karhumusta). Both poses (`pica-pica.png`, `pica-pica-2.png`) are
  re-cut with the white belly, flanks and shoulder patches solid. Their
  collage masks are rebuilt, so other birds no longer pack into the gap, and
  a `species-notes.json` entry keeps a future regeneration from losing the
  white again. Cache-bust r18 -> r19.

### Changed
- **The rolling 24-hour window no longer calls itself "today".** Labels
  for it now read "past 24h", in all 12 languages. "Today" means the new
  calendar-day window.

## v1.7.0 — 2026-09-30

### Added
- **Remote access through Home Assistant, recordings included**
  ([#73](https://github.com/adamoberley/HABirdDashboard/issues/73),
  requested by @nowagner). The new, optional companion integration
  [Bird Card Proxy](https://github.com/adamoberley/HABirdDashboard-proxy)
  serves BirdNET-Go's API on Home Assistant's own address. When it's
  installed, the card routes every BirdNET-Go call through it: reads and
  audio via HA's authenticated fetch, the live feed via an HA signed URL,
  and the "not it?" review as a plain POST (the proxy handles BirdNET-Go's
  CSRF check and only lets admins write). That makes the card fully work
  over Nabu Casa, VPNs and `https://` dashboards on every install type,
  including HA in Docker / Core, which has no add-on ingress. BirdNET-Go's
  API token lives in the integration, never in the browser. New card
  option `proxy: false` keeps a card on the direct connection.

## v1.6.3 — 2026-09-30

### Changed
- **Recordings say why they can't play over MQTT**
  ([#73](https://github.com/adamoberley/HABirdDashboard/issues/73),
  suggested by @nowagner). Audio never travels over MQTT, so when the card
  is showing Home Assistant's MQTT history (remote access without a direct
  BirdNET-Go connection, or `data_source: ha`), the atlas play buttons are
  greyed out with an explanation instead of failing after a wait. The
  detail view still lists every detection, without play buttons or
  spectrogram strips, under a one-line note.

## v1.6.2 — 2026-09-29

### Fixed
- **Middle Spotted Woodpecker no longer flies with three wings**
  ([#81](https://github.com/adamoberley/HABirdDashboard/issues/81), reported
  by @felixdrud). The extra wing is removed from the flight pose
  (`dendrocoptes-medius-2.png`) and its collage mask rebuilt; the flight
  heading is unchanged. A `species-notes.json` entry keeps a future
  regeneration from bringing it back. Cache-bust r17 -> r18.

## v1.6.1 — 2026-09-29

### Fixed
- **The connection error now says why the fallback found nothing**
  ([#73](https://github.com/adamoberley/HABirdDashboard/issues/73)). With
  `data_source: auto`, when BirdNET-Go can't be reached and Home Assistant
  has no BirdNET-Go MQTT sensors (`*_scientific_name`) to fall back on, the
  card says exactly that and points at the MQTT setup, instead of the
  generic "Can't reach BirdNET-Go" message.

## v1.6.0 — 2026-09-29

### Changed
- **Relicensed from CC-BY-NC-SA-4.0 to MIT**, code and artwork alike, with
  the agreement of Teddy Warner (AvianVisitors) and the contributors whose
  work is in the repo. The NonCommercial license had come along with
  AvianVisitors' BirdNET-Pi fork history; no BirdNET-Pi code remains here.
  BirdNET's species labels (`avian/scripts/labels.txt`) and BirdNET-Go's
  taxonomy aliases keep their original CC BY-NC-SA license - see
  `THIRD_PARTY_NOTICES.md`. The HACS validation workflow no longer skips
  the license check.

## v1.5.1 — 2026-09-29

### Fixed
- **Card no longer spills onto the next section** in a sections dashboard
  ([#74](https://github.com/adamoberley/HABirdDashboard/issues/74)). The
  card's 560px minimum height, meant for masonry views, was taller than
  its default 8-row grid slot, so the view switcher landed on whatever came
  next. In a sections view the grid slot now sets the height. With the
  switcher at the top, a card title now moves down below it instead of
  sitting under it.
- **Species renamed by BirdNET-Go get their artwork back**
  ([#76](https://github.com/adamoberley/HABirdDashboard/issues/76)).
  BirdNET-Go reports some species under their current name rather than the
  BirdNET V2.4 label (e.g. *Coloeus monedula* for *Corvus monedula*), so
  their illustration and collage mask were never found. The card now
  carries BirdNET-Go's 237 taxonomy aliases and, when the reported name has
  no artwork, uses the other name's - in either direction.
- **No more silent blank card when BirdNET-Go can't be reached**
  ([#73](https://github.com/adamoberley/HABirdDashboard/issues/73)). API
  calls now give up after 15 seconds instead of hanging (a VPN without
  internal DNS could stall the first render for a minute or more), so
  `data_source: auto` falls back to HA history promptly. If there's no
  fallback either, the collage and atlas say *"Can't reach BirdNET-Go from
  this browser"* instead of staying empty. README troubleshooting now
  covers Docker / Core installs, which have no ingress path for remote
  access.

## v1.5.0 — 2026-09-02

### Added
- **Species-name strip.** New `names` option (card YAML + visual editor;
  `AV_CONFIG.names` / `?names=` on the standalone page; `show_names` on the
  Bird Frame app) lists every species in the current window as a line of
  names along the bottom of the collage - common, scientific, or both - at
  a configurable `names_size`. Names are tappable (same as tapping the
  bird) and hovering one lights up its illustration; the flock packs above
  the strip like it does around the clock. It is also where a species the
  library has no artwork for still appears on the collage view.
  Implements the list half of #69.
- **417 species from eBird region AU** (contributed by @daniel-c-ctrl,
  [#70](https://github.com/adamoberley/HABirdDashboard/pull/70)) - 789 new
  kachō-e illustrations covering the Southeast Australian list, taking the
  bundled library from 866 to 1,283 species (1,732 -> 2,521 illustrations).
  Alongside the birds it fills in the non-bird detections BirdNET-Go reports
  in that region: frogs, cicadas and crickets, bats, and the usual
  marsupials and introduced mammals. Silhouette masks and flight-direction
  headings rebuilt; cache-bust r16 -> r17.

### Docs
- README, AGENTS.md and the Bird Frame docs now spell out that a station's
  species list is finite and visible in advance (BirdNET-Go's Species page
  / CSV), so missing artwork is a one-time fix - generate the whole list
  once - rather than something to flag forever; plus a note on the model's
  non-bird labels (crickets, frogs, dog, engine) showing up as unillustrated
  names. Closes the "highlight missing images" half of #69 by explanation.

## v1.4.0 — 2026-08-27

### Added
- **Live detections.** The card now subscribes to BirdNET-Go's SSE stream
  (`/api/v2/detections/stream`, `live: true` by default) as a push signal:
  a new detection refreshes the card within seconds instead of on the next
  30s poll. Falls back silently on servers without the endpoint (or with
  Private Mode enabled); the polling safety net is unchanged. Bounded
  reconnects with backoff; the stream pauses while the tab is hidden.
- **Private Mode support.** New `api_token` option (card YAML, visual
  editor, and `AV_CONFIG.apiToken` on the standalone page) sends a Bearer
  token on every BirdNET-Go API call — including clip playback, which is
  fetched as a blob so the `<audio>` element can carry the auth. A 401
  without a token shows a clear "BirdNET-Go requires sign-in" hint instead
  of a silently empty card.
- **Native MQTT auto-discovery, first-class.** BirdNET-Go's own Home
  Assistant MQTT discovery sensors (Jan 2026) are picked up automatically,
  and a microphone whose sensors go `unavailable` is now surfaced with a
  quiet "{n} microphone(s) offline" note in the stats view (named when HA
  can format the entity name). README documents the one-toggle
  `mqtt_auto_config` zero-YAML setup for the alexbelgium add-on.
- **HA 2026.6 card-picker suggestions.** Selecting any BirdNET-Go sensor
  in the new dashboard card picker now suggests Bird Card with a live
  preview (`getEntitySuggestion`).

### Fixed
- **Hardened against 2026 BirdNET-Go API changes**: the false-positive
  report sends both the old and new review field names and surfaces the
  new CSRF 403 distinctly; detection `source` is accepted as string or
  object; audio requests honor `503 + Retry-After` while a clip is still
  being written.

## v1.3.0 — 2026-08-27

### Added
- **Feeder visits: blend a camera's sightings with the microphone's calls.**
  A feeder camera whose automation (e.g. LLM Vision) publishes each
  identified visitor as a BirdNET-style sensor trio (`*_scientific_name`,
  optionally `*_confidence` / `*_last_species`) can now be listed on the
  card as `visits_sensors` (visual editor: **Connection & data → Feeder
  visit sensors**; static page: `visitsSensors` in `config.js`). The card
  rebuilds those sensors' Home Assistant history with the same joiner as
  the MQTT data source and blends the counts in per species, windowed like
  everything else: the collage hover pill reads `12 calls · 3 visits
  today`, atlas cards gain a `visits` line, and the detail modal gains a
  `visits` stat. Visit sensors are excluded from microphone auto-discovery
  (a sighting is never double-counted as a call), visits match on
  scientific *or* common name, and species only ever *seen* don't join the
  collage. Implements #61.
- **The card speaks your language.** The UI chrome (headings, tooltips,
  stats, modal labels, empty states) is now translatable, and follows each
  user's Home Assistant profile language automatically — falling back to
  the browser language on the standalone page, and to English string-by-
  string for anything untranslated. Ships **12 languages**: English,
  Danish (tak, @felixdrud — the translation runtime, the Danish
  translation, and the coverage tooling are his work, #63), Dutch,
  Finnish, French, German, Italian, Norwegian (Bokmål), Polish,
  Portuguese, Spanish, and Swedish. Numbers, dates, and the wall clock
  format per locale; Wikipedia descriptions come from the matching
  language's wiki with English fallback; bird names stay BirdNET-Go's.
  Force a language with the card's `language:` option. Adding a language
  is one file — `npm run i18n:new`, then translate; coverage tooling and
  tests keep translations honest.
- **Black-billed Magpie** (*Pica hudsonia*) joins the illustrated library
  (866 species) — requested in #60 for a Calgary-area station. Cache-bust
  versions bumped `r15`→`r16`.

### Fixed
- **"First heard" no longer renders a raw timestamp.** BirdNET-Go's ISO
  `first_seen` values (e.g. `2026-07-09T04:47:17+02:00`) were split on a
  space that isn't there, producing an invalid date and bailing to the raw
  string. Full timestamps are now parsed whole. (#62, thanks @felixdrud)
- **The pose toggle flips on every click.** Clicking the already-selected
  pose now advances to the other available one instead of doing nothing.
  (#62, thanks @felixdrud)
- **Card CSS survived a build edge case**: HTML comments are stripped
  before script tags in the card build, so prose mentioning `<script>`
  can't eat the card's styles. (#63)
- **Feeder-visit sensors documented with `force_update: true`** — without
  it, Home Assistant's recorder collapses back-to-back sightings of the
  same species and repeat visits are silently lost.

## v1.2.7 — 2026-07-24

### Fixed
- **The detail modal no longer collapses to a strip of padding in Chrome and
  the Home Assistant companion app.** The `.modal-card` was capped with
  `max-height: calc(100vh - 48px)`, which the card build rewrites to
  `calc(100cqh - 48px)`. When Home Assistant lays the card out with an
  *indefinite* height (masonry / content-sized slots), Blink resolves the
  container-query height `100cqh` to `0`, so the cap became `calc(0 - 48px)` →
  clamped to `0` and the modal shrank to just its padding. Firefox and Safari
  resolved the unit against the rendered height, so they were unaffected. The
  cap is now `max-height: 100%` against the `inset:0` overlay (whose height is
  always definite), which equals the old value on a normal viewport but never
  collapses. Fixes #58.

### Added
- **64 Australian species.** Generated kachō-e illustrations (128 renders,
  both poses) for the missing species on a residential BirdNET-Go station's
  list (Melbourne, VIC), following the `AGENTS.md` pipeline end to end:
  pregen → cutout → masks → flight directions → card rebuild. The illustrated
  library grows from 862 to 926 species. `DIMS`/`MASKS` and the `DIRS` flight
  headings were regenerated for every new species, so they show in the **atlas**
  and are placed and banked correctly in the **collage** ring. Cache-bust
  versions bumped `r14`→`r15`.
- **Two intentional non-bird detections.** At the station owner's request, the
  BirdNET non-target false-positives Common Eastern Froglet (`Crinia
  signifera`) and Red Fox (`Vulpes vulpes`) are rendered in matching style, the
  fox with a lying/standing pose override (instead of perched/flight) in
  `species-notes.json`.

### Changed
- **Bird Frame add-on re-synced and versioned.** The add-on bundles its own copy
  of the renderer (`addons/birdframe/www/`); refreshed it from source via
  `sync-www.sh` so the Frame TV collage picks up the new masks + flight headings
  (it had lagged at `r14`), and bumped the add-on `config.yaml` to `1.2.6`.

### Fixed
- **Stale Gemini model id in the illustration pipeline.** `build_dirs.py` and
  `verify.py` hardcoded a Gemini model id that now 404s for newer API
  keys/projects, silently zeroing out flight-direction annotation for new
  species until caught. Bumped to a current model. (Dev tooling only — does not
  affect the shipped card.)

## v1.2.5 — 2026-06-30

### Fixed
- **The collage now shows the European species, not just two of them.** v1.2.4
  added 466 European (eBird region DE) birds as *illustrations* but never
  generated their collage *silhouette masks*, so the collage — which packs
  birds by their outline and skips any species without a mask — silently
  dropped every new bird. The atlas (illustration-only) showed them all, the
  collage showed only the handful that happened to be in the original North
  American mask set (e.g. the cosmopolitan Rock Pigeon). Regenerated
  `DIMS`/`MASKS` for all 801 species (1,602 masks, both poses) via
  `build_masks.py`, so the collage now places the full library. Cache-bust
  versions bumped (`r13`→`r14`). Fixes #52.

### Added
- **Flight headings for the new species.** Ran `build_dirs.py` over the 466
  European flight renders so the ring **flow** layout banks them along the
  circle instead of leaving them upright. The `DIRS` table now covers the whole
  library.

### Changed
- **Bird Frame add-on re-synced and versioned.** The add-on bundles its own
  copy of the renderer (`addons/birdframe/www/`); refreshed it from source via
  `sync-www.sh` so the Frame TV collage gets the European masks + headings too,
  and bumped the add-on `config.yaml` to `1.2.5` (it had lagged at `1.2.3`).
- **Pipeline docs.** Documented `build_dirs.py` and the "masks are required for
  the collage" gotcha in `README.md`, `AGENTS.md`, and
  `avian/scripts/README.md`.

## v1.2.4 — 2026-06-23

### Added
- **466 new European illustrations (eBird region DE).** The bird library grew
  from 335 to 801 species (670 → 1,602 illustrations), so stations outside
  North America — Germany and the rest of the region — get real artwork in the
  atlas instead of placeholders.

## v1.2.3 — 2026-06-17

### Changed
- **Size contrast can now go all the way to 0.** The lower bound on the
  `sizeContrast` control dropped from 0.2 to 0, so you can flatten the size
  difference between common and rare birds completely — at 0 every bird is
  drawn essentially the same size, regardless of how often it's heard. Wired
  through the card editor slider, `config.js`, and the Bird Frame add-on
  (`size_contrast` now accepts `0`–`0.8`). The default (0.5) is unchanged.

## v1.2.2 — 2026-06-14

### Fixed
- **Stats view now scrolls on phones / portrait displays.** The stacked
  single-column layout was a shrinking flex child, so it collapsed to the
  viewport and clipped the heatmap instead of scrolling. It now takes its
  natural height and the view scrolls; the heatmap is full-height there too,
  so it's one clean scroll rather than a nested one.

## v1.2.1 — 2026-06-14

### Added
- **Bird spacing control.** A `collageSpacing` slider (0–1, default 0 = tightest) tunes
  the gap between birds for any collage shape — lower packs them closer and a
  touch bigger, higher gives more breathing room. They never overlap regardless
  (the packer reserves each bird's footprint). Card editor, `config.js`
  (+ `?spacing=` URL override), and the Bird Frame add-on.
- **Ring "flow" — a wheeling flock.** In ring mode, every in-flight bird banks
  along the circle's tangent (nose around the ring, belly toward the centre),
  so the flock reads as one murmuration turning around the open middle - far-side
  birds roll fully over. Spin `cw` (default) / `ccw` / `off`, plus a
  `collageFlowStrength` 0–1 (1 = full wheel). Driven by a per-illustration
  heading table generated by `avian/scripts/build_dirs.py` (Gemini beak/tail
  vision, two passes cross-checked) and baked into `masks.js`; birds without a
  confident heading stay upright. Wired into the card editor, `config.js`
  (+ `?flow=` / `?strength=` URL overrides), and the Bird Frame app. Ring mode
  now forces the flight pose so the wheel reads coherently.
- **Flow never overlaps.** The packer reserves each bird's *rotated* silhouette
  (not its upright one), so banked birds keep a clean gap and never touch - at
  any density. Busy plates also pack a little closer (bigger area budget +
  smaller gap as the flock grows), kept just shy of contact.
- **Ring collage layout.** A second collage *shape* alongside the default
  cluster: the flock scatters across the whole frame around an open centre —
  the look of the original AvianVisitors poster. Card editor **Collage shape**
  dropdown + **Ring centre size** slider; static-page `config.js`
  `collageShape` / `collageHole`, with `?ring` / `?hole=` URL overrides; and a
  matching option on the Bird Frame app. Cluster stays the default, unchanged.
- **Bird Frame app — push the collage to a Samsung Frame TV.** An optional Home
  Assistant app renders the collage headlessly on an interval and uploads it to
  a Frame's Art Mode, replacing the previous image each time (no duplicate
  buildup). Auto-discovers BirdNET-Go and the TV's IP; carries its own
  appearance options (theme, time window, fill, shape, clock/weather, caption,
  interval) and a sidebar panel with a live preview + "render &amp; push now".
- **Custom paper background — colour per theme + texture.** With
  `background: paper`, set `paper_color` (light mode) and `paper_color_dark`
  (dark mode) to any hex, and `paper_texture` (0–0.2) for a faint grayscale
  grain, so the collage can read like a print on coloured washi rather than a
  flat ground. Card editor fields + static-page `config.js` (`paperColor`,
  `paperColorDark`, `paperTexture`). All opt-in — blank colour / 0 texture keeps
  each theme's default ground. (Ported back from the Bird Frame TV app.)

### Changed
- **The collage fills more of the screen, and now _grows_ with bird
  count.** The packing budget was raised and its curve flipped — a busy
  plate claims a bit more area than a quiet one (the opposite of before).
  The per-viewport width cap (`max-width` on the collage) was removed too,
  so wide laptops and monitors use the full screen.
- **`collage_scale` → `collage_fill`** (card slider + static-page
  `config.js` `collageFill`): a 0.1–1.0 control, default **0.5** (≈ half
  the screen; 1.0 ≈ edge-to-edge), replacing the old 0.5–3 multiplier.
  Birds still always shrink to fit, so higher values are safe.
- **Tamed how much the most-heard birds dominate.** The count→area
  exponent dropped from a fixed 0.65 to a tunable default of **0.5**, so
  the top species are still the biggest but no longer dwarf the rest — and
  the freed space spreads to the smaller birds, so the flock reads fuller.
  New **`size_contrast`** control (card slider 0.2–0.8 + `config.js`
  `sizeContrast`).
- **Recording-boost ceiling raised** from +24 dB to **+48 dB**
  (`audio_boost`) for quiet microphones.
- **Card editor: a "Ring collage" section.** The ring-specific settings (shape,
  centre size, flow direction + strength) now live in their own collapsible
  group, separate from the general collage controls.

### Fixed
- **Ring flow direction was inverted** — "clockwise" wheeled counter-clockwise
  and vice versa. Corrected so each matches its label.

### Added
- **2K artwork + higher-res pipeline.** `pregen.py` gains
  `--model` / `--image-size` / `--aspect-ratio`; the House Sparrow (the
  most common detection) was re-rendered with Gemini 3 Pro Image at 2K.

## v1.1.0 — 2026-06-13

### Added
- **Reference calls** (optional): with a free [Xeno-Canto](https://xeno-canto.org/account)
  API key (`xeno_canto_key`), each bird's detail card gains a **reference
  call** button — a clean example call/song for the species, to A/B
  against the recordings your own station captured. Credited to the
  recordist per Xeno-Canto's license; falls through to another recording
  if one won't play, retries on rate-limit, and remembers the recording
  that worked per species so repeat presses are instant.
- **Configurable tap** (`tap_action`): a tap opens the details **and
  plays the reference call** by default (`both`); or `info` for
  details-only (the classic behavior), or `call` for sound only.
  Reference-call modes fall back to details when no key is set.
- **+86 region species** (172 kachō-e illustrations) — Eastern-US
  warblers, vireos, flycatchers, shorebirds, rails, terns and more —
  generated through the `avian/scripts` pipeline, lifting the bundled
  library to 335 species.
- **`AGENTS.md`** — a step-by-step guide an AI coding agent can follow to
  generate kachō-e illustrations for the species at *your* location
  (download the BirdNET-Go list → render → cut out → masks → card), so
  anyone can fill their own regional gaps repeatably.

### Changed
- **Stats & Atlas** drop the page title, and the stats heatmap now uses
  nearly the full height before it scrolls - many more species rows show
  at once.
- **Card editor reorganized** into three sections. **Dashboard** (open by
  default) holds title, background, font, then a view/time-window +
  switcher 2×2, a clock/weather 2×2, idle-cursor, and collage scale
  (which now defaults to **1**). **Birds & audio** is ordered tap action →
  Xeno-Canto key → sit confidence → volume boost (now a **slider**) →
  artwork. **Connection & data** is data source → BirdNET-Go URL →
  history/refresh. Optional fields carry "blank = default" hints.
- **Stats side panel**: detection counts sit in a single aligned column
  at the panel's right edge (lined up with the group subtitles), with the
  names kept tight on the left - no longer stretched far from the names.
- **Dark mode is now neutral** — removed the blue tint from the page,
  the view switcher, and the stats heatmap (charcoal greys, no saturation).
- The card **always follows Home Assistant's light/dark theme** — the
  manual theme toggle is gone.
- Dropped the **fixed-height** option; the card tracks HA's own card
  sizing. Background and font moved out to the top of the card editor.
- The collage shows a **blank panel** when no birds are in the window,
  instead of a "No birds heard outside" message.
- **Stats view** zoomed larger and easier to read: bigger heatmap cells,
  numbers, and species names, a wider species-name column (fewer names
  truncate), and a tighter, much narrower right-hand panel (counts sit
  right beside their labels). Stays centred in the view.

### Fixed
- Reference calls: a remembered recording that later goes unplayable no
  longer wedges playback - it falls through (and times out if it just
  hangs) to other recordings, the candidate pool is wider (15), and a
  fresh working pick is re-saved. Fixes high-volume species (e.g. House
  Sparrow) breaking after a previously-good recording went bad.
- `build_masks.py` silently skipped rewriting `masks.js` (its patch regex
  assumed a two-space indent the file no longer uses); it now tolerates
  and preserves any indentation.

## v1.0.1 — 2026-06-11

- Reliability of the "not it?" false-positive flag on every access path
  (http LAN, HTTPS/Nabu Casa): ingress session cookies, WebSocket
  supervisor fallback with known-slug probe, and the ingress base
  normalized to the token mount (fixes 405s; also restores full-API
  remote routing with audio).
- HACS validation workflow (green), My-link install badge, newcomer-first
  README with pictures-first troubleshooting, issue forms.

## v1.0.0 — 2026-06-11

First public release of **Bird Card** (`custom:habird-card`), a live bird
collage card for Home Assistant fed by BirdNET-Go.

### The card
- Silhouette-mask collage: every species heard in the configured window,
  nested by actual bird outlines with no overlaps, sized by call count,
  smooth reconciled updates (arrivals bloom in, departures fade out,
  changes glide — no flashing rebuilds).
- Sitting-or-flying poses by detection confidence (`sit_confidence`,
  default 0.90; 0 = always perched, 1.01 = always flying).
- Stats view (detection timeline + by-period / top species / first
  detections) and Atlas view (field-guide grid with audio playback and
  client-rendered spectrograms), each usable as a standalone card
  (`view`, `view_selector`).
- Detail popups in place over any view: recordings with scrubbable
  spectrograms, Wikipedia description, genus/rarity, and a "not it?"
  flag that writes a false-positive review back to BirdNET-Go.
- Optional clock + weather (from your HA weather integration; BirdNET-Go
  weather as fallback) living in a collage corner — birds pack around
  them, and around a custom title, like they pack around each other.
- Audio boost (default +24 dB through a compressor) for quiet clips.

### Data
- BirdNET-Go REST API v2 as the primary source; automatic fallback to
  the recorder history of BirdNET-Go's MQTT sensors when the API is
  unreachable; MQTT sensor updates push refreshes within ~1 second.
- HTTPS pages (Nabu Casa) route the full API — audio included — through
  HA ingress automatically.

### Looks
- Transparent background, HA system font, and HA light/dark by default —
  all reversible per card (`background: paper`, `font: serif`,
  `theme`). Layout responds to the card's own box via container queries.
- Artwork lazy-loads per species from this repo's CDN; `image_base`
  points at a local copy for offline installs; the generation pipeline
  (`avian/scripts/`) renders style-matched art for any region — including
  exactly your station's life list via `pregen.py --from-birdnet`.

### Heritage
Artwork, generation pipeline, and the silhouette-packing layout adapted
from [AvianVisitors](https://github.com/Twarner491/AvianVisitors) by
Teddy Warner under CC-BY-NC-SA-4.0.
