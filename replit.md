# Smart360 trak

## Enostaven — approved label variant B

Second owner-approved deviation from the read-only master templates (first: outer shadow removal): **tile label 12.5px with 10px fallback for overlong single words, owner-approved.** The binding `0_pisava-primerjava_1793036307268.html` variant B supplies gap 5px and padding 9px 4px 6px at 396px, proportionally scaled. Fixed square dimensions remain unchanged; icons yield space to multiline labels. This supersedes the original label/padding values below for Enostaven home tiles only. Templates, Trend and landing remain unchanged.

Smart360 trak = brand signature line. Allowed on brand/marketing surfaces: exported share images, sticker PDFs, e-mails. NEVER inside the guest or admin app UI, where colors carry semantic meaning.

Trak uporablja iste barvne postaje kot izvoz ture: oranžna→modra→zelena→rumena→oranžna. Samostojen jantarni/oranžni okrasni trak ni dovoljen.

# Smart360

Enostaven — lastnikova izjema za obrobe: obrobe ploščic, 44px krogov in »Odpri vodnik« vedno ohranijo svetlo obrobo iz predloge z notranjo režo; prilagodljivo črnilo spreminja samo napise in ikone. Poljubne barve uporabljajo svetlo obrobo #C2DCF8; ročno uglašeni Bordo/Modra ostaneta nespremenjeni. Predloge so samo za branje, zunanje sence ostanejo odstranjene.

## QR nalepki

Generator PDF izdela natanko dve različici: veliko 72,5 × 110 mm s QR 55 × 55 mm in malo 36,3 × 55 mm s QR 27,5 × 27,5 mm. Besedilo je samo angleško, razen imena nastanitve. Navodilo »Scan with your phone camera.« in slogan »Everything about your stay, in one place.« sta samo na veliki nalepki; slogan je umirjen, nikoli krepko izpisan ali preveden. Obe različici uporabljata vektorsko QR-kodo in vdelano pisavo Archivo. E-pošta z nalepkami priloži oba PDF-ja; administracija ponuja oba prenosa. Ime nastanitve je največ dvovrstično, s pomanjšanjem do določene spodnje meje in šele nato krajšanjem.

## Edini vir znaka Smart360

Edini vir znaka je smart360-kolobar-faceted.svg; vse rasterizacije izhajajo iz njega.

Avtoritativni izvirnik je `artifacts/smart360/public/brand/smart360-kolobar-faceted.svg`, dobesedno izločen SVG znotraj `#splash .sm` iz lastnikovega prototipa Smart360-prototip-2030_1.html. Velja za celotno aplikacijo, e-pošto in izvoze, ne le za ikone domačega zaslona. Staro umetniško delo in njegove arhivske kopije so odstranjeni; generatorji uporabljajo samo ta fasetirani SVG.

Večnajemniška (multi-tenant) PWA z informacijami za goste turističnih nastanitev. Gost skenira QR kodo in vidi vse o nastanitvi in okolici — brez prijave. En sam operater (lastnik) ureja vse najemnike v admin vmesniku.

## Struktura

- `artifacts/smart360` — React/Vite frontend (previewPath `/`): gostujoči pogled `/g/:slug`, admin `/admin`, `/admin/login`, `/admin/tenants/:id`.
- `artifacts/api-server` — Express 5 API (`/api/...`): javni endpointi (tenant vsebina, iskanje), admin CRUD (tenants → sections → categories → items → media, translations, reorder, duplicate), overview + changelog.
- `lib/db` — Drizzle shema: tenants, sections, categories, items, media, translations, changelog (uuid id-ji, `position` za vrstni red, `isVisible` za skrivanje brez brisanja).
- `lib/api-spec/openapi.yaml` — pogodba; codegen: `pnpm --filter @workspace/api-spec run codegen`.
- Seed demo najemnika: `node artifacts/api-server/scripts/seed-melipu.mjs` (bere prototip HTML iz `attached_assets/`, slike izvozi v `artifacts/smart360/public/images/`).

## Ključne odločitve

- **Enostaven — predlogi in sence:** HTML-predlogi `attached_assets/0_enostavna-koncni_*.html` in `attached_assets/enostavna-melipu_*.html` sta master, SAMO ZA BRANJE (nikoli ju ne spreminjaj). Njune fiksne px mere (obroba 2.3px, notranja reža 1px kot inset senca, radij 19px, ikona 58px, padding 10/5/6, razmiki 30/19, robovi 26) se skalirajo z dejansko širino telefona (396px → širina aplikacije) in imajo prednost pred prejšnjimi odstotki. Edino odobreno novo odstopanje: odstranjena je samo ZUNANJA (drop) senca gumbov; inset sence (reža, izbrana stanja) ostanejo. Ohranjeni prej odobreni popravki: kvadratne ploščice, prilagodljivo črnilo (v3 pravila), 44px krogi. Poljubna RGB izpeljava = v4 B »ŽIVO+« (`barvna-izpeljava_2_*.html`, SAMO ZA BRANJE); Bordo/Modra ostaneta ročno uglašeni. Trend ostane nespremenjen.

- **Oznake funkcij:** nikoli ne dodajaj trditev (npr. »brezplačno«), ki jih specifikacija ne vsebuje. Oznake in opisi morajo natančno opisovati dejansko funkcijo.
- **Admin navigacija:** nedokončane admin strani nikoli ne pošiljaj kot dosegljive navigacijske izbire. Element menija se prikaže šele, ko vodi na delujoč urednik oziroma dejansko funkcionalno površino; »V pripravi« ni funkcionalna stran.

- **Varnostni model (faza 2, razvoj; ni objavljeno):** vsak nov admin endpoint in vsako novo polje morata v centralnem `actorGate` izrecno določiti dostop **prijavljen gostitelj lastne nastanitve v načinu `concierge` / prijavljen gostitelj lastne nastanitve v načinu `self_service` / samo operater**; privzeto zavrni, preveri lastništvo najemnika in RLS. Oba načina zahtevata prijavo gostitelja; noben ne daje dostopa do tuje nastanitve. UI ne nadomešča strežniške avtorizacije. Zavrnitve se zabeležijo brez zavrnjenih vrednosti; tuji najemnik ostane neviden (404).

  | Zmožnost | Gostitelj `concierge` (»Ureja Smart360«, samo svoja nastanitev) | Gostitelj `self_service` (samo svoja nastanitev) | Operater Smart360 |
  | --- | --- | --- | --- |
  | Vnosi in vrstni red; podvojitev, premik med kategorijami, koš/obnova | Urejanje in ustvarjanje dovoljeno | Dovoljeno za vso vsebino, tudi dogodke s Terminom (vključno s tedenskim), ponudbo/cene in okolico | Dovoljeno |
  | Predstavnost **vnosa** (fotografije, video, vrstni red, izrez), GPX in pregled razdalj | Dovoljeno | Dovoljeno | Dovoljeno |
  | Naročila (status/opomba), odgovori na sporočila, lastni prevodi in »prevedi manjkajoče« | Dovoljeno | Dovoljeno | Dovoljeno |
  | Obvestila Living Guide: ustvarjanje, urejanje in mehko brisanje | Dovoljeno samo za svojo nastanitev; shranjevanje učinkuje takoj | Dovoljeno samo za svojo nastanitev; shranjevanje učinkuje takoj | Dovoljeno za vse nastanitve |
  | Wi-Fi; telefon, e-pošta, WhatsApp, Viber, Instagram; obvestila in geslo naročil | Dovoljeno | Dovoljeno | Dovoljeno |
  | Lastno geslo, QR PNG, nalepka PDF, predogled objave in dnevnik sprememb | Dovoljeno (branje/prenos, kjer je ustrezno) | Dovoljeno (branje/prenos, kjer je ustrezno) | Dovoljeno |
  | **Ločen pregledan obrazec za uvajanje** (shranitev/oddaja, strukturirana polja, kategorije ustvarjene prek obrazca) | **Izjema: dovoljeno samo prek onboarding poti** | Dovoljeno; urejanje dovoljenih polj ni omejeno na onboarding | Pregled, odprtje, polno urejanje in oddaja obrazca vsakega gostitelja (brez gostiteljeve prijave) ter prenos v vodnik |
  | Struktura: razdelki, kategorije, skupine/zavihki, vrstni red, vse spremembe in koš/obnova | **Ne** | Dovoljeno | Dovoljeno |
  | Videz: tema, način UI, barve, tipografija, naslovnica, logo, obe hero fotografiji, video/virtualni ogled, tlorisi/lokacijske slike | **Ne** | Dovoljeno | Dovoljeno |
  | Seznam jezikov, navigacija Living Guide; identiteta (ime, podnaslov, naslov, zemljevid, koordinate po vseh poteh) | **Ne** (razen polj ločenega onboarding obrazca) | Dovoljeno | Dovoljeno |
  | Stikalo SNEMANJE TUR | **Ne** | Dovoljeno | Dovoljeno |
  | Objava vodnika (»Objavi spremembe«) | **Ne: 403** — »Objavo vodnika opravi Smart360 — sporočite nam, ko so spremembe pripravljene.« | Dovoljeno z enakim preglednim potrditvenim dialogom, pravili osnutek → objava in dnevnikom sprememb kot pri operaterju; uspešna objava počisti `operatorDraftPending` (`operator_draft_pending`) | Dovoljeno |
  | Umik objave (vodnik brez povezave) | **Ne: 403** — »Objavo vodnika opravi Smart360 — sporočite nam, ko so spremembe pripravljene.« | **Ne: 403**, obstoječi slovenski slog sporočila | Dovoljeno |
  | Način upravljanja na Splošno (`concierge` / `self_service`) | **Ne: 403** | **Ne: 403** | Dovoljeno |
  | Preimenovanje `slug` / `draft_slug`; vse spremembe `tenant_slug_reservations` ali preusmeritev | **Ne: 403** | **Ne: 403** | Dovoljeno |
  | `isTemplate`, `mediaQuotaBytes`, `renewsAt` in naročniška polja, `rating` / `reviewsCount` | **Ne: 403** | **Ne: 403** | Dovoljeno |
  | Trajno brisanje (hard purge, zunaj dovoljenega mehkega brisanja), ustvarjanje/brisanje najemnikov | **Ne: 403** | **Ne: 403** | Dovoljeno |
  | Creator / Kreator vodnika, upravljanje admin računov in vzdrževanje | **Ne: 403** | **Ne: 403** | Dovoljeno |

  Merodajen je trenutni shranjeni način upravljanja najemnika pri **vsaki zahtevi**, ne način iz prijavne seje ali zastarelega predpomnilnika. Operaterska sprememba načina učinkuje takoj oziroma najpozneje ob naslednji zahtevi gostitelja v obe smeri; prehod na `concierge` ponovno uveljavi vse dosedanje omejitve brez razširitve izjem.

  `self_service` uporablja enaka pravila osnutka in objavljenega posnetka kot operater: spremembe vsebine vodnika ostanejo v osnutku do pregledane in potrjene objave; gost vidi samo objavljeni posnetek. Objava uporablja isti dialog in dnevnik sprememb ter počisti `operatorDraftPending`. Sprotna obvestila, sporočila in naročila ohranijo obstoječo izjemo in ne čakajo na objavo.

  Prijavljenemu gostitelju `self_service` je dostopna celotna vsebinska navigacija: Pregled, Naročila, Sporočila, Dogodki, Ponudba in cene, Obvestila, Okolica, Sekcije in vnosi ter Nastavitve z dovoljenimi zavihki. Operaterski zavihki/polja so skriti ali samo za branje, ne površine, ki šele ob uporabi javijo napako. Creator ostane samo operaterski.

  Ne dodajaj novih funkcij brez izrecne odločitve v matriki in centralnem registru; preveri tudi posamezna polja mešanih PATCH zahtevkov pred kakršnimkoli zapisom. Omejitve na lastni nastanitvi uporabljajo 403 in obstoječi slovenski slog sporočil; globalne skrite operaterske poti in tuji podatki ohranijo zaščitni 404. Starejši tehnični opis je v `docs/security-phase2.md`; pri obsegu dovoljenj velja ta dvonačinska matrika.

- **Obrazec za gostitelja — prenos po pregledu:** shranjevanje in oddaja obrazca nikoli ne pišeta v vodnik. Vsak krog hrani ločen paket (besedila, fotografije, GPX, kategorije); oddaja ga zamrzne. Operater ga pregleda v adminu (zavihek »Obrazec za gostitelja«) in šele gumb »Prenesi v vodnik« ga prenese v osnutek tega gostitelja; gost vidi spremembe šele po Objavi. Prenos je samo operaterski, enkraten in zavrnjen, če obstaja novejši krog. Operater lahko obrazec vsake namestitve odpre, izpolnjuje in popravlja iz admina (»Odpri obrazec« / »Uredi obrazec«, `/admin/tenants/:id/obrazec`) z lastno prijavo, tudi **brez gostiteljskega računa in brez pošiljanja e-pošte** (krog ima takrat `host_user_id` NULL; lastnik odobril, dec 2026). Ko operater pozneje ustvari gostiteljski račun, se tak krog pripiše temu računu. »Uvozni agent« (gumb, prej »Uvozi gradivo«; samo operater, `POST …/onboarding/form/import`): prilepljena besedila, .txt/.md/.csv in slike model (gpt-5.6-terra prek Replit AI Integrations) razporedi v paket; izpolnjenih polj in vnosov z besedilom ne prepiše (gradivo zanje vseeno navede v poročilu kot »ni prepisano«, nikoli ga tiho ne izpusti), nič ne briše, vse vpisane vrednosti lektorira (slovnica, pravopis, šumniki, zlepljene besede in številke, npr. naslov »ulica hišna št., poštna št. pošta«; dejstva, cene, telefoni, e-pošta in povezave ostanejo nespremenjeni), vrne poročilo (razporejeno, prebrani posnetki zaslona, preskočeno z razlogom, slike brez mesta, strošek). Uvoz je agent z vidom (dec 2026): model vidi vsako sliko, prebere besedilo posnetkov zaslona kot gradivo, fotografije dodeli po vsebini (ime datoteke je le namig) vnosom nastanitve, ponudbe, dogodkov, okolice ali »Splošnim fotografijam nastanitve«; iz posnetkov zaslona strežnik izreže fotografije (strežnik zazna območja c1…, model izbere območje ali poda približen okvir, ki ga strežnik obreže na rob). Videe dodeli samo po imenu datoteke. Uvoz bere tudi PDF in spletne povezave (dec 2026): iz PDF-ja besedilno plast, slike strani (do 8) in vdelane fotografije v polni ločljivosti (mutool iz paketa mupdf); iz do 5 prilepljenih povezav (v polju za povezave ali kar v besedilu) (samo javni https, vsak preusmeritveni skok preverjen proti zasebnim naslovom) besedilo, metapodatke in JSON-LD, fotografije ter na strani povezane PDF-je (brez pravnih dokumentov) in datoteke GPX. Če je povezana stran seznam (npr. kolesarske ali pohodne poti turistične destinacije), agent odpre še njene podstrani eno raven globoko (skupaj največ 30 na uvoz; meniji in stranski stolpci niso seznam) in iz vsake vzame besedilo, eno fotografijo in do 2 poti GPX; PDF-jev s seznama takrat ne bere (navede jih v poročilu). Vsaka opisana tura ali kraj postane nov vnos v Okolici ali Storitvah (ustrezna kategorija, nikoli Dogodki) s fotografijo in potjo GPX; v obrazcu je viden kot vrstica priporočil – če jo operater odstrani, se vnos ob prenosu ne ustvari, preimenovanje velja kot naslov. Razdalje teh vnosov ostanejo strojne (brez geokodiranja po imenu ob prenosu, oznaka »brez koordinat« v pregledu). Poti GPX (naložene ali s strani) model dodeli obstoječemu vnosu poti brez GPX; obstoječe poti ne zamenja. Model teče z `reasoning_effort: high`. Dogodki v paketu imajo neobvezne »Podrobnosti« (navadno besedilo: dodatni termini, obdobja, konec po polnoči, nastopajoči, kontakti za dogodek), ki ob prenosu postanejo besedilo vnosa dogodka; nespremenjene podrobnosti ne prepišejo obogatenega besedila v vodniku. Uvoz vse podatke o dogodkih razporedi pod Dogodke (obstoječemu dogodku le doda podrobnosti), nikoli med preskočene. »Vprašaj agenta« (zavihek v oknu »Uvozni agent«, samo operater, `POST …/onboarding/form/import/ask`, dec 2026): dvosmerni pogovor z uvoznim agentom o trenutnem obrazcu, npr. katere strani, podstrani in kategorije so še brez podatkov. Strežnik ob vsakem vprašanju sam izračuna pregled obrazca po straneh (prazna polja, prazne kategorije, vnosi brez naslova/besedila/fotografij, poti brez GPX, dogodki brez datuma/ure, ponudbe brez cene, s skupnimi števili); model odgovarja samo iz tega pregleda (in poročila zadnjega uvoza), ničesar ne izmišlja in sam obrazca ne spreminja. Ukaz za čiščenje (npr. »izbriši vse, obdrži ime, telefon in e-pošto«) agent pretvori v izbiro »Počisti obrazec« in pokaže predogled; izvede se šele z operaterjevim »Potrdi čiščenje« prek običajne poti `…/form/reset`. Ožjih brisanj (posamezen vnos ali kategorija) agent ne izvaja. Pogovor se ne shranjuje. »Počisti obrazec« (samo operater, `POST …/onboarding/form/reset`, najprej predogled; lastnikova odločitev dec 2026 za nove vodnike, nastale kot dvojnik drugega): vse neoznačeno (privzeto obdrži ime nastanitve in dogodke; obdržati je mogoče tudi telefon in e-pošto za goste) se odstrani iz obrazca in označi za brisanje; ob »Prenesi v vodnik« se ti vnosi nastanitve, kraji v okolici, kontakti in ponudbe premaknejo v koš (s slikami, obnovljivo), polja se izpraznijo, na novo dodano se doda. Do prenosa vodnik ostane nespremenjen, gostje vidijo spremembe šele po Objavi.

- Infrastrukturne napake ne smejo biti tihe: zavrnjeno shranjevanje mora ostati jasno označeno, lokalni vnos se ohrani, ponovni poskusi pa ne smejo prikazovati »shranjeno«, dokler spremembe niso potrjene. Osvežitev strani ni rešitev, če bi zavrgla neshranjen vnos.

- `vrsta-dela.md` je edini merodajni seznam dela. Stanje projektne kartice ga ne prekliče ali zaključi; zaključek zahteva produkcijo in v datoteki zahtevani dokaz.
- Admin avtentikacija: env poverilnice `ADMIN_USER` / `ADMIN_PASSWORD` (dev fallback admin/smart360, v produkciji obvezen `ADMIN_PASSWORD`), HMAC podpisan HTTP-only piškotek (30 dni, `SESSION_SECRET`), rate limit prijave 5/15 min. Brez registracije, brez gostujočih računov.
- Iskalniki povsod blokirani: `X-Robots-Tag` header + `/robots.txt` Disallow.
- Neobjavljeni najemniki na javnem endpointu vrnejo 404; `?preview=1` jih pokaže (za operaterja).
- `hoursJson`: JSON niz 7 vnosov Pon–Ned, vsak `[odprtoMin, zaprtoMin]` ali `null`; zapiranje lahko čez polnoč. `open24` za 24/7.
- Prevodi: tabela translations (model/recordId/field/lang); SL je osnovni jezik v vrsticah, EN/IT/DE prek prevodov; javni endpoint z `?lang=` združi prevode s SL fallbackom.
- Tema "mediterran" je zavezujoča: tokens (accent #3B78DC), radij kartic 26px/fotk 24px, 3D gumbi, brez gradientov.
- Demo najemnik: slug `meli-pu` (Apartmaji Meli Pu, Izola).
- Administracija uporablja Archivo in Smart360 paleto: primarni gumb #157347 (nikoli moder), ozadje #F4F6F2, kartice #FFFFFF, robovi #E8EBE6, besedilo #121A14, umirjeno #66716A; vedno pravi znak in SMART360 napis.
- Uradni Smart360 znak izvira iz `artifacts/smart360/public/brand/smart360-kolobar-faceted.svg`; `smart360-znak-40.png` je le izpeljana rasterizacija, ne samostojen izvirnik. Ne prebarvaj, prerisuj ali stiliziraj ga. Tudi izraz »zeleni znak« ni navodilo za pretvorbo večbarvnega izvirnika v enobarvno različico. Obrazec in e-pošta uporabljata isti avtoritativni znak.
- Pravilo CGP: Znak vedno izvira iz originalnih uradnih datotek, vedno stoji na beli podlagi in ga nikoli ne prerisujemo, prebarvamo ali približno poustvarimo. Besedni znak »SMART360« je vedno Archivo 800, barve #121A14, z razmikom med črkami 0.02em. Zelena #157347 je poudarna barva in se nikoli ne uporablja za znak ali besedni znak. V e-pošti je celoten logotip (znak + besedni znak) vedno ena vnaprej izrisana slika v retina ločljivosti, nikoli besedilo HTML.
- Barva #DD9A2B je namenjena izključno opozorilom in brisanju, nikoli dekoraciji. E-poštne kartice nimajo okrasne oranžne zgornje črte.
- **Living Guide – SOS:** namenski rdeči token `--sos-red` po zavezujočem SOS prototipu je rezerviran izključno za nujne primere (SOS in nujni telefonski kontakti). Napake GPS, zavrnjena naročila, brisanje in druga nenujna opozorila v gostujočem Living Guide uporabljajo obstoječi jantarni barvi #F2B135 / #DD9A2B, nikoli SOS rdeče. SOS je vedno na voljo vsem najemnikom samo v Living Guide; GPS SOS se hrani samo v pomnilniku med odprtim pogledom, brez pošiljanja, beleženja ali shranjevanja. SOS prekrivni pogled ne spreminja življenjskega cikla ture ali snemalnika.
- **Living Guide – obvestila:** obvestila so sprotni podatki (kot sporočila in naročila), niso del objavljenega posnetka in ne čakajo na Publish. Shranjevanje učinkuje takoj, ob upoštevanju časovnega okna veljavnosti. Zakon 1 za vsebino vodnika ostaja nespremenjen. Stanje prebrano/neprebrano se vodi samo na napravi gosta, ne na strežniku. Prevodi imajo fallback na prvi neprazen jezik v vrstnem redu SL → EN → DE → IT. Obvestila niso na voljo iz predpomnilnika brez povezave.
- **Living Guide – videz obvestil in menija:** priloženi `obvestila-meni-dizajn` določa postavitev, razmike in hierarhijo; površine in besedilo uporabljajo tokene teme najemnika (svetla/temna), s preverjanjem WCAG AA besedilnega kontrasta. Značka »Novo« in neprebrana pikica ohranita zeleno barvo iz reference v obeh temah.

- **Living Guide – Prva stran (dec 2026):** Nastavitve → Splošno → »Prva stran« izbira ozadje naslovnice: Virtualni sprehod / Video / Fotografije (oba dizajna, Trend in Enostaven, ter admin predogled). Video (mp4/webm/mov, do 100 MB) se predvaja samodejno, brez zvoka, v zanki; pod njim je poster, po katerem se ravna prilagodljivo črnilo. Fotografije (do 12, razvrstljive) se izmenjujejo vsakih 5 s z mehkim prehodom; črnilo sledi trenutni fotografiji. Predstavnost prve strani se naloži samo prek namenskih upload poti; PATCH jo lahko le razvrsti ali odstrani. `cover_mode` NULL ali izbran način brez predstavnosti = staro vedenje (sprehod, sicer hero). Dostop: `self_service` in operater; `concierge` ne (Videz).
- **Living Guide – snemanje tur:** ob vključenem operaterskem stikalu SNEMANJE TUR je snemalnik zadnja kartica vsake vidne kategorije s ključem `bike`, `hike`, `run` ali `activities` (tudi prazne), nikoli »Vse« ali drugih kategorij. Zavihek »Snemanje tur« ostane samo kot fallback, če noben od teh ključev ni viden; prevedena imena in `act` ne štejejo.

## Backlog — ločena odobritev za RLS

- Obstoječi politiki `host_scope` na `orders` in `message_threads` še uporabljata `NOT (current_setting('app.role', true) = 'host')`. Če `app.role` ni nastavljen, izraz vrne NULL in lahko zavrne povezavo, za katero se politika dejansko uveljavlja. Pregled in uskladitev z `current_setting('app.role', true) IS DISTINCT FROM 'host'` sodita v ločeno, izrecno odobreno nalogo. **V nalogi za obvestila teh politik ne spreminjamo.** Nova politika za `tenant_announcements` uporablja popravljeni izraz v USING in WITH CHECK; preverjanje dostopa na ravni aplikacije ostaja obvezno.

## Brand tagline

The Smart360 brand tagline is always English and never translated: “Everything about your stay, in one place.” Reuse `BRAND_TAGLINE` from `artifacts/smart360/src/lib/brand.ts` on every tagline surface. Keep it out of translation dictionaries and translation jobs; mark rendered slogan text `lang="en" translate="no"`. Typography and CGP remain unchanged.

## User preferences

- Komunikacija v slovenščini.
- Baza mora biti v EU — ob objavi (publish) je treba v Advanced settings izbrati regijo Europe (nepovratno). Opomni uporabnika ob vsakem predlogu objave.
  - Stanje 11. 12. 2026: lastnik je v Publishing → Infrastructure potrdil geografijo **Europe**. Pri nadaljnjih objavah izbire regije ni več in opomnika ni treba ponavljati.
