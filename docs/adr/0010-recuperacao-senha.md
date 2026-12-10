# ADR 0010 — Recuperação de senha por e-mail e outbox local

- **Status:** implementado, sujeito à revisão da equipe.
- **Data:** 10/12/2026.

## Contexto e decisão

O usuário deve recuperar a conta sem pedir ao gestor uma senha nova. O e-mail é
único na plataforma (ADR 0009), portanto a solicitação identifica a conta sem aceitar
um tenant escolhido pelo cliente. Usuários e prefeituras inativas são recusados.

`POST /api/auth/forgot-password` responde 202 com mensagem genérica e piso de 250 ms
para contas presentes/ausentes. Gera token aleatório de 256 bits, válido por 30
minutos e vinculado ao usuário, e-mail e versão de credenciais. A chamada é pública,
protegida contra CSRF e limitada no Redis por IP e por hash do e-mail (5/min).
O piso de duração não é uma garantia formal contra qualquer análise de latência;
o envio SMTP fora da requisição evita o principal desvio de tempo.

O banco armazena SHA-256 do token para validação. Enquanto aguarda o envio, o token
fica cifrado com AES-256-GCM na mesma linha/outbox, usando uma chave derivada de
PASSWORD_RESET_SECRET (ou JWT_SECRET, com separação de contexto). Após envio ou uso,
o payload cifrado é apagado. Não há retorno nem log do token na API. O link usa
fragmento de URL para não ser registrado pelo servidor HTTP ou Referer; a tela
remove o fragmento após lê-lo. A origem vem de PUBLIC_URL, não do Host do cliente.

O asset-service processa a outbox a cada 2 s, com trava SKIP LOCKED, três tentativas
e espera de 10 s. SMTP fora do ar não elimina a solicitação. Depois de três falhas,
o operador verifica a configuração e o usuário pode solicitar um novo link. Linhas
com mais de 24 h são eliminadas periodicamente. O envio e a marcação no banco não
são uma transação distribuída: uma falha após enviar pode duplicar o mesmo e-mail,
mas o token continua de uso único. Uma chave alterada antes do envio impede ler o
payload pendente; compartilhe e preserve a chave entre réplicas e durante deploys.

`POST /api/auth/reset-password` exige token e senha de 8 a 128 caracteres. A tela
pede confirmação. Uma transação com trava no usuário verifica validade, estado,
e-mail e authVersion, consome o token, altera o hash scrypt e incrementa authVersion.
Tokens concorrentes/anteriores não podem alterar novamente a senha. O gateway rejeita
sessões assinadas com versão antiga; não há login automático. Uma notificação de
senha alterada também é enviada pela outbox, sem incluir a senha.

## Alternativas e consequências

- SMTP existente, com Mailpit em desenvolvimento: sem conta/provedor pago novo.
  Em produção é obrigatório configurar SMTP real, remetente e PUBLIC_URL HTTPS.
- Token enviado na resposta da API foi descartado: permitiria a qualquer pessoa
  controlar uma conta apenas conhecendo o e-mail.
- Envio SMTP síncrono foi descartado: acoplaria a resposta ao provedor e perderia
  o envio em falhas/reinícios. A outbox local acrescenta estado e um loop no serviço.
- A recuperação não usa a DLQ de chamados, evitando expor links de acesso na tela
  de técnicos municipais. Os avisos ficam no banco de contas, com retenção curta.
- authVersion também muda nas trocas de senha por perfil/gestor. Não é necessário
  compartilhar uma lista de sessões revogadas entre réplicas.
- O gestor continua podendo administrar contas; o fluxo de esquecimento é autônomo.

## Verificação

Jest: criptografia, expiração, reutilização, contas inativas, e-mail/versão alterados,
CSRF e revogação de sessão. Postgres + Mailpit: envio do link e dois resets concorrentes,
isolamento entre prefeituras e senha anterior recusada. Playwright: fluxo completo
pelo navegador. Nenhum teste envia mensagens a caixas externas reais.

Referência: [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).
