# Gestão de TI e Chamados — Plataforma para Prefeituras

Plataforma distribuída para várias prefeituras, com dados isolados por município. Em cada prefeitura, o **cidadão ou servidor abre chamados sem login**, os **técnicos** atendem a fila e controlam o inventário por setor, e o **responsável de cada setor** consulta e imprime os equipamentos sob sua guarda.

Projeto final de Engenharia de Sistemas Distribuídos 2026.1 (UFPB, Centro de Informática).

> **Apresentação final:** 10 minutos, com demonstração do sistema funcionando, conforme orientação informada pela equipe em 10/12/2026. [Roteiro e checklist de entrega](docs/entrega-projeto3.md). O PDF anterior exige vídeo e contém durações divergentes; essa diferença está registrada no checklist.

## Funcionalidades

| Quem | O quê |
|---|---|
| Cidadão / servidor (sem login) | abre chamado com fotos, PDF ou vídeo; recebe o protocolo `JAC-XXXX-XXXX` e e-mails a cada mudança; acompanha o status pelo protocolo |
| Técnico de TI | fila por status e prioridade; assume, responde (público ou nota interna), muda status; CRUD de setores, locais e equipamentos; histórico de movimentação; cadastro de usuários |
| Responsável do setor | vê só os equipamentos do próprio setor e locais vinculados; imprime ou baixa em PDF o termo de responsabilidade com campos de assinatura |

## Arquitetura

### C4 — Nível 1: contexto

```mermaid
C4Context
  title Contexto — Gestão de TI e Chamados
  Person(cidadao, "Cidadão / Servidor", "Abre e acompanha chamados sem login")
  Person(tecnico, "Técnico de TI", "Atende chamados e gerencia o inventário")
  Person(plataforma, "Administrador da plataforma", "Provisiona prefeituras e seus primeiros gestores")
  Person(responsavel, "Responsável do setor", "Consulta e imprime os equipamentos do setor")
  System(sistema, "Gestão de TI e Chamados", "Chamados e controle patrimonial de hardware")
  System_Ext(email, "Servidor de e-mail (SMTP)", "Mailpit em desenvolvimento")
  Rel(cidadao, sistema, "Abre e acompanha chamados", "HTTPS")
  Rel(tecnico, sistema, "Gerencia chamados e inventário", "HTTPS")
  Rel(responsavel, sistema, "Consulta e imprime relatório", "HTTPS")
  Rel(plataforma, sistema, "Provisiona prefeituras", "HTTPS")
  System_Ext(whatsapp, "WhatsApp Cloud API", "Canal opcional configurável")
  Rel(sistema, whatsapp, "Notificações opcionais", "HTTPS")
  Rel(sistema, email, "Envia notificações e recuperação de senha", "SMTP")
  Rel(email, cidadao, "E-mail com protocolo e status")
```

### C4 — Nível 2: containers

```mermaid
C4Container
  title Containers — Gestão de TI e Chamados
  Person(usuarios, "Usuários", "Cidadãos, técnicos e responsáveis")
  System_Boundary(s, "Plataforma compartilhada") {
    Container(web, "Web", "React + TypeScript + Tailwind, servido por nginx", "Telas públicas e área logada; proxy /api com keepalive")
    Container(gateway, "API Gateway", "NestJS", "Login e JWT, regras por perfil, rate limit, proxy")
    ContainerDb(redis, "Redis", "Redis 7", "Janelas compartilhadas do rate limit")
    Container(tickets, "ticket-service", "NestJS + Prisma", "Chamados, anexos, histórico, outbox")
    Container(assets, "asset-service", "NestJS + Prisma", "Prefeituras, inventário, usuários e outbox de recuperação de senha")
    Container(worker, "notification-worker", "Node + amqplib + nodemailer", "Notificações por e-mail e WhatsApp opcional; retry e DLQ")
    Container(prometheus, "Prometheus", "Prometheus", "Coleta métricas de serviços e filas")
    Container(grafana, "Grafana", "Grafana", "Painel de requisições, latência, falhas e filas")
    ContainerQueue(rabbit, "RabbitMQ", "AMQP", "Exchange tickets; filas notifications, .retry e .dlq")
    ContainerDb(dbt, "postgres-tickets", "PostgreSQL 16", "Chamados e outbox, isolados por tenantId")
    ContainerDb(dba, "postgres-assets", "PostgreSQL 16", "Inventário, contas e recuperação, isolados por prefeitura")
  }
  System_Ext(smtp, "SMTP", "Mailpit no dev")
  Rel(usuarios, web, "Usa", "HTTPS")
  Rel(web, gateway, "/api", "HTTP keepalive")
  Rel(gateway, redis, "Contadores do rate limit", "Redis")
  Rel(gateway, tickets, "Repassa /api/tickets", "HTTP")
  Rel(gateway, assets, "Repassa /api/sectors, /equipment, /users; confere senha", "HTTP")
  Rel(tickets, assets, "Valida setor (timeout 2s, tolera falha)", "HTTP")
  Rel(tickets, dbt, "Lê e grava (chamado + outbox na mesma transação)", "SQL")
  Rel(assets, dba, "Lê e grava", "SQL")
  Rel(tickets, rabbit, "Publica eventos do outbox (confirms)", "AMQP")
  Rel(rabbit, worker, "Entrega eventos", "AMQP")
  System_Ext(meta, "WhatsApp Cloud API", "Canal opcional")
  Rel(worker, smtp, "Envia e-mail", "SMTP")
  Rel(assets, smtp, "Recuperação de senha e aviso de alteração via outbox", "SMTP")
  Rel(worker, meta, "Notificações quando habilitadas", "HTTPS")
  Rel(prometheus, gateway, "Coleta métricas", "HTTP interno :9464")
  Rel(prometheus, tickets, "Coleta métricas", "HTTP interno :9464")
  Rel(prometheus, assets, "Coleta métricas", "HTTP interno :9464")
  Rel(prometheus, worker, "Coleta métricas", "HTTP interno :9464")
  Rel(prometheus, rabbit, "Coleta métricas de filas", "HTTP interno :15692")
  Rel(grafana, prometheus, "Consulta séries", "HTTP")
```

### Padrões aplicados

| Padrão | Onde | ADR |
|---|---|---|
| Microsserviços | 3 serviços + gateway, monorepo Nest | [0001](docs/adr/0001-microsservicos.md) |
| Database-per-service | 2 PostgreSQL, sem FK entre serviços | [0002](docs/adr/0002-database-per-service.md) |
| API Gateway + Rate Limit | `apps/backend/apps/gateway` | [0003](docs/adr/0003-api-gateway.md) |
| Transactional Outbox + EDA | `ticket-service/src/outbox.ts` | [0004](docs/adr/0004-outbox-rabbitmq.md) |
| Retry + DLQ | filas `notifications.retry` e `.dlq` | [0004](docs/adr/0004-outbox-rabbitmq.md) |
| Bulkhead / isolamento de falhas | chamado público pode abrir sem o asset-service durante o cache do tenant; rotas de inventário podem responder 503 | [0001](docs/adr/0001-microsservicos.md) |
| Blue-green deployment | `deploy/`: duas cores atrás de um nginx de borda, troca sem indisponibilidade e rollback | [0008](docs/adr/0008-deploy-blue-green.md) |
| Observabilidade (métricas) | `/metrics` em cada serviço, Prometheus e painel no Grafana | — |

Áreas cobertas: **segurança** (JWT, perfis, rate limit, cabeçalhos forjados descartados, protocolo não enumerável, segredos em `.env`), **confiabilidade** (outbox, retry, DLQ, isolamento), **desempenho** (teste de carga, keepalive), **observabilidade** (Prometheus e Grafana) e **deployment** (Docker Compose, CI, imagens no GHCR, blue-green com rollback).

Outras decisões: [stack TypeScript (0005)](docs/adr/0005-stack-typescript.md), [privacidade do chamado público (0006)](docs/adr/0006-privacidade-chamado-publico.md), [escopo do responsável (0007)](docs/adr/0007-escopo-responsavel.md), [multi-tenancy (0009)](docs/adr/0009-multi-tenancy.md).

### Trade-offs principais

- **Consistência eventual entre serviços:** o nome do setor é copiado no chamado e não muda se o setor for renomeado (ADR 0002).
- **E-mail pelo menos uma vez:** em caso raro de queda entre o confirm e o update do outbox, o evento é publicado de novo; o worker ignora o repetido pelo `messageId`, mas só enquanto não reiniciar (ADR 0004).
- **Réplicas:** o rate limit é compartilhado pelo Redis e publishers do outbox usam `FOR UPDATE SKIP LOCKED`, permitindo escalar o gateway e o ticket-service (ADRs 0003 e 0004).
- **Multi-tenancy em bancos compartilhados:** reduz o custo de provisionar prefeituras, mas cada leitura, escrita e tarefa assíncrona precisa respeitar o `tenantId`; o isolamento é lógico, não um banco físico por prefeitura (ADR 0009).
- **Migração legada:** tornar `tenantId` obrigatório na primeira transição multi-prefeitura exige backup e janela de manutenção; não é coberto pelo blue-green entre versões já compatíveis (ADR 0009).
- **Usuários no asset-service** em vez de um serviço de autenticação próprio (ADR 0007).
- **Termo em PDF gerado no servidor** (`GET /api/sectors/:id/report.pdf`, com pdfkit) além da impressão pelo navegador: o arquivo sai igual em qualquer navegador e tem nº e data de emissão; em troca, o layout fica duplicado (tela e PDF).

## Como executar localmente

### Requisitos

- Git;
- Docker Desktop (ou Docker Engine) com Docker Compose v2;
- Node.js 22 para executar testes e scripts de preparação no computador; a aplicação completa pode rodar somente com Docker.

### Execução completa com Docker (recomendado)

1. Clone o repositório e entre na pasta do projeto:

   ```bash
   git clone https://github.com/TaldoFernando/gestao_ti.git
   cd gestao_ti
   git switch feature/multi-prefeitura
   ```

2. Crie o arquivo de configuração local a partir do exemplo:

   ```bash
   cp .env.example .env
   ```

3. Abra `.env` e troque as senhas de exemplo de `POSTGRES_PASSWORD`,
   `RABBITMQ_DEFAULT_PASS`, `JWT_SECRET` e `GRAFANA_ADMIN_PASSWORD`. Para entrar
   no administrador da demonstração local, configure também:

   ```dotenv
   PLATFORM_ADMIN_EMAIL=platform.test@example.test
   PLATFORM_ADMIN_PASSWORD=TestPlatformLocal-2026!
   ```

   Essas credenciais compartilhadas são apenas para testes locais, nunca para
   produção. O arquivo `.env` é local: não o versione nem compartilhe outras
   senhas.

4. Suba todos os serviços e aguarde os healthchecks:

   ```bash
   docker compose up -d --build --wait
   ```

5. Confirme que os containers estão saudáveis:

   ```bash
   docker compose ps
   ```

6. Acesse <http://localhost:8080> e entre com o administrador da plataforma:
   use o e-mail de `PLATFORM_ADMIN_EMAIL` e a senha de
   `PLATFORM_ADMIN_PASSWORD`, ambos definidos no `.env`. No painel
   **Prefeituras**, cadastre cada município, o identificador (slug) e o primeiro
   gestor municipal. A senha desse gestor é definida no cadastro. Gestores
   municipais usam a mesma tela de login, com o e-mail e a senha próprios.
7. O portal público da prefeitura fica em
   <http://localhost:8080/p/SEU-SLUG/abrir-chamado>; a lista de portais está em
   <http://localhost:8080/prefeituras>. Cada prefeitura começa sem setores,
   equipamentos ou chamados de exemplo.

> **Atualização de uma instalação anterior:** configure `PLATFORM_ADMIN_EMAIL` e
> `PLATFORM_ADMIN_PASSWORD` com credenciais novas e exclusivas antes de iniciar
> a versão multi-prefeitura. Os dados existentes são mantidos e vinculados ao
> tenant legado `jacarau`.

Para parar os serviços, preservando os dados:

```bash
docker compose down
```

Para parar os serviços e apagar bancos, uploads e demais volumes locais,
começando novamente com uma instalação vazia:

```bash
docker compose down -v
```

> O comando `down -v` é destrutivo para os dados locais. Use-o apenas quando
> quiser reinicializar o ambiente.

| Endereço | O quê |
|---|---|
| http://localhost:8080 | login de gestores municipais e administrador da plataforma |
| http://localhost:8080/plataforma/prefeituras | cadastro de prefeituras (administrador da plataforma) |
| http://localhost:8080/prefeituras | diretório de portais públicos |
| http://localhost:8025 | Mailpit: e-mails enviados |
| http://localhost:15672 | RabbitMQ Management |
| http://localhost:3001 | Grafana: painel "Gestão de TI — visão geral" |
| http://localhost:9090 | Prometheus: métricas brutas e alvos coletados |

#### Logins dos painéis

As credenciais são definidas localmente no `.env`; os valores de
[`.env.example`](.env.example) são apenas exemplos e devem ser substituídos.
Para a demonstração local, configure `PLATFORM_ADMIN_EMAIL` e
`PLATFORM_ADMIN_PASSWORD` conforme o passo 3 acima. Em outros ambientes, escolha
valores próprios e exclusivos.

| Painel/conta | Login | Senha |
|---|---|---|
| Aplicação — administrador da demonstração local | `platform.test@example.test` | `TestPlatformLocal-2026!` |
| Aplicação — administrador de outro ambiente | Valor de `PLATFORM_ADMIN_EMAIL` | Valor de `PLATFORM_ADMIN_PASSWORD` |
| Aplicação — gestor municipal | E-mail informado ao cadastrar o gestor | Senha definida no mesmo cadastro |
| Grafana | `admin` | Valor de `GRAFANA_ADMIN_PASSWORD` |
| RabbitMQ Management | Valor de `RABBITMQ_DEFAULT_USER` | Valor de `RABBITMQ_DEFAULT_PASS` |
| Mailpit | Não exige login | Não exige senha |
| Prometheus | Não exige login | Não exige senha |

O Grafana permite leitura anônima localmente; a conta `admin` é necessária para
editar configurações. Mailpit e Prometheus são ferramentas locais de
desenvolvimento. Os valores `ADMIN_EMAIL` e `ADMIN_PASSWORD` do `.env.example`
são sugestões para o primeiro gestor, não criam uma conta automaticamente.
Cada gestor é criado pelo administrador da plataforma.

> **Importante:** escolha as credenciais do administrador da plataforma antes
> da primeira inicialização. A senha não pode ser consultada pela aplicação;
> mantenha-a em local seguro. Qualquer conta ativa pode usar **Esqueci minha senha**
> na tela de login. O link é enviado ao e-mail cadastrado e dispensa intervenção do gestor.

#### Preparar prefeituras para demonstração

Cada pessoa que clonar e executar o sistema terá bancos e volumes Docker locais,
independentes dos demais computadores e não enviados ao repositório. Em uma
instalação nova, o seed cria somente o administrador da plataforma usando
`PLATFORM_ADMIN_EMAIL` e `PLATFORM_ADMIN_PASSWORD` do `.env` (as credenciais de
demonstração indicadas acima); não há prefeituras nem gestores municipais
pré-cadastrados.

1. Defina e guarde as credenciais do administrador no `.env` antes de iniciar
   pela primeira vez.
2. Entre em <http://localhost:8080> e abra
   <http://localhost:8080/plataforma/prefeituras>.
3. Cadastre uma ou mais prefeituras. Para cada uma, escolha o nome, o slug e
   um e-mail e senha próprios para o primeiro gestor.
4. Anote os logins criados para a demonstração local. Eles só existirão nos
   bancos daquele computador; cada colega deve criar os próprios.

Não reutilize em ambientes reais as credenciais ou os dados criados para teste.
Os dados locais permanecem após parar os containers, desde que os volumes sejam
preservados; `docker compose down -v` apaga os bancos e os logins municipais.

Cada prefeitura começa com dados próprios vazios. Para apagar todas as prefeituras e recomeçar: `docker compose down -v`.

### Desenvolvimento e testes locais

O caminho de execução validado é o Compose completo acima. Depois de editar o
código, reconstrua o serviço afetado; por exemplo:

```bash
docker compose up -d --build --wait
docker compose up -d --build --no-deps --wait web
docker compose up -d --build --no-deps --wait asset-service
```

Para checar tipos, testes unitários e builds no computador (Node.js 22):

```bash
(cd apps/backend && npm ci && npm run lint && npm test -- --runInBand && npm run build)
(cd apps/web && npm ci && npm run build)
```

Os testes de integração usam a aplicação no Docker e uma prefeitura de teste
provisionada; os comandos estão em [docs/testes.md](docs/testes.md). Não basta
subir somente os bancos e executar o gateway no host: Redis, portas de acesso,
DATABASE_URL e URLs dos serviços também precisam de configuração. Não há um
perfil de hot reload fora do Docker pronto nesta entrega.

### Deploy em produção (blue-green)

O CI publica as imagens no GitHub Container Registry a cada push que passa nos testes. No servidor, `deploy/deploy.sh sha-<commit>` sobe a versão nova ao lado da atual, testa, troca o tráfego sem derrubar ninguém e desliga a antiga; `deploy/deploy.sh rollback` volta. Detalhes, regras de migração e comandos em [ADR 0008](docs/adr/0008-deploy-blue-green.md).

### Estrutura

```
apps/backend/          monorepo Nest
  apps/gateway/          login, JWT, perfis, rate limit, proxy
  apps/ticket-service/   chamados, anexos, outbox      (prisma/)
  apps/asset-service/    setores, equipamentos, usuários (prisma/)
  apps/notification-worker/  consumidor RabbitMQ → e-mail
  libs/common/           healthcheck, métricas e topologia AMQP compartilhada
apps/web/              React + Vite + Tailwind (design "Contraste editorial")
scripts/               testes de integração e resiliência
e2e/                   testes de interface no navegador (Playwright)
observability/         Prometheus, painel do Grafana e plugin de métricas do RabbitMQ
deploy/                compose de produção, publicação das imagens e deploy blue-green
load/k6.js             teste de carga
docs/adr/              decisões de arquitetura
docs/testes.md         plano e resultados de testes
```

## Testes

Plano, resultados e limites em **[docs/testes.md](docs/testes.md)**. Na verificação da versão multi-prefeitura registrada em 10/12/2026 passaram lint, checagem de tipos, builds, **61 testes Jest em 14 suítes**, **9 testes Playwright**, migrações e scripts de integração/resiliência. O relatório dessa auditoria registra um cenário k6 de 60 s com 150.149 requisições, 2.499,31 req/s, 0% de falhas e p95 de 36,62 ms. Uma execução funcional posterior na stack isolada de apresentação (`gestao_ti_demo_check`, porta 8082) registrou 50.664 requisições, cerca de 837 req/s, 0% de falhas e p95 de 162,71 ms. São execuções com configurações distintas e não devem ser comparadas diretamente nem tratadas como promessa de desempenho em produção. Os resultados de 12/11/2026 permanecem como histórico.

Os testes de recuperação usaram Mailpit; a auditoria não confirmou entrega a uma caixa externa. O blue-green foi exercitado com tags locais v1/v2 da mesma revisão e rollback, não como teste de compatibilidade com uma instalação anterior ao multi-tenancy.

CI (GitHub Actions), em paralelo depois dos builds:
- **backend / web:** checagem de tipos, regra das migrações, testes unitários e build;
- **integration:** sobe o Compose inteiro e roda os scripts de integração, resiliência e métricas;
- **e2e:** testes de interface com o Playwright no Chromium (login, chamado público, atendimento, inventário, perfil do responsável);
- **deploy:** testa a mecânica blue-green (v1 → v2 → rollback) com tráfego contínuo e zero falhas; as duas tags locais são da mesma revisão;
- **publish:** só em push e com tudo verde, publica as imagens no GitHub Container Registry.

## Equipe e responsabilidades

| Integrante | Contribuições verificáveis no histórico Git |
|---|---|
| Gabriel Dantas de Sousa | Base fullstack, inventário, chamados, interface e documentação arquitetural |
| Samuel Alves | Gestão de usuários, perfil, Redis/réplicas, multi-prefeitura e ajustes de integração |
| João Vitor Beltrão | PDF, vínculo chamado–equipamento, Playwright, observabilidade e deploy |
| Fernando d’Ávila | Sessão segura, CSRF, DLQ, WhatsApp, importação CSV e recuperação de senha |

A tabela descreve evidências do Git, não uma atribuição retroativa de autoria. Confirmar a composição oficial da equipe: o PDF anexado prevê cinco integrantes, enquanto o histórico identifica quatro pessoas. Nomes/e-mails alternativos do mesmo integrante não contam como novas pessoas.

## Ferramentas de IA utilizadas

> Seção obrigatória (enunciado, seção 5). **A equipe deve revisar e completar com as ferramentas que cada integrante usou.**

**Claude Code (modelo Claude Opus 5.5, Anthropic)**

- **Onde atuou:** proposta das direções visuais e redesenho do front; plano de refatoração (`docs/PLANO-REFATORACAO.md`); geração do código das etapas 1 a 8 (monorepo Nest, Prisma, gateway, outbox, worker, telas React); scripts de teste; ADRs, `docs/testes.md` e este README.
- **Como foi orientado:**
  - Recebeu os PDFs do enunciado e do Projeto 02 como fonte de requisitos e as tecnologias definidas pela equipe (React, TypeScript, Tailwind, Nest, PostgreSQL, Prisma, Docker).
  - Usou skills de design (Impeccable e taste-skill) para melhorar o visual do Front-end. A direção "Contraste editorial" foi escolhida entre seis propostas.
  - Usou a skill "ponytail", que pede a solução mais simples que funciona e evita dependências e abstrações desnecessárias.
  - Trabalhou em etapas, cada uma testada no Docker e aprovada antes da próxima.
- **O que funcionou:** a estrutura dos serviços, o outbox e o retry com DLQ funcionaram de primeira nos testes de resiliência. Os testes de integração pegaram regressões entre as etapas.
- **O que precisou ser corrigido** (encontrado pela própria IA ao testar, antes do commit, salvo indicação):
  - rota de healthcheck fora do prefixo `/api`;
  - campo do formulário invadindo a coluna vizinha;
  - relatório espremido na impressão pelo grid do menu;
  - `pattern` do campo WhatsApp inválido nos navegadores atuais (este foi commitado e corrigido no commit seguinte);
  - teste unitário que passava a query string para a regra de acesso;
  - scripts de teste quebrando com acentos no `curl` do Windows;
  - esgotamento de portas no nginx sob carga, achado pelo k6.
- **O que foi descartado:**
  - cinco direções visuais não escolhidas, incluindo uma aplicada no protótipo e depois guardada em `git stash`;
  - uso da taste-skill no modo "landing page", que não se aplica a um sistema interno;
  - transporte de microsserviços do Nest, substituído por `amqplib` para controlar o retry;
  - um serviço de autenticação separado (ADR 0007).
- **Avaliação:** acelerou muito a parte repetitiva (CRUD, DTOs, telas). As decisões de arquitetura foram definidas e aprovadas  pelos integrantes do projeto. Todo o código foi testado no ambiente real antes de entrar no repositório.
### Uso pontual — OpenAI Codex e GitHub Copilot

Usei o OpenAI Codex e o GitHub Copilot como apoio em tarefas específicas de análise,
alterações de funcionalidades, testes e documentação. O uso foi complementar e não
significa que essas ferramentas tenham produzido integralmente o código do sistema.

O Codex apoiou tarefas relacionadas à sessão em cookie e proteção CSRF, DLQ,
integração configurável com a API do WhatsApp, importação CSV e testes. O Copilot
foi usado como apoio na implementação e validação do multi-tenancy e na documentação
correspondente. As decisões, integração e revisão do trabalho foram realizadas pelo
integrante e pela equipe; a avaliação pessoal sobre o uso dessas ferramentas cabe a
cada integrante.

### Assistência nesta rodada — Claude (issues de JVBeltrao)

O Claude (modelo Claude Opus 5.5, Anthropic) foi usado, a pedido de JVBeltrao, nas issues #20 (termo em PDF), #13 (testes de interface com Playwright), #14 (métricas, Prometheus e Grafana) e #17 (imagens no GHCR e deploy blue-green). Ele gerou o código, os testes e o ADR 0008 e simulou os merges com a `refactor/fullstack` antes do commit. Foi assim que apareceu a quebra do download do PDF depois da troca para o cookie de sessão (#12), corrigida antes de subir. Como o ambiente do Claude não alcança os registros de imagens nem o download de navegadores, a validação com o sistema rodando ficou a cargo do CI. Os commits foram revisados e feitos pelo próprio integrante. _A avaliação individual sobre o uso da ferramenta deve ser escrita pelo integrante._

## Operação das novas funcionalidades

Veja [sessão, DLQ, WhatsApp e importação de patrimônio](docs/operacao-issues.md) para
configuração, exemplos e limitações. As etapas que dependem da equipe, do Setor de TI
e do professor estão em [pendências da equipe](docs/pendencias-equipe.md).

## Recuperação de senha sem intervenção do gestor

Em `/login`, selecione **Esqueci minha senha**. A aplicação envia um link de uso
único, válido por 30 minutos, ao e-mail cadastrado. Depois da alteração, entre
normalmente com a nova senha; todas as sessões antigas são invalidadas. Contas e
prefeituras inativas não recebem acesso por esse fluxo.

A chamada pública para solicitar a recuperação é:

```sh
curl -X POST http://localhost:8080/api/auth/forgot-password \
  -H 'Content-Type: application/json' \
  -H 'X-Requested-With: gestao-ti' \
  -d '{"email":"usuario@exemplo.com"}'
```

A resposta é sempre genérica para contas existentes/inexistentes. A segunda chamada,
`POST /api/auth/reset-password`, recebe `{ "token": "...", "password": "..." }`.
O front lê o token do fragmento do link e o remove da barra de endereço.

No Docker local, abra o Mailpit em `http://localhost:8025` para receber o link.
Para enviar a caixas reais, configure uma vez `SMTP_HOST`, `SMTP_PORT`,
`SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` e a origem HTTPS em
`PUBLIC_URL`. Não é necessário configurar uma API paga de terceiros: qualquer SMTP
compatível pode ser utilizado. Nunca use Mailpit como entrega de e-mail em produção.

O asset-service entrega pela outbox própria, com três tentativas e intervalo de
10 segundos. Veja [ADR 0010](docs/adr/0010-recuperacao-senha.md) para expiração,
proteção dos tokens e limitações. [Checklist do Projeto 3 e roteiro de 10 minutos](docs/entrega-projeto3.md).

### Uso de IA nesta entrega final

O Codex recebeu o código da `feature/multi-prefeitura`, o PDF do enunciado e a
instrução de implementar recuperação de senha e conferir a entrega. Atuou na API,
interface, testes, documentação e execução das verificações. A orientação posterior
da equipe definiu apresentação de 10 minutos com demonstração funcional. A validação
revelou scripts ainda dependentes de dados legados e documentação contraditória,
ajustados nesta rodada. Foram descartados o retorno do token na API e a dependência
de intervenção do gestor. O uso de SMTP existente evita contratar um provedor sem
necessidade. Este é um relato factual da assistência; não substitui a avaliação
pessoal de cada integrante sobre as ferramentas que utilizou.
