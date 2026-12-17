import RootLayout from '@/app/layout';
import HomePage from '@/app/page';
import NotFound from '@/app/not-found';

export default function App() {
  const base = import.meta.env.BASE_URL;
  const pathname = window.location.pathname;
  const normalizedBase = base.replace(/\/+$/, '');
  const isHome =
    pathname === normalizedBase ||
    pathname === normalizedBase + '/';

  return (
    <RootLayout>
      {isHome ? <HomePage /> : <NotFound />}
    </RootLayout>
  );
}
