import { useEffect, useState } from 'react';
import { api } from '../api';

const UPDATED = '28 de dezembro de 2026';

/** Política de privacidade e termos de uso: páginas públicas, exigidas no cadastro do app no Google. */
export function Legal({ kind }: { kind: 'privacidade' | 'termos' }) {
  const [email, setEmail] = useState('');

  useEffect(() => {
    document.title = `${kind === 'privacidade' ? 'Política de privacidade' : 'Termos de uso'} – Áurea`;
    api
      .authConfig()
      .then((config) => setEmail(config.contactEmail))
      .catch(() => undefined);
  }, [kind]);

  const contact = email ? <a href={`mailto:${email}`}>{email}</a> : 'a pessoa que convidou você para a Áurea';

  return (
    <div className="legal">
      <a className="brand" href="/">
        <img src="/icons/icon.svg" alt="" width="40" height="40" />
        <span>
          <strong>Áurea</strong>
          <small>Secretária particular</small>
        </span>
      </a>

      {kind === 'privacidade' ? (
        <>
          <h1>Política de privacidade</h1>
          <p className="legal-date">Última atualização: {UPDATED}</p>
          <p>
            A Áurea é uma agenda pessoal, de uso particular e sem fins comerciais. Esta página explica quais dados
            ela guarda e para quê.
          </p>

          <h2>Dados que a Áurea guarda</h2>
          <ul>
            <li>
              <strong>Conta Google:</strong> nome, e-mail e foto do perfil, recebidos quando você entra com o
              Google. A Áurea não recebe a sua senha nem tem acesso ao seu Gmail, à sua agenda do Google ou a
              outros dados da conta.
            </li>
            <li>
              <strong>Sua agenda:</strong> as tarefas, os projetos e as observações que você cadastra.
            </li>
            <li>
              <strong>Conversa com a Áurea:</strong> as mensagens que você troca com a assistente e o que ela
              anota para lembrar depois (suas rotinas e preferências). Você pode apagar a conversa e cada
              lembrança em Ajustes.
            </li>
            <li>
              <strong>Finanças (só se você usar):</strong> o saldo e o salário que você informa, as contas que
              cadastra, os lançamentos dos extratos e das faturas que você envia, os gastos que anota à mão e as
              metas e a reserva que cria. Servem só para montar os seus números e ficam guardados no banco de dados
              da Áurea. Eles só vão para a Anthropic quando você fala de dinheiro na conversa com a Áurea: aí ela
              consulta os números de que precisa para responder, ou anota o que você pediu, como está dito abaixo.
              Fora disso, nenhum número das finanças é enviado. As contas a pagar viram tarefas na sua agenda, com
              nome e valor, e como tarefas seguem o que está dito abaixo sobre a conversa.
            </li>
            <li>
              <strong>Notificações:</strong> o identificador que o seu navegador gera para este aparelho receber
              avisos, e o fuso horário do aparelho, para os avisos saírem na hora certa.
            </li>
            <li>
              <strong>Sessão:</strong> um cookie que mantém você conectado. Não há cookies de publicidade nem de
              rastreamento.
            </li>
          </ul>

          <h2>Para que os dados são usados</h2>
          <p>
            Só para a agenda funcionar: mostrar as suas tarefas, separar a sua conta das outras, enviar os
            lembretes e permitir que a Áurea responda e atualize a agenda quando você pede. Os dados não são vendidos, não são usados para publicidade e não são compartilhados com
            terceiros além dos serviços abaixo.
          </p>

          <h2>Serviços que participam</h2>
          <ul>
            <li>
              <strong>Google:</strong> confirma a sua identidade no login.
            </li>
            <li>
              <strong>Railway:</strong> hospeda o site e o banco de dados.
            </li>
            <li>
              <strong>Anthropic:</strong> fornece a inteligência artificial (Claude) por trás da Áurea. Quando você
              conversa com ela, a sua mensagem, as mensagens recentes da conversa, o seu primeiro nome, as
              lembranças guardadas e as tarefas e os projetos necessários para responder são enviados à Anthropic
              para gerar a resposta. Se você usa Finanças e a conversa for sobre dinheiro, vão também os números
              que ela consultar para responder (por exemplo, quanto está livre no mês, as contas e os lançamentos
              pedidos). O seu e-mail não é enviado. Se você não usar a conversa, nada disso é enviado.
            </li>
            <li>
              <strong>Voz (só se você usar):</strong> o microfone da conversa transforma a sua fala em texto com o
              reconhecimento de voz do próprio aparelho ou navegador (da Apple no iPhone, do Google no Chrome), que
              pode processar o áudio nos servidores dessas empresas. O Áurea não grava nem guarda o áudio: recebe só
              o texto que você decide enviar. A leitura das respostas em voz alta usa a voz do aparelho ou do
              navegador, e algumas dessas vozes recebem o texto da resposta pela internet para gerar o som.
            </li>
            <li>
              <strong>Apple, Google, Mozilla ou Microsoft:</strong> entregam as notificações ao seu aparelho,
              conforme o navegador que você usa. O texto do aviso trafega criptografado.
            </li>
          </ul>

          <h2>Guarda e exclusão</h2>
          <p>
            Os dados ficam guardados enquanto a sua conta existir. Você pode apagar tarefas e projetos a qualquer
            momento dentro do app. Para apagar a conta inteira e tudo o que está ligado a ela, escreva para{' '}
            {contact}.
          </p>

          <h2>Contato</h2>
          <p>Dúvidas sobre esta política: {contact}.</p>
        </>
      ) : (
        <>
          <h1>Termos de uso</h1>
          <p className="legal-date">Última atualização: {UPDATED}</p>
          <p>
            A Áurea é uma agenda pessoal, de uso particular e sem fins comerciais, oferecida a pessoas convidadas.
            Ao usar o app, você concorda com os termos abaixo.
          </p>

          <h2>Uso</h2>
          <p>
            O acesso é pessoal, feito com a sua conta Google. Você é responsável pelo que cadastra na sua agenda
            e por manter a sua conta Google segura.
          </p>

          <h2>Disponibilidade</h2>
          <p>
            A Áurea é oferecida como está, sem garantia de funcionamento ininterrupto. Lembretes dependem da
            internet, do aparelho e dos serviços de notificação, e podem atrasar ou não chegar. Não use a Áurea
            como único aviso para compromissos que não podem ser perdidos.
          </p>

          <h2>Encerramento</h2>
          <p>
            Você pode deixar de usar a Áurea quando quiser e pedir a exclusão dos seus dados. O serviço também
            pode ser alterado ou encerrado, com aviso prévio sempre que possível.
          </p>

          <h2>Privacidade</h2>
          <p>
            O tratamento dos seus dados está descrito na <a href="/privacidade">política de privacidade</a>.
          </p>

          <h2>Contato</h2>
          <p>Dúvidas sobre estes termos: {contact}.</p>
        </>
      )}

      <p className="legal-foot">
        <a href="/">Voltar para a Áurea</a>
      </p>
    </div>
  );
}
