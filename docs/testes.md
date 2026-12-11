# Plano e resultados de testes

Cada decisão de arquitetura tem um teste que falha se ela quebrar. Todos rodam contra o sistema de pé (`docker compose up -d`), e os de integração rodam também no CI (job `integration`).

| Tipo | Onde | O que valida | ADR |
|---|---|---|---|
| Unitário | `apps/backend/**/*.spec.ts` (Jest) | regras de acesso por perfil, rate limit, formato e unicidade do protocolo, templates de e-mail | 0003, 0006 |
| Integração | `scripts/smoke-assets.sh` | (cria e apaga os próprios dados) CRUD do inventário via gateway, regras no banco (RESTRICT / SET NULL), validação, login, JWT, cabeçalho forjado, perfil responsável, bloqueio de login | 0002, 0003 |
| Integração | `scripts/smoke-tickets.sh` | abertura pública com anexo, tipo de arquivo proibido, consulta pública sem dados pessoais, fila do técnico, assumir/status/resposta, nota interna invisível, anexo só com login | 0006 |
| Integração | `scripts/smoke-scope.sh` | (cria e apaga os próprios dados) escopo do responsável (lista, detalhe, histórico, filtro por setor alheio), registro de movimentações | 0007 |
| Réplicas | `scripts/smoke-replicas.sh` | limitador compartilhado pelos gateways via Redis; 40 chamados enviados por duas réplicas do ticket-service sem e-mails duplicados | 0003, 0004 |
| Resiliência | `scripts/smoke-notify.sh` | RabbitMQ parado, SMTP parado (retry → DLQ), inventário parado | 0001, 0004 |
| Recuperação de senha | `scripts/test-password-recovery.cjs` e `e2e/tests/password-recovery.spec.ts` | envio SMTP ao Mailpit, uso único concorrente, expiração, outra prefeitura intacta e sessões antigas inválidas | 0010 |
| Carga | `load/k6.js` (k6 em container) | capacidade com 70 usuários virtuais e comportamento do rate limit | 0003 |
| Interface | `e2e/tests/*.spec.ts` (Playwright, Chromium) | login e logout, chamado público e consulta pelo protocolo, técnico assume/responde/resolve (nota interna invisível ao cidadão), cadastro/edição/exclusão de equipamento, responsável sem botões de edição e com o termo em PDF | 0006, 0007 |
| Observabilidade | `scripts/smoke-metrics.sh` | Prometheus coleta os 4 serviços e as 3 filas do RabbitMQ, métricas por rota e status, healthcheck fora das métricas, métricas não públicas, Grafana com o painel provisionado | — |
| Deploy | `deploy/test-bluegreen.sh` | blue-green v1 → v2 → rollback com tráfego contínuo: zero falhas, sessão mantida, só a cor ativa no ar | 0008 |
| Migrações | `scripts/check-migrations.sh` | nenhuma migração apaga, renomeia ou torna obrigatório sem a marca de contração | 0008 |

## Resultados históricos (12/11/2026, máquina de desenvolvimento, Docker Desktop no Windows)

### Integração e resiliência: todos passando

```
smoke-assets   14/14 ok      smoke-tickets  13/13 ok
smoke-scope     9/9  ok      smoke-notify    9/9  ok      jest 8/8 ok
```

Resiliência em detalhe:

| Cenário | Resultado esperado | Obtido |
|---|---|---|
| RabbitMQ parado | chamado abre (201), nenhum e-mail sai; quando o broker volta, o e-mail sai | ✔ outbox reenviou sozinho |
| SMTP parado | 3 tentativas com 10 s de espera, depois `notifications.dlq` | ✔ mensagem na DLQ com `x-last-error` |
| asset-service parado | com tenant em cache válido, chamado abre sem o nome do setor; sem tenant identificável, gateway responde 503; gateway responde 503 no inventário e não cai | ✔ e volta sozinho com `restart: unless-stopped` |

### Carga (k6, 60 s, 3 cenários em paralelo)

Cenários: abertura de chamado (até 20 por segundo), 30 usuários consultando protocolo e 20 técnicos listando o inventário.

**1ª rodada: falhou e revelou um gargalo real.**

| Métrica | Valor |
|---|---|
| Requisições | 79.368 (1.320 req/s) |
| Falhas | **61%**: 502 no nginx |
| Causa | `connect() failed (99: Address not available)`: o nginx abria um socket novo para o gateway a cada requisição e esgotou as portas efêmeras do container |

**Correção:** `upstream` com `keepalive 64`, `proxy_http_version 1.1` e `Connection ""` em `apps/web/nginx.conf`.

**2ª rodada, depois da correção (rate limit desligado com `RATE_LIMIT_OFF=1` para medir capacidade):**

| Cenário | p95 | Limite | |
|---|---|---|---|
| Abrir chamado (multipart + transação + outbox) | 57,8 ms | < 800 ms | ✔ |
| Consultar protocolo | 42,2 ms | < 300 ms | ✔ |
| Listar inventário (com JWT) | 46,2 ms | < 300 ms | ✔ |
| **Total** | **92.031 requisições, 1.530 req/s, 0,00% de falhas** | < 1% | ✔ |

**Com o rate limit ligado (configuração de produção):** das 365.257 requisições do mesmo teste, 364.923 receberam 429 com p95 de 12 ms. O limitador descarta o excesso barato, antes de chegar aos serviços e ao banco. É o comportamento desejado contra abuso do formulário público, já que todo o teste sai de um único IP.

## Como reproduzir

```bash
cp .env.example .env
# Somente em ambiente de testes descartável:
printf '\nTENANT_SLUG=ci-prefeitura\nASSET_TENANT_SLUG=ci-prefeitura\nADMIN_PASSWORD=SenhaMunicipalTeste-2026!\n' >> .env
docker compose up -d --build --wait
set -a; . ./.env; set +a
node scripts/prepare-test-tenant.cjs
docker compose exec -T redis redis-cli FLUSHDB
# Entre como administrador da plataforma, cadastre uma prefeitura e seu gestor.
# Configure no .env: TENANT_SLUG, ASSET_TENANT_SLUG, ADMIN_EMAIL e ADMIN_PASSWORD para essa prefeitura.
./scripts/smoke-assets.sh && ./scripts/smoke-tickets.sh && ./scripts/smoke-scope.sh
./scripts/smoke-notify.sh          # para e religa containers
bash scripts/smoke-metrics.sh      # Prometheus e Grafana
(cd apps/backend && npm test)

# réplicas (gateway e ticket-service): Redis compartilhado e outbox concorrente
docker compose up -d --build --wait --scale gateway=2 --scale ticket-service=2
./scripts/smoke-replicas.sh

# carga (limitador desligado só durante o teste; mantenha as réplicas ativas)
RATE_LIMIT_OFF=1 docker compose up -d gateway
set -a; . ./.env; set +a
docker run --rm -i --network gestao_ti_default -e ADMIN_EMAIL -e ADMIN_PASSWORD grafana/k6:0.54.0 run - < load/k6.js
docker compose up -d gateway       # religa o limitador
```

O smoke de chamados públicos e o de métricas também precisam de `TENANT_SLUG`.
Os testes Playwright provisionam `e2e-prefeitura` automaticamente; se os valores
do administrador da plataforma no `.env` forem alterados, exporte
`PLATFORM_ADMIN_EMAIL` e `PLATFORM_ADMIN_PASSWORD` ao executar o Playwright.

O limite de login (5/min por IP) vale para os scripts também. Entre rodadas seguidas, espere 1 minuto ou limpe os contadores com `docker compose exec redis redis-cli FLUSHDB` (somente em ambiente local de teste).

## Interface, observabilidade e deploy (issues #13, #14 e #17)

Os três rodam no CI em jobs próprios (`e2e`, `integration` e `deploy`).

### Testes de interface (Playwright)

```bash
docker compose up -d --build --wait
cd e2e && npm install && npx playwright install chromium
npx playwright test               # 9 testes na verificação de 10/12/2026; falhas geram relatório em e2e/playwright-report
```

Os testes criam os próprios dados com nomes únicos, então podem rodar de novo no mesmo banco. Eles fazem 3 logins: se rodar várias vezes seguidas, desligue o limitador (`RATE_LIMIT_OFF=1` no `.env`) ou espere 1 minuto.

### Observabilidade (Prometheus + Grafana)

Cada serviço expõe `/metrics` na porta interna 9464 (fora do gateway, então nada disso fica público): requisições por rota e status, histograma de latência, CPU e memória do processo. O worker conta as notificações por desfecho (enviada, repetida, retry, dlq), e o plugin `rabbitmq_prometheus` informa o tamanho de cada fila. O Grafana (http://localhost:3001) já abre no painel **Gestão de TI — visão geral**:

- linha de cima: req/s, latência p95, taxa de erro 5xx e mensagens na DLQ, os mesmos números do teste de carga;
- requisições e latência por serviço, respostas por status (429 do limitador, 503 do isolamento), rotas mais chamadas;
- filas do RabbitMQ, notificações processadas, memória e CPU.

Para ver os números do teste de carga no painel, rode o k6 (seção "Como reproduzir") com o Grafana aberto nos últimos 15 minutos.

> O painel provisionado foi validado por `smoke-metrics.sh`. As evidências numéricas atuais estão no resumo k6 e nos logs sanitizados; capturas do Grafana não foram usadas como substituto dessas métricas.

### Deploy blue-green

```bash
IMAGE_PREFIX=local/gestao_ti TAGS="v1 v2" deploy/publish.sh --no-push   # imagens locais, sem publicar
bash deploy/test-bluegreen.sh                                            # mesmo teste do CI
```

## Não coberto

- O worker de notificações continua como instância única; sua deduplicação em memória não foi alterada nesta issue.

## Validação das issues de TaldoFernando — 23/11/2026

- `npm run lint`, 30 testes Jest e build dos quatro serviços passaram.
- O build TypeScript/Vite do front passou.
- A stack completa foi construída e executada em Compose isolado.
- `smoke-tickets.sh`, `smoke-scope.sh` e `smoke-notify.sh` validaram chamados,
  anexos, privacidade, escopo, movimentações, outbox, retry e DLQ.
- `smoke-operations.sh` valida a importação em Postgres (simulação sem escrita,
  aplicação, repetição idempotente, duplicados, conflito e rollback de setores)
  e as operações reais de DLQ com confirmação RabbitMQ e proteção CSRF.
- A API do WhatsApp foi testada com respostas simuladas, inclusive HTTP 429 e
  falhas independentes de SMTP. Não houve envio real nem cobrança no provedor.

Para repetir os novos testes após subir a stack de teste:

```sh
./scripts/smoke-operations.sh
```

Esse script pausa e religa o worker; execute os smoke tests em sequência, em
ambiente de teste. O teste de importação cria e remove somente seus dados
identificados por UUID. `COOKIE_SECURE=false` no `.env.example` permite testar
via HTTP local; a suíte Jest verifica os atributos seguros padrão do cookie.

## Verificação final da versão multi-prefeitura — 10/12/2026

Base auditada: `fbf1da81795400fdae66644df7ed10686d8d22ce`, com as alterações desta
entrega na `feature/multi-prefeitura`. Evidências sanitizadas em
[`docs/evidencias/2026-12-10`](evidencias/2026-12-10/). Não incluem senhas, cookies
ou tokens de recuperação. Os resultados históricos de novembro foram mantidos
como histórico, não apresentados como medição desta versão.

### Ambiente e execução

- macOS/Darwin arm64, Docker Desktop, 15 CPUs e 8.318.844.928 bytes de RAM atribuídos
  à VM Docker; dados fictícios em projeto Compose isolado `gestao-ti-final-audit`.
- Duas réplicas de gateway e duas de ticket-service; um asset-service e um worker.
- PostgreSQL 16, Redis, RabbitMQ, Mailpit, Prometheus e Grafana.
- `npm run lint`, 61 testes Jest (14 suítes) e build dos quatro serviços: aprovados.
- Build TypeScript/Vite do front: aprovado.
- Playwright/Chromium: 9 testes aprovados, incluindo recuperação de senha com e-mail
  capturado pelo Mailpit e reutilização de link recusada.
- Scripts de chamados, escopo, resiliência, importação/DLQ, métricas, inventário e
  réplicas: aprovados. O teste de réplicas recebeu exatamente um e-mail para cada
  um dos 40 chamados desse cenário; isso não transforma a entrega pelo menos uma
  vez em uma garantia global de exatamente uma vez.
- `test-password-recovery.cjs`: API + Postgres + SMTP/Mailpit aprovados; duas
  tentativas simultâneas de reset resultaram em um sucesso e uma recusa, sem alterar
  a outra prefeitura. Expiração, tenant inativo e sessão antiga foram recusados.
- Verificação de migrações: passou, com as duas rupturas legadas declaradas em
  `contract.md`; a primeira transição multi-tenant exige manutenção, não blue-green.

### Carga atual — k6 0.54.0, 60 segundos

Limitador funcional validado nos testes de réplicas e desligado apenas nesta
medição de capacidade. O teste usa a prefeitura provisionada em TENANT_SLUG,
com login municipal, abertura pública, consulta e inventário em paralelo. Não
é uma medição de produção nem uma promessa de capacidade em outro equipamento.

| Métrica | Resultado |
|---|---:|
| Requisições HTTP | 150.149 |
| Vazão média | 2.499,31 req/s |
| Falhas HTTP | 0,00% |
| p95 geral | 36,62 ms |
| p95 abertura de chamado | 48,35 ms (limite 800 ms) |
| p95 consulta de protocolo | 27,66 ms (limite 300 ms) |
| p95 inventário autenticado | 42,82 ms (limite 300 ms) |

Resumo original do k6: [`k6-summary.json`](evidencias/2026-12-10/k6-summary.json).
O JSON do k6 0.54 representa `false` nos campos de threshold quando o limite não
foi violado; a execução terminou com código 0. Usar a taxa `http_req_failed.value`
para interpretar falhas, não inferir o resultado apenas pelos nomes passes/fails
internos desse tipo de métrica.

### Execução funcional posterior — stack isolada de apresentação

Em uma execução posterior em 10/12/2026, na stack Compose isolada
`gestao_ti_demo_check` (porta 8082), o k6 registrou 50.664 requisições, cerca de
837 req/s, 0% de falhas e p95 geral de 162,71 ms. Essa medição usou uma
configuração diferente da auditoria acima; as condições detalhadas não foram
preservadas, portanto os números não são diretamente comparáveis nem devem ser
usados como capacidade garantida.

### Reprodução dos testes novos

```sh
# Em uma instalação descartável de testes, com prefeitura/gestor provisionados:
docker compose exec -T asset-service node - < scripts/test-password-recovery.cjs
cd e2e
npm ci
npx playwright install chromium
npx playwright test
```

Cada teste roda com contas e dados fictícios. O teste E2E de recuperação cria uma
conta própria; não altera a senha do administrador usado pelos outros testes.
A caixa Mailpit é a única destinatária dos envios desta verificação.

### Deploy e rollback desta rodada

`deploy/test-bluegreen.sh` passou: azul v1 -> verde v2 -> rollback para azul, com
**1.604 requisições contínuas e zero falhas**, sessão mantida e somente a cor ativa
em atendimento ao final. As imagens locais já verificadas desta revisão foram
etiquetadas v1 e v2 para testar a mecânica de troca/rollback na porta 18080. Não foi
um teste de compatibilidade com um binário anterior ao multi-tenancy, nem substitui
o procedimento de manutenção da migração legada. Evidência: [blue-green.txt](evidencias/2026-12-10/blue-green.txt).

O teste revelou que RATE_LIMIT_OFF não era propagado pelo mapa de ambiente dos
gateways de produção quando fornecido no comando. O parâmetro foi alinhado ao
Compose local, mantendo o padrão 0. Em produção, não desligar a proteção; o valor
1 é exclusivo do teste de tráfego contínuo/capacidade. O gerador de tráfego agora
é encerrado por trap mesmo se uma verificação falhar.
