'use client';
import { useClientScope } from '@/components/ClientContext';
import { CompanyNav } from '@/components/SectionNav';
import Radar from '@/components/commercial/Radar';
export default function Companies() {
  const { selectedClientId: id } = useClientScope();
  return (
    <div>
      <h1 className="page-title mb-5">Empresas</h1>
      <CompanyNav />
      <Radar key={id} client={id} />
    </div>
  );
}
