export interface BookingFormValues {
  serviceId: string;
  barberId: string;
  date: string;
  time: string;
  name: string;
  phone: string;
  consent: boolean;
}

export type BookingErrors = Partial<Record<keyof BookingFormValues, string>>;

export interface BookingTimeSlot {
  value: string;
  label: string;
}

export const BOOKING_TIME_SLOTS: readonly BookingTimeSlot[] = [
  '10:00', '11:30', '13:00', '14:30', '16:00', '17:30', '19:00', '20:00',
].map((t) => ({ value: t, label: t }));

export function getTodayIsoDate(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export const countDigits = (value: string) => value.replace(/\D/g, '').length;

const CARD_TO_SERVICE: Record<string, string> = {
  'forge-hall': 'haircut',
  workshop: 'royal-shave',
  anvil: 'haircut-beard',
};

export const mapCardToDefaultServiceId = (cardId?: string) =>
  (cardId && CARD_TO_SERVICE[cardId]) || 'haircut';

export function validateBookingStep1(values: Pick<BookingFormValues, 'serviceId'>) {
  const errors: BookingErrors = {};
  if (!values.serviceId.trim()) errors.serviceId = 'Оберіть послугу для запису';
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateBookingStep2(values: BookingFormValues, todayIso = getTodayIsoDate()) {
  const errors: BookingErrors = {};
  if (!values.serviceId.trim()) errors.serviceId = 'Оберіть послугу для запису';
  if (!values.date.trim()) errors.date = 'Оберіть дату візиту';
  else if (values.date < todayIso) errors.date = 'Дата не може бути в минулому';
  if (!values.time.trim()) errors.time = 'Оберіть зручний час';
  if (values.name.trim().length < 2) errors.name = 'Введіть ім’я (мінімум 2 символи)';
  if (countDigits(values.phone) < 9) errors.phone = 'Введіть телефон (мінімум 9 цифр)';
  if (!values.consent) errors.consent = 'Потрібна згода на обробку даних';
  return { valid: Object.keys(errors).length === 0, errors };
}
