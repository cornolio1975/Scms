import type { AttendanceStatus } from '@/types';

export const clubOperationUuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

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
