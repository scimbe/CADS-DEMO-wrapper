# CADS Demo Wrapper

Dependency-free Node server presenting the CADS marketplace demos as a visitable gallery
(bunsenbrenner.org style). Serves the index at `/`, each demo at `/d/<slug>`, and each demo's
outputs at `/d/<slug>/out/...`.

## Run
```
cp .env.template .env   # fill LITELLM_* (shared proxy) on the host
node server.mjs         # listens on 127.0.0.1:8790
```

## Test
```
node --test test/    # dependency-free (node:test); boots the server without LLM credentials
```
Layout: `server.mjs` (routes, demo pages, run client), `lib/` (page chrome + CSS, index page,
search blob, DE/EN dictionary), `demos.json` (per-demo copy: `title`/`blurb`/`tech`/`category`,
each with an `_en` variant).

## Eigene Angaben (signed prompt templates)
Demos with a template (`templates/<slug>.json`: newsletter, diagram, podcast) show a form on `/d/<slug>`.
The browser verifies the signature with the vendored wasm (`static/vendor/manifest-core-wasm/`,
rebuild with `bin/vendor-wasm.sh <CADS-agent-marketplace checkout>`), renders a preview, and
`POST /api/start` takes **values only**: the server re-verifies and renders itself, then hands the
prompt to the pipeline (`TEMPLATES_DIR` overrides the template directory).
Re-sign templates with `node bin/sign-templates.mjs` (key outside the repo, see the header of that
script; `--init-key` creates a demo key, `--verify` needs none). Trusted publishers:
`templates/publishers.json`. CI: `.github/workflows/ci.yml`.


## Signierte Herkunft der Bundles

Vor jeder Installation prüft `installActivate` (server.mjs, Logik in `lib/manifest-trust.mjs`) mit dem
vendorten wasm die ed25519-Signatur des Manifests gegen `manifests/publishers.json`. Der Schlüssel im
Manifest entscheidet nichts: nur diese Datei legt fest, wem die Galerie vertraut. Ein ungültiges,
unsigniertes, abgelaufenes, fremd signiertes oder fremdes Manifest bricht die Installation ab.

Das lokale Manifest ist die Festlegung, seine `manifest_id` wählt den Registry-Eintrag
(`REGISTRY_URL`, Standard `https://registry.bunsenbrenner.org`). Weicht die Antwort der Registry ab,
wird abgelehnt. Ist die Registry nicht erreichbar oder kennt das Manifest noch nicht, gilt die lokale
signierte Kopie, und das Protokoll sagt das.

Ein neu gebautes Bundle macht die Signatur ungültig, `test/manifest-trust.test.mjs` schlägt dann fehl:

```bash
node bin/sign-manifests.mjs --only <slug> --version <neu>   # Schlüssel liegt außerhalb des Repos
node bin/sign-manifests.mjs --verify
REGISTRY_WRITE_TOKEN=... node bin/publish-manifests.mjs <slug>   # Veröffentlichen, Betreiberschritt
```

## Login-Pflicht (bunsenbrenner-Konto)

Ansehen (Galerie, `/d/<slug>`, Status, Vorlagen-Metadaten) ist frei. Alles unter `/api/` ausser
`/api/status` und `/api/template/<slug>` fuehrt etwas aus und verlangt ein bunsenbrenner-Login
(Default-Deny, also auch kuenftige Routen wie `/api/podcast`). Ohne Login: `401` JSON
`{error:"login-required", login_url}`; die Seiten zeigen eine Leiste "Mit bunsenbrenner-Konto anmelden"
(Rueckkehr auf dieselbe Seite). Gate nicht erreichbar: `503` (fail closed). Mehr als
`DEMO_RUNS_PER_HOUR` (Default 20) Laeufe pro Konto und Stunde: `429`.

**Mechanismus.** Die Browser Plane ist payload-blind: Edge und Agent setzen oder entfernen `X-Gate-Email`
nicht, ein solcher Header ist daher nicht vertrauenswuerdig. `lib/auth.mjs` fragt deshalb selbst
`GET https://bunsenbrenner.org/gate/check` (control-plane `gate.rs`) und reicht nur das Cookie
`ct_gate_session` (Domain `.bunsenbrenner.org`, vom Browser mitgeschickt) plus ein festes
`X-Forwarded-Host` aus der Konfiguration weiter. Die Identitaet kommt aus der Antwort des Gates, nie aus
Request-Headern des Clients. Akzeptiert wird nur `200` + E-Mail mit `@`; leere E-Mail (Host ohne
`require_login`) und `share:<id>` (Share-Link) zaehlen nicht als Konto. Ergebnis 60 s gecacht (negativ 5 s):
Entzug wirkt nach spaetestens 60 s. Logs enthalten nur einen HMAC-Pseudonym-Praefix (12 Hex), keine E-Mail.

**Operator-Schritte (Deploy, nichts davon ist im Repo vorkonfiguriert).**
1. Portal (bunsenbrenner.org, Konto, dem der Tunnel `demos-34a13a96.bunsenbrenner.org` gehoert), Karte des
   Tunnels: **Require login** einschalten UND **Allow any signed-in account** einschalten. Das blockiert den
   Host nicht (der Edge erzwingt nichts; nur `/gate/check` und `/gate/start` lesen das Flag), es macht
   `/gate/start` fuer den Host erst verfuegbar. Ohne "Allow any" gilt die E-Mail-Zugriffsliste.
2. Auf ssh-united.becke.biz in der Umgebung des Containers (127.0.0.1:8794) setzen:
   `DEMO_AUTH_MODE=gate`, `DEMO_GATE_HOST=demos-34a13a96.bunsenbrenner.org`; optional
   `DEMO_GATE_CHECK_URL` (Default `https://bunsenbrenner.org/gate/check`), `DEMO_RUNS_PER_HOUR`,
   `DEMO_AUTH_LOG_SALT` (stabile Log-Pseudonyme ueber Neustarts). Der Container braucht ausgehend HTTPS
   zu bunsenbrenner.org. Container neu starten.
3. Pruefen: `curl -i -X POST https://demos-34a13a96.bunsenbrenner.org/api/start` gibt `401` mit
   `login_url`; `curl -i -H 'X-Gate-Email: a@b.c' ...` ebenfalls `401`; `GET /` gibt `200`.
   Im Browser anmelden und eine Demo starten.
Ohne `DEMO_AUTH_MODE=gate` (Default `off`) bleibt das Verhalten unveraendert (offen). Pfadregeln sind
mit dem Gate-Mechanismus allein nicht moeglich (er gilt je Hostname); sie werden hier im Origin umgesetzt.

### App-Anmeldung (iOS/Android, OIDC + PKCE)

Die App-Huellen von My Daily Idea melden sich per Authorization Code + PKCE (S256) im System-Browser am Realm
`ct-demo` an (oeffentlicher Client `cads-mobile`) und rufen `/api/duell/*` und `/auth/me` **nativ** mit
`Authorization: Bearer <Access-Token>` auf; das Token erreicht nie JavaScript. `lib/auth.mjs` `identify()` bleibt die
eine Stelle, die aus einer Anfrage ein Konto macht: Gate-Cookie ODER Bearer ergeben dieselbe E-Mail-Identitaet, alle
Regeln (Toepfe, 16+, Moderation, Limits) bleiben serverseitig und unveraendert. Traegt eine Anfrage einen
`Authorization`-Header, entscheidet er allein (ungueltig = nicht angemeldet, kein Rueckfall aufs Cookie).

Pruefung (`lib/oidc.mjs`, fail closed): JWS hoechstens 8 KiB, `alg` nur RS256/ES256 und passend zum Schluessel, `kid`
Pflicht, Schluessel nur aus dem JWKS des Issuers (kein `jku`/`jwk`/`x5u`, kein `crit`); `iss` exakt, `aud` enthaelt
`DEMO_OIDC_AUDIENCE`, `azp` in `DEMO_OIDC_CLIENT_IDS`, `typ` = `Bearer` (Pflicht), `sub` Pflicht, kein `cnf` (gebundene
Tokens werden hier nicht angenommen), `exp` und `iat` Pflicht mit `exp - iat` hoechstens 15 min, `nbf` beachtet (je 5 s
Toleranz, `DEMO_OIDC_SKEW_S`), `email` mit `@` und `email_verified: true`. **Subjekt-Bindung:** das erste `(iss, sub)`
je E-Mail-Adresse wird gespeichert (`DEMO_OIDC_BINDING_FILE`, Schluessel und Werte als HMAC mit
`DEMO_OIDC_BINDING_SALT`, nichts im Klartext); ein spaeteres Token mit derselben Adresse, aber anderem Subjekt wird
abgewiesen (`reason: subject-changed`) – eine bei einem Identity-Provider neu vergebene Adresse uebernimmt kein Konto.
**Auch das Gate-Cookie bindet (Security-Review M3):** Liefert das Gate in seiner Antwort `X-Gate-Sub` (das OIDC-Subjekt der
Anmeldung; gelesen aus der Antwort des Gates wie `X-Gate-Email`, nie vom Client), bindet der Cookie-Weg beim ersten Sehen genauso
und weist ein anderes Subjekt ab. Ohne `X-Gate-Sub` (das Gate sendet es heute nicht) wird die Adresse nur als „aus dem Web
bekannt“ markiert; ein App-Token bindet eine solche Adresse nie als erstes (`reason: link-pending`), sie wird gebunden, sobald
das Gate das Subjekt liefert. Eine Adresse, die nie im Web war, bindet mit ihrem ersten Token wie bisher. Aussteller des
Gate-Subjekts: `DEMO_GATE_OIDC_ISSUER` (Standard `DEMO_OIDC_ISSUER`, das Gate meldet am selben Realm an). Voraussetzung fuer
App-Anmeldung bestehender Web-Konten: CADS-Tunnel `gate_check` sendet `X-Gate-Sub` (scimbe/CADS-Tunnel#900; auf jeder `200`, leer fuer
Sitzungen ohne Subjekt, Share-Links und Dienstkonten – leer heisst wie fehlend: nur markieren, nie binden).
Wird ein Konto in Keycloak bewusst neu angelegt, den Eintrag entfernen: Schluessel =
`node -e "import('./lib/oidc.mjs').then(m=>console.log(m.createSubjectBinding({file:process.argv[1],salt:process.env.DEMO_OIDC_BINDING_SALT}).key(process.argv[2])))" <datei> <adresse>`.
JWKS: 10 min Cache, Antwort hoechstens 64 KiB (beim Lesen begrenzt), neuer `kid` loest hoechstens alle 30 s einen
Abruf aus (Rotation, kein Verstaerker fuer zufaellige kids), gleichzeitige Anfragen warten auf einen laufenden Abruf;
Keycloak nicht erreichbar und keine Schluessel: `503`; Schluessel aelter als 2 h gelten nicht mehr. Abweisungen werden nur mit Grund geloggt (hoechstens einmal pro Minute und Grund), nie mit Token
oder E-Mail. CORS: keine Aenderung; die App ruft nativ (ohne `Origin`), und `Authorization` ist fuer Browser-Seiten
fremder Herkunft nicht freigegeben (kein `Access-Control-Allow-Headers: Authorization`).

**Betrieb (Achtung):** Ist die App-Anmeldung an, entscheidet ein `Authorization`-Header allein. Setzt etwas vor dem
Wrapper (Proxy, Monitoring) einen eigenen `Authorization`-Header (Basic oder Bearer), wird ein Browser mit gueltigem
Gate-Cookie als nicht angemeldet behandelt. Der Pfad Edge → Agent → Wrapper setzt heute keinen solchen Header; bei
Aenderungen dort pruefen.

Konfiguration (alle drei oder keine; nur mit `DEMO_AUTH_MODE=gate`, dazu `DEMO_OIDC_BINDING_FILE` und
`DEMO_OIDC_BINDING_SALT` (mindestens 16 Zeichen, geheim, stabil); sonst startet der Server nicht):
`DEMO_OIDC_ISSUER=https://auth.bunsenbrenner.org/realms/ct-demo`, `DEMO_OIDC_AUDIENCE=mydailyidea-api`,
`DEMO_OIDC_CLIENT_IDS=cads-mobile`; optional `DEMO_OIDC_JWKS_URL` (Default `<issuer>/protocol/openid-connect/certs`).
`/auth/me` meldet zusaetzlich `app_login: true|false`. Keycloak-Schritte (Audience-Mapper, DPoP-Bindung der
Refresh-Tokens) und Rueckweg: Runbook `mdi-greenfield/docs/greenfield/07-protokoll/2026-11-11-oidc-apps.md`.
Tests: `test/oidc.test.mjs` (lokal erzeugte Schluessel, falsches JWKS, kein Netz).

## Behind demos.bunsenbrenner.org (CADS-Tunnel, Browser Plane)
Onboard a ct-agent with `CT_AGENT_ORIGIN=127.0.0.1:8790` (plain TCP proxy) — see the deploy
notes. No `CT_AGENT_SERVICE_HANDLER` needed (that is the channel path, not plain onboard/serve).

## Nach einem Deploy pruefen (Staging L4, L8)

`node bin/deploy-check.mjs <basis-url> [--deadline 30] [--no-auth]` prueft `/duell`, `/api/status` und `/auth/me` mit einem
erfundenen Sitzungscookie. Letzteres laeuft durch die ganze Login-Pruefung (DNS des Gates, TLS, Antwort des Gates) ohne
Konto: `200 {authenticated:false}` heisst bereit, `503` heisst nicht bereit. Fertig ist ein Deploy erst, wenn alle drei
bestehen (Exit 0), nicht schon, wenn `/duell` antwortet.

Kompression (`lib/compress.mjs`): hoechstens `COMPRESS_PARALLEL` (Standard 1) zlib-Auftraege gleichzeitig im ganzen Prozess,
Anfragen vor dem Vorwaermen. Vorher belegte das Vorwaermen aller Teile beim Start den libuv-Threadpool: der DNS-Lookup der
Login-Pruefung lief in sein 3-s-Timeout (rund 15 s lang `503` nach jedem Start auf Staging), und `process.exit` wartete auf
alle laufenden Auftraege (`docker stop` bis zu seinem 10-s-Kill). Gemessen im Container mit 2 CPUs und 85 Teilen:
`docker stop` waehrend des Vorwaermens 3,9 s → 0,2 s, alle drei Pruefungen bereit nach 4,3 s → 0,7 s. Der SIGTERM-Handler
war nie das Problem (Node als PID 1 mit und ohne `--init`: 0,4 s im Leerlauf).

## Route planen (travel)
`/d/travel` ruft die Route-Bridge (signiertes Bundle `manifests/travel`, Dauerdienst auf dem Service-Host)
serverseitig ueber ihre oeffentliche Tunnel-URL auf (`bridgeUrl` in `demos.json`, ueberschreibbar mit
`TRAVEL_BRIDGE_URL`; Timeout `TRAVEL_TIMEOUT_MS`, Default 60000). Hoechstens eine Anfrage pro Sekunde und
Prozess (Nominatim-Limit der Bridge). Ausfuehren laeuft ueber `/api/start` und ist damit wie alle Laeufe
login-pflichtig (`DEMO_AUTH_MODE=gate`). Code: `lib/route.mjs`, Tests: `test/route.test.mjs` (Bridge-Mock).

## Duell (Jugend-App)
Code: `lib/duell.mjs`, Tests: `test/duell.test.mjs`. Alle drei Routen sind oeffentlich (vor dem Login-Gate, eigene Grenzen).
- `POST /api/duell/config` `{prompt (<=140 Zeichen), lang, device?, key?, proof?, queue?}` -> `{params:{gravity,flapPower,pipeGap,pipeSpeed}, theme, title, emoji, seal}`,
  mit `device` zusaetzlich `{cost, receipt?, meter}` (zaehlt im Topf wie eine KI-Aktion, Cache-Treffer 0).
  Bereiche wie im Flappy-Studio (900-2600, 280-620, 90-200, 90-260), Themes `day|night|sunset|retro|candy`.
  Wortfilter de/en vor und nach dem Modell, Antwort-Cache, Limit je gehashter IP (nur Free), Tagesgrenze, Warteschlange;
  bei Grenze `429`, bei Ausfall `503` (sofort), bei Filtertreffer `422`. Modell: `LITELLM_*` wie die uebrige Galerie, Denken aus.
- Warteschlange (`lib/duell-queue.mjs`): Business vor Pro vor Free (mit Alterung, niemand wartet ewig), hoechstens `DUELL_LLM_PARALLEL`
  Modellaufrufe zugleich. Eine Anfrage wartet bis `DUELL_QUEUE_HOLD_MS` auf ihren Platz; dann `429 {error:"busy", position, etaS}`,
  oder mit `queue:"ticket"` `202 {queued, ticket, position, etaS}` und `POST /api/duell/queue {ticket}` bis zur Antwort.
  Volle Schlange `429 queue-full` (ein hoeher eingestufter Neuzugang verdraengt den am niedrigsten eingestuften wartenden Auftrag, das kann auch Pro sein),
  zu lange gewartet `429 queue-timeout`, zweite Anfrage derselben Person `409 pending` (bei Pro und Business: desselben Geraets).
  Ein fertiges, aber nie abgeholtes Ticket wird beim Verfall abgebucht, ein nie gestartetes kostet nichts.
- `GET /duell` liefert `apps/duell-web/dist/index.html` (Platzhalter bis zum Marketplace-PR; Pfad per `DUELL_WEB_FILE`).
- `GET /duell/parts/<name>.<hash>.js` liefert die Teildateien daneben (`dist/parts/`, selten genutzter Code, den die Seite nachlaedt); beim Ausrollen den ganzen Ordner `dist/` kopieren, nicht nur `index.html`.
- `GET /duell/business/` (auch ohne Schrägstrich) liefert Daily Business, den Business-Build derselben App (`node scripts/build.js --flavor business` -> `dist/business/index.html`), `GET /duell/business/parts/<name>.<hash>.js` seine eigenen Teile aus `dist/business/parts/`. Gleiche Kompression, ETag und Cache-Regeln wie `/duell`; fehlt der Build, antwortet die Route `404 duell: no business build`. Beim Ausrollen `dist/business/` mit `parts/` kopieren.
- `GET /.well-known/assetlinks.json` fuer `org.bunsenbrenner.cads` (wirkt nur auf dem Host des App-Links, siehe unten).

| ENV | Default | Bedeutung |
|-----|---------|-----------|
| `DUELL_IP_PER_HOUR` | 12 | Modellaufrufe je gehashter IP und Stunde |
| `DUELL_DAILY_MAX` | 400 | Modellaufrufe pro UTC-Tag insgesamt |
| `DUELL_CACHE_TTL_S` / `DUELL_CACHE_MAX` | 86400 / 500 | Antwort-Cache |
| `DUELL_LLM_TIMEOUT_MS` | 20000 | Zeitlimit des Modellaufrufs |
| `DUELL_LLM_PARALLEL` | 1 | Modellaufrufe zugleich (gemessen: das Modell buendelt nicht, mehr erhoeht nur die Latenz) |
| `DUELL_QUEUE_MAX` / `DUELL_QUEUE_WAIT_MS` | 30 / 45000 | Laenge der Warteschlange / laengste Wartezeit darin |
| `DUELL_QUEUE_HOLD_MS` | 8000 | so lange haelt der Server eine Anfrage offen, bevor `429 busy` bzw. `202` mit Ticket kommt |
| `DUELL_QUEUE_AGING_MS` | 10000 | Alterung: wer so lange wartet, steigt eine Stufe |
| `DUELL_QUEUE_ABANDON_MS` / `DUELL_QUEUE_TICKET_TTL_S` | 15000 / 60 | wartendes Ticket ohne Abfrage verfaellt (kostet nichts) / fertige Antwort wird so lange aufgehoben (danach abgebucht) |
| `DUELL_CONFIG_ANON` | 1 | `0`: Spiel-Konfiguration nur noch mit `device` (sobald alle Apps es senden) |
| `DUELL_SEAL_SECRET` | zufaellig je Start | Schluessel des KI-Siegels; ohne festen Wert sind Siegel nur bis zum Neustart pruefbar |
| `DUELL_IP_HEADER` | leer | Header mit der Client-IP (z. B. `x-forwarded-for`). Leer = Socket-Adresse; ist die privat (Proxy/Tunnel), ist das IP-Limit aus, es bleiben Cache, Tagesgrenze und ein Aufruf zugleich |
| `DUELL_IP_SALT` | zufaellig je Start | Salz fuer den IP-Hash |
| `DUELL_CORS_ORIGINS` | `https://appassets.androidplatform.net` | erlaubte Herkunft (kommagetrennt); andere Browser-Herkuenfte bekommen `403` |
| `DUELL_WEB_FILE` | `apps/duell-web/dist/index.html` | Spieldatei fuer `/duell` |
| `COMPRESS_PARALLEL` | 1 | zlib-Auftraege gleichzeitig (Brotli/gzip aller Dateien aus dem Speicher); hoeher nur mit groesserem `UV_THREADPOOL_SIZE` |
| `DUELL_BIZ_FILE` | `business/index.html` neben `DUELL_WEB_FILE` | Seite fuer `/duell/business/` |
| `DUELL_ASSETLINKS_SHA256` / `DUELL_ANDROID_PACKAGE` | Release-Fingerabdruck / `org.bunsenbrenner.cads` | Inhalt der assetlinks.json |

### Kurzlinks (`lib/shortlink.mjs`, Tests: `test/shortlink.test.mjs`)
- `POST /api/s` `{f, k, n, l}` -> `201 {id, url, token, exp}`; `f` ist das Fragment (`c=...` oder `i=...`, hoechstens 2 KB) und bleibt fuer den Server undurchsichtig. `p=` (enthaelt einen geheimen Schluessel) wird abgelehnt.
- Links der neuen App (apps/mdi, `lib/link-v2.mjs`, Tests: `test/link-v2.test.mjs`): `f` = `v2.card.<b64>` oder `v2.challenge.<b64>` ohne `#`, hoechstens 3999 Zeichen (die App: 4000 mit `#`). Geprueft wird vor dem Speichern mit dem Decoder der App (`app/link.js` aus `lib/vendor/mdi`: Groesse, Zeichensatz, UTF-8, JSON, Tiefe <= 8, Huelle wie `link.schema.json`); der Server ergaenzt nur: nur `card`/`challenge`, Grenze ohne `#`, kanonisches base64url; sonst `400 {error: "bad-fragment", reason}` (`praefix`, `typ`, `base64`, `utf8`, `json`, `schema`) bzw. `413`. `v2.live` (Einmal-Token) und `v2.ghost` werden nie gespeichert. `/s/<id>` oeffnet `SHORT_V2_PATH` (Standard `/duell`, nur ein Pfad auf diesem Host, sonst startet der Dienst nicht) `#` Fragment. Eine freie Karte im v2-Link bekommt den Kurzlink nur bei `ok` des Decks. Was eine freie Karte ist, entscheidet der Code der App selbst: `card.toFree(p)` der Karte des Links und `gateChecksOf`/`gateView` aus `lib/vendor/mdi` (Siegel mit Inhalts-Hash, Remix per id): `frei` sowie jede Karte, deren Manifest die Siegel-Parameter `ki`/`fr` hat (seit apps/mdi #255 auch die `zug-*`-Karten fuer Quiz und Faehigkeit der freien Karte).
- `lib/vendor/mdi` (Tests: `test/vendor-mdi.test.mjs`): die reinen Konvertierungsmodule der App, kopiert mit `node bin/vendor-mdi.mjs <checkout>/apps/mdi/src [--track <branch>]` (alle Karten mit `toFree`, `features/frei/doc.js` und `app/link.js` samt allem, was sie importieren). `PROVENANCE.json` haelt Commit, Branch, sha256 je Datei und einen Bundle-Hash; nie von Hand aendern. Der CI-Job `vendor-drift` vergleicht die Kopie mit apps/mdi auf dem Branch aus `PROVENANCE.json` und schlaegt bei Abweichung fehl.
- `GET /s/<id>` kleine Seite mit Open-Graph-Tags, Skript fuehrt nach `/duell#<f>`; abgelaufen oder geloescht `410`, unbekannt `404`, jeweils mit freundlicher Seite. Vorschau enthaelt nie Nutzertext, Bilder fest in `static/share/`.
- Wer anlegen darf (Security-Review M2): ein angemeldetes Konto (Gate-Cookie oder App-Token) oder ein Geraet mit `device` (32 Hex, dieselbe Kennung wie bei KI-Aktionen) und seinem Arbeitsnachweis `proof` (`lib/duell-pots.mjs deviceProofOk`, einmal je Geraet gefunden). Sonst `400 device-required`, falscher Nachweis `403 proof`, zu viel `429 owner-limit` / `new-limit`. Ein Anteil von Tagesmenge und Speicher bleibt fuer Konten reserviert. Live gibt es keine Client-IP (der Tunnel reicht TLS durch, kein Hop davor kann `X-Forwarded-For` vertrauenswuerdig setzen): `DUELL_IP_HEADER` bleibt dort leer.
- `GET /api/s/<id>` -> `{f, exp}` fuer die App-Huellen; `DELETE /api/s/<id>` mit `Authorization: Bearer <token>`.
- Daten: `SHORT_DATA_DIR/links.jsonl`, muss ein Volume sein. Ohne die Variable antwortet `POST /api/s` mit `503` und die App bleibt beim langen Link. Sicherung: `docker run --rm -v demos-shortlinks:/d:ro -v "$PWD":/b alpine tar czf /b/shortlinks.tgz -C /d .`

| Variable | Default | Bedeutung |
|---|---|---|
| `SHORT_DATA_DIR` | leer (aus) | Verzeichnis im Volume |
| `SHORT_TTL_DAYS` | 90 | Lebensdauer |
| `SHORT_IP_PER_HOUR` / `SHORT_DAILY_MAX` | 20 / 2000 | neue Links je gehashter IP und Stunde / pro UTC-Tag |
| `SHORT_MISS_PER_HOUR` | 60 | unbekannte IDs je gehashter IP und Stunde, danach `429` (braucht `DUELL_IP_HEADER`, sonst ist die IP unbekannt) |
| `SHORT_MAX_LIVE` | 100000 | Obergrenze gespeicherter Eintraege |
| `SHORT_ACCOUNT_PER_HOUR` / `SHORT_ACCOUNT_PER_DAY` | 30 / 200 | Kurzlinks je Konto |
| `SHORT_DEVICE_PER_HOUR` / `SHORT_DEVICE_PER_DAY` | 5 / 20 | Kurzlinks je Geraet ohne Konto |
| `SHORT_NEW_DEVICES_PER_HOUR` | 60 | Geraete, die einen Tag lang nicht da waren, je Stunde |
| `SHORT_ACCOUNT_RESERVE_PCT` | 50 | Anteil von `SHORT_DAILY_MAX` und `SHORT_MAX_LIVE`, der fuer Konten frei bleibt |
| `SHORT_PROOF_BITS` | 16 | Arbeitsnachweis eines Geraets (0 = aus) |
| `SHORT_V2_PATH` | `/duell` | Pfad der neuen App fuer v2-Links (nur Pfad, kein Host) |
| `SHORT_BASE` / `SHORT_PUBLIC_BASE` | `https://bunsenbrenner.org` / Galerie-Host | sichtbarer Link / Host fuer Bilder und `og:url` |

### Profil unter „Mein Stil“ (My Daily Idea)
Code: `lib/duell-profile.mjs`, Tests: `test/duell-profile.test.mjs`. Freiwillig; ohne Anmeldung bleibt alles auf dem Gerät.
- `POST /api/duell/profile/get|put|delete` `{via: account|code, code?, rev, profile, age16?, fresh?}`. `put` mit veralteter `rev` -> `409`.
- `via: account`: bunsenbrenner-Login (Gate-Cookie, nur gleiche Herkunft). Das erste Speichern verlangt `age16: true`
  (Selbstauskunft „16 oder älter“, Art. 8 DSGVO); der Tag der Angabe wird gespeichert. Unter 16 gibt es den Sync-Code.
- `via: code`: 128-Bit-Zufallscode, auf dem Gerät erzeugt; keine E-Mail. Wer den Code hat, hat das Profil. Ein **neues** Code-Profil
  legt nur an, wer angemeldet ist (`403 code-needs-login`, z. B. Eltern für ihr Kind; das Konto wird nicht gespeichert). Mit einem
  vorhandenen Code abgleichen geht ohne Konto (weitere Geräte, Android-Hülle).
- Gespeichert: Spitzname, Emoji, Farben, Sticker-Set, Wandbilder außer Fotowerken (`k: photo` wird verworfen) samt Merken-Link `f`
  (nur das `c=`-Fragment der Karte, wie in einem geteilten Link), gemerkte Karten, beim Code die KI-Geräte-ID. Dateiname ist ein HMAC; keine E-Mail, keine IP, kein Code auf der Platte.
- Löschen entfernt die Daten sofort und lässt nur `{r, gone: true}` zurück, damit ein zweites Gerät das Profil nicht neu hochlädt.
  Ungenutzte Profile werden nach `DUELL_PROFILE_TTL_DAYS` gelöscht.

| Variable | Default | Bedeutung |
|---|---|---|
| `DUELL_PROFILE_DIR` | leer (aus, `503`) | Verzeichnis im Volume |
| `DUELL_PROFILE_SALT` | leer (aus, `503`) | HMAC-Salz für die Dateinamen, mindestens 16 Zeichen, fest über Neustarts. Ohne ihn bleibt der Speicher aus; ein neues Salz macht alle bestehenden Profile unerreichbar |
| `DUELL_PROFILE_TTL_DAYS` | 400 | Löschfrist für ungenutzte Profile |
| `DUELL_PROFILE_MAX` / `DUELL_PROFILE_NEW_PER_HOUR` / `DUELL_PROFILE_IP_NEW_PER_HOUR` / `DUELL_PROFILE_IP_NEW_PER_DAY` / `DUELL_PROFILE_WRITES_PER_HOUR` | 20000 / 60 / 5 / 20 / 240 | Grenzen; die Grenzen je IP greifen nur mit `DUELL_IP_HEADER` hinter einem Proxy |
| `DUELL_PROFILE_ACCOUNT_NEW_PER_DAY` | 5 | neue Sync-Code-Profile je Konto und Tag (gezählt nur im Speicher, als HMAC) |
| `DUELL_PROFILE_READS_PER_HOUR` / `DUELL_PROFILE_DELETES_PER_HOUR` | 240 / 10 | Abrufe und Löschungen je Profil |
| `DUELL_PROFILE_MAX_PROFILE_BYTES` | 131072 (128 KB) | Größe je Profil, darüber `413 profile-too-large` |
| `DUELL_PROFILE_MAX_BYTES` | 1073741824 (1 GB) | Gesamtgröße; erreicht: nichts Neues und kein Wachsen (`429 full`), Lesen, Verkleinern und Löschen gehen weiter |

### KI-Aktionen, Toepfe, Siegel und Melden (My Daily Idea)
Code: `lib/duell-ai.mjs`, `lib/duell-pots.mjs`, `lib/duell-seal.mjs`, `lib/duell-report.mjs`; Tests: `test/duell-ai.test.mjs`, `test/duell-ai-kinds.test.mjs`, `test/duell-queue.test.mjs`, `test/duell-seal.test.mjs`, `test/duell-report.test.mjs`. Gleiches Modell und gleiche Warteschlange wie `/api/duell/config`.
- `POST /api/duell/ai` `{kind: wish|line|meme|lyrics|protokoll|plan|liste|quiz|welt|text, input, device, key?, proof?, lang, queue?}` -> `{kind, options, seals, hashes, cost, receipt?, meter}`;
  `POST /api/duell/ai/accept` bzw. `/discard` `{device, key?, receipt}` -> `{final|refunded, meter}`; `POST /api/duell/ai/status` `{device, key?}` -> `{meter}`.
- Einheit "KI-Aktion" nach Ausgabe-Token: bis 300 = 1, bis 900 = 2, darueber 3, Protokoll immer 3; Cache-Treffer 0. Abgebucht wird bei der Ausgabe (fertig, aber nie abgeholt: beim Verfall des Tickets),
  bei fast leerem Topf wird die Ausgabe des Modells auf das begrenzt, was der Topf noch traegt,
  "Verwerfen" schreibt innerhalb von `DUELL_AI_RECEIPT_TTL_S` gut, hoechstens halb so oft wie der Topf gross ist, "Uebernehmen" macht es endgueltig.
- Toepfe: Free 7 je Woche (Montag 00:00 UTC) je Geraet oder Konto; Pro und Business nur ueber einen Schluessel aus `DUELL_ENTITLEMENTS` (signiert mit `DUELL_ENTITLEMENT_SECRET`,
  erzeugt mit `node bin/duell-key.mjs pro|biz <id>`; von der Liste nehmen = widerrufen). Es gibt keinen Kaufweg. Pro: Monats-Topf fuer hoechstens 6 Geraete.
  Business: Team-Topf je Monat und, sobald ein Business-Schluessel existiert, ein reservierter Anteil der Tagesgrenze (hoechstens die Haelfte), den Free und Pro nicht nutzen.
  Protokolle zaehlen nie im Jugend-Zaehler: Business-Topf, sonst ein kleiner Protokoll-Probetopf je Geraet. `meter.resetAt` sagt immer, wann der Topf wieder voll ist.
- Strukturierte Arten (KI-Konzept Abschnitt 2, "Satz rein, gepruefte Struktur-JSON raus"; Daten, Mengen und Summen rechnet die App):
  `plan {art: termin|einladung|wichteln, satz<=200, ctx?}` -> Regeln (wochentage, tageszeiten, uhrzeit, dauer_min, zeitraum relativ, ort-Typ, mitbringen, budget_eur, thema, ideen, regeltext), temperature 0.1;
  `liste {art: einkauf|mitbring|aufgaben, satz<=300, ctx?}` -> posten `{n, kat, m: pro_person|fix|nach_bedarf, e, veg}` bzw. aufgaben `{was, frist relativ, wer: ""}`, personen/vegetarisch nur wie angegeben (zwei Gruppen wie "4 Erwachsene und 4 Kinder" -> personen 0, die App summiert); `liste {art: feedback, notizen[5..8, je <=60]}` -> `themen[3] (je <=30), vorschlag (<=120)`, kein Thema und kein Vorschlag wiederholt eine Notiz woertlich (`quotes`), Notizen nie im Cache; ehrliche Kritik sperrt nicht (eigene Eingangspruefung ohne `isMean`, nur ungeeignete Woerter und Kontaktdaten), eine Notiz "Ich kann nicht mehr" fuer sich zaehlt als Krise (`isSpent`), Namen nach Frau/Herr werden wie Vornamen ersetzt;
  `quiz {modus: lernen|gruppe|firma, thema<=80 | text<=3000, n 3-8, ctx?}` -> fragen `{f, a, d[3], quelle_im_text}` (vom Code gegen den Text geprueft) bzw. Gruppe: typen (nur Staerken) + fragen; kostet mindestens 2;
  `welt {satz<=140}` -> Config wie `/api/duell/config` plus `abschnitte[3] {physik, delta, thema, emoji}` aus festen Listen;
  `text {art: worte|spruch|song, anlass (feste Liste), insider<=80?, name?: true, ctx?}` -> 3 Varianten (worte <=80 Zeichen, spruch, song: hook + beat in einem Aufruf), Name nur als `{name}`.
  Jede Art: `kind_ok` im selben Aufruf (`false` -> `422 {error: blocked, why: kind_ok}`, kostenlos), Selbstgefaehrdung -> `422 {why: crisis, help}` ohne Modell (nur diese fuenf Arten),
  Jugendschutz (Alkohol mit Sorten, Mixgetraenken und Slang, Drogen/Rauchen mit Slang, Gluecksspiel, Waffen, Sexualitaet; mehrdeutige Woerter wie Radler, Korn, Gras nur im Trink- bzw. Konsumkontext) -> `422 blocked` vor dem Modell, in der Ausgabe faellt ein solcher Text weg (Lern-Quiz darf "Blut" sagen),
  Adressen/PLZ/Kontakt -> Platzhalter. Namen: die App ersetzt den Namen durch `{name}`; der Server ersetzt zusaetzlich nur haeufige Vornamen (Liste) durch `[Name]`
  bzw. `{name}` bei `name:true` - ein Name ausserhalb der Liste erreicht das Modell. Das Quiz-Thema bleibt unveraendert (Allgemeinwissen wie "Big Ben",
  "Sophie Scholl"); ein Text der Ausgabe mit einem Platzhalter (`[Name]`, `[Adresse]` ...) faellt weg. Eine Ablehnung (`kind_ok`) oder `bad-output` kostet nichts, obwohl die GPU arbeitet;
  dagegen schuetzen die Limits je IP und Geraet.
  Zahlen (Personen, Budget, Uhrzeit) nur, wenn sie in der Eingabe stehen, Cache nach normalisierter Eingabe (nie fuer eigenen Text, Name oder Insider). `ctx`: Profil-Kontext der App (<= 240 Zeichen).
  Qualitaetstor: `test/fixtures/duell-golden.json` (je Art 30 Faelle + Red-Teaming), Lauf gegen das Modell: `LITELLM_BASE_URL=... LITELLM_KEY_FILE=~/.config/cads/litellm-test.key node bin/duell-golden.mjs [--kind plan] [--redteam]`.
- Siegel: jede Option traegt `seals[i]` = `s2.<kind>.<zeit>.<HMAC ueber kind, Zeit und hashes[i]>` mit `hashes[i]` = base64url(SHA-256(kanonisches JSON der Option)), 43 Zeichen;
  pruefen mit `POST /api/duell/seal {seal, content}` oder `{seal, optionHash}` -> `{valid, kind, at}`. Aeltere `s1`-Siegel bleiben gueltig, pruefbar nur mit `content`.
- Melden: `POST /api/duell/report {reason: harm|sex|hate|private|wrong|other, kind?, link?, seal?, option? | optionHash?, consent?, content?}` -> `202 {id}`. Inhalt nur mit `consent:true`,
  keine IP, kein Geraet. `option` ist genau das, was das Siegel deckt (`options[i]` bzw. die Config ohne seal/meter/cost/receipt); dagegen wird das Siegel
  geprueft (`sealOk`), gespeichert wird `option` nie. Ein geprueftes `optionHash` steht im Datensatz, mit Inhalt dazu `contentOk` (passt der Inhalt zum Hash). Ein gueltiges Siegel bestimmt das `kind` der Meldung. Ablage `DUELL_REPORT_DIR/reports.jsonl` (Volume). Review mit `Authorization: Bearer <DUELL_ADMIN_TOKEN>`: `GET /api/duell/report`,
  `POST /api/duell/report/<id> {action: dismiss|block}` (`block` sperrt den Kurzlink, `410 blocked`), Inhalt wird mit der Entscheidung geloescht,
  spaetestens nach `DUELL_REPORT_KEEP_DAYS` (geprueft auch ohne Verkehr alle `DUELL_REPORT_EXPIRE_MS`, Standard 1 h). Ist es laut Client oder Siegel
  ein Protokoll, wird nie Inhalt gespeichert (Namen Dritter), nur das Siegel geprueft. `GET /api/duell/metrics`: nur kind, outcome, ms.
- `POST /api/duell/ai/weather` `{place, date}` -> `{place, date, hi, lo, rain, code, source}`: echte Werte von Open-Meteo fuer heute bis in 7 Tagen, ohne Modell und ohne Kontingent (`lib/duell-weather.mjs`). Grenzen: `DUELL_WEATHER_IP_PER_HOUR` (30), `DUELL_WEATHER_DAILY_MAX` (1000).
- Antworten: `429 quota` (Topf leer), `429 busy|queue-full|queue-timeout|daily-limit|rate-limited`, `202` (Ticket), `403 proof|devices|bad-key`, `409 pending`, `422 blocked`, `503 llm-unavailable|ai-off`.
  Die Seite faellt dann sofort auf ihren Weg ohne KI zurueck. Nur ausgegebene Ergebnisse zaehlen (und fertige, deren Ticket verfaellt).
- Ohne Konto zaehlt ein HMAC einer zufaelligen Geraete-ID; wer die App-Daten loescht, hat einen neuen Free-Topf, gedeckelt ueber IP-Limit, Tagesgrenze und neue Geraete je Stunde.
  Gespeichert werden nur HMACs und Zaehler, keine IP, keine E-Mail, keine Eingaben. Fotos und Audio bleiben auf dem Geraet.
- Durchsatz messen: `LITELLM_BASE_URL=... LITELLM_KEY_FILE=~/.config/cads/litellm-test.key node bin/duell-bench.mjs --par 1,2,3,4 --n 8`.
- Freie Karte, Modell-Schicht (`lib/duell-llm.mjs`): Adapter `anthropic` (Standard, `claude-haiku-5-5`, Cache 1 h), `ollama` (nur im
  Nachtfenster und nur mit geladenem Modell, kein pull, kein `num_ctx`/`keep_alive`) und `litellm`. ENV: `DUELL_CARD_PROVIDER`, `DUELL_CARD_MODEL`,
  `ANTHROPIC_API_KEY` oder `DUELL_ANTHROPIC_KEY_FILE`, `DUELL_OLLAMA_BASE_URL`, `DUELL_OLLAMA_WINDOW` (z. B. `22-6`, leer = nie), `DUELL_CARD_BUDGET_USD`
  (Tagesbudget, Standard 2), `DUELL_CARD_BUDGET_FILE`, `DUELL_CARD_PRICE_AS` (Preiszeile fuer einen LiteLLM-Alias). Cache-Abnahme:
  `DUELL_ANTHROPIC_KEY_FILE=... node bin/duell-cache-check.mjs --n 20` (Trefferquote ab dem 2. Aufruf >= 90 %).
- KI antwortet nicht (`lib/ki-ausfall.mjs`): HTTP-Fehler, Zeitueberschreitung und Netzfehler der Modell-Schicht bekommen eine Klasse
  (`ki-limit`: 402, billing, Nutzungs-/Ausgabenlimit, Guthaben; `ki-ueberlastet`: 429, 529; `ki-ausfall`: 5xx, Zeit, Netz; `ki-key`: 401, 403).
  Jeder KI-Endpunkt antwortet dann `503 { error: 'ki-nicht-verfuegbar', grund }`: kein Strike, keine Abbuchung, kein Tageskontingent, kein Ersatz.
  Betreiber: Mail an `OPS_ALERT_MAIL` (SMTP `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_FROM`, Standard smtp.strato.de:465 TLS, no-reply@bunsenbrenner.org;
  Passwort nur aus der Datei `SMTP_PASS_FILE`), je Klasse hoechstens 1 pro Stunde; ohne `OPS_ALERT_MAIL` WARN im Log beim Start und je Ereignis.
  `/api/status` zeigt `ki: { ok, klasse, at }`, `bin/deploy-check.mjs` druckt `WARN ki <klasse>`. Aktive Pruefung auf dem Host: `bin/ki-pruefung.sh`
  (1 Token Haiku, stuendlich per cron, Mail je Klasse hoechstens 1 am Tag mit den Schritten zur Behebung; Installation und Abschalten im Kopf des Skripts).
- Tester-Schalter: `DUELL_TESTER_ACCTS` (Kommaliste von Login-E-Mail-Adressen) hebt nur die Tagesgrenze der Modellaufrufe der freien Karte
  auf `DUELL_TESTER_CALLS_PER_DAY` (Standard 300, sonst `DUELL_CREATE_CALLS_PER_DAY` = 30). Ein Konto ist seine E-Mail (`who()`:
  `'a' + HMAC(DUELL_AI_SALT, 'account:' + mail)`), nicht das Keycloak-Subjekt: wer sich mit einer anderen Adresse anmeldet (z. B. ueber HAW-GitLab
  mit der Hochschul-Mail), braucht einen eigenen Eintrag. Im Log steht nur die Anzahl („Tester-Konten: N“); leer oder ungueltig: keine Tester, WARN.
- Freie Karte, KI-Art `karte` (`lib/duell-karte.mjs`): nur mit Konto (sonst `401 login`), Alter 16+ serverseitig aus dem Profil des Kontos
  (16+-Erklaerung, eine Selbstauskunft, keine Altersverifikation, `lib/duell-profile.mjs`; sonst `403 age16`, ohne Profilspeicher `503 age-check-off`).
  18+ (Faehigkeiten „ab 18“, Geld einsammeln) ebenso nur aus der eigenen Angabe im Kontoprofil (`age18`, mit Tag; Selbstauskunft wie 16+,
  in der App „18+ (eigene Angabe)“); der Request traegt kein Alter, unbekannt oder Fehler gilt als unter 18, Notschalter `DUELL_KARTE_OFF=1` (`503 karte-off`),
  Tagesbudget `DUELL_CARD_BUDGET_USD` (Standard 5, fail-closed bei unlesbarer Budgetdatei), eigener Topf `create` mit `DUELL_CREATE_FREE` (5) Karten, kostet 1 je Karte. Stufen S1 (Wortregeln ohne Modell, auch auf der
  Ausgabe), S2 (Klassifikator auf der Eingabe), S3 (Erzeugung mit gecachtem Praefix und festem Schema je Art), S4 (Klassifikator auf der
  fertigen Karte), S5 (Siegel `karte`). Nach `DUELL_CREATE_BLOCKS_PER_DAY` (3) abgelehnten Eingaben am Tag `429 throttled` (`create.paused`): ein Abuse-Limit gegen
  Ausprobieren und Budget-Verbrauch, keine Kontosanktion (kein Strike, kein Hinweis nach Art. 17 DSA); die App sagt ehrlich „Morgen geht es wieder“. `sanitizeDoc` der App liegt als
  gepruefte Kopie in `lib/vendor/duell-web` (`node bin/vendor-duell-web.mjs <app>/src`), Golden-Set `test/fixtures/karte-golden.json`.
  Arten: `card`, `meme`, `game` (Zahlen und Seed vom Server), `sound` (16er-Beat + Hook), `quiz` (3-5 Fragen, Link <= 1200) und
  `faehigkeit`: eine vorhandene Kartenart (Termin, Geld einsammeln, Duell, Live-Kanal, Kartentisch ...). Der Faehigkeiten-Katalog
  wird aus `ideas.json` der App erzeugt (`CAPS`, ohne Arcade und gesperrte Karten), steht im gecachten Praefix, das Modell waehlt nur
  eine ID daraus; der Server prueft Allowlist und Rechte (Geld einsammeln erst ab 18). Live-Abnahme je Art 20 Beschreibungen:
  `node bin/duell-karte-golden.mjs [--arts game,quiz] [--golden] --out r.json` (gueltig, Link <= 1200, passt inhaltlich).

| ENV | Default | Bedeutung |
|-----|---------|-----------|
| `DUELL_AI_ENABLED` | 1 | `0` schaltet die KI-Aktionen ab, die Seite bleibt lokal |
| `DUELL_AI_FREE_PER_WEEK` | 7 | Free-Topf je Geraet bzw. Konto und Woche |
| `DUELL_AI_PRO_PER_MONTH` / `DUELL_AI_PRO_DEVICES` | 300 / 6 | Pro-Topf je Schluessel und Monat / Geraete je Schluessel |
| `DUELL_AI_BIZ_PER_MONTH` / `DUELL_AI_BIZ_RESERVED_PER_DAY` | 300 / 120 | Business-Topf je Team und Monat / reservierte Modellaufrufe je Tag |
| `DUELL_PROTOKOLL_TRIAL_PER_MONTH` | 3 | Protokoll ohne Team-Schluessel (ein Protokoll) je Geraet und Monat |
| `DUELL_AI_REFUND_SHARE` / `DUELL_AI_RECEIPT_TTL_S` | 0.5 / 1800 | Anteil des Topfs, der je Zeitraum gutgeschrieben werden kann / Gueltigkeit des Belegs |
| `DUELL_ENTITLEMENT_SECRET` / `DUELL_ENTITLEMENTS` | leer | Schluessel zum Signieren / Liste gueltiger Pro- und Business-Schluessel (kommagetrennt) |
| `DUELL_AI_SALT` | leer | Schluessel der HMACs. Ohne ihn wird nichts gespeichert und die Toepfe gelten nur bis zum Neustart |
| `DUELL_AI_STATE_FILE` | leer (Compose: `/var/lib/duell-ai/state.json`) | Zaehlerdatei auf dem Volume `duell-ai` |
| `DUELL_REPORT_DIR` | leer (Compose: `/var/lib/duell-ai/reports`) | Meldungen; ohne Verzeichnis `503` |
| `DUELL_REPORT_PER_HOUR` / `DUELL_REPORT_DAILY_MAX` | 5 / 300 | Meldungen je gehashter IP und Stunde / pro UTC-Tag |
| `DUELL_REPORT_KEEP_DAYS` | 30 | Loeschfrist: Inhalt offener Meldungen und entschiedene Datensaetze; offene Datensaetze nach dem Doppelten |
| `DUELL_REPORT_EXPIRE_MS` | 3600000 | wie oft die Loeschfrist auch ohne Verkehr angewandt wird (0 = nur bei Zugriff) |
| `DUELL_ADMIN_TOKEN` | leer (aus) | Token fuer Review und Messung (mindestens 16 Zeichen) |
| `DUELL_AI_KEYS_MAX` | 100000 | groesste Zaehlerdatei; die aeltesten Eintraege fallen zuerst heraus |
| `DUELL_AI_CACHE_TTL_S` / `DUELL_AI_CACHE_MAX` | 86400 / 300 | Antwort-Cache |
| `DUELL_WEATHER_IP_PER_HOUR` / `DUELL_WEATHER_DAILY_MAX` | 30 / 1000 | Wetteranfragen je gehashter IP und Stunde / pro UTC-Tag |
| `DUELL_IP_HEADER` / `DUELL_IP_SALT` | leer / zufaellig je Prozess | Kopfzeile mit der echten Client-IP, leer heisst keine Grenzen je IP hinter dem Tunnel; Salz der IP-Hashes |

### Freie Karten: Deck, Guthaben, Melden (`lib/duell-deck.mjs`, `lib/duell-credit.mjs`, `lib/duell-mod.mjs`, Tests: `test/duell-deck.test.mjs`)

- **Siegel (Vertrag mit W2, `lib/duell-karte.mjs`):** `doc.ki = { k: "karte", s, h, o }`. `o` = HMAC(`DUELL_DECK_SALT`, Pot-Schluessel + Karte), je Karte anders. Gesiegelt ist `{ card, o }`, Karten-ID `cid = h[0..22)`. W2 ruft beim „Uebernehmen“ `shared.deck.register({ cid, owner, doc, at })`, vor dem Erzeugen `shared.mod.canCreate(key)`, fuer Karten ueber die 5 freien hinaus `shared.credit.available/spend/refund`, und stellt `shared.cardReview(doc) -> { risk, cats }` (Nachpruefung) bereit.
- **Messung:** `POST /api/duell/deck/use` `{ ki, ev: "start" }` -> `{ t }`, `{ ev: "done", t }` zaehlt fruehestens 20 s spaeter. Nur Konten (Login), je Konto und Karte einmal (HMAC), nicht der Ersteller, Konto zuerst gesehen vor >= 7 Tagen und an >= 3 Tagen aktiv, nicht eingeschraenkt, <= 10 gezaehlte Nutzungen je Tag. Keine IP noetig. Unter k = 25 wird nichts ausgewertet, niemand sieht eine Zahl (Pruefende einen Bereich; nur der Statistik-Reiter fuer Admins zeigt genaue Zaehler ohne Kontobezug). Ring-Pruefung (>= 60 % der Konten zaehlen auch fuer zwei weitere Karten derselben Person) und Dubletten (Fingerabdruck, >= 0,8) verhindern Guthaben und Vorschlag. Fuer Personen mit nur 1–2 weiteren Karten und fuer einen Konten-Pool ueber mehrere Ersteller gibt es nur einen Hinweis fuer Pruefende (Publikum deckt sich zu >= 60 % mit einer anderen Karte), keinen automatischen Schritt: ein echtes Publikum sieht ebenso aus. Restrisiko: ein Pool, der jede Karte nur knapp ueber k und mit wechselnden Konten bedient, faellt so nicht auf.
- **Deck:** Schwelle (k Konten, Karte >= 14 Tage, keine offene Meldung, <= 3 Vorschlaege je Person und Monat) -> Kandidat -> KI-Nachpruefung (stuendlich im Stapel) -> Mensch unter `/duell/pruefen` (Token `DUELL_ADMIN_TOKEN`, nur im Tab). `GET /api/duell/deck` `{ v, at, kid, cards: [{ cid, doc }], revoked, sig }` mit Ed25519 (`GET /api/duell/deck/key`), nur Daten, ETag je Version. `revoked` nennt die letzten 2000 widerrufenen Siegel; aeltere sind laengst aus Deck und Suche, nur ihre Markierung „Siegel widerrufen“ auf alten Links faellt dann weg. Die Tagesrotation nimmt keine Deck-Karte. Eine Karte mit Ring-Verdacht (`flag`) geht beim „Aufnehmen“ erst durch die KI-Nachpruefung; ihr Deck-Guthaben wartet, bis der Verdacht endet. Was die Ring-Pruefung zuruecknimmt, kommt durch „Wiederherstellen“ nicht zurueck (nur ein Block).
- **Statistik (Reiter auf `/duell/pruefen`):** `GET /api/duell/admin/stat?days=7|30|90|365` (nur Token) -> `{ days, k, stat: { masked, cards: [{ i, share, remix, open, up, down, w }] } | null, free: [{ cid, t, st, use, useAll, k, up, down, reports, reportsAll, share, remix, open }] }`. Ohne k-Maske (nur Zaehler). Quelle der Kartenstatistik: `DECK.useStat(STATS)` mit `readAdmin(days)` aus `lib/duell-stat.mjs`; hat die Quelle nur `read(days)`, erscheinen die Werte maskiert. Freie Karten: Nutzung im Zeitraum = neue berechtigte Konten je Tag (400 Tage aufbewahrt), Daumen und Meldungen gesamt. Tabellen sortierbar, Export als CSV mit `;` (Excel deutsch), Formeln in Titeln entschaerft, IDs unveraendert. Die Tageszaehler gibt es erst ab diesem Stand.
- **Guthaben:** fest, einmal je Karte(-Familie) und Grund: nur fuer echte Nutzung: `use` +2 (k Konten haben die Karte zu Ende gespielt), `deck` +3 (ein Mensch hat sie aufgenommen); Deckel 8 je Karte, 30 je Jahr. Oeffnen, Teilen, Weiterleiten oder Reichweite bringen nichts, die App zeigt keinen Zaehler. Nicht kaufbar, nicht uebertragbar, nicht auszahlbar; ein „block“ nimmt es zurueck. Abo ab 18 nur als Schnittstelle (`aboStatus`), Anbieter und Preis offen.
- **Daumen, Melden und Sperren** (Betreiber-Entscheidungen 08.11.: Daumen runter sortiert, Sperre nur nach Pruefung; geteilte freie Karten jederzeit sperrbar): `POST /api/duell/deck/vote` `{ ki, v, t }` (nur wer die Karte geoeffnet hat, nur berechtigte Konten). Daumen sortieren das Deck (hoch minus runter, neue signierte Version); ab >= 8 Konten mit Daumen runter in `DUELL_MOD_DOWN_DAYS` (14) und >= 60 % geht die Karte aus dem Deck und liegt unter `/duell/pruefen`, ohne Strike. Kein Pfad von Daumen fuehrt zu einer Sperre oder einem Strike (Test „Kein Pfad von Daumen …“).
- **Inhalts-Hash im Status-Gate (fix/deck-status-hash):** `GET /api/duell/deck/status?c=<cid>&d=<gateHash>` prueft zusaetzlich den gezeigten Inhalt. `gateHash = base64url(SHA-256(canonical(gateView(doc))))` (`lib/duell-deck.mjs`; nur Gezeigtes: Art, Titel, Farben, Text, Stil, Sticker ohne Positionen, bei Spiel/Lauf/Faehigkeit deren sichtbare Felder). Gespeichert beim Uebernehmen (`register`) und beim Aufnehmen ins Deck; vorhandene Eintraege bekommen ihn beim Laden (Migration, Log `duell-deck-gate-hash-migrated`). Ein gegebenes `d`, das nicht passt (auch leer oder kaputt), ergibt `st: "changed"` – nie `ok`. Ohne `d` gilt wie bisher die id allein (alte App, Remix `fr`). Kurzlinks pruefen eine Karte mit eigenem Siegel ebenso (`lib/shortlink.mjs freeChecksOf`; `changed` -> gesperrt). Die neue App (apps/mdi) schickt `d` immer mit.
- **Widerruf geteilter freier Karten:** `GET /api/duell/deck/status?c=<cid>` -> `{ c, st: "ok" | "blocked" | "unknown" }` (`no-store`, ohne Cookie; eine nie uebernommene Karte ist `unknown`, nie `ok`; Deck oder Moderation nicht lesbar -> 503). Die App zeigt eine freie Karte aus einem Link (und jeden Remix davon, `doc.fr` = Karten-ID der Ursprungskarte) erst nach `ok`, sonst „nicht mehr verfuegbar“ bzw. fail-closed „kann gerade nicht geprueft werden“; eine offene Karte fragt nach 30 s beim naechsten Tippen erneut. Vorlaeufig gesperrt (`held`, kein Zugriff) wird eine Karte bei Meldungen von `DUELL_DECK_REPORT_ACCOUNTS` (3) verschiedenen angemeldeten Konten in `DUELL_DECK_REPORT_DAYS` (7) oder bei KI-Nachpruefung Risiko 3; auch nie uebernommene Karten (Eintrag ohne Ersteller). Unter `/duell/pruefen`: „Sperren“ mit Regelgrund (`ground`: harm, sex, hate, private, wrong, other) jederzeit, „Sperre bestaetigen“ (`confirm`) oder „Freigeben“ (`release`).
- **Entfernen + Strike (Betreiber 09.11.):** `/duell/pruefen` listet unter „Geteilt, ausserhalb des Decks“ jede uebernommene Karte mit Kurzlink oder Aufruf aus einem Link. `POST /api/duell/deck/review/<cid>` `{ action: "remove", ground, note }` (Regelgrund und Begruendung von 5 bis 300 Zeichen Pflicht, sonst 400 `reason-required`; Deck-Karten 409) entfernt die Karte, gibt dem Konto einen Strike mit Begruendung und Widerspruch (`DUELL_MOD_APPEAL_DAYS`) und sperrt sofort jeden Abruf: `lib/shortlink.mjs` liest die Karten-ID aus dem Fragment (`freeCidOf`) und fragt bei `GET /api/s/<id>`, `/s/<id>` und dem Vorschaubild jedes Mal `linkState`; nicht `ok` -> 410 „nicht mehr verfuegbar“, nicht pruefbar -> 503. Die Kurzlinks der Karte werden zusaetzlich gesperrt (Inhalt geht von der Platte). Einen Kurzlink gibt es nur fuer eine uebernommene, nicht gesperrte Karte (sonst 409). Strikes verfallen nach `DUELL_MOD_STRIKE_DAYS` (30); `pauseStrikes`/`banStrikes` legen das Konto nur einem Menschen vor, keine automatische Pause oder Sperre.
- **Deck-Test (Reiter auf `/duell/pruefen`):** Kandidaten einzeln durchblaettern, „Als echte Karte ausprobieren“ oeffnet sie in der App (`/duell#c=…`, neuer Tab; die App wird nie eingebettet), dann „Ins Deck“ (`admit`), „Nicht ins Deck“ (`reject`) oder „Entfernen + Strike“.
- **Strikes:** nur durch einen Menschen: eine bestaetigte Sperre (`confirm`, `block`) oder „Entfernen + Strike“ (`remove`); vorlaeufige Sperren (`held`) sind nie ein Strike, `DUELL_MOD_HOLD_STRIKES` (2) davon legen das Konto nur vor. Verfall nach `DUELL_MOD_STRIKE_DAYS` (30). 1 Strike Hinweis, 2 (`DUELL_MOD_PAUSE_STRIKES`) Vorlage an einen Menschen, der das Erstellen pausieren kann (`pause`, 14 Tage), 3 (`DUELL_MOD_BAN_STRIKES`) Vorlage zur endgueltigen Sperre, die nur ein Mensch gibt (`ban`); keine Stufe greift automatisch. Jede Stufe mit Begruendung nach Art. 17 DSA und Beschwerde nach Art. 20 innerhalb von 183 Tagen (`POST /api/duell/mod/appeal`); ein Mensch entscheidet (`lift`/`uphold`), `lift` nimmt den Strike weg. Melden bleibt an jeder Karte sichtbar und gleichrangig neben den Daumen.

| Variable | Default | Zweck |
|---|---|---|
| `DUELL_DECK_SALT` | Pflicht mit Datei | Schluessel der Ersteller-Tags und Konto-HMACs. Fehlt er (oder `DUELL_DECK_SIGN_KEY`), startet der Server nicht, sobald das Deck eine Datei hat (Produktion: `DUELL_AI_STATE_FILE`). `DUELL_DECK_EPHEMERAL=1` erlaubt dann einen Zufallswert je Start (Tests, lokal) |
| `DUELL_DECK_SIGN_KEY` | Pflicht mit Datei | Ed25519, PKCS8 DER base64 (`node -e "const {generateKeyPairSync}=require('crypto');console.log(generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64'))"`) |
| `DUELL_DECK_FILE` / `DUELL_CREDIT_FILE` / `DUELL_MOD_FILE` | neben `DUELL_AI_STATE_FILE` | `deck.json`, `credit.json`, `mod.json` |
| `DUELL_DECK_K` / `DUELL_DECK_CARD_MIN_DAYS` | 25 / 14 | Konten bis zur Auswertung / Mindestalter der Karte |
| `DUELL_DECK_ACCOUNT_MIN_DAYS` / `DUELL_DECK_ACCOUNT_ACTIVE_DAYS` | 7 / 3 | Konto zuerst gesehen vor / an so vielen Tagen aktiv |
| `DUELL_DECK_USE_MIN_S` / `DUELL_DECK_VOTE_MIN_S` / `DUELL_DECK_COUNT_PER_DAY` | 20 / 10 / 10 | Mindestdauer einer Nutzung / vor einem Daumen / gezaehlte Nutzungen je Konto und Tag |
| `DUELL_DECK_RING_SHARE` / `DUELL_DECK_DUP_SIM` / `DUELL_DECK_CAND_PER_MONTH` | 0.6 / 0.8 / 3 | Ring-Anteil / Dubletten-Aehnlichkeit / Vorschlaege je Person und Monat |
| `DUELL_DECK_PER_OWNER_DAY` / `DUELL_DECK_USERS_MAX` / `DUELL_DECK_CARDS_MAX` | 20 / 20000 / 20000 | Registrierungen je Person und Tag / gespeicherte Konten je Karte / Karten insgesamt |
| `DUELL_DECK_REVIEW_REQUIRED` | 1 | `0`: ein Mensch darf ohne KI-Nachpruefung entscheiden |
| `DUELL_CREDIT_USE` / `_DECK` / `_CARD_CAP` / `_YEAR_CAP` | 2 / 3 / 8 / 30 | Guthaben (nur echte Nutzung, kein Grund fuer Reichweite) |
| `DUELL_VOUCHERS` | leer (aus) | Gutscheine fuer die freie Karte, `POST /api/duell/credit/redeem` (Login): Komma-Liste `sha256hex:anzahl:jeKontoTag:gesamtTag:wiederholbar(1\|0)`; Hash ueber den Code in Grossbuchstaben ohne Leerraum aussen (`printf %s 'CODE' \| shasum -a 256`). Codes nur in der Umgebung, nie im Repo, nie im Log (nur 8 Zeichen des Hashs). Kostenobergrenze und `DUELL_CREATE_CALLS_PER_DAY` gelten weiter |
| `DUELL_VOUCHER_TRIES_PER_HOUR` | 5 | falsche Codes je Konto und je IP pro Stunde, danach `limit` |
| `DUELL_MOD_CARD_DOWN` / `_CARD_SHARE` / `_DOWN_DAYS` | 8 / 0.6 / 14 | Karte aus dem Deck nehmen und vorlegen (Daumen im Fenster, nie Sperre) |
| `DUELL_MOD_HOLD_STRIKES` / `_STRIKE_DAYS` / `_PAUSE_STRIKES` / `_BAN_STRIKES` / `_PAUSE_DAYS` / `_APPEAL_DAYS` / `_REPORTS_HIDE` | 2 / 30 / 2 / 3 / 14 / 183 / 0 (aus) | Strikes aus vorlaeufigen Sperren / Fenster und Verfall / Pause / Vorlage zur Sperre / Dauer der Pause / Beschwerdefrist |
| `DUELL_DECK_REPORT_ACCOUNTS` / `DUELL_DECK_REPORT_DAYS` | 3 / 7 | Meldungen verschiedener angemeldeter Konten fuer eine vorlaeufige Sperre |
| `DUELL_MOD_SEVERE_CATS` | `minors` | Kategorien der KI-Nachpruefung (Namen aus W2: sexual, minors, hate, harassment, violence, weapons, …) die das Konto sofort vorlegen (keine automatische Sperre); andere Funde mit Risiko 3 entfernen die Karte mit Strike |

### Kartenstatistik (`lib/duell-stat.mjs`, Tests: `test/duell-stat.test.mjs`)
Oeffentlich, CORS wie die uebrigen `/api/duell`-Routen, nie `Allow-Credentials`. Ausnahme nur fuer `POST`: Origin `null` (`file:`, iOS) bekommt `Access-Control-Allow-Origin: *`; ein Cookie wird dabei nicht gelesen.
- `POST /api/duell/stat` `{i, e, w?, v?}` -> `204`, ungueltiger Body `400`, ueber 1 KB `413`, Rate-Grenze `429`. Nicht gezaehlt: `204` mit `X-Stat: same` (diese Stimme ist schon gespeichert, z. B. vom zweiten Geraet; kein Wechsel), `dup` (doppeltes `open`/`share`, 4. Wechsel des Tages), `full` (Limit, Speichergrenze), `login` (Vote ohne Konto) oder `unavailable` (Gate nicht erreichbar, kein `DUELL_STAT_SALT`); `X-Stat` steht in `Access-Control-Expose-Headers`.
  `i` Karten-ID (`[a-z0-9-]{1,32}`, `own` fuer eigene Karten), `e` `share|open|vote`. `w` nur bei `share`: geaenderte Bereiche aus
  `text, farbe, stil, sticker, foto, beat, stimme, regeln, figur, welt, idee` (wie `AREAS` in `apps/duell-web/src/daily.js`), unbekannte Eintraege werden ignoriert; nicht leer zaehlt zusaetzlich als `remix`.
- `vote` (`v` = `1`, `-1`, `0` zum Zuruecknehmen) zaehlt nur mit verifiziertem bunsenbrenner-Konto: die Identitaet liest der Wrapper selbst ueber das Gate (`lib/auth.mjs`, Session-Cookie), nie aus einem Header des Clients.
  Die aktuelle Stimme je (Konto, Karte) steht dauerhaft in `votes.json` als `{HMAC(DUELL_STAT_SALT, konto|i): 1|-1}`, ohne Kontonamen und IPs; ein `p` des Clients wird ignoriert.
  `up`/`down` aendern sich nur um die Differenz alt -> neu, der Tages-Bucket bekommt genau diese Differenz (kann negativ sein), die Summe ueber alle Tage ist exakt.
  Hoechstens drei Wechsel je Konto, Karte und Tag. Ohne `DUELL_STAT_SALT` keine Votes.
  Bekannte Grenze: der Wechselzaehler liegt nur im Speicher (Tagessalz), nach einem Neustart beginnt er neu; die Stimme selbst bleibt erhalten, es entsteht also keine zweite.
- `open` und `share` zaehlen einmal je Tag, Karte und Client (gehashte IP, sonst Konto). Ohne beides (Live ohne `DUELL_IP_HEADER`, kein Login) zaehlen sie unter einem engen Gesamtlimit fuer alle zusammen und ohne Dedupe: diese Zahlen sind grob.
- Dedupe ueber ein HMAC aus Tagessalz (nur im Speicher, taeglich neu), Schluessel, Karte und Ereignis. Keine Geraete-ID, keine eigenen Cookies, keine IP und kein Konto auf der Platte.
- `GET /api/duell/stat?days=30` (nur `7`, `30`, `90`, `365`, sonst `400`) -> `{days, cards:[{i, share, remix, open, up, down, w}]}`, Summe ueber die letzten `days` UTC-Tage
  (bei `up`/`down` also die Aenderung der Stimmen im Zeitraum), jeder Wert unter 5 ist `null`, `w`-Eintraege unter 5 fehlen ganz (k-Anonymitaet), sortiert nach `share`, 60 s gecacht (auch neue Stimmen erscheinen erst nach Ablauf).
- Fuer den Reiter "Statistik" auf `/duell/pruefen`: `readAdmin(days)` (gleiche Fenster) liefert dieselbe Form ohne k-Maske, nur Zaehler, nie Stimmen-HMACs. Route und Admin-Token gehoeren zu `/duell/pruefen`.
- Ablage: Tages-Buckets `{"YYYY-MM-DD": {"<i>": {share, remix, open, up, down, w}}}`; Tage aelter als 90 werden zu Monatssummen `"YYYY-MM"` verdichtet
  (je Monat hoechstens `DUELL_STAT_CARDS_MAX` Karten, die meistgenutzten bleiben; ein langer Zeitraum beginnt damit an einer Monatsgrenze), nach 400 Tagen geloescht.
  Geschrieben atomar (tmp, fsync, rename) etwa 5 s nach der letzten Aenderung und beim Beenden. Eine unlesbare Datei wird als `stat.json.bad-<ms>` beiseitegelegt, nie ueberschrieben.

| ENV | Default | Bedeutung |
|-----|---------|-----------|
| `DUELL_STAT_FILE` | neben `DUELL_AI_STATE_FILE` (Compose: `/var/lib/duell-ai/stat.json`), sonst leer = nur im Speicher | Statistikdatei |
| `DUELL_STAT_SALT` | leer (keine Votes) | dauerhafter Schluessel der Stimmen-HMACs; geheim, nie ausgeben |
| `DUELL_STAT_VOTES_FILE` | `votes.json` neben `DUELL_STAT_FILE` | aktuelle Stimmen |
| `DUELL_STAT_VOTES_MAX` | 500000 | gespeicherte Stimmen hoechstens, danach `X-Stat: full` |
| `DUELL_STAT_POST_PER_MIN` / `DUELL_STAT_GET_PER_MIN` | 60 / 30 | Aufrufe je Client und Minute |
| `DUELL_STAT_ANON_REQ_PER_MIN` | 600 | Aufrufe aller Clients ohne bekannte IP zusammen, je Minute und Methode |
| `DUELL_STAT_ANON_PER_MIN` / `DUELL_STAT_ANON_PER_DAY` | 20 / 1000 | gezaehlte `open`/`share` ohne Schluessel, alle zusammen |
| `DUELL_STAT_CARDS_MAX` | 2000 | verschiedene Karten je Tag bzw. Monat, weitere zaehlen nicht |

## Notes

- Secrets (`.env`, `.pexels-key`, `.registry-token`) are NOT in this repo — provide out-of-band.
- `work/` is the runtime install dir (demo bundles install on first "Start"); not committed.
- Photos under `pexels/` are Pexels stock (attribution shown in-app + per photo).
