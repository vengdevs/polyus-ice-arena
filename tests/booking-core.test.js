// Тесты чистого ядра бронирования (node:test, без зависимостей).
// Запуск: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SESSION_TIMES,
  SKATE_SIZES,
  MAX_RENTAL_PER_SIZE,
  PRICES,
  getLocalDate,
  getBookingDates,
  createInitialInventory,
  inventoryKey,
  seededStock,
  getRentalCount,
  calculateTotal,
  validateBooking,
  reserveRentals,
  readInventory,
  writeInventory,
  commitBooking
} from '../js/booking-core.js';

// ---------- Фейковые хранилища ----------

// Хранилище на Map с интерфейсом localStorage
function createFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    _map: map
  };
}

// Хранилище, у которого запись всегда падает (квота, приватный режим и т. п.)
function createThrowingStorage(initial = {}) {
  const base = createFakeStorage(initial);
  return {
    ...base,
    setItem() {
      throw new Error('QuotaExceededError');
    }
  };
}

// ---------- Общие данные ----------

const NOW = new Date(2026, 11, 12, 12, 0);
const ALLOWED_DATES = getBookingDates(NOW);
const FIRST_DATE = ALLOWED_DATES[0];

function makeInventory() {
  return createInitialInventory({
    dates: ALLOWED_DATES,
    sessions: SESSION_TIMES,
    sizes: SKATE_SIZES
  });
}

function validBooking(overrides = {}) {
  return {
    date: FIRST_DATE,
    session: '18:00',
    ticketCount: 2,
    rentalsBySize: { 38: 1 },
    name: 'Анна',
    phone: '+7 (495) 120-16-21',
    consent: true,
    inventory: makeInventory(),
    allowedDates: ALLOWED_DATES,
    ...overrides
  };
}

function hasField(errors, field) {
  return Array.isArray(errors) && errors.some((error) => error && error.field === field);
}

// ---------- 1) seededStock ----------

test('seededStock: детерминирован, диапазон 8..20, значения различаются', () => {
  const key = '2026-12-12|18:00|38';
  assert.equal(seededStock(key), seededStock(key));

  const values = new Set();
  for (const date of ['2026-12-12', '2026-12-13', '2027-01-01']) {
    for (const session of SESSION_TIMES) {
      for (const size of SKATE_SIZES) {
        const value = seededStock(`${date}|${session}|${size}`);
        assert.ok(Number.isInteger(value), `не целое: ${value}`);
        assert.ok(value >= 8 && value <= 20, `вне диапазона: ${value}`);
        values.add(value);
      }
    }
  }
  assert.ok(values.size > 1, 'разные ключи должны давать разные значения');
});

// ---------- 2) getLocalDate / getBookingDates ----------

test('getLocalDate: локальная дата без UTC-сдвига', () => {
  assert.equal(getLocalDate(new Date(2026, 0, 1, 0, 30)), '2026-01-01');
});

test('getLocalDate и getBookingDates: переход года', () => {
  const lateEvening = new Date(2025, 11, 31, 23, 30);
  assert.equal(getLocalDate(lateEvening), '2025-12-31');
  assert.deepEqual(getBookingDates(lateEvening), ['2025-12-31', '2026-01-01']);
});

// ---------- 3) createInitialInventory ----------

test('createInitialInventory: количество ключей, диапазон значений, формат ключа', () => {
  const inventory = makeInventory();
  const keys = Object.keys(inventory);

  assert.equal(keys.length, ALLOWED_DATES.length * SESSION_TIMES.length * SKATE_SIZES.length);

  for (const value of Object.values(inventory)) {
    assert.ok(Number.isInteger(value), `не целое: ${value}`);
    assert.ok(value >= 8 && value <= MAX_RENTAL_PER_SIZE, `вне диапазона: ${value}`);
  }

  assert.equal(inventoryKey('2026-12-12', '16:00', 38), '2026-12-12|16:00|38');

  const keyPattern = /^\d{4}-\d{2}-\d{2}\|\d{2}:\d{2}\|\d+$/;
  for (const key of keys) {
    assert.match(key, keyPattern);
  }

  for (const date of ALLOWED_DATES) {
    for (const session of SESSION_TIMES) {
      for (const size of SKATE_SIZES) {
        assert.ok(inventoryKey(date, session, size) in inventory);
      }
    }
  }
});

// ---------- 4) getRentalCount / calculateTotal ----------

test('getRentalCount и calculateTotal: 3 билета и 3 пары проката', () => {
  const rentalsBySize = { 38: 1, 42: 2 };
  assert.equal(getRentalCount(rentalsBySize), 3);

  const totals = calculateTotal({ ticketCount: 3, rentalsBySize });
  assert.equal(totals.ticketsSum, 1500);
  assert.equal(totals.rentalsSum, 900);
  assert.equal(totals.total, 2400);
  assert.equal(totals.ticketsSum, 3 * PRICES.ticket);
});

// ---------- 5) validateBooking ----------

test('validateBooking: корректная бронь не даёт ошибок', () => {
  assert.deepEqual(validateBooking(validBooking()), []);
});

test('validateBooking: нет билетов', () => {
  const errors = validateBooking(validBooking({ ticketCount: 0, rentalsBySize: {} }));
  assert.ok(hasField(errors, 'ticketCount'));
});

test('validateBooking: прокатов больше, чем билетов', () => {
  const errors = validateBooking(validBooking({ ticketCount: 1, rentalsBySize: { 38: 2 } }));
  assert.ok(hasField(errors, 'rental'));
});

test('validateBooking: размер больше остатка', () => {
  const inventory = makeInventory();
  inventory[inventoryKey(FIRST_DATE, '18:00', 40)] = 1;
  const errors = validateBooking(
    validBooking({ inventory, ticketCount: 5, rentalsBySize: { 40: 2 } })
  );
  assert.ok(hasField(errors, 'rental'));
});

test('validateBooking: некорректный телефон', () => {
  const errors = validateBooking(validBooking({ phone: '12345' }));
  assert.ok(hasField(errors, 'phone'));
});

test('validateBooking: пустое имя', () => {
  const errors = validateBooking(validBooking({ name: '   ' }));
  assert.ok(hasField(errors, 'name'));
});

test('validateBooking: нет согласия', () => {
  const errors = validateBooking(validBooking({ consent: false }));
  assert.ok(hasField(errors, 'consent'));
});

test('validateBooking: дата вне разрешённых', () => {
  const errors = validateBooking(validBooking({ date: '2020-01-01' }));
  assert.ok(hasField(errors, 'date'));
});

// ---------- 6) reserveRentals ----------

test('reserveRentals: уменьшает только нужные ключи и не мутирует исходник', () => {
  const inventory = makeInventory();
  const snapshot = structuredClone(inventory);

  const result = reserveRentals(inventory, FIRST_DATE, '18:00', { 38: 1, 42: 2 });
  assert.equal(result.ok, true);
  assert.notEqual(result.inventory, inventory);
  assert.deepEqual(inventory, snapshot);

  const key38 = inventoryKey(FIRST_DATE, '18:00', 38);
  const key42 = inventoryKey(FIRST_DATE, '18:00', 42);
  assert.equal(result.inventory[key38], snapshot[key38] - 1);
  assert.equal(result.inventory[key42], snapshot[key42] - 2);

  for (const key of Object.keys(snapshot)) {
    if (key === key38 || key === key42) continue;
    assert.equal(result.inventory[key], snapshot[key], `изменён лишний ключ ${key}`);
  }
});

test('reserveRentals: отказ, если пар не хватает', () => {
  const inventory = makeInventory();
  const key = inventoryKey(FIRST_DATE, '18:00', 44);
  inventory[key] = 1;
  const snapshot = structuredClone(inventory);

  const result = reserveRentals(inventory, FIRST_DATE, '18:00', { 44: 3 });
  assert.equal(result.ok, false);
  assert.equal(result.error.field, 'rental');
  assert.deepEqual(inventory, snapshot);
});

// ---------- 7) readInventory ----------

test('readInventory: битый JSON возвращает копию fallback', () => {
  const fallback = { [inventoryKey(FIRST_DATE, '16:00', 36)]: 12 };
  const storage = createFakeStorage({ [INVENTORY_KEY()]: '{не json' });

  const result = readInventory(storage, fallback);
  assert.deepEqual(result, fallback);
  assert.notEqual(result, fallback);
});

test('readInventory: корректный JSON читается обратно', () => {
  const storage = createFakeStorage();
  const inventory = makeInventory();
  assert.equal(writeInventory(storage, inventory), true);
  assert.deepEqual(readInventory(storage, {}), inventory);
});

test('readInventory: нечисловой мусор отбрасывается', () => {
  const goodKey = inventoryKey(FIRST_DATE, '17:00', 39);
  const storage = createFakeStorage({
    [INVENTORY_KEY()]: JSON.stringify({
      [goodKey]: 7,
      [inventoryKey(FIRST_DATE, '17:00', 40)]: 'много',
      [inventoryKey(FIRST_DATE, '17:00', 41)]: null,
      [inventoryKey(FIRST_DATE, '17:00', 42)]: { pairs: 3 }
    })
  });

  const result = readInventory(storage, {});
  assert.equal(result[goodKey], 7);
  for (const value of Object.values(result)) {
    assert.equal(typeof value, 'number');
    assert.ok(Number.isFinite(value));
  }
  assert.equal(result[inventoryKey(FIRST_DATE, '17:00', 40)], undefined);
  assert.equal(result[inventoryKey(FIRST_DATE, '17:00', 41)], undefined);
  assert.equal(result[inventoryKey(FIRST_DATE, '17:00', 42)], undefined);
});

// ---------- 8) writeInventory / commitBooking ----------

test('writeInventory: false, если storage бросает исключение', () => {
  assert.equal(writeInventory(createThrowingStorage(), makeInventory()), false);
});

test('commitBooking: при ошибке записи не возвращает ok', () => {
  const inventory = makeInventory();
  const snapshot = structuredClone(inventory);

  const result = commitBooking({
    storage: createThrowingStorage(),
    inventory,
    booking: {
      date: FIRST_DATE,
      session: '18:00',
      ticketCount: 2,
      rentalsBySize: { 38: 1 }
    }
  });

  assert.equal(result.ok, false);
  assert.ok(result.error);
  assert.deepEqual(inventory, snapshot);
});

// Ключ хранилища берём из модуля динамически, чтобы тесты не зависели от его значения
import { INVENTORY_STORAGE_KEY } from '../js/booking-core.js';
function INVENTORY_KEY() {
  return INVENTORY_STORAGE_KEY;
}
