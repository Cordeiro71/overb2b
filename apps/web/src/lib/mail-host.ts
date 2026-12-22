import { findPrivateMailHost } from '@overb2b/core';
import { HttpError } from './auth';

export async function assertPublicMailHost(...hosts: string[]) {
  const refused = await findPrivateMailHost(...hosts);
  if (refused !== null)
    throw new HttpError('Servidor de e-mail inválido: ' + refused + '. Confira o endereço.', 400);
}
