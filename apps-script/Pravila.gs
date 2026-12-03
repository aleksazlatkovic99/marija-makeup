// GENERATED from index.html by tools/build-pravila.js. Edit index.html, then run the tool.
// Booking rules shared by the website (preview) and the Apps Script backend.

const CONFIG = {
  OWNER_EMAIL: 'marijajmakeup@gmail.com',        // where booking inquiries are sent
  BUSINESS_NAME: 'Marija Jezdimirovic Makeup Studio', // shown on the page and in emails
  CURRENCY: '€',
  SESSION_PRICE: 20,                     // studio: price of one 1-hour session

  OPEN_HOUR: 8,                          // first session starts 08:00
  CLOSE_HOUR: 18,                        // last session ends 18:00 (starts 17:00)
  WORK_DAYS: [0, 1, 2, 3, 4, 5, 6],      // 0=Sun, 1=Mon ... 6=Sat  -> every day

  // Clients can book from NEXT month up to BOOK_MONTHS_AHEAD months ahead (weddings etc.).
  // The CURRENT month stays closed until after LAST_MINUTE_AFTER_DAY; then its free slots open up.
  BOOK_MONTHS_AHEAD: 12,
  LAST_MINUTE_AFTER_DAY: 15,
  // Those leftover current-month studio slots (unbooked or cancelled) get DISCOUNT_RATE off.
  DISCOUNT_RATE: 0.2,                    // 20% off

  MIN_HOURS_NOTICE: 3,                   // can't book a slot starting sooner than this

  // Home visit (dolazak na adresu)
  HOME_MIN_DAYS_AHEAD: 14,               // only dates at least this many days from today
  HOME_VISIT_HOURS: 3,                   // a home visit blocks this many hours in the calendar
  HOME_MAKEUP_PRICE: 30,                 // makeup price for a home visit
  HOME_LOCAL_CITIES: ['Beograd', 'Loznica'],
  HOME_LOCAL_TRAVEL: 60,                 // travel price inside the cities above
  HOME_TRAVEL_PRICE: 200,                // travel price anywhere else, up to HOME_INCLUDED_KM one way
  HOME_INCLUDED_KM: 150,
  HOME_PRICE_PER_EXTRA_KM: 1,            // every km above HOME_INCLUDED_KM (one way)
  HOME_DEPOSIT: 100,                     // deposit to pay once Marija confirms

  CANCEL_FREE_DAYS: 7,                   // cancel at least this many days before = money back

  CONTACT_EMAIL: 'marijajmakeup@gmail.com',
  CONTACT_PHONE: '+381642321131',
  INSTAGRAM: 'mariijajmakeup',

  SEND_CUSTOMER_CONFIRMATION: true,      // email the customer a "we got it" note if they give an email
  SIGNATURE: "Marija's Makeup Studio",   // sign-off on the thank-you message
  SHEET_NAME: 'Bookings',
  TIME_ZONE: 'Europe/Belgrade',          // server only: "now", dates in the sheet, e-mails
  SPREADSHEET_ID: '',                    // server only: '' = the spreadsheet this script is attached to
};

// ---------------------------------------------------------------------------
// Scheduling + pricing rules (pure functions, no Google services, easy to test)
// ---------------------------------------------------------------------------

function pad_(n) { return (n < 10 ? '0' : '') + n; }
function ymd_(y, m, d) { return y + '-' + pad_(m) + '-' + pad_(d); }
function daysInMonth_(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function weekday_(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
function endTime_(time) { return pad_(Number(time.slice(0, 2)) + 1) + ':00'; }
function dayNumber_(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / 86400000); }

function slotTimes_(cfg) {
  const out = [];
  for (let h = cfg.OPEN_HOUR; h + 1 <= cfg.CLOSE_HOUR; h++) out.push(pad_(h) + ':00');
  return out;
}

function workDates_(y, m, cfg) {
  const out = [];
  for (let d = 1; d <= daysInMonth_(y, m); d++) {
    if (cfg.WORK_DAYS.indexOf(weekday_(y, m, d)) !== -1) out.push({ y: y, m: m, d: d, date: ymd_(y, m, d) });
  }
  return out;
}

/** Lower case, no accents: "Otkazala" -> "otkazala", "Đ" -> "dj". */
function plainKey_(s) {
  return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'dj').trim();
}
// Same prefixes as apps-script/Podsetnici.gs, so both read a status the same way.
function isCancelledStatus_(s) { return /^(otkaz|cancel)/.test(plainKey_(s)); }
function isBlockedStatus_(s) { return /^(blok|block|zauzet|slobodan dan)/.test(plainKey_(s)); }
function isHomeType_(s) { return /dolaz|adres|home/.test(plainKey_(s)); }

function hasFree_(slots) { return slots.some(function (s) { return !s.taken; }); }

/** Cleans up a row as typed in the sheet ("2026-12-3", "16.12.2026", "9:00", "all", "Otkazano", ...). */
function normalizeRecord_(r, cfg) {
  let date = String(r.date || '').trim();
  const dm = date.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const de = date.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\.?$/);
  if (dm) date = ymd_(Number(dm[1]), Number(dm[2]), Number(dm[3]));
  else if (de) date = ymd_(Number(de[3]), Number(de[2]), Number(de[1]));
  let time = String(r.time || '').trim().toUpperCase();
  const tm = time.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (tm) time = pad_(Number(tm[1])) + ':' + (tm[2] || '00');
  if (time === 'CEO DAN' || time === 'SVE') time = 'ALL';
  let status = String(r.status || '').trim().toLowerCase();
  if (isCancelledStatus_(status)) status = 'cancelled';
  else if (isBlockedStatus_(status)) status = 'blocked';
  // How many hours the row blocks: the sheet's "Trajanje (h)" if filled in, else 3 for a home visit, else 1.
  let hours = Number(String(r.hours == null ? '' : r.hours).replace(',', '.'));
  if (!(hours >= 1 && hours <= 24)) hours = cfg && isHomeType_(r.type) ? cfg.HOME_VISIT_HOURS : 1;
  return { date: date, time: time, status: status, hours: Math.ceil(hours) };
}

/**
 * now: {y, m, d, h, min} in the business's time zone.
 * records: rows from the sheet [{date, time, status}].
 */
function buildSchedule_(now, records, cfg) {
  const booked = {};       // "date time" -> true
  const blocked = {};      // "date time" -> true
  const blockedDays = {};  // date -> true
  records.map(function (r) { return normalizeRecord_(r, cfg); }).forEach(function (r) {
    if (!r.date || r.status === 'cancelled') return;
    if (r.status === 'blocked' && (r.time === 'ALL' || r.time === '')) { blockedDays[r.date] = true; return; }
    if (!/^\d{2}:00$/.test(r.time)) return;
    // A row covers r.hours whole hours from its start (a home visit covers 3).
    for (let h = Number(r.time.slice(0, 2)), i = 0; i < r.hours; i++) {
      (r.status === 'blocked' ? blocked : booked)[r.date + ' ' + pad_(h + i) + ':00'] = true;
    }
  });

  const times = slotTimes_(cfg);
  const cur = { y: now.y, m: now.m };
  const next = now.m === 12 ? { y: now.y + 1, m: 1 } : { y: now.y, m: now.m + 1 };

  // How full is the current month? (days/hours she blocked off don't count either way)
  let capacity = 0, bookedCount = 0;
  workDates_(cur.y, cur.m, cfg).forEach(function (dt) {
    if (blockedDays[dt.date]) return;
    times.forEach(function (t) {
      const k = dt.date + ' ' + t;
      if (blocked[k]) return;
      capacity++;
      if (booked[k]) bookedCount++;
    });
  });
  const bookedShare = capacity ? bookedCount / capacity : 0;
  const lastMinuteOpen = now.d > cfg.LAST_MINUTE_AFTER_DAY;
  const discountActive = lastMinuteOpen;
  const fullPrice = cfg.SESSION_PRICE;
  const discountPrice = Math.round(fullPrice * (1 - cfg.DISCOUNT_RATE) * 100) / 100;

  // Earliest bookable moment (same month only matters for the current month).
  const nowMinutes = (now.d * 24 + now.h) * 60 + now.min;
  const cutoff = nowMinutes + cfg.MIN_HOURS_NOTICE * 60;
  // Earliest date a home visit can be requested.
  const homeFrom = dayNumber_(now.y, now.m, now.d) + cfg.HOME_MIN_DAYS_AHEAD;
  const homeFromDate = new Date(homeFrom * 86400000);

  function freeSlots(dt, isCurrentMonth) {
    if (blockedDays[dt.date]) return [];
    const slots = [];
    times.forEach(function (t) {
      const k = dt.date + ' ' + t;
      if (isCurrentMonth && (dt.d * 24 + Number(t.slice(0, 2))) * 60 < cutoff) return;
      // Booked or blocked hours stay in the list as "taken": clients see them but can't pick them.
      if (booked[k] || blocked[k]) { slots.push({ time: t, endTime: endTime_(t), taken: true, home: false, homeEnd: pad_(Number(t.slice(0, 2)) + cfg.HOME_VISIT_HOURS) + ':00' }); return; }
      const disc = isCurrentMonth && discountActive;
      slots.push({ time: t, endTime: endTime_(t), price: disc ? discountPrice : fullPrice, discounted: disc });
    });
    // A home visit can start at a free hour only when the next HOME_VISIT_HOURS hours are all free.
    const free = {};
    slots.forEach(function (s) { if (!s.taken) free[s.time] = true; });
    slots.forEach(function (s) {
      if (s.taken) return;
      const start = Number(s.time.slice(0, 2)), end = start + cfg.HOME_VISIT_HOURS;
      let ok = end <= cfg.CLOSE_HOUR;
      for (let h = start; ok && h < end; h++) ok = !!free[pad_(h) + ':00'];
      s.home = ok;
      s.homeEnd = pad_(end) + ':00';
    });
    return slots;
  }
  function addDay(dt, slots) {
    const homeDate = dayNumber_(dt.y, dt.m, dt.d) >= homeFrom;
    days.push({ date: dt.date, y: dt.y, m: dt.m, d: dt.d, slots: slots,
      free: slots.filter(function (s) { return !s.taken; }).length,
      home: homeDate && slots.some(function (s) { return s.home; }) });
  }

  const days = [];
  const months = [];
  if (lastMinuteOpen) {
    const curDays = workDates_(cur.y, cur.m, cfg).filter(function (dt) { return dt.d >= now.d; });
    let any = false;
    curDays.forEach(function (dt) {
      const slots = freeSlots(dt, true);
      if (hasFree_(slots)) { any = true; addDay(dt, slots); }
    });
    if (any) months.push({ y: cur.y, m: cur.m, lastMinute: true, discounted: discountActive });
  }
  for (let k = 0; k < cfg.BOOK_MONTHS_AHEAD; k++) {
    const i = next.y * 12 + (next.m - 1) + k, mo = { y: Math.floor(i / 12), m: i % 12 + 1 };
    months.push({ y: mo.y, m: mo.m, lastMinute: false, discounted: false });
    workDates_(mo.y, mo.m, cfg).forEach(function (dt) {
      const slots = freeSlots(dt, false);
      if (hasFree_(slots)) addDay(dt, slots);
    });
  }

  return {
    months: months,
    days: days,
    discount: { active: discountActive && months.some(function (mo) { return mo.lastMinute; }), rate: cfg.DISCOUNT_RATE, price: discountPrice },
    today: ymd_(now.y, now.m, now.d),
    homeFrom: ymd_(homeFromDate.getUTCFullYear(), homeFromDate.getUTCMonth() + 1, homeFromDate.getUTCDate()),
    stats: { currentMonthBookedShare: bookedShare, capacity: capacity, booked: bookedCount },
  };
}

function findDaySlot_(schedule, date, time) {
  for (let i = 0; i < schedule.days.length; i++) {
    const day = schedule.days[i];
    if (day.date !== date) continue;
    const s = day.slots.filter(function (x) { return x.time === time && !x.taken; })[0];
    return s ? { day: day, slot: s } : null;
  }
  return null;
}

/**
 * Travel price for a home visit. location: 'Beograd' | 'Loznica' | 'other'; km: one-way distance or 0 if unknown.
 * travelOpen = true when the distance is unknown, so +1 €/km above the included km may still be added.
 */
function travelQuote_(location, km, cfg) {
  if (cfg.HOME_LOCAL_CITIES.indexOf(location) !== -1) return { travel: cfg.HOME_LOCAL_TRAVEL, travelOpen: false, extraKm: 0 };
  const extraKm = km > cfg.HOME_INCLUDED_KM ? Math.ceil(km - cfg.HOME_INCLUDED_KM) : 0;
  return { travel: cfg.HOME_TRAVEL_PRICE + extraKm * cfg.HOME_PRICE_PER_EXTRA_KM, travelOpen: !km, extraKm: extraKm };
}

/** Checks the slot is still free and works out every price for this request. */
function priceBooking_(schedule, data, cfg) {
  const found = findDaySlot_(schedule, data.date, data.time);
  if (!found) throw new Error('ERR_TAKEN');
  const b = Object.assign({}, data, { endTime: found.slot.endTime });
  if (data.type === 'home') {
    if (data.date < schedule.homeFrom) throw new Error('ERR_HOME_TOO_SOON');
    if (!found.slot.home) throw new Error('ERR_TAKEN');
    b.endTime = found.slot.homeEnd;
    b.hours = cfg.HOME_VISIT_HOURS;
    const q = travelQuote_(data.location, data.km, cfg);
    b.city = data.location === 'other' ? data.city : data.location;
    b.price = cfg.HOME_MAKEUP_PRICE;
    b.discounted = false;
    b.travel = q.travel;
    b.travelOpen = q.travelOpen;
    b.extraKm = q.extraKm;
    b.total = b.price + q.travel;
    b.deposit = cfg.HOME_DEPOSIT;
  } else {
    b.price = found.slot.price;
    b.hours = 1;
    b.discounted = found.slot.discounted;
    b.travel = 0; b.travelOpen = false; b.total = b.price; b.deposit = 0;
  }
  return b;
}

function publicContact_(cfg) {
  return { email: cfg.CONTACT_EMAIL, phone: cfg.CONTACT_PHONE, instagram: cfg.INSTAGRAM, signature: cfg.SIGNATURE };
}

function publicSchedule_(schedule, cfg) {
  return {
    business: {
      name: cfg.BUSINESS_NAME, currency: cfg.CURRENCY, price: cfg.SESSION_PRICE,
      openHour: cfg.OPEN_HOUR, closeHour: cfg.CLOSE_HOUR, cancelDays: cfg.CANCEL_FREE_DAYS, lastMinuteAfter: cfg.LAST_MINUTE_AFTER_DAY,
    },
    home: {
      minDays: cfg.HOME_MIN_DAYS_AHEAD, from: schedule.homeFrom, makeup: cfg.HOME_MAKEUP_PRICE, hours: cfg.HOME_VISIT_HOURS,
      localCities: cfg.HOME_LOCAL_CITIES, localTravel: cfg.HOME_LOCAL_TRAVEL,
      travel: cfg.HOME_TRAVEL_PRICE, includedKm: cfg.HOME_INCLUDED_KM, perKm: cfg.HOME_PRICE_PER_EXTRA_KM,
      deposit: cfg.HOME_DEPOSIT,
    },
    contact: publicContact_(cfg),
    months: schedule.months,
    today: schedule.today,
    days: compactDays_(schedule.days, cfg),
    discount: schedule.discount,
  };
}

/*
 * The page gets one short string per day instead of an object per hour (about 10x less data).
 * One letter per hour from OPEN_HOUR: h = free (a home visit also fits), f = free, x = taken, . = not offered.
 */
function compactDays_(days, cfg) {
  const out = {};
  days.forEach(function (day) {
    const by = {};
    day.slots.forEach(function (s) { by[s.time] = s; });
    let code = '';
    for (let h = cfg.OPEN_HOUR; h < cfg.CLOSE_HOUR; h++) {
      const s = by[pad_(h) + ':00'];
      code += !s ? '.' : s.taken ? 'x' : s.home ? 'h' : 'f';
    }
    out[day.date] = code;
  });
  return out;
}

/** Turns the compact schedule back into days/slots, the same shape buildSchedule_ makes. Used by the page. */
function expandSchedule_(data) {
  if (Array.isArray(data.days)) return data;
  const open = data.business.openHour, hours = data.home.hours;
  const disc = {};
  data.months.forEach(function (mo) { if (mo.discounted) disc[mo.y + '-' + pad_(mo.m)] = true; });
  const days = Object.keys(data.days).sort().map(function (date) {
    const p = date.split('-').map(Number), code = data.days[date];
    const d = !!disc[date.slice(0, 7)];
    const slots = [];
    for (let i = 0; i < code.length; i++) {
      const c = code[i], h = open + i;
      if (c === '.') continue;
      const s = { time: pad_(h) + ':00', endTime: pad_(h + 1) + ':00', home: c === 'h', homeEnd: pad_(h + hours) + ':00' };
      if (c === 'x') s.taken = true;
      else { s.price = d ? data.discount.price : data.business.price; s.discounted = d; }
      slots.push(s);
    }
    const free = slots.filter(function (s) { return !s.taken; }).length;
    return { date: date, y: p[0], m: p[1], d: p[2], slots: slots, free: free,
      home: date >= data.home.from && slots.some(function (s) { return s.home; }) };
  });
  return Object.assign({}, data, { days: days });
}

/** Errors are codes (ERR_...); the page shows them in the customer's language. */
function validateForm_(f, cfg) {
  f = f || {};
  const str = function (v) { return String(v == null ? '' : v).trim(); };
  const d = {
    lang: str(f.lang) === 'en' ? 'en' : 'sr',
    type: str(f.type),
    date: str(f.date), time: str(f.time), name: str(f.name),
    instagram: str(f.instagram).replace(/^@+/, ''), phone: str(f.phone), email: str(f.email),
    extras: str(f.extras), wishes: str(f.wishes),
    location: str(f.location), city: str(f.city), address: str(f.address), km: 0,
    agree: f.agree === true || f.agree === 'true',
  };
  if (d.type !== 'studio' && d.type !== 'home') throw new Error('ERR_TYPE');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || !/^\d{2}:00$/.test(d.time)) throw new Error('ERR_DATE');
  if (d.extras !== 'Yes' && d.extras !== 'No') throw new Error('ERR_EXTRAS');
  if (d.extras === 'Yes') {
    if (d.wishes.length < 2) throw new Error('ERR_WISH');
    if (d.wishes.length > 1000) throw new Error('ERR_WISH_LONG');
  } else {
    d.wishes = '';
  }
  if (d.name.length < 2 || d.name.length > 80) throw new Error('ERR_NAME');
  if (!/^[A-Za-z0-9._]{1,30}$/.test(d.instagram)) throw new Error('ERR_IG');
  if (d.type === 'home' && !d.phone) throw new Error('ERR_PHONE_REQ');
  if (d.phone && !/^[0-9+()\-\s.]{5,30}$/.test(d.phone)) throw new Error('ERR_PHONE');
  if (d.email && (d.email.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email))) throw new Error('ERR_EMAIL');
  if (d.type === 'home') {
    if (cfg.HOME_LOCAL_CITIES.indexOf(d.location) === -1 && d.location !== 'other') throw new Error('ERR_LOC');
    if (d.location === 'other') {
      if (d.city.length < 2 || d.city.length > 80) throw new Error('ERR_CITY');
      const kmText = str(f.km);
      if (kmText) {
        if (!/^\d{1,4}$/.test(kmText) || Number(kmText) < 1) throw new Error('ERR_KM');
        d.km = Number(kmText);
      }
    } else {
      d.city = '';
    }
    if (d.address.length < 4 || d.address.length > 200) throw new Error('ERR_ADDR');
  } else {
    d.location = ''; d.city = ''; d.address = '';
  }
  if (!d.agree) throw new Error('ERR_AGREE');
  return d;
}

function money_(n) { return (n % 1 ? n.toFixed(2) : String(n)) + ' €'; }

const DATE_WORDS_ = {
  sr: {
    days: ['nedelja', 'ponedeljak', 'utorak', 'sreda', 'četvrtak', 'petak', 'subota'],
    months: ['januara', 'februara', 'marta', 'aprila', 'maja', 'juna', 'jula', 'avgusta', 'septembra', 'oktobra', 'novembra', 'decembra'],
  },
  en: {
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  },
};

function prettyDate_(date, lang) {
  const p = date.split('-').map(Number);
  const w = DATE_WORDS_[lang === 'en' ? 'en' : 'sr'];
  const day = w.days[weekday_(p[0], p[1], p[2])];
  return lang === 'en'
    ? day + ', ' + p[2] + ' ' + w.months[p[1] - 1] + ' ' + p[0]
    : day + ', ' + p[2] + '. ' + w.months[p[1] - 1] + ' ' + p[0] + '.';
}

function travelText_(b, cfg, lang) {
  if (!b.travelOpen) return money_(b.travel) + (b.extraKm ? (lang === 'en' ? ' (incl. ' + b.extraKm + ' km over ' : ' (uklj. ' + b.extraKm + ' km preko ') + cfg.HOME_INCLUDED_KM + ' km)' : '');
  return lang === 'en'
    ? money_(b.travel) + ' up to ' + cfg.HOME_INCLUDED_KM + ' km, +' + money_(cfg.HOME_PRICE_PER_EXTRA_KM) + '/km beyond'
    : money_(b.travel) + ' do ' + cfg.HOME_INCLUDED_KM + ' km, +' + money_(cfg.HOME_PRICE_PER_EXTRA_KM) + '/km preko toga';
}

/** Rows (label, text) describing a booking, for emails. Serbian for Marija, customer's language for the customer. */
function bookingRows_(b, cfg, lang, forOwner) {
  const en = lang === 'en';
  const home = b.type === 'home';
  const rows = [];
  rows.push([en ? 'Service' : 'Usluga', home ? (en ? 'Home visit' : 'Dolazak na adresu') : (en ? 'At the studio' : 'U studiju')]);
  rows.push([en ? 'Date' : 'Datum', prettyDate_(b.date, lang)]);
  rows.push([home ? (en ? 'Arrival time' : 'Vreme dolaska') : (en ? 'Time' : 'Vreme'), b.time + '–' + b.endTime]);
  rows.push([en ? 'Name' : 'Ime', b.name]);
  rows.push(['Instagram', '@' + b.instagram]);
  if (forOwner || home) rows.push([en ? 'Phone' : 'Telefon', b.phone || '—']);
  if (forOwner) rows.push(['Email', b.email || '—']);
  if (home) {
    rows.push([en ? 'Town / city' : 'Mesto', b.city + (b.km ? ' (~' + b.km + ' km)' : '')]);
    rows.push([en ? 'Address' : 'Adresa', b.address]);
  }
  rows.push([home ? (en ? 'Makeup (' + cfg.HOME_VISIT_HOURS + ' hours)' : 'Šminkanje (' + cfg.HOME_VISIT_HOURS + ' sata)') : (en ? 'Makeup (1 hour)' : 'Šminkanje (1 sat)'), money_(b.price) + (b.discounted ? (en ? ' (' + Math.round(cfg.DISCOUNT_RATE * 100) + '% off)' : ' (' + Math.round(cfg.DISCOUNT_RATE * 100) + '% popusta)') : '')]);
  if (home) {
    rows.push([en ? 'Travel' : 'Dolazak', travelText_(b, cfg, lang)]);
    rows.push([en ? 'Total (estimate)' : 'Ukupno (okvirno)', (b.travelOpen ? (en ? 'from ' : 'od ') : '') + money_(b.total) + (b.extras === 'Yes' ? (en ? ' + extras' : ' + dodatno') : '')]);
    rows.push([en ? 'Deposit' : 'Depozit', money_(b.deposit) + (en ? ', paid after the date is confirmed' : ', uplata nakon potvrde termina')]);
  }
  rows.push([en ? 'Extras' : 'Dodatno', b.extras === 'Yes' ? (en ? 'Yes, priced separately' : 'Da, naplaćuje se posebno') : (en ? 'No' : 'Ne')]);
  if (b.extras === 'Yes') rows.push([en ? 'Your wishes' : (forOwner ? 'Želje' : 'Vaše želje'), b.wishes]);
  return rows;
}

function ownerSubject_(b) {
  return (b.type === 'home' ? 'Upit za DOLAZAK: ' : 'Upit za termin: ') + b.name + ' – ' + b.date + ' ' + b.time + (b.extras === 'Yes' ? ' (+ dodatno)' : '');
}

function cancelPolicyText_(cfg, lang) {
  return lang === 'en'
    ? 'Cancellation at least ' + cfg.CANCEL_FREE_DAYS + ' days before your appointment: your money is refunded. Later than that, a refund is not guaranteed because the date is lost.'
    : 'Otkazivanje najmanje ' + cfg.CANCEL_FREE_DAYS + ' dana pre termina: novac se vraća. Kasnije otkazivanje ne garantuje povraćaj novca, jer je termin izgubljen.';
}

function contactText_(cfg, lang) {
  return (lang === 'en' ? 'Questions? Email ' : 'Imate pitanja? Pišite na ') + cfg.CONTACT_EMAIL +
    (lang === 'en' ? ' or call ' : ' ili pozovite ') + prettyPhone_(cfg.CONTACT_PHONE) + (lang === 'en' ? ' (also Viber / WhatsApp).' : ' (i Viber / WhatsApp).');
}

function prettyPhone_(p) {
  const m = String(p).match(/^\+381(\d{2})(\d{3})(\d+)$/);
  return m ? '+381 ' + m[1] + ' ' + m[2] + ' ' + m[3] : p;
}
