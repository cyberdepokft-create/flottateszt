(function () {
const STATE_KEY = 'shared-state';


function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function makeLocalStore(namespace) {
  const storageKey = `fleet_local_backend::${namespace}`;

  function readBucket() {
    try {
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function writeBucket(bucket) {
    localStorage.setItem(storageKey, JSON.stringify(bucket));
  }

  function nextEtag() {
    return `${namespace}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  return {
    async getWithMetadata(key) {
      const bucket = readBucket();
      const entry = bucket[key];
      if (!entry) return null;
      return { data: deepClone(entry.data), etag: entry.etag };
    },
    async setJSON(key, value, options = {}) {
      const bucket = readBucket();
      const entry = bucket[key] || null;
      if (options.onlyIfNew && entry) {
        return { modified: false, etag: entry.etag };
      }
      if (options.onlyIfMatch && (!entry || entry.etag !== options.onlyIfMatch)) {
        return { modified: false, etag: entry ? entry.etag : null };
      }
      const etag = nextEtag();
      bucket[key] = { data: deepClone(value), etag };
      writeBucket(bucket);
      return { modified: true, etag };
    },
    async get(key) {
      const bucket = readBucket();
      const entry = bucket[key];
      return entry ? deepClone(entry.data) : null;
    },
    async delete(key) {
      const bucket = readBucket();
      delete bucket[key];
      writeBucket(bucket);
    },
    async list(options = {}) {
      const prefix = String(options.prefix || '');
      const bucket = readBucket();
      return {
        blobs: Object.keys(bucket)
          .filter((key) => key.indexOf(prefix) === 0)
          .sort()
          .map((key) => ({ key }))
      };
    }
  };
}

function dataStore() {
  return makeLocalStore('data');
}

function sessionStore() {
  return makeLocalStore('sessions');
}

const ADMIN_USERNAME_HASH = '4c43ab50';
const ADMIN_PASSWORD_HASH = '350f51d4';
const DIRECT_CANCEL_GRACE_MS = 20000;
const EXPORT_VERSION = 'v16';
const GPS_MAX_POINTS_PER_USER = 600;
const GPS_MAX_AGE_MS = 1000 * 60 * 60 * 48;
const GPS_SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 14;
const GPS_SESSION_MAX_PER_USER = 40;
const DEPOT_LAT = 47.5818;
const DEPOT_LNG = 19.1558;
const DEPOT_RADIUS_METERS = 100;

const DEFAULT_CARS = [
  { id: 'car_1', name: 'Ford Transit', plate: 'RKT-421', type: 'Furgon' },
  { id: 'car_2', name: 'Renault Kangoo', plate: 'LXD-782', type: 'Kisteher' },
  { id: 'car_3', name: 'Opel Combo', plate: 'NVA-553', type: 'Kisbusz' }
];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function toDateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

function firstDayOfCurrentMonthKey() {
  const now = new Date();
  return toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
}

function todayKey() {
  return toDateKey(new Date());
}

function addDaysToDateKey(dateKey, amount) {
  const [year, month, day] = String(dateKey || '').split('-').map(Number);
  const date = new Date(year || 1970, (month || 1) - 1, day || 1);
  date.setDate(date.getDate() + Number(amount || 0));
  return toDateKey(date);
}

function previousDateKey(dateKey) {
  return addDaysToDateKey(dateKey, -1);
}

function nextDateKey(dateKey) {
  return addDaysToDateKey(dateKey, 1);
}

function dateKeyToMonthKey(dateKey) {
  return String(dateKey || '').slice(0, 7);
}

function addMonthsToMonthKey(monthKey, amount) {
  const [year, month] = String(monthKey || '').split('-').map(Number);
  const date = new Date(year || 1970, (month || 1) - 1 + Number(amount || 0), 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

function nextMonthKey(monthKey) {
  return addMonthsToMonthKey(monthKey, 1);
}

function enumerateDateKeys(startDate, endDate) {
  const dates = [];
  let cursor = String(startDate || '');
  const last = String(endDate || '');
  while (cursor && cursor <= last) {
    dates.push(cursor);
    cursor = nextDateKey(cursor);
  }
  return dates;
}

function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

function hashString(value) {
  let hash = 2166136261;
  const input = String(value == null ? '' : value);
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function uid(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sanitizeGpsPoint(candidate, userIds, carIds) {
  if (!candidate || typeof candidate !== 'object') return null;
  const userId = String(candidate.userId || '');
  const carId = String(candidate.carId || '');
  const lat = Number(candidate.lat);
  const lng = Number(candidate.lng);
  const accuracy = Number(candidate.accuracy);
  const speed = candidate.speed == null || candidate.speed === '' ? null : Number(candidate.speed);
  const heading = candidate.heading == null || candidate.heading === '' ? null : Number(candidate.heading);
  const recordedAt = String(candidate.recordedAt || candidate.createdAt || new Date().toISOString());
  const recordedTs = new Date(recordedAt).getTime();

  if (!userIds.has(userId) || !carIds.has(carId)) return null;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return null;
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 10000) return null;
  if (!Number.isFinite(recordedTs)) return null;

  return {
    id: String(candidate.id || uid('gps')),
    userId,
    carId,
    lat,
    lng,
    accuracy,
    speed: Number.isFinite(speed) ? speed : null,
    heading: Number.isFinite(heading) ? heading : null,
    recordedAt: new Date(recordedTs).toISOString(),
    createdAt: String(candidate.createdAt || new Date(recordedTs).toISOString())
  };
}

function pruneGpsReports(items) {
  const threshold = Date.now() - GPS_MAX_AGE_MS;
  const valid = (Array.isArray(items) ? items : []).slice().filter((item) => {
    const ts = new Date(item.recordedAt || item.createdAt || 0).getTime();
    return Number.isFinite(ts) && ts >= threshold;
  });

  valid.sort((a, b) => {
    const left = `${a.userId}_${a.recordedAt || ''}_${a.id}`;
    const right = `${b.userId}_${b.recordedAt || ''}_${b.id}`;
    return left.localeCompare(right);
  });

  const perUserCount = new Map();
  const kept = [];

  for (let i = valid.length - 1; i >= 0; i -= 1) {
    const item = valid[i];
    const count = perUserCount.get(item.userId) || 0;
    if (count >= GPS_MAX_POINTS_PER_USER) continue;
    perUserCount.set(item.userId, count + 1);
    kept.push(item);
  }

  kept.sort((a, b) => {
    const left = `${a.recordedAt || ''}_${a.id}`;
    const right = `${b.recordedAt || ''}_${b.id}`;
    return left.localeCompare(right);
  });

  return kept;
}


function roundKm(value) {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric * 10) / 10;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  if (![lat1, lng1, lat2, lng2].every((n) => Number.isFinite(Number(n)))) return Number.POSITIVE_INFINITY;
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function isDepotPoint(lat, lng) {
  return distanceMeters(Number(lat), Number(lng), DEPOT_LAT, DEPOT_LNG) <= DEPOT_RADIUS_METERS;
}

function sanitizeGpsSession(candidate, userIds, carIds) {
  if (!candidate || typeof candidate !== 'object') return null;
  const userId = String(candidate.userId || '');
  const carId = String(candidate.carId || '');
  const dateKey = String(candidate.dateKey || '');
  const status = candidate.status === 'stopped' ? 'stopped' : 'running';
  const phase = candidate.phase === 'business' ? 'business' : 'private';
  const startedAt = String(candidate.startedAt || candidate.createdAt || new Date().toISOString());
  const startedTs = new Date(startedAt).getTime();
  const stoppedAt = candidate.stoppedAt ? String(candidate.stoppedAt) : '';
  const lastRecordedAt = candidate.lastRecordedAt ? String(candidate.lastRecordedAt) : '';
  const numeric = (value) => {
    if (value == null || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  if (!userIds.has(userId) || !carIds.has(carId)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  if (!Number.isFinite(startedTs)) return null;

  const privateKm = roundKm(candidate.privateKm || 0);
  const businessKm = roundKm(candidate.businessKm || 0);
  const totalKm = roundKm(candidate.totalKm != null ? candidate.totalKm : privateKm + businessKm);

  return {
    id: String(candidate.id || uid('gpssess')),
    userId,
    carId,
    bookingId: String(candidate.bookingId || ''),
    dateKey,
    status,
    phase,
    startedAt: new Date(startedTs).toISOString(),
    stoppedAt,
    reachedDepotAt: candidate.reachedDepotAt ? String(candidate.reachedDepotAt) : '',
    returnedDepotAt: candidate.returnedDepotAt ? String(candidate.returnedDepotAt) : '',
    privateKm,
    businessKm,
    totalKm,
    pointCount: Math.max(0, Math.round(Number(candidate.pointCount || 0))),
    lastLat: numeric(candidate.lastLat),
    lastLng: numeric(candidate.lastLng),
    lastAccuracy: numeric(candidate.lastAccuracy),
    lastRecordedAt,
    isInDepot: Boolean(candidate.isInDepot),
    businessTripActive: Boolean(candidate.businessTripActive),
    completedWorkTrips: Math.max(0, Math.round(Number(candidate.completedWorkTrips || 0))),
    savedToReportAt: candidate.savedToReportAt ? String(candidate.savedToReportAt) : '',
    createdAt: String(candidate.createdAt || new Date(startedTs).toISOString()),
    updatedAt: String(candidate.updatedAt || candidate.stoppedAt || candidate.lastRecordedAt || new Date(startedTs).toISOString())
  };
}

function pruneGpsSessions(items) {
  const threshold = Date.now() - GPS_SESSION_MAX_AGE_MS;
  const valid = (Array.isArray(items) ? items : []).slice().filter((item) => {
    const ts = new Date(item.updatedAt || item.stoppedAt || item.startedAt || 0).getTime();
    return Number.isFinite(ts) && ts >= threshold;
  });

  valid.sort((a, b) => {
    const left = `${a.userId}_${a.startedAt || ''}_${a.id}`;
    const right = `${b.userId}_${b.startedAt || ''}_${b.id}`;
    return left.localeCompare(right);
  });

  const perUserCount = new Map();
  const kept = [];

  for (let i = valid.length - 1; i >= 0; i -= 1) {
    const item = valid[i];
    const count = perUserCount.get(item.userId) || 0;
    if (count >= GPS_SESSION_MAX_PER_USER) continue;
    perUserCount.set(item.userId, count + 1);
    kept.push(item);
  }

  kept.sort((a, b) => {
    const left = `${a.startedAt || ''}_${a.id}`;
    const right = `${b.startedAt || ''}_${b.id}`;
    return left.localeCompare(right);
  });

  return kept;
}

function activeGpsSessionForUser(state, userId, dateKey = todayKey()) {
  return (Array.isArray(state.gpsSessions) ? state.gpsSessions : []).find((item) => {
    return item.userId === userId && item.dateKey === dateKey && item.status === 'running';
  }) || null;
}

function applyGpsPointToSession(session, point) {
  if (!session || !point) return session;
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  const accuracy = Number(point.accuracy);
  const recordedAt = String(point.recordedAt || new Date().toISOString());
  const currentlyInDepot = isDepotPoint(lat, lng);

  if (Number.isFinite(session.lastLat) && Number.isFinite(session.lastLng)) {
    const segmentKm = distanceMeters(Number(session.lastLat), Number(session.lastLng), lat, lng) / 1000;
    const segmentReasonable = Number.isFinite(segmentKm) && segmentKm >= 0 && segmentKm <= 2.5;
    const accuracyOk = Number.isFinite(accuracy) && accuracy <= 120;
    if (segmentReasonable && accuracyOk) {
      if (session.phase === 'business') {
        session.businessKm = roundKm(Number(session.businessKm || 0) + segmentKm);
      } else {
        session.privateKm = roundKm(Number(session.privateKm || 0) + segmentKm);
      }
    }
  }

  if (session.phase === 'private' && currentlyInDepot) {
    session.phase = 'business';
    if (!session.reachedDepotAt) {
      session.reachedDepotAt = recordedAt;
    }
  }

  if (session.phase === 'business') {
    const wasInDepot = Boolean(session.isInDepot);
    if (wasInDepot && !currentlyInDepot) {
      session.businessTripActive = true;
    } else if (!wasInDepot && currentlyInDepot) {
      if (session.businessTripActive) {
        session.completedWorkTrips = Math.max(0, Math.round(Number(session.completedWorkTrips || 0))) + 1;
        session.businessTripActive = false;
      }
      session.returnedDepotAt = recordedAt;
    } else if (currentlyInDepot) {
      session.returnedDepotAt = recordedAt;
    }
  }

  session.isInDepot = currentlyInDepot;
  session.lastLat = lat;
  session.lastLng = lng;
  session.lastAccuracy = Number.isFinite(accuracy) ? accuracy : null;
  session.lastRecordedAt = recordedAt;
  session.pointCount = Math.max(0, Math.round(Number(session.pointCount || 0))) + 1;
  session.totalKm = roundKm(Number(session.privateKm || 0) + Number(session.businessKm || 0));
  session.updatedAt = recordedAt;
  return session;
}



function sanitizeDeliveryReport(candidate, userIds) {
  if (!candidate || typeof candidate !== 'object') return null;
  const userId = String(candidate.userId || '');
  const dateKey = String(candidate.dateKey || '');
  const rawRounds = Array.isArray(candidate.rounds) ? candidate.rounds : [];
  const rounds = rawRounds.map((item, index) => {
    const addressCount = Number(item && item.addressCount);
    if (!Number.isFinite(addressCount) || addressCount <= 0 || addressCount > 10000) return null;
    return {
      index: Number(item && item.index) || (index + 1),
      addressCount: Math.round(addressCount)
    };
  }).filter(Boolean).slice(0, 24);
  const roundAddressTotal = rounds.reduce((sum, item) => sum + item.addressCount, 0);
  const addressCount = candidate.addressCount == null || candidate.addressCount === ''
    ? roundAddressTotal
    : Number(candidate.addressCount);
  const deliveredCountRaw = candidate.deliveredCount == null || candidate.deliveredCount === ''
    ? addressCount
    : Number(candidate.deliveredCount);
  const kmManualRaw = candidate.kmManual == null || candidate.kmManual === '' ? null : Number(candidate.kmManual);
  const privateKmRaw = candidate.privateKm == null || candidate.privateKm === '' ? 0 : Number(candidate.privateKm);
  const businessKmRaw = candidate.businessKm == null || candidate.businessKm === '' ? 0 : Number(candidate.businessKm);
  const gpsTotalKmRaw = candidate.gpsTotalKm == null || candidate.gpsTotalKm === '' ? (privateKmRaw + businessKmRaw) : Number(candidate.gpsTotalKm);
  const gpsSessionCountRaw = candidate.gpsSessionCount == null || candidate.gpsSessionCount === '' ? 0 : Number(candidate.gpsSessionCount);
  const notes = String(candidate.notes || '').trim().slice(0, 800);
  const isClosed = Boolean(candidate.isClosed);
  const closedAt = candidate.closedAt ? String(candidate.closedAt) : '';

  if (!userIds.has(userId)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  if (!Number.isFinite(addressCount) || addressCount < 0 || addressCount > 10000) return null;
  if (!Number.isFinite(deliveredCountRaw) || deliveredCountRaw < 0 || deliveredCountRaw > 10000) return null;
  if (kmManualRaw != null && (!Number.isFinite(kmManualRaw) || kmManualRaw < 0 || kmManualRaw > 5000)) return null;
  if (!Number.isFinite(privateKmRaw) || privateKmRaw < 0 || privateKmRaw > 5000) return null;
  if (!Number.isFinite(businessKmRaw) || businessKmRaw < 0 || businessKmRaw > 5000) return null;
  if (!Number.isFinite(gpsTotalKmRaw) || gpsTotalKmRaw < 0 || gpsTotalKmRaw > 10000) return null;
  if (!Number.isFinite(gpsSessionCountRaw) || gpsSessionCountRaw < 0 || gpsSessionCountRaw > 1000) return null;

  return {
    id: String(candidate.id || uid('dreport')),
    userId,
    dateKey,
    addressCount: Math.round(addressCount),
    deliveredCount: Math.round(deliveredCountRaw),
    rounds,
    kmManual: kmManualRaw == null ? null : roundKm(kmManualRaw),
    privateKm: roundKm(privateKmRaw),
    businessKm: roundKm(businessKmRaw),
    gpsTotalKm: roundKm(gpsTotalKmRaw),
    gpsSessionCount: Math.round(gpsSessionCountRaw),
    gpsStartedAt: candidate.gpsStartedAt ? String(candidate.gpsStartedAt) : '',
    gpsStoppedAt: candidate.gpsStoppedAt ? String(candidate.gpsStoppedAt) : '',
    notes,
    isClosed,
    closedAt: isClosed ? (closedAt || String(candidate.updatedAt || new Date().toISOString())) : '',
    createdAt: String(candidate.createdAt || new Date().toISOString()),
    updatedAt: String(candidate.updatedAt || new Date().toISOString())
  };
}


function defaultState() {
  return {
    users: [
      {
        id: 'admin_builtin',
        displayName: 'Admin',
        role: 'admin',
        isBuiltInAdmin: true
      }
    ],
    cars: DEFAULT_CARS.slice(),
    bookings: [],
    cancellationRequests: [],
    cancellationResponses: [],
    gpsReports: [],
    gpsSessions: [],
    deliveryReports: [],
    settings: {
      openUntilMonth: currentMonthKey(),
      blockedDates: [],
      userMonthAccess: {}
    }
  };
}

function sortBookings(bookings) {
  bookings.sort((a, b) => {
    const left = `${a.startDate}_${a.endDate}_${a.createdAt || ''}_${a.id}`;
    const right = `${b.startDate}_${b.endDate}_${b.createdAt || ''}_${b.id}`;
    return left.localeCompare(right);
  });
}

function sortDateKeys(dateKeys) {
  dateKeys.sort((a, b) => String(a || '').localeCompare(String(b || '')));
}

function normalizePlate(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeCarPlateHistory(candidate, availableFrom, fallbackPlate) {
  const plateMap = new Map();
  const rawHistory = Array.isArray(candidate?.plateHistory) && candidate.plateHistory.length
    ? candidate.plateHistory
    : [{ plate: fallbackPlate, fromDate: availableFrom }];

  for (const entry of rawHistory) {
    const plate = normalizePlate(entry?.plate || fallbackPlate);
    let fromDate = String(entry?.fromDate || availableFrom).trim();
    if (!plate || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) continue;
    if (fromDate < availableFrom) {
      fromDate = availableFrom;
    }
    plateMap.set(fromDate, { plate, fromDate });
  }

  const normalized = Array.from(plateMap.values()).sort((a, b) => a.fromDate.localeCompare(b.fromDate));

  if (!normalized.length) {
    return [{ plate: normalizePlate(fallbackPlate), fromDate: availableFrom }];
  }

  if (normalized[0].fromDate > availableFrom) {
    normalized.unshift({
      plate: normalized[0].plate,
      fromDate: availableFrom
    });
  }

  return normalized;
}

function carAvailableFrom(car) {
  const availableFrom = String(car?.availableFrom || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(availableFrom)) {
    return availableFrom;
  }
  return firstDayOfCurrentMonthKey();
}

function carPlateAtDate(car, dateKey = todayKey()) {
  const history = Array.isArray(car?.plateHistory) ? car.plateHistory.slice() : [];
  history.sort((a, b) => String(a?.fromDate || '').localeCompare(String(b?.fromDate || '')));

  let fallback = normalizePlate(car?.plate || '');
  for (const entry of history) {
    if (!entry || !/^\d{4}-\d{2}-\d{2}$/.test(String(entry.fromDate || ''))) continue;
    if (entry.fromDate <= dateKey) {
      fallback = normalizePlate(entry.plate || fallback);
    } else {
      break;
    }
  }

  if (fallback) {
    return fallback;
  }

  const last = history[history.length - 1];
  return normalizePlate(last?.plate || '');
}

function currentCarPlate(car) {
  return carPlateAtDate(car, todayKey());
}

function normalizeAllowedUserIds(value, validUserIds = new Set()) {
  const result = [];
  const seen = new Set();
  for (const candidate of Array.isArray(value) ? value : []) {
    const userId = String(candidate || '');
    if (!userId || seen.has(userId)) continue;
    if (validUserIds.size && !validUserIds.has(userId)) continue;
    seen.add(userId);
    result.push(userId);
  }
  return result;
}

function carAllowedUserIds(car) {
  return normalizeAllowedUserIds(car?.allowedUserIds || []);
}

function carHasRestrictions(car) {
  return carAllowedUserIds(car).length > 0;
}

function userCanBookCar(car, userId) {
  const allowed = carAllowedUserIds(car);
  if (!allowed.length) return true;
  return allowed.includes(String(userId || ''));
}

function bookingOccupies(booking, dateKey) {
  return booking.startDate <= dateKey && booking.endDate >= dateKey;
}

function normalizeState(input) {
  const fallback = defaultState();
  const raw = input && typeof input === 'object' ? clone(input) : clone(fallback);

  const users = Array.isArray(raw.users) ? raw.users : [];
  const cars = Array.isArray(raw.cars) ? raw.cars : [];
  const bookings = Array.isArray(raw.bookings) ? raw.bookings : [];
  const cancellationRequests = Array.isArray(raw.cancellationRequests) ? raw.cancellationRequests : [];
  const cancellationResponses = Array.isArray(raw.cancellationResponses) ? raw.cancellationResponses : [];
  const rawGpsReports = Array.isArray(raw.gpsReports) ? raw.gpsReports : [];
  const rawGpsSessions = Array.isArray(raw.gpsSessions) ? raw.gpsSessions : [];
  const rawDeliveryReports = Array.isArray(raw.deliveryReports) ? raw.deliveryReports : [];
  const rawSettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};

  let openUntilMonth = String(rawSettings.openUntilMonth || '');
  const minimumOpenMonth = currentMonthKey();
  if (!/^\d{4}-\d{2}$/.test(openUntilMonth) || openUntilMonth < minimumOpenMonth) {
    openUntilMonth = minimumOpenMonth;
  }

  const normalizedUsers = [];
  const seenUsernames = new Set();
  let hasAdmin = false;

  for (const candidate of users) {
    if (!candidate || typeof candidate !== 'object') continue;

    if ((candidate.role === 'admin' || candidate.isBuiltInAdmin) && !hasAdmin) {
      normalizedUsers.push({
        id: 'admin_builtin',
        displayName: 'Admin',
        role: 'admin',
        isBuiltInAdmin: true
      });
      hasAdmin = true;
      continue;
    }

    if (candidate.role === 'admin' || candidate.isBuiltInAdmin) {
      continue;
    }

    const username = String(candidate.username || '').trim();
    const normalizedUsername = username.toLowerCase();
    const displayName = String(candidate.displayName || username).trim();
    const passwordHash = String(candidate.passwordHash || '').trim();

    if (!username || !displayName || !passwordHash) continue;
    if (seenUsernames.has(normalizedUsername)) continue;

    seenUsernames.add(normalizedUsername);
    normalizedUsers.push({
      id: String(candidate.id || uid('user')),
      displayName,
      username,
      passwordHash,
      role: 'user'
    });
  }

  if (!hasAdmin) {
    normalizedUsers.unshift({
      id: 'admin_builtin',
      displayName: 'Admin',
      role: 'admin',
      isBuiltInAdmin: true
    });
  }

  const normalizedCars = [];
  const rawCars = cars.length ? cars : fallback.cars;

  for (const candidate of rawCars) {
    if (!candidate || typeof candidate !== 'object') continue;
    const name = String(candidate.name || '').trim();
    const type = String(candidate.type || '').trim();
    const availableFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(candidate.availableFrom || '').trim())
      ? String(candidate.availableFrom || '').trim()
      : firstDayOfCurrentMonthKey();
    const fallbackPlate = normalizePlate(candidate.plate || '');
    const plateHistory = normalizeCarPlateHistory(candidate, availableFrom, fallbackPlate);
    const currentPlate = carPlateAtDate({ plate: fallbackPlate, plateHistory }, todayKey());

    if (!name || !type || !currentPlate) continue;

    normalizedCars.push({
      id: String(candidate.id || uid('car')),
      name,
      type,
      availableFrom,
      plate: currentPlate,
      plateHistory,
      allowedUserIds: normalizeAllowedUserIds(candidate.allowedUserIds || [])
    });
  }

  const finalCars = normalizedCars.length ? normalizedCars : clone(fallback.cars);
  const userIds = new Set(normalizedUsers.map((item) => item.id));
  const nonAdminUserIds = new Set(normalizedUsers.filter((item) => item.role !== 'admin').map((item) => item.id));
  finalCars.forEach((car) => {
    car.allowedUserIds = normalizeAllowedUserIds(car.allowedUserIds || [], nonAdminUserIds);
  });
  const carIds = new Set(finalCars.map((item) => item.id));

  const normalizedBookings = [];
  for (const candidate of bookings) {
    if (!candidate || typeof candidate !== 'object') continue;
    const startDate = String(candidate.startDate || '');
    const endDate = String(candidate.endDate || '');
    const userId = String(candidate.userId || '');
    const carId = String(candidate.carId || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) continue;
    if (endDate < startDate) continue;
    if (!userIds.has(userId) || !carIds.has(carId)) continue;
    normalizedBookings.push({
      id: String(candidate.id || uid('booking')),
      userId,
      carId,
      startDate,
      endDate,
      createdAt: String(candidate.createdAt || new Date().toISOString()),
      updatedAt: candidate.updatedAt ? String(candidate.updatedAt) : undefined,
      source: candidate.source === 'admin' ? 'admin' : 'public'
    });
  }

  sortBookings(normalizedBookings);

  const normalizedBlockedDates = [];
  const seenBlockedDates = new Set();
  for (const candidate of Array.isArray(rawSettings.blockedDates) ? rawSettings.blockedDates : []) {
    const dateKey = String(candidate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    if (seenBlockedDates.has(dateKey)) continue;
    seenBlockedDates.add(dateKey);
    normalizedBlockedDates.push(dateKey);
  }
  sortDateKeys(normalizedBlockedDates);

  for (const blockedDate of normalizedBlockedDates) {
    const affectedBookingIds = normalizedBookings
      .filter((booking) => bookingOccupies(booking, blockedDate))
      .map((booking) => booking.id);

    for (const bookingId of affectedBookingIds) {
      removeSingleDayFromBooking(normalizedBookings, bookingId, blockedDate);
    }
  }

  sortBookings(normalizedBookings);

  const normalizedUserMonthAccess = {};
  const rawUserMonthAccess = rawSettings.userMonthAccess && typeof rawSettings.userMonthAccess === 'object'
    ? rawSettings.userMonthAccess
    : {};

  for (const [userId, monthKey] of Object.entries(rawUserMonthAccess)) {
    const normalizedMonth = String(monthKey || '');
    if (!nonAdminUserIds.has(String(userId || ''))) continue;
    if (!/^\d{4}-\d{2}$/.test(normalizedMonth)) continue;
    if (normalizedMonth <= openUntilMonth) continue;
    normalizedUserMonthAccess[String(userId)] = normalizedMonth;
  }

  const normalizedCancellationRequests = [];
  const seenCancellationKeys = new Set();
  const bookingIds = new Set(normalizedBookings.map((item) => item.id));

  for (const candidate of cancellationRequests) {
    if (!candidate || typeof candidate !== 'object') continue;
    const bookingId = String(candidate.bookingId || '');
    const userId = String(candidate.userId || '');
    const carId = String(candidate.carId || '');
    const dateKey = String(candidate.dateKey || '');
    if (!bookingId || !bookingIds.has(bookingId)) continue;
    if (!userIds.has(userId) || !carIds.has(carId)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    if (seenBlockedDates.has(dateKey)) continue;

    const booking = normalizedBookings.find((item) => item.id === bookingId);
    if (!booking || booking.userId !== userId || booking.carId !== carId || !bookingOccupies(booking, dateKey)) {
      continue;
    }

    const uniqueKey = `${bookingId}_${dateKey}`;
    if (seenCancellationKeys.has(uniqueKey)) continue;
    seenCancellationKeys.add(uniqueKey);

    normalizedCancellationRequests.push({
      id: String(candidate.id || uid('cancel')),
      bookingId,
      userId,
      carId,
      dateKey,
      createdAt: String(candidate.createdAt || new Date().toISOString())
    });
  }

  normalizedCancellationRequests.sort((a, b) => {
    const left = `${a.dateKey}_${a.createdAt || ''}_${a.id}`;
    const right = `${b.dateKey}_${b.createdAt || ''}_${b.id}`;
    return left.localeCompare(right);
  });

  const normalizedCancellationResponses = [];
  const seenResponseKeys = new Set();

  for (const candidate of cancellationResponses) {
    if (!candidate || typeof candidate !== 'object') continue;
    const bookingId = String(candidate.bookingId || '');
    const userId = String(candidate.userId || '');
    const carId = String(candidate.carId || '');
    const dateKey = String(candidate.dateKey || '');
    const status = candidate.status === 'approved' ? 'approved' : 'rejected';
    const reason = String(candidate.reason || '').trim();
    if (!bookingId || !bookingIds.has(bookingId)) continue;
    if (!userIds.has(userId) || !carIds.has(carId)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const booking = normalizedBookings.find((item) => item.id === bookingId);
    if (!booking || booking.userId !== userId || booking.carId !== carId || !bookingOccupies(booking, dateKey)) continue;
    const uniqueKey = `${bookingId}_${dateKey}_${status}`;
    if (seenResponseKeys.has(uniqueKey)) continue;
    seenResponseKeys.add(uniqueKey);
    normalizedCancellationResponses.push({
      id: String(candidate.id || uid('cancelresp')),
      bookingId,
      userId,
      carId,
      dateKey,
      status,
      reason,
      createdAt: String(candidate.createdAt || new Date().toISOString()),
      respondedAt: String(candidate.respondedAt || candidate.createdAt || new Date().toISOString())
    });
  }

  normalizedCancellationResponses.sort((a, b) => {
    const left = `${a.respondedAt || ''}_${a.id}`;
    const right = `${b.respondedAt || ''}_${b.id}`;
    return right.localeCompare(left);
  });

  const normalizedGpsReports = pruneGpsReports(rawGpsReports
    .map((candidate) => sanitizeGpsPoint(candidate, userIds, carIds))
    .filter(Boolean));

  const normalizedGpsSessions = pruneGpsSessions(rawGpsSessions
    .map((candidate) => sanitizeGpsSession(candidate, userIds, carIds))
    .filter(Boolean));

  const deliveryMap = new Map();
  for (const candidate of rawDeliveryReports) {
    const report = sanitizeDeliveryReport(candidate, nonAdminUserIds);
    if (!report) continue;
    deliveryMap.set(`${report.userId}_${report.dateKey}`, report);
  }

  const normalizedDeliveryReports = Array.from(deliveryMap.values()).sort((a, b) => {
    const left = `${a.dateKey}_${a.userId}`;
    const right = `${b.dateKey}_${b.userId}`;
    return left.localeCompare(right);
  });

  return {
    users: normalizedUsers,
    cars: finalCars,
    bookings: normalizedBookings,
    cancellationRequests: normalizedCancellationRequests,
    cancellationResponses: normalizedCancellationResponses,
    gpsReports: normalizedGpsReports,
    gpsSessions: normalizedGpsSessions,
    deliveryReports: normalizedDeliveryReports,
    settings: {
      openUntilMonth,
      blockedDates: normalizedBlockedDates,
      userMonthAccess: normalizedUserMonthAccess
    }
  };
}

async function ensureState() {
  const existing = await dataStore().getWithMetadata(STATE_KEY, { type: 'json' });

  if (!existing) {
    const initial = normalizeState(defaultState());
    await dataStore().setJSON(STATE_KEY, initial, { onlyIfNew: true });
    const fresh = await dataStore().getWithMetadata(STATE_KEY, { type: 'json' });
    if (!fresh) {
      throw httpError(500, 'A központi adattár nem érhető el.');
    }
    return { state: normalizeState(fresh.data), etag: fresh.etag };
  }

  const normalized = normalizeState(existing.data);
  const same = JSON.stringify(normalized) === JSON.stringify(existing.data || {});

  if (!same) {
    const saved = await dataStore().setJSON(STATE_KEY, normalized, { onlyIfMatch: existing.etag });
    if (saved.modified) {
      return { state: normalized, etag: saved.etag };
    }
    const fresh = await dataStore().getWithMetadata(STATE_KEY, { type: 'json' });
    if (!fresh) {
      throw httpError(500, 'Az adatok frissítése nem sikerült.');
    }
    return { state: normalizeState(fresh.data), etag: fresh.etag };
  }

  return { state: normalized, etag: existing.etag };
}

function sessionKey(token) {
  return `session:${token}`;
}

async function createSession(userId) {
  const token = uid('token');
  const payload = {
    userId,
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  };
  await sessionStore().setJSON(sessionKey(token), payload);
  return token;
}

async function deleteSession(token) {
  if (!token) return;
  await sessionStore().delete(sessionKey(token));
}

async function getSessionRecord(token) {
  if (!token) return null;
  const record = await sessionStore().get(sessionKey(token), { type: 'json' });
  if (!record) return null;
  return record;
}

async function touchSession(token, session) {
  if (!token || !session) return;
  await sessionStore().setJSON(sessionKey(token), {
    ...session,
    lastSeenAt: new Date().toISOString()
  });
}

async function requireAuth(token) {
  const session = await getSessionRecord(token);
  if (!session || !session.userId) {
    throw httpError(401, 'A munkamenet lejárt. Jelentkezz be újra.');
  }

  const { state } = await ensureState();
  const user = state.users.find((item) => item.id === session.userId) || null;
  if (!user) {
    await deleteSession(token);
    throw httpError(401, 'A felhasználó már nem elérhető. Jelentkezz be újra.');
  }

  await touchSession(token, session);
  return { user, state };
}

async function requireAdmin(token) {
  const auth = await requireAuth(token);
  if (auth.user.role !== 'admin') {
    throw httpError(403, 'Ehhez admin jogosultság kell.');
  }
  return auth;
}

function shortUser(user) {
  return {
    id: user.id,
    displayName: user.displayName || user.username || (user.role === 'admin' ? 'Admin' : 'Felhasználó'),
    role: user.role,
    ...(user.role === 'user' && user.username ? { username: user.username } : {}),
    ...(user.isBuiltInAdmin ? { isBuiltInAdmin: true } : {})
  };
}

function userAccessibleOpenUntilMonth(settings, userId) {
  const globalMonth = String(settings?.openUntilMonth || currentMonthKey());
  const override = String(settings?.userMonthAccess?.[userId] || '');
  if (/^\d{4}-\d{2}$/.test(override) && override > globalMonth) {
    return override;
  }
  return globalMonth;
}

function buildClientState(fullState, sessionUser) {
  const isAdmin = sessionUser.role === 'admin';

  const users = fullState.users.map((item) => {
    if (isAdmin) {
      return shortUser(item);
    }
    return {
      id: item.id,
      displayName: item.displayName || (item.role === 'admin' ? 'Admin' : 'Felhasználó'),
      role: item.role
    };
  });

  const visibleCancellationRequests = (Array.isArray(fullState.cancellationRequests) ? fullState.cancellationRequests : [])
    .filter((item) => isAdmin || item.userId === sessionUser.id)
    .map((item) => ({ ...item }));

  const visibleCancellationResponses = (Array.isArray(fullState.cancellationResponses) ? fullState.cancellationResponses : [])
    .filter((item) => isAdmin || item.userId === sessionUser.id)
    .map((item) => ({ ...item }));

  const visibleGpsReports = (Array.isArray(fullState.gpsReports) ? fullState.gpsReports : [])
    .filter((item) => isAdmin || item.userId === sessionUser.id)
    .map((item) => ({ ...item }));

  const visibleGpsSessions = (Array.isArray(fullState.gpsSessions) ? fullState.gpsSessions : [])
    .filter((item) => isAdmin || item.userId === sessionUser.id)
    .map((item) => ({ ...item }));

  const visibleDeliveryReports = (Array.isArray(fullState.deliveryReports) ? fullState.deliveryReports : [])
    .filter((item) => isAdmin || item.userId === sessionUser.id)
    .map((item) => ({ ...item }));

  const settings = {
    openUntilMonth: String(fullState.settings?.openUntilMonth || currentMonthKey()),
    userOpenUntilMonth: userAccessibleOpenUntilMonth(fullState.settings || {}, sessionUser.id),
    blockedDates: Array.isArray(fullState.settings?.blockedDates) ? fullState.settings.blockedDates.slice() : []
  };

  if (isAdmin) {
    settings.userMonthAccess = {
      ...(fullState.settings?.userMonthAccess && typeof fullState.settings.userMonthAccess === 'object'
        ? fullState.settings.userMonthAccess
        : {})
    };
  }

  return {
    user: shortUser(sessionUser),
    users,
    cars: fullState.cars.map((car) => ({
      ...car,
      allowedUserIds: carAllowedUserIds(car)
    })),
    bookings: fullState.bookings.map((booking) => ({ ...booking })),
    cancellationRequests: visibleCancellationRequests,
    cancellationResponses: visibleCancellationResponses,
    gpsReports: visibleGpsReports,
    gpsSessions: visibleGpsSessions,
    deliveryReports: visibleDeliveryReports,
    settings,
    serverTime: new Date().toISOString()
  };
}

function findUser(state, userId) {
  return state.users.find((item) => item.id === userId) || null;
}

function findCar(state, carId) {
  return state.cars.find((item) => item.id === carId) || null;
}

function overlappingBooking(bookings, carId, startDate, endDate, ignoreId) {
  return bookings.find((booking) => {
    if (booking.carId !== carId) return false;
    if (ignoreId && booking.id === ignoreId) return false;
    return !(endDate < booking.startDate || startDate > booking.endDate);
  }) || null;
}

// Egy felhasználónak egy napon csak egy aktív foglalása lehet (bármelyik autóra).
function overlappingUserBooking(bookings, userId, startDate, endDate, ignoreId) {
  return bookings.find((booking) => {
    if (booking.userId !== userId) return false;
    if (ignoreId && booking.id === ignoreId) return false;
    return !(endDate < booking.startDate || startDate > booking.endDate);
  }) || null;
}

function findCancellationRequest(state, bookingId, dateKey) {
  return (Array.isArray(state.cancellationRequests) ? state.cancellationRequests : []).find((item) => {
    return item.bookingId === bookingId && item.dateKey === dateKey;
  }) || null;
}

function bookingInstantCancelRemainingMs(booking) {
  if (!booking?.createdAt) return 0;
  const createdAt = new Date(booking.createdAt).getTime();
  if (!Number.isFinite(createdAt)) return 0;
  return Math.max(0, DIRECT_CANCEL_GRACE_MS - (Date.now() - createdAt));
}

function canInstantCancelBooking(booking, dateKey) {
  return Boolean(booking && bookingOccupies(booking, dateKey) && bookingInstantCancelRemainingMs(booking) > 0);
}

function firstBlockedDateInRange(settings, startDate, endDate) {
  const blockedDates = Array.isArray(settings?.blockedDates) ? settings.blockedDates : [];
  return blockedDates.find((dateKey) => dateKey >= startDate && dateKey <= endDate) || null;
}

function summarizeDateKeys(dateKeys) {
  const ordered = Array.from(new Set((Array.isArray(dateKeys) ? dateKeys : []).filter(Boolean))).sort();
  if (!ordered.length) return '';
  const parts = [];
  let start = ordered[0];
  let previous = ordered[0];

  for (let i = 1; i < ordered.length; i += 1) {
    const current = ordered[i];
    if (current === nextDateKey(previous)) {
      previous = current;
      continue;
    }
    parts.push(start === previous ? start : `${start} – ${previous}`);
    start = current;
    previous = current;
  }

  parts.push(start === previous ? start : `${start} – ${previous}`);
  return parts.join(', ');
}

function compactSkippedDates(skippedDates, limit = 3) {
  const ordered = Array.from(new Set((Array.isArray(skippedDates) ? skippedDates : []).filter(Boolean))).sort();
  if (!ordered.length) return '';
  const summary = summarizeDateKeys(ordered.slice(0, limit));
  return ordered.length > limit ? `${summary} +${ordered.length - limit} további nap` : summary;
}

function buildBookingSegments(dateKeys) {
  const ordered = Array.from(new Set((Array.isArray(dateKeys) ? dateKeys : []).filter(Boolean))).sort();
  if (!ordered.length) return [];

  const segments = [];
  let startDate = ordered[0];
  let previous = ordered[0];

  for (let i = 1; i < ordered.length; i += 1) {
    const current = ordered[i];
    if (current === nextDateKey(previous)) {
      previous = current;
      continue;
    }
    segments.push({ startDate, endDate: previous });
    startDate = current;
    previous = current;
  }

  segments.push({ startDate, endDate: previous });
  return segments;
}

function parseAdminBookingPayload(state, payload) {
  const minBackDate = firstDayOfCurrentMonthKey();
  const userId = String(payload?.userId || '');
  const carId = String(payload?.carId || '');
  const startDate = String(payload?.startDate || '');
  const endDate = String(payload?.endDate || '');

  if (!userId || !carId || !startDate || !endDate) {
    throw httpError(400, 'Minden foglalási mezőt tölts ki.');
  }

  const user = findUser(state, userId);
  if (!user || user.role === 'admin') {
    throw httpError(400, 'A kiválasztott felhasználó nem létezik.');
  }

  const car = findCar(state, carId);
  if (!car) {
    throw httpError(400, 'A kiválasztott autó nem létezik.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw httpError(400, 'Érvényes dátumot adj meg.');
  }

  if (startDate < minBackDate) {
    throw httpError(400, `Kézi foglalás minimum ${minBackDate}-tól rögzíthető.`);
  }

  if (endDate < startDate) {
    throw httpError(400, 'A záró dátum nem lehet korábbi a kezdő dátumnál.');
  }

  return { userId, carId, startDate, endDate, user, car };
}

function buildAdminBookingPlan(state, payload, ignoreId) {
  const base = parseAdminBookingPayload(state, payload);
  const availableFrom = carAvailableFrom(base.car);
  const effectiveStart = base.startDate < availableFrom ? availableFrom : base.startDate;
  const dates = effectiveStart > base.endDate ? [] : enumerateDateKeys(effectiveStart, base.endDate);

  const skipped = {
    beforeAvailableFrom: base.startDate < availableFrom ? enumerateDateKeys(base.startDate, previousDateKey(effectiveStart)) : [],
    blockedDates: [],
    carConflicts: [],
    userConflicts: []
  };
  const allowedDates = [];

  for (const dateKey of dates) {
    if (firstBlockedDateInRange(state.settings, dateKey, dateKey)) {
      skipped.blockedDates.push(dateKey);
      continue;
    }

    const carConflict = overlappingBooking(state.bookings, base.carId, dateKey, dateKey, ignoreId);
    if (carConflict) {
      const who = findUser(state, carConflict.userId);
      skipped.carConflicts.push({
        dateKey,
        bookingId: carConflict.id,
        userId: carConflict.userId,
        userLabel: who ? (who.displayName || who.username || 'ismeretlen') : 'ismeretlen'
      });
      continue;
    }

    const userConflict = overlappingUserBooking(state.bookings, base.userId, dateKey, dateKey, ignoreId);
    if (userConflict) {
      const otherCar = findCar(state, userConflict.carId);
      skipped.userConflicts.push({
        dateKey,
        bookingId: userConflict.id,
        carId: userConflict.carId,
        carLabel: otherCar ? otherCar.name : 'másik autó'
      });
      continue;
    }

    allowedDates.push(dateKey);
  }

  return {
    ...base,
    availableFrom,
    requestedDayCount: enumerateDateKeys(base.startDate, base.endDate).length,
    allowedDates,
    segments: buildBookingSegments(allowedDates),
    skipped,
    skippedDayCount:
      skipped.beforeAvailableFrom.length
      + skipped.blockedDates.length
      + skipped.carConflicts.length
      + skipped.userConflicts.length
  };
}

function describeAdminBookingPlan(plan) {
  const parts = [];
  if (plan.skipped.beforeAvailableFrom.length) {
    parts.push(`${plan.car.name} csak ${plan.availableFrom}-tól érhető el (${compactSkippedDates(plan.skipped.beforeAvailableFrom)})`);
  }
  if (plan.skipped.blockedDates.length) {
    parts.push(`tiltott nap: ${compactSkippedDates(plan.skipped.blockedDates)}`);
  }
  if (plan.skipped.carConflicts.length) {
    const first = plan.skipped.carConflicts[0];
    parts.push(`autó már foglalt ${first.dateKey}-n (${first.userLabel})${plan.skipped.carConflicts.length > 1 ? ` +${plan.skipped.carConflicts.length - 1} nap` : ''}`);
  }
  if (plan.skipped.userConflicts.length) {
    const first = plan.skipped.userConflicts[0];
    parts.push(`a felhasználónak már van másik foglalása ${first.dateKey}-n (${first.carLabel})${plan.skipped.userConflicts.length > 1 ? ` +${plan.skipped.userConflicts.length - 1} nap` : ''}`);
  }
  return parts.join('; ');
}

function ensureAdminBookingPlanAllowed(state, payload, ignoreId, allowPartial) {
  const plan = buildAdminBookingPlan(state, payload, ignoreId);
  const description = describeAdminBookingPlan(plan);

  if (!plan.allowedDates.length) {
    throw httpError(409, description || 'A kiválasztott időszakból egyetlen nap sem foglalható.');
  }

  if (plan.skippedDayCount && !allowPartial) {
    throw httpError(409, `${description || 'A kiválasztott időszak egy része nem foglalható.'} Erősítsd meg a részleges mentést.`);
  }

  return plan;
}

function applyAdminBookingSegments(draft, plan, options = {}) {
  const now = new Date().toISOString();
  const createdIds = [];
  const keepFirstId = String(options.keepFirstId || '');
  const keepCreatedAt = String(options.keepCreatedAt || now);
  const source = options.source === 'public' ? 'public' : 'admin';

  plan.segments.forEach((segment, index) => {
    const bookingId = index === 0 && keepFirstId ? keepFirstId : uid('booking');
    draft.bookings.push({
      id: bookingId,
      userId: plan.userId,
      carId: plan.carId,
      startDate: segment.startDate,
      endDate: segment.endDate,
      createdAt: index === 0 && keepFirstId ? keepCreatedAt : now,
      updatedAt: now,
      source
    });
    createdIds.push(bookingId);
  });

  sortBookings(draft.bookings);
  return createdIds;
}

function removeBookingRangeForCar(bookings, carId, startDate, endDate) {
  const bookingIds = Array.from(new Set(bookings.filter((item) => item.carId === carId && !(endDate < item.startDate || startDate > item.endDate)).map((item) => item.id)));
  let removedDays = 0;

  for (const bookingId of bookingIds) {
    let cursor = startDate;
    while (cursor <= endDate) {
      const booking = bookings.find((item) => item.id === bookingId) || null;
      if (booking && bookingOccupies(booking, cursor)) {
        if (removeSingleDayFromBooking(bookings, bookingId, cursor)) {
          removedDays += 1;
        }
      }
      cursor = nextDateKey(cursor);
    }
  }

  return { bookingIds, removedDays };
}

function removeBookingRange(bookings, predicate, startDate, endDate) {
  const bookingIds = Array.from(new Set(bookings.filter((item) => predicate(item) && !(endDate < item.startDate || startDate > item.endDate)).map((item) => item.id)));
  let removedDays = 0;

  for (const bookingId of bookingIds) {
    let cursor = startDate;
    while (cursor <= endDate) {
      const booking = bookings.find((item) => item.id === bookingId) || null;
      if (booking && bookingOccupies(booking, cursor)) {
        if (removeSingleDayFromBooking(bookings, bookingId, cursor)) {
          removedDays += 1;
        }
      }
      cursor = nextDateKey(cursor);
    }
  }

  return { bookingIds, removedDays };
}

function removeSingleDayFromBooking(bookings, bookingId, dateKey) {
  const index = bookings.findIndex((item) => item.id === bookingId);
  if (index === -1) {
    return false;
  }

  const booking = bookings[index];
  if (!bookingOccupies(booking, dateKey)) {
    return false;
  }

  const now = new Date().toISOString();

  if (booking.startDate === dateKey && booking.endDate === dateKey) {
    bookings.splice(index, 1);
    return true;
  }

  if (booking.startDate === dateKey) {
    booking.startDate = nextDateKey(dateKey);
    booking.updatedAt = now;
    sortBookings(bookings);
    return true;
  }

  if (booking.endDate === dateKey) {
    booking.endDate = previousDateKey(dateKey);
    booking.updatedAt = now;
    sortBookings(bookings);
    return true;
  }

  const originalEndDate = booking.endDate;
  booking.endDate = previousDateKey(dateKey);
  booking.updatedAt = now;
  bookings.push({
    ...booking,
    id: uid('booking'),
    startDate: nextDateKey(dateKey),
    endDate: originalEndDate,
    createdAt: now,
    updatedAt: now
  });
  sortBookings(bookings);
  return true;
}

async function mutateState(mutator) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = await ensureState();
    const draft = clone(current.state);
    await mutator(draft);
    const normalized = normalizeState(draft);
    const saved = await dataStore().setJSON(STATE_KEY, normalized, { onlyIfMatch: current.etag });
    if (saved.modified) {
      return normalized;
    }
  }

  throw httpError(409, 'Valaki közben módosította az adatokat. Próbáld újra.');
}

async function handleLogin(body) {
  const username = normalizeUsername(body.username);
  const password = String(body.password || '');
  const { state } = await ensureState();

  let user = null;
  if (hashString(username) === ADMIN_USERNAME_HASH && hashString(password) === ADMIN_PASSWORD_HASH) {
    user = state.users.find((item) => item.role === 'admin') || null;
  } else {
    user = state.users.find((item) => {
      return item.role !== 'admin'
        && normalizeUsername(item.username) === username
        && item.passwordHash === hashString(password);
    }) || null;
  }

  if (!user) {
    throw httpError(401, 'Hibás felhasználónév vagy jelszó.');
  }

  const token = await createSession(user.id);
  return jsonResponse({
    ok: true,
    token,
    message: user.role === 'admin' ? 'Admin bejelentkezés sikeres.' : 'Bejelentkezés sikeres.',
    appState: buildClientState(state, user)
  });
}

async function handleHydrate(body) {
  const auth = await requireAuth(body.token);
  return jsonResponse({
    ok: true,
    token: body.token,
    appState: buildClientState(auth.state, auth.user)
  });
}

async function handleLogout(body) {
  await deleteSession(String(body.token || ''));
  return jsonResponse({ ok: true, message: 'Kijelentkeztél.' });
}

async function handlePublicBook(body) {
  const auth = await requireAuth(body.token);
  if (auth.user.role === 'admin') {
    throw httpError(403, 'Ebben a nézetben az admin csak megtekinthet.');
  }

  const carId = String(body.carId || '');
  const dateKey = String(body.dateKey || '');
  const selectedCar = findCar(auth.state, carId);

  if (!selectedCar) {
    throw httpError(400, 'A kiválasztott autó nem létezik.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw httpError(400, 'Érvényes dátum szükséges.');
  }

  if (dateKey < todayKey()) {
    throw httpError(400, 'Múltbeli napra a publikus felületen nem lehet foglalni.');
  }

  if (!userCanBookCar(selectedCar, auth.user.id)) {
    throw httpError(403, 'Ezt az autót csak a kijelölt emberek foglalhatják.');
  }

  if (dateKey < carAvailableFrom(selectedCar)) {
    throw httpError(409, `${selectedCar.name} csak ${carAvailableFrom(selectedCar)}-tól foglalható.`);
  }

  const effectiveOpenUntil = userAccessibleOpenUntilMonth(auth.state.settings || {}, auth.user.id);
  if (dateKeyToMonthKey(dateKey) > effectiveOpenUntil) {
    throw httpError(403, 'Ez a hónap még nincs megnyitva neked foglalásra.');
  }

  if (firstBlockedDateInRange(auth.state.settings, dateKey, dateKey)) {
    throw httpError(409, 'Erre a napra az admin tiltást állított be, ezért nem foglalható.');
  }

  const updated = await mutateState(async (draft) => {
    const freshUser = findUser(draft, auth.user.id);
    if (!freshUser || freshUser.role === 'admin') {
      throw httpError(403, 'Ebben a nézetben a foglalás nem engedélyezett.');
    }

    const freshEffectiveOpenUntil = userAccessibleOpenUntilMonth(draft.settings || {}, freshUser.id);
    if (dateKeyToMonthKey(dateKey) > freshEffectiveOpenUntil) {
      throw httpError(403, 'Ez a hónap még nincs megnyitva neked foglalásra.');
    }

    const freshCar = findCar(draft, carId);
    if (!freshCar) {
      throw httpError(404, 'A kiválasztott autó már nem elérhető.');
    }

    if (!userCanBookCar(freshCar, freshUser.id)) {
      throw httpError(403, 'Ezt az autót csak a kijelölt emberek foglalhatják.');
    }

    if (dateKey < carAvailableFrom(freshCar)) {
      throw httpError(409, `${freshCar.name} csak ${carAvailableFrom(freshCar)}-tól foglalható.`);
    }

    if (firstBlockedDateInRange(draft.settings, dateKey, dateKey)) {
      throw httpError(409, 'Erre a napra az admin tiltást állított be, ezért nem foglalható.');
    }

    if (overlappingBooking(draft.bookings, carId, dateKey, dateKey)) {
      throw httpError(409, 'Ez az autó erre a napra már foglalt.');
    }

    const userDayConflict = overlappingUserBooking(draft.bookings, freshUser.id, dateKey, dateKey);
    if (userDayConflict) {
      const otherCar = findCar(draft, userDayConflict.carId);
      throw httpError(
        409,
        `Erre a napra már van foglalásod${otherCar ? ` (${otherCar.name})` : ''}. Egy napra csak egy autót foglalhatsz.`
      );
    }

    draft.bookings.push({
      id: uid('booking'),
      carId,
      userId: freshUser.id,
      startDate: dateKey,
      endDate: dateKey,
      createdAt: new Date().toISOString(),
      source: 'public'
    });
    sortBookings(draft.bookings);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Foglalás rögzítve. 20 mp-ig az ✕ gombbal azonnal törölhető.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleCancelOwnBookingDay(body) {
  const auth = await requireAuth(body.token);
  if (auth.user.role === 'admin') {
    throw httpError(403, 'Adminként itt nem törölhető így foglalás.');
  }

  const bookingId = String(body.bookingId || '');
  const dateKey = String(body.dateKey || '');

  if (!bookingId || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw httpError(400, 'A törléshez foglalás és dátum szükséges.');
  }

  if (dateKey < todayKey()) {
    throw httpError(400, 'Múltbeli nap nem törölhető ezen a módon.');
  }

  const currentBooking = auth.state.bookings.find((item) => item.id === bookingId) || null;
  if (!currentBooking || currentBooking.userId !== auth.user.id || !bookingOccupies(currentBooking, dateKey)) {
    throw httpError(404, 'A kiválasztott foglalás nem található.');
  }

  if (!canInstantCancelBooking(currentBooking, dateKey)) {
    throw httpError(409, 'Az azonnali törlés ideje lejárt. Most már csak törlési kérelmet küldhetsz.');
  }

  if (findCancellationRequest(auth.state, bookingId, dateKey)) {
    throw httpError(409, 'Erre a napra már elküldted a törlési kérelmet.');
  }

  const updated = await mutateState(async (draft) => {
    const booking = draft.bookings.find((item) => item.id === bookingId) || null;
    if (!booking || booking.userId !== auth.user.id || !bookingOccupies(booking, dateKey)) {
      throw httpError(404, 'A kiválasztott foglalás már nem elérhető.');
    }

    if (!canInstantCancelBooking(booking, dateKey)) {
      throw httpError(409, 'Az azonnali törlés ideje lejárt. Most már csak törlési kérelmet küldhetsz.');
    }

    const changed = removeSingleDayFromBooking(draft.bookings, bookingId, dateKey);
    if (!changed) {
      throw httpError(404, 'A kiválasztott foglalás már nem módosítható.');
    }

    draft.cancellationRequests = Array.isArray(draft.cancellationRequests) ? draft.cancellationRequests : [];
    draft.cancellationRequests = draft.cancellationRequests.filter((item) => {
      return !(item.bookingId === bookingId && item.dateKey === dateKey);
    });

    draft.cancellationResponses = Array.isArray(draft.cancellationResponses) ? draft.cancellationResponses : [];
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => {
      return !(item.bookingId === bookingId && item.dateKey === dateKey);
    });
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A foglalás azonnal törölve lett.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleRequestCancellation(body) {
  const auth = await requireAuth(body.token);
  if (auth.user.role === 'admin') {
    throw httpError(403, 'Adminként itt nem kérhető visszamondás.');
  }

  const bookingId = String(body.bookingId || '');
  const dateKey = String(body.dateKey || '');

  if (!bookingId || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw httpError(400, 'A visszamondáshoz foglalás és dátum szükséges.');
  }

  if (dateKey < todayKey()) {
    throw httpError(400, 'Múltbeli napra nem kérhető visszamondás.');
  }

  const currentBooking = auth.state.bookings.find((item) => item.id === bookingId) || null;
  if (!currentBooking || currentBooking.userId !== auth.user.id || !bookingOccupies(currentBooking, dateKey)) {
    throw httpError(404, 'A kiválasztott foglalás nem található.');
  }

  if (findCancellationRequest(auth.state, bookingId, dateKey)) {
    throw httpError(409, 'Erre a napra már elküldted a törlési kérelmet.');
  }

  const updated = await mutateState(async (draft) => {
    const booking = draft.bookings.find((item) => item.id === bookingId) || null;
    if (!booking || booking.userId !== auth.user.id || !bookingOccupies(booking, dateKey)) {
      throw httpError(404, 'A kiválasztott foglalás már nem elérhető.');
    }

    if (findCancellationRequest(draft, bookingId, dateKey)) {
      throw httpError(409, 'Erre a napra már elküldted a törlési kérelmet.');
    }

    draft.cancellationRequests.push({
      id: uid('cancel'),
      bookingId,
      userId: auth.user.id,
      carId: booking.carId,
      dateKey,
      createdAt: new Date().toISOString()
    });
    draft.cancellationResponses = Array.isArray(draft.cancellationResponses) ? draft.cancellationResponses : [];
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => {
      return !(item.bookingId === bookingId && item.dateKey === dateKey);
    });
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A törlési kérelem elküldve az adminnak.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleApproveCancellationRequest(body) {
  const auth = await requireAdmin(body.token);
  const requestId = String(body.requestId || '');

  if (!requestId) {
    throw httpError(400, 'Hiányzik a kérelem azonosítója.');
  }

  const updated = await mutateState(async (draft) => {
    const request = (draft.cancellationRequests || []).find((item) => item.id === requestId) || null;
    if (!request) {
      throw httpError(404, 'A törlési kérelem nem található.');
    }

    const changed = removeSingleDayFromBooking(draft.bookings, request.bookingId, request.dateKey);
    draft.cancellationRequests = draft.cancellationRequests.filter((item) => item.id !== requestId);
    draft.cancellationResponses = Array.isArray(draft.cancellationResponses) ? draft.cancellationResponses : [];
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => {
      return !(item.bookingId === request.bookingId && item.dateKey === request.dateKey);
    });

    if (!changed) {
      return;
    }
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A törlési kérelem elfogadva, a foglalás az adott napról törölve lett.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}


async function handleRejectCancellationRequest(body) {
  const auth = await requireAdmin(body.token);
  const requestId = String(body.requestId || '');
  const reason = String(body.reason || '').trim();

  if (!requestId) {
    throw httpError(400, 'Hiányzik a kérelem azonosítója.');
  }

  const updated = await mutateState(async (draft) => {
    const request = (draft.cancellationRequests || []).find((item) => item.id === requestId) || null;
    if (!request) {
      throw httpError(404, 'A törlési kérelem nem található.');
    }

    draft.cancellationRequests = draft.cancellationRequests.filter((item) => item.id !== requestId);
    draft.cancellationResponses = Array.isArray(draft.cancellationResponses) ? draft.cancellationResponses : [];
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => {
      return !(item.bookingId === request.bookingId && item.dateKey === request.dateKey);
    });
    draft.cancellationResponses.push({
      id: uid('cancelresp'),
      bookingId: request.bookingId,
      userId: request.userId,
      carId: request.carId,
      dateKey: request.dateKey,
      status: 'rejected',
      reason,
      createdAt: request.createdAt || new Date().toISOString(),
      respondedAt: new Date().toISOString()
    });
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: reason
      ? `A törlési kérelem elutasítva. Indok: ${reason}`
      : 'A törlési kérelem elutasítva.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleCreateUser(body) {
  const auth = await requireAdmin(body.token);
  const displayName = String(body.displayName || '').trim();
  const username = String(body.username || '').trim();
  const password = String(body.password || '').trim();

  if (!displayName || !username || !password) {
    throw httpError(400, 'Minden felhasználó mezőt tölts ki.');
  }

  if (hashString(normalizeUsername(username)) === ADMIN_USERNAME_HASH) {
    throw httpError(409, 'Ez a felhasználónév foglalt.');
  }

  const updated = await mutateState(async (draft) => {
    const exists = draft.users.some((item) => {
      return item.role !== 'admin' && normalizeUsername(item.username) === normalizeUsername(username);
    });

    if (exists) {
      throw httpError(409, 'Ez a felhasználónév már létezik.');
    }

    draft.users.push({
      id: uid('user'),
      displayName,
      username,
      passwordHash: hashString(password),
      role: 'user'
    });
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Felhasználó létrehozva.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleDeleteUser(body) {
  const auth = await requireAdmin(body.token);
  const userId = String(body.userId || '');

  const updated = await mutateState(async (draft) => {
    const user = findUser(draft, userId);
    if (!user || user.role === 'admin') {
      throw httpError(404, 'A felhasználó nem található.');
    }

    draft.users = draft.users.filter((item) => item.id !== userId);
    draft.bookings = draft.bookings.filter((item) => item.userId !== userId);
    draft.cancellationRequests = draft.cancellationRequests.filter((item) => item.userId !== userId);
    draft.cars = draft.cars.map((item) => ({
      ...item,
      allowedUserIds: carAllowedUserIds(item).filter((allowedUserId) => allowedUserId !== userId)
    }));
    if (draft.settings && draft.settings.userMonthAccess) {
      delete draft.settings.userMonthAccess[userId];
    }
  });

  const sessions = await sessionStore().list({ prefix: 'session:' });
  for (const entry of sessions.blobs || []) {
    const record = await sessionStore().get(entry.key, { type: 'json' });
    if (record && record.userId === userId) {
      await sessionStore().delete(entry.key);
    }
  }

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Felhasználó törölve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleChangeUserPassword(body) {
  const auth = await requireAdmin(body.token);
  const userId = String(body.userId || '');
  const password = String(body.password || '').trim();

  if (!userId || !password) {
    throw httpError(400, 'Válassz felhasználót, és adj meg új jelszót.');
  }

  const updated = await mutateState(async (draft) => {
    const user = findUser(draft, userId);
    if (!user || user.role === 'admin') {
      throw httpError(404, 'A felhasználó nem található.');
    }

    user.passwordHash = hashString(password);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A felhasználó jelszava frissítve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleExportState(body) {
  await requireAdmin(body.token);
  const { state } = await ensureState();
  const exportData = {
    app: 'Flotta Foglaló',
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    state: normalizeState(state)
  };

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A JSON export elkészült.',
    filename: `flotta-foglalo-export-${todayKey()}.json`,
    exportData
  });
}

async function handleImportState(body) {
  const auth = await requireAdmin(body.token);
  const rawData = body && typeof body.data === 'object' ? body.data : null;
  if (!rawData) {
    throw httpError(400, 'Az importálandó JSON hiányzik vagy hibás.');
  }

  const sourceState = rawData && rawData.state && typeof rawData.state === 'object'
    ? rawData.state
    : rawData;
  const importedState = normalizeState(sourceState);

  const updated = await mutateState(async (draft) => {
    draft.users = clone(importedState.users);
    draft.cars = clone(importedState.cars);
    draft.bookings = clone(importedState.bookings);
    draft.cancellationRequests = clone(importedState.cancellationRequests);
    draft.cancellationResponses = clone(importedState.cancellationResponses);
    draft.settings = clone(importedState.settings);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A JSON import sikeres volt.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleCreateCar(body) {
  const auth = await requireAdmin(body.token);
  const name = String(body.name || '').trim();
  const plate = normalizePlate(body.plate || '');
  const type = String(body.type || '').trim();
  const availableFrom = String(body.availableFrom || '').trim();
  const allowedUserIds = normalizeAllowedUserIds(body.allowedUserIds || []);

  if (!name || !plate || !type || !availableFrom) {
    throw httpError(400, 'Minden autó mezőt tölts ki.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(availableFrom)) {
    throw httpError(400, 'Érvényes felvételi dátum szükséges.');
  }

  const updated = await mutateState(async (draft) => {
    const exists = draft.cars.some((item) => currentCarPlate(item).toLowerCase() === plate.toLowerCase());
    if (exists) {
      throw httpError(409, 'Ez a rendszám már szerepel.');
    }

    const validUserIds = new Set(draft.users.filter((item) => item.role !== 'admin').map((item) => item.id));
    draft.cars.push({
      id: uid('car'),
      name,
      type,
      availableFrom,
      plate,
      plateHistory: [
        { plate, fromDate: availableFrom }
      ],
      allowedUserIds: normalizeAllowedUserIds(allowedUserIds, validUserIds)
    });
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Autó felvéve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}



async function handleUpdateCar(body) {
  const auth = await requireAdmin(body.token);
  const carId = String(body.carId || '');
  const name = String(body.name || '').trim();
  const type = String(body.type || '').trim();
  const availableFrom = String(body.availableFrom || '').trim();
  const desiredPlate = normalizePlate(body.plate || '');
  const requestedPlateEffectiveDate = String(body.plateEffectiveDate || '').trim();
  const allowedUserIds = normalizeAllowedUserIds(body.allowedUserIds || []);

  if (!carId || !name || !type || !availableFrom) {
    throw httpError(400, 'Az autó szerkesztéséhez minden kötelező mezőt tölts ki.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(availableFrom)) {
    throw httpError(400, 'Érvényes felvételi dátum szükséges.');
  }

  const updated = await mutateState(async (draft) => {
    const car = findCar(draft, carId);
    if (!car) {
      throw httpError(404, 'Az autó nem található.');
    }

    const currentPlate = carPlateAtDate(car, todayKey());
    const nextPlate = desiredPlate || currentPlate;
    const plateEffectiveDate = requestedPlateEffectiveDate || (todayKey() < availableFrom ? availableFrom : todayKey());

    const earlyBooking = draft.bookings
      .filter((item) => item.carId === carId && item.startDate < availableFrom)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];

    if (earlyBooking) {
      throw httpError(409, `Az autóhoz már tartozik foglalás ${earlyBooking.startDate} dátummal, ezért a felvételi dátum nem tehető későbbre ${availableFrom}-ra.`);
    }

    const earlyCancellation = draft.cancellationRequests
      .filter((item) => item.carId === carId && item.dateKey < availableFrom)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))[0];

    if (earlyCancellation) {
      throw httpError(409, `Az autóhoz ${earlyCancellation.dateKey} dátummal még tartozik törlési kérelem, ezért a felvételi dátum nem módosítható így.`);
    }

    if (nextPlate !== currentPlate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(plateEffectiveDate)) {
        throw httpError(400, 'Ha új rendszámot adsz meg, a módosítás dátumát is töltsd ki.');
      }

      if (plateEffectiveDate < availableFrom) {
        throw httpError(409, 'A rendszám módosításának dátuma nem lehet korábbi a felvételi dátumnál.');
      }

      const duplicateCurrentPlate = draft.cars.some((item) => item.id !== carId && currentCarPlate(item).toLowerCase() === nextPlate.toLowerCase());
      if (duplicateCurrentPlate) {
        throw httpError(409, 'Ez a rendszám már másik autóhoz van beállítva.');
      }
    }

    const validUserIds = new Set(draft.users.filter((item) => item.role !== 'admin').map((item) => item.id));

    car.name = name;
    car.type = type;
    car.availableFrom = availableFrom;
    car.allowedUserIds = normalizeAllowedUserIds(allowedUserIds, validUserIds);
    car.plateHistory = Array.isArray(car.plateHistory) ? car.plateHistory.slice() : [{ plate: currentPlate, fromDate: availableFrom }];

    if (nextPlate !== currentPlate) {
      const existingChange = car.plateHistory.find((item) => String(item?.fromDate || '') === plateEffectiveDate);
      if (existingChange) {
        existingChange.plate = nextPlate;
      } else {
        car.plateHistory.push({
          plate: nextPlate,
          fromDate: plateEffectiveDate
        });
      }
    }
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Autó adatai frissítve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}
async function handleDeleteCar(body) {
  const auth = await requireAdmin(body.token);
  const carId = String(body.carId || '');

  const updated = await mutateState(async (draft) => {
    const car = findCar(draft, carId);
    if (!car) {
      throw httpError(404, 'Az autó nem található.');
    }

    draft.cars = draft.cars.filter((item) => item.id !== carId);
    draft.bookings = draft.bookings.filter((item) => item.carId !== carId);
    draft.cancellationRequests = draft.cancellationRequests.filter((item) => item.carId !== carId);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Autó törölve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleCreateBooking(body) {
  const auth = await requireAdmin(body.token);
  const allowPartial = body.allowPartial === true;
  const initialPlan = ensureAdminBookingPlanAllowed(auth.state, body.payload || {}, undefined, allowPartial);

  const updated = await mutateState(async (draft) => {
    const freshPlan = ensureAdminBookingPlanAllowed(draft, body.payload || {}, undefined, allowPartial);
    applyAdminBookingSegments(draft, freshPlan, { source: 'admin' });
  });

  const skippedText = initialPlan.skippedDayCount ? ` ${initialPlan.skippedDayCount} nap kimaradt: ${describeAdminBookingPlan(initialPlan)}.` : '';

  return jsonResponse({
    ok: true,
    token: body.token,
    message: `${initialPlan.allowedDates.length} nap rögzítve${initialPlan.segments.length > 1 ? ` (${initialPlan.segments.length} szakaszban)` : ''}.${skippedText}`,
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleUpdateBooking(body) {
  const auth = await requireAdmin(body.token);
  const bookingId = String(body.bookingId || '');
  const allowPartial = body.allowPartial === true;
  if (!bookingId) {
    throw httpError(400, 'Hiányzik a foglalás azonosítója.');
  }

  const existingBooking = auth.state.bookings.find((item) => item.id === bookingId) || null;
  if (!existingBooking) {
    throw httpError(404, 'A módosítandó foglalás nem található.');
  }

  const initialPlan = ensureAdminBookingPlanAllowed(auth.state, body.payload || {}, bookingId, allowPartial);

  const updated = await mutateState(async (draft) => {
    const booking = draft.bookings.find((item) => item.id === bookingId) || null;
    if (!booking) {
      throw httpError(404, 'A módosítandó foglalás nem található.');
    }

    const freshPlan = ensureAdminBookingPlanAllowed(draft, body.payload || {}, bookingId, allowPartial);
    const originalCreatedAt = booking.createdAt || new Date().toISOString();
    draft.bookings = draft.bookings.filter((item) => item.id !== bookingId);
    draft.cancellationRequests = draft.cancellationRequests.filter((item) => item.bookingId !== bookingId);
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => item.bookingId !== bookingId);
    applyAdminBookingSegments(draft, freshPlan, {
      keepFirstId: bookingId,
      keepCreatedAt: originalCreatedAt,
      source: 'admin'
    });
  });

  const skippedText = initialPlan.skippedDayCount ? ` ${initialPlan.skippedDayCount} nap kimaradt: ${describeAdminBookingPlan(initialPlan)}.` : '';

  return jsonResponse({
    ok: true,
    token: body.token,
    message: `${initialPlan.allowedDates.length} nap frissítve${initialPlan.segments.length > 1 ? ` (${initialPlan.segments.length} szakaszban)` : ''}.${skippedText}`,
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleDeleteBookingDay(body) {
  const auth = await requireAdmin(body.token);
  const bookingId = String(body.bookingId || '');
  const dateKey = String(body.dateKey || '');

  if (!bookingId || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw httpError(400, 'Foglalás és érvényes nap szükséges.');
  }

  const updated = await mutateState(async (draft) => {
    const booking = draft.bookings.find((item) => item.id === bookingId) || null;
    if (!booking || !bookingOccupies(booking, dateKey)) {
      throw httpError(404, 'A foglalás ezen a napon már nem található.');
    }

    const changed = removeSingleDayFromBooking(draft.bookings, bookingId, dateKey);
    if (!changed) {
      throw httpError(404, 'A foglalás ezen a napon már nem módosítható.');
    }

    draft.cancellationRequests = draft.cancellationRequests.filter((item) => !(item.bookingId === bookingId && item.dateKey === dateKey));
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => !(item.bookingId === bookingId && item.dateKey === dateKey));
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: `A ${dateKey} napi foglalás törölve.`,
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleDeleteBooking(body) {
  const auth = await requireAdmin(body.token);
  const bookingId = String(body.bookingId || '');
  if (!bookingId) {
    throw httpError(400, 'Hiányzik a foglalás azonosítója.');
  }

  const updated = await mutateState(async (draft) => {
    const exists = draft.bookings.some((item) => item.id === bookingId);
    if (!exists) {
      throw httpError(404, 'A foglalás nem található.');
    }
    draft.bookings = draft.bookings.filter((item) => item.id !== bookingId);
    draft.cancellationRequests = draft.cancellationRequests.filter((item) => item.bookingId !== bookingId);
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => item.bookingId !== bookingId);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Foglalás törölve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleDeleteBookingsByRange(body) {
  const auth = await requireAdmin(body.token);
  const carId = String(body.carId || '');
  const startDate = String(body.startDate || '');
  const endDate = String(body.endDate || '');
  const isAllCars = carId === 'all';

  if ((!carId && !isAllCars) || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw httpError(400, 'Autó vagy összes autó, valamint érvényes időszak szükséges.');
  }

  if (endDate < startDate) {
    throw httpError(400, 'A záró dátum nem lehet korábbi a kezdő dátumnál.');
  }

  const targetCar = isAllCars ? null : findCar(auth.state, carId);
  if (!isAllCars && !targetCar) {
    throw httpError(404, 'A kiválasztott autó nem található.');
  }

  let removedDays = 0;
  let touchedBookings = 0;

  const updated = await mutateState(async (draft) => {
    if (!isAllCars && !findCar(draft, carId)) {
      throw httpError(404, 'A kiválasztott autó nem található.');
    }

    const result = isAllCars
      ? removeBookingRange(draft.bookings, () => true, startDate, endDate)
      : removeBookingRangeForCar(draft.bookings, carId, startDate, endDate);
    removedDays = result.removedDays;
    touchedBookings = result.bookingIds.length;

    draft.cancellationRequests = draft.cancellationRequests.filter((item) => {
      if (item.dateKey < startDate || item.dateKey > endDate) return true;
      if (isAllCars) return false;
      return item.carId !== carId;
    });
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => {
      if (item.dateKey < startDate || item.dateKey > endDate) return true;
      if (isAllCars) return false;
      return item.carId !== carId;
    });
  });

  const targetLabel = isAllCars ? 'Összes autó' : targetCar.name;
  return jsonResponse({
    ok: true,
    token: body.token,
    message: removedDays
      ? `${targetLabel}: ${removedDays} nap törölve a ${startDate} – ${endDate} időszakból (${touchedBookings} foglalás érintve).`
      : `${targetLabel}: ebben az időszakban nem volt törölhető foglalás.`,
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleAddBlockedDate(body) {
  const auth = await requireAdmin(body.token);
  const dateKey = String(body.dateKey || '');

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw httpError(400, 'Érvényes dátum szükséges a tiltott naphoz.');
  }

  if (dateKey < firstDayOfCurrentMonthKey()) {
    throw httpError(400, 'Tiltott napot csak az aktuális hónap első napjától lehet felvenni.');
  }

  let clearedBookings = 0;
  let clearedRequests = 0;
  const updated = await mutateState(async (draft) => {
    draft.settings = draft.settings || {};
    draft.settings.blockedDates = Array.isArray(draft.settings.blockedDates) ? draft.settings.blockedDates : [];
    draft.cancellationRequests = Array.isArray(draft.cancellationRequests) ? draft.cancellationRequests : [];

    if (draft.settings.blockedDates.includes(dateKey)) {
      throw httpError(409, 'Ez a tiltott nap már szerepel.');
    }

    draft.settings.blockedDates.push(dateKey);
    sortDateKeys(draft.settings.blockedDates);

    const affectedBookingIds = draft.bookings
      .filter((booking) => bookingOccupies(booking, dateKey))
      .map((booking) => booking.id);

    clearedBookings = affectedBookingIds.length;

    for (const bookingId of affectedBookingIds) {
      removeSingleDayFromBooking(draft.bookings, bookingId, dateKey);
    }

    const beforeRequests = draft.cancellationRequests.length;
    draft.cancellationRequests = draft.cancellationRequests.filter((item) => {
      return item.dateKey !== dateKey && !affectedBookingIds.includes(item.bookingId);
    });
    clearedRequests = beforeRequests - draft.cancellationRequests.length;
    draft.cancellationResponses = Array.isArray(draft.cancellationResponses) ? draft.cancellationResponses : [];
    draft.cancellationResponses = draft.cancellationResponses.filter((item) => item.dateKey !== dateKey);
  });

  const summary = [];
  if (clearedBookings) summary.push(`${clearedBookings} foglalás érintett`);
  if (clearedRequests) summary.push(`${clearedRequests} törlési kérelem törölve`);

  return jsonResponse({
    ok: true,
    token: body.token,
    message: summary.length
      ? `Tiltott nap rögzítve: ${summary.join(', ')}.`
      : 'Tiltott nap rögzítve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleRemoveBlockedDate(body) {
  const auth = await requireAdmin(body.token);
  const dateKey = String(body.dateKey || '');

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw httpError(400, 'Érvényes dátum szükséges.');
  }

  const updated = await mutateState(async (draft) => {
    draft.settings = draft.settings || {};
    draft.settings.blockedDates = Array.isArray(draft.settings.blockedDates) ? draft.settings.blockedDates : [];
    const exists = draft.settings.blockedDates.includes(dateKey);
    if (!exists) {
      throw httpError(404, 'A tiltott nap nem található.');
    }
    draft.settings.blockedDates = draft.settings.blockedDates.filter((item) => item !== dateKey);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'Tiltott nap törölve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleSetNextMonthUserAccess(body) {
  const auth = await requireAdmin(body.token);
  const allowedUserIds = new Set(Array.isArray(body.userIds) ? body.userIds.map((item) => String(item || '')) : []);

  const updated = await mutateState(async (draft) => {
    draft.settings = draft.settings || {};
    draft.settings.userMonthAccess = draft.settings.userMonthAccess && typeof draft.settings.userMonthAccess === 'object'
      ? draft.settings.userMonthAccess
      : {};

    const targetMonth = nextMonthKey(String(draft.settings.openUntilMonth || currentMonthKey()));
    const validUserIds = new Set(draft.users.filter((item) => item.role !== 'admin').map((item) => item.id));

    for (const userId of Object.keys(draft.settings.userMonthAccess)) {
      if (!validUserIds.has(userId)) {
        delete draft.settings.userMonthAccess[userId];
      }
    }

    for (const userId of validUserIds) {
      const current = String(draft.settings.userMonthAccess[userId] || '');
      if (allowedUserIds.has(userId)) {
        if (!/^\d{4}-\d{2}$/.test(current) || current < targetMonth) {
          draft.settings.userMonthAccess[userId] = targetMonth;
        }
      } else if (current === targetMonth) {
        delete draft.settings.userMonthAccess[userId];
      }
    }
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A kijelölt felhasználók extra hónapnyitása frissítve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleOpenNextMonth(body) {
  const auth = await requireAdmin(body.token);

  const updated = await mutateState(async (draft) => {
    const openUntil = String(draft.settings.openUntilMonth || currentMonthKey());
    draft.settings.openUntilMonth = nextMonthKey(openUntil);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A következő hónap megnyitva.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleCloseLastOpenedMonth(body) {
  const auth = await requireAdmin(body.token);

  const updated = await mutateState(async (draft) => {
    draft.settings = draft.settings || {};
    const minimumOpenMonth = currentMonthKey();
    const openUntil = String(draft.settings.openUntilMonth || minimumOpenMonth);
    if (!/^\d{4}-\d{2}$/.test(openUntil) || openUntil <= minimumOpenMonth) {
      throw httpError(400, 'Nincs visszazárható előre megnyitott hónap.');
    }
    draft.settings.openUntilMonth = addMonthsToMonthKey(openUntil, -1);
    draft.settings.userMonthAccess = {};
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A legutóbb megnyitott hónap vissza lett zárva, és az extra előzetes hozzáférések törlődtek.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}


function appendGpsPointToDraft(draft, point) {
  const existing = Array.isArray(draft.gpsReports) ? draft.gpsReports.slice() : [];
  existing.push(point);
  draft.gpsReports = pruneGpsReports(existing);
}

function mergeStoppedSessionIntoDeliveryReports(draft, session) {
  if (!session || session.savedToReportAt) return;
  const existingReports = Array.isArray(draft.deliveryReports) ? draft.deliveryReports.slice() : [];
  const prior = existingReports.find((item) => item.userId === session.userId && item.dateKey === session.dateKey) || null;
  const priorPrivate = Number(prior?.privateKm || 0);
  const priorBusiness = Number(prior?.businessKm || 0);
  const mergedPrivate = roundKm(priorPrivate + Number(session.privateKm || 0));
  const mergedBusiness = roundKm(priorBusiness + Number(session.businessKm || 0));
  const mergedTotal = roundKm(mergedPrivate + mergedBusiness);

  const candidate = {
    id: prior?.id || uid('dreport'),
    userId: session.userId,
    dateKey: session.dateKey,
    rounds: Array.isArray(prior?.rounds) ? prior.rounds : [],
    addressCount: prior?.addressCount,
    deliveredCount: prior?.deliveredCount,
    kmManual: prior?.kmManual ?? null,
    privateKm: mergedPrivate,
    businessKm: mergedBusiness,
    gpsTotalKm: mergedTotal,
    gpsSessionCount: Math.max(0, Math.round(Number(prior?.gpsSessionCount || 0))) + 1,
    gpsStartedAt: prior?.gpsStartedAt || session.startedAt || '',
    gpsStoppedAt: session.stoppedAt || session.updatedAt || prior?.gpsStoppedAt || '',
    notes: prior?.notes || '',
    isClosed: Boolean(prior?.isClosed),
    closedAt: prior?.closedAt || '',
    createdAt: prior?.createdAt || session.startedAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const report = sanitizeDeliveryReport(candidate, new Set(draft.users.filter((item) => item.role !== 'admin').map((item) => item.id)));
  if (!report) return;

  const filtered = existingReports.filter((item) => !(item.userId === report.userId && item.dateKey === report.dateKey) && item.id !== report.id);
  filtered.push({
    ...report,
    rounds: report.rounds.length ? report.rounds : (prior?.rounds || []),
    kmManual: prior?.kmManual ?? report.kmManual,
    isClosed: Boolean(prior?.isClosed),
    closedAt: prior?.closedAt || '',
    createdAt: prior?.createdAt || report.createdAt
  });
  draft.deliveryReports = filtered;
  session.savedToReportAt = candidate.updatedAt;
}

async function handleStartGpsSession(body) {
  const auth = await requireAuth(body.token);
  if (auth.user.role === 'admin') {
    throw httpError(403, 'Az admin fiók nem indíthat GPS mérést.');
  }

  const today = todayKey();
  const activeBooking = auth.state.bookings.find((booking) => {
    return booking.userId === auth.user.id && bookingOccupies(booking, today);
  });

  if (!activeBooking) {
    throw httpError(403, 'Ma nincs aktív autófoglalásod, ezért nem indítható GPS mérés.');
  }

  const point = sanitizeGpsPoint({
    userId: auth.user.id,
    carId: activeBooking.carId,
    lat: body.lat,
    lng: body.lng,
    accuracy: body.accuracy,
    speed: body.speed,
    heading: body.heading,
    recordedAt: body.recordedAt || new Date().toISOString()
  }, new Set(auth.state.users.map((item) => item.id)), new Set(auth.state.cars.map((item) => item.id)));

  if (!point) {
    throw httpError(400, 'A GPS indításhoz érvényes pozíció szükséges.');
  }

  const updated = await mutateState(async (draft) => {
    const sessions = Array.isArray(draft.gpsSessions) ? draft.gpsSessions.slice() : [];
    let session = sessions.find((item) => item.userId === auth.user.id && item.dateKey === today && item.status === 'running') || null;

    if (!session) {
      session = {
        id: uid('gpssess'),
        userId: auth.user.id,
        carId: activeBooking.carId,
        bookingId: activeBooking.id,
        dateKey: today,
        status: 'running',
        phase: isDepotPoint(point.lat, point.lng) ? 'business' : 'private',
        startedAt: point.recordedAt,
        stoppedAt: '',
        reachedDepotAt: isDepotPoint(point.lat, point.lng) ? point.recordedAt : '',
        returnedDepotAt: isDepotPoint(point.lat, point.lng) ? point.recordedAt : '',
        privateKm: 0,
        businessKm: 0,
        totalKm: 0,
        pointCount: 0,
        lastLat: null,
        lastLng: null,
        lastAccuracy: null,
        lastRecordedAt: '',
        isInDepot: isDepotPoint(point.lat, point.lng),
        businessTripActive: false,
        completedWorkTrips: 0,
        savedToReportAt: '',
        createdAt: new Date().toISOString(),
        updatedAt: point.recordedAt
      };
      sessions.push(session);
    } else {
      session.carId = activeBooking.carId;
      session.bookingId = activeBooking.id;
      session.status = 'running';
      session.stoppedAt = '';
      session.updatedAt = point.recordedAt;
    }

    applyGpsPointToSession(session, point);
    appendGpsPointToDraft(draft, point);
    draft.gpsSessions = pruneGpsSessions(sessions);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A GPS mérés elindult.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleStopGpsSession(body) {
  const auth = await requireAuth(body.token);
  if (auth.user.role === 'admin') {
    throw httpError(403, 'Az admin fiók nem állíthat le GPS mérést.');
  }

  const today = todayKey();
  const runningSession = activeGpsSessionForUser(auth.state, auth.user.id, String(body.dateKey || today));
  if (!runningSession) {
    throw httpError(409, 'Nincs futó GPS mérés, amit le lehetne állítani.');
  }

  const activeBooking = auth.state.bookings.find((booking) => {
    return booking.userId === auth.user.id && booking.carId === runningSession.carId && bookingOccupies(booking, runningSession.dateKey);
  }) || auth.state.bookings.find((booking) => {
    return booking.userId === auth.user.id && bookingOccupies(booking, runningSession.dateKey);
  }) || null;

  const point = body.lat == null || body.lng == null || body.accuracy == null
    ? null
    : sanitizeGpsPoint({
        userId: auth.user.id,
        carId: runningSession.carId,
        lat: body.lat,
        lng: body.lng,
        accuracy: body.accuracy,
        speed: body.speed,
        heading: body.heading,
        recordedAt: body.recordedAt || new Date().toISOString()
      }, new Set(auth.state.users.map((item) => item.id)), new Set(auth.state.cars.map((item) => item.id)));

  const updated = await mutateState(async (draft) => {
    const sessions = Array.isArray(draft.gpsSessions) ? draft.gpsSessions.slice() : [];
    const session = sessions.find((item) => item.id === runningSession.id) || null;
    if (!session) {
      throw httpError(409, 'A futó GPS mérés közben megszűnt.');
    }

    if (activeBooking) {
      session.carId = activeBooking.carId;
      session.bookingId = activeBooking.id;
    }

    if (point) {
      applyGpsPointToSession(session, point);
      appendGpsPointToDraft(draft, point);
    }

    session.status = 'stopped';
    session.stoppedAt = String(body.recordedAt || point?.recordedAt || new Date().toISOString());
    session.updatedAt = session.stoppedAt;
    session.totalKm = roundKm(Number(session.privateKm || 0) + Number(session.businessKm || 0));
    mergeStoppedSessionIntoDeliveryReports(draft, session);
    draft.gpsSessions = pruneGpsSessions(sessions);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A GPS mérés leállt és bekerült a napi riportba.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}


async function handleReportGps(body) {
  const auth = await requireAuth(body.token);
  if (auth.user.role === 'admin') {
    throw httpError(403, 'Az admin fiók nem küldhet GPS pontot.');
  }

  const today = todayKey();
  const session = activeGpsSessionForUser(auth.state, auth.user.id, String(body.dateKey || today));
  if (!session) {
    throw httpError(409, 'Előbb indítsd el a GPS mérést.');
  }

  const booking = auth.state.bookings.find((item) => {
    return item.userId === auth.user.id && item.carId === session.carId && bookingOccupies(item, session.dateKey);
  }) || auth.state.bookings.find((item) => {
    return item.userId === auth.user.id && bookingOccupies(item, session.dateKey);
  }) || null;

  if (!booking) {
    throw httpError(403, 'Ehhez a naphoz már nincs aktív foglalásod.');
  }

  const point = sanitizeGpsPoint({
    userId: auth.user.id,
    carId: booking.carId,
    lat: body.lat,
    lng: body.lng,
    accuracy: body.accuracy,
    speed: body.speed,
    heading: body.heading,
    recordedAt: body.recordedAt
  }, new Set(auth.state.users.map((item) => item.id)), new Set(auth.state.cars.map((item) => item.id)));

  if (!point) {
    throw httpError(400, 'Érvénytelen GPS adat érkezett.');
  }

  const updated = await mutateState(async (draft) => {
    const sessions = Array.isArray(draft.gpsSessions) ? draft.gpsSessions.slice() : [];
    const live = sessions.find((item) => item.id === session.id) || null;
    if (!live || live.status !== 'running') {
      throw httpError(409, 'A GPS mérés már nem fut.');
    }
    live.carId = booking.carId;
    live.bookingId = booking.id;
    applyGpsPointToSession(live, point);
    appendGpsPointToDraft(draft, point);
    draft.gpsSessions = pruneGpsSessions(sessions);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'GPS pont mentve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}


async function handleUpsertDeliveryReport(body) {
  const auth = await requireAdmin(body.token);
  const existing = (Array.isArray(auth.state.deliveryReports) ? auth.state.deliveryReports : []).find((item) => {
    return item.userId === String(body.userId || '') && item.dateKey === String(body.dateKey || '');
  }) || null;

  const candidate = {
    id: body.reportId,
    userId: body.userId,
    dateKey: body.dateKey,
    addressCount: body.addressCount,
    deliveredCount: body.deliveredCount,
    rounds: Array.isArray(body.rounds) ? body.rounds : (existing?.rounds || []),
    kmManual: body.kmManual,
    privateKm: body.privateKm != null ? body.privateKm : (existing?.privateKm || 0),
    businessKm: body.businessKm != null ? body.businessKm : (existing?.businessKm || 0),
    gpsTotalKm: body.gpsTotalKm != null ? body.gpsTotalKm : (existing?.gpsTotalKm || 0),
    gpsSessionCount: body.gpsSessionCount != null ? body.gpsSessionCount : (existing?.gpsSessionCount || 0),
    gpsStartedAt: body.gpsStartedAt != null ? body.gpsStartedAt : (existing?.gpsStartedAt || ''),
    gpsStoppedAt: body.gpsStoppedAt != null ? body.gpsStoppedAt : (existing?.gpsStoppedAt || ''),
    notes: body.notes,
    isClosed: body.isClosed,
    closedAt: body.closedAt,
    createdAt: body.createdAt,
    updatedAt: new Date().toISOString()
  };

  const report = sanitizeDeliveryReport(candidate, new Set(auth.state.users.filter((item) => item.role !== 'admin').map((item) => item.id)));
  if (!report) {
    throw httpError(400, 'Érvénytelen riport adat érkezett.');
  }

  const updated = await mutateState(async (draft) => {
    const existingReports = Array.isArray(draft.deliveryReports) ? draft.deliveryReports.slice() : [];
    const prior = existingReports.find((item) => item.userId === report.userId && item.dateKey === report.dateKey) || null;
    const filtered = existingReports.filter((item) => !(item.userId === report.userId && item.dateKey === report.dateKey) && item.id !== report.id);
    filtered.push({
      ...report,
      rounds: report.rounds.length ? report.rounds : (prior?.rounds || []),
      kmManual: body.kmManual != null ? report.kmManual : (prior?.kmManual ?? report.kmManual),
      privateKm: body.privateKm != null ? report.privateKm : Number(prior?.privateKm || report.privateKm || 0),
      businessKm: body.businessKm != null ? report.businessKm : Number(prior?.businessKm || report.businessKm || 0),
      gpsTotalKm: body.gpsTotalKm != null ? report.gpsTotalKm : Number(prior?.gpsTotalKm || report.gpsTotalKm || 0),
      gpsSessionCount: body.gpsSessionCount != null ? report.gpsSessionCount : Math.round(Number(prior?.gpsSessionCount || report.gpsSessionCount || 0)),
      gpsStartedAt: body.gpsStartedAt != null ? report.gpsStartedAt : (prior?.gpsStartedAt || report.gpsStartedAt || ''),
      gpsStoppedAt: body.gpsStoppedAt != null ? report.gpsStoppedAt : (prior?.gpsStoppedAt || report.gpsStoppedAt || ''),
      isClosed: typeof body.isClosed === 'boolean' ? report.isClosed : Boolean(prior?.isClosed),
      closedAt: typeof body.isClosed === 'boolean' ? report.closedAt : (prior?.closedAt || ''),
      createdAt: prior && prior.createdAt ? prior.createdAt : report.createdAt
    });
    draft.deliveryReports = filtered;
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A futár napi riport mentve lett.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleUpsertOwnDeliveryReport(body) {
  const auth = await requireAuth(body.token);
  if (auth.user.role !== 'user') {
    throw httpError(403, 'Ehhez felhasználói jogosultság kell.');
  }

  const dateKey = String(body.dateKey || todayKey());
  const existing = (Array.isArray(auth.state.deliveryReports) ? auth.state.deliveryReports : []).find((item) => {
    return item.userId === auth.user.id && item.dateKey === dateKey;
  }) || null;

  const candidate = {
    id: body.reportId,
    userId: auth.user.id,
    dateKey,
    rounds: Array.isArray(body.rounds) ? body.rounds : (existing?.rounds || []),
    addressCount: body.addressCount,
    deliveredCount: body.deliveredCount,
    kmManual: existing?.kmManual ?? null,
    privateKm: existing?.privateKm || 0,
    businessKm: existing?.businessKm || 0,
    gpsTotalKm: existing?.gpsTotalKm || 0,
    gpsSessionCount: existing?.gpsSessionCount || 0,
    gpsStartedAt: existing?.gpsStartedAt || '',
    gpsStoppedAt: existing?.gpsStoppedAt || '',
    notes: body.notes,
    isClosed: body.isClosed,
    closedAt: body.closedAt,
    createdAt: body.createdAt,
    updatedAt: new Date().toISOString()
  };

  const report = sanitizeDeliveryReport(candidate, new Set(auth.state.users.filter((item) => item.role !== 'admin').map((item) => item.id)));
  if (!report) {
    throw httpError(400, 'Érvénytelen napi kör adat érkezett.');
  }

  const updated = await mutateState(async (draft) => {
    const existingReports = Array.isArray(draft.deliveryReports) ? draft.deliveryReports.slice() : [];
    const prior = existingReports.find((item) => item.userId === report.userId && item.dateKey === report.dateKey) || null;
    const filtered = existingReports.filter((item) => !(item.userId === report.userId && item.dateKey === report.dateKey) && item.id !== report.id);
    filtered.push({
      ...report,
      kmManual: prior?.kmManual ?? report.kmManual,
      privateKm: Number(prior?.privateKm || report.privateKm || 0),
      businessKm: Number(prior?.businessKm || report.businessKm || 0),
      gpsTotalKm: Number(prior?.gpsTotalKm || report.gpsTotalKm || 0),
      gpsSessionCount: Math.round(Number(prior?.gpsSessionCount || report.gpsSessionCount || 0)),
      gpsStartedAt: prior?.gpsStartedAt || report.gpsStartedAt || '',
      gpsStoppedAt: prior?.gpsStoppedAt || report.gpsStoppedAt || '',
      isClosed: typeof body.isClosed === 'boolean' ? report.isClosed : Boolean(prior?.isClosed),
      closedAt: typeof body.isClosed === 'boolean' ? report.closedAt : (prior?.closedAt || ''),
      createdAt: prior && prior.createdAt ? prior.createdAt : report.createdAt
    });
    draft.deliveryReports = filtered;
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A mai körök elmentve.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleDeleteDeliveryReport(body) {
  const auth = await requireAdmin(body.token);
  const reportId = String(body.reportId || '');
  if (!reportId) {
    throw httpError(400, 'Hiányzik a riport azonosítója.');
  }

  const updated = await mutateState(async (draft) => {
    draft.deliveryReports = (Array.isArray(draft.deliveryReports) ? draft.deliveryReports : []).filter((item) => item.id !== reportId);
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A napi riport törölve lett.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function handleClearGpsReports(body) {
  const auth = await requireAdmin(body.token);

  const updated = await mutateState(async (draft) => {
    draft.gpsReports = [];
  });

  return jsonResponse({
    ok: true,
    token: body.token,
    message: 'A GPS előzmények törölve lettek.',
    appState: buildClientState(updated, findUser(updated, auth.user.id))
  });
}

async function localFleetHandler(req) {
  try {
    if (req.method !== 'POST') {
      return jsonResponse({ ok: true, message: 'Fleet API él.' });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '').trim();

    switch (action) {
      case 'login':
        return await handleLogin(body);
      case 'hydrate':
        return await handleHydrate(body);
      case 'logout':
        return await handleLogout(body);
      case 'publicBook':
        return await handlePublicBook(body);
      case 'cancelOwnBookingDay':
        return await handleCancelOwnBookingDay(body);
      case 'requestCancellation':
        return await handleRequestCancellation(body);
      case 'createUser':
        return await handleCreateUser(body);
      case 'changeUserPassword':
        return await handleChangeUserPassword(body);
      case 'deleteUser':
        return await handleDeleteUser(body);
      case 'exportState':
        return await handleExportState(body);
      case 'importState':
        return await handleImportState(body);
      case 'createCar':
        return await handleCreateCar(body);
      case 'updateCar':
        return await handleUpdateCar(body);
      case 'deleteCar':
        return await handleDeleteCar(body);
      case 'createBooking':
        return await handleCreateBooking(body);
      case 'updateBooking':
        return await handleUpdateBooking(body);
      case 'deleteBooking':
        return await handleDeleteBooking(body);
      case 'deleteBookingDay':
        return await handleDeleteBookingDay(body);
      case 'deleteBookingsByRange':
        return await handleDeleteBookingsByRange(body);
      case 'approveCancellationRequest':
        return await handleApproveCancellationRequest(body);
      case 'rejectCancellationRequest':
        return await handleRejectCancellationRequest(body);
      case 'addBlockedDate':
        return await handleAddBlockedDate(body);
      case 'removeBlockedDate':
        return await handleRemoveBlockedDate(body);
      case 'setNextMonthUserAccess':
        return await handleSetNextMonthUserAccess(body);
      case 'openNextMonth':
        return await handleOpenNextMonth(body);
      case 'closeLastOpenedMonth':
        return await handleCloseLastOpenedMonth(body);
      case 'startGpsSession':
        return await handleStartGpsSession(body);
      case 'stopGpsSession':
        return await handleStopGpsSession(body);
      case 'reportGps':
        return await handleReportGps(body);
      case 'upsertDeliveryReport':
        return await handleUpsertDeliveryReport(body);
      case 'upsertOwnDeliveryReport':
        return await handleUpsertOwnDeliveryReport(body);
      case 'deleteDeliveryReport':
        return await handleDeleteDeliveryReport(body);
      case 'clearGpsReports':
        return await handleClearGpsReports(body);
      default:
        throw httpError(400, 'Ismeretlen művelet.');
    }
  } catch (error) {
    const status = Number(error?.status || 500);
    const message = error?.message || 'Váratlan szerverhiba történt.';
    return jsonResponse({ ok: false, message }, status);
  }
};


window.LocalFleetBackend = {
  handle: async function (body) {
    const response = await localFleetHandler({
      method: 'POST',
      json: async function () {
        return body || {};
      }
    });
    const rawText = await response.text();
    try {
      return rawText ? JSON.parse(rawText) : null;
    } catch (error) {
      return { ok: false, status: 500, message: 'A helyi backend válasza hibás.' };
    }
  }
};

})();
