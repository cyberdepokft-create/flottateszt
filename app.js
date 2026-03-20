
(function () {
      const API_URL = '/api/fleet';
      const STORAGE = {
        token: 'fleet_booking_session_token_v7',
        gpsAuto: 'fleet_booking_gps_auto_v1',
        gpsRuntime: 'fleet_booking_gps_runtime_v2',
        pwaPromptDismissed: 'fleet_booking_pwa_prompt_dismissed_v1'
      };

      const WEEKDAYS = ['H','K','Sze','Cs','P','Szo','V'];
      const DIRECT_CANCEL_GRACE_MS = 20000;
      const DEPOT = { lat: 47.5818, lng: 19.1558, radiusMeters: 100 };


let backendMode = 'remote';
let localBackendNoticeShown = false;

async function tryLocalBackend(body, reason) {
  if (!window.LocalFleetBackend || typeof window.LocalFleetBackend.handle !== 'function') {
    return null;
  }
  try {
    const data = await window.LocalFleetBackend.handle(body);
    if (!data || data.ok === false) {
      const error = new Error(data && data.message ? data.message : 'A helyi mentés hibát jelzett.');
      error.status = data && data.status ? data.status : 500;
      throw error;
    }
    backendMode = 'local';
    if (!localBackendNoticeShown) {
      localBackendNoticeShown = true;
      setTimeout(function () {
        showToast('A központi backend helyett a böngészős helyi mentés aktív. Ez GitHub Pages és egyszerű statikus tárhely esetén is működik.', 'warning');
      }, 50);
    }
    if (reason && typeof console !== 'undefined' && console.warn) {
      console.warn(reason);
    }
    return data;
  } catch (error) {
    throw error;
  }
}

      const state = {
        loading: true,
        token: loadToken(),
        user: null,
        users: [],
        cars: [],
        bookings: [],
        cancellationRequests: [],
        cancellationResponses: [],
        gpsReports: [],
        gpsSessions: [],
        deliveryReports: [],
        settings: { openUntilMonth: '', userOpenUntilMonth: '', blockedDates: [], userMonthAccess: {} }
      };

      const ui = {
        monthCursor: startOfMonth(new Date()),
        search: '',
        editBookingId: null,
        editCarId: null,
        passwordUserId: '',
        adminView: 'admin',
        adminSection: 'bookings',
        publicSection: 'home',
        overviewCourierIds: [],
        userRoundDraft: { open: false, index: 1 },
        userChatMessages: [],
        userChatDraft: '',
        userChatBusy: false,
        courierReportUserId: '',
        courierMonthCursor: startOfMonth(new Date()),
        courierMetricDateKey: todayKey(),
        courierReportView: 'month',
        accordion: {},
        syncTimer: null,
        syncBusy: false,
        pendingPublicBookingKey: '',
        pendingCancellationKey: '',
        importFileName: '',
        installPromptEvent: null,
        gpsMap: null,
        gpsFilters: {
          dateKey: todayKey(),
          userIds: [],
          initialized: false
        },
        gps: {
          watchId: null,
          lastSentAt: 0,
          lastLat: null,
          lastLng: null,
          lastAccuracy: null,
          lastError: '',
          currentCarId: '',
          isStarting: false,
          autoAttemptedKey: '',
          lastRuntimeSync: ''
        },
        adminQuickBooking: {
          open: false,
          carId: '',
          dateKey: '',
          userId: '',
          startDate: '',
          endDate: ''
        },
        adminDayAssignment: {
          open: false,
          userId: '',
          dateKey: '',
          carId: ''
        }
      };

      function loadToken() {
        try {
          return localStorage.getItem(STORAGE.token) || '';
        } catch (e) {
          return '';
        }
      }

      function saveToken(token) {
        state.token = token || '';
        try {
          if (state.token) {
            localStorage.setItem(STORAGE.token, state.token);
          } else {
            localStorage.removeItem(STORAGE.token);
          }
        } catch (e) {
          // no-op
        }
      }

      function clearToken() {
        saveToken('');
      }

      function pad(n) {
        return String(n).padStart(2, '0');
      }

      function toDateKey(date) {
        return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
      }

      function addDaysToDateKey(dateKey, amount) {
        const date = parseDateKey(dateKey);
        date.setDate(date.getDate() + Number(amount || 0));
        return toDateKey(date);
      }

      function enumerateDateKeys(startDate, endDate) {
        const dates = [];
        let cursor = String(startDate || '');
        const last = String(endDate || '');
        while (cursor && cursor <= last) {
          dates.push(cursor);
          cursor = addDaysToDateKey(cursor, 1);
        }
        return dates;
      }

      function parseDateKey(key) {
        const parts = String(key || '').split('-').map(Number);
        return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
      }

      function formatDisplayDate(key) {
        const d = parseDateKey(key);
        return d.toLocaleDateString('hu-HU', { month: '2-digit', day: '2-digit' });
      }

      function formatRange(start, end) {
        if (start === end) return formatDisplayDate(start);
        return formatDisplayDate(start) + ' - ' + formatDisplayDate(end);
      }

      function todayKey() {
        return toDateKey(new Date());
      }

      function firstDayOfCurrentMonthKey() {
        const now = new Date();
        return toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
      }

      function startOfMonth(date) {
        return new Date(date.getFullYear(), date.getMonth(), 1);
      }

      function shiftMonth(date, amount) {
        return new Date(date.getFullYear(), date.getMonth() + amount, 1);
      }

      function endOfMonth(date) {
        return new Date(date.getFullYear(), date.getMonth() + 1, 0);
      }

      function formatMonth(date) {
        return date.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long' });
      }

      function toMonthKey(date) {
        return date.getFullYear() + '-' + pad(date.getMonth() + 1);
      }

      function parseMonthKey(key) {
        const parts = String(key || '').split('-').map(Number);
        return new Date(parts[0] || new Date().getFullYear(), ((parts[1] || 1) - 1), 1);
      }

      function currentMonthKey() {
        return toMonthKey(new Date());
      }

      function openUntilMonthKey() {
        if (!state.settings || !state.settings.openUntilMonth) {
          return currentMonthKey();
        }
        return state.settings.openUntilMonth;
      }

      function userOpenUntilMonthKey() {
        if (!state.settings || !state.settings.userOpenUntilMonth) {
          return openUntilMonthKey();
        }
        return state.settings.userOpenUntilMonth;
      }

      function monthKeyFromDateKey(dateKey) {
        return String(dateKey || '').slice(0, 7);
      }

      function nextMonthKey(monthKey) {
        return toMonthKey(shiftMonth(parseMonthKey(monthKey), 1));
      }

      function currentViewerOpenUntilMonthKey() {
        const user = currentUser();
        if (!user) return currentMonthKey();
        if (user.role === 'admin' && viewMode() === 'admin') return '9999-12';
        if (user.role === 'admin') return openUntilMonthKey();
        return userOpenUntilMonthKey();
      }

      function getUserEffectiveOpenUntilMonth(userId) {
        const globalMonth = openUntilMonthKey();
        const map = state.settings && state.settings.userMonthAccess && typeof state.settings.userMonthAccess === 'object'
          ? state.settings.userMonthAccess
          : {};
        const extra = String(map[userId] || '');
        if (/^\d{4}-\d{2}$/.test(extra) && extra > globalMonth) {
          return extra;
        }
        return globalMonth;
      }

      function isBlockedDate(dateKey) {
        return Boolean(state.settings && Array.isArray(state.settings.blockedDates) && state.settings.blockedDates.indexOf(dateKey) !== -1);
      }

      function monthBlockedDates(monthDate) {
        const prefix = toMonthKey(monthDate) + '-';
        return (state.settings && Array.isArray(state.settings.blockedDates) ? state.settings.blockedDates : [])
          .filter(function (dateKey) { return String(dateKey || '').indexOf(prefix) === 0; })
          .sort();
      }

      function normalizePlateHistory(car) {
        const availableFrom = String(car && car.availableFrom ? car.availableFrom : firstDayOfCurrentMonthKey());
        const rawHistory = car && Array.isArray(car.plateHistory) && car.plateHistory.length
          ? car.plateHistory
          : [{ plate: car && car.plate ? car.plate : '', fromDate: availableFrom }];

        const map = {};
        rawHistory.forEach(function (entry) {
          const plate = String(entry && entry.plate ? entry.plate : '').trim().toUpperCase();
          const fromDate = String(entry && entry.fromDate ? entry.fromDate : availableFrom).trim();
          if (!plate || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return;
          map[fromDate < availableFrom ? availableFrom : fromDate] = {
            plate: plate,
            fromDate: fromDate < availableFrom ? availableFrom : fromDate
          };
        });

        const items = Object.keys(map).sort().map(function (key) { return map[key]; });
        if (!items.length) {
          return [{ plate: String(car && car.plate ? car.plate : '').trim().toUpperCase(), fromDate: availableFrom }];
        }
        if (items[0].fromDate > availableFrom) {
          items.unshift({ plate: items[0].plate, fromDate: availableFrom });
        }
        return items;
      }

      function carAvailableFrom(car) {
        const availableFrom = String(car && car.availableFrom ? car.availableFrom : '');
        if (/^\d{4}-\d{2}-\d{2}$/.test(availableFrom)) return availableFrom;
        return firstDayOfCurrentMonthKey();
      }

      function carPlateForDate(car, dateKey) {
        const history = normalizePlateHistory(car);
        let activePlate = history.length ? history[0].plate : String(car && car.plate ? car.plate : '').trim().toUpperCase();
        history.forEach(function (entry) {
          if (entry.fromDate <= dateKey) {
            activePlate = entry.plate;
          }
        });
        return activePlate;
      }

      function carPlateLabelForRange(car, startDate, endDate) {
        if (!car) return 'n/a';
        const startPlate = carPlateForDate(car, startDate);
        const endPlate = carPlateForDate(car, endDate);
        if (startPlate === endPlate) return startPlate;
        const change = normalizePlateHistory(car).find(function (entry) {
          return entry.fromDate > startDate && entry.fromDate <= endDate;
        });
        return startPlate + ' → ' + endPlate + (change ? (' (' + formatDisplayDate(change.fromDate) + '-tól)') : '');
      }

      function carMetaForMonth(car, monthDate) {
        const monthStart = toDateKey(startOfMonth(monthDate));
        const monthEnd = toDateKey(endOfMonth(monthDate));
        const availableFrom = carAvailableFrom(car);
        const startPlate = carPlateForDate(car, monthStart < availableFrom ? availableFrom : monthStart);
        const endPlate = carPlateForDate(car, monthEnd < availableFrom ? availableFrom : monthEnd);
        const parts = [];

        if (startPlate === endPlate) {
          parts.push(startPlate);
        } else {
          const change = normalizePlateHistory(car).find(function (entry) {
            return entry.fromDate >= monthStart && entry.fromDate <= monthEnd;
          });
          parts.push(startPlate + ' → ' + endPlate + (change ? (' (' + formatDisplayDate(change.fromDate) + '-tól)') : ''));
        }

        parts.push(car.type || 'Autó');

        if (availableFrom > monthEnd) {
          parts.push('Elérhető: ' + formatFullDate(availableFrom));
        } else if (availableFrom >= monthStart && availableFrom <= monthEnd) {
          parts.push('Elérhető: ' + formatDisplayDate(availableFrom));
        }

        return parts.join(' • ');
      }

      function carSearchText(car) {
        const plates = normalizePlateHistory(car).map(function (entry) { return entry.plate; }).join(' ');
        return [car && car.name, car && car.type, car && car.plate, plates].join(' ').toLowerCase();
      }

      function renderPlateHistory(car) {
        if (!car) return '';
        return normalizePlateHistory(car).map(function (entry) {
          return '<span class="history-chip">' + escapeHtml(entry.plate) + '<small>' + escapeHtml(formatFullDate(entry.fromDate)) + '-tól</small></span>';
        }).join('');
      }

      function carAllowedUserIds(car) {
        const raw = car && Array.isArray(car.allowedUserIds) ? car.allowedUserIds : [];
        const seen = {};
        return raw.filter(function (userId) {
          const normalized = String(userId || '');
          if (!normalized || seen[normalized]) return false;
          seen[normalized] = true;
          return true;
        });
      }

      function carHasRestrictions(car) {
        return carAllowedUserIds(car).length > 0;
      }

      function userCanBookCar(car, userId) {
        const allowed = carAllowedUserIds(car);
        if (!allowed.length) return true;
        return allowed.indexOf(String(userId || '')) !== -1;
      }

      function allowedUsersLabel(car) {
        const allowed = carAllowedUserIds(car);
        if (!allowed.length) return 'Bárki foglalhatja';
        return allowed.map(function (userId) {
          const user = state.users.find(function (item) { return item.id === userId; });
          return user ? (user.displayName || user.username || 'Ismeretlen') : 'Ismeretlen';
        }).join(', ');
      }

      function renderAllowedUsersChooser(car) {
        const selectedIds = carAllowedUserIds(car);
        const nonAdminUsers = state.users.filter(function (item) { return item.role !== 'admin'; });
        const selectedNames = selectedIds.map(function (userId) {
          const user = state.users.find(function (item) { return item.id === userId; });
          return user ? (user.displayName || user.username || 'Ismeretlen') : 'Ismeretlen';
        });
        const summary = !selectedIds.length
          ? 'Nincs szűkítés beállítva • bárki foglalhatja'
          : (selectedIds.length + ' kijelölt ember • ' + selectedNames.join(', '));

        if (!nonAdminUsers.length) {
          return '<div class="chooser-empty">Nincs még létrehozott felhasználó.</div>';
        }

        return '<details class="multi-dropdown" data-allowed-users-dropdown>'
          + '<summary class="multi-dropdown-summary"><span>Kijelölt emberek</span><strong data-allowed-users-summary>' + escapeHtml(summary) + '</strong></summary>'
          + '<div class="multi-dropdown-panel">'
          + '<div class="hint" style="margin:0 0 12px 0">Pipáld be, kik foglalhatják ezt az autót. Ha senki sincs kijelölve, az autót bárki foglalhatja.</div>'
          + '<div class="check-list">'
          + nonAdminUsers.map(function (item) {
              const checked = selectedIds.indexOf(item.id) !== -1 ? ' checked' : '';
              return '<label class="check-row">'
                + '<input type="checkbox" name="allowedUserIds" value="' + escapeHtml(item.id) + '"' + checked + ' />'
                + '<div class="check-main">'
                + '<div class="check-title">' + escapeHtml(item.displayName || item.username) + '</div>'
                + '<div class="check-sub">' + escapeHtml(item.username || 'Felhasználó') + '</div>'
                + '</div>'
                + '</label>';
            }).join('')
          + '</div>'
          + '</div>'
          + '</details>';
      }



      function getAdminDayAssignmentState() {
        if (!ui.adminDayAssignment || typeof ui.adminDayAssignment !== 'object') {
          ui.adminDayAssignment = { open: false, userId: '', dateKey: '', carId: '' };
        }
        return ui.adminDayAssignment;
      }

      function resetAdminDayAssignmentState() {
        ui.adminDayAssignment = { open: false, userId: '', dateKey: '', carId: '' };
      }

      function availableCarsForDate(dateKey) {
        return state.cars.filter(function (car) {
          if (!dateKey || dateKey < carAvailableFrom(car)) return false;
          if (isBlockedDate(dateKey)) return false;
          if (bookingForCarDate(car.id, dateKey)) return false;
          return true;
        }).sort(function (a, b) {
          return String(a.name || '').localeCompare(String(b.name || ''), 'hu');
        });
      }

      function openAdminDayAssignment(userId, dateKey) {
        const user = currentUser();
        if (!user || user.role !== 'admin') return;
        const targetUser = state.users.find(function (item) { return item.id === userId && item.role !== 'admin'; }) || null;
        if (!targetUser) {
          showToast('A kiválasztott futár nem található.', 'error');
          return;
        }
        if (bookingForUserDate(userId, dateKey)) {
          showToast('Erre a napra már van autó hozzárendelve.', 'error');
          return;
        }
        const cars = availableCarsForDate(dateKey);
        if (!cars.length) {
          showToast('Erre a napra nincs szabad autó.', 'error');
          return;
        }
        ui.adminDayAssignment = {
          open: true,
          userId: userId,
          dateKey: dateKey,
          carId: cars[0].id
        };
        render();
      }

      function closeAdminDayAssignment() {
        if (!getAdminDayAssignmentState().open) return;
        resetAdminDayAssignmentState();
        render();
      }

      function setAdminDayAssignmentCar(carId) {
        const modal = getAdminDayAssignmentState();
        modal.carId = String(carId || '');
        render();
      }

      function renderAdminDayAssignmentModal() {
        const modal = getAdminDayAssignmentState();
        if (!modal.open) return '';

        const targetUser = state.users.find(function (item) { return item.id === modal.userId && item.role !== 'admin'; }) || null;
        if (!targetUser) return '';

        const freeCars = availableCarsForDate(modal.dateKey);
        const selectedCar = freeCars.find(function (item) { return item.id === modal.carId; }) || freeCars[0] || null;
        if (!selectedCar) return '';

        return ''
          + '<div class="modal-backdrop">'
          + '  <section class="modal-card admin-quick-modal" role="dialog" aria-modal="true" aria-labelledby="adminDayAssignmentTitle">'
          + '    <div class="modal-head">'
          + '      <div>'
          + '        <div class="modal-kicker">Gyors napi hozzárendelés</div>'
          + '        <div class="modal-title" id="adminDayAssignmentTitle">' + escapeHtml(targetUser.displayName || targetUser.username) + ' • ' + escapeHtml(formatFullDate(modal.dateKey)) + '</div>'
          + '        <div class="modal-sub">Válassz egy szabad autót erre az egy napra. Csak a szabad rendszámok jelennek meg.</div>'
          + '      </div>'
          + '      <button type="button" class="btn icon ghost" data-close-admin-day-assignment aria-label="Bezárás">✕</button>'
          + '    </div>'
          + '    <div class="modal-summary">'
          + '      <span class="summary-chip">👤 ' + escapeHtml(targetUser.displayName || targetUser.username) + '</span>'
          + '      <span class="summary-chip">📅 ' + escapeHtml(formatDisplayDate(modal.dateKey)) + '</span>'
          + '      <span class="summary-chip emphasis">🚗 ' + escapeHtml(String(freeCars.length)) + ' szabad autó</span>'
          + '    </div>'
          + '    <form id="adminDayAssignmentForm" class="modal-form">'
          + '      <div class="modal-block"><div class="modal-block-title">Szabad autók</div><div class="modal-block-sub">A listában csak az adott napra elérhető autók vannak.</div><div class="person-grid">'
          + freeCars.map(function (car) {
              const active = selectedCar && selectedCar.id === car.id;
              return '<button type="button" class="person-pick' + (active ? ' active' : '') + ' secondary" data-admin-day-car="' + escapeHtml(car.id) + '"><span class="person-pick-name">' + escapeHtml(carPlateForDate(car, modal.dateKey)) + '</span><span class="person-pick-sub">' + escapeHtml(car.name) + '</span></button>';
            }).join('')
          + '      </div></div>'
          + '      <div class="modal-note">A mentés egy egyetlen napos admin foglalást hoz létre a kiválasztott futárnak.</div>'
          + '      <input type="hidden" name="userId" value="' + escapeHtml(targetUser.id) + '" />'
          + '      <input type="hidden" name="dateKey" value="' + escapeHtml(modal.dateKey) + '" />'
          + '      <input type="hidden" name="carId" value="' + escapeHtml(selectedCar.id) + '" />'
          + '      <div class="modal-actions">'
          + '        <div class="modal-selected">Kiválasztva: <strong>' + escapeHtml(carPlateForDate(selectedCar, modal.dateKey)) + '</strong> • ' + escapeHtml(selectedCar.name) + '</div>'
          + '        <div class="modal-actions-right">'
          + '          <button type="button" class="btn ghost" data-close-admin-day-assignment>Mégse</button>'
          + '          <button type="submit" class="btn success">Hozzárendelés mentése</button>'
          + '        </div>'
          + '      </div>'
          + '    </form>'
          + '  </section>'
          + '</div>';
      }

      async function submitAdminDayAssignment(form) {
        const modal = getAdminDayAssignmentState();
        const data = new FormData(form);
        const payload = {
          userId: String(data.get('userId') || modal.userId || ''),
          carId: String(data.get('carId') || modal.carId || ''),
          startDate: String(data.get('dateKey') || modal.dateKey || ''),
          endDate: String(data.get('dateKey') || modal.dateKey || '')
        };

        const preview = buildManualAssignmentPreview(payload, undefined, { adminOverrideRestrictions: true });
        if (preview && preview.fatalMessage) {
          showToast(preview.fatalMessage, 'error');
          return;
        }

        await withBusyFormSubmit(form, 'Mentés...', async function () {
          try {
            await submitAction('createBooking', {
              payload: payload,
              allowPartial: false
            });
            closeAdminDayAssignment();
            showToast('Az autó hozzárendelve a kiválasztott naphoz.', 'success');
          } catch (error) {
            showToast(error.message || 'A napi hozzárendelés nem sikerült.', 'error');
          }
        });
      }

      function getAdminQuickBookingState() {
        if (!ui.adminQuickBooking || typeof ui.adminQuickBooking !== 'object') {
          ui.adminQuickBooking = { open: false, carId: '', dateKey: '', userId: '', startDate: '', endDate: '' };
        }
        return ui.adminQuickBooking;
      }

      function resetAdminQuickBookingState() {
        ui.adminQuickBooking = { open: false, carId: '', dateKey: '', userId: '', startDate: '', endDate: '' };
      }

      function pickAdminQuickBookingDefaultUser(car) {
        const users = state.users.filter(function (item) { return item.role !== 'admin'; });
        if (!users.length) return '';
        const allowed = carAllowedUserIds(car);
        const preferred = users.find(function (item) { return allowed.indexOf(item.id) !== -1; });
        return preferred ? preferred.id : users[0].id;
      }

      function openAdminQuickBooking(carId, dateKey) {
        const user = currentUser();
        if (!user || user.role !== 'admin') return;
        const car = state.cars.find(function (item) { return item.id === carId; }) || null;
        if (!car) {
          showToast('A kiválasztott autó nem található.', 'error');
          return;
        }
        ui.adminQuickBooking = {
          open: true,
          carId: carId,
          dateKey: dateKey,
          userId: pickAdminQuickBookingDefaultUser(car),
          startDate: dateKey,
          endDate: dateKey
        };
        render();
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(function () {
            const selected = document.querySelector('[data-admin-quick-user].active');
            const firstField = selected || document.querySelector('#adminQuickBookingForm input[name="startDate"]');
            if (firstField && typeof firstField.focus === 'function') {
              firstField.focus();
            }
          });
        }
      }

      function closeAdminQuickBooking() {
        if (!getAdminQuickBookingState().open) return;
        resetAdminQuickBookingState();
        render();
      }

      function setAdminQuickBookingUser(userId) {
        const modal = getAdminQuickBookingState();
        modal.userId = String(userId || '');
        render();
      }

      function updateAdminQuickBookingDates(startDate, endDate) {
        const modal = getAdminQuickBookingState();
        if (typeof startDate === 'string') modal.startDate = startDate;
        if (typeof endDate === 'string') modal.endDate = endDate;
      }

      function renderAdminQuickBookingModal() {
        const modal = getAdminQuickBookingState();
        if (!modal.open) return '';

        const car = state.cars.find(function (item) { return item.id === modal.carId; }) || null;
        if (!car) return '';

        const users = state.users.filter(function (item) { return item.role !== 'admin'; });
        const allowedIds = carAllowedUserIds(car);
        const assignedUsers = users.filter(function (item) { return allowedIds.indexOf(item.id) !== -1; });
        const otherUsers = users.filter(function (item) { return allowedIds.indexOf(item.id) === -1; });
        const selectedUser = users.find(function (item) { return item.id === modal.userId; }) || null;
        const startDateValue = modal.startDate || modal.dateKey;
        const endDateValue = modal.endDate || modal.dateKey;
        const plateLabel = carPlateForDate(car, modal.dateKey);

        function renderUserButton(item, tone) {
          const isActive = selectedUser && selectedUser.id === item.id;
          return '<button type="button" class="person-pick' + (isActive ? ' active' : '') + (tone ? (' ' + tone) : '') + '" data-admin-quick-user="' + escapeHtml(item.id) + '">'
            + '<span class="person-pick-name">' + escapeHtml(item.displayName || item.username || 'Ismeretlen') + '</span>'
            + '<span class="person-pick-sub">' + escapeHtml(item.username || 'Felhasználó') + '</span>'
            + '</button>';
        }

        return ''
          + '<div class="modal-backdrop">'
          + '  <section class="modal-card admin-quick-modal" role="dialog" aria-modal="true" aria-labelledby="adminQuickBookingTitle">'
          + '    <div class="modal-head">'
          + '      <div>'
          + '        <div class="modal-kicker">Admin foglalás</div>'
          + '        <div class="modal-title" id="adminQuickBookingTitle">' + escapeHtml(car.name) + ' • ' + escapeHtml(formatFullDate(modal.dateKey)) + '</div>'
          + '        <div class="modal-sub">' + escapeHtml(plateLabel) + ' • A zöld napból gyorsan létrehozhatsz admin foglalást.</div>'
          + '      </div>'
          + '      <button type="button" class="btn icon ghost" data-close-admin-quick-booking aria-label="Bezárás">✕</button>'
          + '    </div>'
          + '    <div class="modal-summary">'
          + '      <span class="summary-chip">📅 ' + escapeHtml(formatDisplayDate(modal.dateKey)) + '</span>'
          + '      <span class="summary-chip">🚗 ' + escapeHtml(car.name) + '</span>'
          + '      ' + (carHasRestrictions(car)
                ? '<span class="summary-chip emphasis">🔓 Adminból a hozzárendelés nem korlátoz</span>'
                : '<span class="summary-chip emphasis">⚡ Egy kattintásból admin foglalás</span>')
          + '    </div>'
          + '    <form id="adminQuickBookingForm" class="modal-form">'
          + '      ' + (!users.length
                ? '<div class="modal-empty">Nincs még létrehozott sofőr. Előbb hozz létre felhasználót az admin felületen.</div>'
                : '')
          + '      ' + (assignedUsers.length
                ? '<div class="modal-block"><div class="modal-block-title">Autóhoz rendelt emberek</div><div class="modal-block-sub">Ők kiemelten jelennek meg, de adminból bárkit kiválaszthatsz.</div><div class="person-grid">' + assignedUsers.map(function (item) { return renderUserButton(item, 'preferred'); }).join('') + '</div></div>'
                : '')
          + '      ' + (otherUsers.length
                ? '<div class="modal-block"><div class="modal-block-title">Összes többi sofőr</div><div class="modal-block-sub">Ezzel a módszerrel nekik is tudsz foglalni erre az autóra.</div><div class="person-grid">' + otherUsers.map(function (item) { return renderUserButton(item, 'secondary'); }).join('') + '</div></div>'
                : '')
          + '      <div class="modal-grid">'
          + '        <div class="field">'
          + '          <label class="label" for="adminQuickStartDate">Kezdő dátum</label>'
          + '          <input class="input" id="adminQuickStartDate" name="startDate" type="date" value="' + escapeHtml(startDateValue) + '" required />'
          + '        </div>'
          + '        <div class="field">'
          + '          <label class="label" for="adminQuickEndDate">Záró dátum</label>'
          + '          <input class="input" id="adminQuickEndDate" name="endDate" type="date" value="' + escapeHtml(endDateValue) + '" required />'
          + '        </div>'
          + '      </div>'
          + '      <div class="modal-note">Foglalásnál a meglévő autófoglalásokat és tiltott napokat továbbra is figyeli a rendszer, de az autóhoz rendelt emberek listája adminból nem korlátoz.</div>'
          + '      <input type="hidden" name="userId" value="' + escapeHtml(selectedUser ? selectedUser.id : '') + '" />'
          + '      <input type="hidden" name="carId" value="' + escapeHtml(car.id) + '" />'
          + '      <div class="modal-actions">'
          + '        <div class="modal-selected">' + (selectedUser ? ('Kiválasztva: <strong>' + escapeHtml(selectedUser.displayName || selectedUser.username) + '</strong>') : 'Válassz egy embert a foglaláshoz.') + '</div>'
          + '        <div class="modal-actions-right">'
          + '          <button type="button" class="btn ghost" data-close-admin-quick-booking>Mégse</button>'
          + '          <button type="submit" class="btn success"' + (!users.length ? ' disabled' : '') + '>' + (selectedUser ? 'Admin foglalás mentése' : 'Válassz embert') + '</button>'
          + '        </div>'
          + '      </div>'
          + '    </form>'
          + '  </section>'
          + '</div>';
      }

      async function submitAdminQuickBooking(form) {
        const modal = getAdminQuickBookingState();
        const car = state.cars.find(function (item) { return item.id === modal.carId; }) || null;
        if (!car) {
          showToast('A kiválasztott autó már nem érhető el.', 'error');
          return;
        }
        const data = new FormData(form);
        const payload = {
          userId: String(data.get('userId') || ''),
          carId: String(data.get('carId') || modal.carId || ''),
          startDate: String(data.get('startDate') || modal.dateKey || ''),
          endDate: String(data.get('endDate') || modal.dateKey || '')
        };

        const preview = buildManualAssignmentPreview(payload, undefined, { adminOverrideRestrictions: true });
        if (preview && preview.fatalMessage) {
          showToast(preview.fatalMessage, 'error');
          return;
        }
        if (preview && preview.allowPartial && !confirm(preview.confirmMessage || 'Biztosan mented a részleges foglalást?')) {
          return;
        }

        await withBusyFormSubmit(form, 'Mentés...', async function () {
          try {
            await submitAction('createBooking', {
              payload: payload,
              allowPartial: Boolean(preview && preview.allowPartial)
            }, {
              closeAdminQuickBooking: true,
              adminView: 'admin',
              adminSection: 'home'
            });
          } catch (error) {
            showToast(error.message || 'Az admin foglalás mentése nem sikerült.', 'error');
          }
        });
      }

      function formatFullDate(key) {
        const d = parseDateKey(key);
        return d.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric' });
      }

      function findUnifiedCarSuggestion(userId, entries) {
        const usageCount = {};
        entries.forEach(function (entry) {
          usageCount[entry.carId] = (usageCount[entry.carId] || 0) + 1;
        });

        const candidates = state.cars.map(function (car) {
          const isFreeForWholeRun = entries.every(function (entry) {
            const booking = bookingForCarDate(car.id, entry.dateKey);
            return !booking || booking.userId === userId;
          });

          if (!userCanBookCar(car, userId)) return null;
          if (!isFreeForWholeRun) return null;
          return { car: car, score: usageCount[car.id] || 0 };
        }).filter(Boolean).sort(function (a, b) {
          if (b.score !== a.score) return b.score - a.score;
          return a.car.name.localeCompare(b.car.name, 'hu');
        });

        return candidates.length ? candidates[0].car : null;
      }

      function buildAssignmentSuggestions() {
        const monthKey = toMonthKey(ui.monthCursor);
        const suggestions = [];

        state.users.filter(function (user) { return user.role !== 'admin'; }).forEach(function (user) {
          const perDay = {};

          state.bookings.filter(function (booking) {
            return booking.userId === user.id;
          }).forEach(function (booking) {
            let cursor = booking.startDate;
            while (cursor <= booking.endDate) {
              perDay[cursor] = { dateKey: cursor, carId: booking.carId, bookingId: booking.id };
              cursor = addDaysToDateKey(cursor, 1);
            }
          });

          const dates = Object.keys(perDay).sort();
          let run = [];

          function flushRun() {
            if (run.length < 3) {
              run = [];
              return;
            }

            const distinctCars = Array.from(new Set(run.map(function (entry) { return entry.carId; })));
            if (distinctCars.length < 2) {
              run = [];
              return;
            }

            const touchesCurrentMonth = run.some(function (entry) {
              return monthKeyFromDateKey(entry.dateKey) === monthKey;
            });
            if (!touchesCurrentMonth) {
              run = [];
              return;
            }

            const suggestedCar = findUnifiedCarSuggestion(user.id, run);
            const route = run.map(function (entry, idx) {
              const car = state.cars.find(function (item) { return item.id === entry.carId; });
              const carName = car ? car.name : 'Ismeretlen autó';
              if (idx > 0) {
                const prev = state.cars.find(function (item) { return item.id === run[idx - 1].carId; });
                if (prev && prev.name === carName) return null;
              }
              return carName;
            }).filter(Boolean).join(' → ');

            suggestions.push({
              userId: user.id,
              userName: user.displayName || user.username,
              startDate: run[0].dateKey,
              endDate: run[run.length - 1].dateKey,
              route: route,
              days: run.length,
              suggestedCar: suggestedCar
            });
            run = [];
          }

          dates.forEach(function (dateKey, index) {
            if (!run.length) {
              run = [perDay[dateKey]];
              return;
            }

            const prevDate = dates[index - 1];
            if (dateKey === addDaysToDateKey(prevDate, 1)) {
              run.push(perDay[dateKey]);
            } else {
              flushRun();
              run = [perDay[dateKey]];
            }
          });

          flushRun();
        });

        return suggestions.sort(function (a, b) {
          return (a.startDate + '_' + a.userName).localeCompare(b.startDate + '_' + b.userName, 'hu');
        }).slice(0, 8);
      }

      function shortName(user) {
        const label = user ? (user.displayName || user.username || '') : '';
        return label.split(' ')[0] || 'Foglalt';
      }

      function escapeHtml(value) {
        return String(value == null ? '' : value)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function getMonthCells(date) {
        const first = startOfMonth(date);
        const totalDays = endOfMonth(date).getDate();
        const leading = (first.getDay() + 6) % 7;
        const cells = [];
        for (let i = 0; i < leading; i += 1) {
          cells.push({ type: 'blank', id: 'b_' + i });
        }
        for (let day = 1; day <= totalDays; day += 1) {
          const current = new Date(date.getFullYear(), date.getMonth(), day);
          cells.push({
            type: 'day',
            id: 'd_' + day,
            day: day,
            key: toDateKey(current)
          });
        }
        return cells;
      }

      function bookingOccupies(booking, dateKey) {
        return booking.startDate <= dateKey && booking.endDate >= dateKey;
      }

      function bookingForCarDate(carId, dateKey) {
        return state.bookings.find(function (booking) {
          return booking.carId === carId && bookingOccupies(booking, dateKey);
        }) || null;
      }

      // Segédfüggvény: egy felhasználónak van-e foglalása az adott napon (bármelyik autóra).
      function bookingForUserDate(userId, dateKey) {
        return state.bookings.find(function (booking) {
          return booking.userId === userId && bookingOccupies(booking, dateKey);
        }) || null;
      }

      function bookingForCarDateExcluding(carId, dateKey, ignoreId) {
        return state.bookings.find(function (booking) {
          if (ignoreId && booking.id === ignoreId) return false;
          return booking.carId === carId && bookingOccupies(booking, dateKey);
        }) || null;
      }

      function bookingForUserDateExcluding(userId, dateKey, ignoreId) {
        return state.bookings.find(function (booking) {
          if (ignoreId && booking.id === ignoreId) return false;
          return booking.userId === userId && bookingOccupies(booking, dateKey);
        }) || null;
      }

      function summarizeDateKeys(dateKeys, limit) {
        const dates = Array.from(new Set((dateKeys || []).filter(Boolean))).sort();
        if (!dates.length) return '';
        const maxItems = typeof limit === 'number' ? limit : dates.length;
        const selected = dates.slice(0, maxItems);
        const parts = [];
        let start = selected[0];
        let previous = selected[0];
        selected.slice(1).forEach(function (current) {
          if (current === addDaysToDateKey(previous, 1)) {
            previous = current;
            return;
          }
          parts.push(start === previous ? formatDisplayDate(start) : (formatDisplayDate(start) + ' - ' + formatDisplayDate(previous)));
          start = current;
          previous = current;
        });
        parts.push(start === previous ? formatDisplayDate(start) : (formatDisplayDate(start) + ' - ' + formatDisplayDate(previous)));
        return dates.length > selected.length
          ? parts.join(', ') + ' +' + (dates.length - selected.length) + ' további nap'
          : parts.join(', ');
      }

      function cancellationRequestForBookingDate(bookingId, dateKey) {
        return state.cancellationRequests.find(function (request) {
          return request.bookingId === bookingId && request.dateKey === dateKey;
        }) || null;
      }


function rejectionResponseForBookingDate(bookingId, dateKey) {
  return state.cancellationResponses.find(function (response) {
    return response.bookingId === bookingId && response.dateKey === dateKey && response.status === 'rejected';
  }) || null;
}

function tomorrowKey() {
  return addDaysToDateKey(todayKey(), 1);
}

function publicPendingCellKey(carId, dateKey) {
  return String(carId || '') + '__' + String(dateKey || '');
}

function cancellationPendingKey(bookingId, dateKey) {
  return String(bookingId || '') + '__' + String(dateKey || '');
}

function isPendingPublicBooking(carId, dateKey) {
  return ui.pendingPublicBookingKey === publicPendingCellKey(carId, dateKey);
}

function isPendingCancellation(bookingId, dateKey) {
  return ui.pendingCancellationKey === cancellationPendingKey(bookingId, dateKey);
}

function bookingGraceRemainingMs(booking) {
  if (!booking || !booking.createdAt) return 0;
  const createdAt = new Date(booking.createdAt).getTime();
  if (!Number.isFinite(createdAt)) return 0;
  return Math.max(0, DIRECT_CANCEL_GRACE_MS - (Date.now() - createdAt));
}

function canInstantCancelBooking(booking, dateKey) {
  return Boolean(booking && bookingOccupies(booking, dateKey) && bookingGraceRemainingMs(booking) > 0);
}

function carHasVisibleFreeDay(car, user) {
  const availableFrom = carAvailableFrom(car);
  return getMonthCells(ui.monthCursor).some(function (cell) {
    if (cell.type === 'blank') return false;
    if (cell.key < todayKey()) return false;
    if (cell.key < availableFrom) return false;
    if (isBlockedDate(cell.key)) return false;
    if (bookingForCarDate(car.id, cell.key)) return false;
    if (user && user.role !== 'admin' && !userCanBookCar(car, user.id)) return false;
    if (user && user.role !== 'admin' && bookingForUserDate(user.id, cell.key)) return false;
    return true;
  });
}

function carIsAvailableTodayOrTomorrow(car, user) {
  return [todayKey(), tomorrowKey()].some(function (dateKey) {
    if (monthKeyFromDateKey(dateKey) !== toMonthKey(ui.monthCursor)) return false;
    if (dateKey < carAvailableFrom(car)) return false;
    if (isBlockedDate(dateKey)) return false;
    if (bookingForCarDate(car.id, dateKey)) return false;
    if (user && user.role !== 'admin' && bookingForUserDate(user.id, dateKey)) return false;
    return true;
  });
}

function carHasMyBookingInMonth(car, user) {
  if (!user) return false;
  return state.bookings.some(function (booking) {
    return booking.userId === user.id && booking.carId === car.id && bookingTouchesMonth(booking, ui.monthCursor);
  });
}

function buildManualAssignmentPreview(payload, ignoreBookingId, options) {
  const opts = options || {};
  const userId = String(payload && payload.userId ? payload.userId : '');
  const carId = String(payload && payload.carId ? payload.carId : '');
  const startDate = String(payload && payload.startDate ? payload.startDate : '');
  const endDate = String(payload && payload.endDate ? payload.endDate : '');
  const minBackDate = firstDayOfCurrentMonthKey();
  const selectedUser = state.users.find(function (item) { return item.id === userId && item.role !== 'admin'; }) || null;
  const selectedCar = state.cars.find(function (item) { return item.id === carId; }) || null;

  if (!userId || !carId || !startDate || !endDate) {
    return { fatalMessage: 'Minden mezőt ki kell tölteni a kézi foglaláshoz.' };
  }
  if (!selectedUser) {
    return { fatalMessage: 'A kiválasztott felhasználó nem létezik.' };
  }
  if (!selectedCar) {
    return { fatalMessage: 'A kiválasztott autó nem létezik.' };
  }
  if (!opts.adminOverrideRestrictions && !userCanBookCar(selectedCar, userId)) {
    return { fatalMessage: selectedCar.name + ' csak a kijelölt embereknek foglalható.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return { fatalMessage: 'Érvényes kezdő és záró dátum szükséges.' };
  }
  if (startDate < minBackDate) {
    return { fatalMessage: 'Kézi foglalás minimum ' + minBackDate + '-tól rögzíthető.' };
  }
  if (endDate < startDate) {
    return { fatalMessage: 'A záró dátum nem lehet korábbi a kezdő dátumnál.' };
  }

  const availableFrom = carAvailableFrom(selectedCar);
  const effectiveStart = startDate < availableFrom ? availableFrom : startDate;
  const dates = effectiveStart <= endDate ? enumerateDateKeys(effectiveStart, endDate) : [];
  const skippedBeforeAvailable = startDate < availableFrom ? enumerateDateKeys(startDate, addDaysToDateKey(effectiveStart, -1)) : [];
  const skippedBlocked = [];
  const carConflicts = [];
  const userConflicts = [];
  const allowedDates = [];

  dates.forEach(function (dateKey) {
    if (isBlockedDate(dateKey)) {
      skippedBlocked.push(dateKey);
      return;
    }
    const carConflict = bookingForCarDateExcluding(carId, dateKey, ignoreBookingId);
    if (carConflict) {
      const otherUser = state.users.find(function (item) { return item.id === carConflict.userId; });
      carConflicts.push({
        dateKey: dateKey,
        bookingId: carConflict.id,
        userLabel: otherUser ? (otherUser.displayName || otherUser.username || 'Ismeretlen') : 'Ismeretlen',
        plateLabel: carPlateForDate(selectedCar, dateKey)
      });
      return;
    }
    const userConflict = bookingForUserDateExcluding(userId, dateKey, ignoreBookingId);
    if (userConflict) {
      const otherCar = state.cars.find(function (item) { return item.id === userConflict.carId; });
      userConflicts.push({
        dateKey: dateKey,
        bookingId: userConflict.id,
        carLabel: otherCar ? otherCar.name : 'Másik autó'
      });
      return;
    }
    allowedDates.push(dateKey);
  });

  if (!allowedDates.length) {
    const reasons = [];
    if (skippedBeforeAvailable.length) reasons.push(selectedCar.name + ' csak ' + formatFullDate(availableFrom) + '-tól elérhető');
    if (skippedBlocked.length) reasons.push('tiltott nap: ' + summarizeDateKeys(skippedBlocked, 6));
    if (carConflicts.length) reasons.push('már foglalt: ' + summarizeDateKeys(carConflicts.map(function (item) { return item.dateKey; }), 6));
    if (userConflicts.length) reasons.push('a felhasználónak már van másik autója: ' + summarizeDateKeys(userConflicts.map(function (item) { return item.dateKey; }), 6));
    return { fatalMessage: reasons.join('; ') || 'A kiválasztott időszakból egyetlen nap sem foglalható.' };
  }

  const skippedTotal = skippedBeforeAvailable.length + skippedBlocked.length + carConflicts.length + userConflicts.length;
  if (!skippedTotal) {
    return { allowPartial: false };
  }

  const lines = [
    'Nem minden nap foglalható ebben az időszakban.',
    'A rendszer csak a szabad napokat fogja rögzíteni.'
  ];
  if (skippedBeforeAvailable.length) {
    lines.push('- ' + selectedCar.name + ' csak ' + formatFullDate(availableFrom) + '-tól érhető el: ' + summarizeDateKeys(skippedBeforeAvailable, 4));
  }
  if (skippedBlocked.length) {
    lines.push('- Tiltott / ünnepnap: ' + summarizeDateKeys(skippedBlocked, 6));
  }
  if (carConflicts.length) {
    const firstConflict = carConflicts[0];
    lines.push('- A ' + firstConflict.plateLabel + ' rendszámú autón ' + formatDisplayDate(firstConflict.dateKey) + ' ' + firstConflict.userLabel + 'nak már foglalása van. Ezek a napok kimaradnak.');
  }
  if (userConflicts.length) {
    const firstUserConflict = userConflicts[0];
    lines.push('- A kiválasztott embernek ' + formatDisplayDate(firstUserConflict.dateKey) + ' napra már van másik foglalása (' + firstUserConflict.carLabel + '). Ezek a napok is kimaradnak.');
  }
  lines.push('Foglalható napok: ' + summarizeDateKeys(allowedDates, 8) + '.');
  lines.push('Biztosan mented a részleges foglalást?');

  return {
    allowPartial: true,
    confirmMessage: lines.join('\n')
  };
}


async function withBusyTrigger(target, busyText, callback) {
  if (!target) {
    return await callback();
  }
  const previousText = target.textContent;
  target.disabled = true;
  if (busyText) {
    target.textContent = busyText;
  }
  try {
    return await callback();
  } finally {
    if (target.isConnected) {
      target.disabled = false;
      target.textContent = previousText;
    }
  }
}

async function withBusyFormSubmit(form, busyText, callback) {
  const button = form ? form.querySelector('button[type="submit"]') : null;
  return await withBusyTrigger(button, busyText, callback);
}

      function bookingTouchesMonth(booking, monthDate) {
        const monthStart = toDateKey(startOfMonth(monthDate));
        const monthEnd = toDateKey(endOfMonth(monthDate));
        return !(booking.endDate < monthStart || booking.startDate > monthEnd);
      }

      function currentUser() {
        return state.user;
      }

      function viewMode() {
        const user = currentUser();
        if (state.loading) return 'loading';
        if (!user) return 'login';
        if (user.role !== 'admin') return 'public';
        return ui.adminView === 'public' ? 'public' : 'admin';
      }

      function clampMonthCursor() {
        const user = currentUser();
        if (!user) {
          ui.monthCursor = startOfMonth(new Date());
          return;
        }
        if (user.role === 'admin' && viewMode() === 'admin') {
          return;
        }
        const maxMonth = currentViewerOpenUntilMonthKey();
        if (toMonthKey(ui.monthCursor) > maxMonth) {
          ui.monthCursor = parseMonthKey(maxMonth);
        }
      }

      function showToast(message, type) {
        const toast = document.getElementById('toast');
        if (!toast) return;
        toast.className = 'toast show ' + (type === 'error' ? 'error' : 'success');
        toast.querySelector('.toast-body').textContent = message;
        clearTimeout(showToast._timer);
        showToast._timer = setTimeout(function () {
          toast.className = 'toast';
        }, 2800);
      }

      function formatDateTime(value) {
        if (!value) return '—';
        const date = new Date(value);
        if (!Number.isFinite(date.getTime())) return '—';
        return date.toLocaleString('hu-HU', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        });
      }

      function isStandaloneMode() {
        return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      }

      function isIosDevice() {
        return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
      }

      function activeBookingForUser(userId, dateKey) {
        return state.bookings.find(function (booking) {
          return booking.userId === userId && bookingOccupies(booking, dateKey || todayKey());
        }) || null;
      }

      function courierUsers() {
        return state.users.filter(function (item) { return item.role !== 'admin'; }).slice().sort(function (a, b) {
          return String(a.displayName || a.username || '').localeCompare(String(b.displayName || b.username || ''), 'hu');
        });
      }

      function selectedCourierUser() {
        var users = courierUsers();
        if (!users.length) {
          ui.courierReportUserId = '';
          return null;
        }
        var match = users.find(function (item) { return item.id === ui.courierReportUserId; }) || null;
        if (!match) {
          match = users[0];
          ui.courierReportUserId = match.id;
        }
        return match;
      }

      function platesForCourierMonth(userId, monthDate) {
        var plates = {};
        getMonthCells(monthDate).forEach(function (cell) {
          if (cell.type !== 'day') return;
          var booking = bookingForUserDate(userId, cell.key);
          if (!booking) return;
          var car = state.cars.find(function (item) { return item.id === booking.carId; }) || null;
          if (!car) return;
          plates[carPlateForDate(car, cell.key)] = true;
        });
        return Object.keys(plates).sort();
      }

      
      function deliveryReportForUserDate(userId, dateKey) {
        return (state.deliveryReports || []).find(function (item) {
          return item.userId === userId && item.dateKey === dateKey;
        }) || null;
      }

      function gpsSessionsForUserDate(userId, dateKey) {
        return (state.gpsSessions || []).filter(function (item) {
          return item.userId === userId && item.dateKey === dateKey;
        }).sort(function (a, b) {
          return String(a.startedAt || '').localeCompare(String(b.startedAt || ''));
        });
      }

      function gpsActiveSessionForUserDate(userId, dateKey) {
        return gpsSessionsForUserDate(userId, dateKey).find(function (item) {
          return item.status === 'running';
        }) || null;
      }

      function gpsActiveSessionForCurrentUser() {
        var user = currentUser();
        if (!user || user.role !== 'user') return null;
        return gpsActiveSessionForUserDate(user.id, todayKey());
      }

      function reportPrivateKm(report) {
        return Number(report && Number.isFinite(Number(report.privateKm)) ? report.privateKm : 0) || 0;
      }

      function reportBusinessKm(report) {
        return Number(report && Number.isFinite(Number(report.businessKm)) ? report.businessKm : 0) || 0;
      }

      function reportGpsTotalKm(report) {
        if (report && Number.isFinite(Number(report.gpsTotalKm))) {
          return Number(report.gpsTotalKm);
        }
        return reportPrivateKm(report) + reportBusinessKm(report);
      }

      function gpsPointsForUserDate(userId, dateKey) {
        return (state.gpsReports || []).filter(function (item) {
          return item.userId === userId && String(item.recordedAt || '').slice(0, 10) === dateKey;
        }).sort(function (a, b) {
          return String(a.recordedAt || '').localeCompare(String(b.recordedAt || ''));
        });
      }

      function toRadians(value) {
        return Number(value || 0) * Math.PI / 180;
      }

      function haversineKm(lat1, lng1, lat2, lng2) {
        var R = 6371;
        var dLat = toRadians(lat2 - lat1);
        var dLng = toRadians(lng2 - lng1);
        var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
      }

      function gpsRawDistanceKmForPoints(points) {
        if (!Array.isArray(points) || points.length < 2) return 0;
        var total = 0;
        for (var i = 1; i < points.length; i += 1) {
          var prev = points[i - 1];
          var curr = points[i];
          var segment = haversineKm(Number(prev.lat), Number(prev.lng), Number(curr.lat), Number(curr.lng));
          if (Number.isFinite(segment) && segment >= 0 && segment < 150) total += segment;
        }
        return Math.round(total * 10) / 10;
      }

      function gpsRawDistanceKmForUserDate(userId, dateKey) {
        return gpsRawDistanceKmForPoints(gpsPointsForUserDate(userId, dateKey));
      }

      function gpsPrivateKmForUserDate(userId, dateKey) {
        var report = deliveryReportForUserDate(userId, dateKey);
        var session = gpsActiveSessionForUserDate(userId, dateKey);
        return Math.round((reportPrivateKm(report) + Number(session && session.privateKm || 0)) * 10) / 10;
      }

      function gpsBusinessKmForUserDate(userId, dateKey) {
        var report = deliveryReportForUserDate(userId, dateKey);
        var session = gpsActiveSessionForUserDate(userId, dateKey);
        return Math.round((reportBusinessKm(report) + Number(session && session.businessKm || 0)) * 10) / 10;
      }

      function gpsDistanceKmForUserDate(userId, dateKey) {
        var report = deliveryReportForUserDate(userId, dateKey);
        var session = gpsActiveSessionForUserDate(userId, dateKey);
        var combined = reportGpsTotalKm(report) + Number(session && session.totalKm || 0);
        if (combined > 0) {
          return Math.round(combined * 10) / 10;
        }
        return gpsRawDistanceKmForUserDate(userId, dateKey);
      }

      function formatKm(value) {
        if (!Number.isFinite(Number(value))) return '—';
        return (Math.round(Number(value) * 10) / 10).toLocaleString('hu-HU', { minimumFractionDigits: 0, maximumFractionDigits: 1 }) + ' km';
      }

      function courierDailyRows(userId, monthDate) {
        var rows = [];
        getMonthCells(monthDate).forEach(function (cell) {
          if (cell.type !== 'day') return;
          var booking = bookingForUserDate(userId, cell.key);
          var report = deliveryReportForUserDate(userId, cell.key);
          var gpsKm = gpsDistanceKmForUserDate(userId, cell.key);
          if (!booking && !report && gpsKm <= 0) return;
          var car = booking ? (state.cars.find(function (item) { return item.id === booking.carId; }) || null) : null;
          rows.push({ dateKey: cell.key, booking: booking, report: report, gpsKm: gpsKm, car: car });
        });
        return rows;
      }

      function defaultCourierMetricDate(userId, monthDate) {
        var rows = courierDailyRows(userId, monthDate);
        if (rows.length) return rows[0].dateKey;
        var today = todayKey();
        if (toMonthKey(monthDate) === today.slice(0, 7)) return today;
        return toMonthKey(monthDate) + '-01';
      }

      function selectedCourierMetricDate(userId, monthDate) {
        var fallback = defaultCourierMetricDate(userId, monthDate);
        var selected = String(ui.courierMetricDateKey || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(selected) || selected.slice(0, 7) !== toMonthKey(monthDate)) {
          ui.courierMetricDateKey = fallback;
          return fallback;
        }
        return selected;
      }

      function courierReportViewMode() {
        return ui.courierReportView === 'day' ? 'day' : 'month';
      }


function normalizeReportRounds(report) {
  var rounds = report && Array.isArray(report.rounds) ? report.rounds : [];
  var cleaned = rounds.map(function (item, index) {
    var count = Number(item && item.addressCount);
    if (!Number.isFinite(count) || count <= 0) return null;
    return {
      index: Number(item && item.index) || (index + 1),
      addressCount: Math.round(count)
    };
  }).filter(Boolean);
  if (cleaned.length) return cleaned;
  var fallback = Number(report && report.addressCount || 0);
  if (Number.isFinite(fallback) && fallback > 0) {
    return [{ index: 1, addressCount: Math.round(fallback) }];
  }
  return [];
}

function reportRoundCount(report) {
  return normalizeReportRounds(report).length;
}

function reportAddressTotal(report) {
  var rounds = normalizeReportRounds(report);
  if (rounds.length) {
    return rounds.reduce(function (sum, item) { return sum + Number(item.addressCount || 0); }, 0);
  }
  return Number(report && report.addressCount || 0);
}

function reportDeliveredTotal(report) {
  if (report && Number.isFinite(Number(report.deliveredCount))) {
    return Number(report.deliveredCount);
  }
  return reportAddressTotal(report);
}

function reportRoundSummary(report) {
  var rounds = normalizeReportRounds(report);
  if (!rounds.length) return 'Még nincs rögzített kör';
  return rounds.map(function (item) {
    return item.index + '. kör: ' + item.addressCount + ' cím';
  }).join(' • ');
}


function reportIsClosed(report) {
  return Boolean(report && report.isClosed);
}

function reportClosedLabel(report) {
  if (!reportIsClosed(report)) return 'Nyitott nap';
  var stamp = String(report && (report.closedAt || report.updatedAt || '') || '');
  if (!stamp) return 'Lezárva';
  return 'Lezárva: ' + formatDateTime(stamp);
}

function nextRoundIndex(report) {
  var rounds = normalizeReportRounds(report).filter(function (item) { return item.index >= 1 && item.index <= 4; });
  for (var i = 1; i <= 4; i += 1) {
    if (!rounds.some(function (item) { return item.index === i; })) return i;
  }
  return 5;
}

function reportRoundsLimited(report) {
  return normalizeReportRounds(report).filter(function (item) { return item.index >= 1 && item.index <= 4; }).sort(function (a, b) { return a.index - b.index; });
}

function userRoundDraftState(report) {
  var draft = ui.userRoundDraft || { open: false, index: 1 };
  var rounds = reportRoundsLimited(report);
  var maxIndex = nextRoundIndex(report);
  if (!draft.open) return { open: false, index: Math.min(maxIndex, 4) };
  var existing = rounds.some(function (item) { return item.index === draft.index; });
  if (!existing && (draft.index < 1 || draft.index > 4 || draft.index > maxIndex)) {
    return { open: false, index: Math.min(maxIndex, 4) };
  }
  return { open: true, index: draft.index };
}

function selectedOverviewCouriers() {
  var users = courierUsers();
  if (!users.length) {
    ui.overviewCourierIds = [];
    return [];
  }
  var selected = Array.isArray(ui.overviewCourierIds) ? ui.overviewCourierIds.slice() : [];
  selected = selected.filter(function (userId) {
    return users.some(function (item) { return item.id === userId; });
  });
  if (!selected.length) {
    selected = users.slice(0, Math.min(users.length, 4)).map(function (item) { return item.id; });
  }
  ui.overviewCourierIds = selected;
  return users.filter(function (item) { return selected.indexOf(item.id) !== -1; });
}

function overviewCourierSummary() {
  var selected = selectedOverviewCouriers();
  if (!selected.length) return 'Nincs kiválasztott futár';
  if (selected.length === 1) return selected[0].displayName || selected[0].username;
  return selected.length + ' futár kiválasztva';
}

      
function renderAdminSectionTabs(activeSection) {
  var section = activeSection === 'home' || activeSection === 'reports' || activeSection === 'gps' ? activeSection : 'bookings';
  var items = [
    { id: 'home', label: 'Kezdőlap', sub: 'futár nézet / autó naptárak' },
    { id: 'bookings', label: 'Foglalás kezelés', sub: 'naptár, beosztás, emberek és autók' },
    { id: 'reports', label: 'Riportok', sub: 'körök, címek és napi futár riportok' },
    { id: 'gps', label: 'GPS monitor', sub: 'külön admin térkép nézet' }
  ];
  return '<section class="section"><div class="admin-tabbar">' + items.map(function (item) {
    return '<button type="button" class="admin-tab-button' + (section === item.id ? ' active' : '') + '" data-admin-section="' + escapeHtml(item.id) + '"><span>' + escapeHtml(item.label) + '</span><small>' + escapeHtml(item.sub) + '</small></button>';
  }).join('') + '</div></section>';
}


function renderCourierReportPanel() {
  var users = courierUsers();
  if (!users.length) {
    return '<section class="card panel courier-overview-shell booking-management-shell"><div class="panel-title">Foglalás kezelés</div><div class="panel-sub">Még nincs létrehozott futár a rendszerben.</div></section>';
  }

  var courier = selectedCourierUser();
  var monthDate = ui.courierMonthCursor || startOfMonth(new Date());
  var plates = platesForCourierMonth(courier.id, monthDate);
  var bookedDays = 0;
  var freeDays = 0;
  var cells = getMonthCells(monthDate).map(function (cell) {
    if (cell.type === 'blank') {
      return '<div class="day blank static"></div>';
    }
    var booking = bookingForUserDate(courier.id, cell.key);
    if (!booking) {
      freeDays += 1;
      var freeCars = availableCarsForDate(cell.key);
      var canAssign = cell.key >= firstDayOfCurrentMonthKey() && freeCars.length > 0;
      if (canAssign) {
        return '<button type="button" class="day report-day idle assignable simple-free" data-admin-assign-user-day="' + escapeHtml(courier.id) + '" data-admin-assign-date="' + escapeHtml(cell.key) + '" title="Szabad nap • kattints az autó hozzárendeléséhez"><span class="day-num">' + cell.day + '</span></button>';
      }
      return '<div class="day report-day idle static simple-free" title="Szabad nap"><span class="day-num">' + cell.day + '</span></div>';
    }
    bookedDays += 1;
    var car = state.cars.find(function (item) { return item.id === booking.carId; }) || null;
    var plate = car ? carPlateForDate(car, cell.key) : '—';
    var delay = bookedDays * 18;
    return '<div class="day report-day booked static" style="animation-delay:' + delay + 'ms" title="' + escapeHtml('Rendszám: ' + plate) + '"><span class="day-num">' + cell.day + '</span><span class="report-day-route plate-focus">' + escapeHtml(plate) + '</span></div>';
  }).join('');

  return `
    <section class="card panel courier-overview-shell booking-management-shell">
      <div class="courier-picker-wrap">
        <div>
          <label class="label">Futár kiválasztása</label>
          <select id="courierReportUserSelect" class="select">${users.map(function (item) {
            return '<option value="' + escapeHtml(item.id) + '"' + (item.id === courier.id ? ' selected' : '') + '>' + escapeHtml(item.displayName || item.username) + '</option>';
          }).join('')}</select>
        </div>
        <div>
          <label class="label">Hónap</label>
          <div class="month-switcher">
            <button class="btn icon ghost" type="button" id="courierPrevMonthBtn" aria-label="Előző hónap">◀</button>
            <div class="month-label"><div class="month-name">${escapeHtml(formatMonth(monthDate))}</div><div class="month-sub">Egyszerűsített autó-naptár</div></div>
            <button class="btn icon ghost" type="button" id="courierNextMonthBtn" aria-label="Következő hónap">▶</button>
          </div>
        </div>
      </div>
      <div class="courier-hero">
        <div class="courier-hero-copy">
          <div class="panel-title">Foglalás kezelés</div>
          <div class="panel-sub"><strong>${escapeHtml(courier.displayName || courier.username)}</strong> havi naptára. Zöld = nincs autó, piros = van autó. A foglalt napokon csak a rendszám látszik, a zöld napokra kattintva pedig rögtön kiválaszthatod a szabad autót.</div>
        </div>
        <div class="report-summary"><span class="gps-pill">Autós nap: ${bookedDays}</span><span class="gps-pill">Szabad nap: ${freeDays}</span><span class="gps-pill">Rendszámok: ${escapeHtml(plates.length ? plates.join(' • ') : '—')}</span></div>
      </div>
      <section class="calendar-card courier-calendar-card">
        <div class="calendar-head">
          <div class="calendar-title">
            <div class="calendar-icon">👤</div>
            <div>
              <div class="calendar-name">${escapeHtml(courier.displayName || courier.username)}</div>
              <div class="calendar-meta">${escapeHtml(plates.length ? ('Ebben a hónapban használt rendszámok: ' + plates.join(' • ')) : 'Ebben a hónapban még nincs hozzá autó kiosztva.')}</div>
            </div>
          </div>
          <div class="badge">${escapeHtml(bookedDays + ' autós nap')}</div>
        </div>
        <div class="calendar-body">
          <div class="weekday-grid">${WEEKDAYS.map(function (day) { return '<div class="weekday">' + day + '</div>'; }).join('')}</div>
          <div class="days-grid" style="margin-top:8px">${cells}</div>
        </div>
      </section>
    </section>`;
}

function formatTimeShort(value) {
  if (!value) return '—';
  var date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
}

function gpsSelectedDateKey() {
  if (!ui.gpsFilters || typeof ui.gpsFilters !== 'object') {
    ui.gpsFilters = { dateKey: todayKey(), userIds: [], initialized: false };
  }
  var selected = String(ui.gpsFilters.dateKey || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selected)) {
    selected = todayKey();
    ui.gpsFilters.dateKey = selected;
  }
  return selected;
}

function gpsSelectableUsers(dateKey) {
  var counts = {};
  (state.gpsReports || []).forEach(function (report) {
    if (String(report && report.recordedAt || '').slice(0, 10) !== dateKey) return;
    if (!report.userId) return;
    counts[report.userId] = (counts[report.userId] || 0) + 1;
  });
  return courierUsers().map(function (user) {
    return {
      user: user,
      pointCount: counts[user.id] || 0,
      hasPoints: Boolean(counts[user.id])
    };
  });
}

function selectedGpsUserIds(dateKey) {
  if (!ui.gpsFilters || typeof ui.gpsFilters !== 'object') {
    ui.gpsFilters = { dateKey: todayKey(), userIds: [], initialized: false };
  }
  var selectable = gpsSelectableUsers(dateKey);
  var allIds = selectable.map(function (item) { return item.user.id; });
  var selected = Array.isArray(ui.gpsFilters.userIds) ? ui.gpsFilters.userIds.slice() : [];
  selected = selected.filter(function (userId) { return allIds.indexOf(userId) !== -1; });

  if (!ui.gpsFilters.initialized) {
    var defaults = selectable.filter(function (item) { return item.hasPoints; }).map(function (item) { return item.user.id; });
    if (!defaults.length) defaults = allIds.slice(0, Math.min(allIds.length, 3));
    selected = defaults;
    ui.gpsFilters.initialized = true;
  }

  ui.gpsFilters.userIds = selected;
  return selected;
}

function gpsFilteredReports(dateKey, userIds) {
  if (!Array.isArray(userIds) || !userIds.length) return [];
  var lookup = {};
  userIds.forEach(function (userId) {
    lookup[userId] = true;
  });
  return gpsReportsForAdmin().filter(function (report) {
    var sameDate = String(report && report.recordedAt || '').slice(0, 10) === dateKey;
    return sameDate && lookup[report.userId];
  });
}

function sampledGpsWaypoints(points, limit) {
  var inner = Array.isArray(points) ? points.slice(1, -1) : [];
  var max = Math.max(0, Number(limit || 0));
  if (inner.length <= max) return inner;
  var picked = [];
  var used = {};
  var step = inner.length / max;
  for (var i = 0; i < max; i += 1) {
    var index = Math.min(inner.length - 1, Math.round(i * step));
    if (used[index]) continue;
    used[index] = true;
    picked.push(inner[index]);
  }
  return picked;
}

function gpsPointQuery(point) {
  return Number(point.lat).toFixed(6) + ',' + Number(point.lng).toFixed(6);
}

function googleMapsRouteUrl(points) {
  if (!Array.isArray(points) || !points.length) return '';
  if (points.length === 1) {
    return 'https://www.google.com/maps?q=' + encodeURIComponent(gpsPointQuery(points[0]));
  }
  var origin = gpsPointQuery(points[0]);
  var destination = gpsPointQuery(points[points.length - 1]);
  var params = [
    'api=1',
    'travelmode=driving',
    'origin=' + encodeURIComponent(origin),
    'destination=' + encodeURIComponent(destination)
  ];
  var waypoints = sampledGpsWaypoints(points, 8).map(function (point) {
    return gpsPointQuery(point);
  }).filter(Boolean);
  if (waypoints.length) {
    params.push('waypoints=' + encodeURIComponent(waypoints.join('|')));
  }
  return 'https://www.google.com/maps/dir/?' + params.join('&');
}

function gpsRouteBundles(dateKey, userIds) {
  return (userIds || []).map(function (userId) {
    var user = state.users.find(function (item) { return item.id === userId; }) || null;
    var points = gpsPointsForUserDate(userId, dateKey);
    var last = points.length ? points[points.length - 1] : null;
    var first = points.length ? points[0] : null;
    var car = last ? (state.cars.find(function (item) { return item.id === last.carId; }) || null) : null;
    var plate = car && last ? carPlateForDate(car, dateKey) : '—';
    return {
      userId: userId,
      user: user,
      points: points,
      first: first,
      last: last,
      car: car,
      plate: plate,
      pointCount: points.length,
      rawKm: gpsRawDistanceKmForPoints(points),
      googleMapsUrl: googleMapsRouteUrl(points)
    };
  });
}

function renderCourierStatsPanel() {
  var users = courierUsers();
  if (!users.length) {
    return '<section class="card panel courier-report-shell"><div class="panel-title">Futár riport</div><div class="panel-sub">Még nincs létrehozott futár a rendszerben.</div></section>';
  }

  var courier = selectedCourierUser();
  var monthDate = ui.courierMonthCursor || startOfMonth(new Date());
  var rows = courierDailyRows(courier.id, monthDate);
  var reportDays = rows.filter(function (row) { return Boolean(row.report); }).length;
  var totalRounds = rows.reduce(function (sum, row) { return sum + reportRoundCount(row.report); }, 0);
  var totalDelivered = rows.reduce(function (sum, row) { return sum + reportDeliveredTotal(row.report); }, 0);
  var totalManualKm = rows.reduce(function (sum, row) { return sum + Number(row.report && Number.isFinite(Number(row.report.kmManual)) ? row.report.kmManual : 0); }, 0);
  var totalGpsKm = rows.reduce(function (sum, row) { return sum + Number(row.gpsKm || 0); }, 0);
  var totalPrivateKm = rows.reduce(function (sum, row) { return sum + Number(reportPrivateKm(row.report) || 0); }, 0);
  var totalBusinessKm = rows.reduce(function (sum, row) { return sum + Number(reportBusinessKm(row.report) || 0); }, 0);
  var metricDate = selectedCourierMetricDate(courier.id, monthDate);
  var activeReport = deliveryReportForUserDate(courier.id, metricDate);
  var activeBooking = bookingForUserDate(courier.id, metricDate);
  var activeCar = activeBooking ? (state.cars.find(function (item) { return item.id === activeBooking.carId; }) || null) : null;
  var reportView = courierReportViewMode();
  var selectedRow = rows.find(function (row) { return row.dateKey === metricDate; }) || {
    dateKey: metricDate,
    booking: activeBooking,
    report: activeReport,
    gpsKm: gpsDistanceKmForUserDate(courier.id, metricDate),
    car: activeCar
  };
  var kpiDelivered = reportView === 'day' ? reportDeliveredTotal(activeReport) : totalDelivered;
  var kpiRounds = reportView === 'day' ? reportRoundCount(activeReport) : totalRounds;
  var kpiPrivateKm = reportView === 'day' ? reportPrivateKm(activeReport) : totalPrivateKm;
  var kpiBusinessKm = reportView === 'day' ? reportBusinessKm(activeReport) : totalBusinessKm;
  var viewContext = reportView === 'day' ? formatFullDate(metricDate) : formatMonth(monthDate);
  var viewSubtitle = reportView === 'day'
    ? ('Csak a kiválasztott nap adatai látszanak: ' + formatFullDate(metricDate) + '.')
    : 'A kiválasztott hónap teljes összesítése látszik.';

  var rowsHtml = rows.length ? rows.map(function (row) {
    var plate = row.car ? carPlateForDate(row.car, row.dateKey) : '—';
    var title = formatFullDate(row.dateKey);
    var sub = row.car ? (row.car.name + ' • ' + plate) : 'Ehhez a naphoz nincs autó beosztás rögzítve';
    var metrics = [
      '<span class="metric-pill info">Körök: ' + reportRoundCount(row.report) + '</span>',
      '<span class="metric-pill good">Összes cím: ' + reportAddressTotal(row.report) + '</span>',
      '<span class="metric-pill good">Kivitt cím: ' + reportDeliveredTotal(row.report) + '</span>',
      '<span class="metric-pill warn">Összes km: ' + escapeHtml(formatKm(row.report && Number.isFinite(Number(row.report.kmManual)) ? Number(row.report.kmManual) : row.gpsKm)) + '</span>',
      '<span class="metric-pill">Magán: ' + escapeHtml(formatKm(reportPrivateKm(row.report))) + '</span>',
      '<span class="metric-pill">Üzleti: ' + escapeHtml(formatKm(reportBusinessKm(row.report))) + '</span>'
    ];
    if (row.gpsKm > 0) metrics.push('<span class="metric-pill">GPS összes: ' + escapeHtml(formatKm(row.gpsKm)) + '</span>');
    if (row.report && normalizeReportRounds(row.report).length) metrics.push('<span class="metric-pill">' + escapeHtml(reportRoundSummary(row.report)) + '</span>');
    if (row.report) metrics.push('<span class="metric-pill">' + escapeHtml(reportClosedLabel(row.report)) + '</span>');
    if (row.report && row.report.notes) metrics.push('<span class="metric-pill">Megjegyzés: ' + escapeHtml(row.report.notes) + '</span>');
    return '<div class="daily-report-row">'
      + '<div class="daily-report-top"><div><div class="daily-report-title">' + escapeHtml(title) + '</div><div class="daily-report-sub">' + escapeHtml(sub) + '</div></div><button class="btn sm ghost" type="button" data-load-courier-report-date="' + escapeHtml(row.dateKey) + '">Nap szerkesztése</button></div>'
      + '<div class="daily-report-metrics">' + metrics.join('') + '</div>'
      + '</div>';
  }).join('') : '<div class="daily-report-empty">Ebben a hónapban még nincs ehhez a futárhoz foglalás, riport vagy GPS adat.</div>';

  return `
    <section class="card panel courier-report-shell">
      <div class="courier-report-toolbar">
        <div>
          <label class="label">Futár kiválasztása</label>
          <select id="courierReportUserSelect" class="select">${users.map(function (item) {
            return '<option value="' + escapeHtml(item.id) + '"' + (item.id === courier.id ? ' selected' : '') + '>' + escapeHtml(item.displayName || item.username) + '</option>';
          }).join('')}</select>
        </div>
        <div>
          <label class="label">Hónap</label>
          <div class="month-switcher">
            <button class="btn icon ghost" type="button" id="courierPrevMonthBtn" aria-label="Előző hónap">◀</button>
            <div class="month-label"><div class="month-name">${escapeHtml(formatMonth(monthDate))}</div><div class="month-sub">Körök, címek és GPS km napi bontásban</div></div>
            <button class="btn icon ghost" type="button" id="courierNextMonthBtn" aria-label="Következő hónap">▶</button>
          </div>
        </div>
      </div>
      <div class="report-mode-bar">
        <div class="soft"><strong>${reportView === 'day' ? 'Napi nézet' : 'Havi nézet'}</strong> • ${escapeHtml(viewContext)}<br>${escapeHtml(viewSubtitle)}</div>
        <div class="report-view-switch" role="tablist" aria-label="Riport nézet">
          <button class="report-view-btn${reportView === 'month' ? ' active' : ''}" type="button" data-courier-report-view="month">Havi nézet</button>
          <button class="report-view-btn${reportView === 'day' ? ' active' : ''}" type="button" data-courier-report-view="day">Napi nézet</button>
        </div>
      </div>
      <div class="report-layout">
        <div class="stack">
          <div class="report-kpi-grid">
            <div class="report-kpi"><div class="report-kpi-label">Kivitt címek</div><div class="report-kpi-value">${kpiDelivered}</div><div class="report-kpi-sub">${reportView === 'day' ? 'aznap kivitt címek száma' : 'a hónapban kivitt címek száma'}</div></div>
            <div class="report-kpi"><div class="report-kpi-label">Rögzített kör</div><div class="report-kpi-value">${kpiRounds}</div><div class="report-kpi-sub">${reportView === 'day' ? 'csak a kiválasztott nap körei' : 'a hónapban rögzített körök'}</div></div>
            <div class="report-kpi"><div class="report-kpi-label">Magán km</div><div class="report-kpi-value">${escapeHtml(formatKm(kpiPrivateKm))}</div><div class="report-kpi-sub">${reportView === 'day' ? 'csak a kiválasztott napon' : 'havi összesítésben'}</div></div>
            <div class="report-kpi"><div class="report-kpi-label">Üzleti km</div><div class="report-kpi-value">${escapeHtml(formatKm(kpiBusinessKm))}</div><div class="report-kpi-sub">${reportView === 'day' ? 'csak a kiválasztott napon' : 'havi összesítésben'}</div></div>
          </div>
          ${renderAccordion({
            id: 'daily-reports',
            title: 'Napi riportok',
            subtitle: 'A kiválasztott futár napi összesítései. A KPI-ket fent havi vagy napi nézetre tudod váltani.',
            badge: rows.length ? (rows.length + ' nap') : '0 nap',
            defaultOpen: false,
            content: '<div class="daily-report-list">' + rowsHtml + '</div>'
          })}
        </div>
        <div class="stack">
          ${renderAccordion({
            id: 'daily-report-editor',
            title: 'Napi riportok szerkesztése',
            subtitle: 'Adminból módosíthatod az összes napi számot és megjegyzést. Alapból csukva indul.',
            badge: escapeHtml(formatDisplayDate(metricDate)),
            defaultOpen: false,
            content: `
              <form id="courierMetricForm" class="stack">
                <div class="field">
                  <label class="label">Riport napja</label>
                  <input id="courierMetricDateInput" class="input" name="dateKey" type="date" value="${escapeHtml(metricDate)}" required>
                </div>
                <div class="soft">${escapeHtml(activeBooking ? ((activeCar ? activeCar.name : 'Autó') + ' • ' + (activeCar ? carPlateForDate(activeCar, metricDate) : '—')) : 'Erre a napra nincs autó hozzárendelés, de riport ettől még rögzíthető.')}</div>
                <div class="field"><label class="label">Összes cím</label><input class="input" name="addressCount" type="number" min="0" step="1" value="${escapeHtml(String(activeReport ? reportAddressTotal(activeReport) : '0'))}"></div>
                <div class="field"><label class="label">Kivitt címek</label><input class="input" name="deliveredCount" type="number" min="0" step="1" value="${escapeHtml(String(activeReport ? reportDeliveredTotal(activeReport) : '0'))}"></div>
                <div class="field"><label class="label">Megtett km (kézi felülírás)</label><input class="input" name="kmManual" type="number" min="0" step="0.1" value="${escapeHtml(String(activeReport && activeReport.kmManual != null ? activeReport.kmManual : ''))}" placeholder="pl. 78.5"></div>
                <div class="field"><label class="label">Megjegyzés</label><textarea class="textarea" name="notes" placeholder="Megjegyzés az adott napról">${escapeHtml(activeReport && activeReport.notes ? activeReport.notes : '')}</textarea></div>
                <div class="soft">Rögzített körök: <strong>${escapeHtml(reportRoundSummary(activeReport))}</strong></div>
                <div class="soft">GPS bontás: <strong>Magán ${escapeHtml(formatKm(reportPrivateKm(activeReport)))}</strong> • <strong>Üzleti ${escapeHtml(formatKm(reportBusinessKm(activeReport)))}</strong> • <strong>Összes ${escapeHtml(formatKm(Number(selectedRow.gpsKm || 0)))}</strong></div>
                <div class="row-actions">
                  <button class="btn success" type="submit">Napi riport mentése</button>
                  ${activeReport ? '<button class="btn danger" type="button" id="deleteDeliveryReportBtn" data-report-id="' + escapeHtml(activeReport.id) + '">Riport törlése</button>' : ''}
                </div>
              </form>`
          })}
          <section class="card panel">
            <div class="panel-title">${reportView === 'day' ? 'Napi megjegyzés' : 'Havi megjegyzés'}</div>
            <div class="panel-sub">${reportView === 'day'
              ? ('Riport napja: ' + escapeHtml(formatFullDate(metricDate)) + '. Kivitt címek: ' + kpiDelivered + '. Rögzített körök: ' + kpiRounds + '. Kézi km: ' + escapeHtml(formatKm(activeReport && Number.isFinite(Number(activeReport.kmManual)) ? Number(activeReport.kmManual) : 0)) + '. GPS km összesen: ' + escapeHtml(formatKm(Number(selectedRow.gpsKm || 0))) + '.')
              : ('Riportolt napok: ' + reportDays + '. GPS ponttal érintett napok: ' + rows.filter(function (row) { return row.gpsKm > 0; }).length + '. Kivitt címek összesen: ' + totalDelivered + '. Kézi km: ' + escapeHtml(formatKm(totalManualKm)) + '. GPS km összesen: ' + escapeHtml(formatKm(totalGpsKm)) + '.')}</div>
          </section>
        </div>
      </div>
    </section>`;
}

function renderAdminGpsPanel() {
        var dateKey = gpsSelectedDateKey();
        var selectableUsers = gpsSelectableUsers(dateKey);
        var selectedUserIds = selectedGpsUserIds(dateKey);
        var bundles = gpsRouteBundles(dateKey, selectedUserIds);
        var reports = gpsFilteredReports(dateKey, selectedUserIds);
        var latest = latestGpsByUser();
        var latestItems = Object.keys(latest).map(function (userId) { return latest[userId]; });
        var liveCount = latestItems.filter(function (report) { return gpsIsRecent(report, 5 * 60 * 1000); }).length;
        var recentCount = latestItems.filter(function (report) { return gpsIsRecent(report, 30 * 60 * 1000); }).length;
        var activeBundleCount = bundles.filter(function (item) { return item.pointCount > 0; }).length;
        var totalFilteredPoints = bundles.reduce(function (sum, item) { return sum + item.pointCount; }, 0);

        var pickerHtml = selectableUsers.length
          ? selectableUsers.map(function (item) {
              var active = selectedUserIds.indexOf(item.user.id) !== -1;
              return '<button type="button" class="gps-user-chip' + (active ? '' : ' inactive') + '" data-gps-user-toggle="' + escapeHtml(item.user.id) + '"><span>' + escapeHtml(item.user.displayName || item.user.username) + '</span><small>' + escapeHtml(item.pointCount ? (item.pointCount + ' pont') : 'nincs pont') + '</small></button>';
            }).join('')
          : '<div class="gps-route-empty">Nincs választható futár.</div>';

        var routeCards = bundles.length
          ? bundles.map(function (bundle) {
              var routeSub = bundle.pointCount
                ? ((bundle.car ? (bundle.car.name + ' • ' + bundle.plate) : ('Rendszám: ' + bundle.plate)) + ' • ' + formatTimeShort(bundle.first && bundle.first.recordedAt) + ' → ' + formatTimeShort(bundle.last && bundle.last.recordedAt))
                : 'Erre a napra még nincs GPS pont ettől a futártól.';
              var metricHtml = bundle.pointCount
                ? '<div class="gps-mini">'
                    + '<span class="gps-pill">Pontok: ' + bundle.pointCount + '</span>'
                    + '<span class="gps-pill">Nyers GPS út: ' + escapeHtml(formatKm(bundle.rawKm)) + '</span>'
                    + '<span class="gps-pill">Utolsó jel: ' + escapeHtml(formatDateTime(bundle.last && bundle.last.recordedAt)) + '</span>'
                  + '</div>'
                : '<div class="gps-mini"><span class="gps-pill warn">Nincs útvonal ehhez a naphoz</span></div>';
              var linkHtml = bundle.googleMapsUrl
                ? '<div class="gps-link-row"><a class="btn sm ghost" target="_blank" rel="noopener noreferrer" href="' + escapeHtml(bundle.googleMapsUrl) + '">Megnyitás Google Maps útvonalként</a></div>'
                : '';
              return '<div class="gps-route-card">'
                + '<div class="gps-route-title"><div><strong>' + escapeHtml(bundle.user ? (bundle.user.displayName || bundle.user.username) : 'Ismeretlen futár') + '</strong><div class="gps-route-sub">' + escapeHtml(routeSub) + '</div></div>' + (bundle.pointCount ? '<span class="gps-pill live">útvonal</span>' : '<span class="gps-pill warn">nincs adat</span>') + '</div>'
                + metricHtml
                + linkHtml
                + '</div>';
            }).join('')
          : '<div class="gps-route-empty">Válassz legalább egy futárt a szűréshez.</div>';

        var reportRows = reports.length
          ? reports.slice(0, 80).map(function (report) {
              var reportUser = state.users.find(function (item) { return item.id === report.userId; }) || null;
              var reportCar = state.cars.find(function (item) { return item.id === report.carId; }) || null;
              var live = gpsIsRecent(report, 5 * 60 * 1000);
              return `
                <div class="gps-report-row">
                  <strong>${escapeHtml(reportUser ? (reportUser.displayName || reportUser.username) : 'Ismeretlen felhasználó')}</strong>
                  <div class="row-sub">${escapeHtml(reportCar ? (reportCar.name + ' • ' + carPlateForDate(reportCar, dateKey)) : 'Ismeretlen autó')} • ${escapeHtml(formatDateTime(report.recordedAt))}</div>
                  <div class="gps-mini">
                    <span class="gps-pill ${live ? 'live' : 'warn'}">${live ? 'Élőnek tűnik' : 'Régebbi jel'}</span>
                    <span class="gps-pill">Pontosság: ${escapeHtml(Number.isFinite(Number(report.accuracy)) ? Math.round(Number(report.accuracy)) + ' m' : '—')}</span>
                    <span class="gps-pill">Lat/Lng: ${escapeHtml(Number(report.lat).toFixed(5))}, ${escapeHtml(Number(report.lng).toFixed(5))}</span>
                  </div>
                </div>`;
            }).join('')
          : '<div class="gps-route-empty">A kiválasztott napon és futárszűrővel nincs GPS pont.</div>';

        return `
          <section class="card panel admin-gps-shell gps-card">
            <div class="gps-toolbar">
              <div>
                <div class="panel-title">GPS monitor</div>
                <div class="panel-sub">Futár és nap alapján szűrhető útvonalnézet. A belső térképen a tényleges rögzített pontokból rajzolt útvonal látszik, mellette egy kattintással megnyitható ugyanaz Google Maps-ben is.</div>
              </div>
              <div class="gps-toolbar-actions">
                <button class="btn sm ghost" type="button" id="refreshGpsReportsBtn">GPS frissítése</button>
                <button class="btn sm warn" type="button" id="clearGpsReportsBtn"${gpsReportsForAdmin().length ? '' : ' disabled'}>GPS előzmények törlése</button>
              </div>
            </div>
            <div class="gps-filter-bar">
              <div>
                <label class="label">Futárok kiválasztása</label>
                <div class="gps-user-picker">${pickerHtml}</div>
              </div>
              <div>
                <label class="label">Útvonal napja</label>
                <input id="gpsRouteDateInput" class="input" type="date" value="${escapeHtml(dateKey)}">
              </div>
              <div class="gps-toolbar-actions">
                <button class="btn sm ghost" type="button" data-gps-select-all>Összes</button>
                <button class="btn sm ghost" type="button" data-gps-clear-selection>Mindet leveszem</button>
              </div>
            </div>
            <div class="report-summary">
              <span class="gps-pill live">Élő: ${liveCount}</span>
              <span class="gps-pill">Utóbbi 30 perc: ${recentCount}</span>
              <span class="gps-pill">Szűrt útvonal: ${activeBundleCount}</span>
              <span class="gps-pill">Szűrt pontok: ${totalFilteredPoints}</span>
            </div>
            <div class="admin-gps-grid">
              <div class="gps-map" id="adminGpsMap"></div>
              <div class="stack">
                <div class="gps-report-list" style="margin-top:0;max-height:none">${routeCards}</div>
                ${renderAccordion({
                  id: 'gps-point-list',
                  title: 'Nyers GPS pontok',
                  subtitle: 'Az adott napi beérkező pontok időrendben. Alapból csukva indul.',
                  badge: reports.length ? (reports.length + ' pont') : '0 pont',
                  defaultOpen: false,
                  content: '<div class="gps-report-list" style="margin-top:0;max-height:320px">' + reportRows + '</div>'
                })}
              </div>
            </div>
            <div class="gps-note">A Google Maps gomb a kiválasztott napi GPS pontokból épít irány útvonalat. Az alkalmazáson belüli térkép a ténylegesen rögzített pontsort rajzolja ki, ezért ezen a nézeten könnyebben követhető, merre ment az autó.</div>
          </section>`;
      }

      function gpsReportsForAdmin() {
        return (state.gpsReports || []).slice().sort(function (a, b) {
          return String(b.recordedAt || '').localeCompare(String(a.recordedAt || ''));
        });
      }

      function latestGpsByUser() {
        const latest = {};
        gpsReportsForAdmin().forEach(function (report) {
          if (!latest[report.userId]) {
            latest[report.userId] = report;
          }
        });
        return latest;
      }

      function gpsAgeMs(report) {
        if (!report || !report.recordedAt) return Number.POSITIVE_INFINITY;
        const ts = new Date(report.recordedAt).getTime();
        if (!Number.isFinite(ts)) return Number.POSITIVE_INFINITY;
        return Math.max(0, Date.now() - ts);
      }

      function gpsIsRecent(report, thresholdMs) {
        return gpsAgeMs(report) <= Number(thresholdMs || 0);
      }

      function distanceMeters(lat1, lng1, lat2, lng2) {
        if (![lat1, lng1, lat2, lng2].every(function (n) { return Number.isFinite(Number(n)); })) return Number.POSITIVE_INFINITY;
        var R = 6371000;
        var toRad = Math.PI / 180;
        var dLat = (lat2 - lat1) * toRad;
        var dLng = (lng2 - lng1) * toRad;
        var a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
          + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
      }


      function loadGpsRuntime() {
        try {
          var raw = localStorage.getItem(STORAGE.gpsRuntime);
          return raw ? JSON.parse(raw) : null;
        } catch (e) {
          return null;
        }
      }

      function persistGpsRuntime(session) {
        try {
          if (!session) {
            localStorage.removeItem(STORAGE.gpsRuntime);
            return;
          }
          localStorage.setItem(STORAGE.gpsRuntime, JSON.stringify({
            sessionId: session.id,
            userId: session.userId,
            dateKey: session.dateKey,
            phase: session.phase,
            updatedAt: session.updatedAt || session.lastRecordedAt || new Date().toISOString()
          }));
        } catch (e) {
          // no-op
        }
      }

      function clearGpsRuntime() {
        try {
          localStorage.removeItem(STORAGE.gpsRuntime);
        } catch (e) {
          // no-op
        }
      }

      function syncGpsRuntimeWithState() {
        var session = gpsActiveSessionForCurrentUser();
        if (session) {
          persistGpsRuntime(session);
          ui.gps.lastRuntimeSync = String(session.updatedAt || session.lastRecordedAt || '');
        } else {
          clearGpsRuntime();
          ui.gps.lastRuntimeSync = '';
        }
      }

      function stopGpsWatchLocal() {
        if (ui.gps.watchId !== null && navigator.geolocation) {
          navigator.geolocation.clearWatch(ui.gps.watchId);
        }
        ui.gps.watchId = null;
        ui.gps.isStarting = false;
      }

      function buildGpsPayloadFromPosition(position, session) {
        var coords = position && position.coords ? position.coords : {};
        return {
          sessionId: session && session.id ? session.id : '',
          carId: session && session.carId ? session.carId : ui.gps.currentCarId,
          lat: Number(coords.latitude),
          lng: Number(coords.longitude),
          accuracy: Number(coords.accuracy),
          speed: Number.isFinite(Number(coords.speed)) ? Number(coords.speed) : null,
          heading: Number.isFinite(Number(coords.heading)) ? Number(coords.heading) : null,
          recordedAt: new Date(position && position.timestamp ? position.timestamp : Date.now()).toISOString()
        };
      }

      function startGpsWatchOnly() {
        if (!navigator.geolocation || ui.gps.watchId !== null) return;
        ui.gps.watchId = navigator.geolocation.watchPosition(function (watchPosition) {
          reportGpsPosition(watchPosition);
        }, function (error) {
          ui.gps.lastError = error && error.message ? error.message : 'A helymeghatározás megszakadt.';
          if (error && error.code === 1) {
            stopGpsWatchLocal();
          }
          render();
        }, {
          enableHighAccuracy: true,
          maximumAge: 7000,
          timeout: 20000
        });
      }

      async function reportGpsPosition(position, options) {
        const opts = options || {};
        const user = currentUser();
        const session = gpsActiveSessionForCurrentUser();
        if (!user || user.role !== 'user' || !session) return;
        const payload = buildGpsPayloadFromPosition(position, session);
        if (!Number.isFinite(payload.lat) || !Number.isFinite(payload.lng) || !Number.isFinite(payload.accuracy)) return;

        var now = Date.now();
        var moved = distanceMeters(ui.gps.lastLat, ui.gps.lastLng, payload.lat, payload.lng);
        var shouldSend = opts.force || !ui.gps.lastSentAt || (now - ui.gps.lastSentAt >= 12000) || moved >= 20 || Math.abs((ui.gps.lastAccuracy || 0) - payload.accuracy) >= 15;
        if (!shouldSend) return;

        ui.gps.currentCarId = session.carId;
        try {
          const data = await apiRequest('reportGps', payload);
          if (data && data.appState) {
            applyAppState(data.appState);
          }
          ui.gps.lastSentAt = now;
          ui.gps.lastLat = payload.lat;
          ui.gps.lastLng = payload.lng;
          ui.gps.lastAccuracy = payload.accuracy;
          ui.gps.lastError = '';
          render();
        } catch (error) {
          ui.gps.lastError = error && error.message ? error.message : 'A GPS adat küldése nem sikerült.';
          render();
        }
      }

      async function stopGpsSharing(silent, options) {
        var opts = options || {};
        var session = gpsActiveSessionForCurrentUser();
        if (!session) {
          stopGpsWatchLocal();
          clearGpsRuntime();
          if (!silent && !opts.skipToast) showToast('Nincs futó GPS mérés.', 'error');
          return;
        }

        async function finalize(position) {
          var payload = { sessionId: session.id, dateKey: session.dateKey };
          if (position) {
            Object.assign(payload, buildGpsPayloadFromPosition(position, session));
          }
          try {
            await submitAction('stopGpsSession', payload, { noToast: true });
            stopGpsWatchLocal();
            clearGpsRuntime();
            if (!silent && !opts.skipToast) {
              showToast('A GPS mérés leállt és mentve lett a riportba.', 'success');
            }
          } catch (error) {
            ui.gps.lastError = error && error.message ? error.message : 'A GPS leállítása nem sikerült.';
            render();
            if (!silent && !opts.skipToast) {
              showToast(ui.gps.lastError, 'error');
            }
          }
        }

        if (opts.skipLastFix || !navigator.geolocation) {
          await finalize(null);
          return;
        }

        await new Promise(function (resolve) {
          navigator.geolocation.getCurrentPosition(function (position) {
            finalize(position).finally(resolve);
          }, function () {
            finalize(null).finally(resolve);
          }, {
            enableHighAccuracy: true,
            maximumAge: 5000,
            timeout: 10000
          });
        });
      }

      async function startGpsSharing(silent) {
        var user = currentUser();
        if (!user || user.role !== 'user') return;
        if (!navigator.geolocation) {
          showToast('Ez a böngésző nem támogatja a helymeghatározást.', 'error');
          return;
        }
        if (ui.gps.isStarting) return;

        var runningSession = gpsActiveSessionForCurrentUser();
        if (runningSession) {
          ui.gps.currentCarId = runningSession.carId;
          startGpsWatchOnly();
          if (!silent) {
            showToast('A GPS mérés már fut. Folytatom a követést.', 'success');
          }
          render();
          return;
        }

        var booking = activeBookingForUser(user.id, todayKey());
        if (!booking) {
          showToast('Ma nincs aktív autófoglalásod, ezért nem indítható GPS mérés.', 'error');
          return;
        }

        ui.gps.isStarting = true;
        ui.gps.currentCarId = booking.carId;

        navigator.geolocation.getCurrentPosition(async function (position) {
          try {
            await submitAction('startGpsSession', buildGpsPayloadFromPosition(position, { carId: booking.carId }), { noToast: true });
            ui.gps.lastSentAt = Date.now();
            ui.gps.lastLat = Number(position.coords && position.coords.latitude);
            ui.gps.lastLng = Number(position.coords && position.coords.longitude);
            ui.gps.lastAccuracy = Number(position.coords && position.coords.accuracy);
            ui.gps.lastError = '';
            ui.gps.isStarting = false;
            startGpsWatchOnly();
            syncGpsRuntimeWithState();
            render();
            if (!silent) {
              showToast('A GPS mérés elindult. A privát és munka km külön gyűlik.', 'success');
            }
          } catch (error) {
            ui.gps.isStarting = false;
            ui.gps.lastError = error && error.message ? error.message : 'A GPS mérés indítása nem sikerült.';
            render();
            showToast(ui.gps.lastError, 'error');
          }
        }, function (error) {
          ui.gps.isStarting = false;
          ui.gps.lastError = error && error.message ? error.message : 'Nem sikerült lekérni a helyzetedet.';
          render();
          showToast(ui.gps.lastError, 'error');
        }, {
          enableHighAccuracy: true,
          maximumAge: 5000,
          timeout: 20000
        });
      }

      function maybeAutoResumeGps() {
        if (!state.user || state.user.role !== 'user') return;
        var runtime = loadGpsRuntime();
        var session = gpsActiveSessionForCurrentUser();
        if (!session) {
          if (runtime) clearGpsRuntime();
          if (ui.gps.watchId !== null && !ui.gps.isStarting) {
            stopGpsWatchLocal();
          }
          return;
        }
        persistGpsRuntime(session);
        if (document.hidden) return;
        if (ui.gps.watchId !== null || ui.gps.isStarting) return;
        ui.gps.currentCarId = session.carId;
        startGpsWatchOnly();
      }

      function pwaInstallHint() {
        if (isStandaloneMode()) {
          return 'Az oldal már telepített appként fut ezen a készüléken.';
        }
        if (ui.installPromptEvent) {
          return 'Ez a készülék támogatja a telepítést. Nyomd meg a Telepítés gombot, és a rendszer felajánlja az appként mentést.';
        }
        if (isIosDevice()) {
          return 'iPhone-on vagy iPaden a böngészőben nyisd meg a Megosztás menüt, majd válaszd a „Hozzáadás a Főképernyőhöz” opciót.';
        }
        return 'Ha a böngésző nem dob fel telepítést, a menüből általában kézzel is hozzáadható a kezdőképernyőhöz.';
      }

      async function triggerInstallPrompt() {
        if (isStandaloneMode()) {
          showToast('Ez az oldal már appként fut ezen a készüléken.', 'success');
          return;
        }
        if (ui.installPromptEvent && typeof ui.installPromptEvent.prompt === 'function') {
          ui.installPromptEvent.prompt();
          try {
            await ui.installPromptEvent.userChoice;
          } catch (e) {
            // no-op
          }
          ui.installPromptEvent = null;
          render();
          return;
        }
        alert(pwaInstallHint());
      }


      function renderPublicInstallCard(user) {
        var booking = activeBookingForUser(user.id, todayKey());
        var car = booking ? (state.cars.find(function (item) { return item.id === booking.carId; }) || null) : null;
        var installLabel = isStandaloneMode() ? 'Már appként fut' : 'Telepítés / kezdőképernyő';
        var modeLabel = isStandaloneMode() ? 'Telepített nézet' : 'Böngészős nézet';
        var gpsStatus = booking
          ? 'Az oldal telepíthető a főképernyőre, így sokkal inkább app-szerűen használható.'
          : 'Foglaló felületként használható, és kérésre a főképernyőre is kitehető.';
        return `
          <section class="card panel gps-card">
            <div class="panel-title">App mód / kezdőképernyő</div>
            <div class="panel-sub">Telefonon első megnyitás után app-szerű élményt ad, és telepíthető a főképernyőre.</div>
            <div class="gps-grid">
              <div class="gps-stat">
                <div class="gps-stat-label">Mai autó</div>
                <div class="gps-stat-value">${escapeHtml(car ? car.name : 'Nincs aktív foglalás')}</div>
              </div>
              <div class="gps-stat">
                <div class="gps-stat-label">Üzemmód</div>
                <div class="gps-stat-value">${escapeHtml(modeLabel)}</div>
              </div>
              <div class="gps-stat">
                <div class="gps-stat-label">Telepítés</div>
                <div class="gps-stat-value">${escapeHtml(isStandaloneMode() ? 'Kész' : 'Ajánlott')}</div>
              </div>
            </div>
            <div class="gps-actions">
              <button class="btn primary" type="button" id="installAppBtn"${isStandaloneMode() ? ' disabled' : ''}>${escapeHtml(installLabel)}</button>
            </div>
            <div class="install-hint">${escapeHtml(pwaInstallHint())}</div>
            <div class="gps-note">${escapeHtml(gpsStatus)}</div>
          </section>`;
      }

      function renderAdminGpsReportsAccordion() {
        var reports = gpsReportsForAdmin();
        var latest = latestGpsByUser();
        var latestItems = Object.keys(latest).map(function (userId) { return latest[userId]; });
        var liveCount = latestItems.filter(function (report) { return gpsIsRecent(report, 5 * 60 * 1000); }).length;
        var recentCount = latestItems.filter(function (report) { return gpsIsRecent(report, 30 * 60 * 1000); }).length;

        var reportRows = reports.length
          ? reports.slice(0, 30).map(function (report) {
              var reportUser = state.users.find(function (item) { return item.id === report.userId; }) || null;
              var reportCar = state.cars.find(function (item) { return item.id === report.carId; }) || null;
              var live = gpsIsRecent(report, 5 * 60 * 1000);
              return `
                <div class="gps-report-row">
                  <strong>${escapeHtml(reportUser ? (reportUser.displayName || reportUser.username) : 'Ismeretlen felhasználó')}</strong>
                  <div class="row-sub">${escapeHtml(reportCar ? reportCar.name : 'Ismeretlen autó')} • ${escapeHtml(formatDateTime(report.recordedAt))}</div>
                  <div class="gps-mini">
                    <span class="gps-pill ${live ? 'live' : 'warn'}">${live ? 'Élőnek tűnik' : 'Régebbi jel'}</span>
                    <span class="gps-pill">Pontosság: ${escapeHtml(Number.isFinite(Number(report.accuracy)) ? Math.round(Number(report.accuracy)) + ' m' : '—')}</span>
                    <span class="gps-pill">Lat/Lng: ${escapeHtml(Number(report.lat).toFixed(5))}, ${escapeHtml(Number(report.lng).toFixed(5))}</span>
                  </div>
                </div>`;
            }).join('')
          : '<div class="soft" style="margin-top:14px">Még nincs beérkezett GPS adat. A sofőröknek a publikus felületen el kell indítaniuk a helymegosztást.</div>';

        return renderAccordion({
          id: 'gps-reports',
          title: 'Admin riportok és GPS térkép',
          subtitle: 'Élőnek tekintett utolsó pozíciók és útvonalpontok a sofőrök telefonjáról.',
          defaultOpen: false,
          badge: latestItems.length + ' autó / sofőr',
          content: `
            <div class="gps-toolbar">
              <div class="gps-mini">
                <span class="gps-pill live">Élő: ${liveCount}</span>
                <span class="gps-pill">Utóbbi 30 perc: ${recentCount}</span>
                <span class="gps-pill">Összes pont: ${reports.length}</span>
              </div>
              <div class="gps-toolbar-actions">
                <button class="btn sm ghost" type="button" id="refreshGpsReportsBtn">GPS riportok frissítése</button>
                <button class="btn sm warn" type="button" id="clearGpsReportsBtn"${reports.length ? '' : ' disabled'}>GPS előzmények törlése</button>
              </div>
            </div>
            <div class="gps-map" id="adminGpsMap"></div>
            <div class="gps-report-list">${reportRows}</div>`
        });
      }

      function initAdminGpsMap() {
        var mapEl = document.getElementById('adminGpsMap');
        if (!mapEl) {
          if (ui.gpsMap && typeof ui.gpsMap.remove === 'function') {
            ui.gpsMap.remove();
          }
          ui.gpsMap = null;
          return;
        }

        if (typeof window.L === 'undefined') {
          mapEl.innerHTML = '<div class="soft" style="padding:18px">A térkép könyvtár nem töltődött be.</div>';
          return;
        }

        if (ui.gpsMap && typeof ui.gpsMap.remove === 'function') {
          ui.gpsMap.remove();
        }
        ui.gpsMap = null;
        mapEl.innerHTML = '';

        var dateKey = gpsSelectedDateKey();
        var userIds = selectedGpsUserIds(dateKey);
        var bundles = gpsRouteBundles(dateKey, userIds).filter(function (bundle) {
          return bundle.pointCount > 0;
        });

        if (!bundles.length) {
          mapEl.innerHTML = '<div class="soft" style="padding:18px">A kiválasztott napon és futárokkal még nincs megjeleníthető GPS útvonal.</div>';
          return;
        }

        var map = window.L.map(mapEl, { zoomControl: true });
        ui.gpsMap = map;
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap'
        }).addTo(map);

        var bounds = [];
        var colors = ['#2563eb', '#16a34a', '#dc2626', '#7c3aed', '#ea580c', '#0891b2'];

        bundles.forEach(function (bundle, index) {
          var color = colors[index % colors.length];
          var latlngs = bundle.points.map(function (item) {
            return [Number(item.lat), Number(item.lng)];
          }).filter(function (point) {
            return Number.isFinite(point[0]) && Number.isFinite(point[1]);
          });

          latlngs.forEach(function (point) {
            bounds.push(point);
          });

          if (!latlngs.length) return;

          if (latlngs.length > 1) {
            window.L.polyline(latlngs, { color: color, weight: 5, opacity: 0.78 }).addTo(map)
              .bindPopup('<strong>' + escapeHtml(bundle.user ? (bundle.user.displayName || bundle.user.username) : 'Ismeretlen futár') + '</strong><br>' + escapeHtml(bundle.car ? (bundle.car.name + ' • ' + bundle.plate) : ('Rendszám: ' + bundle.plate)) + '<br>' + escapeHtml(formatTimeShort(bundle.first && bundle.first.recordedAt) + ' → ' + formatTimeShort(bundle.last && bundle.last.recordedAt)) + '<br>' + escapeHtml('Nyers GPS út: ' + formatKm(bundle.rawKm)));
          }

          window.L.circleMarker(latlngs[0], {
            radius: 7,
            color: color,
            weight: 2,
            fillColor: '#ffffff',
            fillOpacity: 1
          }).addTo(map).bindPopup('<strong>' + escapeHtml(bundle.user ? (bundle.user.displayName || bundle.user.username) : 'Ismeretlen futár') + '</strong><br>Kezdőpont<br>' + escapeHtml(formatDateTime(bundle.first && bundle.first.recordedAt)));

          window.L.marker(latlngs[latlngs.length - 1]).addTo(map)
            .bindPopup('<strong>' + escapeHtml(bundle.user ? (bundle.user.displayName || bundle.user.username) : 'Ismeretlen futár') + '</strong><br>' + escapeHtml(bundle.car ? (bundle.car.name + ' • ' + bundle.plate) : ('Rendszám: ' + bundle.plate)) + '<br>' + escapeHtml(formatDateTime(bundle.last && bundle.last.recordedAt)) + (bundle.googleMapsUrl ? '<br><a target="_blank" rel="noopener noreferrer" href="' + escapeHtml(bundle.googleMapsUrl) + '">Google Maps útvonal</a>' : ''));
        });

        if (!bounds.length) {
          map.setView([47.4979, 19.0402], 11);
        } else if (bounds.length === 1) {
          map.setView(bounds[0], 15);
        } else {
          map.fitBounds(bounds, { padding: [24, 24] });
        }

        setTimeout(function () {
          if (ui.gpsMap) ui.gpsMap.invalidateSize();
        }, 80);
      }

      function registerPwa() {
        if ('serviceWorker' in navigator) {
          window.addEventListener('load', function () {
            navigator.serviceWorker.register('/service-worker.js').catch(function () {
              // no-op
            });
          });
        }

        window.addEventListener('beforeinstallprompt', function (event) {
          event.preventDefault();
          ui.installPromptEvent = event;
          render();
        });

        window.addEventListener('appinstalled', function () {
          ui.installPromptEvent = null;
          try {
            localStorage.setItem(STORAGE.pwaPromptDismissed, '1');
          } catch (e) {
            // no-op
          }
          render();
        });
      }

      function postRenderEnhancements() {
        bindPwaInstallActions();
        maybeAutoResumeGps();
        scrollPdfAssistantToBottom();
        if (state.user && state.user.role === 'admin' && viewMode() === 'admin') {
          initAdminGpsMap();
        } else if (ui.gpsMap && typeof ui.gpsMap.remove === 'function') {
          ui.gpsMap.remove();
          ui.gpsMap = null;
        }
      }


      function bindPwaInstallActions() {
        var installBtn = document.getElementById('installAppBtn');
        if (installBtn) {
          installBtn.addEventListener('click', function () {
            triggerInstallPrompt();
          });
        }

        var startGpsBtn = document.getElementById('startGpsBtn');
        if (startGpsBtn) {
          startGpsBtn.addEventListener('click', function () {
            startGpsSharing(false);
          });
        }

        var stopGpsBtn = document.getElementById('stopGpsBtn');
        if (stopGpsBtn) {
          stopGpsBtn.addEventListener('click', function () {
            stopGpsSharing(false);
          });
        }
      }


async function apiRequest(action, payload) {
  const body = Object.assign({ action: action }, payload || {});
  if (!('token' in body) && state.token) {
    body.token = state.token;
  }

  if (backendMode === 'local') {
    return await tryLocalBackend(body, 'A központi backend már korábban sem volt elérhető, ezért marad a helyi mód.');
  }

  let response = null;
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify(body)
    });
  } catch (e) {
    const localData = await tryLocalBackend(body, 'Nem érhető el a szerver, helyi módra váltás.');
    if (localData) {
      return localData;
    }
    throw new Error('Nem érem el a backendet. Ellenőrizd, hogy Netlify Import from Git deployban fut-e az oldal, és a functions is települtek-e.');
  }

  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text();

  if (!contentType.includes('application/json')) {
    const looksLikeHtml = /<html|<!doctype html/i.test(rawText);
    const status = Number(response.status || 0);
    if (status === 404 || looksLikeHtml) {
      const localData = await tryLocalBackend(body, 'A szerver helyett HTML/404 válasz érkezett, helyi módra váltás.');
      if (localData) {
        return localData;
      }
    }
    const error = new Error(
      status === 404
        ? 'A backend nem található. Ezt a projektet Netlifyban az Import from Git móddal telepítsd, ne sima drag-and-drop vagy GitHub Pages módban.'
        : looksLikeHtml
          ? 'A backend helyett HTML érkezett vissza. Ez általában azt jelenti, hogy a projekt nem Netlify Functions képes deployban fut, vagy a functions útvonal nincs bekötve.'
          : 'A szerver nem JSON választ adott vissza.'
    );
    error.status = status;
    throw error;
  }

  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch (e) {
    const localData = await tryLocalBackend(body, 'A szerver JSON válasza hibás volt, helyi módra váltás.');
    if (localData) {
      return localData;
    }
    const error = new Error('A szerver JSON válasza hibás vagy sérült.');
    error.status = response.status;
    throw error;
  }

  if (!response.ok || !data || data.ok === false) {
    const error = new Error(data && data.message ? data.message : 'Ismeretlen hiba történt.');
    error.status = response.status;
    throw error;
  }

  backendMode = 'remote';
  return data;
}

function applyAppState(appState) {
        state.user = appState && appState.user ? appState.user : null;
        state.users = appState && Array.isArray(appState.users) ? appState.users : [];
        state.cars = appState && Array.isArray(appState.cars) ? appState.cars : [];
        state.bookings = appState && Array.isArray(appState.bookings) ? appState.bookings : [];
        state.cancellationRequests = appState && Array.isArray(appState.cancellationRequests) ? appState.cancellationRequests : [];
        state.cancellationResponses = appState && Array.isArray(appState.cancellationResponses) ? appState.cancellationResponses : [];
        state.gpsReports = appState && Array.isArray(appState.gpsReports) ? appState.gpsReports : [];
        state.gpsSessions = appState && Array.isArray(appState.gpsSessions) ? appState.gpsSessions : [];
        state.deliveryReports = appState && Array.isArray(appState.deliveryReports) ? appState.deliveryReports : [];
        state.settings = appState && appState.settings ? appState.settings : { openUntilMonth: currentMonthKey(), userOpenUntilMonth: currentMonthKey(), blockedDates: [], userMonthAccess: {} };

        if (!state.user) {
          ui.adminView = 'admin';
          ui.editBookingId = null;
          ui.editCarId = null;
        } else if (state.user.role !== 'admin') {
          ui.adminView = 'public';
          ui.publicSection = ui.publicSection === 'booking' ? 'booking' : 'home';
          ui.editBookingId = null;
          ui.editCarId = null;
        } else {
          ui.adminSection = ui.adminSection === 'home' || ui.adminSection === 'reports' || ui.adminSection === 'gps' || ui.adminSection === 'bookings' ? ui.adminSection : 'bookings';
        }

        state.loading = false;
        syncGpsRuntimeWithState();
        clampMonthCursor();
        scheduleSync();
      }

      function resetToLoggedOut() {
        clearToken();
        clearInterval(ui.syncTimer);
        ui.syncTimer = null;
        ui.syncBusy = false;
        state.loading = false;
        state.user = null;
        state.users = [];
        state.cars = [];
        state.bookings = [];
        state.cancellationRequests = [];
        state.cancellationResponses = [];
        state.gpsReports = [];
        state.gpsSessions = [];
        state.deliveryReports = [];
        state.settings = { openUntilMonth: currentMonthKey(), userOpenUntilMonth: currentMonthKey(), blockedDates: [], userMonthAccess: {} };
        ui.editBookingId = null;
        ui.editCarId = null;
        ui.adminView = 'admin';
        ui.search = '';
        ui.monthCursor = startOfMonth(new Date());
        ui.publicSection = 'home';
        ui.adminSection = 'bookings';
        ui.overviewCourierIds = [];
        ui.userRoundDraft = { open: false, index: 1 };
        ui.accordion = {};
        ui.passwordUserId = '';
        ui.pendingPublicBookingKey = '';
        ui.pendingCancellationKey = '';
        ui.importFileName = '';
        stopGpsWatchLocal();
        clearGpsRuntime();
      }

      function scheduleSync() {
        clearInterval(ui.syncTimer);
        ui.syncTimer = null;

        if (!state.token || viewMode() !== 'admin') {
          return;
        }

        ui.syncTimer = setInterval(function () {
          if (document.hidden || ui.syncBusy) return;
          hydrate(true);
        }, 30000);
      }

      async function hydrate(silent) {
        if (!state.token) {
          state.loading = false;
          render();
          return;
        }

        if (ui.syncBusy) return;
        ui.syncBusy = true;

        try {
          const data = await apiRequest('hydrate', { token: state.token });
          if (data.token) saveToken(data.token);
          applyAppState(data.appState || {});
          render();
        } catch (error) {
          const authProblem = error && (error.status === 401 || error.status === 403);
          if (authProblem) {
            resetToLoggedOut();
            render();
          }
          if (!authProblem && state.loading) {
            state.loading = false;
            render();
          }
          if (!silent) {
            showToast(error.message || 'Nem sikerült frissíteni az adatokat.', 'error');
          }
        } finally {
          ui.syncBusy = false;
        }
      }

      async function submitAction(action, payload, options) {
        const opts = options || {};
        const data = await apiRequest(action, payload || {});
        if (data.token) saveToken(data.token);
        if (data.appState) applyAppState(data.appState);
        if (typeof opts.adminView === 'string') ui.adminView = opts.adminView;
        if (typeof opts.adminSection === 'string') ui.adminSection = opts.adminSection;
        if (typeof opts.publicSection === 'string') ui.publicSection = opts.publicSection;
        if (opts.resetEdit) ui.editBookingId = null;
        if (opts.resetCarEdit) ui.editCarId = null;
        if (opts.closeAdminQuickBooking) resetAdminQuickBookingState();
        if (ui.editCarId && !state.cars.some(function (car) { return car.id === ui.editCarId; })) {
          ui.editCarId = null;
        }
        render();
        if (data.message && !opts.noToast) {
          showToast(data.message, 'success');
        }
        return data;
      }

      async function bootstrap() {
        registerPwa();
        if (!state.token) {
          state.loading = false;
          render();
          return;
        }
        await hydrate(true);
      }

      async function login(username, password) {
        try {
          ui.publicSection = 'home';
          ui.adminSection = 'bookings';
          await submitAction('login', {
            username: username,
            password: password,
            token: ''
          });
        } catch (error) {
          showToast(error.message || 'A bejelentkezés nem sikerült.', 'error');
        }
      }

      async function logout() {
        try {
          if (state.token) {
            await apiRequest('logout', { token: state.token });
          }
        } catch (error) {
          // kiléptetés helyben így is megtörténik
        }
        resetToLoggedOut();
        render();
      }

      function switchAdminView(nextView) {
        const user = currentUser();
        if (!user || user.role !== 'admin') return;
        ui.adminView = 'admin';
        if (nextView === 'public') {
          ui.adminSection = 'home';
        }
        ui.editBookingId = null;
        ui.editCarId = null;
        clampMonthCursor();
        scheduleSync();
        render();
      }

      function scrollToForm(formId, focusSelector) {
        if (typeof requestAnimationFrame !== 'function') return;
        requestAnimationFrame(function () {
          const form = document.getElementById(formId);
          if (!form) return;
          form.scrollIntoView({ behavior: 'smooth', block: 'start' });
          const focusTarget = focusSelector ? form.querySelector(focusSelector) : null;
          if (focusTarget && typeof focusTarget.focus === 'function') {
            window.setTimeout(function () {
              try {
                focusTarget.focus({ preventScroll: true });
              } catch (error) {
                focusTarget.focus();
              }
            }, 220);
          }
        });
      }

      function downloadJsonFile(filename, payload) {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename || 'flotta-foglalo-export.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 1000);
      }

      async function createPublicBooking(carId, dateKey) {
        ui.pendingPublicBookingKey = publicPendingCellKey(carId, dateKey);
        render();
        try {
          await submitAction('publicBook', {
            carId: carId,
            dateKey: dateKey
          });
        } catch (error) {
          showToast(error.message || 'A foglalás nem sikerült.', 'error');
        } finally {
          ui.pendingPublicBookingKey = '';
          render();
        }
      }

      async function requestPublicCancellation(bookingId, dateKey) {
        const booking = state.bookings.find(function (item) { return item.id === bookingId; }) || null;
        const action = canInstantCancelBooking(booking, dateKey) ? 'cancelOwnBookingDay' : 'requestCancellation';
        ui.pendingCancellationKey = cancellationPendingKey(bookingId, dateKey);
        render();
        try {
          await submitAction(action, {
            bookingId: bookingId,
            dateKey: dateKey
          });
        } catch (error) {
          showToast(error.message || 'A foglalás módosítása nem sikerült.', 'error');
        } finally {
          ui.pendingCancellationKey = '';
          render();
        }
      }

      async function exportAdminJson() {
        try {
          const data = await apiRequest('exportState', {});
          if (data.token) saveToken(data.token);
          downloadJsonFile(data.filename || 'flotta-foglalo-export.json', data.exportData || {});
          if (data.message) {
            showToast(data.message, 'success');
          }
        } catch (error) {
          showToast(error.message || 'A JSON export nem sikerült.', 'error');
        }
      }

      async function importAdminJson(file) {
        if (!file) {
          showToast('Előbb válassz ki egy JSON fájlt.', 'error');
          return;
        }

        let parsed = null;
        try {
          const raw = await file.text();
          parsed = JSON.parse(raw);
        } catch (error) {
          showToast('A kiválasztott fájl nem érvényes JSON.', 'error');
          return;
        }

        if (!confirm('Biztosan visszatöltöd ezt a JSON állapotot? A jelenlegi adatok felülíródnak.')) return;

        try {
          ui.importFileName = file.name || '';
          await submitAction('importState', { data: parsed });
        } catch (error) {
          showToast(error.message || 'A JSON import nem sikerült.', 'error');
        }
      }

      async function approveCancellationRequest(requestId) {
        if (!confirm('Elfogadod ezt a törlési kérelmet?')) return;
        try {
          await submitAction('approveCancellationRequest', { requestId: requestId });
        } catch (error) {
          showToast(error.message || 'A kérelem elfogadása nem sikerült.', 'error');
        }
      }

      async function rejectCancellationRequest(requestId, reason) {
        try {
          await submitAction('rejectCancellationRequest', {
            requestId: requestId,
            reason: String(reason || '').trim()
          });
        } catch (error) {
          showToast(error.message || 'A kérelem elutasítása nem sikerült.', 'error');
        }
      }

      async function refreshAdminData() {
        await hydrate(false);
      }

      async function openNextMonth() {
        try {
          await submitAction('openNextMonth');
          ui.monthCursor = parseMonthKey(openUntilMonthKey());
          render();
        } catch (error) {
          showToast(error.message || 'A hónap megnyitása nem sikerült.', 'error');
        }
      }

      async function closeLastOpenedMonth() {
        if (!confirm('Biztosan visszavonod a legutóbb megnyitott hónapot? Az előre kiosztott extra hozzáférések is törlődnek.')) return;
        try {
          await submitAction('closeLastOpenedMonth');
          ui.monthCursor = parseMonthKey(openUntilMonthKey());
          render();
        } catch (error) {
          showToast(error.message || 'A hónap visszazárása nem sikerült.', 'error');
        }
      }

      async function deleteBooking(bookingId) {
        if (!confirm('Biztosan törlöd ezt a foglalást?')) return;
        try {
          await submitAction('deleteBooking', { bookingId: bookingId }, { resetEdit: true });
        } catch (error) {
          showToast(error.message || 'A törlés nem sikerült.', 'error');
        }
      }

      async function deleteBookingDayAsAdmin(bookingId, dateKey, message) {
        if (!confirm(message || 'Biztosan törlöd ezt a napi foglalást?')) return;
        try {
          await submitAction('deleteBookingDay', { bookingId: bookingId, dateKey: dateKey });
        } catch (error) {
          showToast(error.message || 'A napi törlés nem sikerült.', 'error');
        }
      }

      async function deleteBookingsByRange(carId, startDate, endDate) {
        const isAllCars = String(carId || '') === 'all';
        const message = isAllCars
          ? 'Biztosan törlöd az összes autó összes foglalását ebben az időszakban?'
          : 'Biztosan törlöd a kiválasztott autó összes foglalását ebben az időszakban?';
        if (!confirm(message)) return;
        try {
          await submitAction('deleteBookingsByRange', {
            carId: carId,
            startDate: startDate,
            endDate: endDate
          }, { resetEdit: true });
        } catch (error) {
          showToast(error.message || 'Az időszakos törlés nem sikerült.', 'error');
        }
      }

      async function removeUser(userId) {
        if (!confirm('A felhasználó és a hozzá tartozó foglalások is törlődnek. Folytatod?')) return;
        try {
          await submitAction('deleteUser', { userId: userId }, { resetEdit: true });
        } catch (error) {
          showToast(error.message || 'A törlés nem sikerült.', 'error');
        }
      }

      async function removeCar(carId) {
        if (!confirm('Az autó és a hozzá tartozó foglalások is törlődnek. Folytatod?')) return;
        try {
          await submitAction('deleteCar', { carId: carId }, { resetEdit: true });
        } catch (error) {
          showToast(error.message || 'A törlés nem sikerült.', 'error');
        }
      }

      function renderLoading() {
        return (
          '<div class="login-wrap">' +
            '<section class="card login-card">' +
              '<div class="login-head">' +
                '<div class="login-icon">⏳</div>' +
                '<div>' +
                  '<div class="login-title">Betöltés...</div>' +
                  '<div class="login-sub">A központi adatok szinkronizálása folyamatban van.</div>' +
                '</div>' +
              '</div>' +
            '</section>' +
          '</div>'
        );
      }


function renderLogin() {
  return (
    '<div class="login-wrap">' +
      '<section class="card login-card">' +
        '<div class="login-head">' +
          '<div class="login-icon">🚗</div>' +
          '<div>' +
            '<div class="login-title">Flotta Foglaló</div>' +
            '<div class="login-sub">Központi, minden eszköz között szinkronizált verzió</div>' +
          '</div>' +
        '</div>' +
        '<form id="loginForm">' +
          '<div class="field">' +
            '<label class="label" for="loginUsername">Felhasználónév</label>' +
            '<input class="input" id="loginUsername" name="username" autocomplete="username" placeholder="Felhasználónév" required />' +
          '</div>' +
          '<div class="field">' +
            '<label class="label" for="loginPassword">Jelszó</label>' +
            '<input class="input" id="loginPassword" name="password" autocomplete="current-password" type="password" placeholder="Jelszó" required />' +
          '</div>' +
          '<button class="btn primary" type="submit" style="width:100%">Bejelentkezés</button>' +
        '</form>' +
      '</section>' +
    '</div>'
  );
}


function renderTopbar(user) {
  const isAdmin = user.role === 'admin';
  clampMonthCursor();

  let actions = '';
  if (isAdmin) {
    actions += '<div class="user-chip admin-chip"><div class="user-chip-copy"><span class="user-chip-label">Bejelentkezve</span><span class="user-chip-name">Admin felület</span></div><span class="role-pill admin">Admin</span></div>';
    actions += '<button class="btn sm ghost" id="logoutBtn">Kijelentkezés</button>';
  } else {
    actions += '<div class="user-chip"><div class="user-chip-copy"><span class="user-chip-label">Bejelentkezve</span><span class="user-chip-name">' + escapeHtml(user.displayName || user.username) + '</span></div><span class="role-pill">Felhasználó</span></div>';
    actions += '<button class="btn sm ghost" id="logoutBtn">Kijelentkezés</button>';
  }

  return (
    '<div class="topbar">' +
      '<div class="topbar-inner">' +
        '<div class="brand">' +
          '<div class="brand-badge">🚚</div>' +
          '<div class="brand-copy">' +
            '<div class="brand-title">Flotta Foglaló</div>' +
            '<div class="brand-sub">Gyors napi autófoglalás futároknak</div>' +
          '</div>' +
        '</div>' +
        '<div class="top-actions">' + actions + '</div>' +
      '</div>' +
    '</div>'
  );
}

function renderHero(user, options) {
  const opts = options || {};
  const pendingRequests = state.cancellationRequests.length;
  const driverCount = state.users.filter(function (item) {
    return item.role !== 'admin';
  }).length;

  let eyebrow = '🚚 Futár autófoglalás';
  let title = 'Gyors, átlátható autófoglalás.';
  let lead = '1. Válaszd ki a kívánt autótípust. 2. Kattints a zöld napra a foglaláshoz. 3. Ha mégsem kell, 20 mp-ig az X azonnal töröl, utána törlési kérelmet küld.';
  let sideHtml = '';
  let heroClass = 'hero';

  if (opts.adminPanel) {
    heroClass += ' admin-hero';
    eyebrow = '🛡️ Admin vezérlőpult';
    title = 'Flotta, foglalások és kérelmek egy helyen.';
    lead = 'Itt kezelheted a felhasználókat, az autókat, a hónapmegnyitást, a tiltott napokat és a manuális foglalásokat is.';
    sideHtml = `
      <div class="stats mobile-metric-strip">
        <div class="stat"><div class="stat-icon dark">🚗</div><div class="stat-value">${state.cars.length}</div><div class="stat-label">Autó</div></div>
        <div class="stat"><div class="stat-icon indigo">👤</div><div class="stat-value">${driverCount}</div><div class="stat-label">Sofőr</div></div>
        <div class="stat${pendingRequests > 0 ? ' clickable' : ''}"${pendingRequests > 0 ? ' data-open-pending-requests="true" title="Ugrás a függő kérelmekhez"' : ''}><div class="stat-icon green">✉️</div><div class="stat-value">${pendingRequests}</div><div class="stat-label">Függő kérelem</div></div>
      </div>`;
  } else if (opts.adminPreview) {
    eyebrow = '👀 Publikus kezdőlap előnézet';
    title = 'Így látják a futárok a foglaló felületet.';
    lead = 'Innen pontosan úgy látod a kezdőlapot, mint a futárok, de a zöld szabad napokra kattintva feljön egy admin foglaló ablak, ahol névlistából tudsz gyorsan foglalni.';
  }

  return `
    <section class="card ${heroClass}">
      <div class="hero-grid">
        <div>
          <div class="eyebrow">${eyebrow}</div>
          <h1>${title}</h1>
          ${lead ? '<p class="lead">' + lead + '</p>' : ''}
        </div>
        <div>${sideHtml}</div>
      </div>
    </section>`;
}

      function isAccordionOpen(id, fallbackOpen) {
        return Object.prototype.hasOwnProperty.call(ui.accordion, id)
          ? Boolean(ui.accordion[id])
          : Boolean(fallbackOpen);
      }

      function renderAccordion(options) {
        const config = options || {};
        const id = String(config.id || 'accordion');
        const open = isAccordionOpen(id, config.defaultOpen);
        const badgeClass = config.badgeWarn ? 'warn' : 'info';
        return `
          <section class="card accordion ${open ? 'open' : ''}" data-accordion="${escapeHtml(id)}">
            <button class="accordion-trigger" type="button" data-toggle-accordion="${escapeHtml(id)}" aria-expanded="${open ? 'true' : 'false'}">
              <span class="accordion-copy">
                <span class="accordion-title">${config.title || ''}</span>
                ${config.subtitle ? '<span class="accordion-sub">' + config.subtitle + '</span>' : ''}
              </span>
              <span class="accordion-side">
                ${config.badge ? '<span class="pill small-pill ' + badgeClass + '">' + config.badge + '</span>' : ''}
                <span class="accordion-chevron">⌄</span>
              </span>
            </button>
            <div class="accordion-panel"${open ? ' style="max-height:none"' : ''}>
              <div class="accordion-inner">${config.content || ''}</div>
            </div>
          </section>`;
      }

      function bindAccordionActions() {
        document.querySelectorAll('.accordion.open .accordion-panel').forEach(function (panel) {
          panel.style.maxHeight = panel.scrollHeight + 'px';
        });

        document.querySelectorAll('[data-toggle-accordion]').forEach(function (button) {
          button.addEventListener('click', function () {
            const id = button.getAttribute('data-toggle-accordion');
            const wrapper = button.closest('.accordion');
            const panel = wrapper ? wrapper.querySelector('.accordion-panel') : null;
            if (!wrapper || !panel) return;

            const willOpen = !wrapper.classList.contains('open');
            ui.accordion[id] = willOpen;
            wrapper.classList.toggle('open', willOpen);
            button.setAttribute('aria-expanded', willOpen ? 'true' : 'false');

            if (willOpen) {
              panel.style.maxHeight = panel.scrollHeight + 'px';
            } else {
              panel.style.maxHeight = panel.scrollHeight + 'px';
              requestAnimationFrame(function () {
                panel.style.maxHeight = '0px';
              });
            }
          });
        });
      }




function renderPublicModeTabs() {
  var section = ui.publicSection === 'booking' ? 'booking' : 'home';
  var items = [
    { id: 'home', label: 'Kezdőlap', icon: '🏠' },
    { id: 'booking', label: 'Foglalás', icon: '🚗' }
  ];
  return '<section class="public-mode-tabs">' + items.map(function (item) {
    return '<button type="button" class="public-tab-button' + (section === item.id ? ' active' : '') + '" data-open-public-section="' + escapeHtml(item.id) + '"><span>' + item.icon + '</span><span>' + escapeHtml(item.label) + '</span></button>';
  }).join('') + '</section>';
}


const PDF_CHAT_SUGGESTIONS = [
  'Mit tegyek, ha a vásárló nem elérhető?',
  'Mennyi váltópénz kell a műszakhoz?',
  'Mit mond a GDPR a vásárló adatairól?',
  'Hogyan kell kezelni a DRS palackokat?',
  'Mi a szabály a Sodastream első rendelésénél?'
];

const PDF_CHAT_STOPWORDS = {
  'a': true, 'az': true, 'egy': true, 'es': true, 'és': true, 'hogy': true, 'ha': true, 'mi': true, 'mit': true,
  'mikor': true, 'mennyi': true, 'hogyan': true, 'hol': true, 'kell': true, 'lehet': true, 'van': true,
  'vagy': true, 'nem': true, 'itt': true, 'ott': true, 'ezt': true, 'azt': true, 'mert': true, 'aki': true,
  'ami': true, 'ahol': true, 'akkor': true, 'ma': true, 'mai': true, 'egyik': true, 'masik': true, 'másik': true,
  'illetve': true, 'csak': true, 'mar': true, 'már': true, 'meg': true, 'lenne': true, 'mint': true, 'utan': true,
  'után': true, 'elott': true, 'előtt': true, 'szerint': true, 'alapjan': true, 'alapján': true, 'errol': true,
  'erről': true, 'arra': true, 'ezzel': true, 'azzal': true, 'kerlek': true, 'kérlek': true, 'szia': true,
  'hello': true, 'pdf': true
};

function normalizePdfChatText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizePdfChat(value) {
  return normalizePdfChatText(value).split(' ').filter(function (token) {
    return token && token.length > 2 && !PDF_CHAT_STOPWORDS[token];
  });
}

function uniquePdfTokens(tokens) {
  return tokens.filter(function (token, index) {
    return tokens.indexOf(token) === index;
  });
}

function pdfChatKnowledge() {
  return Array.isArray(window.KIFLI_AI_KNOWLEDGE) ? window.KIFLI_AI_KNOWLEDGE : [];
}

function defaultPdfAssistantMessages() {
  return [{
    role: 'assistant',
    text: 'Szia! Miben segíthetek?'
  }];
}

function ensurePdfAssistantState() {
  if (!Array.isArray(ui.userChatMessages) || !ui.userChatMessages.length) {
    ui.userChatMessages = defaultPdfAssistantMessages();
  }
  if (typeof ui.userChatDraft !== 'string') {
    ui.userChatDraft = '';
  }
  if (typeof ui.userChatBusy !== 'boolean') {
    ui.userChatBusy = false;
  }
}

function resetPdfAssistantState() {
  ui.userChatMessages = defaultPdfAssistantMessages();
  ui.userChatDraft = '';
  ui.userChatBusy = false;
}

function recentPdfAssistantHistory() {
  ensurePdfAssistantState();
  return ui.userChatMessages
    .filter(function (message) { return !message.pending; })
    .slice(-12)
    .map(function (message) {
      return {
        role: message.role === 'user' ? 'user' : 'assistant',
        text: String(message && message.text || '').trim()
      };
    })
    .filter(function (message) { return message.text; });
}

function ensurePdfAssistantState() {
  if (!Array.isArray(ui.userChatMessages) || !ui.userChatMessages.length) {
    ui.userChatMessages = defaultPdfAssistantMessages();
  }
  if (typeof ui.userChatDraft !== 'string') {
    ui.userChatDraft = '';
  }
}


function pdfChatBigrams(tokens) {
  var items = [];
  for (var i = 0; i < tokens.length - 1 && items.length < 5; i += 1) {
    items.push(tokens[i] + ' ' + tokens[i + 1]);
  }
  return items;
}

function searchPdfKnowledge(question) {
  var normalizedQuestion = normalizePdfChatText(question);
  var tokens = uniquePdfTokens(tokenizePdfChat(question));
  if (!tokens.length && normalizedQuestion) {
    tokens = uniquePdfTokens(normalizedQuestion.split(' ').filter(Boolean));
  }
  var phrases = pdfChatBigrams(tokens);
  return pdfChatKnowledge()
    .map(function (chunk) {
      var titleHay = normalizePdfChatText(chunk.title || '');
      var textHay = normalizePdfChatText((chunk.title || '') + ' ' + (chunk.text || ''));
      var matched = 0;
      var score = 0;

      tokens.forEach(function (token) {
        var inTitle = titleHay.indexOf(token) >= 0;
        var inText = textHay.indexOf(token) >= 0;
        if (inTitle || inText) matched += 1;
        if (inTitle) score += token.length >= 6 ? 12 : 8;
        if (inText) score += token.length >= 6 ? 7 : 5;
      });

      phrases.forEach(function (phrase) {
        if (phrase && textHay.indexOf(phrase) >= 0) score += 10;
      });

      if (normalizedQuestion && textHay.indexOf(normalizedQuestion) >= 0) score += 20;
      if (matched >= 2) score += matched * 4;
      if (tokens.length && matched === tokens.length) score += 18;

      return {
        chunk: chunk,
        score: score,
        matched: matched
      };
    })
    .filter(function (item) { return item.score > 0; })
    .sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (b.matched !== a.matched) return b.matched - a.matched;
      return a.chunk.page - b.chunk.page;
    })
    .slice(0, 5);
}


function bestPdfPassages(chunk, question) {
  var normalizedQuestion = normalizePdfChatText(question);
  var tokens = uniquePdfTokens(tokenizePdfChat(question));
  var pieces = String(chunk && chunk.text || '')
    .replace(/•/g, '\n• ')
    .split(/\n+/)
    .map(function (part) { return String(part || '').trim(); })
    .filter(function (part) { return part.length > 24; });

  if (!pieces.length) return '';

  var ranked = pieces.map(function (piece) {
    var hay = normalizePdfChatText(piece);
    var score = 0;
    tokens.forEach(function (token) {
      if (hay.indexOf(token) >= 0) score += token.length >= 6 ? 5 : 3;
    });
    if (normalizedQuestion && hay.indexOf(normalizedQuestion) >= 0) score += 12;
    if (/(tilos|koteles|kotelezo|azonnal|fontos|maximum|minimum)/.test(hay)) score += 2;
    return { piece: piece, score: score };
  }).sort(function (a, b) { return b.score - a.score; });

  var selected = [];
  ranked.forEach(function (item) {
    if (selected.length >= 3) return;
    if (item.score <= 0 && selected.length) return;
    if (!selected.some(function (existing) { return existing === item.piece; })) {
      selected.push(item.piece);
    }
  });

  if (!selected.length) {
    selected = pieces.slice(0, 2);
  }

  var answer = selected.map(function (piece) {
    return piece.indexOf('•') === 0 ? piece : '• ' + piece;
  }).join('\n');

  if (answer.length > 760) {
    answer = answer.slice(0, 760).trim() + '…';
  }
  return answer;
}

function buildPdfAssistantReply(question) {
  var hits = searchPdfKnowledge(question);
  if (!hits.length || hits[0].score < 6) {
    return {
      text: 'Erre most nem találtam elég biztos választ a PDF-ben. Írd le kicsit pontosabban a témát, például így: "mi a teendő, ha a vásárló nem elérhető", "mennyi váltópénz kell", "mi a GDPR szabály", vagy "hogyan kell kezelni a DRS palackokat".',
      sources: []
    };
  }

  var primary = hits[0];
  var related = hits.slice(1, 3).filter(function (item) {
    return item.score >= Math.max(10, Math.round(primary.score * 0.55))
      && item.chunk.page !== primary.chunk.page;
  });

  var text = 'A PDF alapján ezt találtam:\n' + bestPdfPassages(primary.chunk, question);

  if (related.length) {
    text += '\n\nKapcsolódó még:\n';
    related.forEach(function (item) {
      text += bestPdfPassages(item.chunk, question) + '\n';
    });
    text = text.trim();
  }

  text += '\n\nHa szeretnéd, kérdezz rá még pontosabban, és szűkebben megkeresem a megfelelő részt.';
  return {
    text: text,
    sources: [primary].concat(related).map(function (item) {
      return { page: item.chunk.page, title: item.chunk.title };
    })
  };
}

function pdfAssistantMessageHtml(message) {
  if (message && message.pending) {
    return '<span class="muted">Gondolkodom…</span>';
  }
  return escapeHtml(String(message && message.text || '')).replace(/\n/g, '<br>');
}

function renderPdfAssistantSources(message) {

  var sources = message && Array.isArray(message.sources) ? message.sources : [];
  if (!sources.length) return '';
  return '<div class="ai-chat-sources">' + sources.map(function (source) {
    var pageLabel = source.page + '. oldal';
    var title = source.title ? ' - ' + source.title : '';
    return '<span class="ai-source-chip">' + escapeHtml(pageLabel + title) + '</span>';
  }).join('') + '</div>';
}

function scrollPdfAssistantToBottom() {
  var log = document.getElementById('pdfAssistantLog');
  if (log) {
    log.scrollTop = log.scrollHeight;
  }
}

function autoResizePdfAssistantInput(input) {
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(Math.max(input.scrollHeight, 54), 160) + 'px';
}

async function submitPdfAssistantQuestion(rawQuestion) {
  ensurePdfAssistantState();
  var question = String(rawQuestion || '').trim();
  if (!question) {
    showToast('Írj be egy kérdést.', 'error');
    return;
  }
  if (ui.userChatBusy) {
    return;
  }

  var userMessage = { role: 'user', text: question };
  var assistantPlaceholder = { role: 'assistant', text: 'Gondolkodom…', pending: true };

  ui.userChatMessages.push(userMessage);
  ui.userChatMessages.push(assistantPlaceholder);
  ui.userChatDraft = '';
  ui.userChatBusy = true;
  render();

  try {
    var response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: question,
        messages: recentPdfAssistantHistory()
      })
    });

    var payload = {};
    try {
      payload = await response.json();
    } catch (parseError) {
      payload = {};
    }

    if (!response.ok) {
      throw new Error(payload && payload.error ? payload.error : 'Az AI válasz most nem érhető el.');
    }

    assistantPlaceholder.text = String(payload && payload.text || '').trim() || 'Most nem kaptam választ az AI szolgáltatástól.';
    assistantPlaceholder.sources = Array.isArray(payload && payload.sources) ? payload.sources : [];
    delete assistantPlaceholder.pending;
  } catch (error) {
    assistantPlaceholder.text = String(error && error.message || 'Az AI válasz most nem érhető el.');
    assistantPlaceholder.error = true;
    delete assistantPlaceholder.pending;
  } finally {
    ui.userChatBusy = false;
    if (ui.userChatMessages.length > 18) {
      ui.userChatMessages = [ui.userChatMessages[0]].concat(ui.userChatMessages.slice(-17));
    }
    render();
  }
}

function renderUserHomePanel(user) {
  ensurePdfAssistantState();
  var messagesHtml = ui.userChatMessages.map(function (message) {
    var roleLabel = message.role === 'user' ? (user && user.displayName ? user.displayName : 'Te') : 'AI asszisztens';
    return '<article class="ai-message ' + (message.role === 'user' ? 'user' : 'assistant') + (message.pending ? ' pending' : '') + '">'
      + '<div class="ai-message-role">' + escapeHtml(roleLabel) + '</div>'
      + '<div class="ai-message-bubble">' + pdfAssistantMessageHtml(message) + '</div>'
      + '</article>';
  }).join('');

  return `
    <section class="section">
      <section class="card panel user-home-card mobile-app-surface user-home-shell ai-home-shell">
        <section class="ai-chat-card">
          <div class="ai-chat-log" id="pdfAssistantLog">${messagesHtml}</div>

          <form id="pdfAssistantForm" class="ai-chat-form">
            <textarea class="input ai-chat-input" name="question" rows="1" placeholder="Írj ide..." ${ui.userChatBusy ? 'disabled' : ''}>${escapeHtml(ui.userChatDraft || '')}</textarea>
            <button class="btn success ai-send-btn" type="submit" ${ui.userChatBusy ? 'disabled' : ''}>${ui.userChatBusy ? 'Küldés...' : 'Küldés'}</button>
          </form>
        </section>
      </section>
    </section>`;
}

function renderPublicApp(user, adminPreview) {
  const readOnly = Boolean(adminPreview);
  const adminQuickMode = Boolean(readOnly && user && user.role === 'admin');
  const publicSection = ui.publicSection === 'booking' ? 'booking' : 'home';
  const openedUntilLabel = adminQuickMode ? 'Admin: minden hónap' : formatMonth(parseMonthKey(readOnly ? openUntilMonthKey() : currentViewerOpenUntilMonthKey()));
  const canGoNext = adminQuickMode ? true : (toMonthKey(shiftMonth(ui.monthCursor, 1)) <= (readOnly ? openUntilMonthKey() : currentViewerOpenUntilMonthKey()));
  const currentMonthBlockedDates = monthBlockedDates(ui.monthCursor);
  const monthStart = toDateKey(startOfMonth(ui.monthCursor));
  const monthEnd = toDateKey(endOfMonth(ui.monthCursor));
  const visibleResponses = !readOnly
    ? state.cancellationResponses
        .filter(function (item) { return item.status === 'rejected'; })
        .slice()
        .sort(function (a, b) { return String(b.respondedAt || '').localeCompare(String(a.respondedAt || '')); })
        .slice(0, 6)
    : [];

  const carTypeOptions = state.cars
    .map(function (car) { return String(car.name || '').trim(); })
    .filter(Boolean)
    .filter(function (value, index, list) { return list.indexOf(value) === index; })
    .sort(function (a, b) { return a.localeCompare(b, 'hu'); });

  const filteredCars = state.cars.filter(function (car) {
    const selectedType = ui.search.trim().toLowerCase();
    if (selectedType && String(car.name || '').trim().toLowerCase() !== selectedType) return false;
    return true;
  });

  const responsesHtml = readOnly || !visibleResponses.length
    ? ''
    : (`
      <section class="card panel">
        <div class="panel-title">Admin válaszok</div>
        <div class="panel-sub">Az elutasított törlési kérelmek indoklása</div>
        <div class="response-list">${visibleResponses.map(function (item) {
          const car = state.cars.find(function (entry) { return entry.id === item.carId; }) || null;
          return '<div class="response-card">'
            + '<div class="row-title">' + escapeHtml(formatFullDate(item.dateKey)) + ' • ' + escapeHtml(car ? car.name : 'Autó') + '</div>'
            + '<div class="row-sub">' + escapeHtml(item.reason || 'Az admin indoklás nélkül elutasította a törlési kérelmet.') + '</div>'
            + '</div>';
        }).join('')}</div>
      </section>`);

  let carHtml = '';
  if (!filteredCars.length) {
    carHtml = '<div class="empty">Nincs autó a kiválasztott típushoz.</div>';
  } else {
    carHtml = filteredCars.map(function (car) {
      const availableFrom = carAvailableFrom(car);
      let badgeLabel = availableFrom > monthEnd
        ? 'Elérhető: ' + formatDisplayDate(availableFrom)
        : (availableFrom >= monthStart && availableFrom <= monthEnd)
          ? 'Elérhető: ' + formatDisplayDate(availableFrom)
          : (readOnly && user && user.role === 'admin') ? 'Admin gyors foglalás' : (readOnly ? 'Csak nézet' : 'Napi foglalás');
      if (carHasRestrictions(car)) {
        badgeLabel += ' • Kijelölt emberek';
      }

      const cells = getMonthCells(ui.monthCursor).map(function (cell) {
        if (cell.type === 'blank') {
          return '<div class="day blank"></div>';
        }

        const booking = bookingForCarDate(car.id, cell.key);
        const ownBooking = booking && booking.userId === user.id;
        const otherOwnBooking = bookingForUserDate(user.id, cell.key);
        const hasOtherOwnBooking = otherOwnBooking && otherOwnBooking.carId !== car.id;
        const blocked = isBlockedDate(cell.key);
        const isPast = cell.key < todayKey();
        const beforeAvailable = cell.key < availableFrom;
        const readOnlyDay = readOnly;
        let klass = 'day';
        let label = formatDisplayDate(cell.key);
        let titleText = '';
        let action = '';
        let isButton = false;
        let requestBadge = '';
        let cancelButton = '';

        if (blocked) {
          klass += ' blocked';
          label = 'Tiltott';
          titleText = 'Tiltott nap';
        } else if (beforeAvailable) {
          klass += ' unavailable';
          label = 'Nincs még';
          titleText = 'Az autó még nem elérhető.';
        } else if (isPast) {
          klass += ' past';
          label = 'Elmúlt';
          titleText = 'Múltbeli nap';
        } else if (booking) {
          const bUser = state.users.find(function (item) { return item.id === booking.userId; }) || null;
          if (ownBooking) {
            klass += ' own-booking';
            label = 'Saját';
            titleText = 'Saját foglalás. Az X gomb most már törlési kérelmet küld az adminnak.';
            if (!readOnly) {
              const request = state.cancellationRequests.find(function (item) { return item.bookingId === booking.id && item.dateKey === cell.key; });
              if (request) {
                klass += ' pending';
                label = 'Kérelem';
                titleText = 'A törlési kérelmed már el lett küldve az adminnak.';
                requestBadge = '<span class="day-requested">Kérelem</span>';
              }
              action = ' data-request-cancel="' + escapeHtml(booking.id) + '" data-request-date="' + escapeHtml(cell.key) + '"';
              cancelButton = '<button class="day-cancel" type="button" title="Foglalás törlése vagy visszamondása" aria-label="Foglalás törlése vagy visszamondása ' + escapeHtml(formatFullDate(cell.key)) + ' napon"' + action + '>✕</button>';
            }
          } else {
            klass += ' busy';
            label = bUser ? (bUser.displayName || bUser.username || 'Foglalt') : 'Foglalt';
            titleText = 'Már foglalt: ' + label;
          }
        } else if (hasOtherOwnBooking && !readOnly) {
          const otherCar = state.cars.find(function (item) { return item.id === otherOwnBooking.carId; }) || null;
          klass += ' other-booking';
          label = 'Másik autó';
          titleText = 'Erre a napra már van foglalásod' + (otherCar ? (': ' + otherCar.name + ' • ' + carPlateForDate(otherCar, cell.key)) : '');
        } else {
          klass += ' free';
          label = readOnly && user && user.role === 'admin' ? 'Admin foglalás' : 'Szabad';
          titleText = readOnly && user && user.role === 'admin' ? 'Admin foglalás indítása' : 'Foglalás';
          isButton = true;
          action = (readOnly && user && user.role === 'admin')
            ? ' data-admin-book-car="' + escapeHtml(car.id) + '" data-admin-book-date="' + escapeHtml(cell.key) + '"'
            : ' data-book-car="' + escapeHtml(car.id) + '" data-book-date="' + escapeHtml(cell.key) + '"';
        }

        const inner = requestBadge + cancelButton
          + '<span class="day-num">' + cell.day + '</span>'
          + '<span class="day-tag">' + escapeHtml(label) + '</span>';

        if (isButton) {
          return '<button class="' + klass + '"' + action + ' title="' + escapeHtml(titleText) + '" aria-label="' + escapeHtml(car.name + ' foglalása ' + formatFullDate(cell.key) + ' napon') + '">' + inner + '</button>';
        }

        return '<div class="' + klass + '" title="' + escapeHtml(titleText) + '">' + inner + '</div>';
      }).join('');

      return `
        <section class="card calendar-card">
          <div class="calendar-head">
            <div class="calendar-title">
              <div class="calendar-icon">🚗</div>
              <div>
                <div class="calendar-name">${escapeHtml(car.name)}</div>
                <div class="calendar-meta">${escapeHtml(carMetaForMonth(car, ui.monthCursor))}</div>
              </div>
            </div>
            <div class="badge">${escapeHtml(badgeLabel)}</div>
          </div>
          <div class="calendar-body">
            <div class="weekday-grid">${WEEKDAYS.map(function (day) { return '<div class="weekday">' + day + '</div>'; }).join('')}</div>
            <div class="days-grid" style="margin-top:8px">${cells}</div>
          </div>
        </section>`;
    }).join('');
  }

  const blockedListHtml = currentMonthBlockedDates.length
    ? '<div class="date-list" style="margin-top:14px">' + currentMonthBlockedDates.map(function (dateKey) {
        return '<span class="date-chip">🚫 ' + escapeHtml(formatDisplayDate(dateKey)) + '</span>';
      }).join('') + '</div>'
    : '<div class="soft" style="margin-top:14px">Ebben a hónapban nincs külön tiltott nap.</div>';

  const extraOpenNote = adminQuickMode
    ? ' Adminból itt a teljes naptárat látod, és a zöld napokból gyorsan tudsz foglalni.'
    : (!readOnly && userOpenUntilMonthKey() > openUntilMonthKey()
      ? ' Neked külön meg lett nyitva: ' + formatMonth(parseMonthKey(userOpenUntilMonthKey())) + '.'
      : '');

  const bookingViewHtml = `
      <section class="section stack mobile-app-surface">
        <div class="card panel public-header-card">
          <div class="inline-fields">
            <div>
              <label class="label">Autó típusa</label>
              <select id="carTypeSelect" class="select" aria-label="Autó típusa kiválasztása">
                <option value="">Összes autó</option>
                ${carTypeOptions.map(function (type) { return '<option value="' + escapeHtml(String(type).toLowerCase()) + '"' + (ui.search.trim().toLowerCase() === String(type).toLowerCase() ? ' selected' : '') + '>' + escapeHtml(type) + '</option>'; }).join('')}
              </select>
            </div>
            <div>
              <label class="label">${readOnly ? 'Nézet' : 'Bejelentkezett felhasználó'}</label>
              <div class="soft" style="height:50px;display:flex;align-items:center">
                ${readOnly ? '<strong>Publikus kezdőlap előnézet</strong>' : '<strong>' + escapeHtml(user.displayName || user.username) + '</strong>'}
              </div>
            </div>
            <div>
              <label class="label">Hónap</label>
              <div class="month-switcher">
                <button class="btn icon ghost" id="prevMonthBtn" type="button" aria-label="Előző hónap">◀</button>
                <div class="month-label"><div class="month-name">${escapeHtml(formatMonth(ui.monthCursor))}</div><div class="month-sub">Havi nézet</div></div>
                <button class="btn icon ghost" id="nextMonthBtn" type="button" aria-label="Következő hónap"${canGoNext ? '' : ' disabled'}>▶</button>
              </div>
            </div>
          </div>
          <div class="status-banner"><strong>Jelenleg eddig tudsz foglalni:</strong> ${escapeHtml(openedUntilLabel)}.${escapeHtml(extraOpenNote)}</div>
        </div>
        <div class="public-info-grid">
          ${responsesHtml}
          <section class="card panel">
            <div class="panel-title">Tiltott napok</div>
            <div class="panel-sub">Ezekre a napokra senki sem foglalhat autót</div>
            ${blockedListHtml}
          </section>
          <section class="card panel">
            <div class="panel-title">Jelölések</div>
            <div class="panel-sub">A naptár színei és jelentésük</div>
            <div class="legend" style="margin-top:14px">
              <div class="legend-row"><span class="legend-box lg-free"></span> Szabad nap</div>
              <div class="legend-row"><span class="legend-box lg-busy"></span> Már foglalt</div>
              <div class="legend-row"><span class="legend-box lg-mine"></span> Saját foglalás</div>
              <div class="legend-row"><span class="legend-box lg-pending"></span> Törlési kérelem elküldve</div>
              <div class="legend-row"><span class="legend-box lg-other-booking"></span> Erre a napra már másik autód van</div>
              <div class="legend-row"><span class="legend-box lg-unavailable"></span> Az autó még nem elérhető</div>
              <div class="legend-row"><span class="legend-box lg-blocked"></span> Tiltott / ünnepnap</div>
              <div class="legend-row"><span class="legend-box lg-past"></span> Múltbeli nap</div>
              ${readOnly && user && user.role === 'admin'
                ? '<div class="legend-row"><strong>⚡</strong> Zöld napra kattintva feljön az admin foglaló</div>'
                : '<div class="legend-row"><strong>✕</strong> 20 mp-ig törlés, utána kérelem</div>'}
            </div>
          </section>
        </div>
      </section>
      <section class="section stack">${carHtml}</section>`;

  const userModeNav = !readOnly ? renderPublicModeTabs() : '';
  const mainClass = !readOnly ? 'shell public-shell' : 'shell';
  const userHomeHtml = !readOnly && publicSection === 'home' ? renderUserHomePanel(user) : '';
  const heroHtml = (readOnly || publicSection === 'booking') ? renderHero(user, { adminPreview: readOnly }) : '';

  return (
    renderTopbar(user) +
    `<main class="${mainClass}">
      ${userModeNav}
      ${heroHtml}
      ${!readOnly && publicSection === 'home' ? userHomeHtml : bookingViewHtml}
      <footer class="section footer-note">Műszak foglalási rendszer hamarosan.</footer>
    </main>
    ${readOnly && user && user.role === 'admin' ? renderAdminQuickBookingModal() : ''}`
  );
}


function renderAdminHomeSection(user) {
  var previewHtml = renderPublicApp(user, true);
  var match = previewHtml.match(/<main class="shell">\s*<section class="card[\s\S]*?<\/section>\s*([\s\S]*?)<footer class="section footer-note">/);
  if (match && match[1]) {
    return match[1];
  }
  return '<section class="section"><section class="card panel"><div class="panel-title">Kezdőlap</div><div class="panel-sub">Az admin előnézet betöltése most nem sikerült.</div></section></section>';
}


function renderAdminApp(user) {
  const openUntilLabel = formatMonth(parseMonthKey(openUntilMonthKey()));
  const nextLockedMonthKey = nextMonthKey(openUntilMonthKey());
  const nextLockedLabel = formatMonth(parseMonthKey(nextLockedMonthKey));
  const canRevokeOpenedMonth = openUntilMonthKey() > currentMonthKey();
  const canGoNext = true;
  const currentMonthBookings = state.bookings
    .filter(function (booking) { return bookingTouchesMonth(booking, ui.monthCursor); })
    .sort(function (a, b) { return a.startDate.localeCompare(b.startDate); });
  const currentMonthBlockedDates = monthBlockedDates(ui.monthCursor);
  const assignmentSuggestions = buildAssignmentSuggestions();
  const editingBooking = ui.editBookingId
    ? state.bookings.find(function (item) { return item.id === ui.editBookingId; }) || null
    : null;
  const editingCar = ui.editCarId
    ? state.cars.find(function (item) { return item.id === ui.editCarId; }) || null
    : null;
  const editingCarCurrentPlate = editingCar ? carPlateForDate(editingCar, todayKey()) : '';

  const pendingCancellationRequests = state.cancellationRequests
    .slice()
    .sort(function (a, b) {
      const left = (a.dateKey || '') + '_' + (a.createdAt || '') + '_' + a.id;
      const right = (b.dateKey || '') + '_' + (b.createdAt || '') + '_' + b.id;
      return left.localeCompare(right);
    });

  const requestListHtml = pendingCancellationRequests.length
    ? pendingCancellationRequests.map(function (request) {
        const rUser = state.users.find(function (item) { return item.id === request.userId; });
        const rCar = state.cars.find(function (item) { return item.id === request.carId; });
        return `
          <div class="row cancel-request-row">
            <div class="row-main">
              <div class="row-title">Autó foglalási törlés kérelmezve • ${escapeHtml(formatDisplayDate(request.dateKey))}</div>
              <div class="row-sub">${escapeHtml((rUser ? (rUser.displayName || rUser.username) : 'Ismeretlen felhasználó') + ' • ' + (rCar ? (rCar.name + ' • ' + carPlateForDate(rCar, request.dateKey)) : 'Törölt autó'))}</div>
              <input class="input mini-input" style="margin-top:10px" data-reject-reason-for="${escapeHtml(request.id)}" placeholder="Elutasítás indoka (opcionális)" />
            </div>
            <div class="row-actions">
              <button class="btn sm success" data-approve-cancel="${escapeHtml(request.id)}">Elfogadás</button>
              <button class="btn sm ghost" data-reject-cancel="${escapeHtml(request.id)}">Elutasítás</button>
            </div>
          </div>`;
      }).join('')
    : '<div class="soft">Nincs függő törlési kérelem.</div>';

  const bookingListHtml = currentMonthBookings.length
    ? currentMonthBookings.map(function (booking) {
        const bUser = state.users.find(function (item) { return item.id === booking.userId; });
        const bCar = state.cars.find(function (item) { return item.id === booking.carId; });
        return `
          <div class="row">
            <div class="row-main">
              <div class="row-title">${escapeHtml((bCar ? bCar.name : 'Törölt autó') + ' • ' + formatRange(booking.startDate, booking.endDate))}</div>
              <div class="row-sub">${escapeHtml((bUser ? (bUser.displayName || bUser.username) : 'Törölt felhasználó') + ' • ' + (bCar ? carPlateLabelForRange(bCar, booking.startDate, booking.endDate) : 'n/a') + ' • ' + (booking.source === 'admin' ? 'Kézi foglalás' : 'Publikus foglalás'))}</div>
            </div>
            <div class="row-actions">
              <button class="btn sm warn" data-edit-booking="${escapeHtml(booking.id)}">Módosítás</button>
              <button class="btn sm danger" data-delete-booking="${escapeHtml(booking.id)}">Törlés</button>
            </div>
          </div>`;
      }).join('')
    : '<div class="soft">Ebben a hónapban még nincs rögzített foglalás.</div>';

  const userListHtml = state.users.map(function (item) {
    const isAdmin = item.role === 'admin';
    const openLabel = isAdmin ? 'Globális admin hozzáférés' : 'Publikus nyitás eddig: ' + formatMonth(parseMonthKey(getUserEffectiveOpenUntilMonth(item.id)));
    return `
      <div class="row">
        <div class="row-main">
          <div class="row-title">${isAdmin ? 'Védett admin fiók' : escapeHtml(item.displayName || item.username)}</div>
          <div class="row-sub">${isAdmin ? 'A belépési adatok nincsenek megjelenítve' : escapeHtml((item.username || '—') + ' • Felhasználó • ' + openLabel)}</div>
        </div>
        <div class="row-actions">
          ${isAdmin ? '<span class="pill warn">Védett</span>' : '<button class="btn sm ghost" data-select-password-user="' + escapeHtml(item.id) + '">Jelszócsere</button>'}
        </div>
      </div>`;
  }).join('');

  const carListHtml = state.cars.length
    ? state.cars.map(function (car) {
        const upcoming = state.bookings
          .filter(function (booking) { return booking.carId === car.id && booking.endDate >= todayKey(); })
          .sort(function (a, b) { return a.startDate.localeCompare(b.startDate); })[0];
        const futurePlateChange = normalizePlateHistory(car).find(function (entry) { return entry.fromDate > todayKey(); }) || null;
        let sub = 'Aktuális rendszám: ' + carPlateForDate(car, todayKey()) + ' • ' + car.type + ' • Elérhető: ' + formatFullDate(carAvailableFrom(car));
        sub += ' • Jogosultak: ' + allowedUsersLabel(car);
        if (futurePlateChange) {
          sub += ' • Következő rendszám: ' + futurePlateChange.plate + ' (' + formatDisplayDate(futurePlateChange.fromDate) + ')';
        }
        if (upcoming) {
          const bUser = state.users.find(function (item) { return item.id === upcoming.userId; });
          sub += ' • Következő: ' + (bUser ? (bUser.displayName || bUser.username) : 'ismeretlen') + ' (' + formatRange(upcoming.startDate, upcoming.endDate) + ')';
        }
        return `
          <div class="row">
            <div class="row-main">
              <div class="row-title">${escapeHtml(car.name)}</div>
              <div class="row-sub">${escapeHtml(sub)}</div>
            </div>
            <div class="row-actions">
              <button class="btn sm warn" data-edit-car="${escapeHtml(car.id)}">Szerkesztés</button>
            </div>
          </div>`;
      }).join('')
    : '<div class="soft">Nincs még rögzített autó.</div>';

  const dangerBookingListHtml = currentMonthBookings.length
    ? '<div class="list">' + currentMonthBookings.map(function (booking) {
        const bUser = state.users.find(function (item) { return item.id === booking.userId; });
        const bCar = state.cars.find(function (item) { return item.id === booking.carId; });
        return '<div class="row">'
          + '<div class="row-main">'
          + '<div class="row-title">' + escapeHtml((bCar ? bCar.name : 'Törölt autó') + ' • ' + formatRange(booking.startDate, booking.endDate)) + '</div>'
          + '<div class="row-sub">' + escapeHtml(bUser ? (bUser.displayName || bUser.username) : 'Törölt felhasználó') + '</div>'
          + '</div>'
          + '<div class="row-actions"><button class="btn sm danger" data-delete-booking="' + escapeHtml(booking.id) + '">Törlés</button></div>'
          + '</div>';
      }).join('') + '</div>'
    : '<div class="soft">Ebben a hónapban nincs törölhető foglalás.</div>';

  const dangerUserListHtml = state.users.filter(function (item) { return item.role !== 'admin'; }).length
    ? '<div class="list">' + state.users.filter(function (item) { return item.role !== 'admin'; }).map(function (item) {
        return '<div class="row">'
          + '<div class="row-main">'
          + '<div class="row-title">' + escapeHtml(item.displayName || item.username) + '</div>'
          + '<div class="row-sub">' + escapeHtml(item.username || '—') + '</div>'
          + '</div>'
          + '<div class="row-actions"><button class="btn sm danger" data-delete-user="' + escapeHtml(item.id) + '">Törlés</button></div>'
          + '</div>';
      }).join('') + '</div>'
    : '<div class="soft">Nincs törölhető felhasználó.</div>';

  const dangerCarListHtml = state.cars.length
    ? '<div class="list">' + state.cars.map(function (car) {
        return '<div class="row">'
          + '<div class="row-main">'
          + '<div class="row-title">' + escapeHtml(car.name) + '</div>'
          + '<div class="row-sub">' + escapeHtml(carPlateForDate(car, todayKey()) + ' • ' + car.type) + '</div>'
          + '</div>'
          + '<div class="row-actions"><button class="btn sm danger" data-delete-car="' + escapeHtml(car.id) + '">Törlés</button></div>'
          + '</div>';
      }).join('') + '</div>'
    : '<div class="soft">Nincs törölhető autó.</div>';

  const blockedDatesHtml = currentMonthBlockedDates.length
    ? '<div class="date-list" style="margin-top:14px">' + currentMonthBlockedDates.map(function (dateKey) {
        return '<span class="date-chip">' + escapeHtml(formatFullDate(dateKey)) + '<button type="button" data-remove-blocked-date="' + escapeHtml(dateKey) + '">✕</button></span>';
      }).join('') + '</div>'
    : '<div class="soft" style="margin-top:14px">Ebben a hónapban nincs tiltott nap.</div>';

  const suggestionHtml = assignmentSuggestions.length
    ? assignmentSuggestions.map(function (suggestion) {
        const extra = suggestion.suggestedCar
          ? 'Javasolt egységes autó: ' + suggestion.suggestedCar.name + ' • ' + carPlateForDate(suggestion.suggestedCar, suggestion.startDate)
          : 'Nincs teljesen szabad közös autó az egész sorozatra, de érdemes átnézni.';
        return `
          <div class="suggestion">
            <div class="row-title">${escapeHtml(suggestion.userName + ' • ' + formatRange(suggestion.startDate, suggestion.endDate))}</div>
            <div class="row-sub">${escapeHtml(suggestion.days + ' egymást követő nap • jelenlegi útvonal: ' + suggestion.route)}</div>
            <div class="hint">${escapeHtml(extra)}</div>
          </div>`;
      }).join('')
    : '<div class="soft">Ebben a hónapban nincs olyan többnapos sorozat, ahol ugyanaz az ember egymást követő napokon több autóra van rakva.</div>';

  const minBack = firstDayOfCurrentMonthKey();
  const userOptions = state.users
    .filter(function (item) { return item.role !== 'admin'; })
    .map(function (item) {
      const selected = editingBooking && editingBooking.userId === item.id ? ' selected' : '';
      return '<option value="' + escapeHtml(item.id) + '"' + selected + '>' + escapeHtml((item.displayName || item.username) + ' • ' + (item.username || '')) + '</option>';
    }).join('');
  const carOptions = state.cars
    .map(function (car) {
      const selected = editingBooking && editingBooking.carId === car.id ? ' selected' : '';
      return '<option value="' + escapeHtml(car.id) + '"' + selected + '>' + escapeHtml(car.name + ' • ' + carPlateForDate(car, todayKey())) + '</option>';
    }).join('');
  const bulkDeleteCarOptions = '<option value="all">Összes autó</option>' + state.cars
    .map(function (car) {
      return '<option value="' + escapeHtml(car.id) + '">' + escapeHtml(car.name + ' • ' + carPlateForDate(car, todayKey())) + '</option>';
    }).join('');
  const nextMonthUserOptions = state.users
    .filter(function (item) { return item.role !== 'admin'; })
    .map(function (item) {
      const checked = getUserEffectiveOpenUntilMonth(item.id) >= nextLockedMonthKey ? ' checked' : '';
      const currentOpenLabel = formatMonth(parseMonthKey(getUserEffectiveOpenUntilMonth(item.id)));
      return `
        <label class="check-row">
          <input type="checkbox" name="userIds" value="${escapeHtml(item.id)}"${checked} />
          <div class="check-main">
            <div class="check-title">${escapeHtml(item.displayName || item.username)}</div>
            <div class="check-sub">Most nyitva: ${escapeHtml(currentOpenLabel)} • pipáld be, ha előre hozzáférhet a következő zárt hónaphoz.</div>
          </div>
        </label>`;
    }).join('');

  const carFormTitle = editingCar ? 'Autó szerkesztése' : 'Új autó';
  const carFormSub = editingCar
    ? 'Itt módosíthatod a felvételi dátumot, a megnevezést és a rendszámot. Az új rendszám csak a megadott dátumtól látszik.'
    : 'Jármű felvétele a flottába';
  const carFormButton = editingCar ? 'Autó mentése' : 'Autó felvétele';
  const plateHint = editingCar
    ? 'Ha új rendszámot írsz be, add meg a váltás dátumát is. A korábbi napokon automatikusan a régi rendszám marad látható.'
    : 'A felvételi dátumtól kezdve lesz foglalható az autó.';
  const plateHistoryHtml = editingCar
    ? '<div class="history-wrap">' + renderPlateHistory(editingCar) + '</div>'
    : '';

  const bulkDeleteRangePanel = `
    <section class="card panel">
      <div class="panel-title">Időszakos foglalás törlése</div>
      <div class="panel-sub">Választhatsz egyetlen autót vagy egyszerre az összes autót is.</div>
      <form id="bulkDeleteRangeForm" class="stack" style="margin-top:14px">
        <div class="inline-fields">
          <div><label class="label">Autó</label><select class="select" name="carId" required>${bulkDeleteCarOptions}</select></div>
          <div><label class="label">Kezdő dátum</label><input class="input" name="startDate" type="date" min="${escapeHtml(minBack)}" value="${escapeHtml(todayKey() < minBack ? minBack : todayKey())}" required></div>
          <div><label class="label">Záró dátum</label><input class="input" name="endDate" type="date" min="${escapeHtml(minBack)}" value="${escapeHtml(todayKey() < minBack ? minBack : todayKey())}" required></div>
        </div>
        <div class="hint">A kiválasztott időszakból minden foglalás törlődik. Részben átfedő foglalásnál csak az érintett napok kerülnek ki.</div>
        <div class="row-actions"><button class="btn danger" type="submit">Foglalások törlése időszak alapján</button></div>
      </form>
    </section>`;

  const monthOpeningAccordion = renderAccordion({
    id: 'month-opening',
    title: 'Következő hónap megnyitása',
    subtitle: 'Ezzel válik láthatóvá a következő hónap a publikus oldalon.',
    defaultOpen: false,
    badge: openUntilLabel,
    content: `
      <div class="status-banner"><strong>Most globálisan megnyitva:</strong> ${escapeHtml(openUntilLabel)}. A következő zárt hónap: <strong>${escapeHtml(nextLockedLabel)}</strong>.</div>
      <div class="row-actions" style="margin-top:14px">
        <button class="btn primary" type="button" id="unlockNextMonthBtn">Megnyitom mindenkinek: ${escapeHtml(nextLockedLabel)}</button>
        ${canRevokeOpenedMonth ? '<button class="btn warn" type="button" id="closeOpenedMonthBtn">Megnyitás visszavonása: ' + escapeHtml(openUntilLabel) + '</button>' : ''}
      </div>
      <div class="hint">Az admin naptár ettől függetlenül előre lapozható, de a felhasználók csak a megnyitott hónapig foglalhatnak. Ha véletlenül előre megnyitottad a hónapot, itt egy gombbal vissza is zárhatod.</div>`
  });

  const nextMonthAccessAccordion = renderAccordion({
    id: 'next-month-users',
    title: 'Korábbi hozzáférés a következő hónaphoz',
    subtitle: 'Itt jelölheted ki, kik láthassák hamarabb a következő zárt hónapot.',
    defaultOpen: false,
    badge: nextLockedLabel,
    content: `
      <form id="nextMonthAccessForm">
        <div class="status-banner"><strong>Következő zárt hónap:</strong> ${escapeHtml(nextLockedLabel)}.</div>
        <div class="check-list" style="margin-top:14px">${nextMonthUserOptions || '<div class="soft">Nincs még létrehozott felhasználó.</div>'}</div>
        <div class="row-actions" style="margin-top:14px"><button class="btn success" type="submit">Kijelölés mentése</button></div>
      </form>`
  });

  const requestsAccordion = renderAccordion({
    id: 'cancel-requests',
    title: 'Törlési kérelmek',
    subtitle: 'Felhasználói autó-visszamondások. Elutasításnál rövid indokot is adhatsz.',
    defaultOpen: false,
    badge: pendingCancellationRequests.length + ' db',
    badgeWarn: pendingCancellationRequests.length > 0,
    content: `
      <div class="row-actions" style="margin-bottom:14px">
        <button class="btn sm ghost" type="button" id="refreshAdminDataBtn">Frissítés</button>
      </div>
      <div class="list">${requestListHtml}</div>`
  });

  const bookingsAccordion = renderAccordion({
    id: 'booking-list',
    title: 'Kocsikhoz rendelt emberek',
    subtitle: 'Itt tudod a meglévő hozzárendeléseket módosítani.',
    defaultOpen: false,
    badge: currentMonthBookings.length + ' db',
    content: `
      <div class="month-switcher" style="margin-bottom:14px">
        <button class="btn icon ghost" id="prevMonthBtn" type="button" aria-label="Előző hónap">◀</button>
        <div class="month-label"><div class="month-name">${escapeHtml(formatMonth(ui.monthCursor))}</div><div class="month-sub">Admin havi nézet</div></div>
        <button class="btn icon ghost" id="nextMonthBtn" type="button" aria-label="Következő hónap"${canGoNext ? '' : ' disabled'}>▶</button>
      </div>
      <div class="list">${bookingListHtml}</div>`
  });

  const blockedDatesAccordion = renderAccordion({
    id: 'blocked-dates',
    title: 'Tiltott napok / ünnepnapok',
    subtitle: 'Ezeken a napokon egy autó sem foglalható.',
    defaultOpen: false,
    badge: currentMonthBlockedDates.length + ' nap',
    content: `
      <div class="danger-box"><strong>Figyelem:</strong> ha tiltott napot rögzítesz, az arra a napra eső meglévő foglalások is kikerülnek a rendszerből.</div>
      <form id="blockedDateForm" class="inline-fields" style="margin-top:14px">
        <div><label class="label">Új tiltott nap</label><input class="input" name="dateKey" type="date" min="${escapeHtml(minBack)}" value="${escapeHtml(todayKey() < minBack ? minBack : todayKey())}" required></div>
        <div class="soft" style="height:50px;display:flex;align-items:center">Aktuális hónap: <strong style="margin-left:6px">${escapeHtml(formatMonth(ui.monthCursor))}</strong></div>
        <button class="btn primary" type="submit">Tiltott nap felvétele</button>
      </form>
      ${blockedDatesHtml}`
  });

  const suggestionsAccordion = renderAccordion({
    id: 'suggestions',
    title: 'Javasolt egységesítések',
    subtitle: 'Figyelmeztetés, ha ugyanaz az ember egymást követő napokon több autóra van rakva.',
    defaultOpen: false,
    badge: assignmentSuggestions.length + ' db',
    content: suggestionHtml
  });

  const usersAccordion = renderAccordion({
    id: 'users-list',
    title: 'Felhasználók',
    subtitle: 'Felhasználók áttekintése és hozzáférési állapota.',
    defaultOpen: false,
    badge: state.users.filter(function (item) { return item.role !== 'admin'; }).length + ' fő',
    content: '<div class="list">' + userListHtml + '</div>'
  });

  const passwordToolsAccordion = renderAccordion({
    id: 'password-tools',
    title: 'Felhasználói jelszó módosítása',
    subtitle: 'Bármelyik futár jelszavát átírhatod új értékre.',
    defaultOpen: false,
    badge: 'Biztonság',
    content: `
      <form id="changePasswordForm" class="stack">
        <div><label class="label">Felhasználó</label><select class="select" name="userId" required><option value="">Válassz...</option>${state.users.filter(function (item) { return item.role !== 'admin'; }).map(function (item) { return '<option value="' + escapeHtml(item.id) + '"' + (ui.passwordUserId === item.id ? ' selected' : '') + '>' + escapeHtml(item.displayName || item.username) + ' (' + escapeHtml(item.username || 'n/a') + ')</option>'; }).join('')}</select></div>
        <div><label class="label">Új jelszó</label><input class="input" name="password" type="password" autocomplete="new-password" placeholder="Adj meg új jelszót" required></div>
        <div class="hint">A jelszó azonnal frissül. A felhasználó a következő belépésnél már az új jelszóval léphet be.</div>
        <div class="row-actions"><button class="btn primary" type="submit">Jelszó mentése</button></div>
      </form>`
  });

  const dataToolsAccordion = renderAccordion({
    id: 'data-tools',
    title: 'JSON export / import',
    subtitle: 'Teljes adatállapot mentése és visszatöltése az admin felületről.',
    defaultOpen: false,
    badge: 'Adatkezelés',
    content: `
      <div class="tool-grid">
        <div class="soft">Az export a felhasználókat, autókat, foglalásokat, kérelmeket és beállításokat egyetlen JSON fájlba menti.</div>
        <div class="tool-row">
          <button class="btn ghost" type="button" id="exportJsonBtn">JSON exportálása</button>
        </div>
        <div class="tool-row">
          <input class="file-hidden" id="importJsonFile" type="file" accept="application/json,.json" />
          <button class="btn ghost" type="button" id="pickImportJsonBtn">JSON kiválasztása</button>
          <button class="btn primary" type="button" id="importJsonBtn">JSON importálása</button>
        </div>
        <div class="file-status" id="importJsonStatus">${escapeHtml(ui.importFileName ? ('Kiválasztva: ' + ui.importFileName) : 'Még nincs kiválasztott JSON fájl.')}</div>
      </div>`
  });

  const carsAccordion = renderAccordion({
    id: 'cars-list',
    title: 'Autók',
    subtitle: 'Felvételi dátummal és rendszám-történettel.',
    defaultOpen: false,
    badge: state.cars.length + ' autó',
    content: '<div class="list">' + carListHtml + '</div>'
  });

  const dangerZoneAccordion = renderAccordion({
    id: 'danger-zone',
    title: 'Veszélyes műveletek',
    subtitle: 'Törlés előtt mindig ellenőrizd, hogy biztosan a megfelelő elemet választottad-e.',
    defaultOpen: false,
    badge: 'Figyelem',
    badgeWarn: true,
    content: `
      <div class="danger-box"><strong>Ezek a műveletek adatvesztéssel járnak.</strong> Felhasználó törlésekor a hozzá tartozó foglalások is törlődnek, tiltott nap felvételekor pedig a napi foglalások módosulhatnak.</div>
      <div class="subsection">
        <div class="section-title">Foglalások törlése</div>
        ${dangerBookingListHtml}
      </div>
      <div class="subsection">
        <div class="section-title">Felhasználók törlése</div>
        ${dangerUserListHtml}
      </div>
      <div class="subsection">
        <div class="section-title">Autók törlése</div>
        ${dangerCarListHtml}
      </div>`
  });

  const adminSection = ui.adminSection === 'home' || ui.adminSection === 'reports' || ui.adminSection === 'gps' || ui.adminSection === 'bookings' ? ui.adminSection : 'bookings';

  return (
    renderTopbar(user) +
    `<main class="shell admin-shell">
      ${renderHero(user, { adminPanel: true })}
      ${renderAdminSectionTabs(adminSection)}
      ${adminSection === 'home' ? renderAdminHomeSection(user) : ''}
      ${adminSection === 'bookings' ? `
      <div class="admin-section-wrap">
        <section class="section">${renderCourierReportPanel()}</section>
        <section class="section grid-admin-top">
          <form id="createUserForm" class="card panel">
            <div class="panel-title">Új felhasználó</div>
            <div class="panel-sub">Felhasználónév + jelszó létrehozása</div>
            <div class="stack" style="margin-top:14px">
              <div><label class="label">Megjelenített név</label><input class="input" name="displayName" placeholder="Példa: Kiss Péter" required></div>
              <div><label class="label">Felhasználónév</label><input class="input" name="username" placeholder="Példa: kiss.peter" required></div>
              <div><label class="label">Jelszó</label><input class="input" name="password" type="password" autocomplete="new-password" placeholder="Add meg a jelszót" required></div>
              <div class="hint">A jelszó mező most már rejtve jelenik meg, hogy ne maradjon látható a képernyőn.</div>
              <button class="btn primary" type="submit">Felhasználó létrehozása</button>
            </div>
          </form>
          <form id="createCarForm" class="card panel">
            <div class="panel-title">${carFormTitle}</div>
            <div class="panel-sub">${carFormSub}</div>
            <div class="stack" style="margin-top:14px">
              <div><label class="label">Autó neve</label><input class="input" name="name" placeholder="Példa: Fiat Dobló" value="${escapeHtml(editingCar ? editingCar.name : '')}" required></div>
              <div><label class="label">Rendszám</label><input class="input" name="plate" placeholder="Példa: ABC-123" value="${escapeHtml(editingCar ? editingCarCurrentPlate : '')}" required></div>
              <div><label class="label">Típus</label><input class="input" name="type" placeholder="Példa: Furgon" value="${escapeHtml(editingCar ? editingCar.type : '')}" required></div>
              <div><label class="label">Felvételi dátum</label><input class="input" name="availableFrom" type="date" value="${escapeHtml(editingCar ? carAvailableFrom(editingCar) : todayKey())}" required></div>
              <div><label class="label">Kijelölt emberek ehhez az autóhoz</label>${renderAllowedUsersChooser(editingCar)}</div>
              ${editingCar ? '<div><label class="label">Rendszám váltás dátuma</label><input class="input" name="plateEffectiveDate" type="date" min="' + escapeHtml(carAvailableFrom(editingCar)) + '" value="' + escapeHtml(todayKey()) + '"></div>' : ''}
              <div class="hint">${escapeHtml(plateHint)}</div>
              <div class="hint">Ha itt nem jelölsz ki senkit, az autót bárki foglalhatja. Ha kiválasztasz embereket, csak ők foglalhatnak rá a publikus nézetben és a kézi hozzárendelésnél is.</div>
              ${plateHistoryHtml}
              <div class="row-actions">
                <button class="btn primary" type="submit">${carFormButton}</button>
                ${editingCar ? '<button class="btn ghost" type="button" id="cancelCarEditBtn">Mégse</button>' : ''}
              </div>
            </div>
          </form>
        </section>
        <section class="section grid-2">
          <form id="manualBookingForm" class="card panel">
            <div class="toolbar">
              <div>
                <div class="panel-title">${editingBooking ? 'Hozzárendelés módosítása' : 'Kézi időszakos foglalás'}</div>
                <div class="panel-sub">${editingBooking ? 'Itt tudod módosítani, hogy melyik ember melyik kocsira és milyen időszakra legyen beosztva.' : 'Adminból már előre is rögzíthetsz autót későbbi hónapokra is.'}</div>
              </div>
              ${editingBooking ? '<span class="pill warn">Szerkesztés folyamatban</span>' : ''}
            </div>
            <div class="forms-4" style="margin-top:14px">
              <div><label class="label">Felhasználó</label><select class="select" name="userId" required><option value="">Válassz...</option>${userOptions}</select></div>
              <div><label class="label">Autó</label><select class="select" name="carId" required><option value="">Válassz...</option>${carOptions}</select></div>
              <div><label class="label">Kezdő dátum</label><input class="input" name="startDate" type="date" min="${escapeHtml(minBack)}" value="${escapeHtml(editingBooking ? editingBooking.startDate : (todayKey() < minBack ? minBack : todayKey()))}" required></div>
              <div><label class="label">Záró dátum</label><input class="input" name="endDate" type="date" min="${escapeHtml(minBack)}" value="${escapeHtml(editingBooking ? editingBooking.endDate : (todayKey() < minBack ? minBack : todayKey()))}" required></div>
            </div>
            <div class="hint">Visszamenőleges kézi rögzítés a hónap első napjától engedélyezett. Ha az időszakban tiltott nap vagy ütközés van, a rendszer jóváhagyás után csak a foglalható napokat menti, a többit kihagyja.</div>
            <div class="row-actions" style="margin-top:14px">
              <button class="btn success" type="submit">${editingBooking ? 'Módosítás mentése' : 'Foglalás rögzítése'}</button>
              ${editingBooking ? '<button class="btn ghost" type="button" id="cancelEditBtn">Mégse</button>' : ''}
            </div>
          </form>
          <div class="admin-stack">
            ${monthOpeningAccordion}
            ${nextMonthAccessAccordion}
            ${bulkDeleteRangePanel}
            ${requestsAccordion}
            ${passwordToolsAccordion}
            ${dataToolsAccordion}
          </div>
        </section>
        <section class="section grid-2">
          <section>
            ${bookingsAccordion}
          </section>
          <div class="admin-stack">
            ${blockedDatesAccordion}
            ${suggestionsAccordion}
            ${usersAccordion}
            ${carsAccordion}
            ${dangerZoneAccordion}
          </div>
        </section>
      </div>` : ''}
      ${adminSection === 'reports' ? `<section class="section">${renderCourierStatsPanel()}</section>` : ''}
      ${adminSection === 'gps' ? `<section class="section">${renderAdminGpsPanel()}</section>` : ''}
      <footer class="section footer-note">Műszak foglalási rendszer hamarosan.</footer>
    </main>
    ${renderAdminDayAssignmentModal()}
    ${renderAdminQuickBookingModal()}`
  );
}

      function bindGlobalActions() {
        const logoutBtn = document.getElementById('logoutBtn');
        if (logoutBtn) {
          logoutBtn.addEventListener('click', function () {
            logout();
          });
        }

        const prevMonthBtn = document.getElementById('prevMonthBtn');
        if (prevMonthBtn) {
          prevMonthBtn.addEventListener('click', function () {
            ui.monthCursor = shiftMonth(ui.monthCursor, -1);
            render();
          });
        }

        const nextMonthBtn = document.getElementById('nextMonthBtn');
        if (nextMonthBtn) {
          nextMonthBtn.addEventListener('click', function () {
            const nextMonth = shiftMonth(ui.monthCursor, 1);
            const user = currentUser();
            if (!(user && user.role === 'admin' && viewMode() === 'admin') && toMonthKey(nextMonth) > currentViewerOpenUntilMonthKey()) {
              showToast('A következő hónapot előbb adminból kell megnyitni.', 'error');
              return;
            }
            ui.monthCursor = nextMonth;
            render();
          });
        }

      }


      function bindAllowedUsersChooser() {
        const dropdown = document.querySelector('[data-allowed-users-dropdown]');
        if (!dropdown) return;
        const summary = dropdown.querySelector('[data-allowed-users-summary]');
        const checkboxes = Array.prototype.slice.call(dropdown.querySelectorAll('input[name="allowedUserIds"]'));

        function updateAllowedUsersSummary() {
          if (!summary) return;
          const selected = checkboxes.filter(function (item) { return item.checked; });
          if (!selected.length) {
            summary.textContent = 'Nincs szűkítés beállítva • bárki foglalhatja';
            return;
          }
          const names = selected.map(function (item) {
            const row = item.closest('.check-row');
            const title = row ? row.querySelector('.check-title') : null;
            return title ? title.textContent.trim() : 'Felhasználó';
          });
          summary.textContent = selected.length + ' kijelölt ember • ' + names.join(', ');
        }

        checkboxes.forEach(function (checkbox) {
          checkbox.addEventListener('change', updateAllowedUsersSummary);
        });
        updateAllowedUsersSummary();
      }

function bindLoginActions() {
  const form = document.getElementById('loginForm');
  if (!form) return;
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const data = new FormData(form);
    await withBusyFormSubmit(form, 'Belépés...', async function () {
      await login(String(data.get('username') || ''), String(data.get('password') || ''));
    });
  });
}


function bindPublicActions(readOnly) {

        bindGlobalActions();

        document.querySelectorAll('[data-open-public-section]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.publicSection = button.getAttribute('data-open-public-section') === 'booking' ? 'booking' : 'home';
            render();
          });
        });

        const pdfAssistantInput = document.querySelector('#pdfAssistantForm textarea[name="question"]');
        if (pdfAssistantInput) {
          autoResizePdfAssistantInput(pdfAssistantInput);
          pdfAssistantInput.addEventListener('input', function () {
            ui.userChatDraft = pdfAssistantInput.value;
            autoResizePdfAssistantInput(pdfAssistantInput);
          });
        }

        const pdfAssistantForm = document.getElementById('pdfAssistantForm');
        if (pdfAssistantForm) {
          pdfAssistantForm.addEventListener('submit', function (event) {
            event.preventDefault();
            const data = new FormData(pdfAssistantForm);
            submitPdfAssistantQuestion(String(data.get('question') || ''));
          });
        }


        const clearPdfAssistantChatBtn = document.getElementById('clearPdfAssistantChatBtn');
        if (clearPdfAssistantChatBtn) {
          clearPdfAssistantChatBtn.addEventListener('click', function () {
            resetPdfAssistantState();
            render();
          });
        }

        scrollPdfAssistantToBottom();

        const startRoundBtn = document.getElementById('startRoundBtn');
        if (startRoundBtn && !readOnly) {
          startRoundBtn.addEventListener('click', function () {
            var report = deliveryReportForUserDate(state.user.id, todayKey());
            var nextIndex = nextRoundIndex(report);
            if (nextIndex > 4) return;
            ui.userRoundDraft = { open: true, index: nextIndex };
            render();
          });
        }

        const cancelRoundEntryBtn = document.getElementById('cancelRoundEntryBtn');
        if (cancelRoundEntryBtn) {
          cancelRoundEntryBtn.addEventListener('click', function () {
            ui.userRoundDraft = { open: false, index: nextRoundIndex(deliveryReportForUserDate(state.user.id, todayKey())) };
            render();
          });
        }

        document.querySelectorAll('[data-edit-user-round]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.userRoundDraft = { open: true, index: Number(button.getAttribute('data-edit-user-round') || 1) || 1 };
            render();
          });
        });

        const reopenUserDayBtn = document.getElementById('reopenUserDayBtn');
        if (reopenUserDayBtn && !readOnly) {
          reopenUserDayBtn.addEventListener('click', async function () {
            var report = deliveryReportForUserDate(state.user.id, todayKey());
            var rounds = reportRoundsLimited(report);
            try {
              await submitAction('upsertOwnDeliveryReport', {
                dateKey: todayKey(),
                rounds: rounds,
                notes: String(report && report.notes || ''),
                isClosed: false,
                closedAt: ''
              });
              ui.userRoundDraft = { open: false, index: nextRoundIndex(deliveryReportForUserDate(state.user.id, todayKey())) };
            } catch (error) {
              showToast(error.message || 'A mai nap visszanyitása nem sikerült.', 'error');
            }
          });
        }

        const finishUserDayBtn = document.getElementById('finishUserDayBtn');
        if (finishUserDayBtn && !readOnly) {
          finishUserDayBtn.addEventListener('click', async function () {
            var report = deliveryReportForUserDate(state.user.id, todayKey());
            var rounds = reportRoundsLimited(report);
            if (!rounds.length) return;
            try {
              await submitAction('upsertOwnDeliveryReport', {
                dateKey: todayKey(),
                rounds: rounds,
                notes: String(report && report.notes || ''),
                isClosed: true,
                closedAt: new Date().toISOString()
              });
              ui.userRoundDraft = { open: false, index: nextRoundIndex(deliveryReportForUserDate(state.user.id, todayKey())) };
            } catch (error) {
              showToast(error.message || 'A mai nap lezárása nem sikerült.', 'error');
            }
          });
        }

        const userRoundEntryForm = document.getElementById('userRoundEntryForm');
        if (userRoundEntryForm && !readOnly) {
          userRoundEntryForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            var data = new FormData(userRoundEntryForm);
            var count = Math.round(Number(data.get('addressCount') || 0));
            if (!Number.isFinite(count) || count <= 0) {
              showToast('Adj meg legalább 1 címet.', 'error');
              return;
            }
            var report = deliveryReportForUserDate(state.user.id, todayKey());
            var rounds = reportRoundsLimited(report).filter(function (item) { return item.index !== ui.userRoundDraft.index; });
            rounds.push({ index: ui.userRoundDraft.index, addressCount: count });
            rounds = rounds.sort(function (a, b) { return a.index - b.index; }).slice(0, 4);
            try {
              await submitAction('upsertOwnDeliveryReport', {
                dateKey: todayKey(),
                rounds: rounds,
                notes: String(report && report.notes || ''),
                isClosed: Boolean(report && report.isClosed),
                closedAt: report && report.closedAt ? report.closedAt : ''
              }, { noToast: true });
              var latestReport = deliveryReportForUserDate(state.user.id, todayKey());
              var nextIdx = nextRoundIndex(latestReport);
              ui.userRoundDraft = { open: nextIdx <= 4 && !(latestReport && latestReport.isClosed), index: Math.min(nextIdx, 4) };
              render();
              showToast('A kör elmentve.', 'success');
            } catch (error) {
              showToast(error.message || 'A kör mentése nem sikerült.', 'error');
            }
          });
        }

        const carTypeSelect = document.getElementById('carTypeSelect');
        if (carTypeSelect) {
          carTypeSelect.addEventListener('change', function (event) {
            ui.search = event.target.value;
            render();
          });
        }

        document.querySelectorAll('[data-admin-delete-booking]').forEach(function (button) {
          button.addEventListener('click', function (event) {
            event.preventDefault();
            const bookingId = button.getAttribute('data-admin-delete-booking');
            const dateKey = button.getAttribute('data-admin-delete-date');
            const userLabel = button.getAttribute('data-admin-delete-user') || 'Ismeretlen';
            const carLabel = button.getAttribute('data-admin-delete-car') || 'Autó';
            deleteBookingDayAsAdmin(bookingId, dateKey, 'Biztosan törlöd ' + userLabel + ' foglalását a ' + carLabel + ' autón ' + formatDisplayDate(dateKey) + ' napra?');
          });
        });

        if (readOnly) {
          document.querySelectorAll('[data-admin-book-car]').forEach(function (button) {
            button.addEventListener('click', function () {
              openAdminQuickBooking(button.getAttribute('data-admin-book-car'), button.getAttribute('data-admin-book-date'));
            });
          });

          document.querySelectorAll('[data-close-admin-quick-booking]').forEach(function (button) {
            button.addEventListener('click', function () {
              closeAdminQuickBooking();
            });
          });

          document.querySelectorAll('[data-admin-quick-user]').forEach(function (button) {
            button.addEventListener('click', function () {
              setAdminQuickBookingUser(button.getAttribute('data-admin-quick-user'));
            });
          });

          const adminQuickBookingForm = document.getElementById('adminQuickBookingForm');
          if (adminQuickBookingForm) {
            const startInput = adminQuickBookingForm.querySelector('input[name="startDate"]');
            const endInput = adminQuickBookingForm.querySelector('input[name="endDate"]');
            if (startInput) {
              startInput.addEventListener('change', function () {
                updateAdminQuickBookingDates(startInput.value, endInput ? endInput.value : undefined);
              });
            }
            if (endInput) {
              endInput.addEventListener('change', function () {
                updateAdminQuickBookingDates(startInput ? startInput.value : undefined, endInput.value);
              });
            }
            adminQuickBookingForm.addEventListener('submit', async function (event) {
              event.preventDefault();
              await submitAdminQuickBooking(adminQuickBookingForm);
            });
          }
          return;
        }

        document.querySelectorAll('[data-book-car]').forEach(function (button) {
          button.addEventListener('click', function () {
            const carId = button.getAttribute('data-book-car');
            const dateKey = button.getAttribute('data-book-date');
            createPublicBooking(carId, dateKey);
          });
        });

        document.querySelectorAll('[data-request-cancel]').forEach(function (button) {
          button.addEventListener('click', function (event) {
            event.preventDefault();
            const bookingId = button.getAttribute('data-request-cancel');
            const dateKey = button.getAttribute('data-request-date');
            requestPublicCancellation(bookingId, dateKey);
          });
        });
      }

      function bindAdminActions() {
        bindGlobalActions();
        bindAccordionActions();
        bindAllowedUsersChooser();

        document.querySelectorAll('[data-admin-section]').forEach(function (button) {
          button.addEventListener('click', function () {
            var section = button.getAttribute('data-admin-section') || 'bookings';
            ui.adminView = 'admin';
            ui.adminSection = section === 'home' || section === 'gps' || section === 'reports' ? section : 'bookings';
            render();
          });
        });

        document.querySelectorAll('[data-admin-home]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.adminView = 'admin';
            ui.adminSection = 'home';
            render();
          });
        });

        document.querySelectorAll('[data-admin-book-car]').forEach(function (button) {
          button.addEventListener('click', function () {
            openAdminQuickBooking(button.getAttribute('data-admin-book-car'), button.getAttribute('data-admin-book-date'));
          });
        });

        document.querySelectorAll('[data-close-admin-quick-booking]').forEach(function (button) {
          button.addEventListener('click', function () {
            closeAdminQuickBooking();
          });
        });

        document.querySelectorAll('[data-admin-quick-user]').forEach(function (button) {
          button.addEventListener('click', function () {
            setAdminQuickBookingUser(button.getAttribute('data-admin-quick-user'));
          });
        });

        const adminQuickBookingForm = document.getElementById('adminQuickBookingForm');
        if (adminQuickBookingForm) {
          const startInput = adminQuickBookingForm.querySelector('input[name="startDate"]');
          const endInput = adminQuickBookingForm.querySelector('input[name="endDate"]');
          if (startInput) {
            startInput.addEventListener('change', function () {
              updateAdminQuickBookingDates(startInput.value, endInput ? endInput.value : undefined);
            });
          }
          if (endInput) {
            endInput.addEventListener('change', function () {
              updateAdminQuickBookingDates(startInput ? startInput.value : undefined, endInput.value);
            });
          }
          adminQuickBookingForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            await submitAdminQuickBooking(adminQuickBookingForm);
          });
        }

        document.querySelectorAll('[data-open-pending-requests]').forEach(function (button) {
          button.addEventListener('click', function () {
            if (!state.cancellationRequests.length) return;
            ui.adminView = 'admin';
            ui.adminSection = 'bookings';
            ui.accordion['cancel-requests'] = true;
            render();
            if (typeof requestAnimationFrame === 'function') {
              requestAnimationFrame(function () {
                var target = document.querySelector('[data-accordion="cancel-requests"]') || document.getElementById('refreshAdminDataBtn');
                if (target && typeof target.scrollIntoView === 'function') {
                  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              });
            }
          });
        });

        document.querySelectorAll('[data-admin-assign-user-day]').forEach(function (button) {
          button.addEventListener('click', function () {
            openAdminDayAssignment(button.getAttribute('data-admin-assign-user-day'), button.getAttribute('data-admin-assign-date'));
          });
        });

        document.querySelectorAll('[data-admin-day-car]').forEach(function (button) {
          button.addEventListener('click', function () {
            setAdminDayAssignmentCar(button.getAttribute('data-admin-day-car'));
          });
        });

        document.querySelectorAll('[data-close-admin-day-assignment]').forEach(function (button) {
          button.addEventListener('click', function () {
            closeAdminDayAssignment();
          });
        });

        const adminDayAssignmentForm = document.getElementById('adminDayAssignmentForm');
        if (adminDayAssignmentForm) {
          adminDayAssignmentForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            await submitAdminDayAssignment(adminDayAssignmentForm);
          });
        }

        document.querySelectorAll('[data-overview-courier-toggle]').forEach(function (checkbox) {
          checkbox.addEventListener('change', function () {
            var userId = checkbox.getAttribute('data-overview-courier-toggle') || '';
            var selected = Array.isArray(ui.overviewCourierIds) ? ui.overviewCourierIds.slice() : [];
            if (checkbox.checked) {
              if (selected.indexOf(userId) === -1) selected.push(userId);
            } else {
              selected = selected.filter(function (item) { return item !== userId; });
            }
            ui.overviewCourierIds = selected;
            render();
          });
        });

        const courierReportUserSelect = document.getElementById('courierReportUserSelect');
        if (courierReportUserSelect) {
          courierReportUserSelect.addEventListener('change', function () {
            ui.courierReportUserId = courierReportUserSelect.value || '';
            ui.courierMetricDateKey = defaultCourierMetricDate(ui.courierReportUserId, ui.courierMonthCursor || startOfMonth(new Date()));
            render();
          });
        }

        const courierPrevMonthBtn = document.getElementById('courierPrevMonthBtn');
        if (courierPrevMonthBtn) {
          courierPrevMonthBtn.addEventListener('click', function () {
            ui.courierMonthCursor = shiftMonth(ui.courierMonthCursor || startOfMonth(new Date()), -1);
            render();
          });
        }

        const courierNextMonthBtn = document.getElementById('courierNextMonthBtn');
        if (courierNextMonthBtn) {
          courierNextMonthBtn.addEventListener('click', function () {
            ui.courierMonthCursor = shiftMonth(ui.courierMonthCursor || startOfMonth(new Date()), 1);
            render();
          });
        }

        const courierMetricDateInput = document.getElementById('courierMetricDateInput');
        if (courierMetricDateInput) {
          courierMetricDateInput.addEventListener('change', function () {
            ui.courierMetricDateKey = courierMetricDateInput.value || todayKey();
            ui.courierReportView = 'day';
            render();
          });
        }

        document.querySelectorAll('[data-load-courier-report-date]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.courierMetricDateKey = button.getAttribute('data-load-courier-report-date') || todayKey();
            ui.courierReportView = 'day';
            ui.accordion['daily-report-editor'] = true;
            render();
          });
        });

        document.querySelectorAll('[data-courier-report-view]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.courierReportView = button.getAttribute('data-courier-report-view') === 'day' ? 'day' : 'month';
            render();
          });
        });

        const courierMetricForm = document.getElementById('courierMetricForm');
        if (courierMetricForm) {
          courierMetricForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            const courier = selectedCourierUser();
            const data = new FormData(courierMetricForm);
            await withBusyFormSubmit(courierMetricForm, 'Mentés...', async function () {
              try {
                ui.courierMetricDateKey = String(data.get('dateKey') || todayKey());
                await submitAction('upsertDeliveryReport', {
                  userId: courier.id,
                  dateKey: String(data.get('dateKey') || ''),
                  addressCount: String(data.get('addressCount') || '0'),
                  deliveredCount: String(data.get('deliveredCount') || '0'),
                  kmManual: String(data.get('kmManual') || ''),
                  notes: String(data.get('notes') || '').trim()
                });
              } catch (error) {
                showToast(error.message || 'A napi riport mentése nem sikerült.', 'error');
              }
            });
          });
        }

        const deleteDeliveryReportBtn = document.getElementById('deleteDeliveryReportBtn');
        if (deleteDeliveryReportBtn) {
          deleteDeliveryReportBtn.addEventListener('click', async function () {
            if (!confirm('Biztosan törlöd ezt a napi riportot?')) return;
            try {
              await submitAction('deleteDeliveryReport', { reportId: deleteDeliveryReportBtn.getAttribute('data-report-id') || '' });
            } catch (error) {
              showToast(error.message || 'A napi riport törlése nem sikerült.', 'error');
            }
          });
        }

        const unlockNextMonthBtn = document.getElementById('unlockNextMonthBtn');
        if (unlockNextMonthBtn) {
          unlockNextMonthBtn.addEventListener('click', function () {
            openNextMonth();
          });
        }

        const closeOpenedMonthBtn = document.getElementById('closeOpenedMonthBtn');
        if (closeOpenedMonthBtn) {
          closeOpenedMonthBtn.addEventListener('click', function () {
            closeLastOpenedMonth();
          });
        }

        const refreshAdminDataBtn = document.getElementById('refreshAdminDataBtn');
        if (refreshAdminDataBtn) {
          refreshAdminDataBtn.addEventListener('click', function () {
            refreshAdminData();
          });
        }

        const refreshGpsReportsBtn = document.getElementById('refreshGpsReportsBtn');
        if (refreshGpsReportsBtn) {
          refreshGpsReportsBtn.addEventListener('click', function () {
            refreshAdminData();
          });
        }

        const gpsRouteDateInput = document.getElementById('gpsRouteDateInput');
        if (gpsRouteDateInput) {
          gpsRouteDateInput.addEventListener('change', function () {
            if (!ui.gpsFilters || typeof ui.gpsFilters !== 'object') {
              ui.gpsFilters = { dateKey: todayKey(), userIds: [], initialized: true };
            }
            ui.gpsFilters.dateKey = gpsRouteDateInput.value || todayKey();
            render();
          });
        }

        document.querySelectorAll('[data-gps-user-toggle]').forEach(function (button) {
          button.addEventListener('click', function () {
            var userId = button.getAttribute('data-gps-user-toggle') || '';
            if (!ui.gpsFilters || typeof ui.gpsFilters !== 'object') {
              ui.gpsFilters = { dateKey: todayKey(), userIds: [], initialized: true };
            }
            var selected = Array.isArray(ui.gpsFilters.userIds) ? ui.gpsFilters.userIds.slice() : [];
            if (selected.indexOf(userId) === -1) {
              selected.push(userId);
            } else {
              selected = selected.filter(function (item) { return item !== userId; });
            }
            ui.gpsFilters.userIds = selected;
            ui.gpsFilters.initialized = true;
            render();
          });
        });

        document.querySelectorAll('[data-gps-select-all]').forEach(function (button) {
          button.addEventListener('click', function () {
            var dateKey = gpsSelectedDateKey();
            ui.gpsFilters.userIds = gpsSelectableUsers(dateKey).map(function (item) { return item.user.id; });
            ui.gpsFilters.initialized = true;
            render();
          });
        });

        document.querySelectorAll('[data-gps-clear-selection]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.gpsFilters.userIds = [];
            ui.gpsFilters.initialized = true;
            render();
          });
        });

        const clearGpsReportsBtn = document.getElementById('clearGpsReportsBtn');
        if (clearGpsReportsBtn) {
          clearGpsReportsBtn.addEventListener('click', async function () {
            if (!confirm('Biztosan törlöd az összes GPS előzményt?')) return;
            try {
              await submitAction('clearGpsReports', {});
            } catch (error) {
              showToast(error.message || 'A GPS előzmények törlése nem sikerült.', 'error');
            }
          });
        }

        const createUserForm = document.getElementById('createUserForm');
        if (createUserForm) {
          createUserForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            const data = new FormData(createUserForm);
            await withBusyFormSubmit(createUserForm, 'Mentés...', async function () {
              try {
                await submitAction('createUser', {
                  displayName: String(data.get('displayName') || '').trim(),
                  username: String(data.get('username') || '').trim(),
                  password: String(data.get('password') || '').trim()
                });
              } catch (error) {
                showToast(error.message || 'A felhasználó létrehozása nem sikerült.', 'error');
              }
            });
          });
        }

        const changePasswordForm = document.getElementById('changePasswordForm');
        if (changePasswordForm) {
          changePasswordForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            const data = new FormData(changePasswordForm);
            await withBusyFormSubmit(changePasswordForm, 'Mentés...', async function () {
              try {
                const selectedUserId = String(data.get('userId') || '').trim();
                ui.passwordUserId = selectedUserId;
                await submitAction('changeUserPassword', {
                  userId: selectedUserId,
                  password: String(data.get('password') || '').trim()
                });
              } catch (error) {
                showToast(error.message || 'A jelszó módosítása nem sikerült.', 'error');
              }
            });
          });
        }

        const exportJsonBtn = document.getElementById('exportJsonBtn');
        if (exportJsonBtn) {
          exportJsonBtn.addEventListener('click', function () {
            exportAdminJson();
          });
        }

        const importJsonFile = document.getElementById('importJsonFile');
        const importJsonStatus = document.getElementById('importJsonStatus');
        if (importJsonFile) {
          importJsonFile.addEventListener('change', function () {
            const file = importJsonFile.files && importJsonFile.files[0] ? importJsonFile.files[0] : null;
            ui.importFileName = file ? (file.name || '') : '';
            if (importJsonStatus) {
              importJsonStatus.textContent = ui.importFileName ? ('Kiválasztva: ' + ui.importFileName) : 'Még nincs kiválasztott JSON fájl.';
            }
          });
        }

        const pickImportJsonBtn = document.getElementById('pickImportJsonBtn');
        if (pickImportJsonBtn && importJsonFile) {
          pickImportJsonBtn.addEventListener('click', function () {
            importJsonFile.click();
          });
        }

        const importJsonBtn = document.getElementById('importJsonBtn');
        if (importJsonBtn && importJsonFile) {
          importJsonBtn.addEventListener('click', function () {
            const file = importJsonFile.files && importJsonFile.files[0] ? importJsonFile.files[0] : null;
            importAdminJson(file);
          });
        }

        const createCarForm = document.getElementById('createCarForm');
        if (createCarForm) {
          createCarForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            const data = new FormData(createCarForm);
            const payload = {
              name: String(data.get('name') || '').trim(),
              plate: String(data.get('plate') || '').trim().toUpperCase(),
              type: String(data.get('type') || '').trim(),
              availableFrom: String(data.get('availableFrom') || '').trim(),
              plateEffectiveDate: String(data.get('plateEffectiveDate') || '').trim(),
              allowedUserIds: data.getAll('allowedUserIds').map(function (item) { return String(item || ''); })
            };
            await withBusyFormSubmit(createCarForm, 'Mentés...', async function () {
              try {
                if (ui.editCarId) {
                  await submitAction('updateCar', Object.assign({ carId: ui.editCarId }, payload), { resetCarEdit: true });
                } else {
                  await submitAction('createCar', payload, { resetCarEdit: true });
                }
              } catch (error) {
                showToast(error.message || 'Az autó mentése nem sikerült.', 'error');
              }
            });
          });
        }

        const cancelCarEditBtn = document.getElementById('cancelCarEditBtn');
        if (cancelCarEditBtn) {
          cancelCarEditBtn.addEventListener('click', function () {
            ui.editCarId = null;
            render();
          });
        }

        const manualBookingForm = document.getElementById('manualBookingForm');
        if (manualBookingForm) {
          manualBookingForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            const data = new FormData(manualBookingForm);
            const payload = {
              userId: String(data.get('userId') || ''),
              carId: String(data.get('carId') || ''),
              startDate: String(data.get('startDate') || ''),
              endDate: String(data.get('endDate') || '')
            };

            const preview = buildManualAssignmentPreview(payload, ui.editBookingId, { adminOverrideRestrictions: true });
            if (preview && preview.fatalMessage) {
              showToast(preview.fatalMessage, 'error');
              return;
            }
            if (preview && preview.allowPartial && !confirm(preview.confirmMessage || 'Biztosan mented a részleges foglalást?')) {
              return;
            }

            await withBusyFormSubmit(manualBookingForm, 'Mentés...', async function () {
              try {
                if (ui.editBookingId) {
                  await submitAction('updateBooking', {
                    bookingId: ui.editBookingId,
                    payload: payload,
                    allowPartial: Boolean(preview && preview.allowPartial)
                  }, { resetEdit: true });
                } else {
                  await submitAction('createBooking', {
                    payload: payload,
                    allowPartial: Boolean(preview && preview.allowPartial)
                  }, { resetEdit: true });
                }
              } catch (error) {
                showToast(error.message || 'A mentés nem sikerült.', 'error');
              }
            });
          });
        }

        const cancelEditBtn = document.getElementById('cancelEditBtn');
        if (cancelEditBtn) {
          cancelEditBtn.addEventListener('click', function () {
            ui.editBookingId = null;
            render();
          });
        }

        document.querySelectorAll('[data-edit-booking]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.editBookingId = button.getAttribute('data-edit-booking');
            render();
            scrollToForm('manualBookingForm', 'select[name="userId"]');
            showToast('A foglalás betöltve. Fent tudod módosítani az adatokat.', 'success');
          });
        });

        document.querySelectorAll('[data-delete-booking]').forEach(function (button) {
          button.addEventListener('click', function () {
            deleteBooking(button.getAttribute('data-delete-booking'));
          });
        });

        document.querySelectorAll('[data-approve-cancel]').forEach(function (button) {
          button.addEventListener('click', function () {
            approveCancellationRequest(button.getAttribute('data-approve-cancel'));
          });
        });

        document.querySelectorAll('[data-reject-cancel]').forEach(function (button) {
          button.addEventListener('click', function () {
            const requestId = button.getAttribute('data-reject-cancel');
            const input = document.querySelector('[data-reject-reason-for="' + requestId + '"]');
            const reason = input ? input.value : '';
            rejectCancellationRequest(requestId, reason);
          });
        });

        document.querySelectorAll('[data-delete-user]').forEach(function (button) {
          button.addEventListener('click', function () {
            removeUser(button.getAttribute('data-delete-user'));
          });
        });

        document.querySelectorAll('[data-select-password-user]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.passwordUserId = button.getAttribute('data-select-password-user') || '';
            ui.accordion['password-tools'] = true;
            render();
            scrollToForm('changePasswordForm', 'input[name="password"]');
            showToast('A felhasználó betöltve. Add meg az új jelszót.', 'success');
          });
        });

        document.querySelectorAll('[data-edit-car]').forEach(function (button) {
          button.addEventListener('click', function () {
            ui.editCarId = button.getAttribute('data-edit-car');
            render();
            scrollToForm('createCarForm', 'input[name="plate"]');
            showToast('Az autó betöltve. Fent tudod módosítani a rendszámot és a többi adatot.', 'success');
          });
        });

        document.querySelectorAll('[data-delete-car]').forEach(function (button) {
          button.addEventListener('click', function () {
            removeCar(button.getAttribute('data-delete-car'));
          });
        });

        document.querySelectorAll('[data-remove-blocked-date]').forEach(function (button) {
          button.addEventListener('click', async function () {
            const dateKey = button.getAttribute('data-remove-blocked-date');
            if (!confirm('Biztosan törlöd ezt a tiltott napot?')) return;
            try {
              await submitAction('removeBlockedDate', { dateKey: dateKey });
            } catch (error) {
              showToast(error.message || 'A tiltott nap törlése nem sikerült.', 'error');
            }
          });
        });
      }

      function render() {
        const app = document.getElementById('app');
        if (!app) return;

        const user = currentUser();
        const mode = viewMode();

        if (mode === 'loading') {
          app.innerHTML = renderLoading();
          return;
        }

        if (mode === 'login' || !user) {
          app.innerHTML = renderLogin();
          bindLoginActions();
          postRenderEnhancements();
          return;
        }

        if (user.role === 'admin' && mode === 'admin') {
          app.innerHTML = renderAdminApp(user);
          bindAdminActions();
          postRenderEnhancements();
          return;
        }

        const adminPreview = user.role === 'admin' && mode === 'public';
        app.innerHTML = renderPublicApp(user, adminPreview);
        bindPublicActions(adminPreview);
        postRenderEnhancements();
      }

      document.addEventListener('visibilitychange', function () {
        if (!document.hidden && state.token && viewMode() === 'admin') {
          hydrate(true);
        }
      });

      bootstrap();
    })();
  