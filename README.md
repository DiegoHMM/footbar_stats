# Footbar Stats

Histórico das sessões do **Footbar Meteor** de um ou mais jogadores, com dashboard de médias, recordes e evolução publicado no GitHub Pages.

- Um GitHub Actions roda todo dia às 06:00 (horário de Brasília), busca as sessões novas pela [API da Footbar](https://developers.footbar.com/docs/reference/) e grava os dados no repositório.
- O dashboard (`docs/`) é estático, tem um seletor de jogador e lê `docs/data/<jogador>.json`. Link direto para um jogador: `?p=<jogador>`.
- Dashboard: https://diegohmm.github.io/footbar_stats/ · demonstração: https://diegohmm.github.io/footbar_stats/?demo=1

Stats powered by Footbar.

## Estrutura

```
players.json                       jogadores (identificador, nome e secret do refresh token)
scripts/authorize.py               autorização OAuth (uma vez por jogador, localmente)
scripts/add_player.py              cadastro de jogador pelo Actions
scripts/sync.py                    sync incremental de todos os jogadores (roda no Actions)
data/<jogador>/sessions/<id>.json  detalhe de cada sessão, sem dados pessoais
docs/                     dashboard (index.html, app.js, convite.html, callback.html)
.github/workflows/        sync.yml (agendado), add-player.yml e pages.yml (deploy)
```

## Privacidade

O repositório é público. Antes de gravar, o `sync.py` remove `location`, `tracker_data` e `description` (veja `PRIVATE_FIELDS`). Do perfil do jogador, só entram dados "de carta": a cada 30 dias o sync consulta o perfil e salva a **foto** (`docs/img/players/<jogador>.<ext>`), a **bandeira** (`docs/img/flags/<jogador>.<ext>`) e o **apelido, pé preferido, posição preferida e ponto forte** (`data/<jogador>/profile.json`). Nome completo, data de nascimento, gênero, altura e peso nunca são gravados. Sem foto ou bandeira no app, a carta mostra as iniciais e a bandeira do Brasil. Os tokens nunca são impressos nos logs.

## Configuração (uma vez)

### 1. Publicar o site

1. Faça push deste repositório para `main`.
2. Em **Settings → Pages**, escolha **Source: GitHub Actions**.
3. Em **Actions → Deploy dashboard → Run workflow**. A página de callback precisa estar no ar antes do passo 2.

### 2. Registrar o app na Footbar

Em https://developers.footbar.com/apps/create/:

- **Redirect URIs:** `https://diegohmm.github.io/footbar_stats/callback.html`
- **Scope:** `read`
- **Webhooks callback:** deixe vazio
- Guarde o **client secret**, porque ele só aparece uma vez.

### 3. Criar um token do GitHub para rotacionar o refresh token

O refresh token da Footbar só pode ser usado **uma vez**, então cada execução precisa salvar o novo token no secret. Para isso:

1. Acesse https://github.com/settings/personal-access-tokens/new e crie um **fine-grained token**.
2. Em **Repository access**, selecione só `footbar_stats`.
3. Em **Permissions → Secrets**, escolha **Read and write**.
4. Defina uma validade longa e anote a data para renovar.

### 4. Cadastrar os secrets

Em **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Valor |
|---|---|
| `FOOTBAR_CLIENT_ID` | client ID do app |
| `FOOTBAR_CLIENT_SECRET` | client secret do app |
| `GH_PAT` | token do passo 3 |
| `FOOTBAR_REFRESH_TOKEN` | gerado no passo 5 (o seu; cada jogador tem o próprio secret, veja `players.json`) |

### 5. Autorizar sua conta Footbar

Para não digitar o client ID e o secret toda vez, copie o `.env.example` para `.env` e preencha. O `.env` está no `.gitignore` e só é usado nas execuções locais; sem ele, o script pergunta os valores.

```powershell
Copy-Item .env.example .env
```

```powershell
python scripts/authorize.py --player diego --name "Diego"
```

O script lê o client ID e o secret do `.env` (ou pergunta) e abre a tela de consentimento. Depois que você clica em **Authorize**, a `callback.html` devolve o código para o script, que mostra o refresh token. Cole esse valor no secret `FOOTBAR_REFRESH_TOKEN`.

> O código de autorização vale só 60 segundos. Se expirar, rode o script de novo.

### 6. Primeira carga

Em **Actions → Sync Footbar → Run workflow**. Cada execução baixa no máximo 60 sessões (`MAX_DETAILS_PER_RUN`). Se você tiver mais que isso, o restante vem nas próximas execuções.

## Sincronizar pelo site

Além da execução diária, você pode pedir a sincronização pelo próprio site, sem abrir o GitHub:

1. Crie um token em <https://github.com/settings/personal-access-tokens/new> (fine-grained).
2. Em **Repository access**, escolha **Only select repositories** e selecione este repositório.
3. Em **Permissions → Repository permissions**, dê **Actions: Read and write**. Nenhuma outra permissão é necessária.
4. No site, abra a engrenagem (**Configurações**), cole o token em **Sincronização com a Footbar** e toque em **Salvar**.

Depois disso aparece o botão **Sincronizar agora** (e um atalho ao lado da engrenagem). Ele dispara o workflow **Sync Footbar**, mostra o andamento e recarrega a página quando os dados novos estão publicados, em 1 a 3 minutos.

O token fica só no `localStorage` do seu navegador e só é enviado para `api.github.com`. Quem visita o site sem token não vê o botão. Com essa permissão o token só consegue disparar e ver workflows deste repositório, mas qualquer pessoa com acesso ao seu navegador poderia usá-lo: dê a ele uma validade curta e use **Remover token deste navegador** em aparelhos compartilhados. Cada sincronização gasta da cota semanal da Footbar (veja abaixo).

## Adicionar um jogador

O jogador autoriza o **seu** app da Footbar; ele não precisa de conta de desenvolvedor. Os dados dele ficam **públicos** no site, então combine isso antes.

### Pelo GitHub (recomendado)

Não precisa do client secret nem de terminal: o workflow usa os secrets já cadastrados.

1. Abra <https://diegohmm.github.io/footbar_stats/convite.html>, cole o client ID do app da Footbar e copie o link de convite. O mesmo link serve para todos os jogadores.
2. Mande o link. Antes de o jogador clicar em **Authorize**, abra **Actions → Adicionar jogador → Run workflow** e preencha o identificador (vira parte da URL) e o nome.
3. O jogador autoriza com a conta Footbar **dele** e te envia o código inteiro, que **vale só 60 segundos**. Cole em **Código** e rode na hora. Se expirar, ele gera outro na mesma página.

O workflow salva o refresh token no secret do jogador, atualiza o `players.json` e inicia o **Sync Footbar**. Para renovar o acesso de quem já existe, repita os passos com **Reautorizar** marcado.

### Pelo terminal

1. Rode, escolhendo um identificador curto (vira parte da URL) e o nome exibido:
   ```powershell
   python scripts/authorize.py --player joao --name "João" --remote
   ```
2. Mande o link que o script mostra. O jogador abre, entra na conta Footbar **dele** e clica em **Authorize**.
3. A página mostra um código que **vale só 60 segundos**: ele te envia na hora e você cola no terminal. O ideal é fazer isso juntos, numa chamada.
4. O script registra o jogador em `players.json` e mostra o refresh token. Crie o secret com o nome indicado (ex.: `FOOTBAR_REFRESH_TOKEN_JOAO`).
5. Faça commit e push do `players.json` e rode **Actions → Sync Footbar → Run workflow**.

Para remover um jogador, apague a entrada dele em `players.json`, a pasta `data/<jogador>/`, o arquivo `docs/data/<jogador>.json` e o secret. Ele também pode revogar o acesso pelo app da Footbar.

## Limites da API (plano Discovery, gratuito)

São 100 requisições por semana **para o app inteiro**, divididas entre todos os jogadores. Uma execução diária sem sessões novas gasta 1 a 2 requisições por jogador, e cada sessão nova custa mais 1. O limite de 60 detalhes por execução também é compartilhado. As sessões dos últimos 2 dias são baixadas de novo (`REFETCH_DAYS`) para pegar RPE, gols e placar preenchidos depois do jogo. Ao receber HTTP 429, o sync para e continua na próxima execução.

## Problemas comuns

- **`invalid_grant` no sync:** o refresh token daquele jogador foi invalidado, seja porque já foi usado, porque ele revogou o acesso ou porque você rodou o sync local depois de colar o token no GitHub. Rode `authorize.py --player <jogador>` de novo e atualize o secret. Os outros jogadores continuam sincronizando normalmente.
- **Erro ao salvar o novo refresh token:** o `GH_PAT` expirou ou está sem permissão de Secrets. Renove o token e refaça o passo 5.

## Rodar localmente

```powershell
python -m http.server 8123 --directory docs
```

Depois abra http://localhost:8123/?demo=1.
