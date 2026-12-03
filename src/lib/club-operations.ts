import type { AttendanceStatus } from '@/types';

export const attendanceStatuses: AttendanceStatus[] = ['Present', 'Absent', 'Late', 'Excused'];
export const paymentMethods = ['Cash', 'DuitNow QR', 'Bank Transfer', 'FPX', 'Credit Card'] as const;

export type PaymentMethod = typeof paymentMethods[number];

export interface Collection {
  id: string;
  document_no: number;
  member_id: string;
  member_name: string;
  description: string;
  amount_sen: number;
  method: PaymentMethod;
  reference: string | null;
  collected_at: string;
}

export function malaysiaDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());
}

export function whatsappNumber(value: string) {
  const clean = value.trim().replace(/[\s().-]/g, '');
  if (!/^\+?\d+$/.test(clean)) return '';
  const international = clean.replace(/^\+|^00/, '');
  const digits = international.replace(/^0/, '60');
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
}

export const money = (sen: number) => new Intl.NumberFormat('en-MY', {
  style: 'currency', currency: 'MYR',
}).format(sen / 100);

export const collectionDate = (date: string) => new Intl.DateTimeFormat('en-MY', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur',
}).format(new Date(date));

export const invoiceNumber = (collection: Collection) =>
  `INV-${String(collection.document_no).padStart(6, '0')}`;

export const clubOperationUuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export const attendancePeriods = ['Daily', 'Weekly', 'Monthly', 'Yearly'] as const;
export type AttendancePeriod = typeof attendancePeriods[number];

export function attendanceDateRange(period: AttendancePeriod, selectedDate: string) {
  if (!attendancePeriods.includes(period) || !/^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ||
      selectedDate < '0001-01-01' || selectedDate > malaysiaDate()) return null;
  const date = new Date(`${selectedDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== selectedDate) return null;

  const start = new Date(date);
  const end = new Date(date);
  if (period === 'Weekly') {
    const daysSinceMonday = (date.getUTCDay() + 6) % 7;
    start.setUTCDate(date.getUTCDate() - daysSinceMonday);
    end.setUTCDate(date.getUTCDate() + 6 - daysSinceMonday);
  } else if (period === 'Monthly') {
    start.setUTCDate(1);
    end.setUTCMonth(date.getUTCMonth() + 1, 0);
  } else if (period === 'Yearly') {
    start.setUTCMonth(0, 1);
    end.setUTCMonth(11, 31);
  }
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

export type AttendanceTimestamps = { checkedInAt: string | null; checkedOutAt: string | null };

export const attendanceTime = (timestamp: string) => new Intl.DateTimeFormat('en-MY', {
  timeStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur',
}).format(new Date(timestamp));
