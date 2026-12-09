# Política do repositório público

Este repositório é **público de propósito**: o Force é um produto reutilizável de força de vendas para empresas que usam o Sankhya. Por isso ele não pode conter nada que pertença a uma instalação específica.

## O que nunca é commitado

- Segredos: senhas, tokens, `client_secret`, `X-Token`, chaves privadas, cookies, códigos de servidor, arquivos `.env` (só `.env.example` com placeholders).
- Dados da primeira instalação (PLAC): nomes de clientes, vendedores, funcionários e usuários do Sankhya; CNPJ, CPF, telefones, e-mails e endereços reais.
- Valores reais do negócio: faturamento, volumes, metas, comissões, preços, descontos, limites de crédito, totais mensais, planilhas do gerente e contagens de notas, itens ou clientes.
- Endereços reais: domínios de produção e staging, host do tenant Sankhya, IPs, alias SSH da VPS.
- Capturas brutas do Sankhya e dumps de banco de qualquer ambiente.

## Como escrever exemplos

- Use nomes e valores fictícios (`Vendedor A`, `Cliente Exemplo Ltda`, `usuario.demo`, `1.000,00`) e códigos genéricos (`1001`).
- Use `force.example.com`, `force-teste.example.com`, `erp.example.com` e `<vps-alias>` como endereços.
- Regras de negócio e relações validadas (por exemplo, "o total é igual ao faturado do mês") ficam; as tabelas de valores reais não.
- A convenção genérica de caminhos (`/opt/force-<ambiente>`) e o usuário de deploy podem aparecer.

## Onde fica o material específico da instalação

O material específico da PLAC (valores reais, planilhas, configurações, originais dos documentos, evidências de spikes) fica **fora do repositório**, em uma pasta privada mantida pelo dono. Quem precisar de um valor real consulta essa pasta e registra no repositório apenas a regra ou o resultado, sem o número.

## Verificação automática

O CI executa `scripts/check-public-safety.mjs`, que falha o build quando encontra padrões proibidos (domínios, IPs, e-mails, segredos e valores da instalação). Se o script bloquear um commit legítimo, ajuste o texto; não enfraqueça a verificação sem aprovação do dono.
