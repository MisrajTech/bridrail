import { StaffPage } from '../../../components/staff-page.tsx';
import { pick } from '../../../components/words.ts';
//@if ts

interface Props {
  params: Promise<{ view: string }>;
  searchParams: Promise<{ lang?: string }>;
}
//@end

export default async function Page({ params, searchParams }: Props) {
  return <StaffPage view={(await params).view} locale={pick((await searchParams).lang)} />;
}
