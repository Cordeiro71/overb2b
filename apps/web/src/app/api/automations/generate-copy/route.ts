import { z } from 'zod';
import { generateColdEmailCopy } from '@overb2b/core';
import { handleApiError, requireSession, resolveAiCallContext } from '@/lib/auth';

const generateSchema = z.object({
  offer: z.string().trim().min(3, 'Descreva brevemente sua oferta').max(2000, 'Resuma a oferta.'),
  targetAudience: z.string().max(500, 'Resuma o público.').optional(),
  stepKind: z.enum(['opening', 'followup', 'breakup']).default('opening'),
  tone: z.enum(['consultivo', 'direto', 'executivo']).default('direto'),
  clientId: z
    .string()
    .regex(/^[1-9]\d{0,17}$/)
    .optional()
    .nullable(),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = generateSchema.parse(await req.json());
    const aiContext = await resolveAiCallContext(session, body.clientId);

    const copy = await generateColdEmailCopy({
      offer: body.offer,
      targetAudience: body.targetAudience,
      stepKind: body.stepKind,
      tone: body.tone,
      context: aiContext,
    });

    if (copy.blocked) {
      return Response.json(
        { error: copy.blockReason || 'Créditos de IA insuficientes no OverRoi ID.' },
        { status: 402 },
      );
    }

    return Response.json({ subject: copy.subject, bodyText: copy.bodyText });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return Response.json({ error: err.errors[0]?.message || 'Parâmetros inválidos' }, { status: 400 });
    }
    return handleApiError(err);
  }
}
