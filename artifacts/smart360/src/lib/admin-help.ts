/**
 * Help texts for admin buttons, shown by the admin help layer when the help
 * mode is on. Buttons are matched by their visible label (or aria-label);
 * contextual entries win inside the given admin tab (left sidebar label).
 *
 * Keep every text an accurate description of what the button really does.
 */

export function normalizeHelpLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(\s*[\d\s.,]+\s*\)/g, " ")
    .replace(/\d+([.,]\d+)?\s*(kb|mb|gb|b)\b/g, " ")
    .replace(/(^|\s)\d+([.,]\d+)?(?=\s|$|%)/g, " ")
    .replace(/[+…⌄→←×·•:%]/g, " ")
    .replace(/\.{3}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type Entry = readonly [label: string, text: string];

const GENERAL: Entry[] = [
  // Splošni gumbi
  ["Shrani", "Shrani spremembe v tem oknu. Gostje jih vidijo šele po »Objavi spremembe«."],
  ["Prekliči", "Zapre okno brez shranjevanja sprememb."],
  ["Zapri", "Zapre okno. Kar je že shranjeno, ostane shranjeno."],
  ["Nazaj", "Vrne na prejšnji korak brez shranjevanja."],
  ["Nadaljuj", "Potrdi izbiro in nadaljuje."],
  ["V redu", "Potrdi vnos in zapre okno."],
  ["Poskusi znova", "Ponovno naloži ali ponovi dejanje, ki ni uspelo."],
  ["Uredi", "Odpre urejanje tega zapisa."],
  ["Izbriši", "Izbriše ta zapis. Pred brisanjem aplikacija vpraša za potrditev."],
  ["Odstrani", "Odstrani to postavko s seznama."],
  ["Obnovi", "Vrne izbrisani zapis iz koša na prejšnje mesto."],
  ["Izbriši za vedno", "Trajno izbriše zapis iz koša. Tega ni mogoče razveljaviti."],
  ["Potrdi", "Potrdi izbrani predlog oziroma dejanje v tej vrstici."],
  ["Zavrni", "Zavrne izbrani predlog oziroma dejanje v tej vrstici."],
  ["Odobri", "Odobri predlog, da se lahko uporabi."],
  ["Razveljavi", "Razveljavi zadnjo potrditev v tej vrstici."],
  ["Dodaj", "Doda novo vrstico oziroma vnos v ta seznam."],
  ["Kopiraj vse", "Kopira vse prikazane kode v odložišče."],
  ["Pregled in prenos", "Odpre zavihek »Obrazec za gostitelja«, kjer pregledate pripravljeno in z »Prenesi v vodnik« prenesete v vodnik."],
  ["Brez barve (fotografija)", "Odstrani barvo ozadja kartice; kartica spet prikaže fotografijo."],
  ["Odpri vnos", "Odpre že obstoječi vnos tega kraja, da ne ustvarite dvojnika."],
  ["Odpri arhiv", "Odpre arhiv, kjer je ta kraj že shranjen; od tam ga lahko obnovite."],
  ["Izračunaj predloge", "Izračuna predlagane razdalje po cesti od nastanitve do krajev v okolici. Predloge nato potrdite ali uredite."],
  ["Pokaži spremembe", "Agent prebere vpisano in pokaže predogled »staro → novo«. Nič se ne shrani brez potrditve."],
  ["Shrani naslov", "Shrani nov e-poštni naslov gostiteljevega računa."],
  ["Ustvari račun", "Ustvari gostiteljev račun z vpisanim e-poštnim naslovom."],
  ["Preračunaj razdalje", "Ponovno izračuna razdalje po cesti od nastanitve do krajev s koordinatami."],
  ["Potrdi in pošlji", "Pošlje prikazano e-pošto gostitelju. Pošlje se točno to, kar vidite v predogledu."],
  ["Nastavi geslo", "Shrani novo geslo za prijavo (najmanj 12 znakov)."],
  ["Nadaljuj v nadzorno ploščo", "Odpre nadzorno ploščo. Obnovitvene kode prej shranite."],
  ["Več ikon", "Prikaže ali skrije dodatne ikone za kategorijo."],
  ["Skrij več ikon", "Skrije dodatne ikone."],
  ["Natisni", "Odpre tiskanje prikazanih kod."],
  ["Ponastavi", "Vrne nastavitve v tem razdelku na privzete vrednosti teme."],
  ["Počisti izbor", "Prekliče trenutno izbran element v predogledu."],

  // Stikala (napis iz pripadajoče oznake) in orodja urejevalnika besedila
  ["Vidna gostom", "Pokaže ali skrije to sekcijo gostom. Velja, ko shranite; gostje vidijo po objavi."],
  ["Skrito za goste", "Sekcija je skrita gostom. Klik jo spet pokaže."],
  ["Viden gostom", "Pokaže ali skrije ta vnos gostom. Velja, ko shranite; gostje vidijo po objavi."],
  ["Aktivna za to namestitev", "Pokaže ali skrije to kategorijo gostom. Velja, ko shranite; gostje vidijo po objavi."],
  ["Omogoči naročanje", "Gostje lahko ta vnos naročijo iz vodnika. Velja, ko shranite; gostje vidijo po objavi."],
  ["Razprodano", "Označi vnos kot razprodan; gostje ga ne morejo naročiti."],
  ["Pokaži celotno strukturo", "Pokaže vse sekcije in kategorije, tudi prazne in skrite."],
  ["Obvestilo ob novem naročilu", "Ob novem naročilu gosta pošlje obvestilo po izbranem kanalu."],
  ["Obvestilo ob sporočilu gosta", "Ob novem sporočilu gosta pošlje obvestilo po izbranem kanalu."],
  ["Krepko", "Izbrano besedilo izpiše krepko."],
  ["Ležeče", "Izbrano besedilo izpiše ležeče."],
  ["Alineje", "Iz izbranih vrstic naredi seznam z alinejami."],
  ["Oštevilčen seznam", "Iz izbranih vrstic naredi oštevilčen seznam."],
  ["Podnaslov", "Izbrano vrstico spremeni v podnaslov."],
  ["Uveljavi", "Znova uveljavi razveljavljeno spremembo besedila."],

  // Prijava
  ["Prijava za Smart360 ekipo", "Prijava operaterja Smart360 z glavnim geslom ali ključem."],
  ["Prijava za gostitelja", "Prijava gostitelja z e-pošto in geslom za urejanje lastne nastanitve."],
  ["Prijava s ključem", "Prijava s ključem (passkey) na tej napravi — prstni odtis, obraz ali PIN naprave."],
  ["Obnovitev dostopa", "Prijava z obnovitveno kodo, če ključ ni na voljo."],
  ["Obnovi dostop", "Preveri vneseno obnovitveno kodo in vas prijavi."],
  ["Nazaj na prijavo", "Vrne na običajno prijavo."],
  ["Prijavite se", "Odpre stran za prijavo."],
  ["Pozabljeno geslo?", "Na vneseni e-poštni naslov gostitelja pošlje povezavo za novo geslo."],
  ["Prekliči poskus", "Prekine čakanje na ključ (passkey)."],
  ["Registriraj passkey", "Na tej napravi ustvari ključ za prijavo brez gesla."],

  // Nadzorna plošča in ogrodje
  ["Nadzorna plošča", "Seznam vseh namestitev (vodnikov)."],
  ["Povpraševanja", "Povpraševanja potencialnih strank s spletne strani."],
  ["Ključi", "Vaš račun: ključi za prijavo, obnovitvene kode in geslo."],
  ["Odjava", "Odjavi vas iz administracije na tej napravi."],
  ["Nova namestitev", "Ustvari nov prazen vodnik. Gostom ni viden, dokler ga ne objavite."],
  ["Ustvari", "Ustvari nov vodnik z vpisanim imenom in tipom."],
  ["Apartmaji", "Tip nove namestitve: apartmaji (določi začetne sekcije in kategorije)."],
  ["Kamp", "Tip nove namestitve: kamp (določi začetne sekcije in kategorije)."],
  ["Hotel", "Tip nove namestitve: hotel (določi začetne sekcije in kategorije)."],
  ["Podvoji", "Ustvari kopijo tega vodnika kot nov osnutek. Izvirnik ostane nespremenjen."],
  ["Poglej kot gost", "Odpre vodnik v novem zavihku tako, kot ga vidijo gostje."],
  ["Odpri kot Smart360 operater", "Odpre urejanje tega vodnika z operaterskimi pravicami."],
  ["QR koda", "Prikaže QR kodo vodnika za tisk ali prenos."],
  ["PNG (za tisk)", "Prenese QR kodo kot sliko PNG v visoki ločljivosti."],
  ["SVG", "Prenese QR kodo kot vektorsko datoteko SVG (za tiskarno)."],
  ["Preveri datoteke", "Preveri, ali vse fotografije in videi vodnikov dejansko obstajajo v shrambi."],
  ["Koš in dnevnik čiščenja", "Pokaže izbrisane namestitve in dnevnik čiščenja datotek; izbrisano lahko obnovite."],
  ["Sprosti datoteke izbrisanih namestitev", "Pokaže seznam datotek izbrisanih namestitev in jih po potrditvi trajno izbriše."],
  ["Sprosti", "Trajno izbriše prikazane neuporabljene datoteke in sprosti prostor."],
  ["Razvrsti Ime", "Seznam je razvrščen po imenu. Klik zamenja razvrščanje."],
  ["Razvrsti Obnova", "Seznam je razvrščen po datumu obnove naročnine. Klik zamenja razvrščanje."],
  ["Razvrsti Pripravljenost", "Seznam je razvrščen po pripravljenosti vodnika. Klik zamenja razvrščanje."],
  ["Odstrani nedokončano kopijo", "Izbriše kopijo, ki se ni dokončala, z vsemi njenimi kopiranimi datotekami. Izvirnik ostane."],
  ["Agent", "Iz stavka (npr. »nov vodnik X, dvojnik vodnika Y«) predlaga dvojnik vodnika. Nič se ne ustvari brez vaše potrditve."],
  ["Predlagaj dvojnik", "Agent prebere stavek in predlaga izvorni vodnik, ime in prost naslov (slug)."],

  // Račun
  ["Dodaj ključ", "Na tej napravi doda nov ključ (passkey) za prijavo."],
  ["Odjavi povsod", "Odjavi vse prijave na vseh napravah, tudi to."],
  ["Da, odjavi vse", "Potrdi odjavo z vseh naprav."],
  ["Zamenjaj kode", "Ustvari nove obnovitvene kode; stare prenehajo veljati."],
  ["Zamenjaj in prikaži enkrat", "Ustvari nove obnovitvene kode in jih prikaže samo enkrat — shranite jih."],
  ["Shranil sem jih — skrij", "Skrije obnovitvene kode. Ponovno jih ni mogoče prikazati."],
  ["Spremeni geslo", "Shrani novo geslo za prijavo."],
  ["Normaliziraj oblikovanje besedil", "Poenoti oblikovanje besedil (presledki, odstavki) v vseh vodnikih. Spremembe so v dnevniku."],
  ["Nazaj na nastanitev", "Vrne na urejanje vaše nastanitve."],

  // Urejanje vodnika — leva navigacija
  ["Pregled", "Povzetek vodnika: pripravljenost, nova naročila in sporočila, kaj še manjka."],
  ["Naročila", "Naročila gostov (ponudba, najem). Tu jih potrdite, zavrnete ali označite kot prevzeta."],
  ["Sporočila", "Sporočila gostov in vaši odgovori."],
  ["Dogodki", "Dogodki v okolici, ki jih gostje vidijo v Programu."],
  ["Ponudba in cene", "Izdelki, najem opreme in storitve s cenami ter naročanjem."],
  ["Obvestila", "Obvestila gostom. Shranjena obvestila so vidna takoj, brez objave."],
  ["Okolica", "Kraji v okolici in pregled razdalj od nastanitve."],
  ["Sekcije in vnosi", "Vsa vsebina vodnika: sekcije, kategorije in vnosi."],
  ["Nastavitve", "Podatki nastanitve, videz, kontakti, prevodi in obrazec za gostitelja."],
  ["Kreator vodnika", "Operaterski Kreator: viri občin, predlogi krajev in fotografij za predizdelavo vodnika."],
  ["Nazaj na namestitve", "Vrne na seznam vseh namestitev."],
  ["Moj račun", "Vaše geslo in podatki za prijavo."],
  ["Objavi spremembe", "Pokaže pregled sprememb; po potrditvi jih vidijo gostje. Do takrat gostje vidijo zadnjo objavljeno različico."],
  ["Objavljeno", "Vodnik nima neobjavljenih sprememb — gostje vidijo zadnjo različico."],
  ["Objavi", "Potrdi objavo: gostje takoj vidijo prikazane spremembe."],
  ["pripravljen", "Odstotek pripravljenosti vodnika. Klik pokaže, kaj še manjka."],

  // Nastavitve — zavihki
  ["Splošno", "Ime, podnaslov, naslov URL, način upravljanja in prva stran vodnika."],
  ["Videz", "Tema, barve, pisave, naslovnica in logotip."],
  ["Stiki & Lokacija", "Telefon, e-pošta, WhatsApp, Wi-Fi, naslov in koordinate nastanitve ter obvestila gostitelju."],
  ["Prevodi", "Prevodi besedil vodnika v druge jezike."],
  ["Living Guide", "Nastavitve videza Living Guide: navigacija, sistemske ploščice, mape, SOS kontakti."],
  ["Zgodovina sprememb", "Dnevnik vseh sprememb tega vodnika (kdo, kdaj, kaj)."],
  ["Obrazec za gostitelja", "Pregled obrazca, ki ga izpolni gostitelj, uvozni agent in prenos v vodnik."],

  // Nastavitve — gumbi
  ["Predlagaj iz imena", "Iz imena nastanitve sestavi naslov (slug) za povezavo vodnika."],
  ["Prenesi QR", "Prenese QR kodo vodnika kot sliko."],
  ["Velika nalepka (PDF)", "Prenese veliko nalepko 72,5 × 110 mm s QR kodo za tisk."],
  ["Mala nalepka (PDF)", "Prenese malo nalepko 36,3 × 55 mm s QR kodo za tisk."],
  ["Obnovljeno za eno leto", "Podaljša datum obnove naročnine za eno leto."],
  ["Popravi koordinate", "Ročno vpišete zemljepisno širino in dolžino nastanitve (za razdalje in poti)."],
  ["Shrani geslo", "Shrani geslo, ki ga gostje vpišejo pred oddajo naročila."],
  ["Odstrani geslo", "Odstrani geslo naročil — gostje naročajo brez gesla."],
  ["E-pošta", "Obvestila o naročilih in sporočilih prejemate po e-pošti."],
  ["WhatsApp", "Obvestila o naročilih in sporočilih prejemate po WhatsAppu."],
  ["WhatsApp še ni nastavljen", "WhatsApp obvestila še niso nastavljena na strežniku."],
  ["Zamenjaj naslovnico", "Naloži novo naslovno fotografijo vodnika."],
  ["Naloži naslovnico", "Naloži naslovno fotografijo vodnika."],
  ["Zamenjaj logotip", "Naloži nov logotip nastanitve."],
  ["Naloži logotip", "Naloži logotip nastanitve."],
  ["Gostitelj ureja sam", "Način self-service: gostitelj ureja vso vsebino in sam objavlja."],
  ["Ureja Smart360", "Način concierge: gostitelj ureja samo vsebino, strukturo, videz in objavo ureja Smart360."],
  ["Shrani način upravljanja", "Shrani izbrani način upravljanja. Velja takoj."],
  ["Virtualni sprehod", "Ozadje prve strani je virtualni sprehod."],
  ["Video", "Ozadje prve strani je video (brez zvoka, v zanki)."],
  ["Fotografije", "Ozadje prve strani so fotografije, ki se menjajo vsakih 5 sekund."],
  ["Naloži video", "Naloži video za prvo stran (mp4, webm ali mov, do 100 MB)."],
  ["Zamenjaj video", "Zamenja video prve strani."],
  ["Odstrani video", "Odstrani video s prve strani."],
  ["Dodaj fotografije", "Doda fotografije za prvo stran (do 12)."],
  ["Premakni levo", "Premakne fotografijo eno mesto naprej."],
  ["Premakni desno", "Premakne fotografijo eno mesto nazaj."],
  ["Odstrani fotografijo", "Odstrani to fotografijo."],
  ["Naloži fotografijo", "Naloži fotografijo z naprave."],
  ["Zamenjaj fotografijo", "Zamenja to fotografijo z novo."],
  ["Dodaj mapo", "Naloži sliko mape ali tlorisa za orientacijo gostov."],
  ["Predloga Kamp", "Nastavi Living Guide navigacijo po predlogi za kamp."],
  ["Predloga Meli Pu / Apartma", "Nastavi Living Guide navigacijo po predlogi za apartma."],
  ["Skrij SOS", "Potrdi, da gostje v vodniku ne vidijo ploščice SOS."],
  ["Dodaj kontakt", "Doda vrstico za nujni kontakt (naziv in telefon)."],
  ["Prevedi naziv", "Prevede naziv kontakta v vse jezike vodnika."],
  ["Shrani kontakte", "Shrani nujne kontakte."],
  ["Kontakti shranjeni", "Nujni kontakti so shranjeni. Gumb se znova obarva, ko kaj spremenite."],
  ["Geslo shranjeno", "Geslo za naročila je shranjeno."],
  ["Način shranjen", "Način upravljanja je shranjen in velja takoj."],
  ["Izvozi JSON", "Prenese vse prevode vodnika v datoteki JSON."],
  ["Uvozi JSON", "Naloži prevode iz datoteke JSON (prej izvožene)."],
  ["Shrani prevod", "Shrani ta prevod."],
  ["Uskladi strukturo s skeletom", "Pokaže, katere sekcije in kategorije se razlikujejo od skupnega skeleta, in jih po potrditvi uskladi."],
  ["Potrdi uskladitev", "Izvede prikazano uskladitev strukture."],
  ["Predogled dobrodošlice", "Pokaže e-pošto dobrodošlice, ki jo prejme gostitelj."],
  ["Pošlji obvestilo vodnik je pripravljen", "Pošlje gostitelju e-pošto, da je vodnik pripravljen."],
  ["Pošlji dobrodošlico", "Pošlje gostitelju e-pošto s povezavo za nastavitev gesla in prijavo."],
  ["Pošlji ponastavitev", "Pošlje gostitelju e-pošto za nastavitev novega gesla."],
  ["Uvozi v osnutek", "Uvozi vsebino s Smartxstay v osnutek. Obstoječa vsebina ostane."],
  ["Nadaljuj uvoz", "Nadaljuje prekinjen uvoz; že uvoženi vnosi se preskočijo."],
  ["Prekliči obtičani uvoz", "Prekliče uvoz, ki se je ustavil, in počisti neuporabljene datoteke."],
  ["Počisti uvožene osnutke", "Pokaže predloge za čiščenje uvoženih vnosov; nič se ne spremeni brez potrditve."],
  ["Vrni naslove", "Vrne izvirne naslove uvoženih vnosov."],
  ["Potrdi vse", "Potrdi vse izbrane predloge naenkrat."],

  // Urejevalnik naslovnice
  ["Levo", "Besedilo naslovnice je poravnano levo."],
  ["Sredina", "Besedilo naslovnice je poravnano na sredino."],
  ["Prikaži", "Na naslovnici prikaže oceno nastanitve."],
  ["Skrij", "Na naslovnici skrije oceno nastanitve."],
  ["Na sredino", "Logotip postavi vodoravno na sredino naslovnice."],
  ["Ponastavi logotip", "Vrne položaj, velikost in prosojnost logotipa na privzete."],
  ["Privzeta", "Vrne barvo besedila na privzeto barvo teme."],

  // Predogled
  ["Predogled", "Predogled deluje kot pri gostu (klik odpre vsebino)."],
  ["Klikni in uredi", "Klik na element v predogledu odpre njegovo urejanje."],
  ["Domov", "Predogled prikaže prvo stran vodnika."],
  ["Kategorija", "Predogled prikaže stran kategorije."],
  ["Ponovno naloži predogled", "Ponovno naloži predogled vodnika."],
  ["Osveži", "Ponovno naloži podatke na tej strani."],

  // Obrazec za gostitelja
  ["Odpri obrazec", "Odpre obrazec za gostitelja te nastanitve; izpolnite ga lahko sami."],
  ["Uredi obrazec", "Odpre obrazec za urejanje."],
  ["Prenesi v vodnik", "Prenese oddani obrazec v osnutek vodnika. Gostje spremembe vidijo šele po objavi."],
  ["Ponovno odpri obrazec", "Odpre nov krog obrazca, da ga gostitelj lahko dopolni."],
  ["Krog", "Prikaže ta krog obrazca."],
  ["Uvozni agent", "Agent iz besedil, povezav, PDF-jev, GPX in fotografij izpolni obrazec. Izpolnjenih polj ne prepiše."],
  ["Uvoz gradiva", "Prilepite besedila ali povezave in naložite datoteke za uvoz v obrazec."],
  ["Posodobi podatke", "Prepiše samo polja, ki jih izrecno navedete; najprej pokaže »staro → novo«."],
  ["Vprašaj agenta", "Pogovor z agentom o obrazcu, npr. kaj še manjka."],
  ["Izkušnje", "Pravila, ki se jih je agent naučil: razvrščanje v kategorije in pravila, ki ste mu jih naročili zapomniti."],
  ["Ukaz", "Povejte agentu, kaj naj naredi v tem vodniku; spremembe izvede po dvojni potrditvi."],
  ["Slike, videi, posnetki zaslona", "Izberite fotografije, videe ali posnetke zaslona za uvoz."],
  ["Dokumenti PDF, GPX, besedila", "Izberite PDF, GPX ali besedilne datoteke za uvoz."],
  ["Razvrsti v obrazec", "Zažene agenta, ki gradivo razporedi v obrazec, in pokaže poročilo."],
  ["Uvozi še", "Začne nov uvoz gradiva."],
  ["Pošlji vprašanje", "Pošlje vprašanje agentu."],
  ["Potrdi čiščenje", "Izvede prikazano čiščenje obrazca."],
  ["Počisti obrazec", "Pokaže, kaj se odstrani iz obrazca; izvede se šele po potrditvi. Vodnik se spremeni šele ob prenosu."],
  ["Počisti", "Izvede čiščenje oziroma izprazni vrednost polja."],
  ["Zapomni si", "Shrani pravilo, ki ga agent upošteva pri prihodnjih uvozih."],
  ["Pozabi", "Izbriše to pravilo agenta."],
  ["Ne", "Ne shrani predlaganega pravila."],
  ["Ustvari in premakni", "Doda predlagano kategorijo v obrazec in vanjo premakne vnose."],
  ["Potrdi spremembe", "Shrani prikazane spremembe »staro → novo« v obrazec."],
  ["Nova posodobitev", "Začne novo posodobitev podatkov."],

  // Obrazec (stran gostitelja)
  ["Shrani osnutek", "Shrani obrazec, da lahko nadaljujete pozneje. Ne odda ga."],
  ["Potrdi in oddaj", "Odda obrazec v pregled Smart360. Vodnik se spremeni šele po pregledu in prenosu."],
  ["Poskusi znova oddati", "Ponovno poskusi oddati obrazec."],
  ["Počakajte na fotografije", "Fotografije se še nalagajo; oddaja bo mogoča, ko se naložijo."],
  ["Obdrži moj vnos", "Ohrani vašo različico tega polja."],
  ["Uporabi spremembo od drugod", "Prevzame različico, ki je bila shranjena drugje."],
  ["Nadaljuj v administracijo", "Vrne v administracijo."],
  ["Nazaj v administracijo", "Vrne v administracijo na zavihek »Obrazec za gostitelja« tega vodnika."],
  ["Dodaj ponudbo", "Doda novo vrstico ponudbe."],
  ["Dodaj kraj", "Doda nov kraj ali priporočilo."],
  ["Dodaj dogodek", "Doda nov dogodek."],
  ["Dodaj kontaktno osebo", "Doda novo kontaktno osebo."],

  // Sekcije in vnosi
  ["Dodaj sekcijo", "Doda novo sekcijo vodnika."],
  ["Uredi sekcijo", "Uredi ime, ikono in vidnost sekcije."],
  ["Izbriši sekcijo", "Premakne sekcijo z vsebino v koš (obnovljivo)."],
  ["Dodaj kategorijo", "Doda novo kategorijo v to sekcijo."],
  ["Uredi kategorijo", "Uredi ime, ikono in postavitev kategorije."],
  ["Izbriši kategorijo", "Premakne kategorijo z vnosi v koš (obnovljivo)."],
  ["Dodaj vnos", "Doda nov vnos v to kategorijo."],
  ["Uredi vnos", "Odpre urejanje vnosa."],
  ["Nedavno izbrisano", "Pokaže koš z izbrisanimi sekcijami, kategorijami in vnosi."],
  ["Zavrzi", "Zavrže neshranjene spremembe v tem oknu."],
  ["Dodaj v vodnik", "Doda izbrani kraj v vodnik (osnutek)."],
  ["Poišči", "Poišče vpisano ime na zemljevidu."],
  ["Ni pravega zadetka? Postavite točko ročno na zemljevidu", "Če iskanje ne najde kraja, ga ročno označite na zemljevidu."],
  ["Ročno označi na zemljevidu", "Kraj označite ročno na zemljevidu."],
  ["Nazaj na iskanje", "Vrne na iskanje kraja po imenu."],
  ["Vse kategorije", "Pokaže vse kategorije za izbiro."],
  ["Shrani pin in izračunaj razdaljo", "Shrani točko na zemljevidu in izračuna razdaljo od nastanitve."],
  ["Preračunaj (OSRM)", "Ponovno izračuna razdaljo in čas vožnje od nastanitve."],
  ["Prevedi manjkajoče jezike", "Strojno prevede manjkajoče prevode tega vnosa."],
  ["Posodobi prevode", "Posodobi prevode iz trenutnega slovenskega besedila. Ročno urejeni prevodi se prepišejo le po potrditvi."],
  ["Omogoči naročanje za vse", "Vklopi naročanje za vse vnose te kategorije. Gostje vidijo po objavi."],
  ["Izklopi naročanje za vse", "Izklopi naročanje za vse vnose te kategorije. Gostje vidijo po objavi."],
  ["Prikaži sekcijo gostom", "Pokaže ali skrije sekcijo za goste."],
  ["Samodejno po imenu", "Ikona se izbere samodejno glede na ime kategorije."],
  ["Prikaži več rezultatov", "Pokaže več ikon."],
  ["Skrij več ikon", "Skrije dodatne ikone."],
  ["Panorama", "Doda panoramsko (360°) fotografijo."],
  ["Dodaj fotografije ali video", "Doda fotografije ali video k vnosu."],
  ["Dodaj panoramsko fotografijo", "Doda panoramsko (360°) fotografijo."],
  ["Odstrani iz seznama", "Odstrani datoteko s seznama nalaganja."],
  ["Naloži GPX", "Naloži pot GPX za ta vnos."],
  ["Zamenjaj GPX", "Zamenja pot GPX tega vnosa."],
  ["Povezava", "Iz označenega besedila naredi povezavo."],
  ["Več možnosti", "Pokaže dodatna orodja za oblikovanje."],
  ["Enkratni dogodek", "Dogodek na en datum (z urami ali ves dan)."],
  ["Tedenski", "Dogodek se ponavlja na izbrane dneve v tednu v obdobju."],
  ["Poišči datume", "Agent prebere opise dogodkov: dogodkom brez datuma predlaga datum, pri dogodkih, katerih datum ali ura se ne ujema z opisom, pa predlaga popravek po opisu. Nič se ne shrani brez potrditve."],
  ["Shrani izbrane datume", "Shrani datume in popravke izbranih dogodkov. Gostje jih vidijo po objavi."],

  // Naročila, sporočila, obvestila
  ["Označi kot prevzeto", "Označi naročilo kot prevzeto."],
  ["Shrani status", "Shrani novo stanje naročila."],
  ["Pokliči", "Pokliče gosta na telefon iz naročila."],
  ["Odgovori", "Odpre sporočila, kjer gostu odgovorite."],
  ["Pošlji odgovor", "Pošlje odgovor gostu."],
  ["Odpri vsebino", "Odpre Sekcije in vnose."],
  ["Uredi vsebino", "Odpre Sekcije in vnose."],
  ["Preveri razdalje", "Odpre pregled razdalj v Okolici."],
  ["Novo obvestilo", "Ustvari novo obvestilo za goste. Shranjeno je vidno takoj (v izbranem obdobju)."],
  ["Shrani obvestilo", "Shrani obvestilo; gostje ga vidijo takoj (v izbranem obdobju)."],
  ["Zapri urejanje", "Zapre urejanje brez shranjevanja."],
  ["Odstrani sliko", "Odstrani sliko obvestila."],

  // Okolica — razdalje
  ["Preskoči", "Preskoči ta predlog razdalje."],
  ["Prilepi povezavo", "Prilepite povezavo Google Maps do kraja za izračun razdalje."],
  ["Potrdi vse zanesljive (high)", "Potrdi vse predloge razdalj z visoko zanesljivostjo."],
  ["Poskusi znova neuspešne", "Ponovno izračuna razdalje, ki niso uspele."],

  // Kreator
  ["Analiziraj", "Poišče lokacijo izhodišča (nastanitve) za Kreator."],
  ["Potrdi izhodišče", "Potrdi lokacijo nastanitve kot izhodišče za razdalje."],
  ["Dodaj predlog", "Doda vrstico za nov vir (ime in povezava)."],
  ["Shrani predloge", "Shrani vpisane vire kot predloge."],
  ["Potrdi seznam", "Potrdi seznam virov za branje."],
  ["Prekliči odobritev", "Prekliče odobritev vira."],
  ["Arhiviraj", "Arhivira vir; ostane v zgodovini."],
  ["Shrani in vrni med predloge", "Shrani urejeni vir in ga vrne med predloge."],
  ["Prikaži arhivirane", "Pokaže arhivirane vire."],
  ["Skrij arhivirane", "Skrije arhivirane vire."],
  ["Zaženi branje virov", "Kreator prebere odobrene vire in predlaga kraje."],
  ["Poišči fotografije (Wikimedia)", "Poišče proste fotografije krajev na Wikimedia Commons."],
  ["Shrani ureditev", "Shrani urejeni predlog kraja."],
  ["Shrani ročno točko", "Shrani ročno postavljeno lokacijo predloga."],
  ["Ročno določi", "Lokacijo predloga postavite ročno na zemljevidu."],
  ["Razveljavi potrditev", "Razveljavi potrditev lokacije; gostom je takoj skrita."],
  ["Razveljavi zavrnitev", "Vrne zavrnjeni predlog v čakalno vrsto."],
  ["Zavrni izbrane", "Zavrne vse izbrane predloge."],
  ["Potrdi za", "Potrdi vse izbrane predloge."],
  ["Ponovno ovrednoti predloge", "Ponovno razvrsti odprte predloge po trenutnih pravilih."],
  ["Ponovno razreši nerazrešene", "Ponovno poskusi najti lokacije predlogov brez lokacije."],
  ["Prevedi v EN/DE/IT", "Prevede besedilo predloga v angleščino, nemščino in italijanščino."],
];

/** Same label, different meaning per admin tab (left sidebar label). */
const CONTEXTUAL: Record<string, Entry[]> = {
  "Naročila": [
    ["Potrdi", "Potrdi naročilo; gost dobi obvestilo."],
    ["Zavrni", "Zavrne naročilo."],
    ["Prekliči", "Ne spremeni stanja naročila."],
  ],
  "Pregled": [
    ["Potrdi", "Potrdi to naročilo."],
    ["Zavrni", "Zavrne to naročilo."],
  ],
  "Okolica": [
    ["Potrdi", "Potrdi predlagano razdaljo za ta kraj."],
    ["Uredi", "Ročno vpišete razdaljo v metrih."],
    ["Razveljavi", "Razveljavi potrjeno razdaljo."],
  ],
  "Kreator vodnika": [
    ["Potrdi", "Potrdi lokacijo predloga; kraj postane viden gostom po objavi."],
    ["Zavrni", "Zavrne predlog; ime ostane na seznamu zavrnjenih."],
    ["Odobri", "Odobri vir ali fotografijo za uporabo v vodniku."],
    ["Uredi", "Uredi ta predlog ali vir."],
    ["Izbriši", "Izbriše ta vir."],
  ],
  "Obvestila": [
    ["Uredi", "Uredi to obvestilo."],
    ["Izbriši", "Izbriše obvestilo; gostom je takoj skrito."],
  ],
};

/** Labels that only appear as part of a longer, dynamic text. */
const PREFIX_RULES: Entry[] = [
  ["Potrdi za", "Potrdi vse izbrane predloge."],
  ["Sprosti", "Trajno izbriše prikazane neuporabljene datoteke in sprosti prostor."],
  ["Shrani izbrane datume", "Shrani datume in popravke izbranih dogodkov. Gostje jih vidijo po objavi."],
  ["Datumi shranjeni", "Izbrani datumi so shranjeni v osnutek. Gostje jih vidijo po objavi."],
  ["Potrdi vse", "Potrdi vse izbrane predloge naenkrat."],
  ["Odjavi povsod", "Odjavi vse prijave na vseh napravah, tudi to."],
  ["Nedavno izbrisano", "Pokaže koš z izbrisanimi sekcijami, kategorijami in vnosi."],
  ["Sporočila", "Sporočila gostov in vaši odgovori."],
  ["Naročila", "Naročila gostov (ponudba, najem). Tu jih potrdite, zavrnete ali označite kot prevzeta."],
  ["Krog", "Prikaže ta krog obrazca."],
  ["Odstrani dogodek", "Odstrani ta dogodek iz obrazca."],
  ["Izberi ikono", "Izbere to ikono za ploščico kategorije."],
  ["Uredi kategorijo", "Odpre urejanje te kategorije."],
  ["Odstrani priporočilo", "Odstrani to priporočilo iz obrazca."],
  ["Odstrani fotografijo", "Odstrani to fotografijo."],
  ["Pozabi pravilo", "Izbriše to pravilo agenta."],
  ["Objavljeno —", "Vodnik je objavljen. Klik ga preklopi nazaj v osnutek (gostom ni več viden)."],
  ["Osnutek —", "Vodnik je osnutek. Klik ga objavi gostom."],
  ["Objavljam", "Objava poteka."],
  ["Soba/parcela", "Odpre ta pogovor z gostom."],
  ["Odstrani kontakt", "Odstrani ta nujni kontakt (shrani se z »Shrani kontakte«)."],
  ["Izbriši mapo", "Izbriše to sliko mape. Pred brisanjem aplikacija vpraša za potrditev."],
  // Generic fallbacks — keep last.
  ["Premakni", "Premakne element eno mesto naprej ali nazaj v vrstnem redu."],
  ["Odstrani", "Odstrani to postavko s seznama."],
];

const TESTID_RULES: Entry[] = [
  ["button-cover-photos-upload", "Doda fotografije za prvo stran (do 12)."],
  ["button-cover-photo-remove", "Odstrani to fotografijo s prve strani."],
  ["button-toggle-panorama", "Označi fotografijo kot panoramo (360°) ali to oznako odstrani."],
  ["button-category-ordering", "Vklopi ali izklopi naročanje za vse vnose te kategorije."],
  ["button-run-import", "Zažene agenta, ki gradivo razporedi v obrazec."],
  ["button-run-update", "Agent pripravi predogled »staro → novo«; nič se ne shrani brez potrditve."],
  ["button-run-new-guide-agent", "Agent predlaga dvojnik vodnika iz vpisanega stavka."],
  ["switch-system-tile-", "Pokaže ali skrije to sistemsko ploščico gostom. Velja, ko shranite nastavitve; gostje vidijo po objavi."],
  ["switch-tour-recording", "Vklopi ali izklopi snemanje tur za ta vodnik. Snemanje je trenutno začasno ustavljeno za vse vodnike."],
  ["button-gpx-upload", "Naloži ali zamenja pot GPX tega vnosa."],
  ["admin-message-thread", "Odpre ta pogovor z gostom."],
  ["import-chat-suggestion", "Pošlje predlagano vprašanje agentu."],
  ["toggle-preview-mode-view", "Predogled deluje kot pri gostu (klik odpre vsebino)."],
  ["toggle-preview-mode-edit", "Klik na element v predogledu odpre njegovo urejanje."],
];

const norm = (entries: Entry[]) => new Map(entries.map(([k, v]) => [normalizeHelpLabel(k), v]));
const GENERAL_MAP = norm(GENERAL);
const CONTEXT_MAPS = new Map(Object.entries(CONTEXTUAL).map(([ctx, entries]) => [normalizeHelpLabel(ctx), norm(entries)]));
const PREFIXES = PREFIX_RULES.map(([k, v]) => [normalizeHelpLabel(k), v] as const);

export function findAdminHelp(label: string, options: { context?: string | null; testId?: string | null } = {}): string | null {
  const key = normalizeHelpLabel(label);
  if (key) {
    const ctx = options.context ? CONTEXT_MAPS.get(normalizeHelpLabel(options.context)) : undefined;
    const hit = ctx?.get(key) ?? GENERAL_MAP.get(key);
    if (hit) return hit;
    for (const [prefix, text] of PREFIXES) if (prefix && key.startsWith(prefix)) return text;
  }
  if (options.testId) {
    for (const [prefix, text] of TESTID_RULES) if (options.testId.startsWith(prefix)) return text;
  }
  return null;
}
