import { z } from 'zod';
import { HttpError } from './auth';

export const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Informe os horários como 08:30.');
export const timezone = z
  .string()
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Fuso horário inválido.');
export const sendDays = z.array(z.number().int().min(1).max(7)).min(1, 'Escolha pelo menos um dia de envio.');

/** A window that ends before it starts never opens, and nothing would ever be sent. */
export function assertSchedule(s: { start: string; end: string; min: number; max: number }) {
  if (s.start >= s.end || s.min > s.max) throw new HttpError('Confira os intervalos e a janela de envio.');
}
