/**
 * booking-core.js — чистые функции бронирования катка «Полюс».
 * Без DOM, без зависимостей, без побочных эффектов при импорте.
 */

/** Время начала сеансов (каждый по 60 минут, последний до 21:00). */
export const SESSION_TIMES = ['16:00', '17:00', '18:00', '19:00', '20:00'];

/** Длительность сеанса в минутах. */
export const SESSION_DURATION_MIN = 60;

/** Размеры коньков 34..46 включительно. */
export const SKATE_SIZES = Array.from({ length: 13 }, (_, i) => 34 + i);

/** Цены в рублях: лёд за человека, прокат за пару. */
export const PRICES = Object.freeze({ ticket: 500, rental: 300 });

/** Максимум пар одного размера на один сеанс. */
export const MAX_RENTAL_PER_SIZE = 20;

/** Ключ хранения остатков в localStorage. */
export const INVENTORY_STORAGE_KEY = 'polyus-ice-inventory-v1';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PHONE_DIGITS_RE = /^(?:\+?7|8)\d{10}$/;
const PHONE_ALLOWED_RE = /^[\d\s()+-]+$/;

/**
 * Локальная дата в формате YYYY-MM-DD (без UTC-сдвига).
 * @param {Date} [d]
 * @returns {string}
 */
export function getLocalDate(d = new Date()) {
  const y = String(d.getFullYear()).padStart(4, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Даты, доступные для брони: сегодня и завтра.
 * @param {Date} [now]
 * @returns {string[]}
 */
export function getBookingDates(now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return [getLocalDate(now), getLocalDate(tomorrow)];
}

/**
 * Разбирает 'YYYY-MM-DD' как локальную дату.
 * @param {string} iso
 * @returns {Date|null}
 */
function parseLocalDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date;
}

/**
 * Русская дата: '12 декабря, пятница'.
 * @param {string} iso
 * @returns {string}
 */
export function formatRuDate(iso) {
  const date = parseLocalDate(iso);
  if (!date) return String(iso);
  const parts = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    weekday: 'long'
  }).formatToParts(date);
  const pick = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  const day = pick('day');
  const month = pick('month');
  const weekday = pick('weekday');
  if (day && month && weekday) return `${day} ${month}, ${weekday}`;
  return parts.map((p) => p.value).join('');
}

/**
 * Хэш FNV-1a, неотрицательный 32-битный int.
 * @param {string} str
 * @returns {number}
 */
export function hashString(str) {
  const s = String(str);
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Детерминированный стартовый остаток 8..20.
 * @param {string} key
 * @returns {number}
 */
export function seededStock(key) {
  return 8 + (hashString(key) % 13);
}

/**
 * Ключ остатка: 'дата|сеанс|размер'.
 * @param {string} date
 * @param {string} session
 * @param {number|string} size
 * @returns {string}
 */
export function inventoryKey(date, session, size) {
  return `${date}|${session}|${size}`;
}

/**
 * Начальные остатки для набора дат, сеансов и размеров.
 * @param {{dates: string[], sessions?: string[], sizes?: number[]}} params
 * @returns {Record<string, number>}
 */
export function createInitialInventory({ dates = [], sessions = SESSION_TIMES, sizes = SKATE_SIZES } = {}) {
  const result = {};
  for (const date of dates) {
    for (const session of sessions) {
      for (const size of sizes) {
        const key = inventoryKey(date, session, size);
        result[key] = Math.min(MAX_RENTAL_PER_SIZE, seededStock(key));
      }
    }
  }
  return result;
}

/**
 * Остаток пар по ключу; 0, если данных нет.
 * @param {Record<string, number>} inventory
 * @param {string} date
 * @param {string} session
 * @param {number|string} size
 * @returns {number}
 */
export function getAvailable(inventory, date, session, size) {
  if (!inventory || typeof inventory !== 'object') return 0;
  const value = inventory[inventoryKey(date, session, size)];
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, value);
}

/**
 * Сумма выбранных пар проката.
 * @param {Record<string, number>} [rentalsBySize]
 * @returns {number}
 */
export function getRentalCount(rentalsBySize) {
  if (!rentalsBySize || typeof rentalsBySize !== 'object') return 0;
  return Object.values(rentalsBySize).reduce((sum, n) => {
    const v = Number(n);
    return Number.isFinite(v) ? sum + v : sum;
  }, 0);
}

/**
 * Расчёт стоимости.
 * @param {{ticketCount?: number, rentalsBySize?: Record<string, number>}} params
 * @returns {{ticketsSum: number, rentalsSum: number, total: number}}
 */
export function calculateTotal({ ticketCount = 0, rentalsBySize = {} } = {}) {
  const tickets = Number.isFinite(Number(ticketCount)) ? Number(ticketCount) : 0;
  const ticketsSum = tickets * PRICES.ticket;
  const rentalsSum = getRentalCount(rentalsBySize) * PRICES.rental;
  return { ticketsSum, rentalsSum, total: ticketsSum + rentalsSum };
}

/**
 * Нормализует телефон к '+7XXXXXXXXXX' (или возвращает цифры как есть).
 * @param {string} value
 * @returns {string}
 */
export function normalizePhone(value) {
  const digits = String(value == null ? '' : value).replace(/\D/g, '');
  if (digits.length === 11 && (digits[0] === '7' || digits[0] === '8')) {
    return `+7${digits.slice(1)}`;
  }
  if (digits.length === 10) return `+7${digits}`;
  return digits;
}

/**
 * Проверка телефона: +7/7/8 и ровно 10 цифр.
 * @param {string} value
 * @returns {boolean}
 */
export function isValidPhone(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw || !PHONE_ALLOWED_RE.test(raw)) return false;
  if (raw.indexOf('+') > 0 || (raw.match(/\+/g) || []).length > 1) return false;
  const compact = raw.replace(/[\s()-]/g, '');
  return PHONE_DIGITS_RE.test(compact);
}

/**
 * Валидация брони.
 * @param {object} params
 * @returns {{field: string, message: string}[]}
 */
export function validateBooking({
  ticketCount,
  date,
  session,
  allowedDates,
  rentalsBySize = {},
  inventory,
  name,
  phone,
  consent
} = {}) {
  const errors = [];
  const tickets = Number(ticketCount);

  if (!Number.isInteger(tickets) || tickets < 1) {
    errors.push({ field: 'ticketCount', message: 'Выберите хотя бы один билет' });
  }

  if (!Array.isArray(allowedDates) || !allowedDates.includes(date)) {
    errors.push({ field: 'date', message: 'Бронь доступна только на сегодня и завтра' });
  }

  if (!SESSION_TIMES.includes(session)) {
    errors.push({ field: 'session', message: 'Выберите сеанс' });
  }

  const rentals = rentalsBySize && typeof rentalsBySize === 'object' ? rentalsBySize : {};
  let rentalStructureOk = true;
  for (const [size, qty] of Object.entries(rentals)) {
    const sizeNum = Number(size);
    const n = Number(qty);
    if (!SKATE_SIZES.includes(sizeNum)) {
      errors.push({ field: 'rental', message: `Размера ${size} нет в прокате` });
      rentalStructureOk = false;
      continue;
    }
    if (typeof qty !== 'number' || !Number.isInteger(n) || n < 0) {
      errors.push({ field: 'rental', message: `Некорректное количество пар размера ${size}` });
      rentalStructureOk = false;
    }
  }

  if (rentalStructureOk) {
    const rentalCount = getRentalCount(rentals);
    if (Number.isInteger(tickets) && rentalCount > tickets) {
      errors.push({ field: 'rental', message: 'Прокат не может быть больше количества билетов' });
    }
    for (const [size, qty] of Object.entries(rentals)) {
      if (qty <= 0) continue;
      const available = getAvailable(inventory, date, session, size);
      if (qty > available) {
        errors.push({
          field: 'rental',
          message: available > 0
            ? `Размер ${size}: осталось только ${available} пар`
            : `Размер ${size} на этот сеанс закончился`
        });
      }
    }
  }

  if (String(name == null ? '' : name).trim().length < 2) {
    errors.push({ field: 'name', message: 'Укажите имя — не короче 2 символов' });
  }

  if (!isValidPhone(phone)) {
    errors.push({ field: 'phone', message: 'Введите телефон в формате +7 (XXX) XXX-XX-XX' });
  }

  if (consent !== true) {
    errors.push({ field: 'consent', message: 'Нужно согласие на обработку данных' });
  }

  return errors;
}

/**
 * Резервирует прокат: возвращает новый объект остатков, исходный не меняет.
 * @param {Record<string, number>} inventory
 * @param {string} date
 * @param {string} session
 * @param {Record<string, number>} rentalsBySize
 * @returns {{ok: true, inventory: Record<string, number>} | {ok: false, error: {field: string, message: string}}}
 */
export function reserveRentals(inventory, date, session, rentalsBySize) {
  const source = inventory && typeof inventory === 'object' ? inventory : {};
  const rentals = rentalsBySize && typeof rentalsBySize === 'object' ? rentalsBySize : {};
  const updates = {};

  for (const [size, qty] of Object.entries(rentals)) {
    const n = Number(qty);
    if (!Number.isInteger(n) || n < 0) {
      return { ok: false, error: { field: 'rental', message: `Некорректное количество пар размера ${size}` } };
    }
    if (n === 0) continue;
    const available = getAvailable(source, date, session, size);
    if (n > available) {
      return {
        ok: false,
        error: {
          field: 'rental',
          message: available > 0
            ? `Пока вы выбирали, размер ${size} разобрали: осталось ${available} пар`
            : `Пока вы выбирали, размер ${size} закончился`
        }
      };
    }
    updates[inventoryKey(date, session, size)] = available - n;
  }

  return { ok: true, inventory: { ...source, ...updates } };
}

/**
 * Код брони вида KAT-XXXXXX.
 * @param {() => number} [random]
 * @returns {string}
 */
export function createBookingCode(random = Math.random) {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    const r = Number(random());
    const safe = Number.isFinite(r) ? Math.min(Math.max(r, 0), 0.999999999) : 0;
    code += CODE_ALPHABET[Math.floor(safe * CODE_ALPHABET.length)];
  }
  return `KAT-${code}`;
}

/**
 * Копия объекта остатков только с корректными значениями.
 * @param {unknown} obj
 * @returns {Record<string, number>}
 */
function sanitizeInventory(obj) {
  const result = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return result;
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      result[key] = Math.floor(value);
    }
  }
  return result;
}

/**
 * Безопасное чтение остатков из storage.
 * @param {{getItem: (k: string) => string|null}} storage
 * @param {Record<string, number>} [fallback]
 * @returns {Record<string, number>}
 */
export function readInventory(storage, fallback = {}) {
  try {
    const raw = storage.getItem(INVENTORY_STORAGE_KEY);
    if (raw == null) return { ...fallback };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...fallback };
    return sanitizeInventory(parsed);
  } catch {
    return { ...fallback };
  }
}

/**
 * Безопасная запись остатков.
 * @param {{setItem: (k: string, v: string) => void}} storage
 * @param {Record<string, number>} inventory
 * @returns {boolean}
 */
export function writeInventory(storage, inventory) {
  try {
    storage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(inventory));
    return true;
  } catch {
    return false;
  }
}

/**
 * Полный цикл брони: валидация → резерв → запись.
 * @param {{storage: object, inventory: Record<string, number>, booking: object}} params
 * @returns {{ok: true, inventory: Record<string, number>, code: string} | {ok: false, error: {field: string, message: string}}}
 */
export function commitBooking({ storage, inventory, booking } = {}) {
  const data = booking || {};
  const errors = validateBooking({ ...data, inventory });
  if (errors.length > 0) return { ok: false, error: errors[0] };

  const reserved = reserveRentals(inventory, data.date, data.session, data.rentalsBySize || {});
  if (!reserved.ok) return reserved;

  if (!writeInventory(storage, reserved.inventory)) {
    return {
      ok: false,
      error: { field: 'storage', message: 'Не удалось сохранить бронь в этом браузере. Попробуйте ещё раз.' }
    };
  }

  return { ok: true, inventory: reserved.inventory, code: createBookingCode() };
}

/**
 * Хранилище в памяти (фолбэк, когда localStorage недоступен).
 * @returns {{getItem: Function, setItem: Function, removeItem: Function}}
 */
export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(String(key)) ? map.get(String(key)) : null;
    },
    setItem(key, value) {
      map.set(String(key), String(value));
    },
    removeItem(key) {
      map.delete(String(key));
    }
  };
}

/**
 * Выбор хранилища: localStorage при доступности, иначе память.
 * @returns {{storage: object, persistent: boolean}}
 */
export function getStorage() {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return { storage: createMemoryStorage(), persistent: false };
    const probeKey = `${INVENTORY_STORAGE_KEY}-probe`;
    ls.setItem(probeKey, '1');
    ls.removeItem(probeKey);
    return { storage: ls, persistent: true };
  } catch {
    return { storage: createMemoryStorage(), persistent: false };
  }
}
