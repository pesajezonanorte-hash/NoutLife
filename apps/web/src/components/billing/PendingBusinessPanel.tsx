// Vuelta al panel de un negocio: quien abrió /negocio/entrar sin sesión guardó el negocio; al entrar con
// Google (aunque su cuenta sea nueva y no haya hecho el onboarding) se le lleva de vuelta a la entrada.
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/authStore';
import { isBusinessSlug, readPendingPanel } from '@/services/booking.service';

export function PendingBusinessPanel() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const ready = useAuthStore((s) => s.isAuthenticated && !s.isLoading);
  useEffect(() => {
    if (!ready || pathname === '/negocio/entrar') return;
    const business = readPendingPanel();
    if (isBusinessSlug(business)) navigate(`/negocio/entrar?b=${business}`, { replace: true });
  }, [ready, pathname, navigate]);
  return null;
}
