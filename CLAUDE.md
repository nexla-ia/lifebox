# LifeBox

Sistema de pedidos e gestão para a LifeBox Foods (meal prep semanal, região de
Boston). Fornecedor: Nexla Automação e IA.

## Fontes de verdade, nesta ordem

1. **`docs/LIFEBOX_PROJECT.md`** — documento-mestre. Toda regra de negócio sai
   daqui. Se algo não estiver definido lá, **pergunte antes de inventar regra**.
2. **`docs/telas/LifeBox Telas.dc.html`** — protótipo **aprovado pela cliente**.
   É a referência de UI: layout, cores, estados, fluxo. Abra no navegador.
   Os cartões são referenciados pelo id (`6i`, `10a`, `5c`…) nos comentários do código.
3. **`docs/DECISOES-ABERTAS.md`** — o que ainda depende de resposta da LifeBox,
   com o padrão adotado enquanto isso.
4. `docs/referencia/` — briefing, contrato, brand (Redesign 2023), teardown.

Onde o `.md` e o protótipo discordam, o `.md` vence e o conflito entra em
`DECISOES-ABERTAS.md`.

## Princípio que não se quebra

**Nada de catálogo é hardcoded.** Prato, plano, preço, adicional, ZIP, origem,
forma de pagamento, taxa — tudo é cadastro da LifeBox, editável em tela. Nenhum
valor monetário pode aparecer em código TypeScript ou SQL de aplicação.

Corolários:
- **Preço é sempre calculado no servidor** (`fn_price_order`). O front manda
  itens e recebe o total; nunca envia valor.
- Todo pedido guarda **snapshot** de nome e preço em `order_items`. Alterar o
  catálogo não muda pedido já lançado.
- Os testes usam os valores do seed de exemplo. Se a LifeBox mudar um preço, o
  teste muda junto — o que se testa é a **fórmula**, não o número.

## Convenções

- Banco em `snake_case`, identificadores em inglês; interface em português.
- Dinheiro em **centavos (integer)**. `money()` em `src/lib/supabase.ts` formata.
- Datas `timestamptz`; fuso operacional **America/New_York** (vem de `settings`).
- Semana ISO começando na segunda: `2026-W38`, exibida como `W38`.
- Telefone em **E.164** (`+15085550164`) — é a chave de cruzamento com o WhatsApp.
- Arredondamento do tax: half-up para 2 casas (`round()` do Postgres sobre centavos).
- **Campo numérico filtra na digitação**, por `apenasDigitos`/`apenasDecimal`
  (`src/lib/numero.ts`). `inputMode="numeric"` só escolhe o teclado do celular:
  no computador a letra entra igual e só aparece o erro no "Salvar", quando a
  pessoa já esqueceu o que digitou. `type="number"` traz as setinhas, o scroll
  que muda o valor sem querer e vírgula dependente do idioma do navegador.
- **`§` é marcador de código, nunca de tela.** Serve para achar a regra no
  documento-mestre; a equipe da LifeBox não tem esse documento, e "(§5.4)" numa
  nota de rodapé só some com a frase que explica a regra. Em texto visível,
  escreva a regra; deixe o `§` no comentário ao lado.

## Estrutura

```
docs/            documentação e protótipo (ver acima)
supabase/
  migrations/    schema, RLS, funções — rodam em ordem de nome
  seed.sql       seed BASE, vai para produção (settings, rotas, tamanhos, tags)
  seeds/         seed de EXEMPLO, só dev (catálogo, menu real da W37)
  tests/         testes SQL de preço, classificação e RLS
src/
  app/           rotas, screens.ts (mapa de telas), páginas
  lib/           supabase client, auth
  ui/            layout, estados (vazio/carregando/erro/acesso negado)
  styles/        tokens da marca extraídos do protótipo
scripts/db.sh    sobe cluster local, reseta, roda testes
.private/        dados reais de clientes — NUNCA versionar
```

## Banco de desenvolvimento

Não tem Docker nesta máquina, então `supabase start` não roda. `scripts/db.sh`
sobe um **cluster Postgres próprio** na porta 5440, isolado, auth trust.

```bash
npm run db:up       # sobe o cluster
npm run db:reset    # recria: stub + migrations + seed base + seed de exemplo
npm run db:test     # preço, classificação e RLS
npm run db:down
```

Para rodar contra o Supabase: `export DATABASE_URL=...` e use `db:reset` /
`db:test` (o stub do schema `auth` é pulado sozinho).

## Cópia de segurança

```bash
npm run db:dump     # com DATABASE_URL apontando para o Supabase
```

O schema volta das migrations em minutos. **O que não volta de lugar nenhum é o
que a LifeBox cadastrou à mão**: os ZIPs, as configurações, os clientes e os
pedidos. Por isso o dump existe — e por isso ele recusa rodar contra o cluster
local, que é descartável por definição.

Vai para `.private/backups/`, que o `.gitignore` já cobre: é dado real de
cliente (§12). Formato `custom`, que restaura **por tabela** — é o que se quer
quando alguém apagou UMA coisa, não o banco inteiro. `--no-owner --no-acl`
porque o dump precisa restaurar num projeto NOVO, onde os roles do Supabase têm
outros oids; sem isso o restore falha em cada GRANT, e a pessoa descobre no
pior momento possível.

**Dump que não restaura é pior que nenhum**, porque dá falsa segurança. O
comando confere o índice do arquivo com `pg_restore -l` e apaga o arquivo se
ele sair ilegível. A restauração foi conferida de verdade em 14/10/2026, num
banco limpo: voltaram 3 pedidos, 3 clientes, 55 ZIPs, 21 pratos, 8 usuários e
75 funções. O único erro foi `schema public already exists`, que o Postgres já
criou — é esperado.

**O projeto pausa sozinho.** Plano gratuito do Supabase pausa por inatividade,
e já aconteceu três vezes em três semanas (22/09, 06/10, 14/10). Enquanto
pausado o DNS do projeto não resolve, o link público da cliente não responde e
ninguém é avisado. Não é bug do sistema; é decisão de plano que precisa ser
tomada antes de a operação depender disso.

## Rodar a suíte SQL contra o Supabase

Os onze testes ficam dentro de `begin; … rollback;`, então `db:test` com
`DATABASE_URL` apontando para o Supabase **não grava nada** — e é uma bateria
diferente da local, não a mesma de novo. **Nunca `db:reset` lá**: aquele apaga.

O que só o Supabase pega: as extensões que o cluster local não tem
(pg_safeupdate), o grant nominal ao `anon` que o Postgres puro não cria, e o
**cadastro real da cliente**. O `link_test.sql` só tem dentes lá.

Vale junto um teste de **divergência** — o schema do Supabase contra o
reconstruído das migrations. Depois de aplicar migration à mão é a única forma
de saber que o banco é o que o repositório diz: md5 de `pg_get_functiondef` de
toda função, `relrowsecurity` de toda tabela, colunas, `security_invoker` das
views e a lista de policies, dos dois lados, e `comm` entre eles. Em 09/11/2026
deu 521 linhas idênticas nos dois sentidos.

Tire o `
` antes do md5 — `replace(pg_get_functiondef(oid), chr(13), '')`.
Migration colada no SQL Editor a partir do Windows grava CRLF **dentro** do
corpo da função: mesmo comportamento, hash diferente, e o teste acusa
divergência onde não há (03/12/2026, `fn_planos_em_uso` e `fn_remover_plano`).

**Teste que quebra quando a cliente usa a tela não prova regra, prende
cadastro.** `semanas_test.sql` fixava "quinta 18:00" no código e falhava contra
o banco dela, que tem **sexta** cadastrada — sem haver bug nenhum. Dia e hora
do cutoff são cadastro (§9.8); o que se testa é que o cutoff cai no dia e na
hora CADASTRADOS, dentro da própria semana, lido no fuso da operação. O número
sai de `setting()`, como o preço sai do seed.

O mesmo vale para o pedido mínimo: `link_test.sql` afirmava "nasce sem
mínimo" e quebrou no dia em que a cliente gravou os $50 dela (30/12/2026).
Hoje o teste zera o mínimo no começo do bloco e o rollback devolve o dela.

Do mesmo bloco: a prova de que o fuso **não** é deslocamento fixo compara duas
leituras de parede do mesmo instante, `at time zone 'UTC'` menos `at time zone`
o fuso da operação. Subtrair `timestamptz` de `timestamp` usa o `TimeZone` da
SESSÃO — que aqui é America/New_York, então a conta dava **zero** e o teste
media o ambiente em vez da regra.

**`limit 1` sem `order by` é teste que passa por sorte.** `select dish_id from
menu_dishes limit 1` devolve o que o executor varrer primeiro, e a primeira
linha do menu de exemplo é um **breakfast**: num plano de `breakfasts_qty = 0`
as porções viravam breakfast extra e o erro mudava de assunto. Verde por meses,
vermelho no primeiro `db:reset`. Toda escolha de fixture leva `order by` e a
categoria explícita.

## Testes unitários

`npm run test` (Vitest). **Rode de `C:\lifebox`, com C maiúsculo.**

Partindo de `c:\lifebox`, os sete arquivos falham **todos** em `describe`, com
`Cannot read properties of undefined (reading 'config')` — e falham igual num
teste de duas linhas, com config mínima e sem os plugins do projeto. Não é o
código nem a instalação: o Windows aceita as duas letras, o Node gera URL de
módulo diferente para cada uma, e o arquivo de teste acaba importando uma
instância do Vitest enquanto o runner registrou o estado na outra.

Custou uma tarde: reinstalei `node_modules`, apaguei o cache do Vite, troquei a
versão do Vitest e tentei voltar para a 4 — nada disso tinha a ver. O sinal que
economiza o tempo é o teste mínimo falhando: se `expect(1+1).toBe(2)` não roda,
o problema não é do projeto.

## Verificação de tipos

`npm run typecheck`, **nunca `npx tsc --noEmit` solto**. O `tsconfig.json` da
raiz é só um arquivo de referências (`files: []`), então `tsc --noEmit` sem
`-p` não checa arquivo nenhum e sai com **código 0**: um "tsc ok" que não
verificou nada. O script aponta para `tsconfig.app.json`, que é onde o código
está.

## Testes de navegador

`npm run e2e` (Playwright) sobe o build e checa no Chromium de verdade.

Os testes de `e2e/smoke.spec.ts` rodam **sem** as variáveis do Supabase de
propósito: existem porque o primeiro deploy na Vercel veio em branco — o client
lançava exceção no import e matava o bundle antes do React montar. Regra que
eles guardam: **nenhuma tela pode vir em branco** (§8, tela 9f). Falta de
configuração tem que renderizar `ConfigMissing`, não body vazio.

`vercel.json` faz o rewrite de SPA; sem ele, atualizar em `/semana` dá 404.

**`ErrorBoundary` envolve cada tela e o link público.** Sem ele, UMA exceção de
render apaga o aplicativo inteiro — o React desmonta a árvore e sobra `<body>`
vazio, que é a tela em branco que o §8 proíbe. Os smoke tests cobrem um
caminho (falta de configuração); o boundary cobre o resto. O `key={s.path}`
reseta o boundary ao navegar, senão a tela quebrada continua na frente depois
de a pessoa clicar em outro item do menu.

Não há teste automático do boundary, de propósito: quebrar um componente pelo
navegador exigiria um botão de sabotagem no bundle de produção, e testar por
unidade exigiria DOM nos unitários, que este projeto não tem. O que existe é o
diagnóstico em `overview.spec.ts` — quando uma tela não aparece, ele imprime o
que estava na tela e os erros do console, em vez de "element not found".

O e2e roda **serial** (`workers: 1`, `fullyParallel: false`): há um banco só,
compartilhado por todos os specs. Um teste cria ZIP enquanto outro exige a
lista vazia — em paralelo isso falha sem existir bug.

**Os três perfis têm login de verdade no e2e**, cada um com seu usuário:
`E2E_EMAIL` (Administrador), `E2E_COZINHA_EMAIL` e `E2E_OPERACAO_EMAIL`. A RLS
já estava provada em `rls_test.sql`, mas fingindo o JWT direto no banco — o que
só o navegador exercita é o guarda de rota, o menu e o que cada perfil
consegue editar.

As duas camadas falham de formas diferentes e as duas importam: a RLS barra
DADO, o guarda barra TELA. Guarda falhando com RLS segurando dá tela vazia, e
a pessoa acha que o sistema quebrou; guarda segurando com RLS falhando, basta
o navegador para passar por cima.

`e2e/operacao.spec.ts` cobre o menu (tem Semana, Clientes, Catálogo, Produção,
Montagem e Bags; não tem Overview nem Configurações), a URL de tela proibida, o
Catálogo (ela LÊ preço — `plan_prices_staff_read` — e não tem botão de editar)
e que as telas dela abrem com conteúdo, não vazias.

**Abrir a tela não é trabalhar nela.** Toda ação de escrita era exercitada só
como Administrador, e a armadilha desta casa é RLS barrando UPDATE com zero
linhas e sem erro — uma policy errada deixaria a Operação clicar em "Montado" e
nada acontecer, calada. Por isso os testes de ação conferem o EFEITO: o estado
muda, sobrevive ao F5, e a bag sai do estoque.

**A Cozinha não escreve em lugar nenhum** — não há policy de escrita para ela em
tabela alguma. Testar "o que ela faz" é curto de propósito: ela lê e imprime. O
que mereceu teste novo foi a **exportação**, que é caminho por onde dado SAI: o
§3 diz que ela não vê valor, contato nem endereço, e isso tem de valer para o
arquivo também, senão a regra vale para quem olha e não vale para quem baixa.
O teste compara o CSV com os nomes de cliente que existem no banco naquele
momento, em vez de um nome inventado.

`e2e/env.ts` carrega `.env.local` antes dos specs: sem isso, esquecer de
exportar `E2E_EMAIL` faz os testes **pularem em silêncio** e a saída fica
verde. Pelo mesmo motivo, `scripts/db.sh test` aborta com exit 1 se não
conseguir conectar — runner que reporta "0 falhas" sem ter rodado é o pior
resultado possível.

**O banco do e2e é o da cliente, e ela já usa o sistema.** Três regras que
vieram de quebrar de verdade:

- **Limpe pelo que o teste CRIOU**, filtrando pela marca. `zips.spec.ts`
  recolhia todos os ZIPs visíveis na tela para apagar no fim e teria apagado os
  que a LifeBox cadastrou.
- **Meça diferença, nunca total absoluto.** A cliente lançou um pedido pelo
  link e três specs quebraram de uma vez — faturamento da semana, contagem da
  produção e "Total Pedidos" — sem haver bug nenhum. `lerOverviewSemana()` e
  `lerItensProducao()` dão a linha de base no `beforeAll`.
- **Estado que exige tabela vazia não se força.** Confira o estado que existe:
  esvaziar seria apagar dado real.
- **Fixture nunca usa valor que a cliente possa ter cadastrado.** O link.spec
  gravava e APAGAVA o ZIP 02118 — South End, área real dela — e cada rodada
  tirava o bairro da entrega sem erro nenhum (descoberto em 07/12/2026, quando
  ela mandou a lista oficial). ZIP de teste é da faixa 099xx; ZIP "fora da
  área" é do oeste do estado (Pittsfield, Williamstown), que ela nunca vai
  atender. O cadastro de ZIPs sai de `supabase/tools/importar_zips.sql`.

**Não rode a suíte logo depois de aplicar DDL no Supabase.** O PostgREST
recarrega o cache de schema quando a estrutura muda, e requisições nessa janela
falham com "could not find the function in the schema cache" — um teste
qualquer quebra e não reproduz depois. Aconteceu duas vezes, em specs
diferentes, sempre logo após um deploy. Espere alguns segundos; não adicione
retry, que mascararia flake de verdade.

- **Nem tudo que o teste grava é dele.** A meta da semana é da cliente, e
  `overview.spec`/`painel.spec` gravavam uma meta de teste na semana corrente
  e no `afterAll` APAGAVAM a meta daquela semana — a dela junto. Ela via a
  meta "sumir" (relato de 16/12/2026, duas semanas seguidas). Hoje os dois
  guardam a de antes (`lerMeta`) e a devolvem (`devolverMeta`); se não deu
  para ler, não mexem.

- **Rodada interrompida deixa massa ATIVA no link.** O `afterAll` não roda
  quando o processo morre. Em 09/12/2026 uma rodada cortada deixou "Plano
  911212", "Refeições 911212" e dois pratos de teste no menu da semana — e um
  cliente de verdade PEDIU pelo link o plano de teste (W50-0077). A equipe só
  percebeu no dia seguinte, por um cartão "Cliente 911212" no quadro.
  `limparSobrasDeTeste()` roda antes de cada `criarFixturePedido` e apaga o
  padrão exato da massa (palavra + 6 dígitos, telefone +1555 + os mesmos 6);
  e plano de teste que um pedido real prende, se não sai do banco, sai do link
  (`active = false`, `deleted_at`).

Os testes que gravam no Supabase limpam em **hook `afterAll`**, nunca em
`try/finally`: quando um teste estoura o timeout o Playwright aborta o corpo e
o `finally` não chega a rodar, deixando lixo no banco da cliente. Marcam tudo
com sufixo `zzt-<timestamp>` para nunca colidir com o catálogo real.

`supabase/tests/00_local_stub.sql` só existe porque o Postgres puro não tem o
schema `auth` nem os roles `authenticated`/`anon`. **Não é migration.**

**Aba e filtro moram na URL, não no estado.** Recarregar no meio de um
cadastro voltava para a primeira aba, e não havia como mandar "abre a aba de
ZIPs" para alguém. E o redirecionamento de login guarda `pathname` + `search` +
`hash`: só com o pathname, recarregar qualquer tela com parâmetro perdia o
parâmetro e parecia que o sistema ignorou o clique.

**`useQuery` não apaga a tela ao recarregar.** `loading` é só a primeira carga
e a troca de parâmetro; `reload()` depois de gravar devolve `refreshing` e
mantém o conteúdo. Trocar tudo por esqueleto some com o formulário, perde o
cursor e apaga a confirmação que acabou de aparecer — e quem guarda estado em
`useEffect([valorSalvo])` ainda vê o efeito zerar o próprio aviso. Aconteceu
duas vezes, em Mensagens e na meta do Overview: **efeito de formulário depende
do REGISTRO aberto, não do valor gravado.**

**A renovação do token não pode recarregar a tela.** O supabase-js entrega
uma sessão NOVA a cada renovação — de hora em hora, e ao voltar para a aba
depois de um tempo parada. O `AuthProvider` recarregava o perfil a cada uma,
`loading` voltava a true e o guarda de rota trocava a tela inteira por
"Carregando…": o formulário em edição sumia com o que estava digitado
(relato da cliente, 09/12/2026, "troco de tela e some tudo"). Hoje o perfil
depende do `user.id`, e os guardas só mostram "Carregando" sem perfil.
`e2e/sessao.spec.ts` força a renovação marcando o token como quase vencido —
sem isso o supabase-js não renova e o teste passa sem provar nada. O evento
`visibilitychange` tem de propagar (`bubbles: true`): ele escuta na
`window`, não no `document`.

**Armadilha, já paga:** `getByRole('button', { name })` casa o nome por
**substring**, não por igualdade. Em par de rótulo que só ganha prefixo —
`Marcar X como montado` / `Desmarcar X como montado` — esperar o botão "voltar
para Marcar" passa na hora, com o estado ainda inalterado: o `Marcar…` está
inteiro dentro do `Desmarcar…`. O teste segue, navega antes de a RPC terminar,
e o erro aparece lá adiante como saldo que não fecha. Em toggle, use
`exact: true` (helper `botao()` em `e2e/montagem.spec.ts`).

## Celular

O protótipo é de computador, e o sistema foi construído contra ele. Medido no
Chromium em 14/10/2026, de 360 a 1280px:

**A nav era uma barra FIXA de 176px.** Num iPhone de 375px sobravam **199px**
de conteúdo em toda tela. Overview, Semana, Clientes e Configurações
estouravam a largura; as outras só não estouravam porque as tabelas rolam por
dentro — numa janela de 199px, que não serve para conferir nada.

Com a nav fora do caminho as 15 telas couberam em 375px com **zero estouro**:
o conteúdo já era fluido. Por isso o conserto é um só, no `AppLayout` — nav
vira gaveta abaixo de `md`, e acima disso é a barra do protótipo, idêntica.
Espalhar `sm:`/`md:` pelas telas teria sido consertar o que não estava quebrado.

Duas coisas de toque, também medidas:

- **Campo com fonte de 16px no celular.** Abaixo disso o Safari do iPhone dá
  zoom sozinho ao focar, e a pessoa pinça de volta a cada campo do cadastro.
  Os 12,5/13px do protótipo ficam no computador. **Não** se resolve com
  `maximum-scale=1`: isso tira o zoom de quem precisa dele para ler.
- **`.acao-toque` dá 40px de alvo** às ações escritas em texto (Editar,
  Desativar, Abrir ficha, chamar no WhatsApp). Mediam 33x18, 50x17, 57x18 — e
  "Desativar" aparece **67 vezes** entre ZIPs, usuários e catálogo. Dedo não
  acerta 17px, e errar ali desativa um ZIP de entrega. Cresce só o alvo; o
  texto fica do mesmo tamanho, então a tela não muda de aparência.

Ficam abaixo de 40px, de propósito: as abas e os chips (26 a 35px). São blocos
com borda e espaçamento, usáveis no toque, e crescê-los mudaria a cara de toda
tela — o protótipo é aprovado pela cliente, então isso é decisão dela.

`e2e/celular.spec.ts` prende a regra: **nenhuma tela pede rolagem horizontal de
PÁGINA a 375px**. Rolagem dentro de um container não conta e é intencional — a
folha da cozinha tem colunas demais para um celular, e rolar a tabela é melhor
que esconder coluna.

**O teste tem de esperar o CONTEÚDO, não o cabeçalho.** A primeira versão
media depois do heading e passava em 3,8s para dez telas: o esqueleto é feito
de blocos de largura percentual e nunca estoura, então o verde não dizia nada.
Hoje espera `.skeleton` e `aria-busy` zerarem. Conferido falhando com a nav
antiga, que acusa "Overview estoura 102px" e nomeia os elementos.

**Grade de uma coluna se mede pelo conteúdo mais largo, e `truncate` não
entra nessa conta.** Em 03/12/2026 o Overview passou a estourar 50px no
celular sem ninguém mexer nele: um prato do catálogo novo ("Salmão assado com
purê de batata, abobrinha e cenoura") entrou no Top pratos, e o nome inteiro,
numa linha, esticou a coluna da grade — e com ela todos os blocos. O
`truncate` só corta quando a largura já está decidida. O conserto é `min-w-0`
no `Bloco`; o teste acusou o gráfico de receita, que só estava na borda, então
**o culpado nem sempre é quem o teste nomeia**. Dado novo quebra layout: este
passou meses verde porque os nomes velhos eram curtos.

A barra lateral tem `id="menu-lateral"`, e é por ele que os testes a leem:
`locator('nav')` casava com DOIS elementos no Overview e no Config, que têm
`<nav>` próprio para as abas — passava ou estourava conforme qual montasse
primeiro.

Arrastar no toque já estava resolvido antes: a ordenação da Montagem e do menu
tem setas ▲▼ ao lado do arrasto, porque `draggable` não funciona no toque de
boa parte dos navegadores.

## Usuários

O perfil operacional vive em `public.profiles`; quem cria a linha é o gatilho
`on_auth_user_created`, lendo `full_name` e `role` do metadata do Auth. Assim
não existe usuário autenticado sem perfil.

Primeiro Administrador (não tem quem o convide):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1   -v email=... -v senha=... -v nome='...' -v papel=admin   -f supabase/tools/criar_usuario.sql
```

**Convite é LINK, não e-mail** (`fn_convidar_usuario`): mandar e-mail exigiria
SMTP no projeto, e a equipe se fala por WhatsApp. O Administrador copia o link
e entrega. O que o §3 pede continua de pé — a pessoa define a própria senha,
vale 7 dias, serve uma vez. O acesso fica fechado até lá porque
`email_confirmed_at` é nulo e o GoTrue recusa o login; aceitar confirma o
e-mail, e o gatilho `on_auth_user_confirmed` é quem vira o perfil para `ativo`.

**A tela tem de dizer que NÃO vai e-mail** (relato da cliente, 11/12/2026: "o
e-mail não chega", testado duas vezes). Ter um campo E-mail no convite faz
qualquer um esperar a caixa de entrada. O formulário avisa antes de gerar, a
caixa do link repete, e há "Mandar no WhatsApp" ao lado de Copiar.

Quem nunca lançou nada sai por `fn_remover_usuario` — existe para o convite
mandado ao e-mail errado, que senão ocupa o endereço para sempre. Quem tem
histórico **não sai**: desativa, senão o pedido fica sem autor.

**Armadilha, já paga:** `auth.users` tem quatro colunas sem DEFAULT —
`confirmation_token`, `recovery_token`, `email_change_token_new` e
`email_change`. O GoTrue as lê como string não-nula, então deixá-las NULL faz
o login devolver `500 Database error querying schema`. O erro não menciona
senha nem credencial, e acontece **antes** de conferir a senha — parece
problema de schema. O `criar_usuario.sql` preenche com `''` e tem um guard que
falha se sobrar algum nulo.

Sinal para diagnosticar: se login com e-mail **inexistente** devolve 400
`invalid_credentials` mas o e-mail real devolve 500, o schema está são e o
problema é a linha daquele usuário.

## Pedidos

`fn_create_order` faz preço, código, itens com snapshot e a linha de
`customer_weeks` **numa transação só** — meio caminho deixaria pedido sem valor
ou semana sem status. `rpc_precificar` dá a prévia sem gravar.

O front **não sabe somar preço**, e é de propósito: manda itens, recebe total
(§2). `src/lib/precos.ts` existe só para a tela de Catálogo mostrar o preço
final derivado enquanto alguém digita a base.

Semana: `fn_ensure_week` é idempotente e o cutoff sai no fuso operacional, não
no do servidor. Cuidado — `fn_passou_cutoff` é STABLE e enxerga o snapshot do
início do statement, então criar a semana e consultá-la na mesma linha não
funciona.

**O mesmo cliente pode ter mais de um pedido na semana** (reunião de
22/09/2026). Isso derrubou a trava do §6.1 e, junto com ela, um jeito de contar:
`v_week_summary` somava dinheiro atravessando `customer_weeks.order_id`, que
aponta para um pedido só — o segundo sumiria do faturamento sem dar erro. Agora
o dinheiro vem de `orders` direto.

`customer_weeks` continua com **uma linha por pessoa por semana**: é o status
dela (Novo, Renovação, Skip), não do pedido. Daí a consequência que a tela tem
de dizer: **Total Pedidos conta PEDIDOS, Novo e Renovação contam PESSOAS.**
Quando divergem, a tela mostra "de N clientes" em vez de deixar parecer erro de
conta. Desvio consciente do §6.4, em DECISOES-ABERTAS item 16.

A trava de verdade era `unique (customer_id, week_id)` em `orders` — a função
só levantava a mensagem bonita depois. Regra que existe em dois lugares sai dos
dois.

Ao apagar dado de teste, **apague pedidos antes do cliente**:
`orders.customer_id` não tem `ON DELETE CASCADE` e o DELETE falha em silêncio.

**Rotina de sexta (§6.4).** Pedido da semana sem pagamento aparece em "Sem
pagamento", com **Cancelar** e **Dar mais prazo**. Duas coisas que o §6.4 não
previa, porque é anterior a elas:

- **O cancelamento é do PEDIDO** (`orders.canceled_at`), não da pessoa. O
  status de `customer_weeks` é da pessoa, e ela pode ter dois pedidos na semana
  — cancelar por ali mataria junto o que ela pagou. A pessoa só vira
  `cancelamento` quando não lhe sobra pedido ativo; aí entra em `follow_up` na
  semana seguinte, que é o que o §6.4 pede.
- **Cancelar tem de tirar a comida da produção.** `v_production` somava
  `order_items` sem olhar status: a equipe cancelaria na sexta e a cozinha
  faria o prato no sábado do mesmo jeito. Vale também para a folha de montagem,
  a matriz e `v_week_summary` — todos passaram a filtrar `canceled_at is null`.

Pedido **pago** não se cancela por aqui: isso é estorno, outra conversa, com
dinheiro de volta. A função recusa em vez de fingir que resolve.

"Dar mais prazo" grava `payment_grace_until` no pedido. Silenciar só na tela
faria o aviso voltar no próximo F5, e a equipe decidiria a mesma coisa cinco
vezes. O prazo vai até o FIM do dia no fuso da operação, não 24h corridas —
"mais um dia" para quem está na cozinha é até o fim de amanhã.

**Cancelar fora da sexta, pela ficha do pedido** (relato da cliente,
08/12/2026: não achava onde "excluir" pedido). É a mesma
`fn_cancelar_sem_pagamento`, com outro motivo. O cancelado ganha faixa e perde
os botões de pagamento.

**Apagar de vez existe, e é outra coisa** (`fn_apagar_pedido`, pedido da
cliente, 09/12/2026). Só o Administrador. Cancelar deixa registrado que o
pedido existiu; apagar é para o lançado por engano, que não deve contar em
nada. A cópia inteira (pedido + itens + status) vai para o `audit_log`. O
movimento de bag **fica**, sem o pedido: se a sacola saiu, está com o
cliente, e apagar o registro faria o saldo mentir. O status da semana volta
ao que seria sem o pedido — inclusive o Follow-up que o cancelamento DELE
abriu na semana seguinte.

**Editar pedido lançado** (`fn_editar_pedido`, pedido da cliente,
10/12/2026): a ficha de lançar abre preenchida, com o menu da semana DO
PEDIDO, e o servidor reprecifica e troca os itens mantendo o código. Prato que
saiu do menu depois do pedido continua na lista, com o nome do snapshot —
senão sumiria do pedido ao salvar sem ninguém ter tirado. O tipo do pedido
zera os pratos no CLIQUE, não num `useEffect([kind])`: o efeito rodava ao
abrir e apagava o pedido que se ia editar.

Pedido PAGO que sobe vira **`parcial`**: o que entrou (`paid_amount_cents`,
ou o total de antes, porque a tela confirma sem gravar o pago) continua no
faturado e só a diferença fica a receber — `v_week_summary` passou a somar
assim, e o Overview vem junto. No quadro, parcial mora na coluna "Aguardando
pagamento" com "falta $X". Total que desce segue confirmado: troco é estorno.
Pedido com dinheiro recebido (confirmado com total > 0, parcial) não se
cancela; Parceria, que nasce confirmada com $0, agora se cancela.

**Valor alterado à mão** (`fn_definir_valor_pedido`, só Administrador): é o
único caminho em que um número digitado vira total de pedido, para o
desconto que o catálogo não sabe dar. O calculado fica em
`commercial_value_cents`; o pedido ganha `total_override_*` (quando, quem,
motivo) e a ficha e o cartão dizem "valor alterado". Editar os itens desfaz
o valor à mão — ele valia para o pedido de antes — e a tela avisa.

Valor à mão é exceção: o **motivo é obrigatório** quando o total muda, na
tela e na função (LB400). Desconto do dia a dia não passa por aqui — passa
pela lista de descontos (abaixo), que diz QUAL desconto foi dado.

**Cupom de desconto** (`coupons`, migration 20261210140000, pedido da
cliente, 10/12/2026): percentual ou valor fixo, ligado/desligado, cadastro
do Administrador em Catálogo › Cupons. Quem aplica é `fn_aplicar_cupom`,
EMBRULHANDO o resultado de `fn_price_order` — a função de preço não mudou.
O desconto sai do `taxable_cents` (refeições e adicionais tributáveis) ANTES
do tax; entrega e adicional sem tax ficam cheios. Valor fixo para no
tributável: nunca dá total negativo. Prévia (`rpc_precificar`,
`fn_link_precificar`), criação e edição passam todas pela mesma função, então
a revisão mostra o que o pedido grava. O pedido guarda `coupon_code` e
`discount_cents` em snapshot; desligar o cupom não mexe no que foi vendido.
Código errado ou desligado é **LB425**. Editar pedido sem código tira o
desconto — a ficha abre com o código do pedido preenchido.

**Descontos da equipe são o mesmo cadastro** (migration 20261211180000,
pedido da cliente, 11/12/2026: "em vez de alterar o valor, escolher o desconto
e escrever o porquê"). Catálogo › Descontos: nome, % ou $, e
`link_enabled` — vale também como cupom no link, ou só a equipe aplica (o
padrão de quem nasce agora: desconto interno divulgado por engano é dinheiro
saindo calado). A ficha do pedido escolhe da LISTA e pede o motivo, que vai
para `orders.discount_reason`; desconto interno sem motivo é LB400
(`fn_motivo_desconto`). A trava do link mora em `fn_aplicar_cupom`: interno
pedido por quem não é da equipe responde como código inexistente (LB425) —
o link chega como anon, e assim nenhuma função do link precisou mudar.
"Dar desconto" na ficha abre a edição do pedido, onde está a lista; o
"Desconto %/$" à mão de 11/12 saiu, ficou só "Alterar valor à mão".

**Observação do pedido** (`orders.notes`) não é nota do cadastro: as do
cliente valem toda semana, esta só para o pedido (quais sucos do kit). Vai
em destaque na folha da cozinha da Montagem, não na do driver.

**Parceria nasce PAGA** (total 0, `confirmado`). Nascia "aguardando
pagamento" de $0 e ficava na coluna de cobrança. Rotina de sexta, ticket
médio e faturado já a deixavam de fora pelo status da semana. O cliente
pode ser parceiro (`customers.is_partner`): `fn_create_order` herda dele
quando o chamador não diz — o link não diz, a ficha de lançar diz sempre.
`fn_definir_parceria` liga e desliga num pedido lançado, e recusa pedido com
dinheiro recebido (seria estorno).

**O quadro da Semana é UMA LINHA POR PEDIDO ATIVO**, vindo de `orders`. Lia
`customer_weeks` com o pedido embutido pela FK `order_id`, que é atalho para
o PRIMEIRO pedido: o segundo da mesma pessoa não aparecia, e o cancelado
continuava na coluna de pagamento porque o atalho segue apontando para ele.
Quem precisa de pedido não atravessa `customer_weeks.order_id` — nem a ficha
do pedido, que achava o status por ali e deixava o segundo sem status.

**Skip e Cancelamento à mão, na ficha do cliente** (`fn_definir_status_semana`,
migration 20261208140000). Só para quem NÃO tem pedido ativo na semana — Skip
com pedido em produção contaria a pessoa fora do total e o dinheiro dentro.
Só semana que não terminou. Desfazer volta a Follow-up quando a semana anterior
foi Cancelamento, senão apagaria o lembrete de chamar a pessoa.
`fn_set_week_status`, sem trava nenhuma, continua sem consumidor.

**"Aguardando seleção" se enche sozinha** (`fn_preencher_aguardando`,
chamada ao abrir a Semana): quem comprou nas últimas `aguardando_semanas`
semanas, ou deu Skip na anterior, e não tem linha na semana. Só INSERE,
nunca sobrescreve, e não mexe em semana terminada. Até 09/12/2026 nada
punha gente ali e a coluna vivia vazia. O cartão sem pedido abre as ações
de status (`AcoesCliente`), as mesmas regras da ficha do cliente. Desfazer
um Skip apaga a linha e a próxima abertura a repõe como Aguardando — é de
propósito.

**Aguardando seleção vem em dois grupos: quem recebeu na semana anterior e
quem não** (áudio da cliente, 29/12/2026). Na segunda, quem recebeu ganha o
"chegou tudo certinho?" e o menu vai com outra conversa para quem já vinha sem
pedir; para separar, ela abria a semana anterior e conferia um por um. O grupo
sai do último pedido ATIVO de cada pessoa nas oito semanas anteriores
(`ultimo_pedido` em `fetchPainel`, consulta a `orders`, sem função nova), e o
cartão do segundo grupo diz qual foi. Oito semanas, e não o histórico inteiro,
por causa do teto de mil linhas do PostgREST, que corta a resposta sem erro.
Quem não respondeu até o fechamento **continua como está**: a pessoa volta à
primeira coluna na semana seguinte de qualquer jeito, e é isso que a planilha
dela chamava de follow-up.

**Apagar o cartão de Aguardando é DISPENSAR, não apagar a linha**
(`fn_dispensar_da_semana`, migration 20261211140000, pedido da cliente,
11/12/2026). Apagar só a linha não adiantaria: a próxima abertura a recriaria.
A dispensa fica em `aguardando_dispensas` (pessoa + semana) e o preenchimento
a respeita. Não mexe no cadastro, e não barra pedido: se a pessoa pedir pelo
link, `fn_create_order` cria a linha e ela volta ao quadro. Vale também para
Follow-up ("Tirar desta semana" nas ações); Skip e Cancelamento já tinham
Desfazer. Quem tem pedido ativo é recusado — aí é apagar o PEDIDO.

**A ficha não cria a semana seguinte só por abrir.** `fn_semanas_do_cliente`
trabalha por data e é `stable`, então o Postgres recusaria o INSERT. O menu
da semana é gravado no nascimento dela: criar cedo tiraria da equipe a chance
de acertar `menu_cycle_offset` antes. Quem cria é marcar o Skip.

## Produção

A Cozinha alcança só `v_production` e `v_kitchen_notes` (§3). A **matriz**
mostra nome de cliente, então é consulta direta a `order_items` e nem aparece
para ela — se aparecesse, a RLS devolveria vazio.

**Produção e Montagem abrem na semana do CALENDÁRIO** (e voltam no tempo pela
URL desde 14/12, ver Montagem), por
`fn_semana_corrente`, que a cria se faltar. Antes liam "a última semana que
existe", porque a Cozinha não escreve em `weeks` — e numa segunda de manhã,
antes de alguém abrir a tela Semana, a última era a da semana PASSADA. A
Cozinha via a produção da W49 como se fosse a da W50 (relato da cliente,
07/12/2026). Criar a semana é a escrita mais inofensiva do sistema — sai de
`settings` e do ciclo, é idempotente, e o link público já a faz sem login —
então a função é `security definer` para qualquer perfil ativo. A migration
1100 abriu leitura de `weeks`, `menus` e `sizes` a qualquer autenticado — a
folha precisa do código da semana e das colunas S/L, e nada disso é sensível.

Ordem das colunas de tamanho vem de `sizes.position`, **nunca** de sort
alfabético: "L" < "S" inverteria Large e Small.

**As cores são as mesmas da Montagem** — Large alaranjado, Small preto, Menu
Brasileiro verde — e é de propósito: quem conta na bancada é quem monta a
sacola depois, e duas convenções de cor na mesma cozinha viram nenhuma. A
legenda vai na folha, inclusive impressa, senão a cor vira enfeite. Na Montagem
o verde marca a mistura dentro de UM pedido; aqui a folha já vem separada por
menu, então vale para o bloco inteiro. Célula da matriz que soma S com L perde
a cor em vez de mostrar a do primeiro que chegou.

**A linha do prato tem a cor da PROTEÍNA** (pedido da cliente, 11/12/2026,
migration 20261211100000): frango amarelo, carne azul, peixe e frutos do mar
verde, peru rosa, porco laranja — a planilha da cozinha dela. A lista virou
cadastro (`proteins`, editável em Catálogo › Menus do ciclo), e
`dishes.protein_tag`, que era texto livre com a lista fixa no FormPrato, virou
chave estrangeira para ela. A cor chega à Cozinha por `v_production`, que
ganhou `protein_*` no fim; a tabela ela não lê. O Menu Brasileiro fica com o
verde dele e breakfast não se pinta — como na planilha. A migration preencheu
pelo NOME só o prato de refeição sem proteína; o que a equipe escolheu fica.

**A folha impressa cabe em UMA página** (mesmo pedido). No papel a largura cai
abaixo do `md` e os três blocos saíam empilhados com as linhas altas da tela:
duas páginas. Impresso, o clássico ocupa a largura e breakfast e brasileiro
ficam lado a lado, em linha compacta (`print:` do Tailwind). O que mais
empurrava era a "Recontagem pós-cutoff", que lista prato a prato e chegou a
um quarto da página: no papel vira uma linha, porque os números impressos já
somam esses pedidos. `e2e/folha.spec.ts` gera o PDF Letter no Chromium, com os
dois perfis que imprimem, e conta as páginas — só lê.

**As notas do cadastro (KITCHEN NOTES) não saem na folha impressa nem
aparecem para a Cozinha** (pedido da cliente, 11/12/2026). São do escritório
— "esse cliente não come X, escolhemos os pratos por ele" — e o que delas vai
para a bancada já virou prato escolhido. Na tela do Administrador e da
Operação continuam, `print:hidden`.

## Painel da Semana

`v_week_summary` já aplica o §6.4: Total Pedidos = Novo + Renovação; Skip,
Cancelamento e Parceria ficam fora; faturado conta só `confirmado`.

**Embed de `sizes` precisa nomear a FK**: `orders` tem duas chaves para `sizes`
(`size_id` e `breakfast_size_id`), e sem `sizes!orders_size_id_fkey(...)` o
PostgREST recusa com "more than one relationship was found".

Valores sem rótulo visível (Faturado, A receber) levam `aria-label` — melhora
leitor de tela e evita que o teste tenha que caçar o rótulo pela estrutura do
DOM.

## Overview (§10)

**Abre no período de HOJE, não no último que existe.** A lista de semanas
inclui a seguinte assim que alguém a cria (o Skip de uma pessoa basta), e
abrir nela mostrava zero em tudo — a cliente leu como "o dash não mostra
dado" (11/12/2026). O padrão é o último período `<=` hoje no fuso da
operação (`periodoDeHoje` em `lib/datas.ts`).

**Data sem hora não passa por `new Date('AAAA-MM-DD')`.** O JavaScript lê
essa forma como meia-noite **UTC**, que em Boston é o fim do dia ANTERIOR: a
folha dizia "entrega dom 12/12/2026" para o domingo 13. `dataDoDia()` em
`lib/datas.ts` monta a data pelas partes.

**Semana é a unidade.** Mês e ano são conjuntos de semanas, e a semana entra no
mês da **entrega** (o domingo, `ends_on`). É o que faz o §10 fechar — "a visão
mensal precisa bater com a soma das semanas" — e o que o protótipo mostra
(setembro/2026 = W36 a W39). Por dia corrido, a semana virada de mês cairia nos
dois e nenhum fecharia. `overview_test.sql` prende isso.

Tudo é derivado dos pedidos. O único número digitado na tela é a **meta**,
porque é o único que ninguém consegue derivar.

Ticket médio é **faturado ÷ pedidos pagos** — decidido pela LifeBox em
07/10/2026, e já era o que o sistema fazia. O protótipo (8f) usa total ÷
pedidos e dá outro número; esse continua saindo como `ticket_por_pedido_cents`,
sem consumidor, porque é ele que responde "e se fosse pela outra conta?". O
card mostra a divisão embaixo do número.

O bloco de leads fica zerado até o n8n alimentar `leads` (§9.1). A tela diz
isso: `conversao` vem **NULL**, não 0 — sem denominador não há percentual, e
"0%" se leria como desempenho ruim em vez de dado que não existe.

**Projeção nunca vira faturado.** No período em andamento o parcial sozinho se
lê como queda — uma terça-feira sempre perde para a semana fechada anterior. A
projeção é regra de três sobre os dias decorridos (`pct_decorrido` em
`fn_periodo`), deliberadamente burra: uma conta que a equipe refaz de cabeça
vale mais que uma que ela não sabe conferir. Sai rotulada, ao lado do quanto do
período já passou, e só existe no período aberto.

A **sparkline** sai da mesma série dos gráficos, que por isso carrega `pedidos`
e `ticket_medio_cents` além do dinheiro. Com menos de dois pontos, ou com todos
iguais, ela não desenha: uma linha reta se leria como estabilidade medida.

**Comparação com período sem dado não entra na lista.** Comparar com um período
vazio dá "▼ 100%" em tudo, que se lê como desabamento e é só ausência de
histórico. A opção aparece desabilitada, para a equipe ver que existe.

**Early return que devolve forma diferente do caminho feliz** foi o que deixou
o Overview em branco, de forma intermitente, por semanas. `fn_overview_leads`
tinha um atalho para período sem semana nenhuma, e esse atalho montava oito
chaves enquanto o caminho normal monta nove — faltava `origens`, e a tela faz
`ov.leads.origens.length`. Qualquer mês antigo derrubava o painel inteiro; a
troca rápida de visão só acertava a combinação mais depressa.

Não dá erro no banco nem no teste de SQL: só aparece na tela de quem usa. Por
isso `overview_test.sql` passou a comparar as CHAVES de um período cheio com as
de um vazio, em vez dos valores.

Ainda faltam do §10, e dependem de `leads` existir: bloco de Ads (o
`fn_overview` já devolve `ads_revenue_cents`, `ads_leads` e `ads_convertidos`),
tendência de conversão e follow-up pendente.

## Configurações (§9.8)

É aqui que o princípio do projeto se paga: ZIP, origem, cutoff, forma de
pagamento e mensagem são cadastro da LifeBox, editáveis em tela.

**Cutoff vai por `fn_salvar_cutoff`, não por update na tabela.** `weeks.cutoff_at`
é gravado na criação da semana, então mudar só `settings` não mexeria na semana
em andamento — a equipe salvaria quarta 16h e o link continuaria fechando quinta
18h, sem erro. A função realinha as semanas que ainda não terminaram e deixa as
fechadas intactas.

**RLS barra UPDATE devolvendo zero linhas, sem erro.** Toda ação de tela que
depende de papel precisa de guard explícito no servidor, senão a Operação
"salva" e nada muda. `fn_salvar_cutoff` levanta `LB403`.

**Horários de domingo se mudam na tela** (Cutoff e cozinha, 29/12/2026).
`delivery_window` e `pickup_window` existiam desde o começo, lidos pelo link e
pelo bot por `fn_link_catalogo`, mas sem tela: a retirada ficou 10h–13h no link
enquanto a cozinha atendia das 15h às 21h. As duas chaves vão num upsert só, que
confere as duas linhas que voltaram.

`recipient_keys` da forma de pagamento é a lista contra a qual a conferência do
comprovante checa o destinatário (§9.3): chave faltando manda o comprovante
para a fila manual.

**A imagem do comprovante não é guardada** (decisão da LifeBox, 28/09/2026):
encheria o banco. Quem confere abre a conversa do WhatsApp e olha lá — por isso
o cartão do quadro traz o telefone do PEDIDO, com link `wa.me` e botão de
copiar. É o número para onde a confirmação foi, não o do cadastro, que pode ter
mudado desde então.

Template de mensagem **não faz reload depois de salvar**: `useQuery.reload`
volta a `loading` e a aba inteira vira skeleton — num formulário, o texto some,
o cursor se perde e a confirmação nem aparece.

## Link público (§9.7)

A única rota sem login: `/pedido`, fora do `AppLayout` e sem guarda. Quem chega
é o role `anon`, que passa apenas pelas funções `fn_link_*` da migration 1400 —
uma porta só, e é nela que se audita o que sai. Dado novo na tela nasce lá,
não numa consulta nova do front.

Nos dois ambientes o anon é barrado de formas diferentes e as duas valem: no
cluster local não há GRANT e vem `42501`; no Supabase o grant existe e quem
barra é a RLS, devolvendo **vazio**. `link_test.sql` cobra o resultado — não
sai dado — e exige RLS ligada em **toda** tabela de `public`: tabela nova sem
RLS no Supabase nasce aberta para o anon.

O endereço do link mora em **Configurações › Link público**, primeira aba: é
de lá que a equipe copia para mandar no WhatsApp. A mesma aba mostra o que
impede um pedido de fechar agora — sem ZIP, sem forma de pagamento ativa, sem
plano com preço ou sem prato no menu da semana, o link quebra de quatro jeitos
diferentes e todos em silêncio.

Tudo que a tela checa, o servidor checa de novo, porque a tela é do cliente:
cutoff (§4), ZIP atendido (§6.1), formato do telefone, pedido duplicado na
semana, **quantidade dentro do teto, prato no menu DA SEMANA e catálogo
ativo**. Cada caso tem SQLSTATE próprio (`LB400`, `LB409`, `LB422`, `LB423`,
`LB429`) para a tela dizer o que fazer em vez de um erro genérico.

Os três últimos vieram de auditoria (28/09/2026), medidos pelo endpoint público
sem login: `qty: 99999` criava pedido de US$ 1,19 milhão e mandava a cozinha
fazer 99.999 porções; `qty: -5` **sumia em silêncio**, e o cliente receberia a
menos; prato fora do menu e catálogo desativado entravam normalmente. Nenhum
reduzia dinheiro — o estrago era a semana ficar ilegível e a folha da cozinha
virar impossível. O teto é `max_item_qty` em `settings`, editável, porque um
dia vai haver pedido de festa. **A prévia recusa o que o fechamento recusaria**:
checar só no fim faria a pessoa montar o pedido inteiro para descobrir no botão.

**View que ignora a RLS é porta de serviço, e porta de serviço não abre para a
rua.** `v_production` e `v_kitchen_notes` são `security_invoker = false` de
propósito — é assim que a Cozinha vê pedido sem alcançar `orders` — e por isso
mesmo não têm defesa própria: quem tiver SELECT nelas vê tudo. O `anon` tinha,
e `v_kitchen_notes` leva nome de cliente junto com a restrição alimentar.
Fechado na migration 20260928160000; `link_test.sql` agora cobra a lista das
views também, não só a das funções — foi exatamente o que faltou quando fechei
as funções e deixei as views de fora.

**Mensagem de banco na tela do cliente é escolha, e tem um limite.** O link
mostra a mensagem do servidor de propósito — "só pode ser vendido com um plano"
explica melhor que um genérico. Só que `fn_price_order` também levanta furo de
CADASTRO, escrito para quem mantém o sistema: medido no endpoint público,
um plano ativo sem preço de refeição extra devolvia ao cliente
`fn_price_order: sem preco de refeicao extra para plano 65f551b5-…/tamanho
1cc41897-…`. Esses casos agora têm **LB424** (migration 20261109150000) e a
tela troca o texto pelo código. A regra geral: mensagem de REGRA vai para a
tela; mensagem de CADASTRO ganha código e a tela escreve a frase.

**A válvula de escape do rate limit estava quebrada em produção.**
`fn_link_limpar_tentativas` fazia `delete from public_requests` **sem WHERE**, e
o pg_safeupdate que o Supabase carrega recusa isso com `21000 DELETE requires a
WHERE clause`. A função nunca apagou nada lá — e ela é a única forma de soltar o
limite quando ele barra cliente de verdade, que é o caso real depois de um
disparo de campanha. `fn_link_liberar_tentativas(chave)` não tinha o problema,
porque já filtra.

Mesma armadilha do `revoke ... from anon`: **o cluster local não tem a extensão,
então o teste local passa e o Supabase fica quebrado.** O WHERE é sobre coluna
(`created_at <= now()`) de propósito — `where true` é dobrado para constante e o
pg_safeupdate recusa igual. E o helper `limparTentativas()` do e2e passou a
GRITAR quando a chamada falha: ele engolia a resposta, e quem pagou foi um teste
a dez posições de distância, acusando "não vejo o pedido que já existe" em vez
de "o controle não foi limpo".

Rate limit: por **telefone** curto (6 consultas/10min, 3 pedidos/30min), por
**IP** folgado (30 e 12). Quem varre cadastro troca de número, então quem barra
é o IP — mas apertá-lo derruba cliente de verdade, que em rede de celular
divide IP com muita gente. Quando ainda assim barrar quem não deveria,
`fn_link_liberar_tentativas(chave)` solta um número e
`fn_link_limpar_tentativas()` solta tudo (depois de um disparo de campanha,
por exemplo). O e2e usa a segunda: uma rodada faz dezenas de identificações da
mesma máquina e estoura o teto por IP.

**O link é só de quem vai RECEBER ou RETIRAR, e as duas coisas seguem regras
diferentes.** Pick-up não cobra delivery (§6.6) e não passa pelo ZIP: exigir
área de entrega de quem se dispôs a buscar recusava pedido que a LifeBox
consegue atender. Em pick-up o endereço do cadastro também não é sobrescrito —
a pessoa pode retirar esta semana e receber na próxima.

**Pick-up mostra ONDE retirar, e a forma de pagamento vem no FIM** (pedido
da cliente, 16/12/2026). O aviso de retirada tinha só o horário; agora leva o
endereço da cozinha, que já era cadastro (`settings.kitchen_address`,
Configurações › Cutoff e cozinha) e chega ao link por `fn_link_catalogo`
(migration 20261216100000). Sem a migration, a chave falta e o aviso fica só
com o horário. A forma de pagamento saiu do passo 1 e foi para a revisão,
logo acima de "Place order": escolher antes de saber o total era pedir no
escuro.

**A forma de pagamento é obrigatória desde 29/12/2026** (migration
20261229100000, relato da cliente: a confirmação do W53-0001 saiu com "🔑 Como
pagar" vazio e "$69.92 · · aguardando pagamento"). Era opcional, e 41 de 126
pedidos do mês não tinham forma nenhuma: a mensagem não tinha o que mostrar.
A revisão diz "Still to choose: payment method" e o botão espera; o servidor
recusa com **LB426** (`fn_link_criar_pedido`) — não LB400, que a tela do link
lê como erro de telefone. Parceiro não escolhe: não paga. Sem nenhuma forma
ativa a trava não existe, senão o link fecharia por falta de cadastro.

Para o pedido que já nasceu sem forma (os antigos, os da equipe),
`fn_mensagem_pedido` lista TODAS as ativas em "Como pagar", em vez de nada. O
inglês cai no português quando falta a tradução, e o " ·  · " de variável
vazia some. `fn_link_pagamento` dá ao bot as formas com os dados — sem
`recipient_keys`, que é da conferência do comprovante, e sem o link que leva
`{numero_pedido}`, que só existe depois do pedido.

**Tamanho antes do plano** (reunião de 22/09/2026): o preço de cada plano
depende do tamanho, então perguntar o plano primeiro era escolher no escuro.
Os planos só aparecem depois do tamanho, já com o preço daquela pessoa.

**Breakfast para TODO plano, inclusive o que não tem** (pedido da cliente,
07/12/2026, para subir o ticket médio — revoga a regra de 22/09/2026). A etapa
existe sempre que o menu da semana tem breakfast. Plano com cota exige a cota;
plano sem cota passa por ela como vitrine, com o preço avulso escrito no topo
e o botão "No breakfast — see add-ons". O servidor não mudou: breakfast acima
da cota — e cota zero conta — já era "Breakfast extra", pelo preço de
`extra_prices` do plano. Sem esse preço cadastrado ele recusa com LB424, por
isso a frase do preço só aparece quando o valor existe. Em cota zero o "acima
do plano?" não pergunta a cada clique: o preço já está na tela.

"Só Detox / adicionais" saiu das opções: Detox virou adicional dentro de um
plano.

**Uma CATEGORIA por etapa, e cada etapa exige a cota do plano** (relato da
cliente, 09/11/2026). O link mostrava refeição e breakfast na mesma grade, e
medido no navegador dava para seguir com `4 of 5 meals` e `0 of 5 breakfasts`:
o pedido fechava faltando cinco breakfasts que a pessoa pagou, a cozinha
montava a sacola incompleta e nada na tela dizia isso. O site da LifeBox separa
em abas (Menu of the Week, Breakfasts & Snacks) e é esse o fluxo que ela
espera. Passar do limite continua permitido e cobrado como extra (§5.2) — o que
não pode é ficar ABAIXO e seguir. Desvio consciente do protótipo 6b, pedido
pela cliente; em DECISOES-ABERTAS.

A revisão lista **refeição e breakfast em blocos separados, com a cota ao
lado**, e o bloco de breakfast aparece mesmo VAZIO quando o plano tem cota: é a
única forma de a pessoa ver que falta o que ela pagou.

**Botão apagado sem explicação é beco sem saída.** Toda etapa diz o que falta
("Still to choose: 1 meals"), e o passo 1 lista as pendências. Foi assim que a
cliente travou: ZIP digitado, cidade vazia, botão morto e nenhuma mensagem —
ela só saiu trocando para retirada.

**O ZIP é conferido ENQUANTO SE DIGITA, não no `onBlur`.** Clicar num botão
desabilitado não tira o foco do campo, então o `onBlur` nunca disparava: quem
digitava o ZIP e tocava direto no botão não via nem "não entregamos aqui" nem
cidade nem motivo. Debounce de 500ms porque `fn_link_zip` tem limite por IP. O
`onBlur` fica, para quem sai do campo com menos de 5 dígitos.

**O campo Cidade é somente-leitura só quando a tabela a preencheu.** ZIP
atendido sem cidade em `zip_codes` deixava um campo vazio que não aceitava
digitação. Agora fica editável, com o aviso de escrever à mão.

**Cadastro achado pelo telefone sem rua ou sem ZIP abre os campos** (áudio
da cliente, 30/12/2026). Com cadastro, os campos ficam fechados atrás do
resumo "Entregar em…", que é onde mora o "Alterar endereço" — e o resumo só
aparece com rua. Quem tinha cadastro sem endereço via "ainda precisamos de
seu endereço e seu ZIP code" sem ter onde digitar. ZIP guardado que deixou
de ser atendido também abre os campos.

**Pedido mínimo do link, em PRODUTOS** (`settings.min_order_cents`, migration
20261230120000, DECISOES item 37). Refeições, breakfasts e adicionais pelo
preço do cardápio: sem entrega, sem tax, antes do cupom
(`fn_link_produtos_cents`), em entrega e em retirada. Só o link; a equipe
lança qualquer valor. Convive com o mínimo por ZIP, que segue sobre o total.
A prévia NÃO recusa: devolve `min_order_cents` e `produtos_cents`, e a
revisão diz quanto falta e trava o botão — recusar ali trocaria o resumo
inteiro por um erro. Quem recusa é o fechamento, com **LB427**. Nasce nulo;
o número é posto em Configurações › Link público, por
`fn_salvar_pedido_minimo` (`value` não aceita nulo, e "sem mínimo" é o null
de JSON).

**Grupo de botões não vai dentro de `<label>`** (`Grupo` em `link/ui.tsx`). O
label envolvendo botões cola o texto dela no nome acessível de CADA um —
"Como você quer receber? 🏠 Retirar…" — e aí dois botões diferentes casam com
o mesmo texto. Some no leitor de tela e quebra busca por nome.

`name_snapshot` é sempre português, porque é o que a cozinha lê (§5.5). Na
revisão do link o **rótulo** sai do catálogo no idioma da tela e só o **valor**
vem do servidor — senão aparece "Plano 10+5" no meio de uma tela em inglês.

**Cardápio aberto: `/cardapio`, sem nenhum dado** (pedido da cliente,
07/12/2026). Tem quem só quer olhar, e o link de pedido começa pelo telefone.
Não tem consulta nova: são as duas que o link já faz ANTES da identificação
(`fn_link_semana`, `fn_link_catalogo`), então não abre nada para o anon que
ele já não alcançasse. "Quero fazer meu pedido" leva a `/pedido` no mesmo
idioma; depois do cutoff o botão some e fica o aviso de quando reabre. Sem
preço e sem o menu da semana seguinte no fim de semana — as duas são decisão
dela, DECISOES-ABERTAS item 20.

**O cartão do prato é um só** (`CartaoPrato`), no pedido e no cardápio. Dois
cartões escritos à parte iam divergir na primeira vez que alguém mexesse num.
No cardápio as macros saem de TODOS os tamanhos, cada linha com o nome da
porção — quem só olha ainda não escolheu tamanho.

A grade também é uma só (`GradePratos`): o **Menu Brasileiro vem depois de
uma linha verde** com título (pedido da cliente, 07/12/2026), o mesmo verde da
cozinha. Separa depois do filtro de tag, então grupo vazio some com a linha.

**Duas colunas já no celular** (pedido da cliente, 08/12/2026, mostrando o
site dela): um prato por tela obrigava a rolar vinte telas. As macros viraram
tabela — rótulo em cima, número embaixo, uma linha por tamanho — porque
"Small Cal 380 Prot 31g…" corrido não cabe em 140px. Coluna vazia em todos os
tamanhos sai; vazia num só vira "—". `celular.spec` confere que os dois
primeiros pratos ficam lado a lado.

**Armadilha, já paga:** `fn_semana_atual()` dentro do `WHERE` não roda quando
`weeks` está vazia. Função volátil só é avaliada por linha varrida; sem linha,
a semana nunca é criada. O link abriria em branco justamente na segunda de
manhã, no primeiro acesso da semana. Chame para uma variável antes.

## Aviso para a automação (§9.2)

Ao fechar pedido pelo link, `fn_link_criar_pedido` chama `fn_notificar_pedido`,
que faz `net.http_post` (pg_net) para a URL em
`settings.webhook_order_confirmation`. Vai o texto **já montado** pelo template
de Configurações mais as variáveis soltas: o n8n entrega, não reescreve.

**O disparo é do banco, não do navegador.** Fechar a aba logo depois de
confirmar perderia a mensagem, e um bloqueador ou rede ruim também — e do lado
do cliente qualquer um poderia mandar payload inventado para o webhook.

**Os pratos vão em blocos, um por linha** (`{resumo_pedido}`, pedido da
cliente, 10/12/2026): um bloco por categoria e tamanho — "🍽️ 5 MEALS SMALL",
"🍽️ 2 MEALS LARGE (BRASILEIRO)", "☕ 5 BREAKFAST SMALL" —, que é o formato da
planilha dela. `{lista_pratos}` juntava quinze pratos numa vírgula só, e no
Personalizado o `{tamanho}` era o do PEDIDO: quem pediu Small e Large lia
"Personalizado · Small". Hoje o tamanho do Personalizado sai dos itens
("Small + Large"). A ficha do pedido agrupa igual (`pedidos/resumo.ts`),
porque a equipe confere uma contra a outra. A migration trocou o bloco do
template só onde ele ainda era o texto de fábrica.

**Webhook nunca derruba pedido.** `pg_net` é assíncrono e `fn_notificar_pedido`
engole o próprio erro: URL vazia desliga o aviso, URL quebrada grava
`webhook_confirmacao_falhou` no `audit_log` e o pedido segue. Perder a mensagem
é ruim; perder o pedido porque o n8n caiu seria pior.

O e2e **desliga o webhook** no `beforeAll` e devolve no `afterAll`: sem isso,
cada rodada mandaria a automação tentar um WhatsApp para número de teste.
O valor de antes começa **nulo**, não `''`: começando vazio, uma rodada que
caísse antes de ler o webhook gravaria `''` no `afterAll` e desligaria a
automação da cliente sem ninguém ver.

**`link.spec` só roda com o link ABERTO.** Depois do cutoff (quinta à noite
até domingo) a tela é "encerrado" e não há fluxo para testar; ele falhava no
primeiro teste e, por ser serial, levava os outros dezesseis junto. Hoje pula
no `beforeAll`, antes de criar massa, dizendo a semana e o motivo. Reabrir
mexendo no cutoff está fora de questão: reabriria para os clientes de verdade.

**Webhook que falha não pode falhar em silêncio.** Medido em 30/09/2026 contra
o Supabase, com destino pendurado: `net.http_post` devolve em **62 ms**, o
worker estoura nos 5000 ms configurados e a fila drena — o pedido nunca cai por
causa do n8n, como o desenho promete. O problema é o oposto: quando o envio
falha, `fn_notificar_pedido` já retornou e já gravou `webhook_confirmacao` no
audit **dizendo que enviou**; a falha cai em `net._http_response`, que o pg_net
apaga em 6 horas. O cliente fica sem as instruções de pagamento e ninguém sabe.

Por isso o aviso nasce PENDENTE em `webhook_avisos` e o desfecho é copiado por
`fn_conferir_avisos` — chamada pela tela da Semana ao abrir, que cobre a janela
de 6 horas sem instalar pg_cron. Aviso vencido sem resposta vira **falha
explícita**, não entrega por omissão: não saber se chegou é diferente de ter
chegado. A faixa na Semana lista os que não saíram, com botão de reenvio.

**Não se faz backfill do audit_log para essa tabela.** Tentei: os dois pedidos
reais viraram "falhou", inclusive um que já estava PAGO — a mensagem obviamente
chegou. Alarme que a equipe não consegue resolver é pior que nenhum.

## Bot do WhatsApp (n8n)

Mora no n8n, fluxo **"lifebox - bot"**, não no repositório. Lê o sistema pelas
mesmas funções anônimas do link (`fn_link_semana`, `fn_link_catalogo`,
`fn_link_cidades`, `fn_link_zip`), então preço, cardápio, cutoff e área de
entrega nunca ficam escritos no prompt: o princípio do catálogo vale para ele
também.

**A área de entrega vai como LISTA no prompt, não como ferramenta**
(`fn_link_cidades`, migration 20261228100000). Com ferramenta, o modelo
respondia de cabeça em uma de cada quatro perguntas, e nos testes disse "sim"
para Jamaica Plain, cujo ZIP a LifeBox ainda não atendia (entrou em
29/12/2026). Além da lista, o fluxo
confere em código as cidades e os ZIPs citados na mensagem e escreve o
resultado no prompt. Os bairros de Boston (Dorchester, JP…) são um mapa
bairro → ZIP no código do n8n: geografia, não cadastro. Quem decide se entrega
continua sendo `zip_codes`. A função devolve um OBJETO porque o nó HTTP do n8n
parte array em itens. Sem a função, o fluxo volta às ferramentas.

**A mensagem chega ao bot pela caixa de Conversas, não pela Evolution**
(30/12/2026). A Evolution manda os eventos para UM endereço só, o da "lifebox -
entrada", que grava a mensagem e só a repassa ao bot quando `fn_wa_receber`
devolve `bot: true` (conversa na Recepção e `wa_bot_ativo` ligado), com o id da
conversa junto. Antes de mandar, o bot confere de novo no banco o estado da
conversa e a chave: se alguém assumiu, ou desligou a Dani, enquanto ela
pensava, nada sai. O horário (fora do expediente da equipe) continua no CONFIG
do fluxo.

Quem diz que a equipe assumiu é o banco: responder pela caixa ou pelo celular
põe a conversa em atendimento, e ela volta para a Dani depois de
`wa_atendimento_horas` sem resposta da equipe. A pausa e a marca de envio que
moravam no Redis saíram; ele ficou com o buffer e a última conversa. **Cada
balão é registrado antes de sair** (`fn_wa_registrar_envio` → envio →
`fn_wa_status`), senão o eco contaria como resposta da equipe. O registro vai
um por vez, porque em paralelo os balões nasciam fora de ordem na caixa, e
**não repete em caso de falha**: o nó copiado da entrada tinha `retryOnFail`,
e no ensaio um INSERT repetido depois de uma resposta ruim gravou cada balão
três vezes.

Duas do nó HTTP do n8n, pagas no mesmo ensaio: a resposta
`application/vnd.pgrst.object+json` chega como TEXTO em `data`, porque o nó
não a reconhece como JSON (força `responseFormat: json`), e rpc que devolve
escalar (`"uuid"`) é recusada no modo JSON (usa `text`). A primeira passou o
primeiro cenário pelo motivo errado: a Dani ficava calada porque não lia a
chave, não porque a chave estava desligada.

Se a resposta promete que "a
equipe responde" sem ter chamado `chamar_equipe`, o aviso sai mesmo assim: o
modelo esquece a ferramenta, e sem ela ninguém fica sabendo. A saudação de
primeiro contato é montada pelo fluxo, não pelo modelo, que errava gênero e
idioma.

**Ensaio sem mandar WhatsApp:** copie o fluxo com os nós que falam com a
Evolution desligados (nó desligado passa o dado adiante sem fazer a
requisição), prefixo próprio nas chaves do Redis e TTL curto, e uma limpeza da
memória no Postgres no fim. Na cópia, o "Dani ligada?" lê uma chave de
`settings` só do ensaio, e o envio ao cliente vira um Code que devolve id
falso, para o registro e a confirmação rodarem de verdade. Mande payload no
formato `messages.upsert`, com `lifebox.conversation_id` de uma conversa
criada por `fn_wa_receber` com telefone +1555, e leia as execuções pela API. Nunca teste na instância de verdade: uma mensagem errada
vai para cliente real. Pontos que dependem da LifeBox: DECISOES-ABERTAS item 35.

**A IA se chama Dani e segue o documento de treinamento da cliente**
("LifeBox: treinamento da IA de atendimento", 28/12/2026, no Drive dela): o
roteiro do cliente novo em quatro passos, as frases dela com os mesmos
emojis, e a bateria "Testes antes de ligar", que é por onde se confere uma
mudança no prompt. As frases vão no prompt já com data, janela e link; o que
é cadastro continua vindo do sistema.

O prazo tem **três estados**, decididos pela hora: site aberto; **encaixe**
(fechou, mas até `ENCAIXE_ATE` — sexta 18h, no CONFIG do fluxo — a equipe
ainda tenta incluir, e ela anota e avisa); e **próxima** (já fala do domingo
seguinte). No encaixe a confirmação da cidade NÃO diz a data: "a próxima
entrega é dia 3" contradizia o "vou ver se dá tempo" do balão seguinte.

Fora do horário, problema e reclamação recebem a **mensagem automática**
("🤖 Mensagem automática… alguém da equipe vai verificar às 9 AM"), uma vez
por conversa; o balão que começa com 🤖 tira o cumprimento do fluxo. O nome
entra como `[nome]` no texto fixo e o primeiro nome só no fim do prompt:
nome no meio quebraria o cache de prompt da OpenAI, que vale para o começo
igual. Nome de perfil com número ou palavra de negócio ("Nails by…") não vira
nome.

Três coisas que a bateria pegou e que valem para mexer no prompt:

- **Exemplo concreto vaza.** A cozinha fica em Framingham, e o modelo pôs
  "Framingham" como cidade de quem nunca disse cidade, no aviso para a
  equipe. A descrição do campo diz agora que só vale a cidade que a PESSOA
  escreveu.
- **Campo obrigatório na ferramenta derruba a resposta inteira.** Faltou
  `resumo` numa chamada de `chamar_equipe` e o n8n recusou com "did not match
  expected schema": a cliente recebeu "tive um probleminha". Só `motivo` é
  obrigatório; o aviso se vira sem o resto.
- **Ele copia a própria primeira resposta.** "Quanto custa?" depois da tabela
  reenviava menu e cidade. A regra da conversa em andamento manda ler o que
  já foi mandado e não repetir.

No fluxo de TESTE dá para fixar a hora (`simularAgora`) e a semana
(`simularSemana`), e simular as funções que ainda não estão no Supabase
(`simularCidades`, `simularPagamento`). No bot de verdade nada disso é lido.

## Caixa de conversas (CRM, etapa 1)

Plano em `docs/PLANO-CRM-ETAPA1.md`; decisões da cliente no item 36 das
DECISOES. Modelo: as telas de Conversas e CRM do CliniSac, sem setores. A
conversa tem só três estados: `recepcao` (a Dani responde), `atendimento` (a
equipe assumiu) e `finalizada`. Migration 20261229120000.

**Quem grava é o n8n, com a service_role** (`fn_wa_receber`,
`fn_wa_registrar_envio`, `fn_wa_status`). A equipe só chama as funções da
tela, e cada uma tem o guarda de papel dentro. A resposta da equipe sai pelo
banco (`fn_wa_enviar` → pg_net → fluxo de envio do n8n), com o segredo de
`segredos` no cabeçalho. Essa tabela tem RLS sem policy nenhuma, porque
`settings` a equipe lê. A chave da Evolution nunca chega ao navegador: no
CliniSac ela vai no corpo de um webhook aberto.

**O eco é o ponto delicado.** Tudo o que a LifeBox manda volta da Evolution
como `fromMe`, e um `fromMe` que o sistema não reconhece é lido como a equipe
respondendo pelo celular. Isso põe a conversa em atendimento e cala a Dani.
Por isso quem manda REGISTRA antes (`fn_wa_registrar_envio`, linha pendente).
O eco que chega antes da confirmação casa com essa linha pelo texto, e o que
chega depois casa pelo `provider_id`, que é único. Envio que não passa por
esse registro aparece como resposta da equipe.

**O lead nasce na primeira mensagem RECEBIDA** de quem não é cliente, num
gatilho que engole o próprio erro (a mensagem nunca cai por causa do lead).
Conversa aberta por envio `sistema` não gera lead: a resposta ao menu de
segunda não é gente nova, e foi esse o problema do CliniSac com os lembretes.
A **conversão é no pedido PAGO** e se RECALCULA a partir dos pedidos
(`fn_lead_conversao`, gatilho em `orders`): pagamento desfeito, cancelado ou
apagado desfaz a conversão, e Parceria de $0 não conta.

**Telefone:** a Evolution entrega celular brasileiro sem o nono dígito, e o
cadastro pode estar com ou sem ele. A conversa nasce com o 9
(`fn_wa_telefone`), e todo cruzamento com cliente e lead usa
`fn_telefone_variantes`. Grupo, transmissão e `@lid` sem telefone resolvido
são ignorados. O n8n é quem resolve o `@lid` para o número.

**A Dani só responde se `bot: true`**, que `fn_wa_receber` devolve: a
conversa está na Recepção e `settings.wa_bot_ativo` está ligado (nasce
desligado). Em atendimento sem mensagem da equipe por `wa_atendimento_horas`
(12), a conversa volta para a Dani na próxima mensagem, sem pg_cron.

No teste, as funções do n8n rodam como o dono, não como service_role. No
cluster local a service_role não tem grant nas tabelas antigas (no Supabase
tem, por default privileges), e quem pode chamá-las já é provado por
`has_function_privilege`.

**A tela (`/conversas`, migration 20261230100000).** A lista vem inteira numa
consulta (centenas de conversas, não milhares), e abas e busca saem dela; no
teto de mil linhas do PostgREST a tela avisa. Aba, conversa aberta e busca
moram na URL. Atualiza pelo Realtime e, se o canal cair, a cada 15s como a
Montagem. O nome de quem atende vem de `fn_wa_equipe`: `profiles` só deixa
cada um ler a própria linha, e a Letícia veria "Em atendimento" sem saber com
quem.

**A confirmação do pedido também é registrada antes** (`fn_notificar_pedido`),
pelo mesmo motivo do eco, e o fluxo "Lifebox" do n8n não muda. Só com
`webhook_wa_enviar` preenchido: antes de a caixa receber, nenhum eco chega, e
cada pedido ganharia uma falha falsa depois de 10 minutos. O eco casa pelo
texto **sem contar espaço e quebra de linha** (`fn_wa_texto_igual`): o
WhatsApp pode devolver sem a quebra do fim, e eco que não casa vira "a equipe
respondeu".

**O liga/desliga da Dani está no cabeçalho da caixa** (`ChaveDaDani`,
30/12/2026), para Administrador e Operação, por `fn_wa_definir_bot`, que grava
quem mexeu no `audit_log`. O fluxo fica sempre conectado e ativo; a chave é
lida a cada mensagem, e desligar vale até para a resposta que ela estiver
escrevendo. Nasce desligada. Ligada, ela responde só fora do horário da
equipe, e a tela diz isso: o horário mora no CONFIG do n8n e o texto em
`QUANDO_A_DANI_RESPONDE`; mudou um, muda o outro.

`e2e/conversas.spec.ts` só LÊ. Assumir e responder ficam no SQL: a conversa só
nasce pelo n8n, e mexer numa de verdade tiraria um cliente da Dani. O botão
da Dani ele confere sem clicar, pelo mesmo motivo.

**Os fluxos do n8n são "lifebox - entrada" e "lifebox - enviar"** (30/12/2026,
ligados no mesmo dia, com a Evolution apontada para a entrada). Os dois usam
as credenciais "lifebox" que já existiam (a do Supabase com a service_role e a
da Evolution), então nenhuma chave passa por fora do n8n. A entrada repassa o
`messages.upsert` CRU para `/webhook/recebe` antes de tudo, e o comprovante
não percebe a troca. O envio confere o `x-lifebox-segredo` lendo `segredos`
com a mesma credencial. O endereço dos dois não vai para o repositório: o
caminho aleatório é a única proteção, como o do `/webhook/recebe`.

**A Evolution não manda `messages.upsert` do que sai pela API**, só do que sai
pelo celular. O que a API manda volta como `send.message`, que é um evento à
parte no webhook (`SEND_MESSAGE`). Sem ele, a confirmação de pedido ficava
pendente sem eco, e em 10 minutos a caixa dizia "não foi enviada" sobre uma
mensagem que o cliente já tinha respondido (30/12/2026, seis no primeiro dia).
A entrada trata o `send.message` como mensagem nossa e não baixa o anexo
de novo: quem mandou já o subiu. O comprovante não recebe esse evento. Hoje
três fluxos mandam pela API dessa instância, e os três registram antes de
enviar: o Confirma-pedido do "Lifebox", o "lifebox - enviar" e o bot. Os
avisos do bot para a equipe vão para a conversa "Você" e não são registrados:
a entrada os descarta pela marca invisível. Fluxo novo
que mande sem registrar aparece na caixa como resposta da equipe e cala a
Dani.

O que eles não fazem: **responder citando** (o nó da Evolution não tem o
campo, e por isso a tela não oferece).

## CRM, etapa 2: funil, lembretes e origem

Plano em `docs/PLANO-CRM-ETAPA2.md`; padrões no item 38 das DECISOES.
Migration 20261231100000, aplicada em 30/12/2026 (796 linhas idênticas).

**Reativação é sair da janela da Aguardando seleção**, não um número próprio:
as duas leem `aguardando_semanas`, e por isso ninguém fica nas duas listas nem
em nenhuma. O último pedido é o mais novo entre os do sistema (não
cancelados) e `customers.last_order_week_import`, que vem da planilha por
`supabase/tools/importar_ultima_semana.sql`. Essa coluna não é
`customer_weeks` de propósito: o item 23 continua de pé, e o Overview não a
conta.

**Quem "voltou" se recalcula a partir dos pedidos** (`crm_reativacoes`,
gatilho em `orders`), como a conversão do lead: pagamento desfeito, pedido
cancelado ou apagado desfazem a volta sem ninguém precisar lembrar. O
gatilho engole o próprio erro (`reativacao_falhou` no `audit_log`): nunca
derruba pedido.

**O lembrete grava os três** (cliente, lead e conversa), no que existia ao
criá-lo. Quem era lead e virou cliente depois tem o lembrete só com o lead,
então a ficha procura também pelos leads e pelas conversas do cliente
(`fetchLembretesDaPessoa`). Sem isso, o "até quinta eu decido" sumia da ficha
no dia da compra.

**Origem de anúncio, dois caminhos:** o `ad` que o n8n repassa do
`externalAdReply` (ainda não ligado no fluxo de entrada) e as frases prontas
dos anúncios, que são cadastro (`wa_ads_frases`). A frase casa por palavra
inteira, sem acento nem pontuação (`fn_crm_normalizar`), e precisa de 4
letras, senão "oi" marcaria todo mundo. A tela grava por
`fn_crm_salvar_origens_automaticas`, não por upsert: `value` não aceita nulo,
e "nenhuma origem" gravada como `''` passaria pelo `jsonb_typeof = 'string'`
do gatilho e quebraria no cast para uuid. Como o gatilho engole o erro, o
lead simplesmente deixaria de nascer.

**A Agenda é lista por dia, não grade de sete colunas.** No celular a grade
viraria sete caixas de 50px, e no computador cada coluna teria uns 150px
para nome, nota e quatro ações. As rotinas saem da própria semana (cutoff
cadastrado, sexta, domingo) e dos envios automáticos LIGADOS, na regra do
relógio (etapa 3): o que está desligado não aparece, que seria prometer o que
não sai.

O instante do primeiro contato vem em UTC: o dia que a tela mostra sai de
`noFuso()`, não de `slice(0, 10)`, que à noite em Boston daria o dia seguinte.

## CRM, etapa 3: envios automáticos

Plano em `docs/PLANO-CRM-ETAPA3.md`; padrões no item 40 das DECISOES.
Migration 20261231120000. Tela `/envios`, o "📲 Cobrar" da Semana e o bloco
"Envios automáticos" da ficha do cliente.

**Quem manda é o banco, e o relógio é o n8n** ("lifebox - disparos", a cada
minuto, porque o projeto não tem pg_cron). `fn_envio_tick` decide tudo:
cria a rodada da rotina que está na hora, e manda NO MÁXIMO uma mensagem por
chamada, no sistema inteiro. O intervalo sorteado mora em
`wa_disparos.proximo_em`, e a trava do intervalo mínimo olha o último envio
de QUALQUER rodada: menu e cobrança no mesmo dia não saem lado a lado. Dois
relógios ao mesmo tempo esbarram no advisory lock. O tick grava a hora em
`settings.wa_envio_relogio`, e a tela avisa quando ele para com gente na fila:
sem isso, "fila parada" e "relógio parado" teriam a mesma cara.

**Cada mensagem passa pela IA, e a IA vê só o modelo.** A variação é pedida
com as `{variáveis}` ainda entre chaves e conferida em
`fn_envio_variacao_valida` (as mesmas variáveis, nenhum número, link, `$` ou
chave solta que o modelo não tinha, tamanho parecido). O que passa dali vai
para o cliente sem ninguém ler, por isso a conferência é do banco e a do n8n
é só para poupar uma volta. Recusada duas vezes, a pessoa recebe o modelo.
**Sem resposta nenhuma, a fila espera**: setenta mensagens iguais seriam o
padrão que o ritmo existe para evitar. O item volta à IA em 10 minutos.

**Antes de cada envio a pessoa é conferida de novo** (`fn_envio_motivo`),
porque entre a criação da rodada e a vez dela passam horas. O motivo de quem
sai fica no item, e é o que a ficha e a tela mostram. "Está falando com a
equipe" é conversa em atendimento com resposta da equipe dentro de
`wa_atendimento_horas`: mandar o menu no meio de um atendimento atravessaria a
conversa.

**O envio é o mesmo da resposta da equipe**: `fn_wa_registrar_envio` com
autor `sistema` e o pg_net para o "lifebox - enviar". Registrar antes é o que
faz o eco não ser lido como a equipe respondendo (seção da caixa).

Fora da janela do dia, o tick cancela a sobra: o dia seguinte tem a própria
rotina, e cobrança às 22h é pior que nenhuma. Pelo mesmo motivo
`fn_envio_salvar_rotina` recusa ligar rotina com hora depois do fim da janela
(ela nunca sairia, calada), e `fn_envio_cobrar` recusa fora da janela.

`fn_envio_publico` ("Ver quem recebe agora") chama
`fn_preencher_aguardando_interno`: a primeira coluna se enche ao abrir a
Semana, e sem isso a lista da segunda de manhã sairia vazia. Foi pelo mesmo
motivo que `fn_preencher_aguardando` virou `security definer` com guarda: o
tick roda como o dono, e a Semana como a equipe.

**Teste SQL do relógio**: `now()` é fixo dentro da transação, então o teste
anda no tempo mexendo em `proximo_em` e `enviado_em` em vez de esperar. As
chamadas ao pg_net ficam em `net.chamadas` no stub local e nunca saem no
Supabase, porque o rollback desfaz a fila do pg_net.

`e2e/envios.spec.ts` só LÊ. Ligar rotina, salvar ritmo ou mandar cobrança
mandaria WhatsApp para cliente de verdade pelas horas seguintes.

**O prompt da IA mora no n8n e foi ensaiado** (30/12/2026), num fluxo
descartável com os mesmos nós e só a OpenAI, sem banco nem WhatsApp: os
quatro modelos, três vezes cada, e seis lembretes. Três coisas mudaram o
resultado, e valem para mexer no prompt:

- **A IA não sabe em que a variável vira.** Escrevia "encerra em
  {fechamento}" e "no dia {data_entrega}", que chegam como "em sexta (01/01)
  às 6 PM". O prompt descreve cada uma, SEM exemplo com número: exemplo
  concreto vaza (seção do bot), e aqui o validador ainda recusaria o número.
- **"A mesma ideia" não segurou o sentido.** Uma versão do último dia tirou o
  "hoje é o último dia". O validador não vê perda de sentido; quem segura é a
  regra do prompt de que nada some, prazo e urgência inclusive.
- **Um estilo sorteado por pedido deu duas versões IDÊNTICAS em três
  lembretes**, que é exatamente o padrão que se quer evitar. Dois estilos
  sorteados e temperatura 1,1 deram seis diferentes em seis.

Mudou o prompt, rode o ensaio de novo antes de confiar: o que sai dali vai
para o cliente sem ninguém ler.

## Montagem e bags

Marcar **Montado** e registrar o envio da bag são a mesma operação
(`fn_marcar_montado`, §6.7): separar as duas faria o saldo mentir sem dar erro
nenhum — só aparece semanas depois, faltando bag na cozinha. A função é
idempotente: clicar de novo ou corrigir o número **ajusta** o movimento em vez
de empilhar outro.

Fora do controle de bag, com 0: quem não usa bag térmica e quem retira na
cozinha (pick-up).

**Duas folhas, e as duas são para imprimir** (reunião de 22/09/2026; colunas
revistas em 11/12 e de novo em 14/12/2026, com a planilha "W49" dela). A
*Cozinha* segue a aba "Boston" do modelo: **Nº, cliente, o pedido, as notas,
bag e gelo** (telefone, endereço e cidade saíram em 20/12/2026, a pedido
dela: quem monta não usa), cabeçalho preto e nota com fundo
laranja também no papel (`print-color-adjust: exact`) — e o **Montado** mora
nela (fora do papel), porque é a folha de quem monta e ela pediu para tirá-lo
do driver. Notas na cozinha: a nota da cozinha do cadastro (`office_notes`,
"📦 Notas para a cozinha") e a observação do pedido — **sem a de entrega**,
que desde 20/12/2026 é só do driver (relato da cliente: "a cozinha vê notas
que eram para o driver"). Cada nota tem uma folha só. O *Driver* fica com endereço e a troca de rota, **bags, gelo,
Coletar** e as notas de entrega, sem o pedido. Bags e gelo aparecem nas duas,
o mesmo dado. A visão e a rota moram na URL, então imprimir a folha de uma
rota é mandar um link.

Mover o Montado de folha mexeu nos testes de ação (`montagem.spec`,
`operacao.spec`): eles clicam na folha da COZINHA desde 14/12.

**"Exportar para Excel" é a folha da ROTA aberta, no modelo dela**
(`planilhaFolha`, 14/12/2026, aba "Marlborough" da planilha): .xlsx com o
nome da rota em cima e as colunas e rótulos dela — Nº, Customer, Phone,
Address, City, ORDER, DELIVERY & PICK UP NOTES, BAG, ICE —, cabeçalho preto,
o pedido em blocos com a cor de cada um (Large `FF6D01`, Medium `4285F4`,
Brasileiro `34A853`, kit `D30D67`, as cores da planilha dela) e a nota em
fundo laranja. Sem ZIP e sem Montado. Até 14/12 era um CSV da semana inteira
com a coluna Rota, e ela abriu a planilha e viu as rotas juntas mesmo tendo
escolhido uma: cada rota é a folha de um motorista. A altura da linha vai no
arquivo, porque nem todo leitor recalcula ao abrir e o pedido de dez pratos
apareceria cortado.

**"Planilha da rota" é o arquivo do programa de rota** (`planilhaRota`,
pedido da cliente, 13/12/2026, com o modelo dela): **.xlsx de verdade**, uma
rota por arquivo, SEM cabeçalho — nome, telefone, endereço, cidade — e a
cozinha na primeira linha ("COZINHA", "TELEFONE", rua, cidade). Depois das
quatro, notas de entrega e bags (14/12/2026, com a planilha dela de exemplo);
as quatro primeiras não mudam de lugar, que é o que o programa lê. O CSV
completo tinha de ser limpo à mão toda semana antes de subir. O
endereço da cozinha é cadastro (`settings.kitchen_address`, Configurações ›
Cutoff e cozinha). O .xlsx sai de `lib/xlsx.ts`, sem biblioteca: um zip
"store" com meia dúzia de XML, conferido no openpyxl. Desde 14/12 ele sabe
estilo de célula e cor por trecho dentro da célula (rich text), para a folha
no modelo dela; texto puro continua sendo string.

**A folha da cozinha é um prato por linha, em blocos** (reunião de
14/12/2026, com a planilha dela): um bloco por categoria e tamanho — "5 MEALS
SMALL", "2 MEALS LARGE (BRASILEIRO)" —, a quantidade na frente e o nome
depois, e o tamanho só no título, não repetido em cada prato
(`blocosDaSacola`, que reaproveita o `blocosDePratos` da ficha do pedido e
mantém a ordem do menu dentro do bloco). **Large alaranjado, Medium azul,
Small preto, e o Menu Brasileiro SEMPRE verde**, com fundo — mesmo num pedido
só de brasileiro. Até 14/12 o verde só aparecia quando o pedido misturava as
duas categorias; ela revogou. O verde ganha do tamanho.

**Semana, Produção e Montagem voltam no tempo** (mesma reunião: "hoje é a
W51, tem um botão para eu regredir para a W50 e ver tudo que aconteceu").
`semana/navegacao.tsx` é um só para as três: `useSemanaDaUrl` e
`NavegadorSemana` (◀ ▶ e "Voltar para a semana atual"). A semana mora na URL
(`?semana=2026-W49`); sem o parâmetro, a do calendário por
`fn_semana_corrente`, como antes. Semana passada é **consulta**: na Montagem
travam Montado, bags, gelo, rota e trajeto (desmarcar depois do domingo
mexeria no saldo de uma sacola que já voltou ou não); na Semana some o "Novo
pedido" e o "Lançar pedido" do cartão avisa em vez de abrir — pedido novo
numa semana fechada entraria numa produção que já saiu. Pagamento atrasado
continua acertável lá, que é caso real.

**A folha se atualiza sozinha**, a cada 15s com a aba visível e ao voltar
para ela ("se mover um, o outro move lá também"). A ordem do trajeto sempre
foi uma só, `delivery_seq`, para as duas folhas; o que faltava era a OUTRA
tela, no tablet da cozinha, saber que mudou. Não atualiza com um campo em
foco, senão o número de bags que a pessoa digita seria reescrito.

**Etiqueta da bag: nome maior e desenho mais alto** (vídeo da cliente,
20/12/2026). Nome e parada passaram de 9 para 11pt, para o driver ler; nome
comprido desce para 10 ou 9pt em vez de virar "…". Impresso, o topo ficava
em branco e o logo encostava no recorte de baixo: o conteúdo de cada
etiqueta subiu 0,06". A grade da folha não mudou.

**Etiquetas das bags por rota, com o número da parada** (mesma reunião): o
botão da Montagem leva `?rota=` da aba aberta, a página troca de rota ou mostra
todas, e cada etiqueta leva ao lado do nome o "#" da folha — que recomeça em
cada rota. A numeração sai de `paradasNumeradas`, a mesma lista de abas da
Montagem (`abasDaMontagem`): a sacola tem de casar com a linha do driver.

**Bags em casa, à mão** (`fn_definir_bags_em_casa`, migration
20261214100000): o botão "🎒 Bags" em cada cartão de Aguardando seleção abre
uma janelinha com o campo — é a lista que a equipe repassa na segunda para
saber o que coletar —, e o mesmo campo está na ficha do cliente. Não grava saldo — grava o movimento `adjustment` com a
diferença, e `v_bag_balance`, a coleta e o estoque acompanham sozinhos. É para
a bag que já estava com a pessoa antes do sistema, ou que o controle perdeu.

**Dentro do pedido, os pratos saem na sequência do MENU da semana**
(`montagem/ordem.ts`, pedido da cliente, 11/12/2026: "senão domingo fica um
caos"). A cozinha monta a sacola na ordem da folha, e a folha de Produção já
seguia o menu. A Montagem usava `order_items.position`, que é a ordem de ENTRADA
no pedido: pelo link coincidia, mas pedido lançado pela equipe, editado ou
Personalizado saía embaralhado. Blocos como na planilha dela — refeições,
Brasileiro, breakfast —, Small antes de Large, e então `menu_dishes.position`.
Prato fora do menu da semana vai para o fim do bloco. O `montagem.spec` lança
o breakfast PRIMEIRO para provar que a ordem não vem da entrada.

**Ordenar o menu numera o menu INTEIRO, não só a lista recebida.** A tela
manda apenas os pratos ligados — é o que a equipe organiza. Numerar 1..N só
esses deixava o prato desligado com a posição velha dentro da faixa, e religá-lo
no ciclo seguinte (§4) devolvia o empate que a migration de 06/10 tinha
acabado: dois pratos na mesma posição, folha saindo numa ordem hoje e noutra
amanhã. `fn_ordenar_menu` empurra o resto do menu para o fim. Teste que manda o
menu inteiro não pega isso — o de `semanas_test.sql` manda só os ativos, que é
a chamada que a tela faz.

**Ordenar recusa lixo em vez de dizer que gravou.** Medido: id de outra semana
devolvia 0 linhas em silêncio e a tela chamava `onMudou()` como se tivesse
gravado; id repetido (arrasto duplo) deixava a posição com o valor da última
ocorrência, que depende da ordem em que o executor aplicou — não determinístico.
Hoje as duas funções conferem duplicata, escopo e contagem, e levantam. Lista
vazia continua sendo zero legítimo: não há o que gravar.

**Cancelar pedido já montado deixa a bag com o cliente, e a tela diz isso.** O
saldo está certo — a bag saiu fisicamente e cancelar pagamento não a traz de
volta. O problema era o silêncio: a parada some da folha no mesmo instante, e a
bag virava uma que sumiu do controle, aparecendo semanas depois faltando na
cozinha.

`orders.delivery_seq` é a ordem do trajeto, definida arrastando a linha (ou
pelas setas, que é o mesmo recurso para o teclado e para o toque). É por
SEMANA, não do cliente: o trajeto muda conforme quem pediu. Nulo vai para o
fim, senão parada nova cairia no meio de um trajeto já organizado. Quem grava é
`fn_ordenar_entrega`, a rota inteira numa chamada — um UPDATE por parada
deixaria duas na mesma posição se parasse no meio.

Desmarcar é desfazer clique errado, não apagar história: com devolução já
registrada a função **recusa**, senão o saldo ficaria negativo — alguém teria
devolvido o que o sistema diz que nunca saiu. A mensagem é escrita para quem
está na folha, então a tela **tem** de mostrá-la; ação de tela que engole
`error` da RPC vira clique sem efeito e sem explicação.

Saldo e estoque são globais: `bag_stock_total` é `settings` e não tem dono.
Teste que mexe neles guarda o valor de antes e devolve no `afterAll`, e mede
**diferença**, nunca valor absoluto.

## Etiquetas (Avery)

Pedido da cliente, 08/12/2026. **Produção › Etiquetas das marmitas** (4×2", 10
por folha, uma por marmita) e **Montagem › Etiquetas das bags** (2⅝×1", 30 por
folha, **uma por bag**, numerada "1/2"). Ficam em `/etiquetas/*`, **fora do
`AppLayout`**: a barra lateral e o respiro da tela deslocariam o recorte no
papel. O guarda é o da tela de onde o botão sai.

**Abrem na MESMA aba.** A primeira versão usava `target="_blank"`, e o Voltar
navegava dentro da aba nova: cada impressão deixava uma aba a mais (relato
da cliente, 08/12/2026). Voltar é `navigate(-1)`, que devolve a Montagem com a
rota e a visão da URL; sem histórico (link colado), cai na tela de origem.

**Tudo em polegada e `position: absolute`**, com `@page { size: letter;
margin: 0 }`. Grid com `gap` arredonda em pixel e o erro acumula linha a linha
até a décima etiqueta sair cortada. A geometria fecha em 8½×11 e
`regras.test.ts` prende a conta. O que ainda estraga a impressão é o diálogo:
"Ajustar à página" encolhe uns 3%, e a página diz isso com as palavras do
diálogo.

O desenho reproduz os 8 modelos da cliente (Classic/Breakfast × S/L × 3/4
campos). Os PNGs dela têm 300 dpi exatos, então pixel ÷ 300 dá a polegada que
está no código. As regras da faixa de nutrição ficam em `etiquetas/regras.ts`:
campo **nulo sai**, os outros se redistribuem e a faixa some se não sobrar
nenhum. **Zero só aparece quando foi cadastrado**: "0 g Fat" num prato sem
dado afirmaria uma medição que ninguém fez.

**Breakfast sem nenhuma nutrição cadastrada não tem etiqueta** (pedido da
cliente, 11/12/2026): o modelo de breakfast é a faixa de nutrição, e sem ela
sobraria só o nome. Refeição sem nutrição continua saindo — o nome e o
"aquecer" ainda servem.

**Em inglês, inclusive o nome do prato** (pedido da cliente, 13/12/2026):
`fn_etiquetas_marmitas` devolve `dish_name_en` do cadastro (migration
20261213100000); o `name_snapshot` em português segue sendo o da folha da
cozinha. Sem tradução, a etiqueta usa o português em vez de sair sem nome.

**O desenho corre de cima para baixo** (mesmo dia: "as primeiras saem
cortadas" e "sem nutrição, o aquecimento pulou para baixo"). A faixa e o
"Heating instructions" ficavam em alturas fixas dos modelos, o aquecer a
0,08" da borda — qualquer folga da impressora o cortava. Hoje cada bloco vem
logo depois do anterior, a sobra fica no pé, e o nome encolhe com o tamanho
(o inglês chega a 80 letras).

**Etiqueta avulsa de um prato:** `/etiquetas/prato/:id`, pelo "🏷️ Etiqueta"
do cartão do prato e pelo "Imprimir etiqueta" de Editar. Tamanho, quantidade
e posição na folha na URL. É o MESMO `Marmita` e a mesma `etiquetasMarmitas`
da folha da semana — duas etiquetas do mesmo prato não podem sair diferentes
conforme o botão. Lê as tabelas direto: quem abre o Catálogo é a equipe.

A Cozinha não lê `dish_nutrition` (§3), e é ela quem imprime. Por isso as
marmitas vêm de `fn_etiquetas_marmitas` (security definer, qualquer perfil
ativo), que devolve a contagem de `v_production` já com a macro **do tamanho**.
Abrir a tabela para ela obrigaria a refazer a contagem no front, numa segunda
cópia da regra.

A etiqueta da bag usa o nome do adicional em **inglês** (`addons.name_en`) e
pula a linha com variante, que é a composição do kit. Os pontos que os modelos
não cobriam estão em DECISOES-ABERTAS item 22.

## Telefone

`src/lib/telefone.ts` normaliza para **E.164** — é o identificador que cruza
cliente e conversa do WhatsApp (§2). Errar aqui não dá erro visível: cria
cliente duplicado e faz a automação do n8n não achar o pedido de quem mandou o
comprovante.

Dois países, e só dois: **EUA** (`+1` + 10 dígitos) e **Brasil** (`+55` + DDD +
8 ou 9). O Brasil entrou porque quem chegou há pouco em Boston mantém o número
de lá no WhatsApp — recusá-lo fechava a porta para parte do público. Quem
valida no servidor é `fn_telefone_valido`; a entrega continua presa ao ZIP.

`normalizarTelefone` **recusa** o que é ambíguo (7 ou 9 dígitos, 11 sem começar
em 1) em vez de chutar código de país. A planilha real tem `(781) 518-6457`,
`774-239-8922` e `7819291049` na mesma coluna — todos viram `+17815186457`.
E **nunca se chuta `+55` em número curto**: 10 dígitos continuam sendo dos EUA,
mesmo começando em 55 (551 é código de área de New Jersey). O Brasil só é
reconhecido pelo tamanho, 12 ou 13 dígitos, que os EUA não têm.

Ao apagar cliente pela API REST nos testes, **encode o telefone**: o `+` vira
espaço numa query string e o filtro não casa.

## Rota e notas do cliente

**Rota se troca na própria linha** (`SeletorRota`, `fn_definir_rota`, migration
20261211160000, relato da cliente, 11/12/2026: "trocar cliente de rota
acontece direto"). Era editável só dentro de Editar, no meio do cadastro
inteiro; a planilha dela troca num menu na linha. O menu está na lista de
Clientes, na ficha e na folha do DRIVER da Montagem. É função, não UPDATE,
porque `delivery_seq` vale dentro da rota: quem muda leva o número da rota
velha e cairia no meio do trajeto organizado da nova. A função zera a
posição nas semanas que não terminaram — nulo vai para o fim.

**As notas do cadastro se editam na ficha** (mesmo dia: "não achamos como pôr
delivery notes depois que o cliente já tem cadastro"). A ficha só mostrava o
bloco quando a nota existia, então nota vazia não tinha onde clicar. Hoje as
três — entrega, kitchen e internas/montagem — aparecem sempre, com
"＋ Adicionar" ou "Editar", e o UPDATE confere a linha que voltou.

**O selo de Lead segue a semana, não a coluna** (`clientes/lead.ts`, relato
da cliente, 11/12/2026: "todo mundo que entrou esta semana aparece como Old
Lead"). O banco vira `lead_type = old` no primeiro pedido (§6.2); para a
equipe, quem estreou nesta semana é New, e Old só da semana seguinte em
diante. O selo sai dos pedidos ativos: pedido em semana anterior à corrente
é Old, só nesta ou adiante é New, sem pedido vale o cadastro. Passa sozinho
na segunda. A coluna não mudou. DECISOES-ABERTAS item 31.

## ZIP codes

Duas coisas que NÃO podem se misturar:

- **"que cidade é esse ZIP"** — conveniência. `src/lib/zip.ts` consulta
  api.zippopotam.us (pública, sem chave). Pode falhar, pode estar fora do ar:
  toda função devolve `null` em vez de lançar, e o formulário segue com a
  pessoa digitando à mão.
- **"nós entregamos nesse ZIP"** — regra de negócio (§6.1). Quem responde é
  SEMPRE a tabela `zip_codes`. Nenhuma API externa decide se um pedido fecha.

O caminho principal de cadastro é **por cidade**: a equipe sabe as cidades que
atende, não os CEPs. `zipsDaCidade('Framingham')` traz os 5 ZIPs de uma vez —
as 27 cidades da W37 rendem ~84 ZIPs. A rota segue editável por ZIP, porque não
é estritamente geográfica (Ashland é South Shore).

## Menus do ciclo

4 menus em rotação automática (§4). **Conta semanas CORRIDAS, não o número da
semana no ano** (migration 20261207150000): 2026 tem 53 semanas ISO, e pela
conta antiga a W53 e a 2027-W01 davam o mesmo menu e todo o rodízio do ano
seguinte andava uma casa. `menu_cycle_offset` em `settings` casa o ciclo com o
da LifeBox; mudá-lo só vale para semana criada depois — a que já existe tem o
`menu_id` gravado e se troca na própria linha. A trava do menu em execução **só vale
quando a semana já tem pedido** — menu sem pedido nenhum segue editável, senão
a equipe ficaria presa à toa. Sem semanas cadastradas, nada trava.

**Busca por nome** (reunião de 14/12/2026), em `?busca=` como todo filtro:
sem acento e sem caixa, casa o português e o inglês, todas as palavras. Só
filtra as colunas do catálogo; a "Ordem do menu" embaixo continua inteira,
porque reordenar uma lista filtrada esconderia de quem arrasta o que está
entre dois pratos.

Tirar um prato que está em pedido abre confirmação listando os afetados
(`pedidosUsandoPrato`, tela 5d). Tirar do menu **não apaga o prato**: ele volta
noutro ciclo.

Fotos vão para o bucket `dish-photos` (migration 0800): leitura pública, porque
o link público é sem sessão; escrita só para a equipe. O upload acontece
**depois** de o prato ter id, para o caminho no Storage nunca colidir.

Os **adicionais** usam o mesmo bucket, em `addons/<id>/`. A coluna
`addons.photo` existia desde a primeira migration e o link já a mostrava, mas
a tela não tinha onde trocá-la (relato da cliente, 08/12/2026, sobre os
detox). O e2e apaga do Storage só a pasta do adicional que ele criou: o bucket
é o mesmo das fotos da cliente.

## Informação nutricional

**É por prato E tamanho** (`dish_nutrition`, migration 20261202100000), não por
prato. A planilha que a LifeBox mantém traz os dois: o Frango teriyaki tem 415
kcal no Small e 630 no Large. Com um campo só, quem pedia Large lia o número de
outra pessoa — e o site dela mostra os dois, então a diferença chegaria ao
cliente. É a mesma forma que o preço já tem, e pelo mesmo motivo: o valor muda
com o tamanho.

`numeric`, não `int`: a planilha tem 4,5 g de proteína e 29,5 g de carboidrato.
Arredondar valor que a cliente digitou é mudar o cadastro dela sem avisar.

O cartão do link mostra a linha do tamanho ESCOLHIDO. No Personalizado, onde a
mesma pessoa pede Small e Large do mesmo prato, sai uma linha por tamanho **com
o nome do tamanho do lado** — número de macro sem dizer de qual porção é seria
pior que não mostrar, porque alguém confere a dieta por ele.

As quatro colunas antigas de `dishes` foram embora na mesma migration: duas
respostas para "quantas calorias tem este prato" não dariam erro nenhum, só um
número velho na tela.

## Catálogo da cliente

`supabase/tools/importar_catalogo.{sh,sql}` carrega o catálogo da planilha
"Nutritional Facts menu 2026", transcrita em `catalogo_lifebox_2026.json`.
**Não é migration** — é operação, e roda de novo a cada planilha nova.

- Prato que sai do catálogo é **desativado, nunca apagado**: `order_items.dish_id`
  não tem cascade e o DELETE falharia calado. O histórico não se perde de todo
  jeito, porque o pedido guarda nome e preço em snapshot (§2).
- Casa por `(name_pt, categoria)` **entre os ativos**, e por isso roda duas vezes
  sem duplicar. Só entre os ativos importa: "Feijoada saudável…" existe no
  catálogo velho e no da planilha, e o velho tem pedido preso nele.
- Aba A vai para o Menu 1, B para o 2, C para o 3, D para o 4. Aba vazia usa
  a do par (C → A, D → B), senão a semana que cair nela abre o link sem prato
  nenhum, calada. Foi assim até 07/12/2026, quando C e D chegaram.
- **O script não refaz o menu do zero.** Tira o prato que saiu da aba, põe o
  que entrou, e o que já estava fica com a posição e o liga/desliga da tela. A
  primeira versão fazia `delete from menu_dishes` e reinseria tudo; em
  07/12/2026 a equipe tinha reordenado o Menu 2 — o da semana EM ANDAMENTO — e
  rodar a planilha nova teria desfeito isso sem aviso. Pelo mesmo motivo,
  `fotos_para_o_storage.py` não troca a foto de prato que já tem outra: foi a
  equipe que trocou, na tela, e a planilha não sabe disso.
- Os 20 pratos do **Menu Brasileiro vêm sem macros** na planilha, e os 10 de C
  e D também sem foto. Entram assim e o cartão esconde o que falta.

Mexer em `menu_dishes` de menu que já teve pedido é seguro: a folha da cozinha e
a matriz saem de `order_items`, que tem snapshot. O que `menu_dishes` decide é o
que o link oferece **na semana corrente**.

**As fotos vêm do Drive, em dois passos** (`fotos_do_drive.py` e depois
`fotos_para_o_storage.py`). Separados de propósito: queda de rede no download
deixaria metade do catálogo com foto e metade sem.

- **Reduzir não é capricho.** As fotos da cliente são PNG de 1024×1536 com até
  3 MB, e o cartão mostra 20 pratos por página — seriam **60 MB** no celular do
  cliente antes de aparecer o primeiro prato. A 900px de largura e JPEG 82 os
  80,8 MB viraram **4,7 MB**, e ainda cobre tela retina num cartão de ~380px. A
  foto vai inteira, só menor: o corte 4:3 é do CSS (`object-cover`), e cortar na
  origem tiraria a chance de reenquadrar depois.
- O caminho no Storage é `<dish_id>/planilha-2026.jpg`, **nome fixo** com
  upsert. A tela usa timestamp porque a pessoa troca a foto à mão; aqui o
  arquivo é sempre o mesmo da planilha, e nome fixo deixa rodar de novo sem
  empilhar órfão no bucket.
- Quando o Drive recusa o download ele responde **200 com uma página HTML**.
  Por isso o script abre cada arquivo com o Pillow antes de aceitar: sem isso o
  catálogo ficaria com 40 arquivos que o navegador não abre, e isso só
  apareceria na tela do cliente.
- Os arquivos ficam em `.private/fotos/`, que o `.gitignore` já cobre — são
  80 MB e o Drive da cliente já os guarda.

Feito em 02/12/2026: 40 de 40, conferidas pelo endpoint anônimo (as 20 da
semana corrente com foto, e a URL pública abrindo sem sessão). Em 07/12/2026,
Menus C e D: 40 pratos e 30 fotos novas (68 arquivos únicos, 90,7 → 8,1 MB).

A planilha sai do Drive em xlsx pelo link de exportação
(`/spreadsheets/d/<id>/export?format=xlsx`), porque a leitura pelo conector do
Drive devolve só uma AMOSTRA de cada aba — veio com 2 brasileiros por menu e
nenhum breakfast, e parecia a planilha inteira.

## Base de clientes da planilha

`supabase/tools/clientes_da_planilha.py` converte a planilha da LifeBox em
`.private/clientes/clientes.json`, e `importar_clientes.sql` carrega. É dado
real (§12): a planilha e o JSON ficam em `.private/`, e o conversor não
imprime nome, telefone nem endereço, só contagem e número de linha.

Casa pelo telefone E.164. **Cliente que já existe só ganha o que está vazio**:
o que está no banco veio da equipe ou do próprio cliente no link, e é mais
novo que a planilha. Rodar duas vezes não muda nada. Telefone ambíguo fica de
fora, listado pela linha, pelas mesmas regras de `src/lib/telefone.ts`.

A forma de pagamento e a semana do último pedido **não** entram: são do
pedido, e criar `customer_weeks` sem pedido faria o Overview contar quem não
comprou. DECISOES-ABERTAS item 23.

## Pedido Personalizado (§5.3)

O servidor sempre soube fazer — `fn_price_order` com `kind = 'custom'` cobra
por unidade, com o preço vindo de `custom_unit_prices` e as chaves de tax e
delivery de `settings`. O que faltava era a tela: o botão existia e não abria
nada.

**A quantidade é por PRATO E TAMANHO**, não por prato. O §5.3 cita "3 Small +
3 Large" como caso comum, e o preço é unitário por tamanho — por isso a chave
do contador é `prato:tamanho` aqui, e só `prato` no plano, onde o tamanho é um
só para o pedido inteiro. Trocar de tipo zera os pratos: as chaves mudam de
formato e o que sobrasse viraria item fantasma, invisível na tela e presente no
que vai para o servidor.

O resumo escreve o tamanho na linha. Sem isso o mesmo prato em S e em L aparece
como duas linhas iguais com preços diferentes.

**O Catálogo avisa quando o Personalizado sai mais barato que um plano**
(`catalogo/personalizado.ts`, relato da cliente, 18/12/2026: "10 refeições
saem 125 e 11 personalizadas dão 119"). A conta estava certa. O unitário
provisório do protótipo ($9.30) ficou no cadastro, abaixo da refeição de
qualquer plano, e o link deixava o cliente escolher o mais barato. O aviso
compara N refeições no Personalizado com o plano de N, antes de tax e
entrega, e mostra o mínimo por tamanho. Não decide preço: o valor é cadastro.

**Adicional "só com plano" vai no Personalizado com prato** (relato da
cliente, 17/12/2026, em vídeo, migration 20261217100000). O §5.4 diz que o
5 Juices vai "junto com um Fresh Plan", e `fn_price_order` recusava tudo que
não fosse `kind = 'plan'`: Personalizado com 5 marmitas e os sucos travava o
resumo. O que a regra barra é o suco SOZINHO — "Só adicionais" e
Personalizado sem prato continuam recusando. DECISOES-ABERTAS item 34.

**Tamanho desativado não vende em lugar nenhum** (14/12/2026, revisto em
15/12). Na reunião de 14/12 o Medium voltou ao Personalizado da equipe; no
dia seguinte a LifeBox cancelou — não vai mais ter Medium. A ficha de lançar
e o Catálogo mostram só `sizes.active`. O que ficou daquele dia: Produção e
Montagem leem TODOS os tamanhos (`fetchProducao` filtrava `active` e sumiria
com a coluna de um pedido antigo) e mostram só os que aparecem na semana, com
Medium em azul; e o link, cuja tela é do cliente, recusa item em tamanho
desativado no servidor (`fn_link_validar_itens`, LB422, migration
20261214110000).

## Retirar plano

O plano tinha `active` desde a primeira migration e o link já o respeitava, mas
a linha só tinha "Editar" — o plano criado por engano ficava no topo do
catálogo para sempre (relato da cliente, 03/12/2026). Hoje há dois botões:

- **Desativar** tira do link, das telas de pedido e de cliente e da tabela de
  extras, e deixa no Catálogo, esmaecido e no fim, para poder voltar.
- **Apagar** tira do Catálogo também, de qualquer plano, com confirmação. A
  primeira versão só deixava apagar plano sem pedido, e a equipe pediu o botão
  para todos: desativado, o "10 refe" continuava ali.

**Apagar plano com pedido não apaga a linha** (`fn_remover_plano`, migration
20261203110000). Apagar de fato obrigaria a apagar os pedidos — histórico,
inclusive pago — ou deixá-los com `plan_id` nulo, e aí o Overview os conta em
plano nenhum e a ficha perde o nome. O plano ganha `deleted_at` e `active =
false`: some de toda tela, e os pedidos antigos continuam dizendo qual plano
era. Sem pedido, sai do banco de fato. Para quem clica, é igual.

`active = false` junto é de propósito: link, validação do pedido (LB422) e as
telas de Clientes e Pedidos já filtram por ele, e nenhum precisou aprender a
coluna nova. Só o Catálogo filtra `deleted_at`, porque é o único que lista
inativo. Pedido **cancelado** também conta como uso: a FK não sabe de status.

O UPDATE de `active` confere a linha que voltou (`definirPlanoAtivo`), e
`planos_test.sql` prende o porquê: a Operação recebe **zero linhas, sem erro**.

**Ordem de deploy:** a tela chama `fn_planos_em_uso` e filtra `deleted_at` ao
abrir. Push antes da migration no Supabase derruba o Catálogo inteiro no estado
de erro até alguém aplicá-la. Migration primeiro, push depois.

## Preço na tela de Catálogo

O campo canônico é o preço **base**, pré-tax; o final é derivado e mostrado ao
lado ao vivo (`src/lib/precos.ts`). Motivo: o final muda com o fulfillment
(pick-up não cobra entrega) e com a taxa, então se a base fosse derivada do
final, mexer nos 7% alteraria o preço de todos os planos em silêncio.

`baseFromFinalCents` já faz o caminho inverso — se a LifeBox preferir digitar o
preço de anúncio, só esta tela muda. Ver `docs/DECISOES-ABERTAS.md` item 4.

`precos.ts` é **espelho de exibição** do `fn_price_order`, não a fonte: o total
de um pedido sempre vem do servidor (§2). `src/lib/precos.test.ts` prende os
dois juntos nos casos do §5.1 e §5.6.

## Permissões (§3)

**`is_admin()` e `is_staff()` devolvem `false`, nunca NULL.** `current_role_of()`
é nulo para quem não tem perfil ativo, e `NULL = 'admin'` é NULL — que o plpgsql
trata como falso em `if not is_admin() then raise`. O guard simplesmente não
disparava. Em policy isso nunca apareceu (`using (NULL)` já barra), mas em
função `security definer` o guard é a única barreira: sem ele, um chamador
anônimo criava Administrador. Reproduzido antes do conserto, coberto em
`usuarios_test.sql`.

**Função nova nasce aberta, e `revoke ... from public` não basta no Supabase.**
São duas concessões: o Postgres dá EXECUTE a PUBLIC, e o Supabase dá, além
disso, nominalmente ao role `anon`. Fechar só a primeira deixa a segunda, e o
cluster local não tem a segunda — então o teste passa e o Supabase fica aberto.
`alter default privileges` também não resolve: a linha guardada soma-se ao
padrão embutido em vez de substituí-lo (medido em
`migrations/20260921092500_fechar_anon.sql`), então PUBLIC volta em toda função
nova. Quem cobra é `link_test.sql`, que lista **tudo** que o anon alcança em
`public` e falha nomeando o que não está na lista curta do link e do convite.
Exceção consciente: `is_admin`, `is_staff` e `current_role_of` ficam abertas —
a policy roda com o privilégio de quem consulta, e sem EXECUTE o anon receberia
**erro** em vez do resultado **vazio** de que o §9.7 depende.

**Trava de regra que a tela usa também tem de valer pela tabela.** A policy
`profiles_admin_all` deixa o Administrador editar qualquer linha de `profiles`
direto por PostgREST. Por isso "nunca ficar sem Administrador ativo" é
**gatilho** (`sobra_um_admin`), não checagem dentro de `fn_definir_papel`.

Três perfis, e a RLS é quem manda — o guarda de rota no front é só cortesia.

| Perfil | Alcance |
|---|---|
| **Administrador** | tudo, e é o único que edita preço, metas e mensagens |
| **Operação** | Semana, Clientes, Catálogo (lê preço, edita prato e menu), Produção, Montagem, Bags |
| **Cozinha** | só Produção, pelas views `v_production` e `v_kitchen_notes` — sem valor, contato ou endereço |

`src/app/screens.ts` é a fonte única do menu e do guarda: uma tela não tem como
aparecer no menu de quem não pode abri-la.

Ao mexer em RLS, rode `npm run db:test` — `supabase/tests/rls_test.sql` prova
que a Cozinha não alcança pedido, cliente nem preço.

## Desvios conscientes do §7

Documentados em comentário na migration correspondente:

- `extra_prices` é chaveada por `(plano, tamanho, tipo)` em vez de `tier_key`.
- `orders.breakfast_size_id` — breakfast tem tamanho próprio (caso real na W37).
- `dishes` ganhou nutrição e alérgenos; tags viraram tabela (a tela 5e permite
  criar tag nova).
- `customers` ganhou `default_plan_id`/`default_size_id` e `status`.
- `addons.includes_meals_qty` — as refeições do Super Detox entram na produção.
- `order_items`: linha `dish` é o que a cozinha faz; `extra` é só linha de preço;
  linha de `addon` **com variante** é composição do kit e não cobra.
