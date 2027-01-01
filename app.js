const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const pad = n => String(n).padStart(2, '0');
const key = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const fmt = (ms, o) => new Intl.DateTimeFormat('en-US', {timeZone: ZONE, ...o}).format(ms);
const dayOf = ms => fmt(ms, {year:'numeric', month:'2-digit', day:'2-digit'}).replace(/(\d+)\/(\d+)\/(\d+)/, '$3-$1-$2');
const clock = ms => fmt(ms, {hour:'numeric', minute:'2-digit'});
const hhmm = ms => fmt(ms, {hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
const at = (day, time) => Date.parse(`${day}T${time}:00${OFFSET}`);
const say = (text, id = 'msg') => { $(id).textContent = text; $(id).hidden = !text; };
const ok = ({data, error}) => { if (error) throw error; return data; };
const run = async (job, id) => { say('', id); try { await job(); } catch (e) {
  say(e.code === '23P01' ? 'That time is already taken.' : e.message, id); } };

let done = [], items = [], picked = dayOf(Date.now()), month = new Date(picked + 'T00:00'), editing = null;
month.setDate(1);
const form = $('edit').elements;

async function show() {
  const session = ok(await db.auth.getSession()).session;
  let page = ['book', 'admin'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  if (page === 'admin' && !session) page = 'login';
  for (const id of ['home', 'book', 'login', 'admin']) $(id).hidden = id !== page;
  $('logout').hidden = !session;

  const s = ok(await db.from('settings').select('*').single());
  document.title = $('shop').textContent = s.shop_name;
  $('about').textContent = s.about; $('services').textContent = s.services;
  $('book-link').hidden = !s.booking_enabled;
  if (page === 'book' && !s.booking_enabled) return location.hash = 'home';

  const media = ok(await db.from('media').select('*').order('created_at', {ascending: false}));
  $('gallery').replaceChildren(...media.map(m => el('figure', {},
    m.kind === 'photo' ? el('img', {src: m.url, alt: m.caption || 'Haircut photo'})
    : m.kind === 'video' ? el('video', {src: m.url, controls: true})
    : el('iframe', {src: m.url, title: m.caption || 'Video', allowFullscreen: true}),
    el('figcaption', {textContent: m.caption || ''}))));

  if (page === 'book') {
    const slots = ok(await db.rpc('open_slots'));
    $('book-form').elements.slot.replaceChildren(...slots.map(x => new Option(
      fmt(Date.parse(x.starts_at), {weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit'}), x.id)));
  }
  if (page === 'admin') {
    const f = $('settings').elements;
    for (const k of ['shop_name', 'about', 'services']) f[k].value = s[k];
    f.booking_enabled.checked = s.booking_enabled;
    $('media-list').replaceChildren(...media.map(m => el('li', {}, (m.caption || m.kind) + ' ',
      button('Remove', async () => {
        ok(await db.from('media').delete().eq('id', m.id));
        if (m.path) ok(await db.storage.from('media').remove([m.path]));
        show();
      }))));
    await load();
  }
}

async function load() {
  items = [];
  for (const table of ['appointments', 'slots']) {
    const rows = ok(await db.from(table).select('*').order('starts_at', {ascending: false}).limit(1000));
    items.push(...rows.map(r => ({...r, table, a: Date.parse(r.starts_at), b: Date.parse(r.ends_at)})));
  }
  done = items.filter(x => x.completed);
  items = items.filter(x => !x.completed);
  draw();
}

const button = (text, job) => el('button', {type: 'button', className: 'quiet', textContent: text, onclick: () => run(job, 'pop-msg')});
const overlaps = (x, a, b) => x.a < b && a < x.b;
const onDay = day => items.filter(x => dayOf(x.a) === day && !(x.table === 'slots' &&
  items.some(y => y.table === 'appointments' && overlaps(y, x.a, x.b)))).sort((x, y) => x.a - y.a);

function openForm(item) {
  editing = item || null;
  $('edit').reset(); $('edit').hidden = false; $('show-add').textContent = 'Cancel';
  form.type.value = item?.table || 'appointments'; form.type.disabled = !!item;
  form.date.value = item ? dayOf(item.a) : picked;
  form.minutes.value = item ? Math.max(5, Math.round((item.b - item.a) / 60000)) : 30;
  for (const k of ['customer_name', 'phone', 'service']) form[k].value = item?.[k] || '';
  form.time.value = item ? hhmm(item.a) : '';
  typeChanged();
}
function closeForm() { editing = null; $('edit').hidden = true; $('show-add').textContent = '+ Add'; }
function typeChanged() { $('who').disabled = $('who').hidden = form.type.value === 'slots'; }

// number = customer appointments, small bar = open times
function badges(day) {
  const all = onDay(day), n = all.filter(x => x.table === 'appointments').length;
  return [...(n ? [el('em', {textContent: n})] : []), ...(all.length > n ? [el('b', {className: 'slots'})] : [])];
}
function openDay(day) {
  picked = day; month = new Date(day + 'T00:00'); month.setDate(1);
  closeForm(); say('', 'pop-msg'); draw(); $('popup').showModal();
}
function summary() {
  const now = Date.now(), next = items.filter(x => x.table === 'appointments' && x.b > now).sort((x, y) => x.a - y.a);
  const today = next.filter(x => dayOf(x.a) === dayOf(now)).length;
  $('summary').textContent = `${today} left today, ${next.length} coming up`;
}

// The board runs in "UTC" so it shows shop clock time on any device
const wall = ms => `${dayOf(ms)}T${hhmm(ms)}:00`;
let board;
async function moved(info) {
  const {event} = info, {table, id} = event.extendedProps.item;
  const real = d => { const s = d.toISOString(); return new Date(at(s.slice(0, 10), s.slice(11, 16))).toISOString(); };
  try {
    ok(await db.from(table).update({starts_at: real(event.start), ends_at: real(event.end)}).eq('id', id).select().single());
    await load();
  } catch (e) {
    info.revert();
    alert(e.code === '23P01' ? 'That overlaps another appointment, so it was not moved.' : e.message);
  }
}
function drawBoard() {
  if (board) { board.refetchEvents(); board.updateSize(); return; }
  board = new FullCalendar.Calendar($('board'), {
    initialView: innerWidth < 700 ? 'three' : 'timeGridWeek', initialDate: dayOf(Date.now()), timeZone: 'UTC',
    now: () => wall(Date.now()), nowIndicator: true, height: 650, allDaySlot: false, scrollTime: `${pad(OPEN_HOUR)}:00:00`,
    editable: true, eventOverlap: (still, moving) => still.extendedProps.item.table !== moving.extendedProps.item.table,
    snapDuration: '00:05:00', longPressDelay: 300,
    headerToolbar: {left: 'prev,next today', center: 'title', right: 'three,timeGridWeek,all'},
    views: {three: {type: 'timeGrid', duration: {days: 3}, buttonText: '3 days'},
      timeGridWeek: {buttonText: 'Week'}, all: {type: 'list', duration: {days: 60}, buttonText: 'All'}},
    events: (range, done) => done(items.filter(x => x.table === 'appointments' || onDay(dayOf(x.a)).includes(x)).map(x => ({
      title: x.table === 'slots' ? 'Open for booking' : [x.customer_name, x.service, x.phone].filter(Boolean).join(', '),
      start: wall(x.a), end: wall(x.b), classNames: [x.table], item: x}))),
    eventClick: info => { const x = info.event.extendedProps.item; openDay(dayOf(x.a)); openForm(x); },
    eventDrop: moved, eventResize: moved
  });
  board.render();
}

function draw() {
  summary();
  drawBoard();
  $('month').textContent = month.toLocaleDateString('en-US', {month:'long', year:'numeric'});
  $('days').replaceChildren(...Array.from({length: month.getDay()}, () => el('span')));
  for (const d = new Date(month); d.getMonth() === month.getMonth(); d.setDate(d.getDate() + 1)) {
    const day = key(d);
    $('days').append(el('button', {className: `day${day === picked ? ' picked' : ''}${day === dayOf(Date.now()) ? ' today' : ''}`,
      onclick: () => openDay(day)},
      String(d.getDate()), el('i', {}, ...badges(day))));
  }
  $('day-title').textContent = new Date(picked + 'T00:00').toLocaleDateString('en-US', {weekday:'long', month:'long', day:'numeric'});
  const list = onDay(picked).map(x => {
    const now = Date.now(), booked = x.table === 'appointments';
    const what = booked ? [x.customer_name, x.service, x.phone].filter(Boolean).join(', ') : 'Open time';
    return el('li', {className: x.table},
      el('div', {}, el('strong', {textContent: clock(x.a)}), el('span', {textContent: `${what}, until ${clock(x.b)}`})),
      el('div', {className: 'actions'},
        button('Change', async () => openForm(x)),
        ...(booked ? [button('Complete', async () => {
          ok(await db.from(x.table).update({completed: true}).eq('id', x.id).select().single()); closeForm(); await load(); })] : []),
        button(booked ? 'Cancel appointment' : 'Remove', async () => {
          if (!confirm('Remove this time?')) return;
          ok(await db.from(x.table).delete().eq('id', x.id)); closeForm(); await load(); })));
  });
  const group = (title, table) => {
    const rows = list.filter(li => li.className === table);
    return [el('li', {className: 'heading', textContent: `${title} (${rows.length})`}), ...rows];
  };
  $('day-list').replaceChildren(...group('Appointments', 'appointments'), ...group('Open for booking', 'slots'), ...completedRows());
}

function completedRows() {
  const rows = done.filter(x => dayOf(x.a) === picked).sort((x, y) => x.a - y.a);
  if (!rows.length) return [];
  return [el('li', {className: 'heading', textContent: `Completed (${rows.length})`}), ...rows.map(x => el('li', {className: 'slots'},
    el('span', {textContent: `${clock(x.a)}, ${x.customer_name}`}),
    button('Undo', async () => {
      ok(await db.from('appointments').update({completed: false}).eq('id', x.id).select().single()); await load(); })))];
}

const submit = (id, job, msg) => $(id).onsubmit = e => { e.preventDefault(); run(() => job(e.target.elements), msg); };
submit('edit', async f => {
  const table = f.type.value, a = at(f.date.value, f.time.value);
  const row = {starts_at: new Date(a).toISOString(), ends_at: new Date(a + f.minutes.value * 60000).toISOString()};
  if (table === 'appointments') for (const k of ['customer_name', 'phone', 'service']) row[k] = f[k].value;
  ok(await (editing ? db.from(table).update(row).eq('id', editing.id) : db.from(table).insert(row)));
  picked = f.date.value; month = new Date(picked + 'T00:00'); month.setDate(1);
  closeForm(); await load();
}, 'pop-msg');
submit('login-form', async f => { ok(await db.auth.signInWithPassword({email: f.email.value, password: f.password.value})); await show(); });
submit('book-form', async f => {
  ok(await db.rpc('book_slot', {slot: f.slot.value, name: f.name.value, phone: f.phone.value, service: f.service.value}));
  $('book-form').reset(); await show(); say("You're booked.");
});
submit('settings', async f => {
  ok(await db.from('settings').update({shop_name: f.shop_name.value, about: f.about.value, services: f.services.value,
    booking_enabled: f.booking_enabled.checked}).eq('id', 1).select().single());
  await show(); say('Saved.');
});
submit('upload', async f => {
  const file = f.file.files[0], row = {caption: f.caption.value};
  if (file) {
    row.path = `${crypto.randomUUID()}.${file.name.split('.').pop().toLowerCase()}`;
    ok(await db.storage.from('media').upload(row.path, file, {contentType: file.type}));
    row.kind = file.type.startsWith('video') ? 'video' : 'photo';
    row.url = db.storage.from('media').getPublicUrl(row.path).data.publicUrl;
  } else {
    const id = f.youtube.value.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/)?.[1];
    if (!id) throw new Error('Choose a file or paste a YouTube link.');
    row.kind = 'youtube'; row.url = `https://www.youtube.com/embed/${id}`;
  }
  ok(await db.from('media').insert(row));
  $('upload').reset(); await show(); say('Added to gallery.');
});
form.type.onchange = typeChanged;
$('show-add').onclick = () => $('edit').hidden ? openForm() : closeForm();
$('close').onclick = () => $('popup').close();
$('prev').onclick = () => { month.setMonth(month.getMonth() - 1); draw(); };
$('next').onclick = () => { month.setMonth(month.getMonth() + 1); draw(); };
$('logout').onclick = () => run(async () => { await db.auth.signOut(); location.hash = 'home'; location.reload(); });
window.onhashchange = () => run(show);
run(show);

// shows the time the red line should be at
const tick = () => { $('clock').textContent = `The red line marks the time now: ${clock(Date.now())} (Arizona).`; };
tick();
setInterval(tick, 15000);
