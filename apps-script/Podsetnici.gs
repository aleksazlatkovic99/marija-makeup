/**
 * Daily schedule e-mail for Marija ("Podsetnici").
 *
 * Every morning (08:00–09:00, Europe/Belgrade) she gets ONE e-mail with:
 *   1. Tomorrow's full list (24 h ahead): time, client, service, place, Instagram, phone, wishes, status.
 *   2. The day after tomorrow (48 h ahead) as an early heads-up.
 *   3. Every change since the previous e-mail: new bookings, cancellations, moved appointments.
 * The e-mail is sent even when tomorrow is empty, so a missing e-mail always means something is wrong.
 *
 * Setup (once): paste this file into the same Apps Script project as the booking page,
 * run `posaljiTestPodsetnik` (an e-mail must arrive within a minute), then run `ukljuciPodsetnike`.
 * Every function name here starts with `pod` or is in Serbian, so nothing clashes with Code.gs.
 */

const POD = {
  // Who gets the e-mail. Falls back to CONFIG.OWNER_EMAIL from Code.gs.
  TO: '',
  // Optional copy, e.g. your own address, so you can see every e-mail too. Leave '' for none.
  CC: '',
  // Spreadsheet ID; leave '' if the script is bound to the booking sheet.
  SPREADSHEET_ID: '',
  SHEET_NAME: '',            // '' = CONFIG.SHEET_NAME or 'Bookings'
  TIME_ZONE: 'Europe/Belgrade',
  SEND_HOUR: 8,
  CHANGE_WINDOW_DAYS: 30,    // changes are tracked for appointments in the next N days
  STATE_SHEET: 'Podsetnici stanje',
  LOG_SHEET: 'Podsetnici log',
};

// Column headers are matched loosely (case and accents ignored), so the sheet can be in Serbian or English.
const POD_COLUMNS = {
  date: ['datum', 'date', 'dan'],
  time: ['vreme', 'time', 'termin', 'sat'],
  name: ['ime i prezime', 'ime', 'name', 'full name', 'klijent', 'klijentkinja'],
  status: ['status'],
  type: ['usluga', 'tip', 'type', 'service', 'gde'],
  instagram: ['instagram', 'ig'],
  phone: ['telefon', 'phone', 'broj'],
  email: ['email', 'e-mail', 'mejl'],
  city: ['mesto', 'city', 'grad', 'location'],
  address: ['adresa', 'address'],
  wishes: ['zelje', 'wishes', 'dodatno', 'extras', 'napomena', 'notes'],
  total: ['ukupno', 'total', 'cena', 'price'],
};

const POD_DAYS = ['nedelja', 'ponedeljak', 'utorak', 'sreda', 'četvrtak', 'petak', 'subota'];
const POD_MONTHS = ['januar', 'februar', 'mart', 'april', 'maj', 'jun', 'jul', 'avgust', 'septembar', 'oktobar', 'novembar', 'decembar'];

// ---------------------------------------------------------------------------
// Functions to run by hand from the Apps Script editor
// ---------------------------------------------------------------------------

/** Turns the daily e-mail on (safe to run again; it never creates duplicates). */
function ukljuciPodsetnike() {
  iskljuciPodsetnike();
  ScriptApp.newTrigger('podPosaljiDnevniRaspored').timeBased()
    .atHour(POD.SEND_HOUR).nearMinute(0).everyDays(1).inTimezone(POD.TIME_ZONE).create();
  podLog_('Uključeno', 'Dnevni podsetnik svaki dan oko ' + POD.SEND_HOUR + ':00 (' + POD.TIME_ZONE + ')');
}

/** Turns the daily e-mail off. */
function iskljuciPodsetnike() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'podPosaljiDnevniRaspored') ScriptApp.deleteTrigger(t);
  });
}

/** Sends the e-mail right now (subject starts with [TEST]) without touching the change tracking. */
function posaljiTestPodsetnik() {
  podSend_(new Date(), true);
}

/** Writes to the log which sheet columns were found; nothing is sent. */
function proveriKolone() {
  const sh = podSheet_();
  const map = podColumnMap_(sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]);
  Logger.log('List: ' + sh.getName() + ', redova: ' + (sh.getLastRow() - 1));
  Object.keys(POD_COLUMNS).forEach(function (k) {
    Logger.log((map[k] == null ? 'NEMA   ' : 'kolona ' + (map[k] + 1) + '  ') + k);
  });
}

// ---------------------------------------------------------------------------
// Trigger target
// ---------------------------------------------------------------------------

function podPosaljiDnevniRaspored() {
  podSend_(new Date(), false);
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function podSend_(now, isTest) {
  const tz = POD.TIME_ZONE;
  const today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const d1 = podAddDays_(today, 1), d2 = podAddDays_(today, 2);
  const all = podReadBookings_();
  const active = all.filter(function (b) { return !b.cancelled && !b.blocked; });
  const tomorrow = podForDay_(active, d1), dayAfter = podForDay_(active, d2);
  const blocked1 = all.some(function (b) { return b.blocked && b.date === d1; });
  const blocked2 = all.some(function (b) { return b.blocked && b.date === d2; });

  const windowEnd = podAddDays_(today, POD.CHANGE_WINDOW_DAYS);
  const current = active.filter(function (b) { return b.date > today && b.date <= windowEnd; });
  const previous = podReadState_();
  const changes = previous ? podDiff_(previous, current) : null;

  const subject = (isTest ? '[TEST] ' : '') + 'Raspored za sutra, ' + podPretty_(d1) + ': ' + podCount_(tomorrow.length);
  const html = podHtml_(d1, tomorrow, blocked1, d2, dayAfter, blocked2, changes);
  const to = POD.TO || (typeof CONFIG !== 'undefined' && CONFIG.OWNER_EMAIL);
  if (!to) throw new Error('Podsetnici: nema adrese. Upiši POD.TO ili CONFIG.OWNER_EMAIL.');
  const opts = { htmlBody: html, name: 'Podsetnik za raspored' };
  if (POD.CC) opts.cc = POD.CC;
  MailApp.sendEmail(to, subject, podPlain_(d1, tomorrow, d2, dayAfter, changes), opts);

  if (!isTest) podWriteState_(current);
  podLog_(isTest ? 'Test poslat' : 'Poslato', subject + (changes ? ' | izmena: ' + changes.length : ''));
}

function podSheet_() {
  const ss = POD.SPREADSHEET_ID ? SpreadsheetApp.openById(POD.SPREADSHEET_ID) : SpreadsheetApp.getActive();
  if (!ss) throw new Error('Podsetnici: upiši POD.SPREADSHEET_ID (skripta nije vezana za tabelu).');
  const name = POD.SHEET_NAME || (typeof CONFIG !== 'undefined' && CONFIG.SHEET_NAME) || 'Bookings';
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('Podsetnici: nema lista "' + name + '".');
  return sh;
}

function podKey_(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'dj').replace(/[^a-z0-9 -]/g, '').trim();
}

function podColumnMap_(header) {
  const keys = header.map(podKey_), map = {};
  Object.keys(POD_COLUMNS).forEach(function (field) {
    for (let i = 0; i < POD_COLUMNS[field].length && map[field] == null; i++) {
      const idx = keys.indexOf(POD_COLUMNS[field][i]);
      if (idx !== -1 && Object.keys(map).every(function (f) { return map[f] !== idx; })) map[field] = idx;
    }
  });
  if (map.date == null || map.time == null) throw new Error('Podsetnici: nisu pronađene kolone za datum i vreme. Pokreni proveriKolone.');
  return map;
}

function podCell_(v, kind) {
  const tz = POD.TIME_ZONE;
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  let s = String(v == null ? '' : v).trim();
  if (kind === 'date') {
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    m = s.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  }
  if (kind === 'time') {
    const m = s.match(/^(\d{1,2})(?::(\d{2}))?/);
    if (m) return ('0' + m[1]).slice(-2) + ':' + (m[2] || '00');
  }
  return s;
}

function podReadBookings_() {
  const sh = podSheet_();
  const range = sh.getDataRange();
  const values = range.getValues();
  // Times are read as shown in the sheet: Sheets stores a time as a date in 1899, which time zones turn into odd minutes.
  const shown = range.getDisplayValues();
  const map = podColumnMap_(values[0]);
  return values.slice(1).map(function (row, i) {
    const get = function (r, f, kind) { return map[f] == null ? '' : podCell_(kind === 'time' ? shown[i + 1][map[f]] : r[map[f]], kind); };
    const status = get(row, 'status');
    const st = podKey_(status);
    return {
      date: get(row, 'date', 'date'), time: get(row, 'time', 'time'), name: get(row, 'name'),
      status: status, type: get(row, 'type'), instagram: get(row, 'instagram').replace(/^@+/, ''),
      phone: get(row, 'phone'), email: get(row, 'email'), city: get(row, 'city'), address: get(row, 'address'),
      wishes: get(row, 'wishes'), total: get(row, 'total'),
      cancelled: /^(otkaz|cancel)/.test(st),
      blocked: /^(blok|block|zauzet|slobodan dan)/.test(st),
    };
  }).filter(function (b) { return /^\d{4}-\d{2}-\d{2}$/.test(b.date); });
}

function podForDay_(list, date) {
  return list.filter(function (b) { return b.date === date; }).sort(function (a, b) { return a.time < b.time ? -1 : 1; });
}

function podId_(b) { return podKey_(b.name) + '|' + podKey_(b.instagram); }
function podSlot_(b) { return b.date + ' ' + b.time; }

/** Compares the previous snapshot with now: new, cancelled and moved appointments. */
function podDiff_(prev, cur) {
  const key = function (b) { return podId_(b) + '|' + podSlot_(b); };
  const prevKeys = {}, curKeys = {};
  prev.forEach(function (b) { prevKeys[key(b)] = b; });
  cur.forEach(function (b) { curKeys[key(b)] = b; });
  const added = cur.filter(function (b) { return !prevKeys[key(b)]; });
  const removed = prev.filter(function (b) { return !curKeys[key(b)]; });
  const out = [];
  added.forEach(function (b) {
    const i = removed.findIndex(function (r) { return podId_(r) === podId_(b); });
    if (i !== -1) { out.push({ kind: 'Pomeren termin', b: b, from: removed[i] }); removed.splice(i, 1); }
    else out.push({ kind: 'Nova rezervacija', b: b });
  });
  removed.forEach(function (b) { out.push({ kind: 'Otkazano', b: b }); });
  return out.sort(function (x, y) { return podSlot_(x.b) < podSlot_(y.b) ? -1 : 1; });
}

function podStateSheet_() {
  const ss = podSheet_().getParent();
  let sh = ss.getSheetByName(POD.STATE_SHEET);
  if (!sh) { sh = ss.insertSheet(POD.STATE_SHEET); sh.hideSheet(); }
  return sh;
}
function podReadState_() {
  const v = podStateSheet_().getRange('A1').getValue();
  return v ? JSON.parse(v) : null;
}
function podWriteState_(list) {
  const slim = list.map(function (b) { return { date: b.date, time: b.time, name: b.name, instagram: b.instagram, type: b.type }; });
  podStateSheet_().getRange('A1').setValue(JSON.stringify(slim));
}

function podLog_(what, detail) {
  const ss = podSheet_().getParent();
  let sh = ss.getSheetByName(POD.LOG_SHEET);
  if (!sh) { sh = ss.insertSheet(POD.LOG_SHEET); sh.appendRow(['Vreme', 'Šta', 'Detalji']); }
  sh.appendRow([Utilities.formatDate(new Date(), POD.TIME_ZONE, 'yyyy-MM-dd HH:mm'), what, detail]);
}

function podAddDays_(ymd, n) {
  const p = ymd.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.toISOString().slice(0, 10);
}
function podPretty_(ymd) {
  const p = ymd.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return POD_DAYS[d.getUTCDay()] + ' ' + p[2] + '. ' + POD_MONTHS[p[1] - 1];
}
function podShort_(ymd) { const p = ymd.split('-').map(Number); return p[2] + '. ' + POD_MONTHS[p[1] - 1]; }
function podCount_(n) {
  if (n === 0) return 'nema termina';
  return n + (n % 10 === 1 && n % 100 !== 11 ? ' termin' : ' termina');
}
function podEsc_(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function podPlace_(b) {
  const home = /adres|home|dolaz/.test(podKey_(b.type)) || !!b.address;
  return home ? 'Dolazak: ' + [b.city, b.address].filter(String).join(', ') : 'Studio';
}

function podTable_(list) {
  const td = 'style="padding:8px 10px;border-top:1px solid #ddd2c5;vertical-align:top"';
  return '<table style="width:100%;border-collapse:collapse;font-size:14px">' + list.map(function (b) {
    const contact = [b.instagram ? '@' + b.instagram : '', b.phone].filter(String).join(' · ');
    return '<tr><td ' + td + '><b>' + podEsc_(b.time) + '</b></td><td ' + td + '><b>' + podEsc_(b.name || '(bez imena)') + '</b>' +
      (contact ? '<br><span style="color:#7d6965">' + podEsc_(contact) + '</span>' : '') +
      '<br>' + podEsc_(podPlace_(b)) +
      (b.wishes ? '<br><i>Želje: ' + podEsc_(b.wishes) + '</i>' : '') +
      (b.status ? '<br><span style="color:#7d6965">Status: ' + podEsc_(b.status) + '</span>' : '') +
      (b.total ? '<br><span style="color:#7d6965">Ukupno: ' + podEsc_(b.total) + '</span>' : '') + '</td></tr>';
  }).join('') + '</table>';
}

function podHtml_(d1, list1, blocked1, d2, list2, blocked2, changes) {
  const h = function (t) { return '<h2 style="font-size:17px;margin:22px 0 6px;color:#3F2021">' + t + '</h2>'; };
  const empty = function (blocked) { return '<p style="color:#7d6965">' + (blocked ? 'Slobodan dan (blokirano).' : 'Nema zakazanih termina.') + '</p>'; };
  let html = '<div style="font-family:Arial,sans-serif;color:#2e1b1b;max-width:560px">';
  html += '<p>Dobro jutro, Marija! 💄</p>';
  html += h('Sutra, ' + podPretty_(d1) + ' (' + podCount_(list1.length) + ')') + (list1.length ? podTable_(list1) : empty(blocked1));
  html += h('Prekosutra, ' + podPretty_(d2) + ' (' + podCount_(list2.length) + ')') + (list2.length ? podTable_(list2) : empty(blocked2));
  html += h('Izmene od prošlog podsetnika');
  if (!changes) html += '<p style="color:#7d6965">Ovo je prvi podsetnik. Izmene se prate od sutra.</p>';
  else if (!changes.length) html += '<p style="color:#7d6965">Nema izmena.</p>';
  else html += '<ul style="padding-left:18px">' + changes.map(function (c) {
    return '<li><b>' + c.kind + ':</b> ' + podEsc_(c.b.name || '@' + c.b.instagram) + ', ' +
      (c.from ? podShort_(c.from.date) + ' ' + c.from.time + ' → ' : '') + podShort_(c.b.date) + ' u ' + c.b.time + '</li>';
  }).join('') + '</ul>';
  return html + '<p style="color:#7d6965;font-size:12px;margin-top:24px">Ovaj mejl stiže svako jutro, i kada nema termina. Ako jednog jutra ne stigne, nešto nije u redu.</p></div>';
}

function podPlain_(d1, list1, d2, list2, changes) {
  const lines = function (list) {
    return list.length ? list.map(function (b) { return '  ' + b.time + '  ' + (b.name || '@' + b.instagram) + ' (' + podPlace_(b) + ')'; }).join('\n') : '  Nema zakazanih termina.';
  };
  return 'Sutra, ' + podPretty_(d1) + ':\n' + lines(list1) + '\n\nPrekosutra, ' + podPretty_(d2) + ':\n' + lines(list2) +
    '\n\nIzmene: ' + (!changes ? 'prvi podsetnik' : changes.length ? changes.map(function (c) { return c.kind + ': ' + (c.b.name || c.b.instagram) + ' ' + c.b.date + ' ' + c.b.time; }).join('; ') : 'nema');
}
