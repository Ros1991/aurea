import './env';

const isProd = process.env.NODE_ENV === 'production';

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
const port = Number(process.env.PORT ?? 3000);

export const config = {
  isProd,
  port,
  /** Endereço público do site: base dos redirecionamentos do login e origem aceita pela API. */
  publicUrl: trimSlash(
    process.env.PUBLIC_URL || (railwayDomain ? `https://${railwayDomain}` : 'http://localhost:5173'),
  ),
  databaseUrl: process.env.DATABASE_URL ?? '',
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  allowedEmails: (process.env.ALLOWED_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? '',
  vapidSubject: process.env.VAPID_SUBJECT ?? '',
  /** E-mail de contato exibido nas páginas de privacidade e termos de uso. */
  contactEmail: process.env.CONTACT_EMAIL ?? '',
  /** Login sem Google, só para desenvolvimento local. Nunca fica ativo em produção. */
  devLogin: !isProd,
};

export const googleConfigured = Boolean(config.googleClientId && config.googleClientSecret);
