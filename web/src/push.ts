import { api } from './api';

export type PushSupport = 'ok' | 'precisa-instalar' | 'sem-suporte';

export function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // iPad recente se apresenta como Mac; a diferença é a tela de toque.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/** Verdadeiro quando o site foi aberto pelo ícone da tela de início, e não pelo navegador. */
export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushSupport(): PushSupport {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  // No iPhone as notificações só existem depois de adicionar o site à tela de início.
  if (isIos() && !isStandalone()) return 'precisa-instalar';
  return 'sem-suporte';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === wanted.length && bytes.every((b, i) => b === wanted[i]);
}

/** Garante que este aparelho tem uma inscrição válida para a chave do servidor e a registra na conta. */
async function subscribe(vapidPublicKey: string): Promise<void> {
  const registration = await navigator.serviceWorker.ready;
  const key = keyBytes(vapidPublicKey);
  let subscription = await registration.pushManager.getSubscription();
  // Inscrição feita com outra chave (banco recriado, por exemplo) não serve mais: refaz.
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.pushSubscribe(subscription.toJSON());
}

export async function isSubscribed(): Promise<boolean> {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.ready;
  return (await registration.pushManager.getSubscription()) !== null;
}

/** Pede a permissão (precisa partir de um toque da pessoa) e ativa as notificações neste aparelho. */
export async function enablePush(vapidPublicKey: string): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('As notificações estão bloqueadas para este site. Libere nas configurações do aparelho.');
  }
  await subscribe(vapidPublicKey);
}

export async function disablePush(): Promise<void> {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  await api.pushUnsubscribe(subscription.endpoint);
  await subscription.unsubscribe();
}

/**
 * Roda a cada abertura do app: se a pessoa já autorizou as notificações, confirma a inscrição
 * no servidor. O iPhone às vezes troca a inscrição sem avisar, e isto a mantém em dia.
 */
export async function syncPush(vapidPublicKey: string): Promise<void> {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return;
  const registration = await navigator.serviceWorker.ready;
  if (!(await registration.pushManager.getSubscription())) return;
  await subscribe(vapidPublicKey).catch(() => undefined);
}
