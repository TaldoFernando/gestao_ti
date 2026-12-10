# ADR 0004 — Transactional Outbox + RabbitMQ com retry e DLQ

- **Status:** aceito
- **Contexto:** abrir um chamado, mudar o status ou responder deve avisar o solicitante por e-mail. Se o chamado fosse salvo e a publicação no broker falhasse, o aviso se perderia. Se a publicação acontecesse antes do commit, poderia sair um aviso de um chamado que não existe.
- **Decisão:**
  - **Outbox:** o evento é gravado na tabela `Outbox` **na mesma transação Prisma** do chamado. Um loop no `ticket-service` (`outbox.ts`) lê os pendentes a cada 2 s, publica no exchange `tickets` com *publisher confirms* e só então marca `publishedAt`.
  - **Retry:** quando o envio falha, o worker reenvia a mensagem para `notifications.retry`, uma fila com TTL de 10 s que devolve a mensagem para `notifications`.
  - **DLQ:** depois de 3 tentativas, a mensagem vai para `notifications.dlq`, com o último erro no cabeçalho `x-last-error`.
  - **Nota interna** nunca gera evento.
- **Consequências:**
  - **+** Testado: com o RabbitMQ parado, o chamado abre e o e-mail sai quando o broker volta. Com o SMTP parado, a mensagem cai na DLQ após 3 falhas (`scripts/smoke-notify.sh`).
  - **−** A entrega é *pelo menos uma vez*: se o serviço cair entre o confirm e o update, o evento é publicado de novo.
  - **+** O repetido não vira e-mail duplicado: cada mensagem leva o id da linha do outbox como `messageId`, e o worker guarda os ids já enviados (`dedup.ts`, em memória, até 10 mil ids por 24 h) e ignora o repetido. Se o próprio worker reiniciar nessa janela, ele esquece os ids; a troca por Redis fica para quando houver mais de uma réplica (issue #7).
  - **+** Réplicas do `ticket-service` reservam linhas pendentes com `SELECT ... FOR UPDATE SKIP LOCKED` e mantêm o bloqueio até a confirmação do RabbitMQ e a gravação de `publishedAt`; publishers concorrentes não pegam a mesma linha.
  - **+** Técnicos operam a DLQ pela tela Notificações: listar erros, reenviar e descartar. O gateway filtra mensagens pela prefeitura e confirma a republicação antes de remover a original. A inspeção é limitada às primeiras 100 mensagens da fila compartilhada; não é uma paginação completa por prefeitura.
  - **−** Se houver queda após republicar e antes do ack da original, pode haver duplicação, conforme a entrega pelo menos uma vez.
  - **Alternativa:** CDC com Debezium, que é mais robusto, mas exige Kafka Connect, um serviço pesado demais para o escopo.
