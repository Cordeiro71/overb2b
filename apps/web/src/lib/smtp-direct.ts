import nodemailer from 'nodemailer';
import {
  generateMessageId,
  normalizeMessageId,
  type MailboxCredentials,
} from '@overb2b/core';

export async function testSmtpCredentials(credentials: MailboxCredentials): Promise<{
  ok: boolean;
  error?: string;
}> {
  const options = {
    host: credentials.smtpHost,
    port: credentials.smtpPort,
    secure: credentials.smtpSecure,
    // Sem forceAuth, verify() também aceita uma conexão que não anunciou autenticação.
    forceAuth: true,
    requireTLS: !credentials.smtpSecure,
    auth: { user: credentials.username, pass: credentials.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  };

  try {
    const transporter = nodemailer.createTransport(options);
    try {
      await transporter.verify();
      return { ok: true };
    } finally {
      transporter.close();
    }
  } catch (err) {
    // O provedor pode repetir dados de acesso no texto da recusa.
    return { ok: false, error: (err as {code?: string} | null)?.code === 'EAUTH'
      ? 'O provedor recusou o acesso de envio. Confira o usuário e a senha de app.'
      : 'Não conseguimos confirmar o envio. Confira o servidor e a porta e tente de novo.' };
  }
}

export async function sendUniboxReplyEmail(input: {
  messageId?:string;
  fromEmail: string;
  fromName: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  credentials: MailboxCredentials;
  inReplyTo?: string;
  references?: string[];
}): Promise<{ messageId: string; simulated: boolean }> {
  const messageId = input.messageId || generateMessageId(input.fromEmail);
  if (String(process.env.DRY_RUN_MODE || '').toLowerCase() === 'true') {
    return { messageId, simulated: true };
  }

  const transporter = nodemailer.createTransport({
    host: input.credentials.smtpHost,
    port: input.credentials.smtpPort,
    secure: input.credentials.smtpSecure,
    auth:
      input.credentials.username && input.credentials.password
        ? { user: input.credentials.username, pass: input.credentials.password }
        : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
  });

  try {
    const info = await transporter.sendMail({
      from: input.fromName
        ? `"${input.fromName.replace(/"/g, '')}" <${input.fromEmail}>`
        : input.fromEmail,
      to: input.toEmail,
      subject: input.subject,
      text: input.bodyText,
      messageId,
      inReplyTo: input.inReplyTo,
      references: input.references?.length ? input.references : undefined,
    });
    return {
      messageId: normalizeMessageId(info.messageId) || messageId,
      simulated: false,
    };
  } finally {
    transporter.close();
  }
}
