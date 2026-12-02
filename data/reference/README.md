# Dados de referência: profissionais

## `fifa_ffwc2024_players.csv`

Estatísticas por jogador e por partida da **Copa do Mundo de Futsal FIFA 2024 (Uzbequistão)**, extraídas dos relatórios pós-jogo publicados pela FIFA no [Match Report Hub](https://www.fifatrainingcentre.com/en/game/tournaments/ffwc/2024/post-match-summary-reports.php) do FIFA Training Centre.

Só entram os campos comparáveis com o Footbar:

| Coluna | Significado | Campo equivalente no Footbar |
|---|---|---|
| `match`, `date`, `stage` | jogo (1–52), data e fase | — |
| `team`, `opponent` | seleção e adversário | — |
| `player`, `position` | jogador e posição (GK, DF, W, MF, P, FW) | `position` |
| `minutes` | minutos jogados | `playing_time` (em segundos) |
| `goals` | gols (sem gols contra) | `goals_scored` |
| `shots` | finalizações (*attempts at goal*) | `shot_count` |
| `passes` | passes | `pass_count` |
| `balls_played` | `shots + passes` | `balls_played` |

- **Cobertura:** 51 dos 52 jogos e 1.240 linhas. Só entram jogadores com minutos em quadra. O relatório do jogo 43 não está publicado: o link dele no site aponta para outro torneio.
- **Extração:** os PDFs são imagens. Os números foram lidos por comparação com modelos dos dígitos da fonte dos relatórios (todos usam a mesma fonte), e nomes e posições por OCR.
- **Validação:** em 40 jogos, a soma dos jogadores bate exatamente com os totais do time (finalizações e passes) e com o placar. Nos outros, a diferença foi conferida:
  - **Gols abaixo do placar:** são gols contra, que a FIFA atribui a um jogador do adversário (ex.: jogo 49).
  - **Diferença de 1 ou 2 finalizações/passes (jogos 11, 15 e 19):** a tabela por jogador confere com a imagem, então a diferença está nos próprios totais da FIFA.
- **Posições:** cada código (GK, DF, W, MF, P, FW) tem uma largura de desenho própria no relatório, e foi por ela que as posições foram lidas, com 100% das linhas classificadas. É a posição de inscrição do jogador no torneio, não a função em cada jogo.
- **Nomes:** podem ter pequenos erros de OCR, como espaços ou letras trocadas. Os números não são afetados.
- **Site:** `python scripts/build_reference.py` gera `docs/data/fifa_ffwc2024.json` com os totais por jogador (330 jogadores), usado na seção "Comparar com profissionais" do dashboard. Grafias diferentes do mesmo jogador dentro de uma seleção são unificadas.
- **Comparação com o Footbar:** use taxas por minuto (ou por 40 minutos) e exclua goleiros (`GK`). O Footbar estima passes e chutes pelo movimento da perna, e a FIFA conta por vídeo, então a comparação é aproximada.

Referência rápida (jogadores de linha, média ponderada por minuto): **94 passes, 9,5 finalizações e 0,8 gol a cada 40 minutos**.

Fonte: FIFA. Estes dados são usados aqui só como referência para uso pessoal.
