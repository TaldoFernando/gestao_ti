# Contrato de migração legada para multi-tenancy

Esta migração já faz parte da branch multi-prefeitura e torna tenantId obrigatório.
É incompatível com binários anteriores ao multi-tenancy. Não executar a atualização
legada com blue-green mantendo uma versão sem tenant em atendimento.

Procedimento: backup dos dois bancos e uploads, janela de manutenção, aplicação
das migrações dos dois serviços e início somente de binários multi-tenant. Validar
os dados legados vinculados a jacarau antes de liberar o tráfego. Restauração do
backup é o rollback dessa transição; o rollback de imagens não desfaz o schema.

Depois da transição, o blue-green continua válido entre versões multi-tenant
compatíveis. Este arquivo complementar preserva o checksum do SQL já aplicado.
Ver ADR 0009 e o checklist de entrega para a limitação documentada.
