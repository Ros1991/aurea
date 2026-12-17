import { inAppBrowser, useInstall } from '../install';
import { Icon } from './Icon';

/**
 * Sugestão de instalar, mostrada ao abrir o site pelo navegador. No Android e no computador o
 * botão instala na hora; no iPhone leva ao passo a passo, porque lá só dá para instalar à mão.
 */
export function InstallPrompt({ withTabbar }: { withTabbar: boolean }) {
  const { mode, dismissed, install, dismiss } = useInstall();
  if (dismissed || (mode !== 'botao' && mode !== 'iphone')) return null;

  const iphone = mode === 'iphone';
  const embedded = iphone && inAppBrowser();

  return (
    <aside className={`install-card${withTabbar ? ' above-tabbar' : ''}`} aria-label="Instalar a Áurea">
      <img src="/icons/icon.svg" alt="" width="44" height="44" />
      <div className="install-text">
        <strong>{iphone ? 'Coloque a Áurea na Tela de Início' : 'Instale a Áurea'}</strong>
        <p>
          {embedded
            ? 'Abra este site no Safari para instalar. É assim que as notificações chegam no iPhone.'
            : iphone
              ? 'É assim que ela vira aplicativo no iPhone e consegue mandar as notificações.'
              : 'Ela ganha ícone próprio e as notificações chegam com a cara da Áurea.'}
        </p>
        <div className="install-actions">
          {iphone ? (
            <a className="btn primary small" href="/instalar">
              Ver o passo a passo
            </a>
          ) : (
            <button type="button" className="btn primary small" onClick={() => void install()}>
              <Icon name="instalar" size={16} /> Instalar
            </button>
          )}
          <button type="button" className="btn ghost small" onClick={dismiss}>
            Agora não
          </button>
        </div>
      </div>
      <button type="button" className="icon-btn" aria-label="Fechar a sugestão" onClick={dismiss}>
        <Icon name="fechar" size={18} />
      </button>
    </aside>
  );
}
