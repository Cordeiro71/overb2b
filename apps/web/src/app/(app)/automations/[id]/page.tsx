import { FlowEditor } from '../flow-editor';

export default async function AutomationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <FlowEditor id={id} />;
}
