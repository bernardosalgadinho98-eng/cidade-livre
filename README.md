# Cidade Livre

Protótipo de jogo de ação em mundo aberto para celular, feito com Three.js. Tudo (cidade, personagens, carros, sons) é gerado por código.

## Jogar

- **No navegador do celular:** https://bernardosalgadinho98-eng.github.io/cidade-livre/
  No Chrome do Android, toque em ⋮ → *Instalar app* / *Adicionar à tela inicial* para abrir em tela cheia como um app.
- **APK Android:** baixe o `CidadeLivre.apk` da página [Releases](../../releases) (permita instalar de fontes desconhecidas).

## Controles

| Toque | Teclado | Ação |
|---|---|---|
| Arrastar no lado esquerdo | WASD / setas | Andar / dirigir |
| Arrastar no lado direito | — | Girar a câmera |
| ENTRAR / SAIR | E | Entrar ou sair de um carro |
| PULAR / FREIO | Espaço | Pular a pé, freio de mão no carro |
| BUZINA | H | Buzinar |

## O que tem no protótipo

- Cidade 8×8 quarteirões gerada por código, com prédios, parques, árvores, postes e faixas.
- 26 carros no trânsito que seguem as faixas e viram nos cruzamentos, mais 3 estacionados perto do início (sedã, van, esportivo, táxi).
- Pedestres andando nas calçadas.
- Missões de entrega contra o relógio e dinheiro espalhado pela cidade (o dinheiro fica salvo no aparelho).
- Minimapa, velocímetro, som do motor e buzina.

## Rodar localmente

```bash
npm run serve   # abre em http://localhost:8080
```

## Como funciona a publicação

- `.github/workflows/pages.yml` publica a pasta `www/` no GitHub Pages a cada push na `main`.
- `.github/workflows/android.yml` empacota o jogo com Capacitor e gera um APK de debug em cada push, anexando-o a uma release.
