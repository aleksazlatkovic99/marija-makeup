// Runs Code.gs + Pravila.gs + Podsetnici.gs together against a fake Google Sheets / Mail / Lock environment.
// Usage: node tests/test-backend.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const dir = path.join(__dirname, '..', 'apps-script');
const SOURCES = ['Pravila.gs', 'Code.gs', 'Podsetnici.gs'].map(function (f) { return fs.readFileSync(path.join(dir, f), 'utf8'); });

// ---------- fake Google services ----------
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
      return {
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
      };
    }
    return {
      getName: function () { return name; },
      getLastRow: function () { return s.rows.length; },
      getLastColumn: function () { return width(); },
      getMaxRows: function () { return 1000; },
      getRange: function (a, b, c, d) {
        if (typeof a === 'string') return range(1, 1, 1, 1); // 'A1'
        return range(a, b, c, d);
      },
      getDataRange: function () { sheetReads++; return range(1, 1, Math.max(s.rows.length, 1), Math.max(width(), 1)); },
      appendRow: function (row) { s.rows.push(row.slice()); },
      setFrozenRows: function () {}, hideSheet: function () {},
      getParent: function () { return ss; },
    };
  }
  const ss = {
    getSheetByName: function (n) { return sheets[n] ? mkSheet(n) : null; },
    insertSheet: function (n) { sheets[n] = { rows: [] }; return mkSheet(n); },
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
    Utilities: { formatDate: fmt, getUuid: function () { return 'abcd1234-0000'; } },
    HtmlService: { createHtmlOutputFromFile: function () { const o = { setTitle: function () { return o; }, addMetaTag: function () { return o; } }; return o; } },
    ScriptApp: { getProjectTriggers: function () { return []; }, newTrigger: function () { const o = {}; ['timeBased', 'atHour', 'nearMinute', 'everyDays', 'inTimezone'].forEach(function (k) { o[k] = function () { return o; }; }); o.create = function () {}; return o; } },
  };
  vm.createContext(ctx);
  // Apps Script puts every file in one global scope; run them as one script the same way.
  vm.runInContext(SOURCES.join('\n;\n') + '\n;this.__api = { getSchedule: function () { return expandSchedule_(getSchedule()); }, rawSchedule: getSchedule, onEdit, expandSchedule_, publicSchedule_, buildSchedule_, nowInZone_, submitBooking, podesiTabelu, testirajMejlove, proveriTermine, podSend_, CONFIG, now: function () { return new Date(); } };', ctx);
  return { api: ctx.__api, sheets: sheets, mails: mails, cache: cacheStore, reads: function () { return sheetReads; },
    setLock: function (v) { lockFree = v; }, failMail: function (to) { failMailTo = to; },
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

console.log('\n' + passed + ' tests passed');
