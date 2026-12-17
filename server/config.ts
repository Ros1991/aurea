import './env';

const isProd = process.env.NODE_ENV === 'production';

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

function effortFrom(value: string | undefined): Effort {
  return EFFORTS.find((e) => e === value?.trim().toLowerCase()) ?? 'medium';
}

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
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
  /** Chave da API do Claude. Sem ela o app funciona normalmente, só a conversa com a Áurea fica desligada. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
  /** Modelo que responde como Áurea. Mais baratos: claude-sonnet-5-5 e claude-haiku-5-5. */
  auraModel: process.env.AUREA_MODEL?.trim() || 'claude-opus-5-5',
  /** Quanto a Áurea pensa antes de responder: low, medium, high, xhigh ou max. */
  auraEffort: effortFrom(process.env.AUREA_EFFORT),
  /** Teto de mensagens por pessoa a cada 24 horas, para a conta da IA não ter surpresa. */
  chatDailyLimit: positiveInt(process.env.CHAT_DAILY_LIMIT, 200),
  /** Login sem Google, só para desenvolvimento local. Nunca fica ativo em produção. */
  devLogin: !isProd,
};

export const googleConfigured = Boolean(config.googleClientId && config.googleClientSecret);
