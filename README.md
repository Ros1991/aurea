# Áurea – Secretária particular

Agenda do dia organizada por projeto, com lembretes no celular. É um site que também se instala como aplicativo (PWA) no iPhone, no Android e no computador, sem passar por loja nenhuma.

Cada pessoa entra com a própria conta Google e só enxerga a própria agenda.

## O que já funciona

- Agenda por mês, dia a dia, com as mesmas colunas da planilha: horário, turno, tarefa, projeto, feito e observação.
- Tarefas com horário, só com turno (manhã, tarde, noite) ou sem horário; períodos de vários dias (férias, folga).
- Projetos (as etiquetas) em três grupos: trabalho, vida pessoal e tempo sem tarefa. Cada projeto tem cor e um sino que liga ou desliga o aviso.
- Lembrete no horário de cada tarefa (ou 5, 10, 15, 30, 60 minutos antes) e um bom-dia com o resumo do dia.
- Conversa com a **Áurea**, a assistente: a pessoa conta o dia em linguagem natural e a Áurea marca o que foi feito, cria, move e apaga tarefas, cria projetos e guarda as regras e rotinas que ouviu.
- Telas para computador (barra lateral e colunas) e para celular (lista e barra inferior). A agenda vira tabela, com as colunas da planilha, quando sobra largura para ela.
- Sugestão de instalar ao abrir o site: no Android e no computador, um botão que instala na hora; no iPhone, um link para o passo a passo ilustrado em `/instalar`.
- Páginas `/privacidade` e `/termos`, que o Google pede na tela de consentimento.
- **Finanças** (controle financeiro pessoal): quanto ainda dá para gastar no mês, se o mês fechou no azul, o saldo projetado da conta e a dívida parcelada, a partir da fatura e do extrato do banco. Detalhes na seção [Finanças](#finanças).

Ainda não tem: a importação da planilha atual e as metas de conteúdo por período.

## Rodar no computador

Precisa só do Node 22 ou mais novo.

```powershell
npm install
```

```powershell
npm run dev
```

Abra <http://localhost:5173>. Sem configurar nada, aparece o botão **Entrar como pessoa de teste** e os dados ficam num banco embutido, na pasta `.data/` (apague a pasta para começar do zero).

Outros comandos:

| Comando | O que faz |
| --- | --- |
| `npm run typecheck` | Confere os tipos do servidor e do site. |
| `npm test` | Roda os testes do módulo de finanças (`server/finance/tests`). |
| `npm run build` | Gera a versão de produção (`web/dist` e `dist/server.js`). |
| `npm start` | Sobe a versão de produção. |

## Pastas

| Pasta | Conteúdo |
| --- | --- |
| `server/` | API (Hono), login, banco, envio de push e o agendador dos lembretes. |
| `server/aura/` | A conversa: o jeito de falar da Áurea (`prompt.ts`), o que ela pode fazer na agenda (`tools.ts`) e a troca com o modelo (`chat.ts`). |
| `server/finance/` | O módulo de finanças: leitura dos arquivos do banco (`import/`), contas e cálculos (`calc.ts`), ligação com a agenda, avisos e testes. |
| `web/` | O site (React + Vite), o manifesto do aplicativo e o service worker (`web/public/sw.js`). |
| `web/src/finance/` | As telas de finanças. |
| `shared/` | Tipos e regras da agenda usados pelos dois lados. |
| `scripts/` | `dev.mjs` (sobe tudo junto) e `make-icons.mjs` (gera os ícones PNG a partir do SVG). |

## Variáveis de ambiente

No computador elas ficam no arquivo `.env` (copie de `.env.example`); no Railway, em **Variables** do serviço. O `.env` nunca vai para o repositório.

| Variável | Para que serve |
| --- | --- |
| `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` | Login com Google. |
| `ALLOWED_EMAILS` | E-mails que podem entrar, separados por vírgula. Vazio libera qualquer conta Google, inclusive para a conversa com a Áurea. |
| `ANTHROPIC_API_KEY` | Chave da API da Anthropic, para a conversa com a Áurea. Sem ela, só a conversa fica desligada. |
| `AUREA_MODEL` | Opcional. Modelo da Áurea. Padrão: `claude-opus-5-5`. |
| `AUREA_EFFORT` | Opcional. Quanto o modelo pensa antes de responder: `low`, `medium` (padrão), `high`, `xhigh` ou `max`. |
| `CHAT_DAILY_LIMIT` | Opcional. Mensagens por pessoa a cada 24 horas. Padrão: 200. |
| `FINANCE_EMAILS` | Opcional. E-mails que enxergam a seção Finanças, separados por vírgula. Vazio (padrão) mostra a seção para todas as contas. |
| `PUBLIC_URL` | Endereço público, sem barra no fim. Em produção: `https://aureasecretaria.com.br`. |
| `DATABASE_URL` | Postgres. No Railway: `${{Postgres.DATABASE_URL}}`. Vazio no computador usa o banco embutido. |
| `NODE_ENV` | `production` no Railway. Desliga o login de teste e exige `DATABASE_URL`. |
| `CONTACT_EMAIL` | E-mail de contato mostrado em `/privacidade` e `/termos`. |
| `VAPID_SUBJECT` | Opcional. Contato informado aos serviços de push, no formato `mailto:voce@exemplo.com`. |

As chaves das notificações (VAPID) são criadas sozinhas na primeira vez que o servidor sobe e ficam guardadas no banco. Se o banco for apagado, cada aparelho precisa ativar as notificações de novo.

## Conversa com a Áurea

A **Conversa** é um painel que abre junto da agenda: ao lado dela no computador e, no celular, numa folha que sobe por cima e deixa o começo da agenda à vista (com um botão para tela cheia). Enquanto a Áurea responde, cada mudança já aparece na agenda, que rola até a tarefa mexida e a destaca por alguns segundos. A cada mensagem, o servidor manda para a API da Anthropic o jeito de falar da Áurea, a data e a hora, o primeiro nome da pessoa, os projetos, as lembranças guardadas, a agenda de hoje e de amanhã e as últimas mensagens da conversa. O modelo responde e, quando precisa, pede ao servidor para olhar ou mudar a agenda. Quem executa cada mudança é o próprio servidor, sempre na conta de quem está conversando e com as mesmas regras da tela. O e-mail da pessoa não é enviado.

**Voz.** A caixa de mensagem tem um microfone: a pessoa fala, o texto aparece na caixa e ela confere antes de enviar. No cabeçalho da conversa, o botão de alto-falante faz a Áurea ler as respostas em voz alta enquanto elas chegam, e cada resposta tem um botão para ser ouvida de novo. Tudo usa a Web Speech API do navegador (`web/src/voice.ts`): não há serviço de voz nem chave a mais, e nenhum áudio passa pelo servidor. A API da Anthropic não recebe áudio, só o texto. O microfone só aparece onde o navegador tem reconhecimento de fala; no app instalado no iPhone isso depende da versão do iOS, e, quando o aparelho não devolve nada, a tela sugere o ditado do teclado.

- **Lembranças**: quando a pessoa conta uma regra ou rotina ("depois da academia sempre tomo café por 15 minutos"), a Áurea guarda e passa a seguir. A lista aparece em **Ajustes → Conversa**, onde dá para apagar cada uma e também a conversa inteira.
- **Para a conversa ligar**: basta a `ANTHROPIC_API_KEY`. Cada mensagem custa: com `ALLOWED_EMAILS` vazia, qualquer conta Google que entrar no site consegue conversar (até o limite diário), então o servidor avisa no log ao subir. Preencher a lista fecha a porta.
- **Limite**: `CHAT_DAILY_LIMIT` mensagens por pessoa a cada 24 horas (apagar a conversa não zera a contagem). Vale definir também um limite de gasto mensal no console da Anthropic.
- **Modelo e custo**: o padrão é o `claude-opus-5-5` (US$ 4 por milhão de tokens de entrada e US$ 20 de saída, preços de novembro de 2026). Para gastar menos, defina `AUREA_MODEL` como `claude-sonnet-5-5` (US$ 2 e US$ 10) ou `claude-haiku-5-5` (US$ 0,10 e US$ 0,50), que tendem a seguir pior as regras da agenda. Os preços mudam: confira em <https://www.anthropic.com/pricing>.
- **Recusas**: se o filtro de segurança do modelo recusar um pedido, a API tenta outro modelo sozinha (`fallbacks: "default"`) antes de a Áurea dizer que não conseguiu.
- **Nome e jeito de falar**: ficam no começo de `server/aura/prompt.ts`.

O servidor registra uma linha por resposta, com o número de chamadas e de tokens, sem o texto da conversa.

## Finanças

Controle financeiro pessoal, na seção **Finanças** do menu. Cada conta só vê os próprios números, e nada é criado para quem nunca abriu a seção. O módulo fica todo em pastas próprias (`server/finance/`, `web/src/finance/` e `shared/finance.ts`) e em tabelas próprias, com nomes que começam por `fin_`.

**Duas visões sobre os mesmos lançamentos:**

- **Resultado do mês** (mês do calendário): ganho menos gasto. O ganho é o salário daquele mês, que cai no mês seguinte: uma previsão que vira o valor real quando o depósito aparece no extrato. O gasto conta pela data da compra, e a compra parcelada entra inteira no mês em que foi feita.
- **Caixa** (datas reais): salário no dia em que cai, fatura no vencimento, cada conta no seu dia. Projeta o saldo da conta dos próximos meses e avisa se ele ficar negativo.
- **Livre para gastar** = ganho previsto do mês − contas do mês − parcelas que contam no mês − o que a pessoa decidiu guardar (metas e reserva) − o que já foi gasto à vista. Aparece também dividido pelos dias que faltam.
- **Dívida parcelada** = total das parcelas que ainda vão vencer. É ela que liga as duas visões: resultado = livre − variação da dívida + o que foi guardado. Uma compra de R$ 1.000 em 10 vezes tira R$ 1.000 do resultado do mês, R$ 100 do livre de cada um dos dez meses, e faz a dívida subir R$ 900 e cair R$ 100 por mês.

**Como começar.** Quem abre a seção pela primeira vez vê um passo a passo no lugar das abas: (1) o **dia de início**, que é o dia de corte e cada pessoa escolhe o seu (o dia 1º de um mês é o mais simples, mas qualquer dia serve, até dois anos para trás ou um ano para a frente); (2) o saldo da conta nesse dia (somando o que estiver em aplicação automática), os dias do cartão e o salário previsto; (3) as contas que se repetem (fixas, variáveis, anuais, com ou sem número de parcelas); (4) a primeira importação, com as faturas do cartão e o extrato da conta; (5) a conferência, com a classificação do que veio sem categoria. Dá para pular passos e voltar depois, e tudo continua editável nas abas. Enquanto a pessoa não conclui, nenhum aviso de finanças é enviado. O que aconteceu antes do dia de início fica de fora das contas: serve só para a dívida parcelada inicial, para a média dos gastos e para ensinar as categorias. Com o início no meio do mês, o primeiro mês é parcial: só entram os gastos e as contas do dia de início em diante.

**Importação.** Arquivos do Banco do Brasil: fatura do cartão em texto (`.txt`, fechada ou em aberto) e extrato da conta em `.csv` ou `.ofx`. O que já foi importado não entra de novo, então pode enviar períodos que se sobrepõem. A fatura fechada é a que vale: ao chegar, substitui o que tinha vindo da fatura em aberto. Parcelas ("PARC 03/10") viram uma compra parcelada com as parcelas restantes projetadas; as compras de antes do início entram só como dívida parcelada inicial. O pagamento da fatura e a aplicação automática são transferências, não gasto.

**Categorias.** Cada lançamento recebe uma categoria por regras de texto. Ao escolher a categoria de um lançamento na aba *Lançamentos*, a escolha vira regra: vale para os iguais e para os próximos. O salário é reconhecido assim: classifique o depósito uma vez como *Salário*.

**Anotações à mão.** Entre uma importação e outra, a pessoa anota o que gastou (na aba *Lançamentos* ou falando com a Áurea): à vista ou parcelado no cartão, Pix ou débito, ou um ganho avulso. A anotação entra nas contas na hora. Quando o arquivo do banco chega, o lançamento dele fica no lugar da anotação (mesmo valor em até 4 dias de diferença, ou valor quase igual em até 2 dias), e a categoria escolhida na anotação passa para ele. O arquivo é a palavra final sobre o período que cobre: a anotação da conta que está dentro do período do extrato e não aparece nele sai (menos a dos dois últimos dias), e a anotação do cartão sai quando a fatura fechada daquele mês chega sem ela (a compra feita até dois dias antes do fechamento passa para a fatura seguinte).

**Conversa com a Áurea.** Quem já concluiu o começo guiado pode tratar de dinheiro na conversa: "quanto tenho livre?", "comprei um tênis de 300 em 3x", "paguei o condomínio", "posso comprar uma TV de 3 mil em 10 vezes?" (simulação, sem gravar nada), "onde foi meu dinheiro em janeiro?", "guardei 500 na reserva". Os números das finanças **não** vão no contexto de toda mensagem: a assistente só os recebe quando chama uma ferramenta de finanças (`server/finance/aura.ts`), isto é, quando a conversa é sobre dinheiro. O que ela não faz por ali: importar arquivo, apagar conta, mudar o dia de início e o saldo inicial.

**Relatórios.** A aba *Relatórios* mostra o gasto do mês por categoria (à vista, compras parceladas pelo valor cheio e contas do mês; a soma é o gasto do Resumo), a comparação com a média dos meses anteriores, o gasto mês a mês e quanto sobra para o dia a dia em cada um dos próximos meses.

**Metas e reserva.** Na aba *Metas*: a reserva de emergência (em meses do custo de vida, calculado pela média dos últimos meses fechados, ou num valor fixo) e metas com valor e, se quiser, prazo. O valor de "guardar por mês" sai do livre do mês atual em diante, até o alvo ser alcançado; nos meses que já passaram vale o que foi guardado de verdade. O que é guardado ou retirado é registrado à mão (pela tela ou pela conversa); no extrato, a transferência fica na categoria *Transferências*. A projeção do caixa não desconta o que ainda está só planejado.

**Ligação com a agenda.** Cada conta paga pela conta corrente e cada fatura vira uma tarefa no dia do vencimento, com o valor, no projeto **Finanças** (criado sozinho na primeira conta cadastrada ou na primeira fatura importada, com sino próprio). Quando o pagamento aparece no extrato, a tarefa é marcada como feita; marcar à mão também vale. O bom-dia inclui "hoje vence" e "amanhã vence". Outros avisos: a fatura fechou, o salário caiu (com o livre refeito), o gasto passou de 80% do livre, a projeção ficou negativa e faz dias que nada é importado.

**Testes.** `npm test` roda os testes do módulo com arquivos de exemplo **inventados** (`server/finance/tests/fixtures`, gerados por `gerar-exemplos.mjs`). Nenhum extrato ou fatura real deve entrar no repositório, que é público.

Ainda não tem: ligação direta com o banco (Open Finance). O caminho estudado é o Pluggy Passport, gratuito para a pessoa ler as próprias contas, mas que exige que cada pessoa crie a conta dela e gere as próprias chaves de acesso.

## Login com Google

No [Google Cloud Console](https://console.cloud.google.com/), dentro do projeto criado para a Áurea:

1. **Tela de consentimento OAuth**: tipo *Externo*, nome do app "Áurea". Enquanto estiver em modo **Teste**, só entram as contas listadas em *Usuários de teste* (até 100) e os links abaixo são opcionais.
   - Página inicial: `https://aureasecretaria.com.br`
   - Política de privacidade: `https://aureasecretaria.com.br/privacidade`
   - Termos de serviço: `https://aureasecretaria.com.br/termos`
2. **Credenciais → Criar credenciais → ID do cliente OAuth**, tipo *Aplicativo da Web*, com estes URIs de redirecionamento autorizados:
   - `http://localhost:5173/api/auth/google/callback`
   - `https://aureasecretaria.com.br/api/auth/google/callback`
3. Copie o ID e a chave secreta para `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` (no `.env` local e nas variáveis do Railway). A chave secreta não vai em conversa, e-mail nem no repositório.

O app só pede nome, e-mail e foto da conta (escopos `openid email profile`), então não passa pela verificação longa do Google.

## Publicar no Railway

Um serviço só (`aurea`) atende a API e o site, ao lado do serviço `Postgres`.

- **Build**: `npm run build`. **Start**: `npm start`. O Railway descobre os dois pelo `package.json`.
- **Healthcheck Path**: `/api/health`.
- **Variáveis**: as da tabela acima, com `NODE_ENV=production`, `PUBLIC_URL=https://aureasecretaria.com.br` e `DATABASE_URL=${{Postgres.DATABASE_URL}}`.
- **Serverless desligado e uma réplica só**: quem dispara os lembretes é um agendador dentro do próprio servidor, que confere as tarefas a cada 30 segundos. Se o serviço dormir, os avisos não saem.
- **DNS na Cloudflare**: o registro CNAME da raiz aponta para o alvo que o Railway informa, com o proxy **desligado** ("Somente DNS", nuvem cinza). Com o proxy ligado, o domínio recebe endereços compartilhados da Cloudflare que algumas redes bloqueiam, e a Cloudflare ainda põe 4 horas de cache no `sw.js`. O certificado HTTPS é emitido pelo próprio Railway.

O endereço não deve mudar depois que as pessoas instalarem: o aplicativo instalado e a permissão de notificação ficam presos ao endereço.

## Testar as notificações no iPhone

É o teste que decide se o PWA basta. Precisa de iOS 16.4 ou mais novo.

1. Abra `https://aureasecretaria.com.br` no **Safari**.
2. Toque em **Compartilhar → Adicionar à Tela de Início** (o passo a passo ilustrado está em `/instalar`, e o próprio site sugere o caminho ao abrir).
3. Abra a Áurea **pelo ícone** da tela de início (no Safari comum o iPhone não entrega notificações de sites).
4. Entre com o Google ali dentro. O app instalado pode não aproveitar o login feito antes no Safari.
5. Vá em **Ajustes → Notificações → Ativar** e toque em **Permitir**.
6. Toque em **Enviar agora**: a notificação tem que aparecer em segundos.
7. Toque em **Enviar em 30 s**, bloqueie a tela e espere. É o teste que vale, porque simula o lembrete chegando com o app fechado.
8. Crie uma tarefa com horário para daqui a dois ou três minutos, num projeto com o sino ligado, feche o app e espere.

Se não chegar: confira em **Ajustes do iPhone → Notificações → Áurea** se está permitido e se algum modo Foco (Não Perturbe, Sono) está segurando os avisos.

No Android é mais simples: abra no Chrome, toque em **Instalar app** (ou só ative as notificações no próprio navegador).
