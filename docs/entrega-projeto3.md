# Projeto 3 — conferência da entrega final e demonstração

Conferência iniciada em 10/12/2026 na branch `feature/multi-prefeitura`, a partir
do código e do PDF `EngSisDist-ProjetoFinal-2601.docx.pdf` fornecido pela equipe.
Este documento registra evidências verificadas e separa os itens humanos ainda
pendentes. Não comprova apresentação realizada, aprovação do professor ou envio final.

## Qual formato vale nesta entrega

A equipe informou nesta rodada: **apresentação final de 10 minutos, mostrando o
projeto funcionando**. Esse é o formato usado no roteiro abaixo.

O PDF anexado é uma versão anterior: a seção 2.3 indica 07/08/2026; as seções 1.1,
1.2 e 2.3 indicam 12–15 minutos; o ponto 7 pede videocast de 15–30 minutos e link
no README. As imagens anteriores indicavam outra data e apresentação presencial.
Essas divergências não foram apagadas nem consideradas resolvidas por alteração
unilateral do enunciado. A equipe precisa usar a orientação atual recebida do
professor e confirmar se ainda deve entregar gravação/link. Nenhum vídeo foi fornecido.

## Checklist do ponto 7

| Item do PDF | Evidência na branch | Estado / ação restante |
|---|---|---|
| Repositório Git criado e acessível | Repositório GitHub `TaldoFernando/gestao_ti`, código na branch multi-prefeitura | Conferir acesso do professor à branch/tag final |
| README com descrição, execução e vídeo | Descrição, instalação limpa, credenciais por ambiente, portais por prefeitura, SMTP e recuperação | Instruções revisadas; link de vídeo não fornecido e sua necessidade depende do formato atual |
| C4 níveis 1 e 2 | Diagramas Mermaid no README, com administrador da plataforma, tenants, SMTP, WhatsApp opcional e observabilidade | Atualizados nesta rodada; revisar a renderização no GitHub |
| ADRs completos | ADRs 0001–0010; 0003, 0004 e 0007 corrigidos para refletir implementação | Decisões e limitações documentadas; leitura final da equipe |
| Código funcional com testes | Jest, testes de isolamento, APIs, recuperação SMTP/Mailpit e Playwright | Ver resultados reais em docs/testes.md |
| Docker Compose local | Stack com serviços, bancos, Redis, RabbitMQ, SMTP de teste e métricas | Inicialização limpa validada no projeto Docker isolado da auditoria |
| Videocast com todos os integrantes | Roteiro adaptado para 10 minutos com demo funcional | Apresentação/ensaio ainda não realizados por este trabalho; gravação não fornecida |
| Link do videocast no README | Nenhum link recebido | Pendente se o professor ainda exigir vídeo; não inventar URL |
| Commits de todos os membros | Histórico mostra Gabriel, Samuel, João Vitor e Fernando, com variações de nome/e-mail | Quatro pessoas identificadas; PDF prevê cinco. Confirmar composição oficial sem criar autoria artificial |
| Plano e resultados: carga, resiliência, integração | docs/testes.md, scripts de fumaça, k6, Playwright e CI | Consolidar resultados desta execução e preservar logs/métricas da versão entregue |
| Trade-offs com justificativa | README e ADRs: consistência eventual, outbox, dedup, Redis, blue-green, isolamento e recuperação | Atualizados; limitações não devem ser apresentadas como garantias absolutas |

## Resultado consolidado desta execução

61 testes Jest, 9 testes Playwright, builds, migrações e scripts de integração
aprovados. Carga: 150.149 requisições em 60 s, 2.499,31 req/s e 0,00% de falhas.
Blue-green/rollback: 1.604 requisições com zero erro, usando duas etiquetas locais
da mesma revisão. A referência detalhada e os limites estão em docs/testes.md.

## Outros requisitos verificados

- Tema próprio: arquitetura distribuída com gateway, asset-service, ticket-service e
  notification-worker; bancos separados e troca assíncrona de eventos.
- Ao menos três padrões: API Gateway, Database-per-service, Transactional Outbox,
  Retry/DLQ, isolamento e blue-green, com referências aos ADRs.
- Ao menos duas áreas: segurança, escalabilidade, desempenho, confiabilidade e deploy
  estão cobertas por implementação e cenários de teste.
- A seção obrigatória de IA está no README e inclui Claude, Codex e Copilot. Os
  relatos pessoais e a avaliação de cada integrante precisam ser conferidos pelos
  próprios autores. A assistência não pode inventar opiniões ou aprovação humana.
- O PDF prevê aprovação prévia do tema próprio. Não foi localizada comprovação
  externa dessa aprovação: confirmar com a equipe, sem inferi-la do código.

## Limitações para declarar na apresentação

- Se o asset-service estiver fora, chamadas públicas só continuam enquanto a prefeitura estiver no cache de 30 s do gateway. Um slug não identificável é recusado com 503; requisições autenticadas também dependem do estado da conta no asset-service.
- A primeira transição de schemas antigos para multi-tenancy exige backup e janela
  de manutenção. Não é o mesmo caso do blue-green entre versões já compatíveis.
  SQLs já aplicados foram preservados; as rupturas estão documentadas em contract.md.
- O worker de chamados usa deduplicação em memória: reinícios podem permitir repetição.
- A DLQ é compartilhada e a inspeção está limitada às primeiras 100 mensagens;
  o filtro por prefeitura impede operar mensagens de outro tenant, mas não é uma
  paginação completa de filas grandes.
- Recuperação de senha usa SMTP. Mailpit é somente demonstração local; entrega
  externa depende de SMTP real configurado. E-mail aceito pelo servidor não comprova
  que chegou à caixa final. Não houve envio externo real nesta auditoria.
- WhatsApp é opcional e continua desativado até configurar credenciais e template.
- A importação real de patrimônio e a validação com o Setor de TI dependem dos dados
  e do retorno do usuário final. Os arquivos de teste são fictícios.

## Roteiro proposto — 10 minutos

A divisão de falas abaixo é uma sugestão para ensaio, baseada nas contribuições do
Git. Ajustar com a equipe antes da apresentação; não é registro de participação feita.

| Tempo | Mostrar / explicar | Sugestão de fala |
|---|---|---|
| 0:00–0:45 | Problema, público-alvo e objetivo da plataforma | Gabriel |
| 0:45–2:00 | C4, serviços, bancos separados, tenantId e eventos/outbox | Gabriel e João Vitor |
| 2:00–3:00 | Administrador da plataforma cria prefeitura e primeiro gestor | Samuel |
| 3:00–4:00 | Cidadão abre chamado no portal da prefeitura e recebe protocolo | Samuel |
| 4:00–5:00 | Técnico assume e responde; consulta pública mostra a atualização | Samuel |
| 5:00–6:00 | Inventário, movimentação e termo de responsabilidade em PDF | João Vitor |
| 6:00–7:00 | Esqueci minha senha, link no Mailpit, nova senha e novo login | Fernando |
| 7:00–8:15 | Grafana, resultados k6 e evidência de retry/DLQ | João Vitor |
| 8:15–9:15 | Testes e isolamento entre duas prefeituras, sem vazamento de dados | Fernando |
| 9:15–10:00 | Trade-offs, limites conhecidos, lições aprendidas e encerramento | Todos |

## Preparação e ensaio

1. Subir a instalação de demonstração com Docker e confirmar saúde dos serviços.
2. Preparar duas prefeituras fictícias, usuários e um setor/equipamento de teste.
   O sistema real não cria prefeituras automaticamente no seed.
3. Manter abertas as telas de plataforma, portal público, área técnica, Mailpit e
   Grafana. Usar perfis/janelas separados quando necessário para não trocar a conta.
4. Ensaiar uma vez cronometrando 10 minutos. A prova de funcionamento principal é
   ao vivo; guardar evidências de teste como apoio em caso de problema de rede.
5. No reset, usar uma conta descartável da demonstração, não a única conta de
   administrador. Explicar que Mailpit não envia a caixas reais.
6. Fixar o commit/branch apresentado e conferir os testes desse mesmo código.
7. Fazer a leitura humana final dos ADRs, declaração de IA e nomes/responsabilidades.
8. Entregar o link/arquivo da gravação apenas se exigido pela orientação atual.

## Auditoria de dependências

`npm audit --omit=dev` detectou quatro entradas de severidade alta na árvore do
Prisma 6.19.3: `prisma`, `@prisma/config`, `deepmerge-ts` e `effect`. Elas incluem
vulnerabilidades transitivas de exaustão de pilha/regex. Não são quatro falhas
independentes da API de recuperação. A correção automática sugerida migra para
Prisma 7, uma mudança maior de ORM/configuração que não foi aplicada silenciosamente
nesta entrega. Planejar atualização e repetir migrações, testes e deploy antes de
atestar hardening de produção. O relatório não considera o sistema isento de
vulnerabilidades só porque os testes funcionais passaram.

## Pendências que não podem ser concluídas por código

- Confirmar a lista oficial de integrantes (quatro observados versus cinco no PDF).
- Cada integrante concluir seu relato/avaliação de IA e revisar sua contribuição.
- Realizar a apresentação e confirmar o formato atual com o professor.
- Fornecer gravação/link se ainda exigidos.
- Confirmar aprovação do tema e eventuais alterações de stack/escopo.
- Decidir a branch/tag final e o momento de integração na main, após revisão.
