import { useEffect, useState } from 'react';
import { inAppBrowser, isAndroid, useInstall } from '../install';
import { isIos } from '../push';
import { Icon } from './Icon';

type Device = 'iphone' | 'android' | 'computador';

const IPHONE_STEPS: { image: string; title: string; text: string }[] = [
  {
    image: 'passo-1-safari',
    title: 'Abra o site no Safari',
    text: 'Entre em aureasecretaria.com.br pelo Safari, o navegador do iPhone.',
  },
  {
    image: 'passo-2-compartilhar',
    title: 'Toque em ••• e depois em Compartilhar',
    text: 'O botão fica ao lado do endereço. Se o Compartilhar já aparecer na barra, toque direto nele.',
  },
  {
    image: 'passo-3-adicionar',
    title: 'Toque em “Adicionar à Tela de Início”',
    text: 'Role a lista para baixo até encontrar.',
  },
  {
    image: 'passo-4-confirmar',
    title: 'Confira e toque em Adicionar',
    text: 'Deixe “Abrir como App da Web” ligado. É ele que faz a Áurea abrir como aplicativo.',
  },
  {
    image: 'passo-5-abrir',
    title: 'Abra a Áurea pela Tela de Início',
    text: 'Procure o ícone azul com o A dourado. Daqui em diante, entre sempre por ele.',
  },
  {
    image: 'passo-6-notificacoes',
    title: 'Permita as notificações',
    text: 'Dentro do app, vá em Ajustes, toque em Ativar e depois em Permitir. É assim que a Áurea avisa dos seus lembretes.',
  },
];

const DEVICE_LABEL: Record<Device, string> = { iphone: 'iPhone', android: 'Android', computador: 'Computador' };

function detectDevice(): Device {
  if (isIos()) return 'iphone';
  if (isAndroid()) return 'android';
  return 'computador';
}

/** Página pública com o passo a passo de instalação, para cada tipo de aparelho. */
export function InstallGuide() {
  const [device, setDevice] = useState<Device>(detectDevice);
  const { mode, install } = useInstall();

  useEffect(() => {
    document.title = 'Como instalar – Áurea';
  }, []);

  return (
    <div className="legal guide">
      <a className="brand" href="/">
        <img src="/icons/icon.svg" alt="" width="40" height="40" />
        <span>
          <strong>Áurea</strong>
          <small>Secretária particular</small>
        </span>
      </a>

      <h1>Como instalar a Áurea</h1>
      <p>
        Instalada, a Áurea abre pelo próprio ícone, em tela cheia, e as notificações chegam mesmo com ela fechada.
        Não precisa de loja de aplicativos.
      </p>

      {mode === 'instalado' && (
        <p className="alert ok">A Áurea já está instalada neste aparelho. Você está usando o app agora.</p>
      )}

      <div className="guide-tabs" role="group" aria-label="Aparelho">
        {(Object.keys(DEVICE_LABEL) as Device[]).map((d) => (
          <button
            type="button"
            key={d}
            className="filter-chip"
            aria-pressed={device === d}
            onClick={() => setDevice(d)}
          >
            {DEVICE_LABEL[d]}
          </button>
        ))}
      </div>

      {device === 'iphone' && (
        <>
          {inAppBrowser() && (
            <p className="alert">
              Você abriu a Áurea por dentro de outro aplicativo. Toque no menu dele e escolha “Abrir no Safari” antes
              de começar.
            </p>
          )}
          <ol className="guide-steps">
            {IPHONE_STEPS.map((step, i) => (
              <li key={step.image}>
                <img src={`/instalar/${step.image}.svg`} alt="" width="360" height="280" loading="lazy" />
                <h2>
                  <span className="guide-n">{i + 1}</span>
                  {step.title}
                </h2>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
          <p className="guide-glyphs">
            <span>
              <img src="/instalar/glifo-mais.svg" alt="" width="22" height="22" /> Botão de três pontinhos
            </span>
            <span>
              <img src="/instalar/glifo-compartilhar.svg" alt="" width="22" height="22" /> Compartilhar
            </span>
            <span>
              <img src="/instalar/glifo-adicionar.svg" alt="" width="22" height="22" /> Adicionar à Tela de Início
            </span>
          </p>
          <p className="card-text">
            As notificações no iPhone precisam do iOS 16.4 ou mais novo e só funcionam com a Áurea aberta pelo ícone
            da Tela de Início. Em iPhones com iOS 18 ou anterior, o Compartilhar fica na barra de baixo do Safari e
            não existe a chave “Abrir como App da Web”: é só tocar em Adicionar.
          </p>
        </>
      )}

      {device === 'android' && (
        <>
          {mode === 'botao' && (
            <p>
              <button type="button" className="btn primary" onClick={() => void install()}>
                <Icon name="instalar" size={18} /> Instalar agora
              </button>
            </p>
          )}
          <ol className="guide-list">
            <li>
              Abra <strong>aureasecretaria.com.br</strong> no Chrome.
            </li>
            <li>
              Toque no menu <strong>⋮</strong>, no canto de cima da tela.
            </li>
            <li>
              Escolha <strong>“Instalar app”</strong> (em alguns aparelhos aparece como “Adicionar à tela inicial”) e
              confirme em <strong>Instalar</strong>.
            </li>
            <li>Abra a Áurea pelo ícone novo, na tela inicial ou na lista de aplicativos.</li>
            <li>
              Dentro do app, vá em <strong>Ajustes</strong>, toque em <strong>Ativar</strong> nas notificações e
              depois em <strong>Permitir</strong>.
            </li>
          </ol>
        </>
      )}

      {device === 'computador' && (
        <>
          {mode === 'botao' && (
            <p>
              <button type="button" className="btn primary" onClick={() => void install()}>
                <Icon name="instalar" size={18} /> Instalar agora
              </button>
            </p>
          )}
          <ol className="guide-list">
            <li>
              Abra <strong>aureasecretaria.com.br</strong> no Chrome ou no Edge.
            </li>
            <li>
              Clique no ícone de <strong>instalar</strong> que aparece no fim da barra de endereço. Se ele não
              aparecer, abra o menu do navegador e procure a opção de instalar a página como aplicativo.
            </li>
            <li>
              Confirme em <strong>Instalar</strong>. A Áurea abre em janela própria e ganha ícone na área de trabalho
              e no menu de aplicativos.
            </li>
            <li>
              Em <strong>Ajustes</strong>, ative as notificações.
            </li>
          </ol>
          <p className="card-text">
            No computador, enquanto a Áurea não estiver instalada, as notificações aparecem com o nome e o ícone do
            navegador. Instalada, aparecem como Áurea.
          </p>
        </>
      )}

      <p className="legal-foot">
        <a href="/">Voltar para a Áurea</a>
      </p>
    </div>
  );
}
