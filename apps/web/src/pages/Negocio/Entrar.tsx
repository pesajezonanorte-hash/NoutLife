// Entrada al panel de un negocio (agenda): /negocio/entrar?b=<negocio>.
// Solo pide la sesión de NoutLife (no el onboarding): el dueño de una barbería entra con su Google,
// la API comprueba que su cuenta tenga acceso y lo manda al panel del negocio con un enlace de 2 minutos.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BrandLockup } from '@/components/layout/Brand';
import { Button, PageLoader } from '@/components/ui/lq';
import { useAuthStore } from '@/store/authStore';
import { clearPendingPanel, isBusinessSlug, openBookingPanel, storePendingPanel } from '@/services/booking.service';

type State = { kind: 'idle' } | { kind: 'opening' } | { kind: 'forbidden' } | { kind: 'error'; message: string };

const card = 'flex w-full max-w-md flex-col gap-5 rounded-[24px] border border-border bg-surface/70 p-6 shadow-lg backdrop-blur-xl';

export default function NegocioEntrarPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const business = params.get('b');
  const { isAuthenticated, isLoading, user } = useAuthStore();
  const [state, setState] = useState<State>({ kind: 'idle' });

  const open = async (slug: string) => {
    setState({ kind: 'opening' });
    try {
      const url = await openBookingPanel(slug);
      clearPendingPanel();
      window.location.assign(url);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      const message = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      clearPendingPanel();
      if (status === 403) setState({ kind: 'forbidden' });
      else setState({ kind: 'error', message: message ?? 'No pudimos abrir el panel. Revisa tu conexión y vuelve a intentar.' });
    }
  };

  useEffect(() => {
    if (isLoading || !isBusinessSlug(business)) return;
    if (isAuthenticated) void open(business);
  }, [isLoading, isAuthenticated, business]);

  const login = () => {
    if (isBusinessSlug(business)) storePendingPanel(business);
    navigate('/login');
  };

  if (isLoading || state.kind === 'opening') return <PageLoader />;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background px-5 py-10 text-on-surface">
      <BrandLockup />
      <section className={card}>
        {!isBusinessSlug(business) ? (
          <>
            <h1 className="text-heading-md">Enlace incompleto</h1>
            <p className="text-body-md text-on-surface-light">Abre el panel desde la página de tu negocio, con el botón «Entrar con mi cuenta de NoutLife».</p>
          </>
        ) : !isAuthenticated ? (
          <>
            <h1 className="text-heading-md">Panel de tu negocio</h1>
            <p className="text-body-md text-on-surface-light">Entra con la cuenta de Google que registraste en NoutLife. Volverás al panel automáticamente.</p>
            <Button size="lg" block onClick={login}>Entrar con Google</Button>
          </>
        ) : state.kind === 'forbidden' ? (
          <>
            <h1 className="text-heading-md">Tu cuenta no tiene acceso</h1>
            <p className="text-body-md text-on-surface-light">
              Entraste como <strong>@{user?.username}</strong>, que no figura en el equipo de este negocio. Pídele al dueño que te agregue desde su panel
              (Más → Acceso al panel) con ese usuario.
            </p>
            <Button variant="secondary" size="md" onClick={() => navigate('/', { replace: true })}>Ir a NoutLife</Button>
          </>
        ) : state.kind === 'error' ? (
          <>
            <h1 className="text-heading-md">No se abrió el panel</h1>
            <p className="text-body-md text-on-surface-light">{state.message}</p>
            <Button size="lg" block onClick={() => void open(business)}>Reintentar</Button>
          </>
        ) : null}
      </section>
    </main>
  );
}
