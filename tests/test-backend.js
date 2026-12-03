// Runs Code.gs + Pravila.gs + Podsetnici.gs together against a fake Google Sheets / Mail / Lock environment.
// Usage: node tests/test-backend.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const dir = path.join(__dirname, '..', 'apps-script');
const SOURCES = ['Pravila.gs', 'Code.gs', 'Podsetnici.gs', 'Potvrde.gs', 'Raspored.gs'].map(function (f) { return fs.readFileSync(path.join(dir, f), 'utf8'); });

// ---------- fake Google services ----------
// Formatting calls (colours, widths, fonts...) are accepted and ignored: any unknown method returns the object again.
function chain(obj) {
  const p = new Proxy(obj, { get: function (t, k) {
    if (k in t || typeof k === 'symbol') return t[k];
    return function () { return p; };
  } });
  return p;
}
function makeEnv(nowIso) {
  const RealDate = Date;
  const fixed = new RealDate(nowIso).getTime();
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(fixed); }
    static now() { return fixed; }
  }
  const sheets = {}; // name -> { rows: [][], formats }
  const mails = [];
  let lockFree = true;
  const cacheStore = {};
  let sheetReads = 0;
  let failMailTo = null;
  const triggers = [];
  const props = {};
  const events = {};
  let calendar = null;
  let failCalendar = false;

  function mkSheet(name) {
    const s = sheets[name];
    const width = function () { return s.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0); };
    const cell = function (r, c) { return (s.rows[r] || [])[c]; };
    function range(r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      const read = function (display) {
        const out = [];
        for (let i = 0; i < nr; i++) {
          const row = [];
          for (let j = 0; j < nc; j++) {
            let v = cell(r - 1 + i, c - 1 + j);
            if (v == null) v = '';
            if (display) v = typeof v === 'string' && v[0] === "'" ? v.slice(1) : String(v);
            else if (typeof v === 'string' && v[0] === "'") v = v.slice(1);
            row.push(v);
          }
          out.push(row);
        }
        return out;
      };
      return chain({
        getValues: function () { return read(false); },
        getDisplayValues: function () { return read(true); },
        getValue: function () { return read(false)[0][0]; },
        setValue: function (v) { this.setValues([[v]]); },
        setValues: function (vals) {
          vals.forEach(function (row, i) {
            row.forEach(function (v, j) {
              const ri = r - 1 + i;
              while (s.rows.length <= ri) s.rows.push([]);
              s.rows[ri][c - 1 + j] = v;
            });
          });
        },
        setNumberFormat: function () { return this; }, setDataValidation: function () { return this; },
        setFontWeight: function () { return this; },
        getSheet: function () { return mkSheet(name); },
        getRow: function () { return r; }, getColumn: function () { return c; },
        getLastRow: function () { return r + nr - 1; }, getLastColumn: function () { return c + nc - 1; },
      });
    }
    return chain({
      getName: function () { return name; },
      clear: function () { s.rows = []; s.cf = []; },
      getLastRow: function () { return s.rows.length; },
      getLastColumn: function () { return width(); },
      getMaxRows: function () { return 1000; },
      getMaxColumns: function () { return 26; },
      getConditionalFormatRules: function () { return (s.cf || []).slice(); },
      setConditionalFormatRules: function (rules) { s.cf = rules; },
      getRange: function (a, b, c, d) {
        if (typeof a === 'string') return range(1, 1, 1, 1); // 'A1'
        return range(a, b, c, d);
      },
      getDataRange: function () { sheetReads++; return range(1, 1, Math.max(s.rows.length, 1), Math.max(width(), 1)); },
      appendRow: function (row) { s.rows.push(row.slice()); },
      setFrozenRows: function () {}, hideSheet: function () {},
      getParent: function () { return ss; },
    });
  }
  const ss = {
    getSheetByName: function (n) { return sheets[n] ? mkSheet(n) : null; },
    insertSheet: function (n) { sheets[n] = { rows: [] }; return mkSheet(n); },
    sheetOrder: function () { return Object.keys(sheets); },
    setSpreadsheetTimeZone: function () {},
  };
  const fmt = function (d, tz, f) {
    const p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute)
      .replace('M', String(+p.month)).replace('d', String(+p.day)).replace('H', String(+p.hour)).replace('m', String(+p.minute));
  };
  const ctx = {
    Date: FakeDate, console: { log: function () {}, error: function () {} }, Math: Math, JSON: JSON, Intl: Intl,
    Logger: { log: function () {} },
    SpreadsheetApp: {
      getActive: function () { return ss; }, flush: function () {},
      newRichTextValue: function () { return chain({ build: function () { return {}; } }); },
      newConditionalFormatRule: function () {
        const r = { fx: null }; const o = {
          whenFormulaSatisfied: function (f) { r.fx = f; return o; }, setBackground: function (c) { r.bg = c; return o; },
          setFontColor: function () { return o; }, setStrikethrough: function () { return o; }, setRanges: function () { return o; },
          build: function () { return { bg: r.bg, getBooleanCondition: function () { return { getCriteriaValues: function () { return [r.fx]; } }; } }; },
        }; return o;
      },
      newDataValidation: function () { const o = { requireValueInList: function () { return o; }, setAllowInvalid: function () { return o; }, build: function () { return {}; } }; return o; },
    },
    CacheService: { getScriptCache: function () { return {
      get: function (k) { return cacheStore[k] || null; },
      put: function (k, v) { if (v.length > 100000) throw new Error('Argument too large'); cacheStore[k] = v; },
      remove: function (k) { delete cacheStore[k]; },
    }; } },
    LockService: { getScriptLock: function () { return { tryLock: function () { return lockFree; }, releaseLock: function () {} }; } },
    MailApp: { sendEmail: function (to, subject, body, opts) {
      if (failMailTo && to === failMailTo) throw new Error('Service invoked too many times');
      mails.push({ to: to, subject: subject, body: body, opts: opts });
    } },
    Utilities: {
      formatDate: fmt, getUuid: function () { return 'abcd1234-0000'; },
      computeHmacSha256Signature: function (v, key) { return Array.from(crypto.createHmac('sha256', key).update(v).digest()); },
      base64EncodeWebSafe: function (bytes) { return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'); },
      // only 'yyyy-MM-dd H:mm' in Europe/Belgrade (winter, UTC+1) is needed
      parseDate: function (str) { const m = str.match(/^(\d+)-(\d+)-(\d+) (\d+):(\d+)$/); return new RealDate(Date.UTC(+m[1], m[2] - 1, +m[3], m[4] - 1, +m[5])); },
    },
    HtmlService: {
      createHtmlOutputFromFile: function () { const o = { kind: 'site', setTitle: function () { return o; }, addMetaTag: function () { return o; } }; return o; },
      createHtmlOutput: function (html) { const o = { kind: 'page', html: html, setTitle: function () { return o; }, addMetaTag: function () { return o; } }; return o; },
    },
    ScriptApp: {
      getService: function () { return { getUrl: function () { return 'https://script.google.com/macros/s/XYZ/exec'; } }; },
      getProjectTriggers: function () { return triggers.slice(); },
      deleteTrigger: function (t) { triggers.splice(triggers.indexOf(t), 1); },
      newTrigger: function (fn) { const o = {}; ['timeBased', 'atHour', 'nearMinute', 'everyDays', 'inTimezone', 'forSpreadsheet', 'onEdit'].forEach(function (k) { o[k] = function () { return o; }; }); o.create = function () { triggers.push({ getHandlerFunction: function () { return fn; } }); }; return o; },
    },
    PropertiesService: { getScriptProperties: function () { return {
      getProperty: function (k) { return props[k] || null; }, setProperty: function (k, v) { props[k] = v; },
    }; } },
    Session: { getEffectiveUser: function () { return { getEmail: function () { return 'pomocnik@gmail.com'; } }; } },
    CalendarApp: {
      Color: { PINK: 'pink' },
      getCalendarById: function (id) { return calendar && calendar.getId() === id ? calendar : null; },
      getCalendarsByName: function () { return calendar ? [calendar] : []; },
      createCalendar: function (n) {
        calendar = {
          getId: function () { return 'cal-1'; }, getName: function () { return n; },
          getEventById: function (id) { return events[id] || null; },
          createEvent: function (title, start, end, opts) {
            if (failCalendar) throw new Error('Calendar down');
            const id = 'ev-' + (Object.keys(events).length + 1);
            const ev = { title: title, start: start, end: end, opts: opts,
              getId: function () { return id; }, deleteEvent: function () { delete events[id]; },
              setTitle: function (t) { ev.title = t; }, setTime: function (a, b) { ev.start = a; ev.end = b; },
              setDescription: function () {}, setLocation: function () {} };
            events[id] = ev; return ev;
          },
        };
        return calendar;
      },
    },
  };
  vm.createContext(ctx);
  // Apps Script puts every file in one global scope; run them as one script the same way.
  vm.runInContext(SOURCES.join('\n;\n') + '\n;this.__api = { getSchedule: function () { return expandSchedule_(getSchedule()); }, rawSchedule: getSchedule, onEdit, doGet, promeniStatusTermina, naIzmenuStatusa, ukljuciPotvrde, actionToken_, bookingsSheet_, osveziRaspored, expandSchedule_, publicSchedule_, buildSchedule_, nowInZone_, submitBooking, podesiTabelu, testirajMejlove, proveriTermine, podSend_, CONFIG, now: function () { return new Date(); } };', ctx);
  return { api: ctx.__api, sheets: sheets, mails: mails, cache: cacheStore, reads: function () { return sheetReads; },
    setLock: function (v) { lockFree = v; }, failMail: function (to) { failMailTo = to; },
    events: events, triggers: triggers, failCalendar: function (v) { failCalendar = v; },
    rows: function () { const r = sheets.Bookings.rows; const h = r[0]; return r.slice(1).map(function (x) { const o = {}; h.forEach(function (k, i) { o[k] = x[i]; }); return o; }); } };
}

function form(o) {
  return Object.assign({ lang: 'sr', type: 'studio', extras: 'No', wishes: '', name: 'Sara Petrović', instagram: 'sara.p',
    phone: '+381 60 1111111', email: 'sara@example.com', location: '', city: '', km: '', address: '', agree: true, website: '' }, o);
}
function err(fn) { try { fn(); } catch (e) { return String(e.message); } return 'no error'; }

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok  ' + name); }

// Today in Belgrade: Tuesday 1 December 2026, 20:00.
const NOW = '2026-12-01T19:00:00Z';

test('podesiTabelu creates the Bookings sheet with the agreed headers', function () {
  const e = makeEnv(NOW);
  e.api.podesiTabelu();
  assert.deepStrictEqual(e.sheets.Bookings.rows[0].slice(0, 6), ['ID', 'Kreirano', 'Datum', 'Vreme', 'Trajanje (h)', 'Status']);
});

test('schedule: December closed until the 15th, January–December 2027 open, Sundays included', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  const s = e.api.getSchedule();
  assert.ok(!s.days.some(function (d) { return d.date.startsWith('2026-12'); }), 'December must be closed on Dec 1');
  assert.strictEqual(s.months[0].m, 1); assert.strictEqual(s.months.length, 12);
  assert.ok(s.days.some(function (d) { return d.date === '2027-01-03'; }), 'Sunday 3 Jan 2027 must be bookable');
  assert.ok(s.days.some(function (d) { return d.date === '2027-02-22'; }));
});

test('studio booking is saved, owner + client get e-mails', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  const r = e.api.submitBooking(form({ date: '2027-01-10', time: '09:00' }));
  assert.ok(r.ok && r.id);
  const row = e.rows()[0];
  assert.strictEqual(row['Datum'], '2027-01-10'); assert.strictEqual(row['Vreme'], '09:00');
  assert.strictEqual(row['Status'], 'Na čekanju'); assert.strictEqual(row['Ime i prezime'], 'Sara Petrović');
  assert.strictEqual(row['Trajanje (h)'], 1);
  assert.strictEqual(e.mails.length, 2);
  assert.strictEqual(e.mails[0].to, e.api.CONFIG.OWNER_EMAIL);
  assert.ok(e.mails[0].subject.startsWith('Upit za termin: Sara Petrović'));
  assert.strictEqual(e.mails[0].opts.replyTo, 'sara@example.com');
  assert.strictEqual(e.mails[1].to, 'sara@example.com');
  assert.ok(e.mails[1].subject.startsWith('Primili smo vaš upit'));
  assert.ok(/nije potvrđen termin/.test(e.mails[1].body));
});

test('English client gets the English confirmation', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ lang: 'en', date: '2027-01-10', time: '10:00' }));
  assert.ok(e.mails[1].subject.startsWith('We received your request'));
});

test('no client e-mail when the client left the e-mail empty', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ email: '', date: '2027-01-10', time: '11:00' }));
  assert.strictEqual(e.mails.length, 1);
});

test('the same slot cannot be booked twice (ERR_TAKEN)', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ date: '2027-01-10', time: '09:00' }));
  assert.strictEqual(err(function () { e.api.submitBooking(form({ name: 'Druga Osoba', date: '2027-01-10', time: '09:00' })); }), 'ERR_TAKEN');
  assert.strictEqual(e.rows().length, 1);
});

test('when another request holds the lock, the page gets ERR_BUSY and nothing is saved', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu(); e.setLock(false);
  assert.strictEqual(err(function () { e.api.submitBooking(form({ date: '2027-01-10', time: '09:00' })); }), 'ERR_BUSY');
  assert.strictEqual(e.rows().length, 0);
});

test('bots (hidden website field) are ignored', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ website: 'http://spam', date: '2027-01-10', time: '09:00' }));
  assert.strictEqual(e.rows().length, 0); assert.strictEqual(e.mails.length, 0);
});

test('a failing e-mail never undoes the booking; the error is logged', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu(); e.failMail(e.api.CONFIG.OWNER_EMAIL);
  const r = e.api.submitBooking(form({ date: '2027-01-10', time: '09:00' }));
  assert.ok(r.ok); assert.strictEqual(e.rows().length, 1);
  assert.strictEqual(e.sheets['Mejl greške'].rows.length, 2);
  assert.strictEqual(e.mails.length, 1, 'the client e-mail still goes out');
});

const HOME = { type: 'home', location: 'Beograd', address: 'Knez Mihailova 5', phone: '+381 60 2222222' };

test('home visit blocks 3 hours (12:00–15:00)', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  const r = e.api.submitBooking(form(Object.assign({ date: '2027-01-12', time: '12:00' }, HOME)));
  assert.strictEqual(r.endTime, '15:00'); assert.strictEqual(e.rows()[0]['Trajanje (h)'], 3);
  const day = e.api.getSchedule().days.find(function (d) { return d.date === '2027-01-12'; });
  const times = day.slots.filter(function (s) { return !s.taken; }).map(function (s) { return s.time; });
  ['12:00', '13:00', '14:00'].forEach(function (t) { assert.ok(day.slots.find(function (s) { return s.time === t; }).taken, t + ' must stay visible as taken'); });
  ['12:00', '13:00', '14:00'].forEach(function (t) { assert.ok(times.indexOf(t) === -1, t + ' must be taken'); });
  assert.ok(times.indexOf('15:00') !== -1 && times.indexOf('11:00') !== -1);
  assert.strictEqual(err(function () { e.api.submitBooking(form({ name: 'Ana', date: '2027-01-12', time: '13:00' })); }), 'ERR_TAKEN');
});

test('home visit cannot overlap a studio booking or run past closing', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ date: '2027-01-12', time: '14:00' }));
  assert.strictEqual(err(function () { e.api.submitBooking(form(Object.assign({ name: 'Lora', date: '2027-01-12', time: '12:00' }, HOME))); }), 'ERR_TAKEN');
  assert.strictEqual(err(function () { e.api.submitBooking(form(Object.assign({ name: 'Lora', date: '2027-01-13', time: '16:00' }, HOME))); }), 'ERR_TAKEN');
  const day = e.api.getSchedule().days.find(function (d) { return d.date === '2027-01-13'; });
  assert.strictEqual(day.slots.find(function (s) { return s.time === '15:00'; }).home, true);
  assert.strictEqual(day.slots.find(function (s) { return s.time === '16:00'; }).home, false);
});

test('home visit less than 14 days ahead is refused (ERR_HOME_TOO_SOON)', function () {
  const e = makeEnv('2026-12-20T09:00:00Z'); e.api.podesiTabelu();
  assert.strictEqual(err(function () { e.api.submitBooking(form(Object.assign({ date: '2026-12-28', time: '10:00' }, HOME))); }), 'ERR_HOME_TOO_SOON');
});

test('Marija marks "Otkazala" -> slot free again; "Blokirano" + ALL -> day gone', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ date: '2027-01-10', time: '09:00' }));
  const statusCol = e.sheets.Bookings.rows[0].indexOf('Status');
  e.sheets.Bookings.rows[1][statusCol] = 'Otkazala';
  e.api.submitBooking(form({ name: 'Nova', date: '2027-01-10', time: '09:00' }));
  e.sheets.Bookings.rows.push(['', '', '2027-01-11', 'ALL', '', 'Blokirano']);
  assert.ok(!e.api.getSchedule().days.some(function (d) { return d.date === '2027-01-11'; }));
});

test('rows typed by hand: 16.1.2027, 9:00, real Sheets dates', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.sheets.Bookings.rows.push(['', '', '16.1.2027', '9:00', '', 'Potvrđeno']);
  e.sheets.Bookings.rows.push(['', '', new Date('2027-01-17T00:00:00+01:00'), '10:00', '', 'Potvrđeno']);
  const s = e.api.getSchedule();
  const t = function (date) { return s.days.find(function (d) { return d.date === date; }).slots.filter(function (x) { return !x.taken; }).map(function (x) { return x.time; }); };
  assert.ok(t('2027-01-16').indexOf('09:00') === -1); assert.ok(t('2027-01-17').indexOf('10:00') === -1);
});

test('after the 15th: leftover December slots open with the discount', function () {
  const e = makeEnv('2026-12-16T08:00:00Z'); e.api.podesiTabelu();
  const s = e.api.getSchedule();
  assert.ok(s.discount.active); assert.strictEqual(s.months[0].lastMinute, true);
  const r = e.api.submitBooking(form({ date: '2026-12-20', time: '10:00' }));
  assert.strictEqual(r.discounted, true); assert.strictEqual(r.price, 16);
});

test('last day of a month with nothing left: no crash, next month open', function () {
  const e = makeEnv('2026-12-31T16:00:00Z'); e.api.podesiTabelu();
  const s = e.api.getSchedule();
  assert.strictEqual(s.discount.active, false); assert.strictEqual(s.months[0].m, 1);
});

test('formulas typed by a client are stored as text', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ extras: 'Yes', wishes: '=HYPERLINK("x")', date: '2027-01-10', time: '09:00' }));
  const col = e.sheets.Bookings.rows[0].indexOf('Želje');
  assert.strictEqual(e.sheets.Bookings.rows[1][col][0], "'");
});

test('Podsetnici.gs reads rows written by Code.gs (24 h + 48 h + changes)', function () {
  const e = makeEnv('2027-01-20T07:00:00Z'); e.api.podesiTabelu();
  e.api.submitBooking(form({ date: '2027-01-21', time: '09:00' }));
  e.api.submitBooking(form(Object.assign({ name: 'Lora Ilić', instagram: 'lora', date: '2027-02-10', time: '12:00' }, HOME)));
  e.sheets.Bookings.rows.push(['', '', '2027-01-22', '15:00', '', 'Na čekanju', 'U studiju', 'Mara']);
  e.mails.length = 0;
  e.api.podSend_(e.api.now(), false);
  const m = e.mails[0];
  assert.strictEqual(m.to, e.api.CONFIG.OWNER_EMAIL);
  assert.ok(m.subject.indexOf('četvrtak 21. januar: 1 termin') !== -1, m.subject);
  assert.ok(/09:00\s+Sara Petrović/.test(m.body) && /15:00\s+Mara/.test(m.body), m.body);
  // a change the next morning
  const statusCol = e.sheets.Bookings.rows[0].indexOf('Status');
  e.sheets.Bookings.rows[3][statusCol] = 'Otkazano';
  e.api.podSend_(e.api.now(), false);
  assert.ok(/Otkazano: Mara/.test(e.mails[1].body), e.mails[1].body);
});

test('testirajMejlove sends both test e-mails to Marija', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.testirajMejlove();
  assert.strictEqual(e.mails.length, 2);
  assert.ok(e.mails.every(function (m) { return m.to === e.api.CONFIG.OWNER_EMAIL && m.subject.startsWith('[TEST]'); }));
});

test('taken times stay in the list (marked taken), free ones are bookable, a full day stays visible in no list', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.submitBooking(form({ date: '2027-01-10', time: '08:00' }));
  const day = e.api.getSchedule().days.find(function (d) { return d.date === '2027-01-10'; });
  assert.strictEqual(day.slots.length, 10);
  assert.strictEqual(day.slots[0].time, '08:00'); assert.strictEqual(day.slots[0].taken, true);
  assert.ok(!('price' in day.slots[0]), 'no price or client data on a taken slot');
  assert.strictEqual(day.free, 9);
  assert.strictEqual(err(function () { e.api.submitBooking(form({ name: 'Ana', date: '2027-01-10', time: '08:00' })); }), 'ERR_TAKEN');
});

test('compact schedule: small, and the page rebuilds exactly the same days and slots', function () {
  const e = makeEnv('2026-12-16T08:00:00Z'); e.api.podesiTabelu();
  e.api.submitBooking(form({ date: '2026-12-20', time: '10:00' }));
  e.api.submitBooking(form(Object.assign({ name: 'Lora', date: '2027-01-12', time: '12:00' }, HOME)));
  e.sheets.Bookings.rows.push(['', '', '2027-01-11', 'ALL', '', 'Blokirano']);
  e.sheets.Bookings.rows.push(['', '', '2027-01-13', '15:00', '2', 'Blokirano']);
  const raw = e.api.rawSchedule();
  const kb = JSON.stringify(raw).length / 1024;
  assert.ok(kb < 30, 'payload should be small, is ' + kb.toFixed(0) + ' KB');
  // Same answer as the full schedule the server uses for booking
  const full = e.api.buildSchedule_(e.api.nowInZone_(), [], e.api.CONFIG); // shape reference
  const real = e.api.buildSchedule_(e.api.nowInZone_(), e.sheets.Bookings.rows.slice(1).map(function (r) {
    return { date: r[2], time: r[3], hours: r[4], status: r[5], type: r[6] }; }), e.api.CONFIG);
  const back = e.api.expandSchedule_(JSON.parse(JSON.stringify(raw)));
  assert.ok(full.days.length > 300);
  assert.strictEqual(back.days.length, real.days.length);
  real.days.forEach(function (d, i) {
    const b = back.days[i];
    assert.strictEqual(b.date, d.date); assert.strictEqual(b.home, d.home); assert.strictEqual(b.free, d.free);
    assert.strictEqual(b.slots.length, d.slots.length, d.date);
    d.slots.forEach(function (s, j) {
      const t = b.slots[j];
      ['time', 'endTime', 'home'].forEach(function (k) { assert.strictEqual(t[k], s[k], d.date + ' ' + s.time + ' ' + k); });
      assert.strictEqual(!!t.taken, !!s.taken, d.date + ' ' + s.time + ' taken');
      if (!s.taken) { assert.strictEqual(t.price, s.price); assert.strictEqual(t.discounted, s.discounted); }
      if (s.home) assert.strictEqual(t.homeEnd, s.homeEnd);
    });
  });
});

test('cache: repeat visits do not read the sheet; a booking or a manual edit refreshes it', function () {
  const e = makeEnv(NOW); e.api.podesiTabelu();
  e.api.rawSchedule();
  const n = e.reads();
  e.api.rawSchedule(); e.api.rawSchedule();
  assert.strictEqual(e.reads(), n, 'served from cache');
  e.api.submitBooking(form({ date: '2027-01-10', time: '09:00' }));
  let day = e.api.getSchedule().days.find(function (d) { return d.date === '2027-01-10'; });
  assert.ok(day.slots.find(function (s) { return s.time === '09:00'; }).taken, 'new booking shows at once');
  const statusCol = e.sheets.Bookings.rows[0].indexOf('Status');
  e.sheets.Bookings.rows[1][statusCol] = 'Otkazano';
  e.api.onEdit({ range: { getSheet: function () { return { getName: function () { return 'Bookings'; } }; } } });
  day = e.api.getSchedule().days.find(function (d) { return d.date === '2027-01-10'; });
  assert.ok(!day.slots.find(function (s) { return s.time === '09:00'; }).taken, 'cancel shows at once after the edit');
});

// ---------- Potvrde.gs: buttons, calendar, client e-mails, manual edits ----------

function withBooking(f, now) {
  const e = makeEnv(now || NOW); e.api.ukljuciPotvrde();
  const res = e.api.submitBooking(form(f || { date: '2027-01-10', time: '09:00' }));
  return { e: e, id: res.id };
}
function cellOf(e, id, header) {
  const rows = e.sheets.Bookings.rows; const h = rows[0].indexOf(header);
  const row = rows.find(function (r) { return r[0] === id; });
  return row[h];
}
function editCell(e, id, header, value) {
  const rows = e.sheets.Bookings.rows; const c = rows[0].indexOf(header) + 1;
  const r = rows.findIndex(function (x) { return x[0] === id; }) + 1;
  const sh = e.api.bookingsSheet_();
  sh.getRange(r, c).setValue(value);
  e.api.naIzmenuStatusa({ range: sh.getRange(r, c) });
}
function linkParams(html, action) {
  const m = html.match(new RegExp('href="([^"]*akcija=' + action + ')"'));
  const q = {}; m[1].replace(/&amp;/g, '&').split('?')[1].split('&').forEach(function (kv) { const p = kv.split('='); q[p[0]] = decodeURIComponent(p[1]); });
  return q;
}

test('ukljuciPotvrde: new columns, row colours and one trigger, also when run twice', function () {
  const e = makeEnv(NOW);
  e.api.ukljuciPotvrde(); e.api.ukljuciPotvrde();
  const h = e.sheets.Bookings.rows[0];
  assert.ok(h.indexOf('Kalendar') > -1 && h.indexOf('Obavešteno') > -1);
  assert.strictEqual(e.sheets.Bookings.cf.length, 4, 'colour rules not duplicated');
  assert.ok(e.sheets.Bookings.cf.some(function (r) { return r.getBooleanCondition().getCriteriaValues()[0] === '=$F2="Potvrđeno"'; }));
  assert.strictEqual(e.triggers.filter(function (t) { return t.getHandlerFunction() === 'naIzmenuStatusa'; }).length, 1);
});

test('Marija\'s e-mail has Potvrdi / Otkaži buttons that open the booking page; wrong code is refused', function () {
  const t = withBooking();
  const owner = t.e.mails.find(function (m) { return m.to === 'marijajmakeup@gmail.com'; });
  assert.ok(owner.opts.htmlBody.indexOf('Potvrdi termin') > -1);
  const q = linkParams(owner.opts.htmlBody, 'potvrdi');
  assert.strictEqual(q.termin, t.id);
  const page = t.e.api.doGet({ parameter: q });
  assert.strictEqual(page.kind, 'page');
  assert.ok(page.html.indexOf('Sara Petrović') > -1 && page.html.indexOf('Da, potvrdi termin') > -1);
  assert.ok(t.e.api.doGet({ parameter: { termin: t.id, k: 'pogresno', akcija: 'potvrdi' } }).html.indexOf('nije ispravan') > -1);
  assert.strictEqual(t.e.api.doGet({ parameter: {} }).kind, 'site');
  assert.strictEqual(cellOf(t.e, t.id, 'Status'), 'Na čekanju', 'opening the page changes nothing');
  assert.ok(/Link nije ispravan/.test(err(function () { t.e.api.promeniStatusTermina(t.id, 'pogresno', 'potvrdi'); })));
});

test('Potvrdi: status, calendar event with Marija invited, one e-mail to the client', function () {
  const t = withBooking();
  const k = t.e.api.actionToken_(t.id);
  const before = t.e.mails.length;
  const r = t.e.api.promeniStatusTermina(t.id, k, 'potvrdi');
  assert.strictEqual(cellOf(t.e, t.id, 'Status'), 'Potvrđeno');
  const ev = t.e.events[cellOf(t.e, t.id, 'Kalendar')];
  assert.ok(ev, 'event saved');
  assert.strictEqual(ev.start.toISOString(), '2027-01-10T08:00:00.000Z', '09:00 Belgrade');
  assert.strictEqual(ev.end - ev.start, 3600000);
  assert.strictEqual(ev.opts.guests, 'marijajmakeup@gmail.com');
  const mail = t.e.mails[before];
  assert.strictEqual(t.e.mails.length, before + 1);
  assert.strictEqual(mail.to, 'sara@example.com');
  assert.ok(/potvrđen/.test(mail.subject));
  assert.strictEqual(cellOf(t.e, t.id, 'Obavešteno'), 'Potvrđeno');
  assert.ok(/dodat u Google kalendar/.test(r.html));
  t.e.api.promeniStatusTermina(t.id, k, 'potvrdi');
  assert.strictEqual(t.e.mails.length, before + 1, 'second tap sends nothing new');
  assert.strictEqual(Object.keys(t.e.events).length, 1);
});

test('Otkaži: slot free again, event removed, client told; confirming again later checks for a clash', function () {
  const t = withBooking();
  const k = t.e.api.actionToken_(t.id);
  t.e.api.promeniStatusTermina(t.id, k, 'potvrdi');
  t.e.api.promeniStatusTermina(t.id, k, 'otkazi');
  assert.strictEqual(cellOf(t.e, t.id, 'Status'), 'Otkazano');
  assert.strictEqual(Object.keys(t.e.events).length, 0);
  assert.strictEqual(cellOf(t.e, t.id, 'Kalendar'), '');
  const last = t.e.mails[t.e.mails.length - 1];
  assert.ok(/otkazan/.test(last.subject) && last.body.indexOf('/exec') > -1, 'link to choose another time');
  const day = t.e.api.getSchedule().days.find(function (d) { return d.date === '2027-01-10'; });
  assert.ok(!day.slots.find(function (s) { return s.time === '09:00'; }).taken);
  t.e.api.submitBooking(form({ date: '2027-01-10', time: '09:00', name: 'Jelena Jović', email: 'j@example.com' }));
  assert.ok(/već postoji drugi termin/.test(err(function () { t.e.api.promeniStatusTermina(t.id, k, 'potvrdi'); })));
  assert.strictEqual(cellOf(t.e, t.id, 'Status'), 'Otkazano');
});

test('status changed by hand in the sheet does the same; moving the time moves the event, no extra e-mail', function () {
  const t = withBooking();
  const before = t.e.mails.length;
  editCell(t.e, t.id, 'Status', 'Potvrđeno');
  assert.strictEqual(t.e.mails.length, before + 1);
  let ev = t.e.events[cellOf(t.e, t.id, 'Kalendar')];
  assert.ok(ev);
  editCell(t.e, t.id, 'Vreme', '11:00');
  ev = t.e.events[cellOf(t.e, t.id, 'Kalendar')];
  assert.strictEqual(ev.start.toISOString(), '2027-01-10T10:00:00.000Z');
  assert.strictEqual(t.e.mails.length, before + 1);
  editCell(t.e, t.id, 'Ime i prezime', 'Sara P.'); // other columns: nothing happens
  assert.strictEqual(t.e.mails.length, before + 1);
  editCell(t.e, t.id, 'Status', 'Na čekanju');
  assert.strictEqual(Object.keys(t.e.events).length, 0, 'back to waiting: out of the calendar');
});

test('home visit: 3-hour event at the address; English client gets an English e-mail', function () {
  const t = withBooking(Object.assign({}, HOME, { date: '2027-02-20', time: '10:00', lang: 'en' }));
  t.e.api.promeniStatusTermina(t.id, t.e.api.actionToken_(t.id), 'potvrdi');
  const ev = t.e.events[cellOf(t.e, t.id, 'Kalendar')];
  assert.strictEqual(ev.end - ev.start, 3 * 3600000);
  assert.ok(ev.opts.location.indexOf('Knez Mihailova 5') > -1);
  assert.ok(/dolazak na adresu/.test(ev.title));
  const last = t.e.mails[t.e.mails.length - 1];
  assert.ok(/confirmed/.test(last.subject) && /deposit/.test(last.body));
});

test('calendar failure: status and client e-mail still go through, problem is written to the sheet', function () {
  const t = withBooking();
  t.e.failCalendar(true);
  const r = t.e.api.promeniStatusTermina(t.id, t.e.api.actionToken_(t.id), 'potvrdi');
  assert.strictEqual(cellOf(t.e, t.id, 'Status'), 'Potvrđeno');
  assert.ok(/potvrđen/.test(t.e.mails[t.e.mails.length - 1].subject));
  assert.ok(/kalendar nije uspeo/.test(r.html));
  assert.strictEqual(t.e.sheets['Mejl greške'].rows[1][1], 'kalendar');
});

test('rows typed by Marija (no ID) go to the calendar but no client e-mail is sent', function () {
  const e = makeEnv(NOW); e.api.ukljuciPotvrde();
  const h = e.sheets.Bookings.rows[0];
  const row = new Array(h.length).fill('');
  row[h.indexOf('Datum')] = '15.1.2027'; row[h.indexOf('Vreme')] = '9'; row[h.indexOf('Ime i prezime')] = 'Mina';
  row[h.indexOf('Email')] = 'mina@example.com'; row[h.indexOf('Status')] = 'Potvrđeno';
  e.sheets.Bookings.rows.push(row);
  const sh = e.api.bookingsSheet_();
  e.api.naIzmenuStatusa({ range: sh.getRange(2, h.indexOf('Status') + 1) });
  assert.strictEqual(Object.keys(e.events).length, 1);
  assert.strictEqual(e.events['ev-1'].start.toISOString(), '2027-01-15T08:00:00.000Z');
  assert.strictEqual(e.mails.length, 0);
});

test('Raspored: upcoming appointments grouped by month and day, sorted, without cancelled or past ones', function () {
  const e = makeEnv(NOW); e.api.ukljuciPotvrde();
  e.api.submitBooking(form({ date: '2027-02-15', time: '12:00', name: 'Ana Anić', instagram: 'ana' }));
  e.api.submitBooking(form({ date: '2027-01-20', time: '10:00', name: 'Mina Minić' }));
  e.api.submitBooking(form({ date: '2027-02-15', time: '09:00', name: 'Jelena Jović' }));
  const x = e.api.submitBooking(form({ date: '2027-02-15', time: '15:00', name: 'Otkazana Osoba' }));
  e.api.promeniStatusTermina(x.id, e.api.actionToken_(x.id), 'otkazi');
  const h = e.sheets.Bookings.rows[0];
  const past = new Array(h.length).fill('');
  past[h.indexOf('Datum')] = '2026-11-20'; past[h.indexOf('Vreme')] = '10:00'; past[h.indexOf('Ime i prezime')] = 'Prošla'; past[h.indexOf('Status')] = 'Potvrđeno';
  e.sheets.Bookings.rows.push(past);
  const block = new Array(h.length).fill('');
  block[h.indexOf('Datum')] = '2027-02-15'; block[h.indexOf('Vreme')] = 'ALL'; block[h.indexOf('Status')] = 'Blokirano';
  e.sheets.Bookings.rows.push(block);
  assert.strictEqual(e.api.osveziRaspored(), 4);
  const col = e.sheets.Raspored.rows.map(function (r) { return [r[0], r[1], r[3]].join(' | '); });
  assert.deepStrictEqual(col.slice(2), [
    'Vreme | Ime i prezime | Status',
    'JANUAR 2027 |  | ',
    'sreda, 20. januara 2027.  ·  1 termin |  | ',
    '10:00–11:00 | Mina Minić | Na čekanju',
    'FEBRUAR 2027 |  | ',
    'ponedeljak, 15. februara 2027.  ·  2 termina |  | ',
    'ceo dan | — blokirano — | Blokirano',
    '09:00–10:00 | Jelena Jović | Na čekanju',
    '12:00–13:00 | Ana Anić | Na čekanju',
  ]);
  assert.strictEqual(e.sheets.Raspored.rows[10][5], '@ana');
});

test('Raspored refreshes by itself: after a booking and after Potvrdi', function () {
  const t = withBooking();
  const statusOf = function () { return t.e.sheets.Raspored.rows.find(function (r) { return r[1] === 'Sara Petrović'; })[3]; };
  assert.strictEqual(statusOf(), 'Na čekanju');
  t.e.api.promeniStatusTermina(t.id, t.e.api.actionToken_(t.id), 'potvrdi');
  assert.strictEqual(statusOf(), 'Potvrđeno');
  assert.ok(t.e.triggers.some(function (x) { return x.getHandlerFunction() === 'osveziRaspored'; }), 'nightly refresh');
});

console.log('\n' + passed + ' tests passed');
