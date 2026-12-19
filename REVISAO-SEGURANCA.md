# Revisão de segurança e homologação

**Projeto:** Conecta Reservas · 0.1.0 · ambientes local e público de homologação.

Alvo da revisão: requisitos aplicáveis do OWASP ASVS 5.0.0, nível L2, e controles da skill `$seguranca`. As evidências disponíveis cobrem o fluxo central e os controles abaixo. A revisão permanece pendente para os itens de cobertura e infraestrutura indicados. Não há certificação de conformidade ASVS.

## Revisão solicitada em 19/12/2026

Foram revisados os pontos de entrada públicos e privados, autenticação, autorização entre organizações e unidades, persistência, uploads, integrações, configuração de Cloudflare, dependências e arquivos a versionar. As correções abaixo foram implementadas e publicadas no ambiente de homologação `conecta-reservas.pages.dev`. Os 11 testes automatizados passaram e a versão foi compilada tanto para Cloudflare quanto para Next.js. O sistema continua sendo uma homologação, com as pendências operacionais descritas ao final.

### Achados corrigidos

| ID | Prioridade | Problema e impacto | Correção e evidência |
| --- | --- | --- | --- |
| SEG-01 | Alta | A autorização do profissional consultava todas as alocações anteriores. Um profissional substituído poderia continuar consultando o compromisso. | A migration `006_allocation_assignment.sql` distingue a atribuição atual e registra o usuário associado. `src/server/http.ts:292,323`, `src/server/domain.ts:272,360`. Teste de remarcação confirma acesso permitido ao novo profissional e HTTP 403 ao anterior. Dados históricos anteriores à migration, cuja atribuição não possa ser comprovada, ficam indisponíveis aos profissionais. |
| SEG-02 | Média | A repetição de uma chave idempotente podia devolver uma reserva de outra unidade da mesma empresa ou de outra autoria. | Repetição vinculada à unidade, autor e payload em `src/server/domain.ts:275`. HTTP público aceita UUID v4 em `src/server/http.ts:38`. Repetição legítima e rejeição entre unidades/autores testadas. |
| SEG-03 | Média | Links antigos de recuperação podiam permanecer utilizáveis após uma troca de senha. Uma aceitação de convite concorrente também podia depender de uma verificação de senha antiga. | `src/server/auth.ts:126` bloqueia a conta durante a recuperação, invalida todos os desafios anteriores e encerra sessões. `src/server/organizations.ts:214` revalida a conta antes de estabelecer o vínculo. Teste de recuperação confirma rejeição do segundo token e revogação de sessão. |
| SEG-04 | Média | Tentativas de login malformadas não consumiam limite de origem, MFA não tinha contador por conta e requisições já bloqueadas podiam criar novos buckets. | Limitação antes da análise do corpo, contador independente por conta e sessão no MFA e rollback dos buckets recusados em `src/server/http.ts` e `src/server/security.ts:116`. Testes HTTP isolados confirmam bloqueio da sexta tentativa, inclusive entre sessões distintas. |
| SEG-05 | Média | O scrypt anterior tinha N=32768, r=8, p=1, abaixo do custo mínimo recomendado. | Novos hashes usam N=32768, r=8, p=3, com versão explícita e atualização no próximo login válido (`src/server/security.ts:21`, `src/server/auth.ts:75`). Teste legado aprovado; três contas de homologação atualizadas e autenticadas no Worker. |
| SEG-06 | Média | A resposta de alguns perfis retornava indicadores, configurações e informações comerciais desnecessárias. A associação de recursos não validava o vínculo profissional à unidade. | Minimização de `orgDetails` e `snapshot`, autorização da atribuição por empresa, unidade e perfil em `src/server/organizations.ts:67,145` e `src/server/http.ts:285`. |
| SEG-07 | Média | A fila podia admitir quantidades inválidas e depender de uma unidade consultada antes da transação. | Fila passa a verificar modalidade, capacidade, publicação, plano e consentimento dentro da transação em `src/server/domain.ts:240`. Testes recusaram unidade inativa, quantidade acima do limite e falta de consentimento. |
| SEG-08 | Média | O limite amplo de corpo JSON era usado inclusive por login; o upload poderia ser lido antes de conferir autorização. | Limite padrão de 64 KB, exceção controlada de upload, checagem prévia de papel e validação precisa de MIME em `src/server/http.ts:18`. Validação de datas e contato no servidor, além de limite público por destinatário. |
| SEG-09 | Baixa | URLs de prévia do Worker podiam ampliar a superfície exposta; o transporte a Neon dependia de uma configuração implícita. | Previews desabilitadas, WSS explícito em `src/cloudflare/db.ts:7`; conexões dos provedores de mensagens recusam redirecionamento. |

A escolha de custo para scrypt foi conferida no [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). A revisão também percorreu a matriz dos 17 capítulos e consultou o [catálogo oficial ASVS 5.0.0](https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.json). Nenhuma declaração de conformidade integral L2 é feita.

### Evidências atuais

- ASVS 5.0.0 V2.2.1–V2.2.3, V8.2.1–V8.2.3 e V8.3.1: testes de valores inválidos, fila, repetição, reatribuição e acesso direto a reservas. Validação no servidor e RLS em 30 de 30 tabelas. Com a role `conecta_cf`, consulta cruzada entre empresas retornou zero registros. Não há grant de tabelas a PUBLIC, login do banco sem privilégios diretos sobre o schema e tabela de migrations protegida do runtime.
- V6.3.1, V6.4.3, V6.5.1, V7.2.1–V7.2.4 e V7.4.2–V7.4.3: limites de cinco tentativas, MFA e replay, sessões opacas com hash, revogação, invalidação de recuperação e nova credencial. O teste de IP manipulado no domínio público recebeu 403 e não criou o bucket falsificado.
- V11.4.2: scrypt versionado, atualização de hash legado e verificação das três contas de exemplo atualizadas no banco remoto. Os hashes anteriores são migrados após login válido.
- V3.3.2, V3.5.1, V4.4.1 e V12.2.1, V12.2.2, V12.3.1–V12.3.2: cookies protegidos, origem das mutações, redirecionamento HTTP, HTTPS, CSP/HSTS e conexão criptografada com certificado validado. A Data API do provedor recusou a consulta anônima à tabela privada (HTTP 401).
- V5.1.1 e V5.3.1: formatos e limites de upload, reprocessamento de imagem e armazenamento como bytes. O teste anterior de Cloudflare Images verificou PNG permitido e SVG recusado; os controles de autorização foram reforçados nesta revisão.
- Sem vulnerabilidades reportadas pelo `npm audit` na data da revisão. Busca no código, arquivos candidatos ao primeiro commit e bundle público por 21 valores reais de segredos conhecidos e formatos usuais de tokens/credenciais não encontrou ocorrência. As credenciais e dados de homologação ficam fora do Git.
- O teste de navegador após a implantação confirmou os perfis de exemplo, a recusa de convite de profissional em restaurante, reserva, cancelamento e retirada da agenda. Reatribuição, recuperação, MFA por conta e condições adversariais adicionais foram exercitados em PostgreSQL local isolado, sem alterar contas reais.

### Pendências e decisões

- Por solicitação anterior do responsável, MFA de proprietário e gerente permanece dispensado somente na configuração de homologação. Antes de operação comercial, desative `APP_DEMO_MFA_SUPER_ADMIN_ONLY`, revogue as sessões afetadas e configure MFA nessas contas.
- Homologação integral ASVS L2 por requisito, restauração de backup, retenção e exclusão de dados, alertas operacionais, configuração de proteção contra tráfego abusivo e prova de recuperação de conta com o provedor de e-mail permanecem pendentes. Entrega real de e-mail/WhatsApp e custos/cotas de envio não foram testados porque os canais externos não estão configurados.
- Os controles de isolamento e validação foram testados em casos representativos. O sistema depende da autorização do backend para escopo de unidade e objeto, complementada pela RLS de organização. A revisão não representa teste de penetração exaustivo nem certificação.

## Histórico das verificações de homologação

## Fronteiras de confiança e autorização

O navegador envia requisições a uma API Next.js. O servidor valida a sessão, o papel, a vinculação à empresa e unidade e o objeto solicitado. A camada PostgreSQL usa a role `conecta_runtime` e políticas RLS. Reservas públicas só operam nas unidades publicadas. A sessão do cliente contém uma referência opaca a um compromisso específico. Os provedores de mensagens só recebem os dados necessários ao envio.

| Superfície | Acesso esperado |
| --- | --- |
| Administração global e auditoria | Super Admin com MFA |
| Cadastro comercial, planos e publicação | Super Admin com MFA |
| Configurações da empresa e equipe | Proprietário, conforme a operação, e administração da plataforma autorizada |
| Configuração de unidade | Proprietário, gerente autorizado e administração da plataforma |
| Agenda, fila e clientes | Proprietário, gerente e recepção dentro de sua unidade |
| Agenda individual | Profissional habilitado para o recurso e unidade |
| Disponibilidade e criação de reserva | Visitante, unidade publicada e regras do motor |
| Consulta, cancelamento e remarcação do próprio compromisso | Sessão individual válida, vinculada ao objeto |
| Upload | Proprietário autorizado da empresa ou Super Admin |
| Imagens públicas | Somente logo ou capa publicada da empresa correspondente |

## Controles e evidências

| Controle | Estado | Evidência |
| --- | --- | --- |
| Segredos no servidor | Revisado | Variáveis privadas em `src/server/`, `.env.example` sem credenciais, `.data` e `.env*` ignorados pelo Git. A busca pelos nomes das variáveis secretas em `.next/static` não retornou ocorrências. |
| História do Git | Verificado | Repositório sem commit inicial no momento da revisão; `git check-ignore` confirma exclusão das credenciais, chave local e `.env.local`. |
| Chave publicável de Data API | Não aplicável | Cliente usa a API do próprio sistema, sem SDK de acesso direto ao banco. |
| Isolamento do banco | Verificado em casos representativos | `migrations/001_initial.sql` instala role restrita, políticas e vínculos entre empresas. `tests/core.test.ts` confirma que consultas e mutações cruzadas são negadas. |
| Criptografia em repouso | Parcial | Senhas scrypt com salt, MFA AES-256-GCM, tokens com hash SHA-256. Criptografia de volume e backups hospedados permanecem pendentes. |
| Autorização | Verificado em casos representativos | Visitante recebe 401 na API administrativa, recepção recebe 403 na API global e na API de outra empresa, cliente sem sessão recebe 401. |
| Acesso aos logs | Parcial | Auditoria somente por Super Admin e trilha protegida contra UPDATE/DELETE pelo runtime. Monitoramento externo e retenção pendentes. |
| Adulteração e concorrência | Verificado em casos representativos | Tipos e schemas; capacidade disputada em duas transações admite uma reserva, repetição retorna o registro original. |
| Cookies e sessões | Parcial | HttpOnly, SameSite=Lax, expiração, revogação, Secure quando APP_ORIGIN utiliza HTTPS. Logout e replay de MFA testados; flags reais em HTTPS pendentes. |
| Hash de senhas | Verificado | Scrypt com salt e sessão de MFA testados pelo teste automatizado de autenticação. |
| Limite de login | Verificado localmente | Sexta tentativa dentro de 60 segundos bloqueada por conta e origem, com contadores persistidos no banco. Teste multi-instância e proxy real pendentes. |
| Antiabuso | Parcial | Limites de solicitações para login, convites, reserva, recuperação, acesso do cliente e disponibilidade. Proteção de tráfego no perímetro hospedado pendente. |
| SQL | Revisado e testado parcialmente | Consultas parametrizadas e recusa de mudança cruzada no banco. Campanha de entradas adversariais ampliada pendente. |
| Validação de entrada | Verificado em casos representativos | Zod, rejeição de quantidade negativa, horário fora da grade e corpo de origem externa; limite de leitura de corpo implementado. |
| Codificação de conteúdo | Revisado | Renderização React, validação de identificadores e CSP. Campanha de XSS persistente e DOM ampliada pendente. |
| Upload | Corrigido e retestado | Assinatura real PNG, JPEG e WebP, limite de bytes e pixels, reprocessamento WebP, vínculo à empresa e publicação. No teste HTTP, PNG válido aceito, SVG e PNG corrompido recusados. |
| Respostas e caches | Verificado em casos representativos | 401/403 sem dados para tentativas de acesso direto, `Cache-Control: no-store` nas respostas privadas. |
| Cabeçalhos | Verificado em execução local | CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy e Permissions-Policy. HSTS depende de HTTPS. |
| HTTPS e TLS | Pendente no destino | Configuração do cliente PostgreSQL remoto exige validação do certificado. HTTPS, TLS efetivo, domínio e redirecionamentos dependem da hospedagem. |
| Dependências | Corrigido e retestado | `npm audit` identificou avisos em Next.js, Sharp e Zod. Atualizações para Next 16.5.3, Sharp 0.35.6 e Zod 4.6.7 resultaram em zero vulnerabilidades reportadas pela ferramenta. |

## Cobertura por capítulo ASVS 5.0.0

| Capítulo | Evidência ou limite observado |
| --- | --- |
| V1 Codificação e sanitização | SQL parametrizado, React, CSV seguro e CSP. Casos de injeção ampliados pendentes. |
| V2 Validação e lógica | Schemas, regras de reserva, teste concorrente, idempotência e liberação. Demais modalidades e combinações demandam testes ampliados. |
| V3 Frontend | CSP, CSRF, proteção de framing, isolamento da origem e fluxo navegador verificados. Campanha XSS e acessibilidade assistiva pendentes. |
| V4 API e serviços | JSON, limites, autenticação, 401 e 403 testados. Falhas de provedores e limites multi-instância pendentes. |
| V5 Arquivos | Imagens com assinatura e parser, reprocessamento e checagem de empresa. Fuzzing do parser pendente. |
| V6 Autenticação | Scrypt, MFA para Super Admin, proprietário e gerente, rate limit. Recuperação com provedor efetivo pendente. |
| V7 Sessões | Tokens opacos, hash, expiração e revogação. Replay de MFA rejeitado. Verificação HTTPS pendente. |
| V8 Autorização | RLS, papel, unidade, vínculo e objeto, com testes cruzados. Matriz completa de todas as combinações de papel e operação pendente. |
| V9 Tokens autocontidos | Não aplicável: sessões opacas persistidas, sem JWT. |
| V10 OAuth e OIDC | Não aplicável: login local e MFA por TOTP. |
| V11 Criptografia | Scrypt, AES-GCM, geração aleatória e hashing. Rotação e custódia de chaves hospedadas pendentes. |
| V12 Comunicação segura | Validação TLS configurada. Servidor local HTTP em loopback; produção pendente. |
| V13 Configuração | Variáveis privadas, build e auditoria de dependências. IAM, proxy e runtime hospedado pendentes. |
| V14 Proteção de dados | Segregação, minimização e consentimento de reserva. Retenção, exclusão e backup verificáveis pendentes. |
| V15 Código e arquitetura | Atualizações de dependências, limites, transações e restrições relacionais. Análise automatizada SAST/DAST ampliada pendente. |
| V16 Logs e erros | Auditoria protegida, erros controlados e tratamento de falhas. Alertas, retenção e resposta operacional pendentes. |
| V17 WebRTC | Não aplicável: não há comunicações de mídia em tempo real. |

Outras superfícies ausentes: pagamentos online, OAuth, webhooks externos, aplicação nativa, streaming, WebRTC, GraphQL e IA. A análise por requisito individual do ASVS L2 ainda precisa ser aprofundada antes da publicação comercial.

## Testes e homologação

- `npm test`: cinco testes automatizados com banco PostgreSQL embarcado, incluindo MFA, revogação, rate limit, concorrência, idempotência, cancelamento, RLS, validação e CSV. Todos aprovados.
- `npm run build`: compilação de produção Next.js e TypeScript.
- `node scripts/smoke.mjs`: Chrome executado com banco e servidor temporários, validações de acesso direto, cadastro, convite, publicação, QR Code, reserva móvel, consulta do cliente, painel operacional e cancelamento.
- Capturas em `test-results/` demonstram os três ambientes. Na instância demonstrativa local, o endpoint de disponibilidade retornou oito horários para mesas e dezoito horários para serviço na data consultada, com três serviços cadastrados.
- As duas páginas públicas foram abertas em Chrome a 390 e 1440 pixels. Nenhuma apresentou transbordamento horizontal e a preferência por movimento reduzido resultou em duração de transição de 0,00001 s.

## Critérios de aceite do SPEC.md

| Critério | Resultado nesta versão |
| --- | --- |
| AC-01 a AC-02 | Empresas, páginas distintas, configuração, publicação e QR Code funcionais. Prévia, identidade e versões têm cobertura parcial. |
| AC-03 a AC-05 | Convites, operação de recepção, recusa de acesso cruzado, reserva pública e persistência verificados. Todos os cenários de expiração e revogação de convite precisam de cobertura adicional. |
| AC-06 | Serviços e profissionais persistidos, disponibilidade pública e reservas da seed verificadas. Fluxo de agendamento e alocação do profissional ainda precisam de teste ponta a ponta específico. |
| AC-07 a AC-08 | Disputa da última vaga e repetição idempotente verificadas. Falhas parciais induzidas e recuperação ampla pendentes. |
| AC-09 | Cancelamento testado e libera a disponibilidade. Remarcação implementada, com homologação ponta a ponta pendente. |
| AC-10 a AC-13 | Restrições de horário, recursos, combinações, estados operacionais e fila implementados. Matriz completa de datas especiais, mapa, atendimento e expiração da fila pendente. |
| AC-14 | Fila e registro de notificações implementados. Entrega real, callbacks e homologação dos canais pendentes. |
| AC-15 | MFA, limite de tentativas e revogação verificados no ambiente local. |
| AC-16 | Suspensão implementada. Cenários completos de acompanhamento durante suspensão pendentes. |
| AC-17 | Indicadores, planos, limites e CSV implementados. Relatórios e filtros avançados, controle financeiro e cobrança ainda parciais. |
| AC-18 | Sessão individual e cancelamento do cliente verificados. Recuperação por e-mail depende de provedor. |
| AC-19 | Navegação e reserva responsivas, estados visuais e movimento reduzido verificados em casos representativos. Agenda semanal/mensal e editor visual completo do mapa ainda pendentes. |
| AC-20 | Build, testes locais e auditoria de dependências concluídos. Revisão de segurança e recuperação para produção permanecem pendentes. |
| AC-21 | Pagamento online opcional ainda não implementado. |

O fluxo central do produto está funcional localmente. A sessão temporária de suporte delegado do Super Admin, a sincronização direta com Google Calendar e webhooks externos permanecem fora da implementação atual. Os detalhes de implantação comercial e as funcionalidades avançadas devem ser concluídos antes do aceite integral do SPEC.

## Pendências concretas para produção

- Provisionar PostgreSQL remoto e credenciais de menor privilégio, HTTPS, segredos, domínio, proxy confiável, monitoramento, backup e teste de restauração.
- Configurar e homologar e-mail e WhatsApp. Validar recuperação de conta, entrega, falhas dos provedores e lembretes reais.
- Ampliar testes por requisito ASVS, combinações de permissões, entradas adversariais, restauração, políticas de privacidade, retenção e fluxo de exclusão de dados. Aprovar textos legais com o responsável da empresa.
- Ampliar a homologação de dispositivos, navegação assistiva e carga concorrente nas três modalidades.

## Homologação pública Cloudflare

Ambiente verificado em 19/12/2026: `https://conecta-reservas.pages.dev`. O Worker usa o PostgreSQL Neon de demonstração e a role de login `conecta_cf`, sem SUPERUSER, BYPASSRLS, CREATEROLE ou CREATEDB. A role anterior `conecta_app` foi desabilitada após a migração de hospedagem. A identidade administrativa de migração fica fora do Worker. DATABASE_URL, APP_ENCRYPTION_KEY e BOOTSTRAP_TOKEN são secrets do Worker e os arquivos privados ficam ignorados pelo Git.

| Verificação no ambiente publicado | Evidência observada |
| --- | --- |
| Deploy e HTTPS | Worker implantado, domínio HTTPS consultado externamente, respostas 200 na página de acesso e nas duas empresas. |
| RLS e TLS | Conexão PostgreSQL usando a role restrita dedicada com validação TLS. Consulta à própria organização retornou uma unidade e consulta à outra retornou zero. A migration habilitou RLS em 30 tabelas. |
| Cabeçalhos e origem | CSP, HSTS, proteção contra framing, nosniff e política de origem configuradas. HTTP 403 para requisição mutável de origem externa. |
| Acesso administrativo | `/admin` redireciona visitante; API administrativa retorna 401 para visitante e 403 para recepção. Inicialização sem a chave privada retorna 403. |
| MFA e sessão | Super Admin temporário criado com chave privada, MFA concluído, cookie HttpOnly/Secure/SameSite=Lax confirmado e logout retorna 401 em seguida. Conta de teste desativada e sessão removida. |
| Reserva e operação | Chrome móvel acessou a página pública. Horários consultados, reserva confirmada e persistida, sessão individual protegida, recepção visualizou a reserva e cliente cancelou. |
| Autorização de empresa | Recepção autenticada recebeu 403 ao consultar diretamente a outra empresa pelo identificador real. |
| Upload | PNG processado por Cloudflare Images; SVG recusado. A imagem de teste foi removida. |
| Dependências | `npm audit` após a adaptação Cloudflare retornou zero vulnerabilidades reportadas. Typecheck, build Cloudflare e cinco testes automatizados locais concluídos com sucesso. |

O estado da revisão para uso comercial permanece parcial. Backup/restauração, monitoramento operacional, retenção/exclusão de dados, homologação de canais de mensagens, testes de carga e cobertura integral de requisitos do ASVS continuam pendentes. A infraestrutura de demonstração não recebeu dados reais de clientes durante a validação.

O domínio Pages foi conectado ao Worker por Service Binding interno, sem nova credencial de banco. Após a troca de origem canônica, foi verificado redirecionamento HTTP 308 do endereço anterior, a conservação do cadastro administrativo, CSP/HSTS, reserva móvel, login de recepção, isolamento entre empresas e cancelamento por sessão individual. A conta administrativa existente não foi alterada no teste.

### Atualização de perfis e retirada de reservas

- A migration `005_reservation_archive.sql` acrescentou uma marca de arquivamento para reservas canceladas. A API valida organização, unidade, papel, estado e versão. O evento e a auditoria são preservados; apenas a agenda operacional filtra as reservas retiradas.
- A função Profissional está limitada a unidades de serviços tanto nas opções da interface quanto na emissão e aceitação de convites e na verificação de vínculos de sessão. A conta de demonstração profissional da Trattoria foi desativada, com revogação de sessões e registro de auditoria.
- Por solicitação do responsável, a configuração temporária `APP_DEMO_MFA_SUPER_ADMIN_ONLY=1` permite login sem MFA dos perfis da empresa na homologação. Super Admin permanece com MFA. O padrão do código mantém MFA de proprietário e gerente quando a opção de demonstração está desativada. Não utilizar a exceção para a operação comercial.
- Sete testes automatizados locais concluídos, typecheck e build Cloudflare aprovados. No Chrome contra o domínio publicado, acessos de proprietário e gerente foram validados sem MFA, a opção Profissional foi ocultada na Trattoria, a tentativa direta de convite inválido recebeu 400 e a conta revogada recebeu 401. Uma reserva futura aceita permaneceu na agenda após o cancelamento, foi retirada pelo botão e continuou registrada com status CANCELLED no histórico. A tentativa de retirar uma reserva ativa recebeu 409. Os testes utilizaram dados fictícios e a sessão de teste foi revogada.
