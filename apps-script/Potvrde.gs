/**
 * Potvrde.gs: Marija confirms or cancels a request with one tap, and the rest happens by itself.
 *
 *   1. Every "new request" e-mail to Marija has two buttons: "Potvrdi" and "Otkaži".
 *      A button opens a small page with the booking; one more tap there changes the status.
 *      (Two taps on purpose: mail apps sometimes open links on their own to check them.)
 *   2. A confirmed booking is added to the Google Calendar "Marija – termini" (with Marija invited
 *      when the script runs under someone else's Google account, so it shows up in her own calendar).
 *      Cancelled or back to "Na čekanju": the event is removed again.
 *   3. The client gets an e-mail: "your appointment is confirmed" or "cancelled" (in her language).
 *   4. The same happens when Marija changes the status (or date / time) by hand in the sheet,
 *      through the trigger set up by ukljuciPotvrde.
 *   5. Rows in the sheet are coloured by status.
 *
 * Setup: run ukljuciPotvrde once (Pokreni). It also completes the sheet like podesiTabelu.
 * Needs Code.gs and Pravila.gs in the same project.
 */

const POT = {
  // Address of the site (ends with /exec). Paste it here so the buttons in e-mails always open the live site.
  // Left empty, the script asks Google for it, which normally works too.
  SITE_URL: '',
  CALENDAR: true,                      // add confirmed bookings to Google Calendar
  CALENDAR_NAME: 'Marija – termini',   // calendar the events go into (created if missing)
  INVITE_OWNER: true,                  // invite CONFIG.OWNER_EMAIL if the script runs under another account
  CLIENT_MAILS: true,                  // e-mail the client when her booking is confirmed / cancelled
};
const POT_CONFIRMED_ = 'Potvrđeno';
const POT_CANCELLED_ = 'Otkazano';
const POT_EXTRA_HEADERS_ = ['Kalendar', 'Obavešteno'];

function isConfirmedStatus_(s) { return /^(potvr|confirm)/.test(plainKey_(s)); }

// ---------------------------------------------------------------------------
// Run by hand, once
// ---------------------------------------------------------------------------

/** Completes the sheet, colours it, creates the calendar and turns on the "status changed by hand" trigger. */
function ukljuciPotvrde() {
  podesiTabelu();
  const sh = bookingsSheet_();
  POT_EXTRA_HEADERS_.forEach(function (h) { ensureColumn_(sh, h); });
  bojeTabele_(sh);
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'naIzmenuStatusa') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('naIzmenuStatusa').forSpreadsheet(spreadsheet_()).onEdit().create();
  // Every night the "Raspored" sheet drops the days that are over.
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'osveziRaspored') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('osveziRaspored').timeBased().everyDays(1).atHour(3).inTimezone(CONFIG.TIME_ZONE).create();
  refreshOverview_();
  let calInfo = 'kalendar isključen';
  if (POT.CALENDAR) {
    const cal = potCalendar_();
    const guest = ownerGuest_();
    calInfo = 'kalendar "' + cal.getName() + '"' + (guest ? ', ' + guest + ' dobija pozivnicu za svaki termin' : '');
  }
  Logger.log('Potvrde su uključene: dugmad u mejlu, ' + calInfo + ', boje u tabeli, automatika za izmene u tabeli.');
}

/** Turns off the "status changed by hand" trigger. Buttons in e-mails keep working. */
function iskljuciPotvrde() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'naIzmenuStatusa') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Automatika za izmene u tabeli je isključena.');
}

// ---------------------------------------------------------------------------
// Buttons in Marija's e-mail
// ---------------------------------------------------------------------------

/** Secret code for one booking, so only the links from Marija's e-mail can change it. */
function actionToken_(id) {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('POTVRDE_KLJUC');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('POTVRDE_KLJUC', secret);
  }
  const sig = Utilities.computeHmacSha256Signature(String(id), secret);
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '').slice(0, 24);
}

function siteUrl_() {
  if (POT.SITE_URL) return POT.SITE_URL.trim();
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

function actionUrl_(id, action) {
  const base = siteUrl_();
  return base ? base + '?termin=' + encodeURIComponent(id) + '&k=' + actionToken_(id) + '&akcija=' + action : '';
}

/** The two big buttons for the "new request" e-mail ('' when the site address isn't known, e.g. run from the editor). */
function actionButtonsHtml_(id) {
  const yes = actionUrl_(id, 'potvrdi');
  const no = actionUrl_(id, 'otkazi');
  if (!yes) return '';
  const btn = 'display:inline-block;padding:12px 22px;border-radius:24px;font-weight:bold;font-size:15px;text-decoration:none;margin:4px 6px 4px 0;';
  return '<p style="margin:18px 0 6px">' +
    '<a href="' + escHtml_(yes) + '" style="' + btn + 'background:#2f7d4f;color:#ffffff">✅ Potvrdi termin</a>' +
    '<a href="' + escHtml_(no) + '" style="' + btn + 'background:#f3e9e6;color:#8a2f2f;border:1px solid #d9bcb5">❌ Otkaži</a></p>';
}

/** doGet sends ?termin=... links here: a small page with the booking and one button. */
function statusPage_(p) {
  const id = String(p.termin || '');
  const k = String(p.k || '');
  const action = p.akcija === 'otkazi' ? 'otkazi' : 'potvrdi';
  if (!id || k !== actionToken_(id)) {
    return potPage_('Link nije ispravan', '<p>Ovaj link nije ispravan. Otvori dugme direktno iz mejla o upitu.</p>');
  }
  const found = findBooking_(id);
  if (!found) {
    return potPage_('Termin nije pronađen', '<p>U tabeli nema upita sa oznakom <b>' + escHtml_(id) + '</b>. Možda je red obrisan.</p>');
  }
  const r = found.rec;
  const rows = [
    ['Ime', r.name],
    ['Datum', validDate_(r.date) ? prettyDate_(r.date, 'sr') : r.date],
    ['Vreme', r.time + (validTime_(r.time) ? '–' + endOf_(r) : '')],
    ['Usluga', r.service || (r.home ? 'Dolazak na adresu' : 'U studiju')],
  ];
  if (r.home && (r.city || r.address)) rows.push(['Adresa', [r.address, r.city].filter(String).join(', ')]);
  if (r.phone) rows.push(['Telefon', r.phone]);
  if (r.instagram) rows.push(['Instagram', '@' + r.instagram]);
  rows.push(['Sada u tabeli', r.status || '—']);
  const main = action === 'potvrdi'
    ? { a: 'potvrdi', label: '✅ Da, potvrdi termin', css: 'yes' }
    : { a: 'otkazi', label: '❌ Da, otkaži termin', css: 'no' };
  const other = action === 'potvrdi' ? { a: 'otkazi', label: 'Ipak otkaži' } : { a: 'potvrdi', label: 'Ipak potvrdi' };
  const mailNote = r.email && r.id
    ? 'Klijentkinji (' + escHtml_(r.email) + ') sam odlazi mejl.'
    : 'Klijentkinja nije ostavila mejl, javi joj se na Instagram ili telefon.';
  const body = rowsTable_(rows) +
    '<div id="actions"><button class="' + main.css + '" onclick="go(\'' + main.a + '\')">' + main.label + '</button>' +
    '<button class="link" onclick="go(\'' + other.a + '\')">' + other.label + '</button>' +
    '<p class="note">' + mailNote + '</p></div><div id="result"></div>' +
    '<script>var ID=' + safeJson_(id) + ',K=' + safeJson_(k) + ';' +
    'function go(a){document.getElementById("actions").style.display="none";var out=document.getElementById("result");out.innerHTML="<p>Samo trenutak…</p>";' +
    'google.script.run.withSuccessHandler(function(r){out.innerHTML=r.html;})' +
    '.withFailureHandler(function(e){out.innerHTML="<p class=err>Nije uspelo: "+String(e.message||e).replace(/</g,"&lt;")+"</p>";document.getElementById("actions").style.display="block";})' +
    '.promeniStatusTermina(ID,K,a);}</script>';
  return potPage_(action === 'potvrdi' ? 'Potvrda termina' : 'Otkazivanje termina', body);
}

/** Called by the page above. Changes the status in the sheet, then calendar + client e-mail. */
function promeniStatusTermina(id, k, action) {
  id = String(id || '');
  if (!id || String(k || '') !== actionToken_(id)) throw new Error('Link nije ispravan.');
  const status = action === 'otkazi' ? POT_CANCELLED_ : POT_CONFIRMED_;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Sistem je trenutno zauzet. Pokušaj ponovo za par sekundi.');
  let found;
  try {
    found = findBooking_(id);
    if (!found) throw new Error('Termin više ne postoji u tabeli.');
    if (status === POT_CONFIRMED_ && !isConfirmedStatus_(found.rec.status)) {
      const clash = clashWith_(found);
      if (clash) throw new Error('U to vreme već postoji drugi termin (' + clash + '). Proveri tabelu.');
    }
    found.sheet.getRange(found.row, found.cols['status'] + 1).setValue(status);
    SpreadsheetApp.flush();
    clearScheduleCache_();
  } finally {
    lock.releaseLock();
  }
  const res = applyStatusEffects_(found.sheet, found.row);
  refreshOverview_();
  const r = res.rec;
  const lines = [];
  lines.push(status === POT_CONFIRMED_ ? '<b>Termin je potvrđen.</b>' : '<b>Termin je otkazan.</b> Na sajtu je ponovo slobodan.');
  if (res.mailed) lines.push('Klijentkinji je poslat mejl na ' + escHtml_(r.email) + '.');
  else if (res.mailError) lines.push('Mejl klijentkinji nije uspeo, javi joj se sama.');
  else if (!r.email) lines.push('Klijentkinja nema mejl, javi joj se na Instagram ili telefon.');
  else lines.push('Klijentkinja je o ovome već ranije obaveštena.');
  if (res.calendar === 'dodat') lines.push('Termin je dodat u Google kalendar.');
  if (res.calendar === 'obrisan') lines.push('Termin je uklonjen iz Google kalendara.');
  if (res.calendar === 'greška') lines.push('Google kalendar nije uspeo da se ažurira.');
  return { status: status, html: '<div class="done ' + (status === POT_CONFIRMED_ ? 'yes' : 'no') + '"><p>' + lines.join('</p><p>') + '</p></div>' };
}

// ---------------------------------------------------------------------------
// Status changed by hand in the sheet (installable trigger from ukljuciPotvrde)
// ---------------------------------------------------------------------------

function naIzmenuStatusa(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  if (sh.getName() !== CONFIG.SHEET_NAME) return;
  const cols = columnMap_(sh);
  const watched = ['status', 'datum', 'vreme', 'trajanje (h)'].map(function (h) { return cols[h]; })
    .filter(function (i) { return i != null; }).map(function (i) { return i + 1; });
  const c1 = e.range.getColumn();
  const c2 = e.range.getLastColumn();
  if (watched.some(function (c) { return c >= c1 && c <= c2; })) {
    clearScheduleCache_();
    const last = Math.min(e.range.getLastRow(), sh.getLastRow());
    for (let row = Math.max(2, e.range.getRow()); row <= last; row++) applyStatusEffects_(sh, row);
  }
  refreshOverview_(); // any change (name, phone, ...) also shows on the "Raspored" sheet
}

/** Rebuilds the "Raspored" sheet (Raspored.gs) without ever breaking what called it. */
function refreshOverview_() {
  try { osveziRaspored(); } catch (e) { console.error('Raspored: ' + e); }
}

// ---------------------------------------------------------------------------
// What a status means: calendar event + client e-mail
// ---------------------------------------------------------------------------

/** Brings calendar and client e-mail in line with the row's status. Never throws. */
function applyStatusEffects_(sh, row) {
  const cols = columnMap_(sh);
  const rec = readRow_(sh, row, cols);
  const out = { rec: rec, mailed: false, mailError: false, calendar: '' };
  if (POT.CALENDAR) {
    try { out.calendar = syncCalendar_(sh, row, cols, rec); } catch (e) { out.calendar = 'greška'; potProblem_('kalendar', rec.id, e); }
  }
  // Client e-mails only for requests that came from the site (they have an ID), once per status.
  const kind = isConfirmedStatus_(rec.status) ? POT_CONFIRMED_ : isCancelledStatus_(rec.status) ? POT_CANCELLED_ : '';
  if (POT.CLIENT_MAILS && kind && rec.id && rec.email && plainKey_(rec.notified) !== plainKey_(kind)) {
    let sent = false;
    safeMail_('klijentkinji (' + kind + ')', function () { sendStatusMail_(rec, kind); sent = true; }, rec);
    if (sent) { setCell_(sh, row, 'Obavešteno', kind); out.mailed = true; } else out.mailError = true;
  }
  return out;
}

function syncCalendar_(sh, row, cols, rec) {
  const want = isConfirmedStatus_(rec.status) && validDate_(rec.date) && validTime_(rec.time);
  if (!want && !rec.calendarId) return '';
  const cal = potCalendar_();
  let ev = null;
  if (rec.calendarId) { try { ev = cal.getEventById(rec.calendarId); } catch (e) { ev = null; } }
  if (!want) {
    if (ev) ev.deleteEvent();
    setCell_(sh, row, 'Kalendar', '');
    return ev ? 'obrisan' : '';
  }
  const start = Utilities.parseDate(rec.date + ' ' + rec.time, CONFIG.TIME_ZONE, 'yyyy-MM-dd H:mm');
  const end = new Date(start.getTime() + rec.hours * 3600000);
  const title = '💄 ' + (rec.name || 'Termin') + (rec.home ? ' – dolazak na adresu' : ' – studio');
  const place = rec.home ? [rec.address, rec.city].filter(String).join(', ') : '';
  const desc = [
    rec.phone ? 'Telefon: ' + rec.phone : '',
    rec.instagram ? 'Instagram: @' + rec.instagram + ' (https://instagram.com/' + encodeURIComponent(rec.instagram) + ')' : '',
    rec.email ? 'Email: ' + rec.email : '',
    rec.total ? 'Ukupno: ' + rec.total : '',
    rec.deposit ? 'Depozit: ' + rec.deposit : '',
    rec.wishes ? 'Želje: ' + rec.wishes : '',
    rec.id ? 'ID: ' + rec.id : '',
  ].filter(String).join('\n');
  if (ev) {
    ev.setTitle(title);
    ev.setTime(start, end);
    ev.setDescription(desc);
    ev.setLocation(place);
    return 'ažuriran';
  }
  const opts = { description: desc, location: place };
  const guest = ownerGuest_();
  if (guest) { opts.guests = guest; opts.sendInvites = true; }
  ev = cal.createEvent(title, start, end, opts);
  setCell_(sh, row, 'Kalendar', ev.getId());
  return 'dodat';
}

function potCalendar_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('POTVRDE_KALENDAR');
  let cal = id ? CalendarApp.getCalendarById(id) : null;
  if (!cal) {
    cal = CalendarApp.getCalendarsByName(POT.CALENDAR_NAME)[0] ||
      CalendarApp.createCalendar(POT.CALENDAR_NAME, { timeZone: CONFIG.TIME_ZONE, color: CalendarApp.Color.PINK });
    props.setProperty('POTVRDE_KALENDAR', cal.getId());
  }
  return cal;
}

/** Marija's address when the script runs under another Google account, so events land in her calendar too. */
function ownerGuest_() {
  if (!POT.INVITE_OWNER || !CONFIG.OWNER_EMAIL) return '';
  let me = '';
  try { me = Session.getEffectiveUser().getEmail(); } catch (e) { me = ''; }
  return plainKey_(me) === plainKey_(CONFIG.OWNER_EMAIL) ? '' : CONFIG.OWNER_EMAIL;
}

function sendStatusMail_(r, kind) {
  const en = r.lang === 'en';
  const when = validDate_(r.date) ? prettyDate_(r.date, en ? 'en' : 'sr') : r.date;
  const at = r.time + (validTime_(r.time) ? '–' + endOf_(r) : '');
  const hello = (en ? 'Hi ' : 'Zdravo ') + r.name + ',';
  let subject, lead, rows = [], extra = '';
  if (kind === POT_CONFIRMED_) {
    subject = en ? 'Your appointment is confirmed – ' + when + ' at ' + r.time : 'Vaš termin je potvrđen – ' + when + ' u ' + r.time;
    lead = en ? 'Great news: your appointment is confirmed. We look forward to seeing you!' : 'Vaš termin je potvrđen. Radujemo se što ćemo se videti!';
    rows.push([en ? 'Service' : 'Usluga', r.home ? (en ? 'Home visit' : 'Dolazak na adresu') : (en ? 'At the studio' : 'U studiju')]);
    rows.push([en ? 'Date' : 'Datum', when]);
    rows.push([r.home ? (en ? 'Arrival time' : 'Vreme dolaska') : (en ? 'Time' : 'Vreme'), at]);
    if (r.home && (r.address || r.city)) rows.push([en ? 'Address' : 'Adresa', [r.address, r.city].filter(String).join(', ')]);
    if (r.total) rows.push([en ? 'Total' : 'Ukupno', r.total]);
    if (r.home && r.deposit) {
      extra = en ? 'We will send you instructions for paying the deposit (' + r.deposit + ' €) in a separate message.'
                 : 'Instrukcije za uplatu depozita (' + r.deposit + ' €) šaljemo vam u posebnoj poruci.';
    }
  } else {
    subject = en ? 'Appointment cancelled – ' + when + ' at ' + r.time : 'Termin je otkazan – ' + when + ' u ' + r.time;
    lead = en ? 'Unfortunately, your appointment on ' + when + ' at ' + r.time + ' is cancelled. We are sorry for the inconvenience.'
              : 'Nažalost, vaš termin ' + when + ' u ' + r.time + ' je otkazan. Izvinjavamo se zbog neprijatnosti.';
    const url = siteUrl_();
    if (url) extra = (en ? 'You are welcome to choose another time here: ' : 'Ako želite, izaberite drugi termin ovde: ') + url;
  }
  const policy = kind === POT_CONFIRMED_ ? cancelPolicyText_(CONFIG, en ? 'en' : 'sr') : '';
  const html = '<div style="font-family:Arial,sans-serif;color:#2e1b1b;max-width:560px"><p>' + escHtml_(hello) + '</p><p>' + escHtml_(lead) + '</p>' +
    (rows.length ? rowsTable_(rows) : '') + (extra ? '<p>' + linkify_(escHtml_(extra)) + '</p>' : '') +
    (policy ? '<p style="color:#7d6965;font-size:13px">' + escHtml_(policy) + '</p>' : '') +
    '<p>' + escHtml_(contactText_(CONFIG, en ? 'en' : 'sr')) + '</p>' +
    '<p>' + (en ? 'Much love,' : 'Puno pozdrava,') + '<br><b>' + escHtml_(CONFIG.SIGNATURE) + '</b></p></div>';
  const text = hello + '\n\n' + lead + '\n\n' + (rows.length ? rowsText_(rows) + '\n\n' : '') + (extra ? extra + '\n\n' : '') +
    (policy ? policy + '\n' : '') + contactText_(CONFIG, en ? 'en' : 'sr') + '\n\n' + CONFIG.SIGNATURE;
  MailApp.sendEmail(r.email, subject, text, { htmlBody: html, name: CONFIG.SIGNATURE, replyTo: CONFIG.CONTACT_EMAIL });
}

// ---------------------------------------------------------------------------
// Sheet helpers
// ---------------------------------------------------------------------------

function readRow_(sh, row, cols) {
  const range = sh.getRange(row, 1, 1, sh.getLastColumn());
  return rowObj_(cols, range.getValues()[0], range.getDisplayValues()[0]);
}

/** One sheet row (values + what Sheets shows) as a booking object. Also used by Raspored.gs. */
function rowObj_(cols, v, shown) {
  const get = function (h) { const i = cols[plainKey_(h)]; return i == null ? '' : v[i]; };
  const show = function (h) { const i = cols[plainKey_(h)]; return i == null ? '' : String(shown[i]).trim(); };
  const rawDate = get('Datum');
  const service = show('Usluga');
  // Same reading of date / time / length as the booking rules ("16.12.2026", "9", "9:00" all work).
  const n = normalizeRecord_({
    date: Object.prototype.toString.call(rawDate) === '[object Date]'
      ? Utilities.formatDate(rawDate, CONFIG.TIME_ZONE, 'yyyy-MM-dd') : String(rawDate),
    time: show('Vreme'), status: show('Status'), type: service, hours: get('Trajanje (h)'),
  }, CONFIG);
  return {
    id: show('ID'),
    date: n.date,
    time: n.time,
    hours: n.hours,
    status: show('Status'),
    service: service,
    home: isHomeType_(service),
    name: show('Ime i prezime'),
    instagram: show('Instagram').replace(/^@/, ''),
    phone: show('Telefon'),
    email: show('Email'),
    city: show('Mesto'),
    address: show('Adresa'),
    wishes: show('Želje'),
    total: show('Ukupno'),
    deposit: show('Depozit'),
    lang: plainKey_(show('Jezik')) === 'en' ? 'en' : 'sr',
    note: show('Beleška'),
    calendarId: show('Kalendar'),
    notified: show('Obavešteno'),
  };
}

function findBooking_(id) {
  const sh = bookingsSheet_();
  const cols = columnMap_(sh);
  if (cols['id'] == null || sh.getLastRow() < 2) return null;
  const ids = sh.getRange(1, cols['id'] + 1, sh.getLastRow(), 1).getDisplayValues();
  for (let i = 1; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === id) return { sheet: sh, row: i + 1, cols: cols, rec: readRow_(sh, i + 1, cols) };
  }
  return null;
}

/** Another active booking or block overlapping this one (when confirming a request that was cancelled). */
function clashWith_(found) {
  const me = found.rec;
  if (!validDate_(me.date) || !validTime_(me.time)) return '';
  const a1 = parseInt(me.time, 10);
  const a2 = a1 + me.hours;
  const all = readRecords_();
  for (let i = 0; i < all.length; i++) {
    if (i + 2 === found.row) continue; // records start at sheet row 2
    const o = normalizeRecord_(all[i], CONFIG);
    if (o.date !== me.date || o.status === 'cancelled') continue;
    if (o.status === 'blocked' && (o.time === 'ALL' || o.time === '')) return 'ceo dan je blokiran';
    if (!validTime_(o.time)) continue;
    const b1 = parseInt(o.time, 10);
    if (a1 < b1 + o.hours && b1 < a2) return o.date + ' u ' + o.time;
  }
  return '';
}

function ensureColumn_(sh, header) {
  const cols = columnMap_(sh);
  if (cols[plainKey_(header)] != null) return cols[plainKey_(header)];
  const c = sh.getLastColumn() + 1;
  sh.getRange(1, c).setValue(header);
  sh.getRange(1, c).setFontWeight('bold');
  return c - 1;
}

function setCell_(sh, row, header, value) {
  const i = ensureColumn_(sh, header);
  sh.getRange(row, i + 1).setValue(value);
}

/** Row colours by status: waiting yellow, confirmed green, cancelled grey, blocked lilac. */
function bojeTabele_(sh) {
  const cols = columnMap_(sh);
  const L = columnLetter_(cols['status'] + 1);
  const range = sh.getRange(2, 1, sh.getMaxRows() - 1, sh.getMaxColumns());
  const ours = {};
  const rule = function (value, bg, font, strike) {
    const f = '=$' + L + '2="' + value + '"';
    ours[f] = true;
    let b = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f).setBackground(bg).setRanges([range]);
    if (font) b = b.setFontColor(font);
    if (strike) b = b.setStrikethrough(true);
    return b.build();
  };
  const mine = [
    rule('Na čekanju', '#FFF4CC'),
    rule('Potvrđeno', '#DDF2E1'),
    rule('Otkazano', '#EEEEEE', '#9E9E9E', true),
    rule('Blokirano', '#E8E4F5'),
  ];
  const keep = sh.getConditionalFormatRules().filter(function (r) {
    const c = r.getBooleanCondition && r.getBooleanCondition();
    const v = c ? c.getCriteriaValues() : [];
    return !(v.length && ours[v[0]]);
  });
  sh.setConditionalFormatRules(keep.concat(mine));
}

function columnLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function validDate_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s)); }
function validTime_(s) { return /^\d{1,2}:\d{2}$/.test(String(s)); }
function endOf_(r) {
  const p = r.time.split(':');
  return pad_(Number(p[0]) + r.hours) + ':' + p[1];
}
function safeJson_(v) { return JSON.stringify(v).replace(/</g, '\\u003c'); }
function linkify_(html) { return html.replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>'); }

function potProblem_(what, id, e) {
  console.error(what + ': ' + e);
  try {
    const ss = spreadsheet_();
    let sh = ss.getSheetByName(MAIL_ERRORS_SHEET_);
    if (!sh) { sh = ss.insertSheet(MAIL_ERRORS_SHEET_); sh.appendRow(['Vreme', 'Kome', 'ID rezervacije', 'Greška']); }
    sh.appendRow([Utilities.formatDate(new Date(), CONFIG.TIME_ZONE, 'yyyy-MM-dd HH:mm'), what, id, String(e)]);
  } catch (ignored) { /* nothing else to do */ }
}

function potPage_(title, body) {
  const css = 'body{font-family:Arial,sans-serif;background:#faf6f1;color:#2e1b1b;margin:0;padding:24px 16px}' +
    '.card{max-width:480px;margin:0 auto;background:#fff;border:1px solid #eadfd4;border-radius:16px;padding:20px}' +
    'h1{font-size:20px;margin:0 0 14px}button{display:block;width:100%;padding:14px;border-radius:26px;border:0;font-size:16px;font-weight:bold;margin-top:16px;cursor:pointer}' +
    'button.yes{background:#2f7d4f;color:#fff}button.no{background:#a33a3a;color:#fff}button.link{background:none;color:#7d6965;font-weight:normal;font-size:14px;margin-top:6px;text-decoration:underline}' +
    '.note{color:#7d6965;font-size:13px;text-align:center}.done{border-radius:12px;padding:6px 14px;margin-top:16px}.done.yes{background:#ddf2e1}.done.no{background:#f3e9e6}.err{color:#a33a3a}';
  const html = '<!doctype html><html><head><base target="_top"><meta charset="utf-8"><style>' + css + '</style></head><body><div class="card"><h1>' +
    escHtml_(title) + '</h1>' + body + '</div></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle(title).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
