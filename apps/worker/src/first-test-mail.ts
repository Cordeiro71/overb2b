import type { ParsedMail } from 'mailparser';

// A reply may keep the subject and headers of a test. Only its original Message-ID
// belongs outside conversations, lead automation and history imports.
export function isFirstTest(mail: ParsedMail): boolean {
  if (mail.inReplyTo || mail.headers.get('x-overb2b-first-test') !== '1') return false;
  const id =
    /^<overb2b-first\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}@([^@<>\s]+)>$/i.exec(
      mail.messageId ?? '',
    );
  return !!id && mail.from?.value[0]?.address?.split('@')[1]?.toLowerCase() === id[1].toLowerCase();
}
