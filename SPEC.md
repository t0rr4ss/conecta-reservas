# SPEC — Plataforma de Reservas e Agendamentos

**Produto:** plataforma multiempresa da Conecta Digital  
**Versão:** 1.0  
**Estado:** especificação para desenvolvimento  
**Idioma inicial:** português do Brasil (pt-BR)

## 1. Objetivo

Desenvolver uma plataforma SaaS independente, inspirada nas funcionalidades de reservas e hospitalidade da Tagme. A Conecta Digital administrará as empresas clientes, suas configurações, seus acessos e seus planos por meio de um painel central.

Cada empresa terá um painel operacional próprio e uma página pública personalizada para receber reservas ou agendamentos. O site institucional da empresa poderá direcionar seus visitantes à página pública por um botão, link ou QR Code.

O mesmo sistema deverá atender restaurantes, bares, pizzarias, barbearias, salões de beleza, clínicas e outros negócios que trabalham com disponibilidade de horários, espaços ou profissionais.

### 1.1. Referência funcional

A Tagme divulga funcionalidades de reservas digitais, controle de ocupação por turnos, gestão de mesas, bloqueios de disponibilidade, confirmação e lembretes por mensagens, lista de espera e histórico de clientes. A plataforma proposta adotará esses princípios com identidade visual e implementação próprias. As regras administrativas e a arquitetura de dados descritas neste documento são decisões de projeto para a Conecta Digital.

Referências públicas consultadas

- [Tagme — Reservas Online](https://www.tagme.com.br/produtos/reservas-online)
- [Tagme — Fila de Espera](https://www.tagme.com.br/produtos/fila-de-espera)
- [Tagme — Planos e funcionalidades](https://www.tagme.com.br/planos)

### 1.2. Resultado esperado

- Uma única aplicação instalada e mantida pela Conecta Digital.
- Cadastro e configuração de novas empresas sem mudanças no código ou criação de outro banco.
- Páginas públicas personalizadas que funcionem em qualquer site de origem.
- Operação diária de reservas, agendas, mesas, profissionais e filas por funcionários autorizados.
- Isolamento de dados entre empresas e filiais.
- Controle transacional de disponibilidade, histórico, auditoria e notificações.
- Administração comercial de planos, mensalidades e módulos.

## 2. Estrutura do produto

| Interface | Usuários | Finalidade |
|---|---|---|
| Super Admin | Equipe autorizada da Conecta Digital | Administrar a plataforma e todas as empresas |
| Painel da empresa | Proprietários, gestores, recepcionistas e profissionais | Operar as reservas e configurações do estabelecimento |
| Página pública | Clientes finais | Consultar disponibilidade, reservar, acompanhar e gerenciar a própria reserva |

### 2.1. Endereços e integração

Os endereços abaixo são ilustrativos. O domínio definitivo será definido na configuração do projeto.

| Endereço | Destino |
|---|---|
| `https://reservas.exemplo.com/admin` | Super Admin |
| `https://reservas.exemplo.com/painel` | Login da empresa e seleção de unidade |
| `https://reservas.exemplo.com/painel/{empresa}/{unidade}` | Painel operacional |
| `https://reservas.exemplo.com/r/{empresa}` | Página pública da empresa, com escolha de unidade quando necessário |
| `https://reservas.exemplo.com/r/{empresa}/{unidade}` | Página pública de uma unidade específica |
| `https://reservas.exemplo.com/r/{empresa}/{unidade}/fila` | Entrada na lista de espera |

O sistema gera um identificador público (slug) exclusivo para cada empresa e para suas unidades. O Super Admin poderá copiar o link, visualizar a página publicada e baixar o QR Code. A integração em um site externo poderá usar o seguinte código.

```html
<a href="https://reservas.exemplo.com/r/la-toscana/centro">
  Reserve aqui
</a>
```

A mesma página funcionará a partir de um site institucional, Instagram, Google, WhatsApp ou QR Code. O vínculo com a empresa será resolvido pelo servidor. Se o slug for alterado, o sistema manterá o redirecionamento autorizado do endereço antigo e impedirá sua reutilização indevida.

```mermaid
flowchart TD
    SA[Super Admin] --> APP[Aplicação e API]
    E1[Painel da empresa A] --> APP
    E2[Painel da empresa B] --> APP
    S1[Site da empresa A] --> R1[Página pública A]
    S2[Site da empresa B] --> R2[Página pública B]
    R1 --> APP
    R2 --> APP
    APP <--> DB[(PostgreSQL multiempresa)]
    APP --> Q[Fila de notificações]
    Q --> M[E-mail e WhatsApp]
```

## 3. Empresas, unidades e permissões

### 3.1. Modelo multiempresa

Cada empresa representa uma organização contratante. Ela pode possuir uma ou várias unidades físicas, cada uma com endereço, fuso horário, recursos, equipe, disponibilidade e configurações operacionais independentes. Logo, contato, políticas e tema podem ser herdados da empresa, com substituições específicas por unidade onde permitido.

Uma conta de funcionário poderá ter vínculos com várias empresas ou unidades, mediante convites independentes. O seletor de contexto exibirá somente vínculos ativos. Cada consulta e alteração deverá validar empresa, unidade, papel e recurso no servidor.

### 3.2. Papéis

| Papel | Escopo | Responsabilidades |
|---|---|---|
| Super Admin | Plataforma | Empresas, unidades, planos, módulos, configuração global, proprietários, auditoria, indicadores e suporte autorizado |
| Proprietário | Empresa e suas unidades | Configuração, equipe, indicadores, clientes e operação completa |
| Gerente | Unidades autorizadas | Operação, horários, recursos, relatórios e convites de perfis operacionais |
| Recepcionista | Unidades autorizadas | Reservas, agenda, fila, alocação de mesas, check-in e atendimento |
| Profissional | Própria agenda nas unidades autorizadas | Consultar compromissos atribuídos, registrar atendimento e solicitar/gerenciar bloqueios conforme permissão |
| Cliente final | Própria reserva ou inscrição na fila | Reservar, consultar, cancelar e reagendar conforme as regras publicadas |

### 3.3. Matriz de autorização

| Operação | Super Admin | Proprietário | Gerente | Recepção | Profissional | Cliente |
|---|---|---|---|---|---|---|
| Criar empresa e alterar plano | Sim | — | — | — | — | — |
| Publicar ou suspender empresa | Sim | — | — | — | — | — |
| Editar identidade e página pública | Sim | Sim | Conforme permissão | — | — | — |
| Convidar proprietário | Sim | — | — | — | — | — |
| Convidar gerente, recepção, profissional | Sim | Sim | Recepção e profissional da unidade | — | — | — |
| Configurar recursos e horários | Sim* | Sim | Unidade | — | Próprios, se permitido | — |
| Criar e editar reservas | Sim* | Sim | Unidade | Unidade | Próprios, se permitido | Próprias |
| Alocar mesa, atender e operar fila | Sim* | Sim | Unidade | Unidade | Atendimento atribuído | Entrada e acompanhamento próprios |
| Consultar clientes | Sim* | Sim | Unidade | Dados necessários à operação | Dados do compromisso atribuído | Próprios |
| Exportar relatórios com dados pessoais | Sim* | Sim | Conforme permissão | — | — | — |
| Consultar auditoria administrativa | Sim | Da empresa | Da unidade, se permitido | — | — | — |

`*` O acesso do Super Admin a informações operacionais identificáveis ocorrerá por sessão de suporte com escopo, motivo, MFA, expiração e registro de auditoria. A visão central apresentará indicadores agregados por padrão. O Super Admin poderá editar diretamente configurações administrativas das empresas mediante sua autoridade.

O primeiro Super Admin será criado por processo controlado no servidor. Convites e mudanças de função serão autorizados no backend. A promoção de qualquer conta a Super Admin exige um administrador autorizado, reautenticação e auditoria. O último Super Admin e o último proprietário ativo de uma empresa devem ser preservados até que exista substituição válida.

## 4. Painel Super Admin

### 4.1. Visão geral

- Totais de empresas ativas, em implantação e suspensas, unidades, reservas realizadas, assinaturas e mensagens consumidas.
- Filtros por período, segmento, empresa e plano.
- Lista de empresas com status, responsável, unidades, último acesso administrativo e situação comercial.
- Alertas de implantação incompleta, integração com erro, cota de mensagens e vencimento de plano.

### 4.2. Cadastro e implantação de uma empresa

Implementar um assistente de configuração com salvamento de rascunho e retomada posterior.

1. **Identificação.** Razão social ou nome empresarial, nome comercial, contato administrativo, segmento, documento empresarial quando necessário, slug e tipo de operação. Empresa com unidade inicial obrigatória.
2. **Unidades.** Nome, endereço, telefone, fuso horário IANA, informações públicas e dias de funcionamento. O padrão brasileiro de fuso pode ser sugerido e deve ser confirmável.
3. **Módulos e plano.** Habilitar reservas em grupo, agenda de serviços, mesas, fila de espera, notificações e relatórios conforme contrato e modalidade.
4. **Identidade visual.** Logo, favicon, imagem de capa, cores, tipografia incluindo opções seguras, textos, endereço, contatos, idioma e políticas de reserva. Prévia em desktop e celular.
5. **Operação.** Capacidade, ambientes, mesas ou profissionais, serviços, duração, horários, bloqueios, regras de cancelamento e confirmação, conforme o segmento.
6. **Responsáveis.** Convidar o proprietário por e-mail e, se necessário, os primeiros funcionários. Exibir o estado de cada convite.
7. **Publicação.** Validar configurações, conferir a prévia, publicar a página e gerar link e QR Code. Exibir lista objetiva dos itens faltantes quando houver impedimentos.

A publicação depende de pelo menos uma unidade operacional, regras válidas, modalidade ativa, recursos ou capacidade configurados, contato e políticas publicáveis, proprietário ativo e canal transacional funcional para os fluxos que dele dependam. Configurações da página pública poderão ser salvas como rascunho e publicadas posteriormente em uma versão única. Alterações operacionais de disponibilidade terão confirmação explícita e efeito imediato após persistência.

### 4.3. Gestão de empresas

- Busca, filtros, paginação, criação, edição, arquivamento, suspensão e reativação.
- Tela de detalhes com abas Resumo, Unidades, Configurações, Aparência, Equipe, Plano, Integrações e Auditoria.
- Duplicação de configurações-modelo e criação de nova unidade com regras iniciais copiadas mediante opção explícita. Recursos, membros, clientes e reservas mantêm seus vínculos originais.
- Registro e consulta das alterações de identidade, regras, módulos e estado comercial.
- Estados da empresa `RASCUNHO`, `ATIVA`, `SUSPENSA`, `ARQUIVADA`.
- Suspensão impede novas reservas e entradas na fila, exibindo uma mensagem pública com contato do estabelecimento. A equipe mantém acesso restrito para consultar e concluir ou cancelar compromissos já assumidos, conforme política comercial. A gestão de dados e histórico continua disponível aos perfis autorizados.
- Arquivamento encerra a operação e conserva o histórico conforme a política de retenção. Reativação exige configuração válida.

### 4.4. Planos e mensalidades

- Cadastro de planos, valores mensais em reais, módulos, unidades, funcionários e cotas de mensagens.
- Atribuição e alteração de assinatura por empresa, datas de vigência, próxima cobrança, situação e histórico.
- Estados comerciais `TESTE`, `ATIVA`, `PENDENTE`, `ENCERRADA`. A suspensão operacional é uma decisão explícita regida pela política contratual.
- Registro manual dos pagamentos e exportação do controle financeiro para a Conecta Digital. Cobrança recorrente automatizada poderá ser ativada por integração homologada com provedor de pagamentos.
- Limites de plano aplicados pelo backend e apresentados de forma clara. Reduções de plano exigem resolução prévia de recursos excedentes e preservação de reservas existentes.
- Valores, limites e condições comerciais configuráveis pela Conecta Digital. O sistema começa com planos de teste fictícios somente nos ambientes de demonstração.

## 5. Painel da empresa e dos funcionários

### 5.1. Acesso e equipe

- Login individual, recuperação de senha, logout, MFA para contas administrativas e configurações de sessão.
- Convite vinculado a e-mail, empresa, unidades e função. Link de aceite temporário, de uso único, com verificação do destinatário.
- Quem já possui uma conta poderá aceitar vínculo adicional após autenticação e verificação compatíveis. Quem chega pela primeira vez poderá cadastrar a senha e concluir o aceite.
- Proprietários e gerentes poderão listar, convidar, reenviar, revogar e desativar funcionários dentro das permissões concedidas.
- Estados do convite `PENDENTE`, `ACEITO`, `EXPIRADO`, `REVOGADO`. Convites revogados ou expirados exigem um novo convite.
- A remoção do vínculo tem efeito imediato sobre rotas, dados, sessões delegadas e atualizações operacionais daquela empresa ou unidade.

### 5.2. Dashboard operacional

- Seletor de unidade e data, reservas previstas para hoje, pessoas esperadas, chegadas, atendimentos em andamento, faltas e cancelamentos.
- Próximos horários, alterações recentes, ocupação, fila, alertas de capacidade e mensagens pendentes.
- Indicadores calculados a partir de dados efetivos, com atualização automática e horário da última atualização.
- Atalho para nova reserva, novo bloqueio e entrada manual na fila.

### 5.3. Agenda e reservas

- Visualização diária, semanal, mensal e em lista. Em restaurantes, visão por horário/turno e ambiente. Em serviços, visão por profissional ou recurso.
- Filtros por data, estado, ambiente, profissional, serviço, origem, cliente e unidade.
- Detalhe com nome, contato, quantidade de pessoas ou serviço, horário, duração, recursos, observações, origem, histórico e situação da confirmação.
- Criação manual por funcionários, inclusive reservas recebidas por telefone, presencialmente e por WhatsApp, com indicação da origem.
- Confirmação, alteração de data/hora, troca de recurso, mudança de quantidade, cancelamento com motivo, chegada, início do atendimento, conclusão e falta.
- Reagendamento pela interface de agenda e pelo formulário. Ambos usam as mesmas validações de disponibilidade. Operações iniciadas pelo cliente respeitam prazo e política configurados.
- Alternativa acessível de edição por formulário para toda ação que também possa ser realizada por arrastar e soltar.
- Aviso de conflito quando outro usuário altera uma reserva aberta. Controle de versão no registro e recarregamento do estado atualizado.
- Registro de autor, data, motivo e mudança relevante no histórico. Envio de notificações de criação ou alteração quando configurado.

### 5.4. Gestão de restaurantes e ambientes

- Cadastro de salões, áreas externas e demais ambientes, mesas com identificador, lugares mínimos/máximos, forma, dimensão, posição e situação.
- Editor de mapa de mesas com posicionamento, rotação, agrupamento, zoom e navegação. Disponibilizar uma versão em lista no celular e para teclado.
- Combinação autorizada de mesas para grupos maiores, com capacidade calculada e alocação de todas as mesas componentes.
- Mapa operacional por data e turno, com identificação de mesa livre, reservada, aguardando chegada, ocupada, em preparação e bloqueada. Cor, texto e ícone comunicam o estado.
- Atribuição automática de mesa compatível quando o modo de operação exige controle por mesas. A recepção poderá realocar para outra mesa disponível.
- Capacidade por ambiente e turno, limite de chegadas por intervalo, duração estimada da ocupação, tempo de preparação e tolerância de atraso.
- Alterações de mapa ou desativação de recursos com reservas futuras apresentam os compromissos afetados e exigem resolução antes de produzir conflito.

### 5.5. Gestão de serviços e profissionais

- Cadastro de serviços com nome, descrição, duração, intervalo de preparação, preço informativo opcional, situação e nível de disponibilidade.
- Cadastro de profissionais vinculados a contas e unidades, habilitações por serviço, horários de trabalho, pausas, férias e bloqueios.
- Recursos adicionais, como salas, equipamentos ou estações, vinculáveis ao serviço quando necessários.
- Agendamento com profissional escolhido ou automático entre os disponíveis e habilitados para o serviço.
- Agenda e disponibilidade individual, com bloqueio de conflitos em qualquer unidade em que o mesmo profissional estiver atuando. O profissional compartilha a mesma identidade de recurso exclusivo entre as unidades autorizadas da empresa.
- Serviços e recursos inativos deixam de receber novos agendamentos e mantêm histórico de compromissos existentes.

### 5.6. Horários, políticas e bloqueios

- Horários semanais, turnos, feriados, dias especiais e exceções por data, ambiente, serviço ou profissional.
- Antecedência mínima e máxima para reservar, intervalo entre horários oferecidos, número mínimo/máximo de pessoas, duração e capacidade por turno.
- Prazo de cancelamento e reagendamento pelo cliente, confirmação automática ou manual, prazo de aprovação, lembretes, tolerância de atraso e mensagem de indisponibilidade.
- Bloqueio de data completa, horário, ambiente, mesa, profissional, serviço ou recurso. Motivo interno e, se necessário, mensagem pública segura.
- Prévia dos horários resultantes. Mudanças que afetem reservas futuras exigem tratamento explícito dos conflitos antes de serem efetivadas.

### 5.7. Clientes e relatórios

- Base de clientes por empresa com nome, telefone, e-mail, consentimentos aplicáveis e histórico de visitas/agendamentos.
- Busca, deduplicação e mesclagem autorizada de registros dentro da mesma empresa, mantendo o histórico.
- Histórico de comparecimentos, faltas, cancelamentos, preferências operacionais e observações relevantes ao atendimento.
- Em clínicas, limitar o cadastro aos dados necessários à marcação e ao contato. Prontuários, diagnósticos e informações clínicas pertencem a sistemas específicos.
- Indicadores por unidade e período, volume de reservas, origens, horários de maior demanda, ocupação, atendimentos concluídos, cancelamentos, no-show e desempenho da fila.
- Taxa de no-show calculada sobre compromissos encerrados na categoria correspondente, com denominador documentado. Ocupação calculada por lugares-recursos e tempo disponível conforme modalidade. Estados em aberto ficam identificados.
- Exportação CSV dos dados permitidos, registro de exportações e proteção de fórmulas de planilha.

## 6. Página pública personalizada

### 6.1. Apresentação

- Identidade visual da empresa, logo, capa opcional, nome, localização, contato, horários, informações relevantes e textos personalizados.
- Exibir somente unidades e módulos publicados e disponíveis, com a terminologia adequada ao negócio, como reservar mesa, agendar corte ou marcar consulta.
- Layout responsivo, navegação direta para o formulário, resumo das informações selecionadas e políticas de cancelamento e privacidade acessíveis.
- Seleção de idioma, inicialmente pt-BR, com arquitetura preparada para outros idiomas e fuso exibido de forma inequívoca.
- Nenhum cadastro de conta obrigatório para o cliente final. O acompanhamento da reserva será protegido por verificação do contato ou sessão inicial segura e individual.

### 6.2. Fluxo de reserva de restaurante

1. Selecionar unidade, quando houver mais de uma, e data da visita.
2. Informar quantidade de pessoas e escolher salão ou ambiente, se habilitado.
3. Visualizar e selecionar um horário efetivamente disponível.
4. Informar nome, telefone e/ou e-mail conforme canal exigido e pedido especial opcional.
5. Revisar data, horário, quantidade de pessoas, políticas e condições informadas.
6. Confirmar. O servidor revalida as regras e grava a reserva em uma transação.
7. Exibir comprovante com código, situação e instruções. A notificação transacional será agendada automaticamente.

Se a reserva exigir aprovação, exibir estado pendente, prazo de resposta e instruções. Se ocorrer perda da disponibilidade durante a confirmação, apresentar os novos horários e preservar os dados já digitados que continuem válidos.

### 6.3. Fluxo de agendamento por serviço

1. Selecionar unidade e serviço desejado.
2. Selecionar profissional habilitado ou opção de qualquer profissional disponível.
3. Selecionar data e horário conforme duração, pausas e disponibilidade dos recursos requeridos.
4. Preencher os dados de contato.
5. Revisar serviço, duração, profissional, preço quando divulgado, horário e regras.
6. Confirmar e visualizar comprovante com instruções e situação do agendamento.

### 6.4. Acompanhamento individual

O cliente terá acesso a uma página de gerenciamento da própria reserva com estado atual, dados do compromisso, unidade, instruções e histórico visível pertinente ao atendimento. Poderá cancelar ou reagendar conforme política. A empresa poderá disponibilizar um link de acesso no canal de confirmação.

O código público do comprovante será apenas referência de atendimento. O acesso aos dados completos será concedido mediante sessão de escopo restrito ou verificação do canal registrado. Links de verificação usarão desafios imprevisíveis, de uso único, com expiração, hash armazenado e troca por sessão segura. Proteger os desafios contra registro em logs e telemetria, vazamento por referrer e consumo por pré-visualizadores de links. O cliente poderá solicitar novo acesso por canal verificado sem criar outra reserva. Nenhuma listagem pública de clientes ou reservas estará disponível.

## 7. Motor de disponibilidade e reservas

### 7.1. Modalidades

| Modalidade | Recurso principal | Regra de disponibilidade |
|---|---|---|
| Restaurante por mesas | Mesas e combinações em cada ambiente | Conjunto de mesas livre durante toda a ocupação, lugares suficientes e limites de capacidade respeitados |
| Restaurante por capacidade | Lugares disponíveis no ambiente/turno | Soma simultânea de pessoas dentro da capacidade configurada e limite de chegadas |
| Agendamento individual | Profissional, sala e/ou equipamento | Profissional habilitado e recursos necessários livres durante toda a duração e preparação |

Cada unidade ativa uma modalidade por serviço/fluxo conforme seu segmento. A modalidade de mesas usa alocação real. A modalidade por capacidade permite atribuição operacional posterior quando a empresa optar por trabalhar sem mapa obrigatório.

### 7.2. Regras de cálculo

Para cada consulta, o servidor deverá executar as seguintes verificações.

1. Resolver a empresa, a unidade, a versão das regras em vigor e os módulos ativos.
2. Validar data local, antecedência, horizonte de reservas, tamanho do grupo ou serviço e permissões públicas.
3. Combinar horários semanais com exceções, turnos, feriados, pausas e bloqueios.
4. Gerar horários de início no intervalo configurado e calcular o período completo de ocupação, incluindo preparação e intervalo entre atendimentos.
5. Excluir horários afetados por alocações ativas, capacidade simultânea em qualquer ponto do período e limites de chegadas da faixa.
6. Quando aplicável, selecionar combinações válidas de mesas ou profissionais habilitados e recursos livres. Priorizar a menor combinação suficiente, depois a menor sobra de lugares e um critério estável de desempate. Na seleção automática de profissionais, usar critério configurado e determinístico entre os elegíveis.
7. Retornar apenas os horários oferecidos ao cliente e os dados públicos necessários, indicando o fuso da unidade.

Datas serão armazenadas em `timestamptz` e exibidas no fuso IANA da unidade. A agenda semanal será definida em horários locais. O cálculo precisa tratar turnos após meia-noite e datas com mudança de horário de verão, inclusive horários inexistentes ou ambíguos. Intervalos terão semântica `[início, fim)`, permitindo que um atendimento comece no término do anterior quando nenhum intervalo adicional for exigido.

### 7.3. Concorrência e consistência

- A consulta de horários fornece disponibilidade naquele momento. A confirmação realiza nova verificação dentro de uma transação PostgreSQL antes de gravar.
- Na primeira implementação, serializar as operações que alteram disponibilidade usando um bloqueio transacional da unidade. Quando um profissional ou recurso puder ser compartilhado entre unidades, bloquear também o recurso correspondente em ordem consistente. Reagendamentos entre unidades bloqueiam as unidades envolvidas na mesma ordem.
- Criação, reagendamento, reatribuição, cancelamento, bloqueios, mudanças que afetam disponibilidade, oferta de fila e expiração de alocações seguem o mesmo mecanismo. Use transações curtas e consultas indexadas.
- Cada mesa, profissional ou equipamento exclusivo terá uma alocação por intervalo com restrição de exclusão de sobreposições ativas no banco, usando `tstzrange` e GiST, com extensão compatível para igualdade do identificador. Para capacidade compartilhada, validar os limites simultâneos sob o bloqueio transacional.
- A reserva, alocações de recursos, histórico e eventos de notificação são persistidos numa única transação. Em caso de falha, toda a operação é revertida.
- Ações críticas recebem chave de idempotência vinculada ao escopo, identidade/sessão, operação e conteúdo. Repetições devolvem a resposta registrada. Uma chave repetida com dados diferentes é rejeitada.
- Reagendamento preserva o compromisso original até que a alteração inteira seja concluída com sucesso. Cancelamentos liberam os recursos na mesma transação do novo estado.
- Solicitações pendentes de aprovação, pagamento ou contato terão prazo de expiração definido. Quando estiverem ocupando capacidade, o motor e o processador de expiração liberarão a alocação vencida com segurança.
- Ações da equipe e chamadas públicas obedecem às mesmas restrições físicas e de concorrência. O gestor pode alterar regras operacionais com auditoria e confirmação, respeitando os compromissos existentes.
- Se um atendimento ultrapassar o período planejado, apresentar alerta de conflito e permitir extensão ou realocação segura. O mapa identifica a ocupação real e compromissos planejados.

Referência técnica para intervalos e restrições de exclusão: [PostgreSQL — Range Types](https://www.postgresql.org/docs/current/rangetypes.html).

### 7.4. Estados e ciclo de vida

| Estado | Significado | Ocupa capacidade planejada |
|---|---|---|
| `PENDENTE` | Aguarda confirmação, aprovação ou pagamento quando aplicável, com prazo definido | Sim, enquanto a alocação estiver válida |
| `CONFIRMADA` | Compromisso confirmado | Sim |
| `CHEGOU` | Check-in registrado | Sim |
| `EM_ATENDIMENTO` | Cliente sentado ou serviço iniciado | Sim |
| `CONCLUIDA` | Serviço ou visita finalizada | Até o fim real e intervalo de preparação, quando necessário |
| `CANCELADA` | Compromisso cancelado | — |
| `FALTOU` | No-show registrado após tolerância | — |
| `EXPIRADA` | Prazo de pendência encerrado | — |

```mermaid
stateDiagram-v2
    [*] --> PENDENTE: aprovação requerida
    [*] --> CONFIRMADA: automática
    PENDENTE --> CONFIRMADA
    PENDENTE --> CANCELADA
    PENDENTE --> EXPIRADA
    CONFIRMADA --> CHEGOU
    CONFIRMADA --> CANCELADA
    CONFIRMADA --> FALTOU
    CHEGOU --> EM_ATENDIMENTO
    CHEGOU --> CANCELADA: desistência registrada
    EM_ATENDIMENTO --> CONCLUIDA
```

Reagendamento é uma operação atômica de alteração de horário e alocações, registrada no histórico. O estado resultante segue as regras de confirmação da empresa. A recuperação de uma falta ou outro estado terminal exige operação autorizada de correção com nova validação de disponibilidade e evento de auditoria, preservando o histórico original.

### 7.5. Exemplos de aceite do motor

- Restaurante com mesa de quatro lugares reservada às 19h por 90 minutos deve oferecer aquela mesa novamente a partir das 20h30, acrescida da preparação configurada.
- Uma reserva com duas mesas combinadas bloqueia ambas no período correspondente.
- Um corte de cabelo de 45 minutos com pausa de cinco minutos ocupa 50 minutos do profissional. Uma sala adicional, se exigida, também precisa estar livre.
- Uma capacidade de dez pessoas com oito já presentes/reservadas simultaneamente só admite mais duas nesse intervalo, observadas as demais regras.
- Duas solicitações simultâneas para a última vaga resultam em uma alocação válida e uma resposta de indisponibilidade.

## 8. Lista de espera digital

Módulo próprio, ativado por empresa/unidade, utilizável por link público, QR Code e recepção.

- Cliente informa nome, contato, grupo ou serviço, unidade e ambiente/profissional quando aplicável.
- O sistema registra entrada, horário, situação, posição estimada e previsão calculada a partir de dados operacionais ou estimativa informada pela recepção.
- Ordenação por chegada dentro do grupo de compatibilidade. A recepção poderá priorizar outra inscrição por regra permitida, com motivo e histórico visível à gestão.
- A página individual mostra somente a própria inscrição, posição estimada, instruções e possibilidade de desistir.
- Estados `AGUARDANDO`, `CHAMADO`, `ATENDIDO`, `DESISTIU`, `EXPIRADO`, `CANCELADO`.
- Ao chamar, reservar temporariamente o recurso/capacidade compatível pelo prazo configurado, em transação protegida pelo mesmo motor. Enviar aviso quando configurado e exibir instruções de comparecimento.
- Ao atender, converter a oferta em reserva ou atendimento vinculado à inscrição, preservando horário e histórico. Ao expirar ou desistir, liberar o recurso uma única vez e disponibilizá-lo para a operação.
- Dashboard da fila com pessoas aguardando, tempo médio calculado, chamados válidos, desistências e atendimentos. Atualizações automáticas e histórico.

## 9. Notificações e integrações

### 9.1. Mensageria transacional

- E-mail para convites, recuperação de conta, confirmações, alterações e cancelamentos.
- WhatsApp pela API oficial para confirmação de reserva, lembrete, reagendamento, cancelamento e chamada da fila, quando habilitado e homologado.
- Modelos por empresa e idioma, campos dinâmicos permitidos, horários de envio e lembretes configuráveis. Mensagens transacionais e consentimentos de marketing serão geridos por finalidades distintas.
- Contador real de mensagens, vínculo com empresa/unidade/compromisso, rastreamento de tentativa e estados `PENDENTE`, `PROCESSANDO`, `ENVIADA`, `ENTREGUE` quando confirmado pelo provedor e `FALHOU`.
- Usar uma outbox persistida na mesma transação do evento de negócio. Um worker processará a fila com deduplicação, tentativas limitadas, backoff e registro de falhas definitivas. Reservar cada tarefa com bloqueio ou lease temporário, recuperar tarefas após falha do worker e usar idempotência do provedor quando suportada. Respostas ambíguas de envio exigem reconciliação para limitar duplicações. Envio ao provedor ocorrerá fora da transação de reservas.
- Revalidar o estado e a versão do compromisso antes de cada lembrete. Reagendamentos substituem lembretes anteriores e cancelamentos invalidam lembretes programados. Tratar falhas, callbacks duplicados e respostas fora de ordem.
- Quando um canal falhar, usar o canal alternativo autorizado e configurado após avaliar o estado da entrega anterior. A reserva permanece registrada e o painel indica a falha da comunicação.
- Configurar credenciais de mensageria no servidor, verificar remetentes e templates conforme o provedor. Cada empresa visualiza o estado de sua própria integração e seu consumo. Os estados reais de entrega dependem dos retornos autenticados do provedor.

Referência: [Meta — WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview).

### 9.2. Integrações opcionais do produto

| Integração | Requisito |
|---|---|
| Link público e QR Code | Obrigatório na versão inicial, pronto para sites e canais externos |
| Google/Maps | Integração direta de reservas condicionada à elegibilidade, aprovação e disponibilidade da API. Usar link público nos perfis durante a implantação |
| Pré-pagamento ou caução | Módulo opcional para eventos, grupos e serviços, com provedor homologado |
| Cobrança SaaS recorrente | Módulo opcional para automatizar os pagamentos dos planos |
| Outros canais e APIs de parceiros | Versões posteriores, mediante contrato e autorização por empresa |

Se o módulo de pagamentos for ativado, o valor, a moeda e a regra de cobrança vêm das configurações do servidor. Usar checkout gerenciado pelo provedor, reserva de capacidade temporária enquanto o pagamento estiver pendente, validação de webhook assinado e idempotência por evento. Somente a confirmação verificada pelo servidor libera o estado de pagamento aprovado. Pagamento tardio após expiração exige fluxo de reconciliação, nova confirmação de disponibilidade ou estorno conforme a política definida. Registrar valores em centavos de real ou tipo decimal apropriado. Dados de cartão ficam no provedor.

## 10. Banco de dados

Utilizar PostgreSQL gerenciado pelo Supabase em um projeto dedicado à plataforma. Os ambientes de desenvolvimento, homologação e produção terão bases e credenciais próprias. O banco será relacional, com UUIDs, chaves estrangeiras, constraints, migrations versionadas e RLS.

### 10.1. Modelo lógico de dados

As tabelas abaixo representam entidades e campos essenciais para guiar as migrations. Os identificadores técnicos poderão ser ajustados durante a modelagem física, preservando relações e invariantes.

| Entidade | Campos principais / finalidade |
|---|---|
| `organizations` | `id`, `slug`, nome, segmento, estado, contatos, timestamps |
| `locations` | organização, slug, nome, endereço, fuso, estado e modalidade |
| `profiles` | vínculo à identidade autenticada, nome e preferências de conta |
| `platform_roles` | usuário, papel de plataforma, estado e concessão auditada |
| `memberships` | usuário, organização, papel e estado do vínculo |
| `membership_locations` | vínculo, unidade e permissões de escopo |
| `invitations` | organização, e-mail normalizado, papel, unidades, token protegido, validade e estado |
| `organization_settings` / `location_settings` | políticas, preferências, confirmação e regras padrão e locais |
| `public_page_versions` | organização/unidade, tema, textos, arquivos, versão, rascunho/publicação |
| `slug_aliases` | escopo, slug antigo, destino e situação de redirecionamento |
| `plans` / `plan_features` | planos, valores, módulos, limites e vigências |
| `subscriptions` / `subscription_events` | organização, plano, período, situação, cobrança e histórico |
| `areas` | organização, unidade, nome, modalidade, capacidade e estado |
| `resources` | organização, unidade quando fixo, tipo, capacidade, vínculo profissional, estado |
| `floor_layouts` / `floor_items` | ambientes, versão, recursos e geometria do mapa |
| `table_combinations` / `table_combination_members` | agrupamentos autorizados de mesas e componentes |
| `professionals` / `professional_locations` | profissional, conta quando existir, organização e unidades de atuação |
| `services` / `service_resources` | serviço, duração, preparação, preço, unidades e recursos necessários |
| `professional_services` | habilitações entre profissional e serviço por unidade |
| `opening_hours` / `resource_schedules` | dias, intervalos locais, vigência, serviço/recurso quando aplicável |
| `capacity_rules` | turno, local, ambiente, total simultâneo, chegadas máximas, duração e restrições |
| `availability_exceptions` | intervalo, unidade/recurso/serviço, tipo, alteração ou bloqueio e motivo |
| `customers` / `customer_contacts` | organização, identificação, contatos normalizados e preferências |
| `customer_consents` | finalidade, versão, concessão ou revogação, data e canal |
| `reservations` | organização, unidade, cliente, modalidade, área/serviço, início, fim, quantidade, origem, estado, política aplicada, prazo e versão |
| `reservation_allocations` | organização, unidade, reserva ou oferta, recurso exclusivo/área, intervalo, quantidade, estado de ocupação |
| `reservation_events` | reserva, autor/origem, estado anterior/novo, alterações, motivo e data |
| `waitlist_entries` | organização, unidade, cliente, área/serviço, grupo, situação, entrada/prioridade/chamada, prazo e reserva vinculada |
| `customer_access_challenges` / `customer_sessions` | escopo da reserva ou fila, verificação, validade, consumo e revogação |
| `notification_templates` / `integration_settings` | organização/unidade, canal, modelo, estado e referência de credencial protegida |
| `notification_outbox` / `notification_deliveries` | evento, destinatário autorizado, canal, versão, prazo, tentativas, estado e referência externa |
| `payments` / `webhook_events` | quando o módulo estiver ativo, referências do provedor, valores, estado e deduplicação |
| `idempotency_requests` | identidade/sessão, organização, operação, chave, hash do conteúdo, resultado e validade |
| `audit_logs` / `support_sessions` | ator, empresa/unidade, ação, objeto, escopo, motivo, data, identificador de correlação e resultado |

### 10.2. Relacionamentos centrais

```mermaid
erDiagram
    ORGANIZATION ||--o{ LOCATION : possui
    ORGANIZATION ||--o{ MEMBERSHIP : autoriza
    PROFILE ||--o{ MEMBERSHIP : integra
    ORGANIZATION ||--o{ CUSTOMER : possui
    ORGANIZATION ||--o{ SUBSCRIPTION : contrata
    LOCATION ||--o{ RESOURCE : disponibiliza
    LOCATION ||--o{ RESERVATION : recebe
    CUSTOMER ||--o{ RESERVATION : solicita
    RESERVATION ||--o{ ALLOCATION : ocupa
    RESOURCE o|--o{ ALLOCATION : compoe
    RESERVATION ||--o{ RESERVATION_EVENT : registra
    LOCATION ||--o{ WAITLIST_ENTRY : organiza
    CUSTOMER ||--o{ WAITLIST_ENTRY : solicita
    WAITLIST_ENTRY o|--o| RESERVATION : converte
```

O diagrama destaca o domínio principal. Recursos móveis, ofertas de fila, profissionais e unidades de atuação terão os relacionamentos adicionais descritos no modelo lógico.

### 10.3. Restrições e isolamento

- Toda tabela com dados de negócio terá `organization_id` e `location_id` quando o dado depender da unidade. Relações críticas usam chaves estrangeiras compostas para impedir associação entre organizações diferentes, incluindo reservas, clientes, recursos, serviços, arquivos e equipe.
- Chaves únicas para slugs de empresas, slugs por empresa, vínculos de usuário, identificadores públicos de referência, eventos externos e chaves de idempotência conforme o escopo.
- `CHECK` para quantidades positivas, intervalos válidos, valores monetários válidos, combinações de campos permitidas e estados pertinentes. Transições são realizadas por operações autorizadas e transacionais.
- Índices nas chaves estrangeiras, vínculos usados em RLS, `organization_id + location_id + starts_at`, estados e prazos de processamento, contatos normalizados, alocações e filas de notificações. Validar os planos das consultas representativas com dados de teste.
- RLS em todas as tabelas da aplicação, inclusive internas. Políticas e grants específicos de leitura, inserção, atualização e exclusão, conforme papel e organização. Testar as views, RPCs, funções e storage, e aplicar `FORCE ROW LEVEL SECURITY` onde adequado ao papel de execução.
- Identidades distintas para migrations, execução, tarefas e administração. O backend aplicará o contexto autenticado por operação ou transação com papel sem `BYPASSRLS`. Operações públicas receberão permissões mínimas em funções/camada privada com validação explícita de escopo e parâmetros. Capacidades administrativas do Supabase permanecem restritas a operações específicas do servidor.
- Eventos históricos e auditoria usam gravação controlada de forma que a equipe operacional possa consultar os eventos autorizados, com integridade contra edição arbitrária.
- Alterações estruturais por migrations revisadas e testadas. Seeds fictícios reproduzíveis no ambiente local. Conexões TLS e pooling compatível com a execução serverless.

Referências: [Supabase — Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) e [Supabase — Connection Pooling](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits).

## 11. Arquitetura técnica

| Camada | Tecnologia proposta |
|---|---|
| Aplicação web | Next.js (App Router), React e TypeScript em modo estrito |
| Interface | Tailwind CSS, componentes acessíveis reutilizáveis e biblioteca de calendário/agenda compatível |
| Backend | Route Handlers e ações de servidor, serviços de domínio e camada de dados server-only |
| Banco | PostgreSQL/Supabase, migrations SQL, conexão com pooling e transações |
| Autenticação | Supabase Auth com sessão gerenciada no servidor, convites e MFA, condicionado à garantia do rate limit obrigatório |
| Arquivos | Supabase Storage, assets validados de identidade visual e arquivos privados autorizados |
| Atualização operacional | Polling autenticado e focado na unidade, com opção de Realtime privado quando configurado e testado |
| Tarefas assíncronas | Outbox PostgreSQL, worker e agendador gerenciado para expiração e notificações |
| Mensagens | Provedor de e-mail transacional e WhatsApp Business Platform |
| Hospedagem | Vercel para a aplicação, worker em serviço compatível com a execução das tarefas e Supabase para persistência |
| Testes | Vitest ou equivalente, integração com PostgreSQL real isolado e Playwright para fluxos completos |

Usar versões estáveis e compatíveis, fixadas em lockfile. A implementação deverá ser modular, com responsabilidade separada entre autenticação, autorização, empresas, configuração, clientes, disponibilidade, reservas, recursos, fila, notificações, planos e auditoria. O código de disponibilidade e as regras de transição devem ser compartilhados pelos fluxos público, operacional e assíncrono.

Estrutura inicial sugerida

```text
src/
  app/                 # Rotas públicas, administrativas e APIs
  components/          # Design system, formulários, calendário e mapa
  features/            # Interfaces e fluxos por domínio
  server/
    auth/
    authorization/
    organizations/
    availability/
    reservations/
    waitlist/
    notifications/
    billing/
    db/
    audit/
  shared/              # Contratos, validação e tipos compartilhados
supabase/
  migrations/
tests/
  integration/
  e2e/
```

### 11.1. Contratos essenciais da API

| Operação | Rota representativa | Acesso |
|---|---|---|
| Configuração pública | `GET /api/v1/public/{empresa}/{unidade}` | Público, somente configuração publicada |
| Disponibilidade | `GET /api/v1/public/{empresa}/{unidade}/availability` | Público, com limites e validação |
| Nova reserva | `POST /api/v1/public/{empresa}/{unidade}/reservations` | Público, proteção contra abuso e idempotência |
| Solicitar/verificar acesso | `POST /api/v1/public/access/request` e `/verify` | Desafio vinculado à reserva/fila e ao contato |
| Gerenciar reserva própria | `GET /api/v1/customer/reservations/{id}` e `POST .../cancel`, `POST .../reschedule` | Sessão de cliente restrita ao objeto |
| Entrar na fila | `POST /api/v1/public/{empresa}/{unidade}/waitlist` | Público, proteção contra abuso |
| Acompanhar fila | `GET /api/v1/customer/waitlist/{id}`, `POST .../leave` | Sessão de cliente restrita ao objeto |
| Administração de empresas | `/api/v1/admin/organizations` | Super Admin |
| Planos e assinaturas | `/api/v1/admin/plans`, `/api/v1/admin/subscriptions` | Super Admin |
| Gestão de equipe | `/api/v1/organizations/{id}/memberships`, `/invitations` | Papéis autorizados e escopo validado |
| Operação da unidade | `/api/v1/locations/{id}/reservations`, `/waitlist`, `/resources`, `/settings` | Conta autenticada, papel e unidade válidos |
| Receber eventos do provedor | `POST /api/v1/webhooks/{provider}` | Assinatura e escopo de integração verificados |
| Processamento agendado | Operações internas de notificação e expiração | Identidade dedicada de serviço |

Validar payloads com schemas de tipos em tempo de execução e retornar campos permitidos para cada público. Padrão de erros com código de domínio, mensagem utilizável e identificador de correlação, sem informações internas. Usar HTTP 400/422 para dados inválidos, 401/403/404 conforme autenticação e autorização, 409 para conflito de estado/disponibilidade e 429 para limites. Usar paginação, ordenação permitida e limites máximos nas listagens. Requisições autenticadas com cookies terão proteção CSRF nas mudanças de estado.

### 11.2. Atualização e recuperação operacional

Atualizar automaticamente os painéis enquanto estiverem em uso, com reconsulta após mutations, ao recuperar foco e reconectar. O fallback por polling autenticado deve funcionar com latência operacional proposta de até dez segundos em condições normais. Uma implementação Realtime poderá reduzir essa latência usando canais privados, eventos mínimos sem dados pessoais e autorização ativa por unidade. A reconsulta ao backend permanece a fonte de verdade. A sessão revogada perde acesso às consultas e aos eventos.

## 12. Design e experiência de uso

### 12.1. Processo obrigatório no Figma (`$design`)

Antes de implementar os layouts, criar o arquivo editável **Plataforma de Reservas e Agendamentos — Conecta Digital** no Figma Design. Trabalhar com estilos, componentes, variantes, grid, auto layout e tokens de cor, tipografia, espaço, borda, sombra e estados. Usar o conector com `figma:figma-create-new-file` e `figma:figma-use`. Consultar os frames na implementação com `figma:figma-design-to-code` e comparar as telas renderizadas com eles.

**Referência visual criada:** [Conecta Reservas · Plataforma multiempresa (Figma)](https://www.figma.com/design/TK5iXtqXi4hyw6e7nWhQwM?node-id=4-1666). O arquivo reúne 51 telas editáveis, fundamentos visuais e os fluxos de prototipagem nas três páginas disponíveis no plano Starter. As empresas, métricas, horários e informações exibidos nas telas são ilustrativos. Inspiraram a composição dos indicadores e do calendário os padrões [Admin Dashboard Cards](https://21st.dev/@wrapcoders/components/admin-dashboard-cards) e [Appointment Picker Calendar](https://21st.dev/@shadcnspace/components/calendar-03).

Páginas do arquivo Figma

1. Fundamentos e componentes, incluindo tema claro, contrastes, tipografia e regras de personalização.
2. Super Admin, incluindo dashboard, lista de empresas, cadastro/implantação, detalhes, planos, equipe e auditoria.
3. Painel operacional, incluindo login, dashboard, agenda, detalhes, criação manual, mapa, profissionais, fila, clientes, relatórios e configurações.
4. Reserva pública, incluindo seleção de unidade, data, serviço/grupo, horário, dados, revisão, confirmação, conflito, gerenciamento e fila.
5. Protótipo navegável dos fluxos de cadastrar empresa, convidar funcionário, realizar reserva, atender cliente e entrar na fila.

Criar versões desktop (1440 px), tablet (768–1024 px) onde relevante e mobile (390 px), com verificação adicional a 320 px. Incluir estados vazios, carregamento, erro, sucesso, indisponibilidade, sessão expirada, permissões e conexão interrompida.

### 12.2. Direção visual

- Super Admin com navegação lateral, cabeçalho compacto, filtros, tabelas legíveis e indicadores reais. Aplicar composição de leitura rápida (padrão F) para conteúdo denso.
- Painel operacional com destaque para a agenda do dia, ações frequentes, estado dos compromissos e ocupação. Densidade visual apropriada a uma recepção que utiliza o sistema continuamente. Mapa em área ampla, acompanhado de lista e detalhes contextuais.
- Identidade administrativa coerente com a Conecta Digital, definida no Figma. Sugestão inicial de tipografia Instrument Sans ou Geist, paleta neutra e cor de destaque da marca. Usar contraste e espaçamento consistentes, componentes de cantos moderados e ícones funcionais.
- Página pública com composição de foco no conteúdo em coluna única no celular e formulário com resumo contextual em desktop. Priorizar seleção de data/horário e ação de confirmação. Capa e logo opcionais, com estilos adaptados a cada empresa dentro dos limites de acessibilidade.
- Personalização por tokens permitidos, fontes, logo, favicon, capa, textos e informações comerciais. Prévia e publicação controladas. O tema da empresa preserva a distinção semântica de sucesso, aviso e erro.
- Operação com teclado e toque, rótulos visíveis, foco, contraste compatível com WCAG AA, mensagens anunciadas por tecnologias assistivas e alternativas a interações de arrastar. Estados são comunicados por texto além de cor.
- Caso seja desenvolvida uma homepage institucional da plataforma, aplicar o carrossel de abertura da skill `$design`: imagens de ponta a ponta, avanço automático em ciclo, somente duas setas manuais visíveis e reinício do intervalo após interação. Manter a ação principal na seção seguinte. As rotas de reserva e os painéis são interfaces transacionais com acesso direto às tarefas.

### 12.3. Animações (`$animacoes`)

O movimento deverá comunicar estado, continuidade e resposta da interface. Os efeitos abaixo são candidatos para validação nas demonstrações da skill e na prévia real.

| Componente | Movimento pretendido | Resultado funcional |
|---|---|---|
| Menu lateral e navegação móvel | Expansão e recolhimento rápidos, indicador de seção ativa | Orientar a navegação, preservar foco |
| Abas e filtros | Transição discreta de seleção | Indicar a visualização aplicada |
| Fluxo de reserva em etapas | Transição curta de conteúdo e indicador de progresso acessível | Demonstrar avanço ou retorno preservando preenchimento |
| Calendário e horários | Destaque de data/horário selecionado e atualização visual discreta | Comunicar seleção e mudanças na disponibilidade |
| Diálogos e detalhes laterais | Entrada e saída curtas | Contextualizar abertura e fechamento |
| Botões de confirmação | Estado de processamento baseado na operação, seguido de feedback de resultado | Evitar envio duplicado e indicar resposta real |
| Carregamento/vazio | Skeleton de dimensões estáveis ou feedback contextual | Preservar layout e informar espera |
| Fila e mapa | Atualização suave de estado, sem reposicionamento inesperado | Facilitar acompanhamento da operação |
| Tabelas e ações frequentes | Controles estáveis, feedback breve de sucesso/erro | Manter legibilidade e produtividade |

Antes da implementação visual, consultar as demos pertinentes da skill, testar alternativas e registrar a escolhida para cada componente. Aplicar rolagem suave nos links de navegação para âncoras da mesma página, mantendo `#id`, histórico, teclado e compensação do cabeçalho fixo. Respeitar `prefers-reduced-motion`, preservar foco, evitar atraso artificial no formulário e usar estados de carregamento vinculados às operações reais. Reavaliar todos os efeitos em desktop, celular, toque, teclado e movimento reduzido.

## 13. Segurança e privacidade (`$seguranca`)

A aplicação manipula dados pessoais, compromissos, contas e múltiplas organizações. Adotar como alvo de verificação o OWASP ASVS nível 2, incluindo controles adicionais relevantes à administração privilegiada, integrações e integridade de reservas. Aplicar a skill pessoal `$seguranca` desde a arquitetura, percorrendo controles técnicos, complementares e avançados durante o desenvolvimento.

### 13.1. Fronteiras e controles

| Risco / superfície | Proteção exigida |
|---|---|
| Acesso cruzado entre empresas, unidades e clientes | Autorização por papel, organização, unidade, objeto e campo em todas as operações. RLS, grants mínimos e chaves de relação compostas como defesa adicional |
| Rotas administrativas e elevação de privilégio | Sessão verificada no servidor, MFA, reautenticação em operações críticas, associação ativa e auditoria. Campos de perfil editáveis jamais definem autoridade |
| Tomada de conta | Verificação de identidade, senha forte com hash adaptativo e salt pelo provedor, MFA administrativo, convite e recuperação temporários de uso único, revogação e proteção contra enumeração |
| Força bruta e bots | Limite obrigatório de login, limites específicos de recuperação, convites e OTP, reservas, buscas, fila, uploads e mensagens. Desafio antibot verificado no servidor conforme risco |
| Confirmações fabricadas e concorrência | Motor compartilhado no servidor, transação, locks, restrições, idempotência, validação de transições e webhooks autenticados |
| Injeção, validação e conteúdo personalizado | Validação server-side de tipos, campos, valores e URLs, consultas parametrizadas, escape contextual e sanitização quando necessária. Personalização restrita a valores e formatos permitidos |
| Sessão e origens | Cookies `Secure`, `HttpOnly`, `SameSite`, escopo mínimo, expiração, renovação e revogação. Proteção CSRF, validação de origem e política CORS restrita |
| Segredos | Variáveis privadas e secret manager. Separação entre ambientes e identidades. Verificação de código, Git, bundle, source maps, HTML, rede e logs |
| Upload de logotipo e capa | Autorizar por organização, detectar tipo pelos bytes, validar com parser, reencodificar imagens, limitar dimensões/tamanho, nomes seguros e storage com políticas por objeto |
| Cache, APIs e exportações | Respostas mínimas, dados privados fora de cache compartilhado, segurança de CSV, paginação, restrição de campos e erros sem detalhes internos |
| Webhooks, workers e integrações | Assinatura, credenciais de menor privilégio, idempotência, limite de carga, proteção contra replay, timeouts e destinos de rede permitidos |
| Hospedagem e dependências | HTTPS, TLS interno, CSP, proteção contra framing, HSTS em domínio validado, nosniff, Referrer-Policy, Permissions-Policy, dependências e CI/CD revisados, logs e backups protegidos |

### 13.2. Rate limit de autenticação

Aplicar no ponto real de autenticação o máximo de **cinco tentativas em qualquer janela móvel de 60 segundos**, por conta normalizada e por origem efetiva confiável, com contadores independentes, atômicos e compartilhados entre instâncias. A sexta tentativa deve receber HTTP 429 ou bloqueio equivalente e orientação de espera. Adotar mensagens equivalentes para contas existentes e inexistentes.

A autenticação proposta será intermediada pelo backend, com credenciais do provedor mantidas no servidor e configuração que impeça o contorno pelo endpoint direto. Antes de adotar Supabase Auth em produção, verificar os limites e os mecanismos oficialmente suportados pelo provedor. Se o serviço gerenciado escolhido permitir um caminho direto sem o limite obrigatório, ajustar a configuração/arquitetura de autenticação para garantir a regra. Testar rotas alternativas, acesso direto, paralelismo, mais de uma instância, expiração da janela e proteção de OTP, recuperação e convites.

Referência: [Supabase — Auth Rate Limits](https://supabase.com/docs/guides/auth/rate-limits).

### 13.3. Dados pessoais e ciclo de vida

- Aplicar os controles compatíveis com a LGPD, com definição dos responsáveis pelo tratamento, finalidades, acesso, bases aplicáveis e prazos de retenção documentados para a operação real.
- Coletar somente dados necessários a contato e prestação do atendimento. Cada empresa poderá acessar os dados de seus clientes dentro das permissões.
- Proteger informações em trânsito, em repouso e, onde necessário, ao nível de campo. Separar logs técnicos de informações pessoais, com acesso restrito, mascaramento e identificação de eventos por IDs.
- Implementar rotinas autorizadas de consulta, correção, exportação, anonimização e exclusão conforme políticas e obrigações aplicáveis. Aplicar retenção também em desafios, filas de mensagens, logs, arquivos e backups.
- Publicar termos de uso e política de privacidade coerentes com o tratamento efetivo e regras da empresa. Coletar aceite/consentimento conforme a finalidade e registrar a versão comunicada. Textos reais e prazos de retenção serão confirmados antes da ativação em produção.

### 13.4. Revisão obrigatória ao concluir o desenvolvimento

Executar integralmente a revisão final da skill `$seguranca`, incluindo seus 20 controles, 14 cenários de abuso, verificações complementares e aprofundadas aplicáveis. Mapear todos os requisitos do nível ASVS escolhido nos 17 capítulos, com versão, ID, superfície, proteção, resultado e evidência. Classificar cada item como Verificado, Corrigido e retestado, Pendente ou Não aplicável com motivo.

Usar contas e empresas A/B em ambiente controlado para verificar acesso direto a `/admin`, APIs, RLS, troca de IDs, data API, campos adulterados, elevação de papel, revogação, cache, arquivos, CSRF, injeções, abuso de reservas, concorrência, replay de convites, pagamentos e webhooks quando ativos, segurança de mensagens, dependências e segredos. Inspecionar configurações reais do ambiente de publicação, certificados, headers, armazenamento, logs, backups e identidades de serviço. Corrigir achados, buscar variantes e repetir testes negativos e fluxos legítimos.

Registrar as evidências e as pendências concretas. A verificação de segurança da implementação ocorrerá após o desenvolvimento e será reavaliada no ambiente efetivamente publicado. [OWASP ASVS](https://github.com/OWASP/ASVS/tree/v5.0.0/5.0/en).

## 14. Requisitos operacionais e de qualidade

- Persistência real do estado no banco. Usuários devem recuperar compromissos, configurações e histórico após fechar ou atualizar o navegador.
- Consultas paginadas, índices, imagens comprimidas, carregamento modular e cache restrito a conteúdo público seguro. Preservar estabilidade visual durante atualizações.
- Metas iniciais propostas de resposta p95 de até 1,5 s nas consultas públicas de disponibilidade e até 2 s nas operações de reserva sem envio de mensagens, sob carga representativa definida em homologação. Medir a latência do backend, do banco e da atualização dos painéis.
- Logs estruturados e alertas para indisponibilidade, erros de autenticação, falhas de conexão, fila atrasada, conflitos anormais, webhooks e cotas de mensagens. Respostas ao usuário trazem instruções para recuperação e referência de suporte.
- Backups automáticos, acesso restrito, recuperação testada em ambiente isolado e metas de perda de dados e tempo de recuperação formalizadas conforme plano de infraestrutura escolhido.
- Ambientes local, homologação e produção isolados. Usar dados fictícios em testes, configuração controlada de limites e remetentes de teste. Migrations verificadas, rollback ou correção progressiva planejada e tratamento de falhas parciais.
- HTTPS obrigatório na publicação, configuração de domínio, redirecionamentos, TLS, ausência de conteúdo misto e verificação do endereço público. Conferir favicon, termos, privacidade e navegação em desktop e mobile.
- Acessibilidade de login, formulários, calendário, mapa, tabelas, diálogos e notificações. Testar teclado, leitores de tela quando disponíveis, contraste, zoom, touch e estados de movimento reduzido.

## 15. Etapas de desenvolvimento

| Etapa | Entregáveis e condição de conclusão |
|---|---|
| 1. Fundação visual e técnica | Figma editável das três interfaces, protótipos dos fluxos, stack, estrutura de projeto, modelo relacional, ameaça e matriz de autorização |
| 2. Autenticação e multiempresa | Banco e migrations, primeiro Super Admin, login, MFA, convites, empresas, unidades, isolamento RLS e testes de autorização |
| 3. Administração e personalização | Cadastro/implantação completa, planos, equipe, configuração de marca, prévia, publicação, links e QR Codes |
| 4. Motor e página pública | Horários e bloqueios, modos restaurante e profissional, transações, confirmação e gerenciamento individual |
| 5. Operação das empresas | Dashboard, agenda, gestão de reservas manuais, mapa de mesas, profissionais, check-in, histórico e permissões operacionais |
| 6. Fila, mensageria e relatórios | Fila digital completa, outbox, e-mail, WhatsApp homologado quando disponível, CRM operacional, relatórios e controle comercial |
| 7. Integrações habilitadas | Pré-pagamento, cobrança recorrente e canais externos que forem contratados, com testes reais em sandbox e controles de integridade |
| 8. Homologação e entrega | Build, lint, typecheck, testes, revisão completa de segurança, correções, testes responsivos, documentação operacional, deploy autorizado e conferência do ambiente real |

As etapas 1 a 6 compõem o escopo funcional principal. A etapa 7 adiciona funcionalidades dependentes de contratação e aprovação dos serviços externos. A etapa 8 valida os módulos efetivamente entregues e registra integrações condicionadas a recursos externos.

## 16. Critérios de aceite e testes de ponta a ponta

| ID | Cenário | Evidência esperada |
|---|---|---|
| AC-01 | Super Admin cadastra um restaurante e uma barbearia | Duas empresas e unidades persistidas, temas próprios e links públicos distintos gerados sem mudança de código |
| AC-02 | Publicação de página personalizada | Rascunho visualizado, tema publicado, página correta aberta pelo botão do site e QR Code |
| AC-03 | Convite de proprietário e recepcionista | Aceite válido estabelece o vínculo correto. Convite expirado/revogado é recusado. Equipe acessa o painel permitido |
| AC-04 | Isolamento entre duas empresas | Consulta e mutation diretas com identificadores da outra empresa são recusadas, inclusive exportações e storage, e RLS impede acesso indevido |
| AC-05 | Reserva pública de restaurante | Escolhas válidas, código de confirmação, capacidade alocada e nova reserva exibida na agenda da unidade |
| AC-06 | Agendamento público com profissional | Serviço correto, profissional habilitado, duração e recursos alocados, horários conflitantes removidos da oferta |
| AC-07 | Última vaga disputada em paralelo | Uma confirmação válida, uma indisponibilidade tratada, nenhuma capacidade excedida |
| AC-08 | Reenvio ou falha durante confirmação | Chave idempotente retorna a reserva original. Transação falha integralmente quando ocorre erro de gravação |
| AC-09 | Reagendamento e cancelamento | Alocações alteradas/liberadas atomicamente, histórico persistido, regra de prazo respeitada e mensagem enfileirada |
| AC-10 | Datas e intervalos especiais | Bloqueio, feriado, pausa, turnos após meia-noite, fusos e duração com preparação geram horários corretos |
| AC-11 | Mapa e mesas combinadas | Recursos disponíveis e ocupados correspondem à agenda, agrupamentos alocam todos os elementos e alterações conflitantes exigem resolução |
| AC-12 | Fluxo de atendimento | Recepção registra chegada, início, conclusão ou falta dentro das transições autorizadas e indicadores respondem aos eventos |
| AC-13 | Fila digital | Entrada, consulta individual, chamada com oferta temporária, atendimento ou expiração, liberação de recurso e estado persistido |
| AC-14 | Notificações | Evento persistido, envio por canal homologado, callbacks deduplicados, falha visível, lembrete obsoleto invalidado |
| AC-15 | Bloqueio de login e credenciais | Sexta tentativa na janela bloqueada por conta e origem, inclusive acesso direto. MFA e revogação funcionam |
| AC-16 | Suspensão de empresa | Página recusa novas solicitações, equipe trata compromissos existentes conforme a política e histórico permanece disponível |
| AC-17 | Relatórios e planos | Indicadores derivados dos registros, filtros corretos, exportações sanitizadas e módulos/limites efetivos no servidor |
| AC-18 | Acesso do cliente | Apenas titular verificado/sessão restrita consulta e gerencia a reserva. Código público funciona como referência de atendimento |
| AC-19 | Interface e animações | Comparação com Figma, fluxos em desktop/mobile, teclado, toque, foco, mensagens e movimento reduzido, sem falhas de layout |
| AC-20 | Segurança e disponibilidade operacional | Revisão da skill com evidências, teste de recuperação, dependências revisadas, fluxos legítimos e negativos retestados |
| AC-21 | Pagamentos quando ativados | Valor validado no servidor, evento falso recusado, webhook legítimo processado uma vez, expiração e reconciliação tratadas |

## 17. Entregáveis e decisões de implantação

- Arquivo Figma editável, componentes, protótipos e ligação dos frames à implementação.
- Código fonte funcional da aplicação, esquema do banco, migrations e configurações de ambiente sem segredos.
- Três interfaces integradas ao banco real, fluxos públicos, autenticação, permissões e operação persistente.
- Seeds fictícios de restaurante e negócio de agendamento de serviços para demonstrar a implantação multiempresa.
- Instruções de execução e administração, criação segura do primeiro Super Admin, cadastro de empresas, convites, operação, configuração dos canais, manutenção e recuperação.
- Testes reproduzíveis, relatório de homologação e revisão de segurança com evidências dos ambientes verificados.
- Definir durante a implantação o domínio definitivo, plano e região da infraestrutura, remetentes, provedor de mensagens, condições comerciais, identidade visual da plataforma e políticas reais das empresas. Integrações sujeitas a aprovação ou contratação serão registradas com seu estado efetivo.

### Referências para implementação

- Skills locais `$design`, `$animacoes`, `$seguranca`, `$banco-de-dados`, `$supabase`, `$supabase-postgres-best-practices` e `$desenvolvimento`.
- [Next.js — Data Security](https://nextjs.org/docs/app/guides/data-security)
- [PostgreSQL — Documentação](https://www.postgresql.org/docs/current/)
- [Supabase — Documentação](https://supabase.com/docs)
- [OWASP API Security](https://owasp.org/www-project-api-security/)

O projeto estará funcional quando o Super Admin puder cadastrar e publicar uma empresa real, habilitar seus funcionários e receber uma reserva por meio de seu link público, com disponibilidade correta e atendimento integral pelo painel da empresa. Os critérios de aceite devem ser demonstrados no ambiente de homologação e os controles de produção verificados na implantação autorizada.
