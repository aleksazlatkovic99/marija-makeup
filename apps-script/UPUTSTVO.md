# Dnevni podsetnik za Mariju

Svako jutro između 8 i 9 časova (po beogradskom vremenu) Marija dobija jedan mejl sa:

- **sutrašnjim spiskom** (24 h unapred): vreme, ime i prezime, Instagram, telefon, studio ili adresa, želje, status;
- **prekosutrašnjim spiskom** (48 h unapred), da se ranije pripremi;
- **svim izmenama** od prethodnog mejla: nove rezervacije, otkazivanja, pomereni termini.

Mejl stiže i kada nema termina. Ako jednog jutra ne stigne, znači da nešto nije u redu.
Primer mejla: `primer-mejla.png`.

Mejl šalje Google, a ne Claude: skripta radi u Marijinom Google nalogu, u istom Apps Script projektu kao stranica za zakazivanje.
Radi i kada je računar ugašen.

## Uključivanje (jednom, oko 5 minuta)

1. Otvori Google tabelu sa rezervacijama, pa **Proširenja → Apps Script** (Extensions → Apps Script).
2. Levo klikni **+** pored „Datoteke“ → **Skripta**, nazovi je `Podsetnici` i nalepi ceo sadržaj fajla `Podsetnici.gs`.
3. Gore izaberi funkciju **`proveriKolone`** i klikni **Pokreni**. Google će prvi put tražiti dozvolu (tabela + slanje mejla): odobri.
   U dnevniku (Execution log) mora da piše `kolona N` bar za `date`, `time`, `name` i `status`. Ako piše `NEMA`, javi mi nazive kolona.
4. Pokreni **`posaljiTestPodsetnik`**. Za minut stiže mejl sa naslovom `[TEST] Raspored za sutra…`.
5. Pokreni **`ukljuciPodsetnike`**. Od sutra mejl stiže sam, svaki dan.

Isključivanje: pokreni `iskljuciPodsetnike`.

## Kako da proveriš da stvarno radi

- **Okidači** (ikonica sata levo u Apps Script-u): tu mora da stoji `podPosaljiDnevniRaspored`, „Dnevno, 8–9 h“.
- **Izvršavanja** (Executions): svaki dan novi red sa statusom „Završeno“ (Completed). Greške se vide tu.
- U tabeli se pojavljuje list **„Podsetnici log“** sa redom za svaki poslat mejl (datum, vreme, naslov, broj izmena).
- Ako skripta pukne, Google automatski šalje mejl o grešci vlasniku naloga.
- Kopija za tebe: u `Podsetnici.gs` upiši svoju adresu u `CC: ''` i dobijaćeš isti mejl svako jutro.

## Napomene

- Google ne šalje u minut tačno: okidač „oko 8“ radi negde između 8:00 i 9:00.
- Otkazani termini (status „Otkazano“) se ne prikazuju u spisku, već samo u izmenama. Blokirani dani se prikazuju kao „Slobodan dan“.
- Skripta ne menja nijedan red u tabeli. Samo čita i dodaje dva svoja lista: „Podsetnici log“ i skriveni „Podsetnici stanje“.
