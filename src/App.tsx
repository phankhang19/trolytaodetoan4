import RootLayout from '@/app/layout';
import HomePage from '@/app/page';
import NotFound from '@/app/not-found';

export default function App() {
  const pathname = window.location.pathname;
  return <RootLayout>{pathname === '/' ? <HomePage /> : <NotFound />}</RootLayout>;
}
