import { useEffect, useState } from 'react';
import { isIos, isStandalone } from './push';

// Instalação do app. No Android e no computador (Chrome, Edge) o navegador avisa quando o site
// pode ser instalado e deixa a Áurea mostrar o próprio botão. No iPhone não existe esse aviso:
// a pessoa precisa adicionar à Tela de Início pelo Safari, então o app mostra o passo a passo.

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** instalado: aberto pelo ícone. botao: dá para instalar com um toque. iphone: só pelo passo a passo. */
export type InstallMode = 'instalado' | 'botao' | 'iphone' | 'manual';

const DISMISS_KEY = 'aurea:instalar:depois';
/** Depois de um "agora não", a sugestão espera uma semana para aparecer de novo. */
const DISMISS_DAYS = 7;

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

// Registrado assim que o app carrega: o navegador dispara o aviso uma vez só, logo no começo.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferred = event as BeforeInstallPromptEvent;
  notify();
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  installed = true;
  notify();
});

function currentMode(): InstallMode {
  if (installed || isStandalone()) return 'instalado';
  if (deferred) return 'botao';
  if (isIos()) return 'iphone';
  return 'manual';
}

/** Navegador embutido de outro app (Instagram, Facebook...). Nele não dá para instalar nada. */
export function inAppBrowser(): boolean {
  return /Instagram|FBAN|FBAV|FB_IAB|Line\/|TikTok|MicroMessenger/i.test(navigator.userAgent);
}

export function isAndroid(): boolean {
  return /Android/i.test(navigator.userAgent);
}

function dismissedRecently(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return at > 0 && Date.now() - at < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

export function useInstall() {
  const [mode, setMode] = useState<InstallMode>(currentMode);
  const [dismissed, setDismissed] = useState(dismissedRecently);

  useEffect(() => {
    const update = () => setMode(currentMode());
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);

  return {
    mode,
    dismissed,
    /** Abre a janela de instalação do navegador. Devolve true se a pessoa aceitou. */
    async install(): Promise<boolean> {
      const event = deferred;
      if (!event) return false;
      // O navegador só aceita usar o aviso uma vez.
      deferred = null;
      await event.prompt();
      const choice = await event.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
      setMode(currentMode());
      return choice.outcome === 'accepted';
    },
    dismiss() {
      try {
        localStorage.setItem(DISMISS_KEY, String(Date.now()));
      } catch {
        // Sem armazenamento (modo privado): a sugestão volta na próxima visita.
      }
      setDismissed(true);
    },
  };
}
