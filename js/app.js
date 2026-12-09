/**
 * app.js — UI-слой бронирования катка «Полюс».
 * Вся бизнес-логика живёт в booking-core.js, здесь только состояние и DOM.
 */

import {
  SESSION_TIMES,
  SESSION_DURATION_MIN,
  SKATE_SIZES,
  PRICES,
  INVENTORY_STORAGE_KEY,
  getBookingDates,
  formatRuDate,
  createInitialInventory,
  getAvailable,
  getRentalCount,
  calculateTotal,
  validateBooking,
  reserveRentals,
  writeInventory,
  readInventory,
  createBookingCode,
  getStorage
} from './booking-core.js';

const els = {
  header: document.querySelector('.site-header'),
  dateTabs: document.getElementById('date-tabs'),
  sessionGrid: document.getElementById('session-grid'),
  ticketMinus: document.getElementById('ticket-minus'),
  ticketPlus: document.getElementById('ticket-plus'),
  ticketCount: document.getElementById('ticket-count'),
  rentalToggle: document.getElementById('rental-toggle'),
  rentalNote: document.getElementById('rental-note'),
  sizeGrid: document.getElementById('size-grid'),
  sumDate: document.getElementById('sum-date'),
  sumSession: document.getElementById('sum-session'),
  sumTicketsLabel: document.getElementById('sum-tickets-label'),
  sumTickets: document.getElementById('sum-tickets'),
  sumRentalsLabel: document.getElementById('sum-rentals-label'),
  sumRentals: document.getElementById('sum-rentals'),
  sumSizes: document.getElementById('sum-sizes'),
  sumTotal: document.getElementById('sum-total'),
  form: document.getElementById('booking-form'),
  name: document.getElementById('name'),
  nameError: document.getElementById('name-error'),
  phone: document.getElementById('phone'),
  phoneError: document.getElementById('phone-error'),
  consent: document.getElementById('consent'),
  consentError: document.getElementById('consent-error'),
  formErrors: document.getElementById('form-errors'),
  submit: document.getElementById('submit-btn'),
  storageWarn: document.getElementById('storage-warn'),
  live: document.getElementById('status-live'),
  dialog: document.getElementById('ticket-dialog'),
  ticketCode: document.getElementById('ticket-code'),
  ticketMeta: document.getElementById('ticket-meta'),
  ticketTotal: document.getElementById('ticket-total'),
  ticketDone: document.getElementById('ticket-done'),
  mobileBar: document.getElementById('mobile-bar'),
  mobileMeta: document.getElementById('mobile-meta'),
  mobileTotal: document.getElementById('mobile-total'),
  mobileCheckout: document.getElementById('mobile-checkout')
};

const { storage, persistent } = getStorage();

const state = {
  dates: getBookingDates(),
  date: '',
  session: SESSION_TIMES[2],
  tickets: 1,
  rentalOn: false,
  rentals: {},
  inventory: {},
  submitting: false
};

state.date = state.dates[0];

/* ---------- Утилиты ---------- */

const moneyFmt = new Intl.NumberFormat('ru-RU');

function money(value) {
  return `${moneyFmt.format(Number(value) || 0)} ₽`;
}

function plural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function pairs(n) {
  return `${n} ${plural(n, 'пара', 'пары', 'пар')}`;
}

function shortDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return iso;
  const formatted = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(
    new Date(y, m - 1, d)
  );
  return formatted.replace(/\.$/, '');
}

function endTime(session) {
  const [h, m] = String(session).split(':').map(Number);
  const total = h * 60 + m + SESSION_DURATION_MIN;
  const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function announce(message) {
  if (!els.live) return;
  els.live.textContent = '';
  window.setTimeout(() => {
    els.live.textContent = message;
  }, 40);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* ---------- Остатки ---------- */

function initInventory() {
  const stored = readInventory(storage, {});
  const base = createInitialInventory({ dates: state.dates });
  let missing = 0;
  for (const key of Object.keys(base)) {
    if (!(key in stored)) missing += 1;
  }
  state.inventory = { ...base, ...stored };
  if (missing > 0) writeInventory(storage, state.inventory);
}

function sessionStock(session) {
  return SKATE_SIZES.reduce(
    (sum, size) => sum + getAvailable(state.inventory, state.date, session, size),
    0
  );
}

function selectedRentals() {
  return state.rentalOn ? state.rentals : {};
}

function rentalTotal() {
  return getRentalCount(selectedRentals());
}

function clampRentalsToStock() {
  let changed = false;
  for (const [size, qty] of Object.entries(state.rentals)) {
    const available = getAvailable(state.inventory, state.date, state.session, Number(size));
    if (qty > available) {
      if (available > 0) state.rentals[size] = available;
      else delete state.rentals[size];
      changed = true;
    }
  }
  return changed;
}

function trimRentalsToTickets() {
  let count = getRentalCount(state.rentals);
  if (count <= state.tickets) return 0;
  const removed = count - state.tickets;
  const sizes = Object.keys(state.rentals)
    .map(Number)
    .sort((a, b) => b - a);
  for (const size of sizes) {
    while (count > state.tickets && state.rentals[size] > 0) {
      state.rentals[size] -= 1;
      count -= 1;
    }
    if (!state.rentals[size]) delete state.rentals[size];
    if (count <= state.tickets) break;
  }
  return removed;
}

/* ---------- Рендер ---------- */

function renderDates() {
  if (!els.dateTabs) return;
  els.dateTabs.replaceChildren();
  state.dates.forEach((iso, index) => {
    const active = iso === state.date;
    const btn = el('button', `tab${active ? ' is-active' : ''}`);
    btn.type = 'button';
    btn.dataset.date = iso;
    btn.setAttribute('aria-pressed', String(active));
    btn.append(el('span', 'tab__day', index === 0 ? 'Сегодня' : 'Завтра'));
    btn.append(el('span', 'tab__date', shortDate(iso)));
    btn.addEventListener('click', () => {
      if (state.date === iso) return;
      state.date = iso;
      if (clampRentalsToStock()) announce('Остатки на новую дату изменились — прокат пересчитан.');
      renderAll();
    });
    els.dateTabs.append(btn);
  });
}

function renderSessions() {
  if (!els.sessionGrid) return;
  els.sessionGrid.replaceChildren();
  SESSION_TIMES.forEach((session) => {
    const active = session === state.session;
    const btn = el('button', `session${active ? ' is-active' : ''}`);
    btn.type = 'button';
    btn.dataset.session = session;
    btn.setAttribute('aria-pressed', String(active));
    btn.append(el('span', 'session__time', session));
    btn.append(
      el('span', 'session__meta', `${SESSION_DURATION_MIN} мин · до ${endTime(session)}`)
    );
    btn.append(el('span', 'session__stock', `прокат: ${pairs(sessionStock(session))}`));
    btn.addEventListener('click', () => {
      if (state.session === session) return;
      state.session = session;
      const hadRentals = getRentalCount(state.rentals) > 0;
      state.rentals = {};
      if (hadRentals) announce('Сеанс изменён — прокат сброшен, выберите размеры заново.');
      renderAll();
    });
    els.sessionGrid.append(btn);
  });
}

function renderTickets() {
  if (els.ticketCount) els.ticketCount.textContent = String(state.tickets);
  if (els.ticketMinus) els.ticketMinus.disabled = state.tickets <= 1;
}

function renderSizes() {
  if (!els.sizeGrid) return;
  els.sizeGrid.replaceChildren();
  els.sizeGrid.classList.toggle('sizes--locked', !state.rentalOn);
  els.sizeGrid.setAttribute('aria-disabled', String(!state.rentalOn));

  const count = rentalTotal();

  SKATE_SIZES.forEach((size) => {
    const available = getAvailable(state.inventory, state.date, state.session, size);
    const chosen = state.rentals[size] || 0;
    const soldOut = available <= 0;

    const card = el(
      'div',
      `size${chosen > 0 ? ' is-selected' : ''}${soldOut ? ' is-sold-out' : ''}`
    );
    card.append(el('span', 'size__label', 'размер'));
    card.append(el('span', 'size__value', String(size)));

    const stockClass = soldOut
      ? 'size__stock size__stock--none'
      : available <= 3
        ? 'size__stock size__stock--low'
        : 'size__stock';
    card.append(
      el('span', stockClass, soldOut ? 'закончились' : `осталось ${pairs(available)}`)
    );

    const controls = el('div', 'size__controls');
    const minus = el('button', null, '−');
    minus.type = 'button';
    minus.setAttribute('aria-label', `Убрать пару размера ${size}`);
    minus.disabled = !state.rentalOn || chosen <= 0;

    const value = el('span', 'size__count', String(chosen));

    const plus = el('button', null, '+');
    plus.type = 'button';
    plus.setAttribute('aria-label', `Добавить пару размера ${size}`);
    plus.disabled = !state.rentalOn || soldOut || chosen >= available || count >= state.tickets;

    minus.addEventListener('click', () => {
      if (!state.rentalOn || chosen <= 0) return;
      state.rentals[size] = chosen - 1;
      if (!state.rentals[size]) delete state.rentals[size];
      renderSizes();
      renderSummary();
      announce(`Размер ${size}: ${pairs(chosen - 1)}`);
    });

    plus.addEventListener('click', () => {
      if (!state.rentalOn) return;
      if (getRentalCount(state.rentals) >= state.tickets) {
        announce('Пар не может быть больше билетов. Добавьте билеты на лёд.');
        return;
      }
      if (chosen >= available) {
        announce(`Размер ${size} — свободных пар больше нет.`);
        return;
      }
      state.rentals[size] = chosen + 1;
      renderSizes();
      renderSummary();
      announce(`Размер ${size}: ${pairs(chosen + 1)}`);
    });

    controls.append(minus, value, plus);
    card.append(controls);
    els.sizeGrid.append(card);
  });

  if (els.rentalNote) {
    els.rentalNote.textContent = state.rentalOn
      ? count > 0
        ? `Выбрано ${pairs(count)} — не больше, чем билетов. Прокат выдаём на сеанс, размеры 34–46.`
        : 'Отметьте размеры: по 20 пар каждого размера на сеанс, размеры 34–46. Пар не больше, чем билетов.'
      : 'Прокат выдаём на сеанс: по 20 пар каждого размера, размеры 34–46. Пар не больше, чем билетов.';
  }
}

function rentalsText() {
  const entries = Object.entries(state.rentals)
    .filter(([, qty]) => qty > 0)
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  if (!entries.length) return 'Прокат не выбран';
  return `Прокат: ${entries.map(([size, qty]) => `${size} — ${pairs(qty)}`).join(', ')}`;
}

function renderSummary() {
  const totals = calculateTotal({
    ticketCount: state.tickets,
    rentalsBySize: selectedRentals()
  });
  const count = rentalTotal();

  if (els.sumDate) els.sumDate.textContent = formatRuDate(state.date);
  if (els.sumSession) els.sumSession.textContent = `${state.session}–${endTime(state.session)}`;
  if (els.sumTicketsLabel) {
    els.sumTicketsLabel.textContent = `Билеты · ${state.tickets} ${plural(
      state.tickets,
      'человек',
      'человека',
      'человек'
    )}`;
  }
  if (els.sumTickets) els.sumTickets.textContent = money(totals.ticketsSum);
  if (els.sumRentalsLabel) els.sumRentalsLabel.textContent = `Прокат · ${pairs(count)}`;
  if (els.sumRentals) els.sumRentals.textContent = money(totals.rentalsSum);
  if (els.sumSizes) els.sumSizes.textContent = rentalsText();
  if (els.sumTotal) els.sumTotal.textContent = money(totals.total);

  // Мобильная нижняя панель: тот же итог и краткая подпись «день · время».
  if (els.mobileTotal) els.mobileTotal.textContent = money(totals.total);
  if (els.mobileMeta) {
    const dayIndex = state.dates.indexOf(state.date);
    const dayLabel =
      dayIndex === 0 ? 'Сегодня' : dayIndex === 1 ? 'Завтра' : shortDate(state.date);
    els.mobileMeta.textContent = `${dayLabel} · ${state.session}`;
  }
}

function renderAll() {
  renderDates();
  renderSessions();
  renderTickets();
  renderSizes();
  renderSummary();
}

/* ---------- Ошибки формы ---------- */

const FIELD_TARGETS = {
  name: { input: () => els.name, error: () => els.nameError },
  phone: { input: () => els.phone, error: () => els.phoneError },
  consent: { input: () => els.consent, error: () => els.consentError }
};

function clearErrors() {
  for (const target of Object.values(FIELD_TARGETS)) {
    const input = target.input();
    const error = target.error();
    if (input) input.removeAttribute('aria-invalid');
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
  }
  if (els.formErrors) {
    els.formErrors.hidden = true;
    els.formErrors.replaceChildren();
  }
}

function showErrors(errors) {
  clearErrors();
  const list = el('ul');
  let firstFocusable = null;

  for (const error of errors) {
    list.append(el('li', null, error.message));
    const target = FIELD_TARGETS[error.field];
    if (!target) continue;
    const input = target.input();
    const box = target.error();
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      if (!firstFocusable) firstFocusable = input;
    }
    if (box && box.hidden) {
      box.textContent = error.message;
      box.hidden = false;
    }
  }

  if (els.formErrors) {
    els.formErrors.append(list);
    els.formErrors.hidden = false;
  }

  if (firstFocusable) {
    firstFocusable.focus();
  } else if (els.formErrors) {
    els.formErrors.focus();
  }
  announce(`Не удалось забронировать: ${errors[0].message}`);
}

/* ---------- Телефон ---------- */

function formatPhone(value) {
  let digits = String(value).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  if (!digits.startsWith('7')) digits = `7${digits}`;
  digits = digits.slice(0, 11);
  const rest = digits.slice(1);
  let out = '+7';
  if (rest.length) out += ` (${rest.slice(0, 3)}`;
  if (rest.length >= 3) out += ')';
  if (rest.length > 3) out += ` ${rest.slice(3, 6)}`;
  if (rest.length > 6) out += `-${rest.slice(6, 8)}`;
  if (rest.length > 8) out += `-${rest.slice(8, 10)}`;
  return out;
}

function handlePhoneInput() {
  const raw = els.phone.value;
  if (!raw.replace(/\D/g, '')) {
    els.phone.value = '';
    return;
  }
  const atEnd = els.phone.selectionStart === raw.length;
  els.phone.value = formatPhone(raw);
  if (atEnd) {
    els.phone.setSelectionRange(els.phone.value.length, els.phone.value.length);
  }
}

/* ---------- Отправка ---------- */

function setSubmitting(value) {
  state.submitting = value;
  if (!els.submit) return;
  els.submit.disabled = value;
  els.submit.textContent = value ? 'Бронируем…' : 'Забронировать';
}

function resetForm() {
  state.tickets = 1;
  state.rentals = {};
  state.rentalOn = false;
  if (els.rentalToggle) els.rentalToggle.checked = false;
  if (els.name) els.name.value = '';
  if (els.phone) els.phone.value = '';
  if (els.consent) els.consent.checked = false;
  clearErrors();
}

function openTicket(code) {
  const totals = calculateTotal({
    ticketCount: state.tickets,
    rentalsBySize: selectedRentals()
  });
  const entries = Object.entries(state.rentals)
    .filter(([, qty]) => qty > 0)
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const rentalValue = entries.length
    ? entries.map(([size, qty]) => `${size} — ${pairs(qty)}`).join(', ')
    : 'нет';

  const rows = [
    ['Дата', formatRuDate(state.date)],
    ['Сеанс', `${state.session}–${endTime(state.session)}`],
    ['Билеты на лёд', `${state.tickets} × ${money(PRICES.ticket)}`],
    ['Прокат', rentalValue],
    ['Оплата', 'на кассе перед сеансом']
  ];

  if (els.ticketCode) els.ticketCode.textContent = code;
  if (els.ticketTotal) els.ticketTotal.textContent = money(totals.total);
  if (els.ticketMeta) {
    els.ticketMeta.replaceChildren();
    for (const [label, value] of rows) {
      const row = el('div');
      row.append(el('dt', null, label));
      row.append(el('dd', null, value));
      els.ticketMeta.append(row);
    }
  }

  if (!els.dialog) return;
  // Пока билет открыт, мобильная панель скрыта.
  document.body.classList.add('is-dialog-open');
  if (typeof els.dialog.showModal === 'function') {
    if (!els.dialog.open) els.dialog.showModal();
  } else {
    els.dialog.setAttribute('open', '');
  }

  // showModal() сам фокусирует первый focusable-элемент — кнопку «Готово» внизу,
  // из-за чего на низких экранах верх диалога уезжает за границу. Ставим фокус
  // на сам диалог (tabindex="-1") и возвращаем прокрутку в начало.
  try {
    els.dialog.focus({ preventScroll: true });
  } catch {
    try {
      els.dialog.focus();
    } catch {
      /* фокус не критичен для открытия билета */
    }
  }
  els.dialog.scrollTop = 0;
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (els.dialog && els.dialog.open) els.dialog.scrollTop = 0;
    });
  }
}

function closeTicket() {
  document.body.classList.remove('is-dialog-open');
  if (!els.dialog) return;
  if (typeof els.dialog.close === 'function' && els.dialog.open) els.dialog.close();
  else els.dialog.removeAttribute('open');
}

async function handleSubmit(event) {
  event.preventDefault();
  if (state.submitting) return;

  const booking = {
    ticketCount: state.tickets,
    date: state.date,
    session: state.session,
    allowedDates: state.dates,
    rentalsBySize: selectedRentals(),
    inventory: state.inventory,
    name: els.name ? els.name.value : '',
    phone: els.phone ? els.phone.value : '',
    consent: Boolean(els.consent && els.consent.checked)
  };

  const errors = validateBooking(booking);
  if (errors.length) {
    showErrors(errors);
    return;
  }

  setSubmitting(true);
  clearErrors();

  try {
    // Повторное чтение: в другой вкладке остатки могли измениться.
    const fresh = readInventory(storage, state.inventory);
    state.inventory = fresh;

    const reserved = reserveRentals(fresh, state.date, state.session, booking.rentalsBySize);
    if (!reserved.ok) {
      state.inventory = readInventory(storage, fresh);
      renderSizes();
      renderSummary();
      showErrors([reserved.error]);
      return;
    }

    if (!writeInventory(storage, reserved.inventory)) {
      showErrors([
        {
          field: 'storage',
          message: 'Браузер не дал сохранить бронь. Проверьте настройки приватности и попробуйте снова.'
        }
      ]);
      return;
    }

    state.inventory = reserved.inventory;
    const code = createBookingCode();
    announce(`Бронь ${code} создана`);
    openTicket(code);
    renderSizes();
    renderSummary();
  } finally {
    setSubmitting(false);
  }
}

/* ---------- События ---------- */

function bind() {
  if (els.ticketMinus) {
    els.ticketMinus.addEventListener('click', () => {
      if (state.tickets <= 1) return;
      state.tickets -= 1;
      const removed = trimRentalsToTickets();
      if (removed > 0) {
        announce(`Билетов стало меньше — убрали ${pairs(removed)} проката.`);
      }
      renderTickets();
      renderSizes();
      renderSummary();
    });
  }

  if (els.ticketPlus) {
    els.ticketPlus.addEventListener('click', () => {
      state.tickets += 1;
      renderTickets();
      renderSizes();
      renderSummary();
    });
  }

  if (els.rentalToggle) {
    els.rentalToggle.addEventListener('change', () => {
      state.rentalOn = els.rentalToggle.checked;
      if (!state.rentalOn) state.rentals = {};
      renderSizes();
      renderSummary();
      announce(
        state.rentalOn
          ? 'Прокат включён — выберите размеры коньков.'
          : 'Прокат отключён — только билеты на лёд.'
      );
    });
  }

  if (els.phone) {
    els.phone.addEventListener('input', handlePhoneInput);
  }

  if (els.form) {
    els.form.addEventListener('submit', handleSubmit);
  }

  if (els.ticketDone) {
    els.ticketDone.addEventListener('click', closeTicket);
  }

  if (els.dialog) {
    els.dialog.addEventListener('close', () => {
      document.body.classList.remove('is-dialog-open');
      resetForm();
      renderAll();
      if (els.submit) els.submit.focus();
    });
  }

  window.addEventListener(
    'storage',
    (event) => {
      if (event.key !== null && event.key !== INVENTORY_STORAGE_KEY) return;
      state.inventory = readInventory(storage, state.inventory);
      renderSessions();
      renderSizes();
      renderSummary();
      announce('Остатки обновлены в другой вкладке.');
    },
    { passive: true }
  );

  if (els.header) {
    const onScroll = () => els.header.classList.toggle('is-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }
}

/* ---------- Мобильная панель ---------- */

function prefersReducedMotion() {
  return Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function setupMobileBar() {
  const bar = els.mobileBar;
  if (!bar) return;

  // Пока пользователь заполняет форму, панель не мешает клавиатуре.
  if (els.form) {
    els.form.addEventListener('focusin', () => {
      document.body.classList.add('is-form-focused');
    });
    els.form.addEventListener('focusout', (event) => {
      const next = event.relatedTarget;
      if (next && els.form.contains(next)) return;
      document.body.classList.remove('is-form-focused');
    });
  }

  // Кнопка только прокручивает к форме и ставит фокус — без отправки.
  if (els.mobileCheckout) {
    els.mobileCheckout.addEventListener('click', () => {
      const target = els.name || els.form;
      if (!target) return;
      target.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'center'
      });
      if (typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    });
  }

  const booking = document.getElementById('booking');
  const summary = document.querySelector('.summary');

  // Без IntersectionObserver панель просто не показываем.
  if (!('IntersectionObserver' in window) || !booking) {
    bar.classList.remove('is-visible');
    return;
  }

  let bookingVisible = false;
  let summaryVisible = false;

  const update = () => {
    bar.classList.toggle('is-visible', bookingVisible && !summaryVisible);
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.target === booking) bookingVisible = entry.isIntersecting;
        else if (entry.target === summary) summaryVisible = entry.isIntersecting;
      }
      update();
    },
    { threshold: 0 }
  );

  observer.observe(booking);
  if (summary) observer.observe(summary);
}

/* ---------- Старт ---------- */

function start() {
  if (!els.dateTabs || !els.sessionGrid || !els.sizeGrid) {
    console.warn('Разметка бронирования не найдена — скрипт остановлен.');
    return;
  }
  if (!persistent && els.storageWarn) els.storageWarn.hidden = false;
  initInventory();
  bind();
  renderAll();
  setupMobileBar();
}

start();
