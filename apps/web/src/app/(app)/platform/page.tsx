import { notFound } from 'next/navigation';
import { getVerifiedSession } from '@/lib/auth';
import { isOperator } from '@/lib/platform';
import { Platform } from './Platform';

/** Suppliers, keys and costs of the installation. For everybody else this page does not exist. */
export default async function PlatformPage() {
  const session = await getVerifiedSession();
  if (!session || !(await isOperator(session))) notFound();
  return <Platform />;
}
