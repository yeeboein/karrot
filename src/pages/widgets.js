'use strict';
/* global el, button, say, karrotPage, tickers, saveItem, getData */
/* exported KINDS, PRESETS, CATEGORIES, calculate */
// Every home screen widget. They all work on this computer: none contacts a server.

// ---- Helpers ----
const live = new Map(); // widget id -> running state, kept across redraws
const stateOf = (item, make) => {
  if (!live.has(item.id)) live.set(item.id, make());
  return live.get(item.id);
};
const option = (item, key, fallback) => {
  const value = item.data?.[key];
  return value === undefined || value === '' ? fallback : value;
};
const num = (item, key, fallback) => {
  const value = Number(option(item, key, fallback));
  return Number.isFinite(value) ? value : fallback;
};
const keep = (item, changes) => {
  item.data = { ...item.data, ...changes };
  saveItem(item);
};
const title = (box, text) => box.append(el('h3', { textContent: text }));
const big = (box, text = '') => box.appendChild(el('div', { className: 'big', textContent: text }));
const sub = (box, text = '') => box.appendChild(el('div', { className: 'sub', textContent: text }));
const row = (box, ...nodes) => box.appendChild(el('div', { className: 'row-buttons' }, ...nodes));
const centred = (box) => box.classList.add('center');
const pad = (n) => String(n).padStart(2, '0');
const clockText = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:${pad(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${pad(s % 60)}`;
};
const random = (max) => {
  // An unbiased random whole number from 0 to max - 1.
  const limit = Math.floor(0x100000000 / max) * max;
  const bytes = new Uint32Array(1);
  do crypto.getRandomValues(bytes); while (bytes[0] >= limit);
  return bytes[0] % max;
};
const pick = (list) => list[random(list.length)];
const lines = (text) => String(text || '').split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);
const midnight = (date = new Date()) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysBetween = (from, to) => Math.round((midnight(to) - midnight(from)) / 86400000);
const parseDay = (text) => {
  const date = new Date(`${text}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

function timeText(date, zone, home) {
  const options = { hour: '2-digit', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) };
  if (home?.clockSeconds) options.second = '2-digit';
  if (home?.clockHours === '12-hour') options.hour12 = true;
  if (home?.clockHours === '24-hour') options.hourCycle = 'h23';
  return date.toLocaleTimeString([], options);
}

function dateText(date, style) {
  if (style === 'short') return date.toLocaleDateString([], { day: 'numeric', month: 'numeric', year: 'numeric' });
  if (style === 'medium') return date.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}

function greetingText(name = '') {
  const hour = new Date().getHours();
  const hello = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return name ? `${hello}, ${name}` : hello;
}

// A small parser, so nothing typed into the calculator is ever run as code.
function calculate(expression) {
  const tokens = expression.match(/\d*\.?\d+|[-+*/()]/g) || [];
  if (tokens.join('') !== expression) return NaN;
  let i = 0;
  const factor = () => {
    const t = tokens[i++];
    if (t === '-') return -factor();
    if (t === '+') return factor();
    if (t === '(') { const v = sum(); return tokens[i++] === ')' ? v : NaN; }
    return t === undefined ? NaN : Number(t);
  };
  const product = () => {
    let v = factor();
    while (tokens[i] === '*' || tokens[i] === '/') v = tokens[i++] === '*' ? v * factor() : v / factor();
    return v;
  };
  const sum = () => {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product();
    return v;
  };
  const result = sum();
  return i === tokens.length ? result : NaN;
}

// ---- Data ----
// Units in each group, as a factor of the first one. Temperature is worked out separately.
const UNITS = {
  Length: { metre: 1, kilometre: 1000, centimetre: 0.01, millimetre: 0.001, mile: 1609.344, yard: 0.9144, foot: 0.3048, inch: 0.0254 },
  Weight: { kilogram: 1, gram: 0.001, tonne: 1000, pound: 0.45359237, ounce: 0.028349523125, stone: 6.35029318 },
  Volume: { litre: 1, millilitre: 0.001, 'US gallon': 3.785411784, 'UK gallon': 4.54609, 'US cup': 0.2365882365, 'UK pint': 0.56826125, tablespoon: 0.015, teaspoon: 0.005 },
  Speed: { 'km/h': 1, mph: 1.609344, 'm/s': 3.6, knot: 1.852 },
  Area: { 'square metre': 1, 'square foot': 0.09290304, acre: 4046.8564224, hectare: 10000, 'square kilometre': 1000000 },
  Data: { MB: 1, KB: 0.001, GB: 1000, TB: 1000000, MiB: 1.048576, GiB: 1073.741824 },
  Time: { minute: 1, second: 1 / 60, hour: 60, day: 1440, week: 10080 },
  Energy: { kilojoule: 1, kilocalorie: 4.184, 'watt hour': 3.6, 'kilowatt hour': 3600 },
  Pressure: { bar: 1, psi: 0.0689475729, atmosphere: 1.01325, kilopascal: 0.01 },
  Temperature: { Celsius: 1, Fahrenheit: 1, Kelvin: 1 },
};
function convert(group, value, from, to) {
  if (group !== 'Temperature') return (value * UNITS[group][from]) / UNITS[group][to];
  const celsius = from === 'Fahrenheit' ? (value - 32) / 1.8 : from === 'Kelvin' ? value - 273.15 : value;
  return to === 'Fahrenheit' ? celsius * 1.8 + 32 : to === 'Kelvin' ? celsius + 273.15 : celsius;
}

const SAYINGS = {
  Motivation: ['Start small, then keep going.', 'Done today beats perfect someday.', 'One clear step is enough for now.', 'Effort adds up quietly.', 'You have handled hard things before.', 'Begin before you feel ready.', 'Progress rarely looks dramatic up close.', 'Finish one thing, then choose the next.'],
  Calm: ['Breathe out slowly. The rest can wait a moment.', 'Not everything is urgent.', 'Rest is part of the work.', 'Let your shoulders drop.', 'You can only do this minute once, so go gently.', 'Quiet is allowed.', 'It is fine to move at your own pace.', 'Notice three things you can see.'],
  Focus: ['Close what you are not using.', 'What matters most right now?', 'Single-task for the next twenty minutes.', 'Write the next action down.', 'A short plan saves a long detour.', 'Hard part first.', 'Silence one notification.', 'Decide what you will not do today.'],
  Kindness: ['Send the thank-you message.', 'Assume good intent where you can.', 'Speak to yourself as you would to a friend.', 'Hold the door, in whatever form.', 'Listen a little longer.', 'Credit someone out loud.', 'Check in on a friend today.', 'Small kindnesses travel.'],
  'Journal prompts': ['What went well today?', 'What are you looking forward to?', 'What did you learn this week?', 'What would make tomorrow easier?', 'Who helped you recently?', 'What can you let go of?', 'When did you last lose track of time?', 'What are you proud of this month?'],
  'Break ideas': ['Stand up and stretch.', 'Refill your water.', 'Look at something far away for twenty seconds.', 'Walk to a window.', 'Roll your shoulders ten times.', 'Tidy one small thing.', 'Take five slow breaths.', 'Step outside for two minutes.'],
};

const BREATHING = {
  'Box (4-4-4-4)': [['Breathe in', 4], ['Hold', 4], ['Breathe out', 4], ['Hold', 4]],
  'Relaxing (4-7-8)': [['Breathe in', 4], ['Hold', 7], ['Breathe out', 8]],
  'Even (5-5)': [['Breathe in', 5], ['Breathe out', 5]],
  'Slow out (4-6)': [['Breathe in', 4], ['Breathe out', 6]],
  'Quick reset (3-3-6)': [['Breathe in', 3], ['Hold', 3], ['Breathe out', 6]],
};

// ---- Sound, made in the browser ----
let audio = null;
const sound = () => (audio ||= new AudioContext());
function beep(frequency = 880, seconds = 0.12) {
  const context = sound();
  const tone = context.createOscillator();
  const volume = context.createGain();
  tone.frequency.value = frequency;
  volume.gain.setValueAtTime(0.15, context.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, context.currentTime + seconds);
  tone.connect(volume).connect(context.destination);
  tone.start();
  tone.stop(context.currentTime + seconds);
}
function noiseSource(colour) {
  const context = sound();
  const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
  const samples = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < samples.length; i++) {
    const white = Math.random() * 2 - 1;
    if (colour === 'white') samples[i] = white * 0.25;
    else {
      last = (last + 0.02 * white) / 1.02;
      samples[i] = colour === 'brown' ? last * 3.5 : last * 1.75 + white * 0.08;
    }
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(context.destination);
  return source;
}

// A start / stop / reset countdown used by the timer widgets.
function countdownClock(item, onEnd) {
  const timer = stateOf(item, () => ({ left: 0, end: 0 }));
  const remaining = () => (timer.end ? Math.max(0, Math.ceil((timer.end - Date.now()) / 1000)) : timer.left);
  return {
    timer,
    remaining,
    set(seconds) { timer.left = seconds; timer.end = 0; },
    add(seconds) { if (timer.end) timer.end += seconds * 1000; else timer.left += seconds; },
    toggle() {
      if (timer.end) { timer.left = remaining(); timer.end = 0; } else if (timer.left) timer.end = Date.now() + timer.left * 1000;
    },
    check() {
      if (timer.end && remaining() === 0) { timer.end = 0; timer.left = 0; onEnd(); }
    },
  };
}

const setting = (key, label, def = '', options = null, type = 'text') => ({ key, label, def, options, type: options ? 'select' : type });

// ---- Widget kinds: name, emoji, category, size, the settings it has, and how to draw it ----
const KINDS = {
  clock: { label: 'Clock', emoji: '🕒', category: 'Time', size: 'm', draw(box) {
    centred(box);
    const time = big(box);
    const date = sub(box);
    tickers.push(() => {
      const { home } = getData();
      time.textContent = timeText(new Date(), '', home);
      date.textContent = dateText(new Date(), home.dateStyle);
    });
  } },
  analogclock: { label: 'Analogue clock', emoji: '🕰️', category: 'Time', size: 's',
    fields: [setting('zone', 'Time zone (blank for yours)'), setting('face', 'Face', 'ticks', ['ticks', 'numbers', 'plain'])], draw(box, item) {
      centred(box);
      const face = el('div', { className: `analog face-${option(item, 'face', 'ticks')}` });
      if (option(item, 'face', 'ticks') !== 'plain') {
        for (let i = 1; i <= 12; i++) {
          const mark = el('span', { className: 'mark', textContent: option(item, 'face', 'ticks') === 'numbers' ? i : '' });
          mark.style.setProperty('--turn', `${i * 30}deg`);
          face.append(mark);
        }
      }
      const hands = ['hour', 'minute', 'second'].map((name) => face.appendChild(el('i', { className: `hand ${name}` })));
      box.append(face);
      if (item.data?.zone) sub(box, item.data.zone.split('/').pop().replace(/_/g, ' '));
      tickers.push(() => {
        let parts;
        try {
          parts = new Date().toLocaleTimeString('en-GB', { hourCycle: 'h23', ...(item.data?.zone ? { timeZone: item.data.zone } : {}) }).split(':').map(Number);
        } catch { return; }
        const [h, m, s] = parts;
        [(h % 12) * 30 + m / 2, m * 6 + s / 10, s * 6].forEach((deg, i) => { hands[i].style.transform = `rotate(${deg}deg)`; });
      });
    } },
  zoneclock: { label: 'City clock', emoji: '🌍', category: 'World clocks', size: 's',
    fields: [setting('zone', 'Time zone, such as Europe/Paris', 'Europe/London')], draw(box, item) {
      centred(box);
      const zone = option(item, 'zone', 'Europe/London');
      title(box, zone.split('/').pop().replace(/_/g, ' '));
      const time = big(box);
      const day = sub(box);
      tickers.push(() => {
        try {
          time.textContent = timeText(new Date(), zone, getData().home);
          day.textContent = new Date().toLocaleDateString([], { weekday: 'long', timeZone: zone });
        } catch { time.textContent = '?'; day.textContent = 'Unknown time zone'; }
      });
    } },
  worldclock: { label: 'World clock list', emoji: '🗺️', category: 'Time', size: 's',
    fields: [setting('zones', 'Time zones, separated by commas', 'America/New_York, Europe/London, Asia/Tokyo')], draw(box, item) {
      const zones = String(option(item, 'zones', 'America/New_York, Europe/London, Asia/Tokyo')).split(',').map((z) => z.trim()).filter(Boolean).slice(0, 8);
      title(box, 'World clock');
      const list = box.appendChild(el('div', { className: 'zones' }));
      for (const zone of zones) {
        const value = el('span');
        list.append(el('div', { className: 'zone' }, el('span', { textContent: zone.split('/').pop().replace(/_/g, ' ') }), value));
        tickers.push(() => {
          try { value.textContent = timeText(new Date(), zone, getData().home); } catch { value.textContent = '?'; }
        });
      }
    } },
  binaryclock: { label: 'Binary clock', emoji: '🔢', category: 'Time', size: 's', draw(box) {
    centred(box);
    const grid = box.appendChild(el('div', { className: 'binary' }));
    const columns = Array.from({ length: 6 }, () => {
      const column = grid.appendChild(el('div'));
      return [8, 4, 2, 1].map(() => column.appendChild(el('i')));
    });
    tickers.push(() => {
      const now = new Date();
      [...`${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`].forEach((digit, c) => {
        columns[c].forEach((dot, i) => dot.classList.toggle('on', !!(Number(digit) & [8, 4, 2, 1][i])));
      });
    });
  } },
  wordclock: { label: 'Word clock', emoji: '🔤', category: 'Time', size: 's', draw(box) {
    centred(box);
    const text = box.appendChild(el('div', { className: 'words' }));
    const names = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
    const parts = ["o'clock", 'five past', 'ten past', 'quarter past', 'twenty past', 'twenty-five past', 'half past',
      'twenty-five to', 'twenty to', 'quarter to', 'ten to', 'five to'];
    tickers.push(() => {
      const now = new Date();
      const step = Math.round(now.getMinutes() / 5);
      const hour = names[(now.getHours() + (step > 6 ? 1 : 0)) % 12];
      const slot = step % 12;
      text.textContent = slot === 0 ? `It is ${hour} o'clock` : `It is ${parts[slot]} ${hour}`;
    });
  } },
  datecard: { label: 'Date card', emoji: '📆', category: 'Time', size: 's', draw(box) {
    centred(box);
    const month = box.appendChild(el('h3'));
    const day = big(box);
    const week = sub(box);
    tickers.push(() => {
      const now = new Date();
      month.textContent = now.toLocaleDateString([], { month: 'long' });
      day.textContent = now.getDate();
      week.textContent = now.toLocaleDateString([], { weekday: 'long' });
    });
  } },
  weeknumber: { label: 'Week number', emoji: '🗓️', category: 'Time', size: 's', draw(box) {
    centred(box);
    title(box, 'Week');
    const value = big(box);
    const note = sub(box);
    tickers.push(() => {
      const now = midnight();
      const thursday = new Date(now);
      thursday.setDate(now.getDate() + 3 - ((now.getDay() + 6) % 7));
      const first = new Date(thursday.getFullYear(), 0, 4);
      value.textContent = 1 + Math.round(((thursday - first) / 86400000 - 3 + ((first.getDay() + 6) % 7)) / 7);
      note.textContent = `Day ${daysBetween(new Date(now.getFullYear(), 0, 0), now)} of the year`;
    });
  } },
  calendar: { label: 'Calendar', emoji: '📅', category: 'Time', size: 's',
    fields: [setting('start', 'Week starts on', 'Monday', ['Monday', 'Sunday'])], draw(box, item) {
      const now = new Date();
      const sunday = option(item, 'start', 'Monday') === 'Sunday';
      let offset = 0;
      const heading = box.appendChild(el('div', { className: 'calendar-head' }));
      const grid = box.appendChild(el('div', { className: 'calendar' }));
      const paint = () => {
        const month = new Date(now.getFullYear(), now.getMonth() + offset, 1);
        heading.replaceChildren(button('‹', () => { offset--; paint(); }),
          el('h3', { textContent: month.toLocaleDateString([], { month: 'long', year: 'numeric' }) }),
          button('›', () => { offset++; paint(); }));
        const letters = sunday ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
        const cells = letters.map((d) => el('span', { className: 'head', textContent: d }));
        for (let i = 0; i < (month.getDay() + (sunday ? 0 : 6)) % 7; i++) cells.push(el('span'));
        const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        for (let d = 1; d <= days; d++) cells.push(el('span', { textContent: d, className: !offset && d === now.getDate() ? 'today' : '' }));
        grid.replaceChildren(...cells);
      };
      paint();
    } },
  countdown: { label: 'Countdown', emoji: '🎉', category: 'Countdowns', size: 's',
    fields: [setting('title', 'Title'), setting('date', 'Date', '', null, 'date')], draw(box, item) {
      centred(box);
      title(box, option(item, 'title', 'Countdown'));
      const value = big(box);
      const note = sub(box);
      tickers.push(() => {
        const target = parseDay(item.data?.date);
        if (!target) { value.textContent = '—'; note.textContent = 'Press ✎ in edit mode to choose a date'; return; }
        const days = daysBetween(new Date(), target);
        value.textContent = Math.abs(days);
        note.textContent = days === 0 ? 'That is today!' : days > 0 ? 'days to go' : 'days ago';
      });
    } },
  yearly: { label: 'Yearly countdown', emoji: '🎈', category: 'Countdowns', size: 's',
    fields: [setting('title', 'Occasion', 'Birthday'), setting('day', 'Month and day, as MM-DD', '01-01'), setting('icon', 'Emoji', '🎂')], draw(box, item) {
      centred(box);
      title(box, `${option(item, 'icon', '🎂')} ${option(item, 'title', 'Birthday')}`);
      const value = big(box);
      const note = sub(box);
      tickers.push(() => {
        const match = String(option(item, 'day', '01-01')).match(/^(\d{1,2})-(\d{1,2})$/);
        if (!match) { value.textContent = '—'; note.textContent = 'Write the day as MM-DD'; return; }
        const now = midnight();
        let next = new Date(now.getFullYear(), match[1] - 1, Number(match[2]));
        if (next < now) next = new Date(now.getFullYear() + 1, match[1] - 1, Number(match[2]));
        const days = daysBetween(now, next);
        value.textContent = days;
        note.textContent = days === 0 ? 'It is today!' : days === 1 ? 'day to go' : 'days to go';
      });
    } },
  since: { label: 'Days since', emoji: '📈', category: 'Countdowns', size: 's',
    fields: [setting('title', 'What you are counting', 'Days since'), setting('date', 'Start date', '', null, 'date')], draw(box, item) {
      centred(box);
      title(box, option(item, 'title', 'Days since'));
      const value = big(box);
      const note = sub(box);
      row(box, button('Start today', () => {
        const now = new Date();
        keep(item, { date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` });
        tickers.forEach((fn) => fn());
      }));
      tickers.push(() => {
        const start = parseDay(item.data?.date);
        value.textContent = start ? Math.max(0, daysBetween(start, new Date())) : '—';
        note.textContent = start ? 'days' : 'Not started';
      });
    } },
  age: { label: 'Age', emoji: '🎂', category: 'Countdowns', size: 's', fields: [setting('date', 'Date of birth', '', null, 'date')], draw(box, item) {
    centred(box);
    title(box, 'Age');
    const value = big(box);
    const note = sub(box);
    tickers.push(() => {
      const born = parseDay(item.data?.date);
      if (!born) { value.textContent = '—'; note.textContent = 'Press ✎ to enter a date'; return; }
      value.textContent = ((Date.now() - born) / 31556952000).toFixed(6);
      note.textContent = 'years';
    });
  } },
  weekend: { label: 'Until the weekend', emoji: '🏖️', category: 'Countdowns', size: 's',
    fields: [setting('hour', 'Weekend starts on Friday at (hour)', 17, null, 'number')], draw(box, item) {
      centred(box);
      title(box, 'Weekend');
      const value = big(box);
      const note = sub(box);
      tickers.push(() => {
        const now = new Date();
        const start = midnight(now);
        start.setDate(start.getDate() + ((5 - now.getDay() + 7) % 7));
        start.setHours(num(item, 'hour', 17));
        const day = now.getDay();
        if (day === 6 || day === 0 || (day === 5 && now >= start)) { value.textContent = '🎉'; note.textContent = 'It is the weekend'; return; }
        const left = (start - now) / 1000;
        value.textContent = left > 86400 ? `${Math.floor(left / 86400)}d ${Math.floor(left / 3600) % 24}h` : clockText(left);
        note.textContent = 'to go';
      });
    } },
  workday: { label: 'Workday progress', emoji: '💼', category: 'Progress', size: 's',
    fields: [setting('start', 'Start hour', 9, null, 'number'), setting('end', 'End hour', 17, null, 'number')], draw(box, item) {
      centred(box);
      title(box, 'Workday');
      const value = big(box);
      const bar = box.appendChild(el('progress', { max: 100 }));
      tickers.push(() => {
        const now = new Date();
        const hours = now.getHours() + now.getMinutes() / 60;
        const from = num(item, 'start', 9);
        const share = Math.min(100, Math.max(0, ((hours - from) / Math.max(0.1, num(item, 'end', 17) - from)) * 100));
        value.textContent = `${Math.floor(share)}%`;
        bar.value = share;
      });
    } },
  progress: { label: 'Time progress', emoji: '⏳', category: 'Progress', size: 's',
    fields: [setting('period', 'Of the', 'year', ['hour', 'day', 'week', 'month', 'quarter', 'year', 'decade', 'century']),
      setting('shape', 'Shown as', 'bar', ['bar', 'ring', 'dots'])], draw(box, item) {
      centred(box);
      const period = option(item, 'period', 'year');
      const shape = option(item, 'shape', 'bar');
      title(box, `This ${period}`);
      const value = big(box);
      const visual = box.appendChild(shape === 'bar' ? el('progress', { max: 100 }) : el('div', { className: shape }));
      if (shape === 'dots') visual.append(...Array.from({ length: 50 }, () => el('i')));
      tickers.push(() => {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth();
        const today = midnight(now);
        const monday = new Date(y, m, today.getDate() - ((now.getDay() + 6) % 7));
        const ranges = {
          hour: () => [new Date(y, m, now.getDate(), now.getHours()), 3600000],
          day: () => [today, 86400000],
          week: () => [monday, 7 * 86400000],
          month: () => [new Date(y, m, 1), new Date(y, m + 1, 1) - new Date(y, m, 1)],
          quarter: () => [new Date(y, m - (m % 3), 1), new Date(y, m - (m % 3) + 3, 1) - new Date(y, m - (m % 3), 1)],
          year: () => [new Date(y, 0, 1), new Date(y + 1, 0, 1) - new Date(y, 0, 1)],
          decade: () => [new Date(y - (y % 10), 0, 1), new Date(y - (y % 10) + 10, 0, 1) - new Date(y - (y % 10), 0, 1)],
          century: () => [new Date(y - (y % 100), 0, 1), new Date(y - (y % 100) + 100, 0, 1) - new Date(y - (y % 100), 0, 1)],
        };
        const [from, length] = (ranges[period] || ranges.year)();
        const share = Math.min(100, ((now - from) / length) * 100);
        value.textContent = `${share.toFixed(period === 'century' || period === 'decade' ? 2 : 1)}%`;
        if (shape === 'bar') visual.value = share;
        else if (shape === 'ring') visual.style.setProperty('--share', `${share}%`);
        else [...visual.children].forEach((dot, i) => dot.classList.toggle('on', i < share / 2));
      });
    } },
  moon: { label: 'Moon phase', emoji: '🌙', category: 'Time', size: 's', draw(box) {
    centred(box);
    const picture = big(box);
    const name = sub(box);
    tickers.push(() => {
      // An estimate from a known new moon; it can be a few hours out.
      const age = (((Date.now() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000) % 29.530588853 + 29.530588853) % 29.530588853;
      const index = Math.floor(((age / 29.530588853) * 8) + 0.5) % 8;
      picture.textContent = ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'][index];
      name.textContent = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'][index];
    });
  } },

  greeting: { label: 'Greeting', emoji: '👋', category: 'Text and style', size: 'm', fields: [setting('message', 'Message', 'Have a good one.')], draw(box, item) {
    centred(box);
    const hello = big(box);
    sub(box, option(item, 'message', 'Have a good one.'));
    tickers.push(() => { hello.textContent = greetingText(getData().home.greetingName); });
  } },
  heading: { label: 'Heading', emoji: '🔠', category: 'Text and style', size: 'm',
    fields: [setting('text', 'Text', 'My heading'), setting('small', 'Smaller line under it')], draw(box, item) {
      centred(box);
      big(box, option(item, 'text', 'My heading'));
      if (item.data?.small) sub(box, item.data.small);
    } },
  label: { label: 'Text label', emoji: '🏷️', category: 'Text and style', size: 's', fields: [setting('text', 'Text', 'Write anything')], draw(box, item) {
    centred(box);
    box.append(el('div', { className: 'words', textContent: option(item, 'text', 'Write anything') }));
  } },
  sticker: { label: 'Sticker', emoji: '⭐', category: 'Stickers', size: 's', fields: [setting('emoji', 'Emoji or symbol', '⭐'), setting('caption', 'Caption')], draw(box, item) {
    centred(box);
    box.append(el('div', { className: 'sticker', textContent: option(item, 'emoji', '⭐') }));
    if (item.data?.caption) sub(box, item.data.caption);
  } },
  divider: { label: 'Divider', emoji: '➖', category: 'Text and style', size: 'm',
    fields: [setting('line', 'Line', 'solid', ['solid', 'dashed', 'dotted', 'double', 'none'])], draw(box, item) {
      centred(box);
      const line = box.appendChild(el('hr'));
      line.style.borderTopStyle = option(item, 'line', 'solid');
    } },
  quote: { label: 'Daily line', emoji: '💬', category: 'Text and style', size: 'm',
    fields: [setting('set', 'Kind', 'Motivation', Object.keys(SAYINGS))], draw(box, item) {
      centred(box);
      const set = SAYINGS[option(item, 'set', 'Motivation')] || SAYINGS.Motivation;
      title(box, option(item, 'set', 'Motivation'));
      let index = daysBetween(new Date(2026, 0, 1), new Date()) % set.length;
      const text = box.appendChild(el('div', { className: 'words' }));
      const paint = () => { text.textContent = set[(index + set.length) % set.length]; };
      row(box, button('Another', () => { index++; paint(); }));
      paint();
    } },

  search: { label: 'Search box', emoji: '🔎', category: 'Web', size: 'm', draw(box) {
    centred(box);
    title(box, 'Search');
    const input = box.appendChild(el('input', { placeholder: `Search with ${getData().search.engine}` }));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') karrotPage.search(input.value); });
  } },
  sitesearch: { label: 'Site search', emoji: '🔍', category: 'Site search', size: 'm',
    fields: [setting('name', 'Site name', 'Wikipedia'), setting('address', 'Search address, with %s for your words', 'https://en.wikipedia.org/w/index.php?search=%s')], draw(box, item) {
      centred(box);
      const name = option(item, 'name', 'Wikipedia');
      title(box, name);
      const input = box.appendChild(el('input', { placeholder: `Search ${name}` }));
      input.addEventListener('keydown', (e) => {
        const address = String(option(item, 'address', 'https://en.wikipedia.org/w/index.php?search=%s'));
        if (e.key !== 'Enter' || !input.value.trim() || !/^https:\/\//.test(address)) return;
        karrotPage.search(address.replace('%s', () => encodeURIComponent(input.value.trim())));
      });
    } },
  links: { label: 'Link list', emoji: '🔗', category: 'Web', size: 's',
    fields: [setting('title', 'Title', 'Links'), setting('list', 'One per line or separated by ;  Name | address', 'Wikipedia | https://www.wikipedia.org/', null, 'area')], draw(box, item) {
      title(box, option(item, 'title', 'Links'));
      const list = box.appendChild(el('div', { className: 'link-list' }));
      for (const line of lines(option(item, 'list', 'Wikipedia | https://www.wikipedia.org/')).slice(0, 20)) {
        const [name, address = name] = line.split('|').map((x) => x.trim());
        const href = /^https?:\/\//i.test(address) ? address : `https://${address}`;
        list.append(el('a', { href, textContent: name, title: href }));
      }
    } },
  bookmarks: { label: 'My bookmarks', emoji: '🔖', category: 'Web', size: 'l', fields: [setting('filter', 'Only those containing')], draw(box, item) {
    title(box, 'Bookmarks');
    const list = box.appendChild(el('div', { className: 'link-list' }));
    const wanted = String(item.data?.filter || '').toLowerCase();
    const found = (getData().bookmarks || []).filter((b) => !wanted || `${b.title} ${b.url}`.toLowerCase().includes(wanted));
    list.append(...found.slice(0, 40).map((b) => el('a', { href: b.url, textContent: b.title, title: b.url })));
    if (!found.length) sub(box, 'Press Ctrl+B on a page to add one.');
  } },
  shield: { label: 'Blocked count', emoji: '🛡️', category: 'Web', size: 's', draw(box) {
    centred(box);
    title(box, '🛡️ Shields');
    const value = big(box);
    sub(box, 'ads and trackers blocked this session');
    tickers.push(() => { value.textContent = getData().blockedTotal; });
  } },
  connection: { label: 'Connection', emoji: '🌐', category: 'Web', size: 's', draw(box) {
    centred(box);
    title(box, '🌐 Connection');
    const value = big(box);
    const note = sub(box);
    tickers.push(() => {
      const data = getData();
      value.textContent = { direct: 'Direct', vpn: 'VPN', tor: 'Tor' }[data.mode];
      note.textContent = data.mode === 'direct' ? 'Websites can see your IP address' : data.connection.message;
    });
  } },

  notes: { label: 'Notes', emoji: '📝', category: 'Productivity', size: 's', fields: [setting('title', 'Title', 'Notes')], draw(box, item) {
    const area = el('textarea', { placeholder: 'Write a note…', value: String(item.data?.text || ''), maxLength: 5000 });
    let delay;
    const store = () => { clearTimeout(delay); keep(item, { text: area.value }); };
    area.addEventListener('input', () => { clearTimeout(delay); delay = setTimeout(store, 500); });
    area.addEventListener('change', store);
    title(box, option(item, 'title', 'Notes'));
    box.append(area);
  } },
  todo: { label: 'To-do list', emoji: '✅', category: 'Productivity', size: 's', fields: [setting('title', 'Title', 'To-do')], draw(box, item) {
    const list = el('div', { className: 'todos' });
    const todos = () => (Array.isArray(item.data?.todos) ? item.data.todos : []);
    const update = (next) => { keep(item, { todos: next.slice(0, 60) }); paint(); };
    const paint = () => list.replaceChildren(...todos().map((todo, index) => {
      const check = el('input', { type: 'checkbox', checked: !!todo.done });
      check.addEventListener('change', () => update(todos().map((t, i) => (i === index ? { ...t, done: check.checked } : t))));
      return el('div', { className: `todo${todo.done ? ' done' : ''}` }, check, el('span', { textContent: todo.text, title: todo.text }),
        button('×', () => update(todos().filter((_t, i) => i !== index))));
    }));
    const input = el('input', { placeholder: 'Add a task', maxLength: 200 });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !input.value.trim()) return;
      update([...todos(), { text: input.value.trim(), done: false }]);
      input.value = '';
    });
    paint();
    title(box, option(item, 'title', 'To-do'));
    box.append(list, input);
  } },
  habit: { label: 'Habit tracker', emoji: '🔥', category: 'Habits and counters', size: 's', fields: [setting('title', 'Habit', 'Daily habit'), setting('icon', 'Emoji', '🔥')], draw(box, item) {
    centred(box);
    title(box, `${option(item, 'icon', '🔥')} ${option(item, 'title', 'Daily habit')}`);
    const streak = big(box);
    const week = box.appendChild(el('div', { className: 'week' }));
    const key = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const paint = () => {
      const done = new Set(Array.isArray(item.data?.done) ? item.data.done : []);
      const day = (back) => { const d = midnight(); d.setDate(d.getDate() - back); return d; };
      let count = 0;
      for (let back = done.has(key(day(0))) ? 0 : 1; done.has(key(day(back))); back++) count++;
      streak.textContent = count;
      week.replaceChildren(...[6, 5, 4, 3, 2, 1, 0].map((back) => {
        const date = day(back);
        const node = button(date.toLocaleDateString([], { weekday: 'narrow' }), () => {
          if (done.has(key(date))) done.delete(key(date)); else done.add(key(date));
          keep(item, { done: [...done].sort().slice(-400) });
          paint();
        }, done.has(key(date)) ? 'on' : '');
        node.title = date.toDateString();
        return node;
      }));
    };
    paint();
  } },
  counter: { label: 'Counter', emoji: '➕', category: 'Habits and counters', size: 's',
    fields: [setting('title', 'What you are counting', 'Count'), setting('step', 'Step', 1, null, 'number'), setting('daily', 'Reset each day', 'no', ['no', 'yes'])], draw(box, item) {
      centred(box);
      title(box, option(item, 'title', 'Count'));
      const value = big(box);
      const today = new Date().toDateString();
      if (option(item, 'daily', 'no') === 'yes' && item.data?.day !== today) item.data = { ...item.data, count: 0, day: today };
      const paint = () => { value.textContent = num(item, 'count', 0); };
      const change = (by) => { keep(item, { count: by === null ? 0 : num(item, 'count', 0) + by, day: today }); paint(); };
      row(box, button('−', () => change(-num(item, 'step', 1))), button('+', () => change(num(item, 'step', 1))), button('Reset', () => change(null)));
      paint();
    } },
  goal: { label: 'Goal', emoji: '🎯', category: 'Habits and counters', size: 's',
    fields: [setting('title', 'Goal', 'My goal'), setting('target', 'Target', 10, null, 'number'), setting('unit', 'Unit', 'times'), setting('step', 'Add this much each press', 1, null, 'number')], draw(box, item) {
      centred(box);
      title(box, option(item, 'title', 'My goal'));
      const value = big(box);
      const bar = box.appendChild(el('progress'));
      const paint = () => {
        const target = Math.max(1, num(item, 'target', 10));
        const count = num(item, 'count', 0);
        value.textContent = `${count} / ${target}`;
        bar.max = target;
        bar.value = Math.min(count, target);
        box.classList.toggle('reached', count >= target);
      };
      const change = (by) => { keep(item, { count: by === null ? 0 : Math.max(0, num(item, 'count', 0) + by) }); paint(); };
      sub(box, option(item, 'unit', 'times'));
      row(box, button('+', () => change(num(item, 'step', 1))), button('−', () => change(-num(item, 'step', 1))), button('Reset', () => change(null)));
      paint();
    } },

  timer: { label: 'Timer', emoji: '⏱️', category: 'Timers', size: 's', fields: [setting('title', 'Title'), setting('minutes', 'Preset minutes (0 for none)', 0, null, 'number')], draw(box, item) {
    centred(box);
    if (item.data?.title) title(box, item.data.title);
    const clock = countdownClock(item, () => { say('⏱️ Time is up'); beep(880, 0.6); });
    if (!clock.timer.left && !clock.timer.end) clock.set(num(item, 'minutes', 0) * 60);
    const value = big(box);
    const paint = () => { clock.check(); value.textContent = clockText(clock.remaining()); };
    const press = (fn) => () => { fn(); paint(); };
    row(box, button('+1m', press(() => clock.add(60))), button('+5m', press(() => clock.add(300))));
    row(box, button('▶ / ❚❚', press(() => clock.toggle())), button('Reset', press(() => clock.set(num(item, 'minutes', 0) * 60))));
    tickers.push(paint);
  } },
  pomodoro: { label: 'Pomodoro', emoji: '🍅', category: 'Timers', size: 's',
    fields: [setting('work', 'Work minutes', 25, null, 'number'), setting('rest', 'Break minutes', 5, null, 'number')], draw(box, item) {
      centred(box);
      const heading = box.appendChild(el('h3'));
      const value = big(box);
      const clock = countdownClock(item, () => {
        clock.timer.resting = !clock.timer.resting;
        clock.set(num(item, clock.timer.resting ? 'rest' : 'work', clock.timer.resting ? 5 : 25) * 60);
        say(clock.timer.resting ? '🍅 Time for a break' : '🍅 Back to work');
        beep(660, 0.7);
      });
      if (!clock.timer.left && !clock.timer.end) clock.set(num(item, 'work', 25) * 60);
      const paint = () => { clock.check(); heading.textContent = clock.timer.resting ? 'Break' : 'Focus'; value.textContent = clockText(clock.remaining()); };
      row(box, button('Start / pause', () => { clock.toggle(); paint(); }),
        button('Reset', () => { clock.timer.resting = false; clock.set(num(item, 'work', 25) * 60); paint(); }));
      tickers.push(paint);
    } },
  stopwatch: { label: 'Stopwatch', emoji: '⏲️', category: 'Timers', size: 's', draw(box, item) {
    centred(box);
    const watch = stateOf(item, () => ({ since: 0, total: 0, laps: [] }));
    const value = big(box);
    const laps = sub(box);
    const paint = () => {
      const ms = watch.total + (watch.since ? Date.now() - watch.since : 0);
      value.textContent = `${clockText(Math.floor(ms / 1000))}.${Math.floor((ms % 1000) / 100)}`;
      laps.textContent = watch.laps.slice(-3).join('  ·  ');
    };
    let frame = null;
    const run = () => {
      clearInterval(frame);
      if (watch.since) frame = setInterval(() => { if (!value.isConnected) clearInterval(frame); else paint(); }, 100);
    };
    row(box, button('▶ / ❚❚', () => {
      if (watch.since) { watch.total += Date.now() - watch.since; watch.since = 0; } else watch.since = Date.now();
      run(); paint();
    }), button('Lap', () => { paint(); watch.laps.push(value.textContent); paint(); }),
    button('Reset', () => { watch.since = 0; watch.total = 0; watch.laps = []; run(); paint(); }));
    paint();
    setTimeout(run, 0);
  } },
  breathe: { label: 'Breathing', emoji: '🫧', category: 'Calm', size: 's',
    fields: [setting('pattern', 'Pattern', 'Box (4-4-4-4)', Object.keys(BREATHING))], draw(box, item) {
      centred(box);
      const steps = BREATHING[option(item, 'pattern', 'Box (4-4-4-4)')] || BREATHING['Box (4-4-4-4)'];
      const breath = stateOf(item, () => ({ started: 0 }));
      const orb = box.appendChild(el('div', { className: 'orb' }));
      const text = sub(box);
      const paint = () => {
        if (!breath.started) { text.textContent = option(item, 'pattern', 'Box (4-4-4-4)'); return; }
        let t = Math.floor((Date.now() - breath.started) / 1000) % steps.reduce((n, s) => n + s[1], 0);
        let i = 0;
        while (t >= steps[i][1]) { t -= steps[i][1]; i++; }
        text.textContent = `${steps[i][0]} ${steps[i][1] - t}`;
        orb.style.transitionDuration = `${steps[i][1]}s`;
        if (steps[i][0] !== 'Hold') orb.style.transform = `scale(${steps[i][0] === 'Breathe in' ? 1.5 : 0.8})`;
      };
      row(box, button('Start / stop', () => { breath.started = breath.started ? 0 : Date.now(); orb.style.transform = ''; paint(); }));
      tickers.push(paint);
    } },
  noise: { label: 'Background noise', emoji: '🌧️', category: 'Calm', size: 's', fields: [setting('colour', 'Kind', 'brown', ['white', 'pink', 'brown'])], draw(box, item) {
    centred(box);
    const colour = option(item, 'colour', 'brown');
    title(box, `${colour} noise`);
    const player = stateOf(item, () => ({ source: null }));
    const toggle = button(player.source ? '⏸ Stop' : '▶ Play', () => {
      if (player.source) { player.source.stop(); player.source = null; } else { player.source = noiseSource(colour); player.source.start(); }
      toggle.textContent = player.source ? '⏸ Stop' : '▶ Play';
    });
    row(box, toggle);
  } },
  metronome: { label: 'Metronome', emoji: '🎵', category: 'Calm', size: 's', fields: [setting('bpm', 'Beats a minute', 90, null, 'number')], draw(box, item) {
    centred(box);
    title(box, 'Metronome');
    const value = big(box, Math.min(300, Math.max(20, num(item, 'bpm', 90))));
    sub(box, 'beats a minute');
    const beat = stateOf(item, () => ({ id: null }));
    const toggle = button(beat.id ? '⏸ Stop' : '▶ Start', () => {
      if (beat.id) { clearInterval(beat.id); beat.id = null; } else beat.id = setInterval(() => beep(1000, 0.05), 60000 / Number(value.textContent));
      toggle.textContent = beat.id ? '⏸ Stop' : '▶ Start';
    });
    row(box, toggle);
  } },

  calculator: { label: 'Calculator', emoji: '🧮', category: 'Tools', size: 's', draw(box) {
    let expression = '';
    const screen = el('div', { className: 'screen', textContent: '0' });
    const press = (key) => {
      if (key === 'C') expression = '';
      else if (key === '⌫') expression = expression.slice(0, -1);
      else if (key === '=') {
        const result = calculate(expression);
        expression = Number.isFinite(result) ? String(Math.round(result * 1e10) / 1e10) : '';
        if (!Number.isFinite(result)) { screen.textContent = 'Error'; return; }
      } else if (expression.length < 40) expression += { '×': '*', '÷': '/', '−': '-' }[key] || key;
      screen.textContent = expression || '0';
    };
    box.append(screen, el('div', { className: 'keys' }, ...['C', '(', ')', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '⌫', '=']
      .map((k) => button(k, () => press(k)))));
  } },
  converter: { label: 'Unit converter', emoji: '📐', category: 'Converters', size: 's',
    fields: [setting('group', 'Kind', 'Length', Object.keys(UNITS)), setting('from', 'From (unit name)'), setting('to', 'To (unit name)')], draw(box, item) {
      const group = UNITS[item.data?.group] ? item.data.group : 'Length';
      const names = Object.keys(UNITS[group]);
      const choose = (key, fallback) => {
        const select = el('select', {}, ...names.map((n) => new Option(n, n)));
        select.value = names.includes(item.data?.[key]) ? item.data[key] : fallback;
        select.addEventListener('change', () => { keep(item, { [key]: select.value }); paint(); });
        return select;
      };
      const from = choose('from', names[0]);
      const to = choose('to', names[1]);
      const input = el('input', { type: 'number', value: 1, step: 'any' });
      const result = el('div', { className: 'screen' });
      const paint = () => {
        const value = convert(group, Number(input.value), from.value, to.value);
        result.textContent = Number.isFinite(value) ? Number(value.toPrecision(8)).toLocaleString([], { maximumFractionDigits: 6 }) : '—';
      };
      input.addEventListener('input', paint);
      title(box, group);
      box.append(input, from, to, result);
      paint();
    } },
  tip: { label: 'Tip and split', emoji: '🧾', category: 'Tools', size: 's', fields: [setting('percent', 'Tip %', 15, null, 'number')], draw(box, item) {
    title(box, 'Tip and split');
    const bill = el('input', { type: 'number', placeholder: 'Bill', min: 0, step: 'any' });
    const percent = el('input', { type: 'number', title: 'Tip %', value: num(item, 'percent', 15), min: 0 });
    const people = el('input', { type: 'number', title: 'People', value: 2, min: 1 });
    const result = el('div', { className: 'screen' });
    const paint = () => {
      const total = Number(bill.value) * (1 + Number(percent.value) / 100);
      result.textContent = `${(total / Math.max(1, Number(people.value))).toFixed(2)} each`;
    };
    for (const input of [bill, percent, people]) input.addEventListener('input', paint);
    box.append(bill, el('div', { className: 'pair' }, percent, people), result);
    paint();
  } },
  percent: { label: 'Percentage', emoji: '％', category: 'Tools', size: 's', draw(box) {
    title(box, 'What is X% of Y?');
    const x = el('input', { type: 'number', placeholder: 'X %', step: 'any' });
    const y = el('input', { type: 'number', placeholder: 'Y', step: 'any' });
    const result = el('div', { className: 'screen', textContent: '—' });
    const paint = () => { result.textContent = x.value && y.value ? Number(((x.value * y.value) / 100).toPrecision(10)).toString() : '—'; };
    for (const input of [x, y]) input.addEventListener('input', paint);
    box.append(x, y, result);
  } },
  textcount: { label: 'Word counter', emoji: '🔡', category: 'Tools', size: 's', draw(box) {
    title(box, 'Word counter');
    const area = el('textarea', { placeholder: 'Paste or type text…' });
    const result = el('div', { className: 'sub', textContent: '0 words · 0 characters' });
    area.addEventListener('input', () => {
      result.textContent = `${area.value.trim() ? area.value.trim().split(/\s+/).length : 0} words · ${area.value.length} characters`;
    });
    box.append(area, result);
  } },
  textcase: { label: 'Change letter case', emoji: '🅰️', category: 'Tools', size: 's', draw(box) {
    title(box, 'Letter case');
    const area = el('textarea', { placeholder: 'Type text, then pick a case' });
    box.append(area);
    row(box, button('UPPER', () => { area.value = area.value.toUpperCase(); }), button('lower', () => { area.value = area.value.toLowerCase(); }),
      button('Title', () => { area.value = area.value.toLowerCase().replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase()); }));
  } },
  password: { label: 'Password maker', emoji: '🔑', category: 'Tools', size: 's', fields: [setting('length', 'Length', 20, null, 'number')], draw(box, item) {
    title(box, 'Password maker');
    const output = el('input', { readOnly: true });
    const make = () => {
      const letters = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+?';
      output.value = Array.from({ length: Math.min(64, Math.max(8, num(item, 'length', 20))) }, () => letters[random(letters.length)]).join('');
    };
    box.append(output);
    row(box, button('New', make), button('Copy', () => navigator.clipboard.writeText(output.value).then(() => say('Copied'), () => say('Select it and press Ctrl+C'))));
    make();
  } },
  uuid: { label: 'UUID maker', emoji: '🆔', category: 'Tools', size: 's', draw(box) {
    title(box, 'UUID');
    const output = el('input', { readOnly: true, value: crypto.randomUUID() });
    box.append(output);
    row(box, button('New', () => { output.value = crypto.randomUUID(); }));
  } },
  colour: { label: 'Colour picker', emoji: '🎨', category: 'Tools', size: 's', draw(box) {
    centred(box);
    title(box, 'Colour');
    const input = el('input', { type: 'color', value: '#ff8a1f' });
    const text = el('div', { className: 'screen' });
    const note = el('div', { className: 'sub' });
    const paint = () => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(input.value.slice(i, i + 2), 16));
      text.textContent = input.value.toUpperCase();
      note.textContent = `rgb(${r}, ${g}, ${b})`;
    };
    input.addEventListener('input', paint);
    box.append(input, text, note);
    paint();
  } },
  palette: { label: 'Palette maker', emoji: '🖌️', category: 'Tools', size: 'm', draw(box) {
    title(box, 'Palette');
    const strip = box.appendChild(el('div', { className: 'palette' }));
    const make = () => {
      const hue = random(360);
      strip.replaceChildren(...[0, 28, 160, 190, 320].map((turn, i) => {
        const colour = `hsl(${(hue + turn) % 360} ${55 + random(30)}% ${30 + i * 11}%)`;
        const node = button('', () => { navigator.clipboard.writeText(colour).then(() => say(`Copied ${colour}`), () => say(colour)); });
        node.style.background = colour;
        node.title = colour;
        return node;
      }));
    };
    row(box, button('New palette', make));
    make();
  } },

  dice: { label: 'Dice', emoji: '🎲', category: 'Fun and games', size: 's',
    fields: [setting('sides', 'Sides', 6, null, 'number'), setting('count', 'How many', 1, null, 'number')], draw(box, item) {
      centred(box);
      const sides = Math.min(1000, Math.max(2, num(item, 'sides', 6)));
      const count = Math.min(10, Math.max(1, num(item, 'count', 1)));
      title(box, `${count}d${sides}`);
      const value = big(box, '🎲');
      const note = sub(box);
      row(box, button('Roll', () => {
        const rolls = Array.from({ length: count }, () => random(sides) + 1);
        value.textContent = rolls.reduce((a, b) => a + b, 0);
        note.textContent = count > 1 ? rolls.join(' + ') : '';
      }));
    } },
  coin: { label: 'Coin flip', emoji: '🪙', category: 'Fun and games', size: 's', draw(box) {
    centred(box);
    const value = big(box, '🪙');
    row(box, button('Flip', () => { value.textContent = pick(['Heads', 'Tails']); }));
  } },
  randomnumber: { label: 'Random number', emoji: '🎰', category: 'Fun and games', size: 's',
    fields: [setting('min', 'From', 1, null, 'number'), setting('max', 'To', 100, null, 'number')], draw(box, item) {
      centred(box);
      const low = Math.round(num(item, 'min', 1));
      const high = Math.max(low, Math.round(num(item, 'max', 100)));
      title(box, `${low} to ${high}`);
      const value = big(box, '?');
      row(box, button('Pick', () => { value.textContent = low + random(Math.min(1e9, high - low + 1)); }));
    } },
  chooser: { label: 'Decide for me', emoji: '🤔', category: 'Fun and games', size: 's',
    fields: [setting('title', 'Question', 'Decide for me'), setting('list', 'Choices, one per line or separated by ;', 'Yes; No', null, 'area')], draw(box, item) {
      centred(box);
      title(box, option(item, 'title', 'Decide for me'));
      const choices = lines(option(item, 'list', 'Yes; No'));
      const value = big(box, '?');
      value.classList.add('wrap');
      row(box, button('Choose', () => { value.textContent = choices.length ? pick(choices) : 'Add choices'; }));
    } },
  eightball: { label: 'Magic 8 ball', emoji: '🎱', category: 'Fun and games', size: 's', draw(box) {
    centred(box);
    title(box, 'Ask a question');
    const value = box.appendChild(el('div', { className: 'words', textContent: '🎱' }));
    row(box, button('Shake', () => {
      value.textContent = pick(['Yes', 'No', 'Probably', 'Not likely', 'Ask again later', 'Without a doubt', 'Hard to say', 'Looks good', 'Do not count on it', 'Signs point to yes']);
    }));
  } },
  rps: { label: 'Rock paper scissors', emoji: '✂️', category: 'Fun and games', size: 's', draw(box) {
    centred(box);
    title(box, 'Rock paper scissors');
    const value = big(box, '🤝');
    const note = sub(box, 'Pick one');
    const hands = ['✊', '✋', '✌️'];
    row(box, ...hands.map((hand, mine) => button(hand, () => {
      const theirs = random(3);
      value.textContent = hands[theirs];
      note.textContent = mine === theirs ? 'Draw' : (mine - theirs + 3) % 3 === 1 ? 'You win' : 'You lose';
    })));
  } },
  guess: { label: 'Guess the number', emoji: '❓', category: 'Fun and games', size: 's', draw(box) {
    centred(box);
    title(box, 'Guess 1 to 100');
    let target = random(100) + 1;
    let tries = 0;
    const input = box.appendChild(el('input', { type: 'number', min: 1, max: 100, placeholder: 'Your guess' }));
    const note = sub(box);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !input.value) return;
      tries++;
      const value = Number(input.value);
      if (value === target) { note.textContent = `Got it in ${tries}! New number picked.`; target = random(100) + 1; tries = 0; }
      else note.textContent = value < target ? 'Higher' : 'Lower';
      input.value = '';
    });
  } },
  tictactoe: { label: 'Noughts and crosses', emoji: '⭕', category: 'Fun and games', size: 's', draw(box) {
    centred(box);
    const board = Array(9).fill('');
    const wins = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
    let over = false;
    const note = sub(box, 'You are X');
    const grid = box.appendChild(el('div', { className: 'ttt' }));
    const winner = (mark) => wins.some((line) => line.every((i) => board[i] === mark));
    const cells = board.map((_x, i) => grid.appendChild(button('', () => {
      if (over || board[i]) return;
      board[i] = 'X';
      if (!winner('X') && board.includes('')) {
        const free = board.map((v, n) => (v ? -1 : n)).filter((n) => n >= 0);
        // Win if possible, otherwise block, otherwise take any square.
        const finishing = (mark) => free.find((n) => wins.some((l) => l.includes(n) && l.every((m) => m === n || board[m] === mark)));
        board[finishing('O') ?? finishing('X') ?? (free.includes(4) ? 4 : pick(free))] = 'O';
      }
      board.forEach((v, n) => { cells[n].textContent = v; });
      over = winner('X') || winner('O') || !board.includes('');
      if (over) note.textContent = winner('X') ? 'You win' : winner('O') ? 'Karrot wins' : 'Draw';
    })));
    row(box, button('New game', () => {
      board.fill('');
      over = false;
      note.textContent = 'You are X';
      cells.forEach((cell) => { cell.textContent = ''; });
    }));
  } },
  memory: { label: 'Memory pairs', emoji: '🧠', category: 'Fun and games', size: 'l', draw(box) {
    const note = el('div', { className: 'sub' });
    const grid = el('div', { className: 'memory' });
    const deal = () => {
      const faces = ['🥕', '🌙', '⭐', '🍀', '🔥', '🎵', '🐢', '🍋'];
      const cards = [...faces, ...faces];
      for (let i = cards.length - 1; i > 0; i--) { const j = random(i + 1); [cards[i], cards[j]] = [cards[j], cards[i]]; }
      let open = [];
      let found = 0;
      let moves = 0;
      note.textContent = 'Find the pairs';
      grid.replaceChildren(...cards.map((face) => {
        const node = button('', () => {
          if (open.length === 2 || node.textContent) return;
          node.textContent = face;
          open.push(node);
          if (open.length < 2) return;
          moves++;
          if (open[0].textContent === open[1].textContent) { open = []; found++; note.textContent = found === 8 ? `Done in ${moves} turns` : `${found} of 8`; }
          else setTimeout(() => { for (const card of open) card.textContent = ''; open = []; }, 800);
        });
        return node;
      }));
    };
    title(box, 'Memory');
    box.append(grid, note);
    row(box, button('Deal again', deal));
    deal();
  } },
  reaction: { label: 'Reaction test', emoji: '⚡', category: 'Fun and games', size: 's', draw(box) {
    centred(box);
    title(box, 'Reaction test');
    let started = 0;
    let waiting = null;
    const pad2 = button('Start', () => {
      if (waiting) { clearTimeout(waiting); waiting = null; pad2.textContent = 'Too soon! Try again'; return; }
      if (started) { pad2.textContent = `${Math.round(performance.now() - started)} ms · again?`; pad2.classList.remove('go'); started = 0; return; }
      pad2.textContent = 'Wait for green…';
      waiting = setTimeout(() => { waiting = null; started = performance.now(); pad2.textContent = 'Click!'; pad2.classList.add('go'); }, 1200 + random(3000));
    }, 'reaction');
    box.append(pad2);
  } },
  clicker: { label: 'Click speed', emoji: '🖱️', category: 'Fun and games', size: 's', fields: [setting('seconds', 'Seconds', 10, null, 'number')], draw(box, item) {
    centred(box);
    const seconds = Math.min(60, Math.max(3, num(item, 'seconds', 10)));
    title(box, `Clicks in ${seconds}s`);
    const value = big(box, 0);
    const note = sub(box);
    let clicks = 0;
    let running = false;
    row(box, button('Click!', () => {
      if (!running) {
        running = true;
        clicks = 0;
        note.textContent = 'Go';
        setTimeout(() => { running = false; note.textContent = `${(clicks / seconds).toFixed(1)} a second`; }, seconds * 1000);
      }
      value.textContent = ++clicks;
    }));
  } },
};

// ---- Ready-made versions, so the right widget is one drag away ----
const preset = (kind, label, emoji, data, category = KINDS[kind].category, size = KINDS[kind].size) =>
  ({ kind, label, emoji, data, category, size });

const HOLIDAYS = [
  ['New Year', '01-01', '🎆'], ['Epiphany', '01-06', '⭐'], ['Groundhog Day', '02-02', '🦫'], ['Valentine’s Day', '02-14', '❤️'],
  ['Leap into March', '03-01', '🌱'], ['International Women’s Day', '03-08', '💐'], ['Pi Day', '03-14', '🥧'], ['St Patrick’s Day', '03-17', '☘️'],
  ['April Fools’ Day', '04-01', '🃏'], ['Earth Day', '04-22', '🌍'], ['May Day', '05-01', '🌷'], ['Star Wars Day', '05-04', '🚀'],
  ['Midsummer', '06-24', '☀️'], ['Canada Day', '07-01', '🍁'], ['US Independence Day', '07-04', '🎇'], ['Bastille Day', '07-14', '🇫🇷'],
  ['Cat Day', '08-08', '🐈'], ['Talk Like a Pirate Day', '09-19', '🏴‍☠️'], ['Autumn starts', '09-22', '🍂'], ['Coffee Day', '10-01', '☕'],
  ['Halloween', '10-31', '🎃'], ['Bonfire Night', '11-05', '🔥'], ['Remembrance Day', '11-11', '🌺'], ['Winter starts', '12-21', '❄️'],
  ['Christmas Eve', '12-24', '🎄'], ['Christmas', '12-25', '🎅'], ['Boxing Day', '12-26', '🎁'], ['New Year’s Eve', '12-31', '🥂'],
  ['Spring starts', '03-20', '🌸'], ['Summer starts', '06-21', '🏖️'],
];
const SITE_SEARCHES = [
  ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search=%s'], ['YouTube', 'https://www.youtube.com/results?search_query=%s'],
  ['GitHub', 'https://github.com/search?q=%s'], ['Reddit', 'https://www.reddit.com/search/?q=%s'], ['Stack Overflow', 'https://stackoverflow.com/search?q=%s'],
  ['MDN', 'https://developer.mozilla.org/en-US/search?q=%s'], ['npm', 'https://www.npmjs.com/search?q=%s'], ['PyPI', 'https://pypi.org/search/?q=%s'],
  ['OpenStreetMap', 'https://www.openstreetmap.org/search?query=%s'], ['Google Maps', 'https://www.google.com/maps/search/%s'],
  ['Google Images', 'https://www.google.com/search?tbm=isch&q=%s'], ['Amazon', 'https://www.amazon.com/s?k=%s'], ['eBay', 'https://www.ebay.com/sch/i.html?_nkw=%s'],
  ['IMDb', 'https://www.imdb.com/find/?q=%s'], ['Steam', 'https://store.steampowered.com/search/?term=%s'], ['Twitch', 'https://www.twitch.tv/search?term=%s'],
  ['SoundCloud', 'https://soundcloud.com/search?q=%s'], ['Spotify', 'https://open.spotify.com/search/%s'], ['Wiktionary', 'https://en.wiktionary.org/wiki/Special:Search?search=%s'],
  ['Internet Archive', 'https://archive.org/search?query=%s'], ['Hacker News', 'https://hn.algolia.com/?q=%s'], ['Docker Hub', 'https://hub.docker.com/search?q=%s'],
  ['Google Scholar', 'https://scholar.google.com/scholar?q=%s'], ['arXiv', 'https://arxiv.org/a/search?query=%s'], ['Open Library', 'https://openlibrary.org/search?q=%s'],
  ['Chrome Web Store', 'https://chromewebstore.google.com/search/%s'], ['X', 'https://x.com/search?q=%s'], ['Pinterest', 'https://www.pinterest.com/search/pins/?q=%s'],
  ['Etsy', 'https://www.etsy.com/search?q=%s'], ['Translate', 'https://translate.google.com/?sl=auto&tl=en&text=%s'],
];
const CONVERSIONS = [
  ['Length', 'mile', 'kilometre'], ['Length', 'foot', 'metre'], ['Length', 'inch', 'centimetre'], ['Length', 'yard', 'metre'], ['Length', 'kilometre', 'mile'], ['Length', 'centimetre', 'inch'],
  ['Weight', 'pound', 'kilogram'], ['Weight', 'kilogram', 'pound'], ['Weight', 'ounce', 'gram'], ['Weight', 'stone', 'kilogram'],
  ['Temperature', 'Fahrenheit', 'Celsius'], ['Temperature', 'Celsius', 'Fahrenheit'], ['Temperature', 'Celsius', 'Kelvin'],
  ['Volume', 'US gallon', 'litre'], ['Volume', 'UK gallon', 'litre'], ['Volume', 'US cup', 'millilitre'], ['Volume', 'tablespoon', 'millilitre'], ['Volume', 'UK pint', 'litre'],
  ['Speed', 'mph', 'km/h'], ['Speed', 'km/h', 'mph'], ['Speed', 'knot', 'km/h'], ['Area', 'acre', 'hectare'], ['Area', 'square foot', 'square metre'],
  ['Data', 'GB', 'MB'], ['Data', 'GiB', 'GB'], ['Time', 'hour', 'minute'], ['Time', 'week', 'hour'], ['Energy', 'kilocalorie', 'kilojoule'], ['Pressure', 'psi', 'bar'],
];
const HABITS = [['Drink water', '💧'], ['Exercise', '🏃'], ['Read', '📚'], ['Meditate', '🧘'], ['Sleep early', '😴'], ['Walk', '🚶'], ['Stretch', '🤸'], ['Journal', '✍️'],
  ['Practise music', '🎸'], ['Learn a language', '🗣️'], ['No sugar', '🍬'], ['Take vitamins', '💊'], ['Tidy up', '🧹'], ['Code', '💻'], ['Call family', '📞'], ['Eat fruit', '🍎']];
const COUNTERS = [['Glasses of water', 'yes'], ['Cups of coffee', 'yes'], ['Push-ups', 'yes'], ['Pages read', 'yes'], ['Steps (thousands)', 'yes'], ['Tasks done', 'yes'], ['Books finished', 'no'], ['Films watched', 'no'], ['Wins', 'no'], ['Score', 'no']];
const GOALS = [['Water today', 8, 'glasses'], ['Reading', 300, 'pages'], ['Running', 100, 'km'], ['Savings', 1000, 'saved'], ['Study', 20, 'hours'], ['Workouts', 12, 'sessions']];
const STICKERS = [...'🥕 ⭐ 🌟 ✨ 🔥 💧 🌈 ☀️ 🌙 ⚡ ❄️ 🌸 🌻 🌵 🌴 🍀 🍁 🍄 🐶 🐱 🦊 🐻 🐼 🐨 🦁 🐸 🐵 🐧 🦉 🦄 🐢 🐙 🦋 🐝 🍎 🍋 🍉 🍓 🍑 🥑 🍕 🍔 🍩 🍪 🎂 ☕ 🍵 🎮 🎲 🎯 🎨 🎬 🎧 🎸 🎹 ⚽ 🏀 🎾 🚀 🛸 ✈️ 🚗 🚲 ⛵ 🏔️ 🏝️ 🌋 🌊 🪐 🌍 💎 👑 🎁 🎈 🎉 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💯 ✅ 📌 💡 🔑 🔒 🛡️ 🧭 ⏰ 📚 💻 📷'.split(' ')].filter((x) => x !== ' ');

const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Europe/London', 'America/New_York', 'Asia/Tokyo'];

const PRESETS = [
  ...Object.entries(KINDS).map(([kind, k]) => preset(kind, k.label, k.emoji, null)),
  ...['hour', 'day', 'week', 'month', 'quarter', 'year', 'decade', 'century'].flatMap((period) => ['ring', 'dots', 'bar']
    .map((shape) => preset('progress', `${period[0].toUpperCase()}${period.slice(1)} progress (${shape})`, '⏳', { period, shape }))),
  ...['numbers', 'plain'].map((face) => preset('analogclock', `Analogue clock (${face})`, '🕰️', { face })),
  ...HOLIDAYS.map(([name, day, icon]) => preset('yearly', `Until ${name}`, icon, { title: name, day, icon })),
  ...[1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90].map((m) => preset('timer', `${m} minute timer`, '⏱️', { minutes: m, title: `${m} min` })),
  ...[['Tea', 3, '🫖'], ['Soft egg', 6, '🥚'], ['Hard egg', 10, '🍳'], ['Pasta', 11, '🍝'], ['Power nap', 20, '💤']]
    .map(([name, minutes, icon]) => preset('timer', `${name} timer`, icon, { minutes, title: name })),
  ...[[25, 5], [50, 10], [15, 3], [90, 20], [52, 17]].map(([work, rest]) => preset('pomodoro', `Pomodoro ${work}/${rest}`, '🍅', { work, rest })),
  ...Object.keys(BREATHING).map((pattern) => preset('breathe', `Breathing: ${pattern}`, '🫧', { pattern })),
  ...['white', 'pink', 'brown'].map((colour) => preset('noise', `${colour[0].toUpperCase()}${colour.slice(1)} noise`, '🌧️', { colour })),
  ...[60, 80, 100, 120, 140].map((bpm) => preset('metronome', `Metronome ${bpm}`, '🎵', { bpm })),
  ...Object.keys(SAYINGS).map((set) => preset('quote', `Daily line: ${set}`, '💬', { set })),
  ...SITE_SEARCHES.map(([name, address]) => preset('sitesearch', `Search ${name}`, '🔍', { name, address })),
  ...CONVERSIONS.map(([group, from, to]) => preset('converter', `${from} to ${to}`, '📐', { group, from, to })),
  ...HABITS.map(([name, icon]) => preset('habit', `Habit: ${name}`, icon, { title: name, icon })),
  ...COUNTERS.map(([name, daily]) => preset('counter', `Count: ${name}`, '➕', { title: name, daily })),
  ...GOALS.map(([name, target, unit]) => preset('goal', `Goal: ${name}`, '🎯', { title: name, target, unit })),
  ...[4, 8, 10, 12, 20, 100].map((sides) => preset('dice', `Roll a d${sides}`, '🎲', { sides })),
  preset('dice', 'Two dice', '🎲', { sides: 6, count: 2 }),
  ...[['What to eat', 'Pizza; Pasta; Salad; Soup; Curry; Tacos; Sushi'], ['What to do', 'Read; Walk; Cook; Call a friend; Tidy; Rest'], ['Who goes first', 'Me; You']]
    .map(([name, list]) => preset('chooser', name, '🤔', { title: name, list })),
  ...STICKERS.map((emoji) => preset('sticker', `Sticker ${emoji}`, emoji, { emoji })),
  ...zones.map((zone) => preset('zoneclock', `${zone.split('/').pop().replace(/_/g, ' ')} (${zone.split('/')[0]})`, '🌍', { zone })),
];

const CATEGORIES = ['All', ...new Set(PRESETS.map((p) => p.category))];
