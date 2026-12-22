import nodemailer from 'nodemailer';
import {
  classifyFailure,
  DeliveryError,
  findPrivateMailHost,
  generateMessageId,
  normalizeMessageId,
  watchHandover,
  type MailboxCredentials,
} from '@overb2b/core';

export async function testSmtpCredentials(credentials: MailboxCredentials): Promise<{
  ok: boolean;
  error?: string;
}> {
  const transporter = nodemailer.createTransport({
    host: credentials.smtpHost,
    port: credentials.smtpPort,
    secure: credentials.smtpSecure,
    auth:
      credentials.username && credentials.password
        ? { user: credentials.username, pass: credentials.password }
        : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  try {
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    transporter.close();
  }
}

export async function sendUniboxReplyEmail(input: {
  messageId?: string;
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

  const refused = await findPrivateMailHost(input.credentials.smtpHost);
  if (refused !== null) throw new DeliveryError('Servidor de e-mail inválido: ' + refused, 'connection');
  const { state, options } = watchHandover();
  const transporter = nodemailer.createTransport({
    ...options,
    host: input.credentials.smtpHost,
    port: input.credentials.smtpPort,
    secure: input.credentials.smtpSecure,
    auth:
      input.credentials.username && input.credentials.password
        ? { user: input.credentials.username, pass: input.credentials.password }
        : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });

  try {
    const info = await transporter.sendMail({
      from: { name: input.fromName || '', address: input.fromEmail },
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
  } catch (error) {
    throw new DeliveryError(
      error instanceof Error ? error.message : String(error),
      classifyFailure(error, state.handedOver),
    );
  } finally {
    transporter.close();
  }
}
