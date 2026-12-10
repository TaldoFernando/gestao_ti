# ADR 0009 — Plataforma compartilhada com dados isolados por prefeitura

- **Status:** Aceito
- **Data:** 2026-12-10

## Contexto

A plataforma deve atender várias prefeituras pela mesma aplicação e tela de
login. O e-mail identifica uma conta única; depois do login, o gestor só pode
acessar os dados do município associado à sua conta. Cidadãos abrem chamados
sem login, portanto o portal público identifica a prefeitura por um slug na URL.

## Decisão

- Cada prefeitura é um tenant com identificador, nome, slug público e estado ativo.
- Uma conta de administrador da plataforma provisiona a prefeitura e seu primeiro
  usuário municipal. Essa conta não acessa inventário nem chamados municipais.
- Usuários municipais e registros de patrimônio pertencem a um tenant. Chamados,
  eventos, anexos e outbox carregam o mesmo identificador no banco do ticket-service.
- O gateway obtém o tenant de uma sessão autenticada ou resolve o slug público no
  asset-service. Cabeçalhos de tenant enviados pelo cliente são descartados.
- As consultas filtram pelo tenant; relações dentro de cada banco usam chaves
  compostas para impedir vínculos entre tenants. Os dois bancos permanecem
  separados conforme o ADR 0002, portanto o ticket-service não possui FK para o
  tenant do asset-service.
- O portal público usa `/p/:slug/abrir-chamado` e `/p/:slug/acompanhar`.
  O login municipal continua em `/login`.
- Novas prefeituras começam sem setores, equipamentos ou chamados de exemplo.

## Consequências

- O e-mail de cada usuário precisa ser único na plataforma, pois é a chave de
  identificação na tela de login compartilhada.
- Provisionar uma prefeitura cria seus registros de tenant e primeiro gestor;
  os demais dados são cadastrados pelo município.
- A migração legada associa os dados existentes ao tenant `jacarau`.
- Adicionar qualquer novo recurso com dados municipais exige incluir e validar
  o tenant em todos os caminhos de leitura, gravação, tarefas assíncronas e testes.

## Compatibilidade da transição legada

As migrações que tornam tenantId obrigatório são incompatíveis com versões antigas
sem tenant. O primeiro upgrade exige backup dos bancos/uploads e janela de
manutenção; não é um blue-green sem indisponibilidade entre a aplicação antiga e a
multi-prefeitura. Os arquivos `contract.md` ao lado dessas migrações registram essa
limitação sem modificar o checksum dos SQLs já aplicados. Depois de ambos os schemas
e aplicações migrarem, versões multi-tenant compatíveis podem usar o ADR 0008.

A resolução pública usa cache por 30 s em cada gateway. Na indisponibilidade do asset-service, um tenant conhecido só continua utilizável dentro dessa janela; um slug sem cache é recusado com 503. A revogação de conta/tenant autenticado depende da consulta de estado em cada requisição.
