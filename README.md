# Cidade Livre

Protótipo de jogo de ação em mundo aberto para celular, feito com Three.js. Tudo (cidade, personagens, carros, sons) é gerado por código.

## Jogar

- **No navegador do celular:** https://bernardosalgadinho98-eng.github.io/cidade-livre/
  No Chrome do Android, toque em ⋮ → *Instalar app* / *Adicionar à tela inicial* para abrir em tela cheia como um app.
- **APK Android:** baixe o `CidadeLivre.apk` da página [Releases](../../releases) (permita instalar de fontes desconhecidas).

## Controles

| Toque | Teclado | Ação |
|---|---|---|
| Arrastar no lado esquerdo | WASD / setas (Shift corre) | Andar / dirigir |
| Arrastar no lado direito | — | Girar a câmera |
| Botão vermelho (SOCO / ATIRAR) | J ou Ctrl | Atacar, com mira automática |
| ARMA | Q | Trocar de arma |
| ENTRAR / SAIR | E | Entrar ou sair de um carro |
| PULAR / FREIO | Espaço | Pular a pé, freio de mão no carro |
| BUZINA | H | Buzinar |
| II | Esc | Pausa, gráficos, sensibilidade e som |

## O que tem no protótipo

- **Cidade** 8×8 quarteirões gerada por código: prédios com janelas que acendem à noite, parques, árvores, postes, faixas, semáforos funcionando e um bairro de gangue.
- **Dia e noite** (um dia dura 10 minutos), sombras em tempo real, faróis e poças de luz dos postes.
- **Trânsito** que respeita semáforos, para para pedestres e buzina; 6 tipos de carro com rodas que giram e esterçam, dano, fumaça, fogo e explosão.
- **Combate**: soco com combo, taco, pistola, submetralhadora, escopeta e fuzil, com mira automática; atirar pela janela do carro.
- **Polícia** com nível de procurado de 1 a 5 estrelas: viaturas perseguem e fecham, policiais descem, prendem (1 estrela) ou atiram (2+). Fuja da visão deles para baixar as estrelas.
- **Vida e colete**; ao apagar você acorda no hospital, se for preso vai para a delegacia.
- **Missões**: entregas contra o relógio, corridas com pontos de passagem e limpeza de território da gangue.
- **Loja de armas** (munição, colete, kit médico) e **oficina** que conserta, pinta o carro e despista a polícia.
- Dinheiro, armas e progresso ficam salvos no aparelho.

## Rodar localmente

```bash
npm run serve   # abre em http://localhost:8080
```

## Como funciona a publicação

- `.github/workflows/pages.yml` publica a pasta `www/` no GitHub Pages a cada push na `main`.
- `.github/workflows/android.yml` empacota o jogo com Capacitor e gera um APK de debug em cada push, anexando-o a uma release.
