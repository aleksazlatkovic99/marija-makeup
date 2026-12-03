# Puštanje sajta u rad (oko 30 minuta)

Sve se radi **u Marijinom Google nalogu** (`marijajmakeup@gmail.com`), u pregledaču na računaru.
Tako mejlovi stižu sa njenog Gmail-a, a tabela sa terminima je njena.

## Šta se gde nalazi

| Deo | Gde je | Šta radi |
|---|---|---|
| Google tabela, list **Bookings** | Google Drive | Svi termini. Jedan red je jedan upit. |
| `Code.gs` | Apps Script | Prikazuje sajt, daje slobodne termine, upisuje upit, šalje mejl Mariji i klijentkinji. |
| `Pravila.gs` | Apps Script | Podešavanja (cene, radno vreme, mejl…) i pravila zakazivanja. |
| `Podsetnici.gs` | Apps Script | Svako jutro (8–9 h) šalje Mariji raspored za sutra i prekosutra, i izmene. |
| `Potvrde.gs` | Apps Script | Dugmad „Potvrdi / Otkaži“ u mejlu, Google kalendar, mejl klijentkinji, boje u tabeli. |
| `Raspored.gs` | Apps Script | List **Raspored**: budući termini grupisani po mesecima i danima. |
| `index` (HTML) | Apps Script | Sama stranica (`index.html`). |

Fajlove kopiraš sa GitHub-a: otvori fajl i klikni dugme **Copy raw file** (ikonica dva kvadratića gore desno).

## 1. Tabela i projekat

1. Na [sheets.new](https://sheets.new) napravi novu tabelu i nazovi je npr. **Marija – termini**.
2. U tabeli: **Proširenja → Apps Script** (Extensions → Apps Script). Otvara se novi projekat. Nazovi ga **Marija – zakazivanje**.
3. Levo, kod **Datoteke**, već postoji `Code.gs`: obriši njegov sadržaj i nalepi sadržaj fajla `apps-script/Code.gs`.
4. Klikni **+ → Skripta**, nazovi je `Pravila` i nalepi `apps-script/Pravila.gs`.
5. Klikni **+ → Skripta**, nazovi je `Podsetnici` i nalepi `apps-script/Podsetnici.gs`.
6. Klikni **+ → HTML**, nazovi ga tačno `index` (bez `.html`) i nalepi ceo `index.html` iz glavnog foldera.
7. Klikni **Sačuvaj** (ikonica diska).
8. Levo, kod **Podešavanja projekta** (zupčanik), za **Vremensku zonu** izaberi **(GMT+01:00) Central European Time – Belgrade**.

## 2. Priprema tabele i provera mejlova

Gore u alatnoj traci izaberi funkciju iz padajućeg menija i klikni **Pokreni** (Run).

1. **`podesiTabelu`**: pravi list `Bookings` sa svim kolonama.
   - Prvi put Google traži dozvolu: **Pregledaj dozvole**, pa izaberi nalog.
   - Ako piše „Google nije verifikovao ovu aplikaciju“: **Napredno → Idi na Marija – zakazivanje (nebezbedno) → Dozvoli**. Ovo je normalno za sopstvene skripte, jer aplikaciju je napravila sama Marija.
2. **`testirajMejlove`**: na Marijin mejl za minut stižu 2 mejla sa `[TEST]` u naslovu. Jedan je „novi upit“, a drugi je kopija onoga što dobija klijentkinja.
3. **`proveriTermine`**: u dnevniku (Execution log) piše koliko slobodnih dana ima po mesecu. To pokazuje da pravila rade.

## 3. Objava sajta

1. Gore desno: **Primeni → Nova primena** (Deploy → New deployment).
2. Zupčanik pored „Izaberite tip“ → **Veb aplikacija** (Web app).
3. **Izvršavanje kao: Ja** (Execute as: Me). **Ko ima pristup: Svako** (Anyone).
4. **Primeni**. Kopiraj **URL veb aplikacije** (završava se sa `/exec`). To je adresa sajta.
5. Otvori adresu na telefonu i zakaži probni termin sa svojim mejlom:
   - u tabeli se pojavljuje novi red sa statusom „Na čekanju“;
   - Mariji stiže „Upit za termin…“, a tebi „Primili smo vaš upit…“;
   - kada ponovo otvoriš sajt, taj sat više nije slobodan.
6. Probni red posle toga obriši iz tabele, ili mu stavi status „Otkazano“.

Link stavi u Instagram bio. Google iznad stranice prikazuje traku „Ovu aplikaciju je napravio korisnik Google Apps Script-a“. To se ne može ukloniti na besplatnom nalogu, ali ne smeta zakazivanju.

## 4. Jutarnji podsetnici

1. Pokreni **`proveriKolone`**: u dnevniku mora da piše `kolona N` za `date`, `time`, `name` i `status`.
2. Pokreni **`posaljiTestPodsetnik`**: stiže mejl `[TEST] Raspored za sutra…`.
3. Pokreni **`ukljuciPodsetnike`**: od sutra mejl stiže sam, svako jutro između 8 i 9.

Isključivanje: pokreni `iskljuciPodsetnike`.

## 5. Potvrde jednim klikom i Google kalendar

1. **+ → Skripta**, nazovi je `Potvrde` i nalepi `apps-script/Potvrde.gs`. Zameni i ceo `Code.gs` novom verzijom.
2. U `Potvrde`, u redu `SITE_URL: ''`, između navodnika nalepi adresu sajta (onu što se završava sa `/exec`). Sačuvaj.
3. Pokreni **`ukljuciPotvrde`** i dozvoli pristup (sada traži i Google kalendar).
4. **Primeni → Upravljaj primenama → olovka → Nova verzija → Primeni.**

Šta se dešava posle toga:
- U mejlu o novom upitu Marija ima dugmad **✅ Potvrdi termin** i **❌ Otkaži**. Klikne dugme, pa na stranici koja se otvori još jednom potvrdi.
- **Potvrđeno:** termin ide u Google kalendar „Marija – termini“ (Marija dobija pozivnicu, pa ga vidi u svom kalendaru), a klijentkinji stiže mejl „Vaš termin je potvrđen“.
- **Otkazano:** termin nestaje iz kalendara i na sajtu je ponovo slobodan, a klijentkinji stiže mejl sa linkom da izabere drugi termin.
- Isto se dešava kada Marija promeni status ručno u tabeli. Kad joj u tabeli promeni datum ili vreme, pomera se i događaj u kalendaru.
- Klijentkinja dobija svaki mejl samo jednom (kolona **Obavešteno**). Redovi koje Marija upiše sama idu u kalendar, ali se mejl ne šalje.
- Redovi u tabeli su obojeni: žuto Na čekanju, zeleno Potvrđeno, sivo Otkazano, ljubičasto Blokirano.

Isključivanje automatike za izmene u tabeli: `iskljuciPotvrde` (dugmad u mejlu i dalje rade).

## 6. List „Raspored“ (pregled po danima)

1. **+ → Skripta**, nazovi je `Raspored` i nalepi `apps-script/Raspored.gs`. Zameni i `Code.gs` i `Potvrde.gs` novim verzijama (u `Potvrde` ponovo upiši `SITE_URL`).
2. Pokreni **`ukljuciPotvrde`** još jednom.
3. **Primeni → Upravljaj primenama → olovka → Nova verzija → Primeni.**

U tabeli se pojavljuje list **Raspored**, prvi s leva: termini od danas nadalje, poređani po datumu i vremenu, grupisani po mesecima i danima, sa brojem termina za svaki dan. Otkazani termini se ne prikazuju. Instagram je link.

List se pravi sam: posle svakog novog upita, svake izmene u listu Bookings, dugmeta Potvrdi / Otkaži i svake noći u 3 h. Ručno: meni **💄 Marija → Osveži raspored** (prvi put traži dozvolu). Izmene se ne rade u Rasporedu, nego u listu Bookings.

## Kada se nešto promeni u kodu

Posle svake promene fajlova u Apps Script-u: **Primeni → Upravljaj primenama → olovka → Verzija: Nova verzija → Primeni**.
Bez toga sajt i dalje radi sa starim kodom. Adresa sajta ostaje ista.

Cene, radno vreme, mejl i ostala podešavanja menjaju se u `CONFIG`, na vrhu fajla `Pravila`. Ista podešavanja su i u `index.html` u repozitorijumu, za preview.

## Kako Marija koristi tabelu

- **Novi upit** stiže kao red sa statusom **Na čekanju**. Najlakše: dugme **Potvrdi termin** u mejlu. Može i ručno, statusom **Potvrđeno** u tabeli.
- **Otkazivanje:** status **Otkazano**. Termin odmah ponovo postaje slobodan na sajtu.
- **Slobodan dan:** novi red sa `Datum` npr. `2027-01-20`, `Vreme` = `ALL` i `Status` = `Blokirano`.
- **Blokiran jedan sat:** isto, samo sa vremenom, npr. `14:00`. Za više sati upiše se broj u `Trajanje (h)`.
- **Termin dogovoren preko Instagrama:** novi red sa datumom, vremenom, imenom i statusom „Potvrđeno“. Za dolazak na adresu u `Usluga` upiše „Dolazak na adresu“ (zauzima 3 sata).
- Kolone ne treba brisati. Mogu da se dodaju nove (npr. „Beleška“ već postoji za njene napomene).

## Pravila zakazivanja (podešena u `CONFIG`)

- Rade se svi dani, i nedelja, od 8 do 18 h. Studio je 1 sat, a dolazak na adresu 3 sata.
- Zakazuje se od sledećeg meseca do 12 meseci unapred.
- Tekući mesec se otvara posle 15., sa 20% popusta na preostale termine u studiju.
- Dolazak na adresu je moguć najmanje 14 dana unapred.
- Termin u studiju se ne može zakazati manje od 3 sata pre početka.

## Kako proveriti da sve radi

- **Izvršavanja** (Executions, levo u Apps Script-u): svaki poziv sajta i svaki podsetnik, sa statusom. Greške se vide tu.
- List **Mejl greške** u tabeli: pojavljuje se samo ako neki mejl o rezervaciji nije otišao. Rezervacija je i tada sačuvana.
- List **Podsetnici log**: po jedan red za svaki jutarnji mejl.
- Ako podsetnik pukne, Google sam šalje mejl o grešci.

## Ograničenja

- Običan Gmail nalog može preko skripte da pošalje **oko 100 mejlova dnevno**. Jedan upit troši 2, potvrda ili otkazivanje 1, a podsetnik 1. To je dovoljno za oko 30 upita dnevno.
- Ako neko pokuša da zakaže termin koji je drugi upravo uzeo, dobija poruku da je termin zauzet. Zaključavanje sprečava dvostruko zakazivanje.
