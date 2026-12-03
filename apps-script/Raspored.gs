/**
 * Raspored.gs: the "Raspored" sheet, an easy-to-read overview for Marija.
 *
 * Upcoming appointments (today onwards, cancelled ones left out), sorted by date and time and
 * grouped by month and day, e.g.
 *
 *     FEBRUAR 2027
 *     subota, 15. februara 2027.  ·  3 termina
 *       09:00–10:00   Ana Anić      U studiju           Potvrđeno   +381 ...   @ana
 *       10:00–13:00   Mina Minić    Dolazak na adresu   Na čekanju  ...
 *
 * The sheet is rebuilt by the script (never edit it by hand, changes go in "Bookings"):
 * after every new booking, after every change in "Bookings", after the Potvrdi / Otkaži buttons,
 * every night at 3 h (from ukljuciPotvrde), and from the menu "💄 Marija → Osveži raspored".
 */

const RAS = {
  SHEET: 'Raspored',
  HEADERS: ['Vreme', 'Ime i prezime', 'Usluga', 'Status', 'Telefon', 'Instagram', 'Adresa', 'Želje / beleška'],
  WIDTHS: [110, 190, 150, 110, 140, 150, 230, 280],
  MONTHS: ['JANUAR', 'FEBRUAR', 'MART', 'APRIL', 'MAJ', 'JUN', 'JUL', 'AVGUST', 'SEPTEMBAR', 'OKTOBAR', 'NOVEMBAR', 'DECEMBAR'],
  COLOR_MONTH: '#7A3E48',
  COLOR_DAY: '#F6E7E4',
  COLOR_STATUS: { cekanje: '#FFF4CC', potvrdjeno: '#DDF2E1', blokirano: '#E8E4F5' },
};

/** Menu in the spreadsheet, so Marija can refresh the overview herself. */
function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('💄 Marija').addItem('Osveži raspored', 'osveziRaspored').addToUi();
  } catch (e) { /* opened without a screen (e.g. by a script) */ }
}

/** Rebuilds the "Raspored" sheet. Safe to run any time; it only reads "Bookings". */
function osveziRaspored() {
  const list = rasUpcoming_();
  const ss = spreadsheet_();
  let sh = ss.getSheetByName(RAS.SHEET);
  if (!sh) sh = ss.insertSheet(RAS.SHEET, 0);
  sh.clear();

  const W = RAS.HEADERS.length;
  const values = [];
  const looks = []; // [rowIndex, kind, extra]
  const blank = function () { return new Array(W).fill(''); };
  const now = nowInZone_();
  const title = blank(); title[0] = 'Raspored termina'; values.push(title); looks.push([values.length, 'title']);
  const hint = blank();
  hint[0] = 'Osveženo ' + now.d + '. ' + now.m + '. ' + now.y + '. u ' + now.h + ':' + pad_(now.min) +
    '  ·  Ovaj list se pravi sam. Izmene radi u listu „' + CONFIG.SHEET_NAME + '“.';
  values.push(hint); looks.push([values.length, 'hint']);
  values.push(RAS.HEADERS.slice()); looks.push([values.length, 'head']);

  if (!list.length) {
    const r = blank(); r[0] = 'Nema zakazanih termina.'; values.push(r); looks.push([values.length, 'hint']);
  }
  let month = '';
  let day = '';
  const links = [];
  list.forEach(function (b) {
    const p = b.date.split('-').map(Number);
    const m = RAS.MONTHS[p[1] - 1] + ' ' + p[0];
    if (m !== month) {
      month = m;
      const r = blank(); r[0] = m; values.push(r); looks.push([values.length, 'month']);
    }
    if (b.date !== day) {
      day = b.date;
      const count = list.filter(function (x) { return x.date === b.date && !x.blocked; }).length;
      const r = blank();
      r[0] = prettyDate_(b.date, 'sr') + (count ? '  ·  ' + count + ' ' + rasTermina_(count) : '');
      values.push(r); looks.push([values.length, 'day']);
    }
    const r = blank();
    r[0] = b.allDay ? 'ceo dan' : b.time + '–' + endOf_(b);
    r[1] = b.blocked ? '— blokirano —' : b.name;
    r[2] = b.blocked ? '' : (b.service || (b.home ? 'Dolazak na adresu' : 'U studiju'));
    r[3] = b.status || 'Na čekanju';
    r[4] = b.phone;
    r[5] = b.instagram ? '@' + b.instagram : '';
    r[6] = b.home ? [b.address, b.city].filter(String).join(', ') : '';
    r[7] = [b.wishes, b.note].filter(String).join(' · ');
    values.push(r);
    looks.push([values.length, 'row', plainKey_(r[3])]);
    if (b.instagram) links.push([values.length, 6, r[5], 'https://instagram.com/' + encodeURIComponent(b.instagram)]);
  });

  const all = sh.getRange(1, 1, values.length, W);
  all.setNumberFormat('@'); // "09:00" and phone numbers stay exactly as written
  all.setValues(values);
  all.setFontFamily('Arial').setFontSize(11).setVerticalAlignment('middle');
  looks.forEach(function (l) {
    const row = sh.getRange(l[0], 1, 1, W);
    if (l[1] === 'title') row.setFontSize(18).setFontWeight('bold').setFontColor(RAS.COLOR_MONTH);
    else if (l[1] === 'hint') row.setFontSize(10).setFontColor('#8C7A76').setFontStyle('italic');
    else if (l[1] === 'head') row.setFontWeight('bold').setFontColor('#8C7A76').setBorder(false, false, true, false, false, false);
    else if (l[1] === 'month') { row.setBackground(RAS.COLOR_MONTH).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(12); sh.setRowHeight(l[0], 30); }
    else if (l[1] === 'day') { row.setBackground(RAS.COLOR_DAY).setFontWeight('bold').setFontColor('#4A2A2F'); sh.setRowHeight(l[0], 26); }
    else if (l[1] === 'row') {
      const k = l[2];
      const color = /^potvr/.test(k) ? RAS.COLOR_STATUS.potvrdjeno : isBlockedStatus_(k) ? RAS.COLOR_STATUS.blokirano : RAS.COLOR_STATUS.cekanje;
      sh.getRange(l[0], 4).setBackground(color);
      sh.getRange(l[0], 1).setFontWeight('bold');
    }
  });
  links.forEach(function (l) {
    try {
      sh.getRange(l[0], l[1]).setRichTextValue(SpreadsheetApp.newRichTextValue().setText(l[2]).setLinkUrl(l[3]).build());
    } catch (e) { /* plain text is fine too */ }
  });
  RAS.WIDTHS.forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  sh.setFrozenRows(3);
  return list.length;
}

/** Bookings and blocks from today on, without cancelled ones, sorted by date and time. */
function rasUpcoming_() {
  const sh = bookingsSheet_();
  if (sh.getLastRow() < 2) return [];
  const cols = columnMap_(sh);
  const range = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn());
  const values = range.getValues();
  const shown = range.getDisplayValues();
  const now = nowInZone_();
  const today = ymd_(now.y, now.m, now.d);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const b = rowObj_(cols, values[i], shown[i]);
    if (!validDate_(b.date) || b.date < today || isCancelledStatus_(b.status)) continue;
    if (!b.name && !b.status && !b.time) continue; // empty row
    b.blocked = isBlockedStatus_(b.status);
    b.allDay = !validTime_(b.time);
    if (b.allDay && !b.blocked) continue; // a booking without a usable time can't be placed
    out.push(b);
  }
  out.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return parseInt(a.time, 10) - parseInt(b.time, 10);
  });
  return out;
}

function rasTermina_(n) { return n % 10 === 1 && n % 100 !== 11 ? 'termin' : 'termina'; }
