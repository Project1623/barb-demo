export interface BookingFormValues {
  serviceId: string;
  barberId: string;
  date: string;
  time: string;
  name: string;
  phone: string;
  consent: boolean;
}

export interface BookingErrors {
  serviceId?: string;
  barberId?: string;
  date?: string;
  time?: string;
  name?: string;
  phone?: string;
  consent?: string;
}

export interface BookingTimeSlot {
  value: string;
  label: string;
}

export const BOOKING_TIME_SLOTS: readonly BookingTimeSlot[] = [
  { value: '10:00', label: '10:00' },
  { value: '11:30', label: '11:30' },
  { value: '13:00', label: '13:00' },
  { value: '14:30', label: '14:30' },
  { value: '16:00', label: '16:00' },
  { value: '17:30', label: '17:30' },
  { value: '19:00', label: '19:00' },
  { value: '20:00', label: '20:00' },
] as const;

export function getTodayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function countDigits(value: string): number {
  const digits = value.replace(/\D/g, '');
  return digits.length;
}

export function mapCardToDefaultServiceId(cardId?: string): string {
  switch (cardId) {
    case 'forge-hall':
      return 'haircut';
    case 'workshop':
      return 'royal-shave';
    case 'anvil':
      return 'haircut-beard';
    default:
      return 'haircut';
  }
}

export function validateBookingStep1(values: Pick<BookingFormValues, 'serviceId'>): {
  valid: boolean;
  errors: BookingErrors;
} {
  const errors: BookingErrors = {};
  if (!values.serviceId.trim()) {
    errors.serviceId = 'Оберіть послугу для запису';
  }
  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateBookingStep2(
  values: BookingFormValues,
  todayIso: string = getTodayIsoDate()
): {
  valid: boolean;
  errors: BookingErrors;
} {
  const errors: BookingErrors = {};

  if (!values.serviceId.trim()) {
    errors.serviceId = 'Оберіть послугу для запису';
  }

  if (!values.date.trim()) {
    errors.date = 'Оберіть дату візиту';
  } else if (values.date < todayIso) {
    errors.date = 'Дата не може бути в минулому';
  }

  if (!values.time.trim()) {
    errors.time = 'Оберіть зручний час';
  }

  if (values.name.trim().length < 2) {
    errors.name = 'Введіть ім’я (мінімум 2 символи)';
  }

  if (countDigits(values.phone) < 9) {
    errors.phone = 'Введіть телефон (мінімум 9 цифр)';
  }

  if (!values.consent) {
    errors.consent = 'Потрібна згода на обробку даних';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
