/**
 * Backend for Marija's booking page (Google Apps Script web app).
 *
 * Files in the same Apps Script project:
 *   Code.gs        this file: shows the page, gives free times, takes booking requests, sends booking e-mails
 *   Pravila.gs     CONFIG + booking rules (generated from index.html, shared with the local preview)
 *   Podsetnici.gs  daily schedule e-mail for Marija (separate trigger, only reads the sheet)
 *   Potvrde.gs     confirm / cancel buttons, Google Calendar, e-mail to the client, row colours
 *   Raspored.gs    the "Raspored" sheet: upcoming appointments grouped by day
 *   index          the page itself (index.html)
 *
 * Data: the "Bookings" sheet of the spreadsheet this script is attached to (or CONFIG.SPREADSHEET_ID).
 * Time zone: CONFIG.TIME_ZONE (Europe/Belgrade).
 */

// Column headers of the Bookings sheet, in order. The script finds columns by name, so Marija may
// reorder them or add her own; these names are also the ones Podsetnici.gs recognises.
const BOOKING_HEADERS_ = [
  'ID', 'Kreirano', 'Datum', 'Vreme', 'Trajanje (h)', 'Status', 'Usluga', 'Ime i prezime', 'Instagram',
  'Telefon', 'Email', 'Mesto', 'Adresa', 'Km', 'Želje', 'Cena šminke', 'Putni trošak', 'Ukupno',
  'Depozit', 'Popust', 'Jezik', 'Beleška', 'Kalendar', 'Obavešteno',
];
const STATUS_VALUES_ = ['Na čekanju', 'Potvrđeno', 'Otkazano', 'Blokirano'];
const NEW_STATUS_ = 'Na čekanju';
const MAIL_ERRORS_SHEET_ = 'Mejl greške';
const SCHEDULE_CACHE_KEY_ = 'schedule-v2';
const SCHEDULE_CACHE_SECONDS_ = 120; // longest a visitor can see an outdated calendar if the sheet changes another way

// ---------------------------------------------------------------------------
// Web app
// ---------------------------------------------------------------------------

function doGet(e) {
  // Links behind the "Potvrdi" / "Otkaži" buttons in Marija's e-mail (Potvrde.gs).
  if (e && e.parameter && e.parameter.termin) return statusPage_(e.parameter);
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('Marija Jezdimirović · Makeup studio')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/**
 * Called by the page: free times for the calendar.
 * The answer is kept in Google's cache for SCHEDULE_CACHE_SECONDS, so most visitors don't wait for the sheet to be read.
 * The cache is cleared on every new booking and whenever someone edits the Bookings sheet (onEdit below).
 */
function getSchedule() {
  const cache = scheduleCache_();
  const hit = cache && cache.get(SCHEDULE_CACHE_KEY_);
  if (hit) return JSON.parse(hit);
  const data = publicSchedule_(buildSchedule_(nowInZone_(), readRecords_(), CONFIG), CONFIG);
  if (cache) {
    try { cache.put(SCHEDULE_CACHE_KEY_, JSON.stringify(data), SCHEDULE_CACHE_SECONDS_); } catch (e) { /* too big or cache down: just skip */ }
  }
  return data;
}

/** Runs by itself whenever someone edits the spreadsheet by hand (e.g. Marija sets "Otkazano"). */
function onEdit(e) {
  if (!e || !e.range || e.range.getSheet().getName() === CONFIG.SHEET_NAME) clearScheduleCache_();
}

function scheduleCache_() {
  try { return CacheService.getScriptCache(); } catch (e) { return null; }
}
function clearScheduleCache_() {
  const cache = scheduleCache_();
  if (cache) { try { cache.remove(SCHEDULE_CACHE_KEY_); } catch (e) { /* nothing cached */ } }
}

/** Called by the page when a client sends a request. Errors are ERR_ codes the page translates. */
function submitBooking(form) {
  // Bots fill in the hidden "website" field: pretend it worked, save nothing.
  if (form && String(form.website || '').trim()) return { ok: true };

  const data = validateForm_(form, CONFIG);

  // Only one request at a time may check and write the sheet, so two people can't get the same slot.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('ERR_BUSY');
  let b;
  try {
    const schedule = buildSchedule_(nowInZone_(), readRecords_(), CONFIG);
    b = priceBooking_(schedule, data, CONFIG); // throws ERR_TAKEN / ERR_HOME_TOO_SOON
    b.id = 'B-' + b.date.replace(/-/g, '') + '-' + b.time.slice(0, 2) + '-' + Utilities.getUuid().slice(0, 4);
    appendBooking_(b);
    SpreadsheetApp.flush();
    clearScheduleCache_();
  } finally {
    lock.releaseLock();
  }

  // E-mails are sent after the slot is saved and the lock released. A failed e-mail never undoes a booking.
  safeMail_('Mariji', function () { sendOwnerMail_(b); }, b);
  if (b.email && CONFIG.SEND_CUSTOMER_CONFIRMATION) safeMail_('klijentkinji', function () { sendCustomerMail_(b); }, b);
  // The "Raspored" overview sheet (Raspored.gs); a problem there never affects the booking.
  try { osveziRaspored(); } catch (e) { console.error('Raspored: ' + e); }

  return { ok: true, id: b.id, date: b.date, time: b.time, endTime: b.endTime, hours: b.hours, type: b.type,
    price: b.price, discounted: b.discounted, travel: b.travel, travelOpen: b.travelOpen, total: b.total, deposit: b.deposit };
}

// ---------------------------------------------------------------------------
// Functions to run by hand from the Apps Script editor
// ---------------------------------------------------------------------------

/** Creates (or completes) the Bookings sheet: headers, text format for date/time, status drop-down, time zone. */
function podesiTabelu() {
  const ss = spreadsheet_();
  ss.setSpreadsheetTimeZone(CONFIG.TIME_ZONE);
  let sh = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) sh = ss.insertSheet(CONFIG.SHEET_NAME, 0);
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const have = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  if (have.every(function (h) { return !h; })) {
    sh.getRange(1, 1, 1, BOOKING_HEADERS_.length).setValues([BOOKING_HEADERS_]);
  } else {
    const keys = have.map(plainKey_);
    const missing = BOOKING_HEADERS_.filter(function (h) { return keys.indexOf(plainKey_(h)) === -1; });
    if (missing.length) sh.getRange(1, lastCol + 1, 1, missing.length).setValues([missing]);
  }
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold');
  const cols = columnMap_(sh);
  const rows = sh.getMaxRows() - 1;
  sh.getRange(2, cols['datum'] + 1, rows, 1).setNumberFormat('@');
  sh.getRange(2, cols['vreme'] + 1, rows, 1).setNumberFormat('@');
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUS_VALUES_, true).setAllowInvalid(true).build();
  sh.getRange(2, cols['status'] + 1, rows, 1).setDataValidation(rule);
  Logger.log('List "' + CONFIG.SHEET_NAME + '" je spreman. Kolone: ' + sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].join(', '));
}

/** Sends both booking e-mails (to Marija and a "client" copy) to CONFIG.OWNER_EMAIL, without saving anything. */
function testirajMejlove() {
  const now = nowInZone_();
  const date = ymd_(now.y, now.m, now.d);
  const b = { id: 'TEST', type: 'studio', date: date, time: '10:00', endTime: '11:00', hours: 1, name: 'Test Klijentkinja',
    instagram: 'test', phone: '+381 60 000 0000', email: CONFIG.OWNER_EMAIL, extras: 'Yes', wishes: 'Probni upit',
    price: CONFIG.SESSION_PRICE, discounted: false, travel: 0, total: CONFIG.SESSION_PRICE, deposit: 0, lang: 'sr' };
  sendOwnerMail_(b, '[TEST] ');
  sendCustomerMail_(b, '[TEST] ');
  Logger.log('Poslata 2 probna mejla na ' + CONFIG.OWNER_EMAIL);
}

/** Shows in the log what the page would get right now: how many free days per month. Nothing is changed. */
function proveriTermine() {
  const s = expandSchedule_(getSchedule());
  const per = {};
  s.days.forEach(function (d) { const k = d.y + '-' + pad_(d.m); per[k] = (per[k] || 0) + 1; });
  Logger.log('Sada (' + CONFIG.TIME_ZONE + '): ' + JSON.stringify(nowInZone_()));
  Logger.log('Slobodnih dana po mesecu: ' + JSON.stringify(per));
  Logger.log('Popust aktivan: ' + s.discount.active + ', dolazak na adresu od: ' + s.home.from);
}

// ---------------------------------------------------------------------------
// Sheet
// ---------------------------------------------------------------------------

function spreadsheet_() {
  const ss = CONFIG.SPREADSHEET_ID ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID) : SpreadsheetApp.getActive();
  if (!ss) throw new Error('Skripta nije vezana za tabelu: upiši CONFIG.SPREADSHEET_ID.');
  return ss;
}

function bookingsSheet_() {
  const sh = spreadsheet_().getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) throw new Error('Nema lista "' + CONFIG.SHEET_NAME + '". Pokreni podesiTabelu.');
  return sh;
}

/** plain header name -> 0-based column index */
function columnMap_(sh) {
  const map = {};
  sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].forEach(function (h, i) {
    const k = plainKey_(h);
    if (k && map[k] == null) map[k] = i;
  });
  ['datum', 'vreme', 'status'].forEach(function (k) {
    if (map[k] == null) throw new Error('U listu "' + CONFIG.SHEET_NAME + '" nema kolone "' + k + '". Pokreni podesiTabelu.');
  });
  return map;
}

/** Rows as {date, time, status, type, hours}; dates typed by hand or turned into real dates by Sheets both work. */
function readRecords_() {
  const sh = bookingsSheet_();
  if (sh.getLastRow() < 2) return [];
  const cols = columnMap_(sh);
  const range = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn());
  const values = range.getValues();
  const shown = range.getDisplayValues(); // times as Marija sees them ("9:00"), never an 1899 date
  const col = function (k) { return cols[plainKey_(k)]; };
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    const rawDate = v[col('Datum')];
    const date = Object.prototype.toString.call(rawDate) === '[object Date]'
      ? Utilities.formatDate(rawDate, CONFIG.TIME_ZONE, 'yyyy-MM-dd')
      : String(rawDate);
    out.push({
      date: date,
      time: shown[i][col('Vreme')],
      status: v[col('Status')],
      type: col('Usluga') == null ? '' : v[col('Usluga')],
      hours: col('Trajanje (h)') == null ? '' : v[col('Trajanje (h)')],
    });
  }
  return out;
}

function appendBooking_(b) {
  const sh = bookingsSheet_();
  const cols = columnMap_(sh);
  const home = b.type === 'home';
  const values = {
    'ID': b.id,
    'Kreirano': Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm'),
    'Datum': b.date,
    'Vreme': b.time,
    'Trajanje (h)': b.hours,
    'Status': NEW_STATUS_,
    'Usluga': home ? 'Dolazak na adresu' : 'U studiju',
    'Ime i prezime': b.name,
    'Instagram': b.instagram,
    'Telefon': b.phone,
    'Email': b.email,
    'Mesto': home ? b.city : '',
    'Adresa': home ? b.address : '',
    'Km': home && b.km ? b.km : '',
    'Želje': b.extras === 'Yes' ? b.wishes : '',
    'Cena šminke': b.price,
    'Putni trošak': home ? b.travel + (b.travelOpen ? ' + km' : '') : '',
    'Ukupno': (b.travelOpen ? 'od ' : '') + money_(b.total) + (b.extras === 'Yes' ? ' + dodatno' : ''),
    'Depozit': b.deposit || '',
    'Popust': b.discounted ? 'Da' : 'Ne',
    'Jezik': b.lang,
  };
  const row = new Array(sh.getLastColumn()).fill('');
  Object.keys(values).forEach(function (h) {
    const i = cols[plainKey_(h)];
    if (i != null) row[i] = values[h] == null ? '' : values[h];
  });
  const r = sh.getLastRow() + 1;
  // Date and time stay plain text, so Sheets never turns them into something else.
  sh.getRange(r, cols['datum'] + 1).setNumberFormat('@');
  sh.getRange(r, cols['vreme'] + 1).setNumberFormat('@');
  // Text a client typed must not run as a formula in the sheet.
  sh.getRange(r, 1, 1, row.length).setValues([row.map(function (v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; })]);
}

// ---------------------------------------------------------------------------
// E-mails about a new booking (independent of Podsetnici.gs)
// ---------------------------------------------------------------------------

function sendOwnerMail_(b, prefix) {
  const rows = bookingRows_(b, CONFIG, 'sr', true);
  const links = [
    b.instagram ? '<a href="https://instagram.com/' + encodeURIComponent(b.instagram) + '">Instagram @' + escHtml_(b.instagram) + '</a>' : '',
    b.phone ? '<a href="tel:' + escHtml_(b.phone.replace(/[^0-9+]/g, '')) + '">Pozovi ' + escHtml_(b.phone) + '</a>' : '',
  ].filter(String).join(' · ');
  const html = '<div style="font-family:Arial,sans-serif;color:#2e1b1b;max-width:560px">' +
    '<p><b>Novi upit preko sajta.</b> Status u tabeli: ' + NEW_STATUS_ + '.</p>' + rowsTable_(rows) +
    (links ? '<p>' + links + '</p>' : '') + actionButtonsHtml_(b.id) +
    '<p style="color:#7d6965;font-size:13px">„Potvrdi“: termin ide u Google kalendar, a klijentkinji sam odlazi mejl da je potvrđen. ' +
    '„Otkaži“: termin se na sajtu odmah ponovo oslobađa, a klijentkinja dobija mejl. Isto se dešava i kada status promeniš u tabeli. ID: ' + escHtml_(b.id) + '</p></div>';
  const opts = { htmlBody: html, name: 'Zakazivanje – ' + CONFIG.BUSINESS_NAME };
  if (b.email) opts.replyTo = b.email;
  MailApp.sendEmail(CONFIG.OWNER_EMAIL, (prefix || '') + ownerSubject_(b), rowsText_(rows), opts);
}

function sendCustomerMail_(b, prefix) {
  const en = b.lang === 'en';
  const rows = bookingRows_(b, CONFIG, b.lang, false);
  const subject = (prefix || '') + (en
    ? 'We received your request – ' + prettyDate_(b.date, 'en') + ' at ' + b.time
    : 'Primili smo vaš upit – ' + prettyDate_(b.date, 'sr') + ' u ' + b.time);
  const hello = (en ? 'Hi ' : 'Zdravo ') + b.name + ',';
  const thanks = en ? 'Thank you! We received your booking request.' : 'Hvala vam! Primili smo vaš upit.';
  const notYet = en ? 'This is not a confirmed booking yet:' : 'Ovo još nije potvrđen termin:';
  const willCall = en ? 'we will contact you within 2 days to confirm it.' : 'javićemo vam se u naredna 2 dana da ga potvrdimo.';
  const deposit = b.type === 'home'
    ? '<p>' + (en ? 'Once the visit is confirmed, we will send instructions for paying the ' + money_(b.deposit) + ' deposit.'
                  : 'Kada potvrdimo dolazak, poslaćemo vam instrukcije za uplatu depozita od ' + money_(b.deposit) + '.') + '</p>'
    : '';
  const html = '<div style="font-family:Arial,sans-serif;color:#2e1b1b;max-width:560px"><p>' + escHtml_(hello) + '</p><p>' + escHtml_(thanks) + ' <b>' + escHtml_(notYet) + '</b> ' + escHtml_(willCall) + '</p>' +
    rowsTable_(rows) + deposit +
    '<p style="color:#7d6965;font-size:13px">' + escHtml_(cancelPolicyText_(CONFIG, b.lang)) + '</p>' +
    '<p>' + escHtml_(contactText_(CONFIG, b.lang)) + '</p>' +
    '<p>' + (en ? 'Much love,' : 'Puno pozdrava,') + '<br><b>' + escHtml_(CONFIG.SIGNATURE) + '</b></p></div>';
  const text = hello + '\n\n' + thanks + ' ' + notYet + ' ' + willCall + '\n\n' + rowsText_(rows) + '\n\n' +
    cancelPolicyText_(CONFIG, b.lang) + '\n' + contactText_(CONFIG, b.lang) + '\n\n' + CONFIG.SIGNATURE;
  MailApp.sendEmail(b.email, subject, text, { htmlBody: html, name: CONFIG.SIGNATURE, replyTo: CONFIG.CONTACT_EMAIL });
}

/** Runs one e-mail; on failure writes the error to the "Mejl greške" sheet instead of failing the booking. */
function safeMail_(who, send, b) {
  try {
    send();
  } catch (e) {
    console.error('Mejl ' + who + ' nije poslat: ' + e);
    try {
      const ss = spreadsheet_();
      let sh = ss.getSheetByName(MAIL_ERRORS_SHEET_);
      if (!sh) { sh = ss.insertSheet(MAIL_ERRORS_SHEET_); sh.appendRow(['Vreme', 'Kome', 'ID rezervacije', 'Greška']); }
      sh.appendRow([Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm'), who, b.id, String(e)]);
    } catch (ignored) { /* the booking itself is already saved */ }
  }
}

function rowsTable_(rows) {
  const td = 'style="padding:7px 10px;border-top:1px solid #ddd2c5;vertical-align:top"';
  return '<table style="border-collapse:collapse;font-size:14px;width:100%">' + rows.map(function (r) {
    return '<tr><td ' + td + ' width="38%"><span style="color:#7d6965">' + escHtml_(r[0]) + '</span></td><td ' + td + '>' + escHtml_(r[1]) + '</td></tr>';
  }).join('') + '</table>';
}
function rowsText_(rows) { return rows.map(function (r) { return r[0] + ': ' + r[1]; }).join('\n'); }
function escHtml_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/** {y, m, d, h, min} right now in CONFIG.TIME_ZONE. */
function nowInZone_() {
  const p = Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-M-d-H-m').split('-').map(Number);
  return { y: p[0], m: p[1], d: p[2], h: p[3], min: p[4] };
}
