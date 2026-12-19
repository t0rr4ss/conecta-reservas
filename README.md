# Conecta Reservas

Plataforma de reservas e agendamentos para várias empresas. A aplicação contém administração da plataforma, ambiente operacional de cada empresa e páginas públicas personalizáveis por unidade, com dados persistidos em PostgreSQL.

## Ambiente público de testes na Cloudflare

- **Sistema:** https://conecta-reservas.pages.dev/acesso
- **Recepção:** `/entrar`
- **Restaurante:** `/r/trattoria-aurora/centro`
- **Barbearia:** `/r/vertice/centro`

A aplicação é hospedada no Cloudflare Workers, com arquivos estáticos React e API no mesmo domínio público `conecta-reservas.pages.dev`. O projeto Pages encaminha as requisições ao Worker por um Service Binding interno. O PostgreSQL Neon é dedicado à homologação e utiliza uma identidade de banco exclusiva do Worker, com conexão criptografada e RLS. Os arquivos `.data/cloudflare-preview/admin-bootstrap.txt` e `.data/public-preview/demo-credentials.txt` contêm, respectivamente, a chave de inicialização do primeiro Super Admin e os acessos privados de demonstração. Eles são ignorados pelo Git.

No ambiente de demonstração, proprietário e gerente entram com e-mail e senha. O Super Admin mantém MFA obrigatório. Essa opção é controlada por `APP_DEMO_MFA_SUPER_ADMIN_ONLY=1` no Worker de homologação; ambientes comerciais devem manter o padrão `0`, que exige MFA também de proprietário e gerente.

Para atualizar o Worker vinculado à conta Cloudflare:

```powershell
npm run build:cloudflare
npx wrangler deploy
```

As credenciais do Worker já estão configuradas como secrets. Use `npm test`, `npm run typecheck`, `node --env-file=.data/cloudflare-preview/runtime.env scripts/smoke-cloudflare.mjs` para verificações. O teste administrativo `scripts/smoke-cloudflare-admin.mjs` utiliza uma conta temporária somente se a plataforma ainda estiver aguardando a inicialização.

Caso seja necessário atualizar a ligação ao domínio público Pages:

```powershell
npx wrangler pages deploy public --project-name conecta-reservas --branch main --cwd cloudflare-pages
```

## Executar na máquina

Requisitos: Node.js, npm e terminal PowerShell.

```powershell
npm ci
npm run db:migrate
npm run seed:demo
npm run dev
```

Acesse `http://127.0.0.1:3100/acesso` e cadastre o primeiro Super Admin. A conta exige autenticação TOTP de dois fatores. Para usar as contas demonstrativas da recepção ou gerência, acesse `/entrar` e consulte `.data/demo-credentials.txt`, gerado pelo seed. As credenciais são locais e ficam fora do Git.

| Ambiente | Caminho |
| --- | --- |
| Super Admin | `/admin` |
| Funcionários | `/painel` |
| Trattoria Aurora | `/r/trattoria-aurora/centro` |
| Vértice Barbearia | `/r/vertice/centro` |

Para executar a versão compilada localmente, use:

```powershell
npm run build
$env:ALLOW_LOCAL_DB='1'
npm start
```

## Fluxo principal

1. O Super Admin cadastra uma empresa, plano, unidade e modalidade de reserva, configura horários, serviços, capacidade, recursos, identidade visual e acesso da equipe.
2. Um convite individual permite que o funcionário defina a senha e acesse os módulos autorizados. Após a configuração, a empresa pode ser publicada.
3. O botão do site da empresa direciona à URL pública da unidade. O cliente escolhe data, horário, quantidade de pessoas ou serviço e confirma seus dados.
4. O servidor valida disponibilidade e regras dentro de uma transação. A reserva registrada aparece na operação da empresa e pode ser acompanhada pelo cliente.
5. A equipe gerencia a agenda, status, chegada, cancelamento, remarcação, fila e clientes. O Super Admin acompanha empresas, planos e indicadores da plataforma.

O cargo Profissional é oferecido para unidades ativas de agendamento de serviços. A recepção, o gerente e o proprietário podem usar **Retirar da lista** em uma reserva cancelada. O registro deixa a agenda operacional e permanece no histórico e nos relatórios.

## Banco e infraestrutura

Sem `DATABASE_URL`, o sistema utiliza PostgreSQL embarcado (PGlite), com persistência em `.data/postgres`. Esse modo é destinado à execução em uma única instância local. Para hospedar, use PostgreSQL gerenciado com suporte à extensão `btree_gist`, migrações de `migrations/`, conexão TLS e segredos configurados segundo `.env.example`.

Configure `APP_ORIGIN` com a URL HTTPS real, `APP_ENCRYPTION_KEY` com 32 bytes codificados em base64 e `BOOTSTRAP_TOKEN` com um segredo temporário para o primeiro administrador. A conta de migração precisa criar os objetos e a role do banco. Use uma origem estável e preserve a chave de criptografia fora do código.

As notificações são registradas em uma fila persistente. Configure Resend e/ou WhatsApp Business (modelo homologado com duas variáveis de texto) e agende `npm run notifications:process` em uma instância com acesso ao banco remoto. No banco local, use o processamento pelo painel Super Admin enquanto a aplicação estiver executando. Se não houver provedor configurado, a interface mostra o estado correspondente.

## Verificações

```powershell
npm run typecheck
npm test
npm run build
npm audit
node scripts/smoke.mjs
```

O teste de navegador usa uma instalação local do Google Chrome, uma instância temporária na porta 3101 e um banco de teste separado. As capturas ficam em `test-results/`.

O ambiente de homologação Cloudflare já possui domínio HTTPS e banco persistente. Antes do lançamento comercial, ainda é preciso homologar backup/restauração, provedor de mensagens, cotas e monitoramento. Pagamentos online, sincronização Google Calendar e webhooks externos não estão implementados nesta versão. A política de privacidade e termos precisam da revisão e aprovação do responsável por cada empresa antes do lançamento.
