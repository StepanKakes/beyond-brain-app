# Beyond Brain — osobní AI asistent

Mentoringová appka pro Tima Trnku. Fork
[siteboon/claudecodeui](https://github.com/siteboon/claudecodeui) (AGPL-3.0):
z upstreamu zůstal backend, který obaluje Claude Agent SDK, frontend je celý
vlastní. Data čte z repa `beyond-brain` (klienti, cally, sliby).

Běží na Timově Windows stroji jako služba `BeyondBrainApp`, nasazuje se samo
push do `main` (viz [Deploy](#deploy)).

> Upstream README: [`README.md`](README.md).

---

## Design: v3 Liquid Glass

Barvy a základní hodnoty jsou v [`src/styles/tokens.css`](src/styles/tokens.css), společné pro počítač i mobil (mobil jen přepisuje tmavý režim na čistě černý). Zdroj pravdy pro styly počítače je [`src/styles/beyond-glass.css`](src/styles/beyond-glass.css).
Reprodukuje `tokens.css` + `chat.css` z design handoffu 1:1 (světlé téma) a
přidává dark variantu, můstek na Tailwind a styly pro plochy, které handoff
neobsahoval (permission a ask panely, konektory, náhled souborů, nastavení).

Všechno kreslí `--bb-*` tokeny a `.bb-*` třídy. Načítá se v `main.jsx` až po
`index.css`, takže přebíjí starší vrstvu.

**Historie směru**, ať je jasné, co už neplatí:

| Verze | Směr | Stav |
|---|---|---|
| v1 | Peach glassmorphism, gradient podle denní doby, Instrument Serif hero | zahozeno |
| v2 | Hyperminimalismus, bílá, prázdný prostor, skrytý sidebar | zahozeno |
| v3 | Liquid Glass podle handoffu | **platí** |

### Komponenty z React Bits

Interaktivní prvky jsou přenesené z [React Bits](https://reactbits.dev)
(varianta TS + čisté CSS, protože appka jede na Tailwindu 3 a jejich
Tailwind varianta je psaná pro v4) do `src/components/beyond/bits/`.
Kód zůstává jejich, mění se jen tři věci: `motion/react` → `framer-motion`,
Hugeicons → `bits/hugeicons.tsx`, který jména ikon překládá na Solar,
a výchozí barvy → `--bb-*` tokeny. [`src/styles/beyond-bits.css`](src/styles/beyond-bits.css)
pak jejich proměnné napojuje na tokeny (zdvojená třída, protože jejich CSS
se načítá později).

| Komponenta | Kde |
|---|---|
| PromptBar | `chat/Composer.tsx`, uvítací pole; `bits/GlideMenu.tsx` je jeho menu s klouzavým zvýrazněním pro příkazy, model, konektory a plus |
| CallChip | kroky nástrojů v chatu |
| RubberSegment | `Tabs` v `ui/`: záložky, filtr lidí na Velínu, rozsah grafu v Souborech, typ konektoru, vzhled |
| SquishSwitch | `Switch` v `ui/`: nastavení, úlohy agenta, pauza plánovače, suroviny v Souborech |
| HoldButton | `HoldToSend` v `ui/`: zpráva skutečnému člověku odejde až po podržení; `HoldToDelete`: smazání z osy a odebrání konektoru |
| GlideSelect | priorita, vlastník a klient v editoru úkolu na Velínu |
| SwipeToast | `toast()` z `ui/toast.ts`, vykresluje `ui/Toaster.tsx`; volitelná akce, třeba Vrátit po smazání chatu |
| WarmTooltip | `Tip` a `TipGroup` v `ui/` na ikonových tlačítkách |
| StatusMark | stav běhů a událostí agenta; `Spinner` v `ui/` pro čekání na server |
| CountUp | čísla ve Spotřebě |

Přemýšlení v chatu ukazuje jen náš tečkovaný mozek, text a časovač v písmu appky
(`BeyondLoader.tsx`); LatticeLoader je pryč.

Zaškrtávání úkolů na Velínu zůstalo vlastní: React Bits SpringCheck nemá
stav „pracuje se“ ani barvy priorit.

[`design-system/VISION.md`](design-system/VISION.md) a
[`design-system/NOTES.md`](design-system/NOTES.md) popisují v1 a v2. Drž je jako
deník rozhodnutí, ne jako zadání — kód se jimi neřídí.

---

## Jak rozjet

```bash
git clone git@github.com:StepanKakes/beyond-brain-app.git
cd beyond-brain-app

cp .env.example .env
npm install
npm run dev            # server (3001) + vite client (5173)
```

Otevři `http://localhost:5173`. Při prvním spuštění tě SetupForm nechá založit
jediného uživatele.

Sidebar čte živá data z `clients/aktivni/*` v beyond-brain repu. Když repo na
očekávané cestě není, zobrazí prázdný seznam.

### Ověření před pushem

```bash
npm run typecheck      # klient i server
npm run lint           # 0 chyb je podmínka, varování projdou
```

Deploy pouští obojí na runneru, takže rozbitý typecheck nenasadí, ale neprojde.

---

## Architektura

### Frontend — `src/components/beyond/`

`BeyondApp` je jediná route a URL nese, co je otevřené:

```
/                    Velín: co dnes hoří
/klienti             tabulka klientů podle stavu spolupráce
/klient/<slug>       detail: časová osa, sliby, měření, vlajky
/hovory              naplánované hovory z Cal.com
/kpi                 KPI Q4: skutečnost proti cíli týdne, trend 12 týdnů
/c/<client-slug>     chat klienta (naváže na jeho aktivní session)
/c/new               čerstvý univerzální chat
/c/new/<uuid>        konkrétní univerzální session
```

Domovská obrazovka je **Velín**, ne chat. Ráno potřebuješ vidět stav, ne prázdný
prompt. Chat zůstal plnohodnotnou položkou v sidebaru a všechny jeho routy jsou
beze změny.

`BeyondApp` se nikdy neodmountuje a parsuje `location.pathname` sám — vnořené
`<Route>` by ho při každé změně parametru remountovaly a shodily rozepsaný chat.

| Soubor | Co dělá |
|---|---|
| `BeyondApp.tsx` | routování, otevírání bočních ploch |
| `BeyondShell.tsx` | sidebar (push na desktopu, overlay pod 900 px) + hlavní sloupec |
| `BeyondChat.tsx` | životní cyklus tahu: socket, session, streaming, schvalování nástrojů, přílohy, composer |
| `chat/` | vše, co chat vykresluje, plus čisté transformace |
| `velin/` | Velín, mřížka klientů, detail klienta, hovory, správa týmu |
| `BeyondFilePreview.tsx` | náhled souboru z brain repa |
| `BeyondHtmlCanvas.tsx` | živé HTML/SVG z odpovědi agenta |
| `BeyondConnectors.tsx` | správa MCP konektorů |
| `BeyondSettings.tsx` | model, animace přemýšlení |

Boční plochy se otevírají window eventy, ne prop drillingem:
`beyond:open-file`, `beyond:open-html`, `beyond:open-connectors`,
`beyond:open-settings`, `beyond:set-model`, `beyond:set-loader`.

#### `chat/`

Rozdělené z `BeyondChat.tsx`, který měl 2 900 řádků.

| Soubor | Co dělá |
|---|---|
| `types.ts` | tvary transkriptu a panelů |
| `transcript.ts` | payload backendu → `ChatMessage[]`, bez Reactu |
| `toolDisplay.ts` | jak se volání nástroje jmenuje, ikona, náhled |
| `prefs.ts` | povolené nástroje, bypass, model (localStorage) |
| `attachments.ts` | co composer bere jako přílohu a limity; zip (do 20 MB) rozbalí server přes `server/utils/zip-attachment.js` do dočasné složky a agent dostane cesty |
| `format.ts` | drobné formátování, signál o změně sessions |
| `MessageBlock.tsx` | jeden řádek transkriptu včetně kroků nástrojů |
| `AskPanel.tsx` | AskUserQuestion |
| `PermissionPanel.tsx` | Jednou / Vždy / Odmítnout |
| `PermissionsSheet.tsx` | seznam a odebrání uložených povolení |
| `WhatsAppActionCard.tsx` | náhled a úprava odchozí WhatsApp zprávy před odesláním |
| `SessionsMenu.tsx` | historie chatů klienta |
| `Composer.tsx` | pole na zprávu (React Bits PromptBar): plus menu, model, konektory, diktování, odeslat a stop |
| `TokenBudgetChip.tsx`, `AttachmentChip.tsx` | prvky composeru |

### Backend — `server/`

| Mount | Auth | K čemu |
|---|---|---|
| `/api/beyond/velin` | JWT | Velín, mřížka, detail klienta, hovory, přestavba indexu |
| `/api/beyond` | JWT | `config`, `clients`, `status`, `repo-status`, `file` (GET čte, PUT ukládá s kontrolou mtime, POST zakládá; zapisuje se jen do brainu a jen textové typy), `raw-file`, `tree`, `models`, `sync`, `sessions/*` |
| `/api/beyond/mcp` | JWT | CRUD konektorů, test, start OAuth |
| `/api/beyond-mcp-oauth` | žádná (callback) | návrat z OAuth |
| `/api/beyond-agent` | sdílený secret | jednorázové dotazy pro n8n a Telegram |
| `/health` | žádná | health check pro deploy, v `busy` co právě běží (chaty, úloha) |

Cesta k brain repu má **jednoho vlastníka**: `server/utils/brain-path.js`.
Prohlížeč si ji nikdy neodvozuje, ptá se na `GET /api/beyond/config`
(hook `useBrainPath()`). Natvrdo zadaná cesta v klientovi kdysi vyrobila
fantomový strom `C:\Users\stepankakes\...` na Windows boxu.

Seznam aktivních klientů je taky jen jeden: adresáře v `clients/aktivni/`,
přes `server/services/beyond-clients.js`.

#### Index a signály

`brain-index.js` čte klientské markdowny do dotazovatelné podoby, `brain-signals.js`
z toho počítá příznaky úpadku. Index je projekce, ne pravda: markdown zůstává
zdrojem a index jde kdykoli zahodit a postavit znovu.

Tři pravidla, která parser drží a bez kterých by dashboard lhal:

- **Prázdno není nula.** V `mereni.md` prázdná buňka znamená „nevíme", nula
  znamená „dělal a nevyšlo". Neznámá hodnota je `null`, nikdy 0, a v grafu
  přerušuje čáru.
- **Páteř metrik má každý klient vlastní.** Kuba měří Lidi v DM a Hovory,
  Fit Na Cestách Leady a Bookingy. Čte se z hlavičky souboru, nepředpokládá se.
- **`W12` znamená dvě různé věci.** V `profil.md` je to programový týden (a bývá
  zastaralý), v `mereni.md` ISO kalendářní týden. V kódu se jmenují jinak,
  `programWeek*` proti `isoWeek`.

Signál, který platí pro většinu portfolia, se zvedne mezi systémové stavy
a uvede jednou. Bez toho by devět stejných řádků pohřbilo dva skutečné.

**Stav na obrazovce Klienti** počítá `beyond-stav-klienta.js`, sdílí ho web i mobil:

- **Pozornost**: něco klientovi dlužíme, od callu uplynulo víc než 7 dní, nebo je v chatu ticho víc než 5 dní.
- **Skvělý**: nic z toho neplatí a call byl nejvýš před 2 dny.
- **Pracuje**: všechno ostatní, míč je u klienta.

Týden programu se počítá od kick-off callu, ne od platby. Dluhy jsou otevřené
položky z `_action-items.md`. Návyky a podmíněné věci (`NOT_A_DEBT`
v `brain-index.js`) se nepočítají. Klik na číslo rozbalí seznam: Hotovo položku
odškrtne, Blbost ji odškrtne se značkou `(vyřazeno)`, aby ji další sync nenapsal
znovu, a obojí jde vrátit. Když poslední běh `wa-raw` skončil chybou nebo
klient nemá napojený chat, ticho se do stavu nepočítá a tabulka to napíše.

Klient s `Stav: Doběhl` negeneruje žádné signály a v mřížce sedí zvlášť. Zůstává
v `clients/aktivni/` (denní pully tam zapisují a historie se hodí), jen vypadne
z triáže. Znovuotevření je jedno slovo v `profil.md`.

---

## Agent: co dělá sám

Do tohohle commitu appka neplánovala nic, veškeré hodiny držel n8n a volal
dovnitř. To sedí na raw pully, které jen stahují, ale ne na práci, která
potřebuje brain repo a SDK session. Ty žijí tady, takže tu teď běží i hodiny.

`server/services/beyond-scheduler.js` je záměrně hloupý: jeden časovač, jedna
úloha v jednu chvíli, každá si sama řekne, jestli je na řadě. Žádná
souběžnost. Je to jeden stroj.

Běh spouští dvě věci: **hodiny** (každá úloha má rozvrh, z kódu nebo
z `system/ulohy.json` v brainu) a **událost** (zpráva na WhatsAppu, hotový
přepis, nový booking, doručené na `/api/beyond-events`). Události mají
přednost: tik nejdřív vyřídí, co čeká ve frontě, a teprve pak se dívá na
kalendář. Před každým během se brain pullne, aby viděl, co mezitím commitl
n8n, a po běhu se commitne a pushne, co běh změnil, pod jménem úlohy.

Deploy před restartem služby čeká, až nic neběží (viz [Deploy](#deploy)).
Kdyby se služba přesto restartovala uprostřed běhu, záznam by zůstal navždy
ve stavu „běží". Při startu se takové běhy uzavřou jako chyba s důvodem, ať
obrazovka Agent neukazuje fantoma.

| Úloha | Kdy | Co dělá |
|---|---|---|
| `registr-klientu` | denně 05:50 | Notion Clients 1:1 do `clients/_registr.json` (bez modelu) |
| `notion-raw` | denně 06:00 | Dashboard, cally a úkoly každého aktivního klienta do `raw/notion/*.json` (bez modelu) |
| `wa-raw` | denně 06:07 | Zprávy klientských skupin přes WAHA do `raw/whatsapp.json`, hlasovky jednou přepsané whisperem a přenášené dál (bez modelu) |
| `zpracuj-call` | každých 10 min, nebo událost `fathom` | Když v `raw/fathom/` přibude přepis novější než poslední zápis v `cally.md`, přepíše ho do zápisu, vytáhne sliby na obě strany a čísla z check-inu |
| `wa-check` | jen událost `waha` | Po dávce zpráv od klienta načte živé vlákno přes WAHA, doplní `whatsapp.md` |
| `sync-klientu` | denně 06:20 | Skill `sync-client all`, promítne noční raw vrstvu do kurátorských souborů |
| `pripomenout-hovor` | každých 10 min | Hodinu před hovorem pošle na Telegram, s kým je, co je otevřené a na co si dát pozor |
| `napsat-co-dluzime` | denně 07:10 | U slibů na naší straně zkusí rovnou napsat ten výstup do `workspace/drafty/`. Když nemá podklad, řekne, co chybí |
| `zalozit-soubory` | denně 07:30 | Aktivnímu klientovi bez `mereni.md` nebo `_action-items.md` je založí podle vzoru |
| `kpi-raw` | denně 06:30 | Z Beo (leady podle keyword workflow, nepřečtené, pipeline, platby) a Meta Ads (spend, konverzace) zapíše čísla týdne do `workspace/kpi/tydny/<YYYY-Www>.json`, v pondělí uzavře minulý týden. Jen čte, nic neposílá. Schéma v `server/services/beyond-kpi.js` a `workspace/kpi/README.md` |
| `ranni-brief` | denně 06:40 | Spočítá signály, napíše krátký brief, uloží do `workspace/reporty/` a pošle na Telegram |
| `pripravit-hovory` | denně 18:30 | Pro každý hovor do 36 hodin vygeneruje brief skillem `pre-call` do `workspace/briefy/` |
| `roadmap-check` | pondělí 08:00 | Plán proti realitě u všech aktivních klientů |
| `srovnat-profily` | pondělí 08:30 | Opraví „Aktuální týden" tam, kde se rozešel s datem startu |
| `uceni-review` | denně 21:00 | Projde dnešní běhy a obsah, který Tim schválil nebo zahodil; z toho, co se opakuje, navrhne patch skillu nebo zápis do paměti. Levnější model (`BEYOND_REVIEW_MODEL`, výchozí sonnet) |

Časy jsou v pásmu `BEYOND_TZ` (výchozí Europe/Prague), ne v pásmu stroje:
Tim v Thajsku dostane brief ve svých 06:40. Totéž pásmo řídí „dnes" u úkolů
a slova jako `zítra` v rychlém zadání (`server/services/beyond-time.js`).
Změna pásma je změna `.env` a restart, bez deploye.

Rozvrh každé vestavěné úlohy jde přepsat v `system/ulohy.json` (`rozvrh`),
bez deploye. Rozvrhy: `every`, `daily`, `weekly`, `cron` (pět polí), `at`
(jednou), `manual`. Parser je `server/services/beyond-schedule.js`.

Práce samotná není v kódu, je v brainu. Každá úloha je jen trigger plus prompt,
který předá práci některému z jedenácti skillů v `.claude/skills/`. Znamená to,
že se chování agenta mění editací markdownu, ne deployem.

**Tři pojistky:**

- **Nic neopouští brain.** Úlohy čtou repo a zapisují zpátky do něj. Git je
  auditní stopa i vrácení zpět. Cokoli, co by šlo ke klientovi, končí jako
  draft v `workspace/drafty/`, nikdy jako odeslaná zpráva.
- **Úloha bez práce nespotřebuje nic.** Než se sáhne na model, každá se zeptá
  sama sebe, jestli je co dělat, a hlasitě přeskočí.
- **Každý běh je vidět.** Obrazovka Agent ukazuje, co běh tvrdí, že udělal,
  a vedle toho git diff toho, co se skutečně změnilo. To jsou dvě různá
  tvrzení a záměrně se zobrazují zvlášť.

Vypnout jde jednotlivá úloha, všechno naráz (tlačítko Pozastavit) nebo celý
plánovač přes `BEYOND_SCHEDULER=0`.

### Vlastní úlohy: úloha je data, ne kód

`system/ulohy.json` v brainu drží vedle přepsaných rozvrhů i **vlastní
úlohy**: prompt, rozvrh, volitelně skill, kam doručit (`telegram`, `soubor`
do `workspace/reporty/`, `nic`), kolikrát (`repeat`), `continuity` (úloha
dostane svůj minulý výstup, aby nehlásila totéž) a `noAgent` (text se
doručí doslova, bez modelu, na připomínky). Jednorázová úloha se po běhu
sama vypne. Odpověď `[TICHO]` znamená nic nedoručovat.

Zakládá je nástroj `beyond_schedule` z chatu nebo Telegramu („za tři dny mi
připomeň, jestli Honza poslal metriky"), nebo `POST /api/beyond/velin/agent/tasks`.
**Uvnitř naplánovaného běhu je plánování vypnuté** (ochrana proti rekurzi).
Každá změna souboru je commit v brainu, takže historie úloh je v gitu.
Kód: `server/services/beyond-tasks.js`.

### Události: reagovat, ne pollovat

`POST /api/beyond-events/<cesta>` je dveře pro cizí systémy. Cesty jsou
v brainu v `system/udalosti.json`; každá říká:

- **auth**: `secret` (hlavička, výchozí `X-Beyond-Secret`), `hmac` (podpis
  těla, `sha256`/`sha512`, hex i base64), `standard-webhooks`. Secret se
  bere z env proměnné pojmenované v `secretEnv`, nebo z `BEYOND_EVENT_SECRET`.
  Ověřuje se na syrových bajtech, proto je router namountovaný před JSON
  parserem.
- **events** + `eventField`/`eventHeader`: které události bere.
- **filters**: deklarativní (`equals`, `notEquals`, `in`, `contains`,
  `exists`, `regex`) nad tělem.
- **coalesce**: `key` (šablona), `windowSeconds`, `maxWaitSeconds`. Klient,
  který pošle šest zpráv za minutu, vyrobí jeden běh, až se dávka usadí.
- **job** a **context**: kterou úlohu spustit a co jí předat. Šablony
  `{a.b.c}` berou hodnoty z těla; kontext je pro model data, ne instrukce.

Duplicitní doručení (id z hlavičky, jinak hash těla) se hodinu ignoruje.
Fronta je v SQLite (`beyond_events`), restart nic neztratí. Odpověď je hned:
202 zařazeno nebo slito, 200 ignorováno, 401/404/429 když se volat nemělo.

Zapojení zdrojů:

| Zdroj | Jak | Poznámka |
|---|---|---|
| WAHA | webhook `message` na `/api/beyond-events/waha`, HMAC sha512 v `X-Webhook-Hmac` | klíč = `WHATSAPP_HOOK_HMAC_KEY` ve WAHA i `BEYOND_EVENT_SECRET_WAHA` tady; filtr jen skupiny, jen cizí zprávy |
| Fathom | n8n workflow Fathom Calls po commitu přepisu zavolá `/api/beyond-events/fathom` s `X-Beyond-Secret` | přepis musí být v repu dřív, než agent běží; proto přes n8n, ne přímo z Fathomu |
| Cal.com | webhook `BOOKING_CREATED`, `BOOKING_RESCHEDULED` na `/api/beyond-events/calcom`, podpis `X-Cal-Signature-256` | secret = `BEYOND_EVENT_SECRET_CALCOM` |
| cokoliv | `/api/beyond-events/n8n` s tělem `{"job": "...", "context": {...}}` | obecné přeposlání |

Aby sem webhooky došly, musí mít stroj veřejnou adresu:
`scripts/setup-cloudflared.ps1` postaví Cloudflare Tunnel jako Windows
službu. Bez tunelu jde všechno dál po starém (polling), jen pomaleji.
Kód: `server/services/beyond-events.js`, `server/routes/beyond-events.js`.

### Nástroje agenta nad appkou

Každý běh (chat, Telegram, úloha) dostane in-process MCP server `beyond`
(`server/services/beyond-agent-tools.js`), připojený v `attachBeyondLayer`
v `claude-sdk.js`:

| Nástroj | Co |
|---|---|
| `beyond_schedule` | list, create, update, pause, resume, remove, run úloh |
| `hledej_historii` | fulltext nad historií všech konverzací (SQLite FTS5, bez modelu) |
| `pamet` | add, replace, remove v paměti agenta; tvrdý limit znaků |
| `skill_manage` | list, view, patch, create: návrh změny skillu nebo pravidla, čeká na schválení |

### Paměť agenta

`system/pamet-agenta.md` (2 200 znaků, o práci) a `system/tim.md` (1 375
znaků, o lidech). Obojí jde celé do system promptu každého běhu, zmražené
na začátku session (kvůli prompt cache). Limit hlídá nástroj: když je plno,
odmítne a vrátí seznam, agent musí sloučit nebo odebrat. Zápis = commit.
Fakta o klientech sem nepatří. Kód: `server/services/beyond-memory.js`.

### Historie konverzací

Každá zpráva, která projde SDK (chat, Telegram, úlohy), jde do SQLite
`beyond_messages` s FTS5 indexem (`server/services/beyond-history.js`).
Hledání je lexikální s hrubým odseknutím českých koncovek („miniatura"
najde „miniaturu"). Odvozená data, mimo git, po 180 dnech se mažou.

### Návrhy do mozku

Agent smí navrhnout změnu `.claude/skills/*.md` a `system/*.md` (ne paměti
a ne úloh, ty mají vlastní nástroje). Návrh je celý nový obsah souboru plus
věta proč; čeká v `beyond_mozek`, Velín ukáže rozdíl, schválení zapíše
a commitne, zahození smaže. Když se soubor mezitím změnil, schválení odmítne
místo přepsání. Kód: `server/services/beyond-mozek.js`.

### Stav běhu a incidenty

Každá úloha má `last_status` (`ok`, `skipped`, `error`, `delivery_failed`,
`blocked_config`) a sérii selhání. Po třech selháních po sobě odejde jedno
hlášení na Telegram (`BEYOND_TG_ERROR_CHAT_ID`, jinak všem), připomínka po
šesti hodinách, úspěch sérii vynuluje. Chyba doručení a chyba běhu jsou
dvě různé věci a v logu se liší.

### Velín ráno: úkoly

Domovská obrazovka je od 21. 9. 2026 jeden seznam úkolů, hovory a „pozor"
vpravo, klienti pod tím (`velin/VelinPage.tsx`, styly `.bb-uk*`). Úkol má
prioritu 1 až 4 (barva kroužku, Todoist), stav (nic, pracuje se, hotovo:
levé kliknutí hotovo, pravé pracuje se), vlastníka (profilovka z Mission
trackeru v `public/avatars/<key>.jpg`), kdo ho zadal (člověk nebo agent),
klienta, termín a případně **přípravu**: co k němu brain nachystal.

Úkoly žijí v brainu v `workspace/ukoly.json` (`server/services/beyond-ukoly.js`),
takže je agent čte i zakládá stejně jako všechno ostatní (nástroj `ukoly`).
Návrhy do mozku (`beyond_mozek`) a návrhy obsahu se do souboru nekopírují:
`GET /api/beyond/velin/ukoly` je skládá za běhu jako úkoly s přípravou
(`mozek:<id>`, `obsah:<id>`), jejich stav „pracuje se" je ve `stavy`. Hotové
úkoly starší 14 dní maže každý zápis do seznamu, zůstávají v gitu. Když je
`ukoly.json` poškozený (konflikt po pullu), změny se odmítnou, dokud ho někdo
neopraví, aby ho nepřepsaly prázdným seznamem. Úloha
`napsat-co-dluzime` zakládá úkol s přípravou `podklad` (odkaz na draft).

Rychlé zadání (`POST /ukoly` s `quick`) rozumí `p1` až `p4`, `dnes`,
`zítra`, dnům v týdnu, datu `25.9.`, jménům klientů i ve skloněném tvaru
(Pavlovi, Markovi) a `@štěpán`. Výchozí vlastník je `BEYOND_DEFAULT_OWNER`
(jinak první v rosteru).

### Po callu: zápis pro klienta a Notion

`zpracuj-call` má od 21. 9. 2026 tři kroky. Kurátorský zápis do `cally.md`
(sliby, čísla, vlajky). Pak skill `coaching-call-notes` napíše klientský
zápis do `workspace/zapisy/<datum>-<slug>.md` (úkoly klienta jako checkboxy
nahoře, cíl, závěry, co dostane od nás) a `beyond-notion.js` ho pošle do
Notionu: doplní řádek v klientově Coaching Calls (ten, co n8n založil jako
„Z Fathomu", jinak nový) s obsahem stránky a odkazem na Fathom, a z checkboxů
založí řádky v klientově databázi Úkoly (stav Nezahájeno, typ Úkol, týden po
callu počítaný od prvního callu, termín jen když na callu padl). Předtím
porovná úkoly s tím, co už klient v databázi má, i jinými slovy, a pokryté
nezaloží. Do kolonky s prioritami na dashboardu se od 17. 12. 2026 nepíše. Sliby z „Co dostaneš ode mě" jsou úkoly
na Velíně. Bez `BEYOND_NOTION_TOKEN` se Notion přeskočí, zápis v brainu
zůstane a marker `<!-- notion:<id> -->` na konci souboru říká, že už tam je.

### Zprávy klientům brain sám nepíše

Návrhy zpráv (úloha `napsat-navrhy`, shrnutí po callu, návrh odpovědi po
zprávě na WhatsAppu, nástroj `zprava`, fronta na Velíně) jsou od 23. 12. 2026
zrušené. Tabulka `beyond_proposals` v databázi zůstala jako historie, nic ji
nečte. Zpráva vznikne, jen když si o ni člověk řekne v chatu, a odesílá se
přidržením v kartě (`WhatsAppActionCard.tsx`).

Klíč k WhatsAppu se bere z `BEYOND_WAHA_URL` a `BEYOND_WAHA_API_KEY`, a když
nejsou, přečte se z WAHA MCP záznamu v `~/.claude.json`, který na stroji stejně
už je.

### Doručování na Telegram

Brief a připomínka hovoru chodí přes `beyond-telegram.js` stejným způsobem jako
WhatsApp: server pošle text, který vznikl, beze změny. Potřebuje
`BEYOND_TG_BOT_TOKEN` a `BEYOND_TG_CHAT_ID`. Bez nich se brief pořád napíše do
`workspace/reporty/`, jen nedorazí na telefon, a v logu běhu je napsané proč.

---

## Obsah z přepisů: co se smí brát

Přepisy v `raw/fathom/` mají označené mluvčí (`[00:15] TIM:` proti
`[00:18] Jakub Bolek:`) a v hlavičce seznam účastníků. Díky tomu je pravidlo
vynutitelné v kódu, ne jen slibem.

**Bere se jen naše řeč.** Hlasy klientů, jejich názory a otázky se do obsahové
knihovny nedostanou vůbec. Není to opatrnost navíc: hodnota je v tom, co Tim
na callech opakovaně vysvětluje, ne v tom, co se ptá klient.

Prakticky to znamená, že těžba momentů filtruje repliky podle mluvčího a
klientskou stranu zahodí ještě před tím, než se text dostane k modelu.
Souhrny z Fathomu (sekce „Key Takeaways") jsou psané o hovoru jako celku,
takže do obsahu nejdou, jen do klientského zápisu.

#### Telegram bot v appce

`server/services/beyond-telegram-bot.js` dělá long polling (`getUpdates`)
a každou zprávu předá `askAgent` ve `services/beyond-agent-query.js`, což je
totéž jádro, které obsluhuje `/api/beyond-agent/query`. Zapíná se
`BEYOND_TG_POLLING=1` a je to výhybka: Telegram dovolí botovi buď webhook,
nebo polling, takže start smaže webhook a n8n Telegram Inbound přestane
dostávat zprávy. Offset je v SQLite (`beyond_kv`), restart nic neztratí.
Hlasovky přepisuje `system/scripts/transcribe-voice.*` z brainu, náhradně
OpenAI Whisper. Allow list `BEYOND_AGENT_ALLOWED_TG_USERS` platí i tady.

#### Sync po klientech

`sync-klientu` a `roadmap-check` běží jako jeden tah agenta na klienta,
`BEYOND_SYNC_PARALLEL` (výchozí 2) najednou. Každý tah končí řádkem JSON
(`zmena`, `shrnuti`, `navrh`), který se parsuje; kdo ho nedodá, počítá se
jeho text. Jeden zmatený klient tak neshodí ostatní a návrhy vlajek pro
Tima se sbírají na konec souhrnu. Helper `forEachClient` v `beyond-jobs.js`.

#### Raw vrstva v appce

`server/services/beyond-raw.js` nahrazuje n8n workflow Registr klientů,
Notion Raw Puller a WhatsApp Raw Puller. Soubory i tvary jsou stejné, skill
`sync-client` nepozná rozdíl. Potřebuje `BEYOND_NOTION_TOKEN` (integrace
s přístupem k Clients 1:1 a dashboardům) a WAHA klíč. Bez tokenu úlohy
přeskočí a n8n může běžet dál; jakmile token je, n8n pully vypnout, jinak
se oba commitují střídavě.

Co v n8n zůstává i potom: Fathom Calls (přepis do `second-brain/_raw` a do
`cally.md`, plus přeposlání události `/fathom`), IG stories, týdenní
check-in. Ty se přesunou, až bude důvod.

WhatsApp a nula zpráv: WAHA na engine NOWEB zná jen zprávy, které přišly od
spárování. Skupina, ve které od té doby nikdo nepsal, vrátí nula, a to není
chyba pullu. Plná historie jde stáhnout jen s `WHATSAPP_NOWEB_STORE_FULLSYNC=True`
na straně WAHA a novým spárováním.

#### Agentní endpoint

`POST /api/beyond-agent/query` řeší několik věcí, které stojí za zapamatování:

- **Idempotence** podle `(telegramChatId, telegramMessageId)`. Telegram opakuje
  webhook po 60 s; bez toho SDK běželo na stejný vstup dvakrát.
- **Reset po nečinnosti** (výchozí 1 h). Bez něj JSONL jednoho Telegram vlákna
  roste donekonečna a každý tah platí plný `cache_creation`.
- **202 hned**, odpověď doručí sám do Telegramu. Obchází to 100s limit
  Cloudflare, takže žádná 524 a žádný retry.
- **`[TG]` prefix** u všeho, co skončí v Telegramu, aby brain CLAUDE.md
  přepnulo z markdownu na Telegram HTML.

---

## Preview bez backendu

Pro design iterace bez auth a WS: `/__preview/welcome`, `/__preview/chat`,
`/__preview/sidebar`, `/__preview/shell`, `/__preview/all`.

---

## Nastavení z appky

Obrazovka Agent má sekci „Napojení a klíče": každý klíč z tabulky níže jde
zadat tam a hodnota uložená v appce (`beyond_settings` v SQLite,
`server/services/beyond-settings.js`) přebíjí `.env`. Při startu i po uložení
se kopíruje do `process.env`, takže zbytek kódu čte pořád jen env. Tajné
hodnoty se do prohlížeče vrací zkrácené. Dvě věci chtějí restart služby:
`BEYOND_TG_POLLING` (bot se sice po uložení spustí, ale vypnutí platí až po
restartu) a `BEYOND_SCHEDULER`.

## Spotřeba a podíl brainu

Obrazovka **Spotřeba** stojí na dvou zdrojích. „Kam šly tokeny" je z SDK: každý
tah zapíše řádek do `beyond_usage` s cenou, jakoby jel na API, a s tím, odkud
běžel (chat, úloha, Telegram). „Kolik zbývá z účtu" je z účtového endpointu
Claude, stejné číslo jako `/usage`.

Procenta na účtu jsou ale **celý subscription**, ne jen brain — vedle brainu
tam běží i tvůj vlastní Claude Code a Claude app. Appka si proto z metru učí
`% za dolar` (kalibrace v `server/services/beyond-usage.js`): z pětiminutových
vzorků hledá intervaly, kdy běžel jen brain, a z nich odhadne, jaký kus
procent patří brainu. `ostatní` v panelu je zbytek, který appka nevidí
(Claude web/app, stroj bez reportéru).

Aby se tvůj Claude Code dal odečíst, běží na každém stroji, kde ho používáš,
malý reportér [`scripts/claude-usage-reporter.mjs`](scripts/claude-usage-reporter.mjs):
posčítá usage z lokálních transcriptů v `~/.claude/projects` a pošle ho na
`POST /api/beyond-agent/usage` (autorizace `x-beyond-agent-token`, tedy
`BEYOND_AGENT_TOKEN`). Tam se uloží do `beyond_external_usage` a panel ho
ukáže jako „ty". Bez reportéru se kalibrace pořád snaží, ale brain se může
jevit vyšší, protože se do „čistých" intervalů počítá i tvoje souběžné použití.

Reportér se pouští z `launchd` (macOS) nebo Task Scheduleru (Windows) každých
5 minut; návod je v hlavičce skriptu. Proměnné `BEYOND_URL`, `BEYOND_AGENT_TOKEN`
a volitelně `BEYOND_MACHINE` (jméno stroje v panelu).

---

## Env

Kompletní seznam je v [`.env.example`](.env.example), tohle jsou ty, na kterých
záleží:

| Proměnná | K čemu |
|---|---|
| `SERVER_PORT`, `VITE_PORT`, `HOST` | porty a bind |
| `BEYOND_BRAIN_PATH` | cesta k brain repu; bez ní `~/Documents/GitHub/beyond-brain` |
| `BEYOND_AGENT_TOKEN` | sdílený secret pro `/api/beyond-agent` (dotazy i ingest usage z reportéru), je to credential |
| `BEYOND_AGENT_ALLOWED_TG_USERS` | allow list Telegram ID, prázdné = kdokoli s tokenem |
| `BEYOND_TG_BOT_TOKEN` | doručení odpovědi a průběhu do Telegramu |
| `BEYOND_TG_CHAT_ID`, `BEYOND_TG_ERROR_CHAT_ID` | kam chodí briefy a připomínky, kam chyby |
| `BEYOND_EVENT_SECRET_*`, `BEYOND_EVENT_SECRET` | secrety cest v `system/udalosti.json` |
| `BEYOND_REVIEW_MODEL` | model pro večerní `uceni-review`, výchozí sonnet |
| `BEYOND_NOTION_TOKEN` | raw pully z Notionu (registr, dashboardy, cally, úkoly) |
| `BEYOND_TG_POLLING` | `1` = Telegram bot v appce místo n8n |
| `BEYOND_AGENT_IDLE_RESET_MS` | reset session po nečinnosti, `0` vypne |
| `BEYOND_AGENT_IDEMPOTENCY_MS` | okno pro deduplikaci, `0` vypne |
| `BEYOND_N8N_HEALTH` | zelená tečka stavu n8n |
| `CONTEXT_WINDOW`, `VITE_CONTEXT_WINDOW` | velikost kontextu |

---

## Deploy

`.github/workflows/deploy.yml`, self hosted runner na Windows stroji. Push do
`main` udělá:

1. `git fetch` + `git reset --hard` na pushnutý commit
2. `npm ci` jen když se hnul lockfile
3. `npm run typecheck`
4. `npm run lint`
5. `npm run build:client` + `npm run build:server`
6. čeká, až `/health` hlásí `busy: { chats: 0, job: null }`, tedy žádná
   rozepsaná odpověď v chatu ani běžící úloha (max 10 minut, pak restart
   i tak)
7. `Restart-Service BeyondBrainApp`
8. poll `/health`, dokud neodpoví (max ~60 s)

Cokoli z 3 až 5 spadne, služba se nerestartuje a běží dál stará verze. Když
služba nastartuje, ale `/health` neodpoví, run spadne — crash loop se nedá
přehlédnout.

Přepsatelné strojovými env proměnnými na runneru: `BEYOND_APP_DIR`,
`BEYOND_SERVICE_NAME`, `BEYOND_HEALTH_URL`.

Runner se zakládá jednorázově přes `scripts/setup-actions-runner.ps1`
(spustit jako správce).

---

## Licence

AGPL-3.0-or-later, dědí z claudecodeui upstreamu. Beyond Brain doplňky jsou pod
stejnou licencí.


## Google kalendář

Appka čte z Googlu společný Beyond kalendář a k němu Timův vlastní kalendář Tim
Creator (`ownCalendarBookings`, přes připojený Google účet, jen ke čtení). Z něj
bere jen hovory s klientem z brainu, nic soukromého server neopustí. Na
Velíně (Hovory dnes → Napojit kalendář) se vloží jeho tajná adresa ve formátu
iCal; uloží se jako `BEYOND_ICS_BEYOND` v nastavení appky, adresu vidí vlastník
kalendáře. `server/services/beyond-kalendar.js` feed každých pět minut stáhne,
rozbalí jednoduchá opakování (denně, týdně s dny, interval, until, count,
EXDATE) a jako hovor bere schůzku s dalším účastníkem nebo s odkazem na
meet, zoom a podobně. `beyond-calls.js` ho sloučí s Cal.com; stejný hovor
z obou zdrojů se ukáže jednou, Cal.com má přednost. Žádný Google projekt ani
OAuth, adresa nevyprší; když ji člověk v Googlu resetuje, vloží novou.

Kdo schůzku vede, se pozná podle toho, kdo z nás je pozvaný účastník
(`tim@creationwithtim.com`, `stepan.kakes1@gmail.com`), bez ohledu na jeho
odpověď. Událost bez dalšího účastníka a bez odkazu je blok: ukáže ji jen
obrazovka Hovory, úlohám (briefy, připomínky) se nepředává. Celý systém
kalendářů popisuje `system/kalendare.md` v brainu.

## Plánování schůzek přes Google

Čtení zůstává přes iCal, zápis jde přes jeden Google účet, Timův, protože Meet
platí ten, kdo ho vytvoří, a licence je jedna. `server/services/beyond-google.js`
drží refresh token v nastavení (`BEYOND_GOOGLE_*`), jiný účet při povolení odmítne.
Klient je v Google Cloud projektu Beyond Brain typu Internal, redirect je
`<BEYOND_PUBLIC_URL>/api/beyond-google/callback`, bez `BEYOND_PUBLIC_URL`
`https://brain.growbeyond.cz`. Povoluje se na Velíně v řádku Plánování.

Agent na to má nástroj `kalendar` (volno, seznam, vytvor, uprav, zrus). Kalendář
se hledá podle názvu. Kolize se počítá z Beyond kalendáře a jen pro stejného
mentora, nepřiřazená událost blokuje oba. Kolize zápis zastaví, pozvánky jdou jen
s `poslat_pozvanky`, naplánované běhy smí jen číst. U schůzky, kterou vede Štěpán,
vzniká místnost přes Meet API (otevřená, Štěpán co-host), protože role přidá jen
aplikace, která místnost vytvořila; když to nejde, Meet udělá kalendář a co-host se
vrátí jako ruční krok.


## Content planner

Náš plán publikací, přesunutý z notionové databáze „Kalendář publikací“ v Beyond
HQ. Karty i se skripty jsou v `workspace/obsah/planner.json` v brainu, kód je
`server/services/beyond-planner.js`, agent na to má nástroj `planner`. Pole a
stavy odpovídají Notionu. Klientské plannery zůstávají v Notionu.

Web i mobil kreslí stejná komponenta `src/planner/Planner.tsx` (Fáze, Kalendář,
Návrhy brainu, panel Jak to funguje). Board ukazuje `SLOUPCE` z `model.ts`:
Reels nápad a YouTube nápad zvlášť jako v Notionu, pak fáze z `FAZE`, a Opravit je
Review se štítkem. Data drží stavy z Notionu beze změny. Sloupec nápadu určuje
i platformu, takže přetažení mezi nápady mění stav i platformu a přepnutí
platformy v detailu přesune nápad do druhého sloupce. Detail karty má nahoře cestu fázemi, pod ní Vydání
(den, platforma, Instagram), Zadání, Podklady a skript. Stav příspěvků na Instagram
se načítá jedním dotazem za všechny karty a ukazuje se i na kartách a v kalendáři. Liší se jen tahání myší na webu a obal detailu: panel na webu,
spodní list na telefonu. Změna chování se tak dělá na jednom místě.

Při prvním startu bez souboru se karty načtou z Notionu samy (`importOnFirstStart`),
potom jde import spustit `POST /planner/z-notionu`. Přidá jen karty, které tu ještě
nejsou, a existující nepřepisuje. Do Notionu se nezapisuje nic. Karty s názvem
„Sloučeno, smazat“ bez stavu a prázdné stránky se nepřenáší. Schválený návrh brainu
(`PATCH /obsah/:id` se `state: schvaleno`) založí kartu právě jednou, podle `obsahId`.

**Skript karty** je `src/planner/ScriptEditor.tsx` (Tiptap): píše se rovnou do stránky, markdown
není vidět, ale v `text` zůstává. Ukládá se samo a jen po skutečné změně. Detail na webu má adresu
`/obsah/<id>` a jde roztáhnout na celou plochu (volba v `bb.planner.wide`).

**Vnitřní karty appky** drží `src/components/beyond/useTabs.ts`. Cmd/Ctrl klik na cokoli, co naviguje,
otevře novou kartu, se Shiftem na pozadí. Adresa je vždy adresa aktivní karty, id karty nese záznam
historie. Obrazovky na pozadí zůstávají mountované a přes `usePane()` vědí, že nemají načítat ani
poslouchat klávesy. Chat je mountovaný jen jeden, přepnutí na kartu s jiným chatem ho otevře znovu.

**Vydání na Instagram přes Beo.** Detail karty (mimo YouTube) má blok Instagram
(`src/planner/Instagram.tsx`): soubory, cover reelu, čas a popisek. Jedno video
je reel, jedna fotka foto, víc souborů carousel. Prohlížeč si od serveru vezme
podepsané adresy (`POST /planner/instagram/nahrani`) a nahraje soubory rovnou do
úložiště Bea, pak `POST /planner/:id/instagram` naplánuje příspěvek. Vydává Beo
(cron každou minutu, `src/lib/instagram/publikace.ts` v beo-saas). Server mluví
s Beem přes `server/services/beyond-beo-publikace.js` s klíčem
`BEYOND_BEO_API_KEY` (MCP klíč z Bea), ten se do prohlížeče nedostane. Co vyšlo,
přepne kartu na Vydáno. Účet musí mít v Beovi povolené publikování (Nastavení,
Instagram, Povolit publikování, jen pro správce platformy).

## Obsah pro Instagram

Osa `workspace/obsah/osa.json` v brainu (reel = moment z callu se sekundami,
story = sekvence ve Story Studiu; stavy navrh → schvaleno → natoceno →
zverejneno, zahozeno). Agent do ní píše jen nástrojem `obsah`. Úlohy:
`obsah-momenty` (každých 10 min, jeden přepis bez momentů za běh, sonnet,
bez konektorů) a `obsah-stories` (7:30, opus, jen konektor Story Studio;
`render_sequence` vrátí veřejné JPEG, které se ukážou na Velíně, v Obsahu i
v chatu). Každá úloha dostane jen konektory, které jmenuje (`JOB_MCP` v
beyond-jobs.js), ať se schémata nástrojů neposílají s každým krokem.

**Střih výseku:** Fathom share link má HLS stream `<share>/video.m3u8`, bez
přihlášení. `beyond-clip.js` z něj ffmpegem (`BEYOND_FFMPEG`, jinak kopie v
brainu `system/bin/**/ffmpeg.exe`, jinak PATH) vystřihne sekundy z položky do
`~/.cloudcli/clips/<id>.mp4`. Střih spustí schválení reelu, změna sekund
nebo tlačítko v Obsahu; přehrání a stažení jde přes
`GET /api/beyond/velin/obsah/:id/clip`. Video se do gitu nedává.

Story Studio uvnitř brainu (záložka Stories) se otevírá přes
`GET /api/beyond/velin/studio`, který z konektoru vezme klíč a složí
přihlašovací odkaz Story Studia (`/api/auth/login?key=`).

## Editor souborů (3.10.2026)

Jeden editor (`src/components/beyond/editor/FileEditor.tsx`) pro boční panel
náhledu, jeho režim na celou obrazovku a čtečku v Souborech. Režimy Číst, Psát,
Půl na půl (jen na celé obrazovce). Ukládá samo vteřinu po psaní, Cmd+S hned;
každé uložení nese mtime, ze kterého se vycházelo, takže soubor přepsaný agentem
mezitím editor ohlásí (409) a nabídne načíst novou verzi nebo přepsat. Odškrtávání
checkboxů funguje i v režimu Číst. Skripty na reels žijí v `workspace/reels/`
(tlačítko plus v Souborech, šablona hook, tělo, závěr). Panely (`.bb-sheetscrim`,
`.bb-sheet`) nesmí mít `backdrop-filter`: rozmazání pod scrollujícím panelem
dělalo cukání. Chyba o vypršelém přihlášení Claude v chatu ukáže tlačítko, které
otevře terminál s `claude /login` (událost `beyond:open-claude-login`, také v Nastavení).

## KPI (15.10.2026)

Obrazovka `/kpi` (sidebar KPI, na mobilu Více > KPI) čte `GET /api/beyond/velin/kpi` (`server/services/beyond-kpi.js`, cache 60 s, `?force=1` obejde). Tři zdroje: cíle `workspace/kpi/cile.json` (ručně), týdenní soubory od úlohy `kpi-raw` (Beo a Meta Ads přes MCP `beo`, `meta-ads`) a Cal.com živě (ICP cally = typy událostí z `cile.json` → `cally.udalosti`, výchozí `strategicky-hovor`, `webinar-2030-hovor`; no show z `attendees[].absent`). Neznámé je `null`, v grafu mezera, na dlaždici „chybí data". Aktuální týden se barví podle tempa (cíl krát uplynulé dny, `src/kpi.ts` pro web i mobil), jinak by každé pondělí svítilo červeně.

## Mobilní appka (4.11.2026)

Zkušební PWA na `/m`, oddělený balík v `src/mobile/` (asi 85 kB gzip na start,
desktop se nenačítá). `src/main.jsx` jen rozhoduje, který balík se stáhne; desktop
začíná v `src/desktop-entry.jsx`. Appka přidaná na plochu telefonu míří na `/` a
přesměruje se na `/m`, `/?desktop=1` to pro dané spuštění vypne.

- **Obrazovky:** pět tabů (Dnes, Chaty, Klienti, Hovory, Více). `Today.tsx`,
  `TaskDetail.tsx`, `Chats.tsx` + `Chat.tsx`, `Clients.tsx`,
  `Calls.tsx`, `More.tsx` (Návrhy, Obsah, KPI, Soubory jen ke čtení, nastavení).
  Správa agenta, konektorů a týmu, Google a ICS, úpravy souborů a stříhání klipů
  zůstávají v plné verzi. Stejně tak vnitřní karty (Cmd klik) a roztažení karty obsahu
  na celou plochu, na telefonu je karta spodní list.
- **Společná logika s webem:** `src/klienti.ts` (etapy, řazení podle stavu, počítání dnů,
  odklikávání dluhů), `src/hovory.ts`, `src/kpi.ts` (barva čísla podle tempa), `src/rutiny.ts`,
  `src/planner/`. Tvary klienta z API bere `mobile/types.ts` z `velin/api.ts`. Změna pravidla
  patří tam, ne do jedné z obrazovek.
- **Klienti:** místo tabulky řádek s týdnem, etapou, posledním a dalším callem. Čísla Dlužíme
  a Dluží vpravo otevřou list k odklikání (`Debts.tsx`), stejný seznam je v detailu pod Sliby.
  Nástěnka Etapy (`Etapy.tsx`) ukazuje jednu etapu a přepíná se nahoře, obaly karet se
  nekreslí, protože odkazy na ně z Notionu vyprší dřív než data v telefonu. Další hovor a
  poslední call jsou jen v odpovědi `/board`, detail klienta je v `/client/:slug` nemá.
- **Odkazy na soubory** v odpovědích a poznámkách otevře čtečka v appce (`/m/soubory?p=`),
  umí text a obrázky.
- **Komponenty:** tab bar, přepínače a tlačítka z knihovny `glisse`. Horní lišta je
  plná barva bez `backdrop-filter`: na skutečném iPhonu rozmazával i vlastní obsah
  lišty (v simulátoru to vidět nebylo). Čára pod ní se ukáže až po odscrollování
  (`.is-scrolled`).
- **Horní blur:** kreslí ho iOS 26+ asi 40 bodů pod průsvitnou stavovou lištou a stránka
  ho nevypne (WebKit 301994, 317153). Proto `apple-mobile-web-app-status-bar-style`
  `default`, iOS ho čte jen při přidání na plochu. Starší instalace mají inset 62 a
  `--m-top` je odsune pod rozmazané pásmo, nové mají inset 0 a žádné odsazení.
- **Sklo:** kulaté ikony v lištách a plovoucí pole chatu, tokeny `--m-glass*` v `.m-root`.
- **Listy:** `Sheet` jde portálem do `.m-root`, jinak zůstane pod navbarem.
- **Klávesnice:** `MobileApp.tsx` srovnává `visualViewport.height` s největší
  naměřenou výškou, ne s `innerHeight`, ten se v režimu z plochy mění s ní.
- **Zprávy lidem:** odeslání přes WhatsApp v chatu jde podržením,
  bez volby "vždy povolit".
- **Rychlost:** kostra a písma ze service workeru, data hned z localStorage
  (`store.ts`) a potichu dohnaná ze serveru, taby zůstávají v DOMu i se scrollem,
  animace jen `transform` přes Web Animations, chat scrolluje `column-reverse`.
- **Navigace:** `router.ts` + `Stack.tsx`, swipe zpět od levého okraje.
- **Ukázka bez serveru:** `/m?ukazka`, data v `ukazka.ts`.

**Push:** `pushToEveryone` / `pushToUser` v `notification-orchestrator.js` berou
`{title, body, url}`, klepnutí otevře `url`. Posílá se ranní brief, připomínka
hovoru a konec běhu chatu. Service
worker cíl navíc uloží do cache, appka si ho vyzvedne i po studeném startu.
Zapíná se v `/m/vice`, na iPhonu jen z appky na ploše. VAPID `subject` musí být
platná adresa, Apple jinak push odmítne (`BEYOND_VAPID_SUBJECT`).

**Zámek závislostí:** `npm install` na Macu přepíše `package-lock.json` tisíci
změn a může rozbít `npm ci` na Windows. Novou závislost do něj dopisuj cíleně.

## Widget na plochu

PWA nemůže mít vlastní widget, proto úkoly na dnešek ukazuje skript `public/brain-widget.js` v appce Scriptable. Návod a klíč jsou v appce (Více > Widget na plochu, `/m/widget`). Klíč je osobní, ukáže se jednou a v `widget_keys` je jen jeho hash. API `/api/widget` umí jen číst, přidat a odškrtnout úkoly dané osoby a stojí mimo přihlášení. Klepnutí na kolečko spustí skript, ten úkol odškrtne a zavře se; widget se překreslí, až mu to dovolí iOS.

Klientská appka (repo beyond-klient) se přes `POST /api/klient/call` ptá na nejbližší call klienta podle jeho e-mailu. Má vlastní klíč `BEYOND_KLIENT_KEY` (Přístupy, Kalendář) a dostane jen začátek, konec a odkaz. Klíče ke kalendářům zůstávají tady.

## MCP server: brain v Claudu a ChatGPT

Adresa `https://brain.growbeyond.cz/mcp` se v Claudu nebo ChatGPT přidá jako vlastní konektor. Každý se přihlásí svým účtem do brainu a appka pak jedná jeho jménem: bez udaného vlastníka čte a zakládá jeho úkoly, úkoly ostatních vidí a upravuje stejně jako ve Velíně. Účet, který není v rosteru (`beyond-people.js`), připojit nejde.

- **Úkoly** (`server/services/beyond-mcp-server.js`, každé připojení): `list_tasks`, `create_task`, `create_tasks`, `update_task`, `complete_task`, `delete_task`, `team_and_clients`. Všechny jdou přes `beyond-ukoly.js`. Úkol s vlastníkem `all` patří všem. Návrhy do mozku a obsahu v seznamu nejsou, `waiting` jen řekne kolik jich v appce čeká.
- **Čtení** (jen když ho člověk při přihlášení povolí, oprávnění `cteni`): `client_overview`, `list_calls`, `search_brain`, `read_document`. Nic nemění a nic neposílají. Hledání je v `beyond-brain-search.js`: slova v markdownu, bez modelu a bez indexu na disku. Které složky jsou vidět, říká `AREAS`; smlouvy, faktury, `system/` a `raw/` ne.
- Připojení z doby před 23. 12. 2026 mají jen úkoly. Kdo chce čtení, konektor odpojí a připojí znovu.
- Odpovědi jsou bez odsazení a prázdná pole se vynechávají, ať nestojí kontext.
- **Přihlášení** (`server/routes/beyond-mcp-server.js`): OAuth 2.1 s PKCE, appka se registruje sama, souhlas je na `/oauth/authorize`. Tabulky `mcp_oauth_*`, kódy a tokeny jen jako hash, kód platí jednou a 10 minut, přístup 12 hodin, obnova 90 dní a pokaždé se vymění. Vypnutý účet ztrácí přístup hned. Špatné heslo jde zkusit 10krát za 15 minut z jedné adresy (`utils/attempt-limit.js`).
- **Odpojení**: Konektory, dole Brain v Claudu a ChatGPT.
- `BEYOND_PUBLIC_URL` musí sedět s veřejnou adresou, jinak appky připojení odmítnou.
- `beyond-mcp.js` je opačný směr: konektory, které používá brain.

Testy: `npx tsx --tsconfig server/tsconfig.json --test server/routes/beyond-mcp-server.test.ts`

## Co hlídat u klienta

Signály z `brain-signals.js` se počítají z dat, takže se nedají odškrtnout přímo. Člověk o nich rozhoduje: Vyřešeno schová položku, dokud je její `stopa` stejná (sliby, den poslední zprávy), Připomenout za týden ji schová na týden. Rozhodnutí jsou ve `workspace/hlidani.json`, sdílí je tým a respektují je i úlohy, protože `signalsForClient` schované vrací zvlášť v `hidden`. Položky s `actor: agent` se nepočítají do čísla u klienta. Akce s klientem: `POST /client/:slug/signal/:type`, `/slib` (zaškrtne v `_action-items.md`), `/vlajka` (přepíše Stav ve `flags.md`). Zápis do souborů je v `beyond-klient-zapis.js`.

Úloha `zkontrolovat-splnene` (denně 6:25, po stažení raw) projde otevřené úkoly s klientem a sliby proti WhatsAppu a Notionu z raw. Co má přímý důkaz, zavře a uloží s důkazem do `odskrtnuto`, na klientovi jde vrátit a vrácené už znovu nezavře. Čte jen raw, živý Notion ne. Klienta bez nových dat přeskočí podle razítka, na jeden běh nejvýš 12 klientů.

## Rutiny

Rutina je vlastní úloha v `system/ulohy.json` (`deliver.kind: push`), kterou si člověk nastaví sám. Běží ji stejný plánovač a stejný `runnableFromTask` jako ostatní vlastní úlohy, `server/services/beyond-rutiny.js` je jen pohled pro appku a šablony. Obrazovky: mobil `src/mobile/Routines.tsx` (Více > Rutiny), počítač `src/components/beyond/velin/RutinyPage.tsx`, společné tvary a převod rozvrhu `src/rutiny.ts`. API je `/api/beyond/velin/rutiny`, každý vidí a mění jen své (`createdBy`). Navíc je v seznamu Ranní brief, vestavěný job pro celý tým: jde jen číst a vede na něj jeho notifikace.

- Notifikace jde tvůrci (`pushToUser`), první řádek výstupu je její text, klepnutí otevře `/m/rutina/<name>` s výstupy z `beyond_runs`.
- Rozvrh `po_hovoru` hodiny nikdy nespustí. Spouští ho `queueAfterCallRoutines` na konci `zpracuj-call`, protože po konci hovoru ještě není co shrnout, přepis přichází později přes Fathom a n8n. Hovor starší 3 dnů rutiny nebudí. Pozor: hovor bez nahrávky se do brainu nezapíše a rutinu nespustí.
- Plánovač dohání zmeškané termíny, proto `skipMissedSlot`: ranní rutina založená večer neběží hned, ale zítra.
- Čas rutin je čas na telefonu tvůrce, ne `BEYOND_TZ`. Mobilní appka hlásí pásmo při otevření a po návratu (`POST /rutiny/pasmo`), ukládá se v `system/ulohy.json` pod `pasma`, a to pro všechny vlastní úlohy toho člověka. Dokud telefon nic nenahlásil, platí `BEYOND_TZ`. Po přeletu se pásmo změní až s prvním otevřením appky. Vestavěné úlohy zůstávají na `BEYOND_TZ`. Stejné pásmo (`phoneZone`) určuje i „dnes“ u úkolů, hovorů a rychlého zadání toho člověka, jinak by telefon a server ukazovaly jiný den.
- Výstup se od deníku běhu odděluje značkou `RUN_LOG_MARK` v `summary`.

## Instalace do telefonu

`/instalace` je veřejná stránka bez přihlášení, vlastní balík `src/install`, rozhoduje o něm `src/main.jsx`. Rozlišuje iOS Safari (podle verze jinak ukazuje cestu ke Sdílet), jiný prohlížeč na iPhonu, vestavěný prohlížeč Instagramu a spol., Android a počítač, kde ukáže QR kód `public/brain-qr.svg`. Automaticky to na iOS nejde. Appka na ploše startuje na `/` a `main.jsx` ji pošle na `/m`. Karta na Dnes nabídne instalaci nebo zapnutí notifikací a jde zavřít natrvalo, odkaz je i ve Více a na počítači na obrazovce Rutiny. Předloha je `src/app/instalace` v beo-saas.

## Běh chatu (4.11.2026)

Odpověď podle Siri, na mobilu i na počítači (`chat/useRevealPhase.ts`, `BeyondLoader.tsx`, `chat/answer-motion.css`): během práce se text neukazuje, jen prstenec a dýchající popisek. Po konci kola stav zmizí za 0,25 s, 0,3 s klid, bloky naběhnou po 70 ms (fade a posun 25 bodů za 0,23 s, odhalení shora). Dotaz stojí nahoře, `fitTurn` dopočítává místo pod ním, proto se při příchodu odpovědi nehne.

Horní blur iOS 27: kreslí se jen pod průsvitným stavovým řádkem, styl `default` ho odstraní, ale iOS ho čte jen při přidání na plochu, stará instalace ho drží (poznáš podle nenulového `safe-area-inset-top`, appka na to sama upozorní). `.m-status-cover` je skutečný fixed prvek v body, podle kterého iOS barví stavový řádek, pseudoprvky nevidí. `prefers-color-scheme` může být v appce na ploše zamrzlý do jejího restartu.

Návrat na stránku: historie se tahá se `slim=1` (ořezané výstupy nástrojů, server je na domácím připojení), stav běhu zmizí až po načtení odpovědi, počítač po 5 s mimo stránku otevře nové spojení hned.

Kopie požadavků v transkriptu: Claude Code zapisuje do JSONL i řádky `api-request-blob` s `message.role`, bez `uuid` a času, s kopií odeslaných zpráv. Konverzace jsou jen řádky `user` a `assistant`, jinak se dotazy a odpovědi zobrazí dvakrát a objeví se kontext, který nikdo nepsal (`isRequestCopy`).

Práce na pozadí: kolo může skončit `result`, zatímco agenti běží dál, a model je probudí až za několik minut bez čekajícího kola. Server počítá běžící úlohy (`runningTasks`) a práci po výsledku (`midTurn`), `isBeyondEntryBusy` je základ pro `turnActive`, ochranu při nasazení i odpojení, `complete` nese `backgroundTasks`. Workflow Chat structure ukáže tvar transkriptu podle hashe začátku zprávy a nevypisuje text, protože logy repozitáře jsou veřejné.

Odpověď nezávisí na otevřeném okně, stejně jako u ChatGPT. Přestavěno 28.12.2026.

- **Chat patří serveru, ne oknu** (`server/services/chat-hub.js`). Každý chat má hub, který
  drží události aktuálního běhu a posílá je všem oknům, která mají chat otevřený. Proces
  Clauda je jeden na chat, bez ohledu na okno a na to, kdo píše. Do `entry.ws` se nikdy nedává
  socket, vždycky hub.
- **Číslované události.** Každá nese `run` a `seq`. Okno si drží, kam došlo, a při mezeře,
  návratu nebo každých 15 s během běhu pošle `check-session-status`. Dostane `inSync`, nebo
  celý běh v `events`, který `layRun` v `chat/runSync.ts` položí na obrazovku pod to, co
  bylo před ním. Klíče řádků zůstanou, nic neblikne. Web i mobil mají stejný kód.
- **Zpráva dojde právě jednou** (`src/lib/chatSocket.ts`). Má `mid`, server ji potvrdí `ack`
  a opakovanou zahodí. Bez potvrzení do 4 s si okno vezme nové spojení a pošle ji znovu.
  Psát jde i bez spojení. Potvrzování zapne server zprávou `hello`, během nasazení se totiž
  nová stránka potká se starým serverem.
- **Mrtvé spojení:** klient pingá po 20 s a po návratu do okna hned, server po 30 s.
- **Předehřátí:** první písmeno pošle `warm-chat` a proces startuje, zatímco se píše. Tokeny
  nestojí nic. Vypínač `BEYOND_WARM_CHATS=0`.
- **Úklid procesů** (`sweepBeyondStreams`): 10 min bez okna, 30 min s oknem, nejvýš
  `BEYOND_MAX_IDLE_CHATS` (6) nečinných. Další zpráva chat obnoví z přepisu.
- **Povolení a otázky** čekají na odpověď (povolení 2 h, `BEYOND_APPROVAL_TIMEOUT_MS`),
  odpověď v jednom okně je zavře i v ostatních.
- **Restart uprostřed odpovědi:** rozepsané chaty jsou v `~/.cloudcli/beyond-running-chats.json`,
  po startu to okno řekne a napsáním „pokračuj“ se naváže.
- **Nasazení** nemaže staré soubory z `dist/assets` 14 dní, otevřená okna je ještě potřebují.
- **Cizí bubliny:** soubory podagentů nesou sessionId rodiče. Synchronizer je přeskakuje
  (`isSubagentTranscript`), `getSessionMessages` opraví staré záznamy, filtruje `isSidechain`
  a duplicitní `uuid`. „Tool loaded.“ je zpráva SDK, ne člověka. `withoutReplays` schová
  dvojici dotaz a odpověď zopakovanou slovo od slova.
- **Pojistka:** dokud kolo běží, klient se každých 15 s ptá na stav, uspané spojení ho nezasekne.
- **Vzhled:** jako Siri. Stavová řádka s tečkami (`statusLabel`), `useSmoothText` odkrývá text
  stálým tempem, maska rozpouští nejnovější řádky, `holdBackTable` drží nedopsanou tabulku.
  Kroky se po kole složí do jedné řádky. Pryč je blur po slovech, časovač a počítadlo tokenů.
