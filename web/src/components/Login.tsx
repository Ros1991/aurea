import { useEffect, useState } from 'react';
import { api, messageOf } from '../api';
import type { AuthConfig } from '../types';

const ERRORS: Record<string, string> = {
  google_nao_configurado: 'O login com Google ainda não foi configurado neste servidor.',
  login_cancelado: 'O login foi cancelado. Tente de novo quando quiser.',
  login_invalido: 'O login expirou no meio do caminho. Tente de novo.',
  login_falhou: 'Não deu para confirmar a sua conta com o Google. Tente de novo.',
  email_nao_autorizado: 'Este e-mail não tem acesso à Áurea. Entre com a conta que foi convidada.',
};

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [error, setError] = useState<string | null>(() => {
    const code = new URLSearchParams(window.location.search).get('erro');
    return code ? (ERRORS[code] ?? 'Não deu para entrar. Tente de novo.') : null;
  });

  useEffect(() => {
    api
      .authConfig()
      .then(setConfig)
      .catch((err) => setError(messageOf(err)));
    // Tira o código de erro do endereço para ele não reaparecer ao recarregar.
    if (window.location.search.includes('erro=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const devLogin = async () => {
    try {
      await api.devLogin();
      onLoggedIn();
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <div className="login">
      <div className="login-card">
        <img src="/icons/icon.svg" alt="" width="72" height="72" />
        <h1>Áurea</h1>
        <p className="login-tagline">Secretária particular</p>
        <p className="login-text">Sua agenda do dia, organizada por projeto, com lembretes no celular.</p>

        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}

        {config?.google && (
          <a className="btn google" href="/api/auth/google/start">
            <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            Entrar com o Google
          </a>
        )}
        {config && !config.google && !error && (
          <p className="alert">O login com Google ainda não foi configurado neste servidor.</p>
        )}
        {config?.devLogin && (
          <button type="button" className="btn ghost" onClick={() => void devLogin()}>
            Entrar como pessoa de teste
          </button>
        )}

        <p className="login-links">
          <a href="/privacidade">Privacidade</a> · <a href="/termos">Termos de uso</a> ·{' '}
          <a href="/instalar">Como instalar</a>
        </p>
      </div>
    </div>
  );
}
