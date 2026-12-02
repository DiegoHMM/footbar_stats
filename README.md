# Footbar Stats

Histórico das minhas sessões do **Footbar Meteor**, com dashboard de médias, recordes e evolução publicado no GitHub Pages.

- Um GitHub Actions roda todo dia às 06:00 (horário de Brasília), busca as sessões novas pela [API da Footbar](https://developers.footbar.com/docs/reference/) e grava os dados no repositório.
- O dashboard (`docs/`) é estático e lê `docs/data/sessions.json`.
- Dashboard: https://diegohmm.github.io/footbar_stats/ · demonstração: https://diegohmm.github.io/footbar_stats/?demo=1

Stats powered by Footbar.

## Estrutura

```
scripts/authorize.py      autorização OAuth (roda uma vez, localmente)
scripts/sync.py           sync incremental (roda no Actions)
data/sessions/<id>.json   detalhe de cada sessão, sem dados pessoais
docs/                     dashboard (index.html, app.js, callback.html)
.github/workflows/        sync.yml (agendado) e pages.yml (deploy)
```

## Privacidade

O repositório é público. Antes de gravar, o `sync.py` remove `location`, `tracker_data` e `description` (veja `PRIVATE_FIELDS`). O perfil do jogador não é baixado e os tokens nunca são impressos nos logs.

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
| `FOOTBAR_REFRESH_TOKEN` | gerado no passo 5 |

### 5. Autorizar sua conta Footbar

```powershell
python scripts/authorize.py
```

O script pede o client ID e o secret e abre a tela de consentimento. Depois que você clica em **Authorize**, a `callback.html` devolve o código para o script, que mostra o refresh token. Cole esse valor no secret `FOOTBAR_REFRESH_TOKEN`.

> O código de autorização vale só 60 segundos. Se expirar, rode o script de novo.

### 6. Primeira carga

Em **Actions → Sync Footbar → Run workflow**. Cada execução baixa no máximo 60 sessões (`MAX_DETAILS_PER_RUN`). Se você tiver mais que isso, o restante vem nas próximas execuções.

## Limites da API (plano Discovery, gratuito)

São 100 requisições por semana. Uma execução diária sem sessões novas gasta 1 a 2 requisições, e cada sessão nova custa mais 1. As sessões dos últimos 2 dias são baixadas de novo (`REFETCH_DAYS`) para pegar RPE, gols e placar preenchidos depois do jogo. Ao receber HTTP 429, o sync para e continua na próxima execução.

## Problemas comuns

- **`invalid_grant` no sync:** o refresh token foi invalidado, seja porque já foi usado, porque o acesso foi revogado ou porque você rodou o sync local depois de colar o token no GitHub. Rode `authorize.py` de novo e atualize o secret.
- **Erro ao salvar o novo refresh token:** o `GH_PAT` expirou ou está sem permissão de Secrets. Renove o token e refaça o passo 5.

## Rodar localmente

```powershell
python -m http.server 8123 --directory docs
```

Depois abra http://localhost:8123/?demo=1.
