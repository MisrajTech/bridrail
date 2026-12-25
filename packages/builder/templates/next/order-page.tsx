import { CheckoutPage } from '../../../components/checkout-page.tsx';
import { pick } from '../../../components/words.ts';
//@if ts

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ lang?: string }>;
}
//@end

/** Where the customer pays, and where they land afterwards. The browser gets the order’s number and nothing else. */
export default async function Page({ params, searchParams }: Props) {
  const { id } = await params;
  return <CheckoutPage key={id} order={id} locale={pick((await searchParams).lang)} />;
}
