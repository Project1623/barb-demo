import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOKING_TIME_SLOTS,
  countDigits,
  getTodayIsoDate,
  mapCardToDefaultServiceId,
  validateBookingStep1,
  validateBookingStep2,
} from './booking';

test('getTodayIsoDate formats local date as YYYY-MM-DD', () => {
  const sample = new Date(2026, 10, 5, 14, 30, 0);
  assert.equal(getTodayIsoDate(sample), '2026-11-05');
});

test('BOOKING_TIME_SLOTS provides 6 to 8 time options', () => {
  assert.ok(BOOKING_TIME_SLOTS.length >= 6 && BOOKING_TIME_SLOTS.length <= 8);
});

test('mapCardToDefaultServiceId maps s2 cards to corresponding services', () => {
  assert.equal(mapCardToDefaultServiceId('forge-hall'), 'haircut');
  assert.equal(mapCardToDefaultServiceId('workshop'), 'royal-shave');
  assert.equal(mapCardToDefaultServiceId('anvil'), 'haircut-beard');
  assert.equal(mapCardToDefaultServiceId(undefined), 'haircut');
});

test('validateBookingStep1 requires a service selection', () => {
  assert.equal(validateBookingStep1({ serviceId: '' }).valid, false);
  assert.equal(validateBookingStep1({ serviceId: 'haircut' }).valid, true);
});

test('countDigits strips formatting characters', () => {
  assert.equal(countDigits('+380 (67) 214-08-19'), 12);
  assert.equal(countDigits('067 123 45'), 8);
});

test('validateBookingStep2 enforces all required fields and minimum thresholds', () => {
  const invalid = validateBookingStep2(
    {
      serviceId: '',
      barberId: 'any',
      date: '2026-11-01',
      time: '',
      name: ' А ',
      phone: '12345678',
      consent: false,
    },
    '2026-11-27'
  );

  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.serviceId);
  assert.ok(invalid.errors.date);
  assert.ok(invalid.errors.time);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.phone);
  assert.ok(invalid.errors.consent);

  const valid = validateBookingStep2(
    {
      serviceId: 'haircut',
      barberId: 'koval',
      date: '2026-11-27',
      time: '16:00',
      name: 'Максим',
      phone: '067 214 08 19',
      consent: true,
    },
    '2026-11-27'
  );

  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});
