# Mesh Avatar Studio

[English](README.md) · [日本語](README.ja.md) · [简体中文](README.zh.md)

Transforme uma única ilustração em um avatar 2D animado por malha: ele pisca, fala, vira a
cabeça, respira e balança o cabelo. Um agente de programação prepara o avatar a partir da sua
imagem, e você faz os ajustes finos em um editor local com prévia ao vivo.

Veja o avatar em movimento na [página do projeto](https://shinshin86.github.io/mesh-avatar-studio/) (em inglês).
Para movê-lo com seu próprio rosto e sua voz sem instalar nada, abra o
[Player](https://shinshin86.github.io/mesh-avatar-studio/play/) no Chrome ou no Edge.

> Para agentes: se você recebeu este repositório e um pedido para criar um avatar a partir de uma
> ilustração, leia [skills/create-avatar/SKILL.md](skills/create-avatar/SKILL.md) (em inglês) e siga as instruções.

![O editor com o exemplo da Miko](docs/images/en/01-overview.png)

As imagens deste guia mostram o app em inglês. Para usar o app em português, escolha **PT** no
editor ou **Português** na página Live. Os outros documentos vinculados aqui estão em inglês.

## Experimente o exemplo

Requer Node.js 22.17 ou mais recente e Git.

```sh
npx create-mesh-avatar-studio
cd mesh-avatar-studio
npm run dev
```

O primeiro comando baixa o repositório, instala os pacotes e verifica as ferramentas de que o
Studio precisa. Se você mesmo clonou o repositório, execute `npm install` e depois
`npm run doctor` para fazer a mesma verificação. O editor e a página Live só precisam do
Node.js. O uv e o Python remontam as camadas, e o Chromium do Playwright gera as imagens da
revisão de movimento quando um agente cria um avatar. A verificação avisa sobre cada
ferramenta que estiver faltando.

Abra a URL mostrada no terminal (por exemplo, `http://127.0.0.1:5173/`). O editor abre o exemplo
incluído, a Miko de qipao. Escolha uma parte à esquerda, arraste os pontos dela na imagem e
veja a prévia à direita. O exemplo é somente leitura. Ao fazer uma alteração, escolha
**Copiar e continuar editando** para seguir na sua própria cópia.

### No Windows

Sempre que possível, use `git clone` para baixar o repositório. Se usar um ZIP, abra as
Propriedades dele no Explorador de Arquivos e marque **Desbloquear**, se a opção aparecer,
antes de extrair.

Crie você mesmo a pasta `projects/` com a sua conta do Windows antes de pedir a um agente que
trabalhe nela (o `npx create-mesh-avatar-studio` já cria essa pasta). Pastas criadas por outra
conta, ou por um agente em um sandbox, podem ter permissões que impedem o editor de lê-las. Se
não for possível ler um projeto, abra **Propriedades → Segurança** na pasta e dê à sua conta
acesso ao projeto inteiro, incluindo arquivos e subpastas, por herança de permissões.

## Como funciona

Criar um avatar a partir da sua ilustração leva quatro passos. Os passos 1 e 4 são feitos por um
agente de programação (Claude Code ou Codex) que trabalha neste repositório. Os passos 2 e 3
acontecem no editor.

### 1. Peça ao seu agente para criar o avatar

Abra o Claude Code ou o Codex na pasta deste repositório e entregue sua ilustração:

> Crie um avatar a partir desta imagem seguindo docs/agent-guide.md: `/path/to/your-image.png`

O agente segue o [guia do agente](docs/agent-guide.md): verifica com que precisão lê as
coordenadas, posiciona o rig sobre grades ampliadas, recorta a imagem em camadas e revisa o
avatar em poses fixas. O projeto é salvo em `projects/<name>/`, que nunca entra nos commits.
Os melhores resultados vêm de um PNG de frente, da cabeça aos ombros, com fundo transparente.
Quando nenhum projeto está aberto, o editor mostra esse pedido pronto para copiar.

![O pedido de um novo avatar](docs/images/en/06-new-project.png)

Configurações recomendadas:

| Agente | Modelo |
|---|---|
| Claude Code | Claude Opus 5.5 |
| Codex | GPT-6.1 Sol |
| Antigravity | Gemini 4 Neon |

#### Um único comando com o Codex

Com o [Codex CLI](https://github.com/openai/codex) instalado e conectado à sua conta, um único
comando cria o projeto, faz o Codex seguir o guia do agente sem perguntas e abre o resultado no
editor:

```sh
npm run create -- /path/to/your-image.png
```

O Codex também desenha olhos fechados, formatos de boca e expressões com a geração de imagens
da OpenAI. Se a boca estiver aberta na ilustração, ele primeiro a fecha, para que o avatar fique
com a boca fechada em repouso. Isso envia a imagem e as máscaras para a OpenAI, por isso o
comando pergunta antes. Adicione `--yes` para concordar de antemão ou `--no-variants` para manter
tudo no seu computador. Normalmente leva algumas dezenas de minutos. O Codex deixa anotações em
`projects/<name>/HANDOVER.md`. Ele é executado com `--approve-for-me`: os pedidos para usar
ferramentas fora do sandbox, como o Chromium na revisão de poses, são revisados automaticamente,
e não por você. `npm run create -- --help` lista as opções.

Sem uma ilustração, `--random` faz o Codex desenhar primeiro uma nova garota em estilo anime e
criar o avatar a partir dela. A aparência é escolhida ao acaso. Use `--prompt` para descrever o
que você quer e `--seed` para repetir as mesmas escolhas aleatórias. O desenho fica em
`work/random/`, e as escolhas ficam em `projects/<name>/work/character.json`.

```sh
npm run create -- --random
npm run create -- --random --prompt "silver short hair, school uniform"
```

#### Pelo celular, com um agente na nuvem

Envie uma ilustração para um agente que tenha seu próprio computador na nuvem, como Dot, Muse ou
Grok Bot. Peça que ele crie um avatar e, se houver suporte, uma página que você possa abrir no
celular. Anexe a imagem e envie:

```text
Crie um avatar a partir desta imagem com https://github.com/shinshin86/mesh-avatar-studio
```

Veja uma mensagem mais detalhada e o que já foi testado em
[Criar um avatar com um agente na nuvem](docs/cloud-agents.md).

### 2. Abra o projeto e confira

Inicie o editor (`npm run dev`), escolha **Abrir projeto** e selecione seu projeto na lista.
O lápis ao lado de um projeto muda o nome dele e o da pasta em `projects/`.
Se o avatar tiver camadas sobrepostas, como óculos (`built/overlays/`), a prévia mostra essas
camadas em **Camadas por cima**, onde você pode ligar e desligar cada uma.
Na prévia, use **Teste de pose** para virar e inclinar a cabeça e fechar os olhos. Em
**Boca falando**, escolha um estilo de boca e teste com texto em kana (escrita japonesa). Abra
**Ajuste fino** para ajustar movimento, tamanho e fechamento, ou para ouvir um arquivo de áudio
local na prévia.

![Verificação da boca falando](docs/images/en/03-lip-sync.png)

### 3. Arraste para corrigir o que parecer errado

Selecione uma parte à esquerda. Os pontos dela ficam destacados na imagem; arraste-os para
corrigir a posição. A prévia acompanha as alterações na hora. Alguns valores também decidem como
a imagem é recortada em camadas: os contornos dos olhos e da mão, e as áreas da cabeça, do cabelo
e dos coques usadas na máscara do cabelo. Depois de alterar esses valores, aparece um aviso.
Escolha nele **Salvar e remontar as camadas**. Leva alguns segundos.

![Edição do contorno do olho](docs/images/en/02-edit-handles.png)

![Remontagem das camadas depois de alterar um contorno](docs/images/en/04-rebuild.png)

Use o gesto de pinça ou Ctrl/Cmd+rolagem para dar zoom. Para mover a imagem, use dois dedos ou
arraste o espaço vazio. **Ajustar à parte selecionada** leva direto à parte atual.

### 4. Adicione olhos e bocas desenhados

Sem desenhos, os olhos e a boca se movem apenas pela deformação da malha. Com olhos fechados e
bocas de vogais desenhados, piscar e falar ficam muito mais naturais. Em **Variantes desenhadas**,
marque **Olhos**, **Boca** ou os dois, copie a mensagem e cole no Codex aberto na pasta deste
repositório. O Codex faz os desenhos com a geração de imagens embutida e os importa; o editor
recarrega tudo automaticamente. (O Claude Code não gera imagens. A mensagem dele prepara as
máscaras e os pedidos para você entregar a um gerador de imagens.)

**Expressões** é opcional: adiciona olhos tristes e surpresos e bocas fechadas bravas e tristes.
O avatar usa esses desenhos nas expressões e tags de emoção correspondentes e continua piscando
e falando. Avatares sem esses desenhos continuam com a mesma aparência de antes.

![Pedido de bocas desenhadas](docs/images/en/05-variants.png)

## Compartilhe seu avatar

Abra **Exportar** no topo do Studio e escolha a aba **.mavatar** para baixar um único arquivo com
o rig salvo, as camadas montadas, as expressões desenhadas e os metadados do avatar.
**Incluir imagem fonte** já vem ligado, para que a pessoa que receber o arquivo possa editá-lo no Studio.
Se houver edições não salvas, use **Salvar e exportar**. Se você alterou contornos, remonte antes as
camadas. As telas somente leitura exportam os arquivos originais.

Use **Imagens e vídeo** no mesmo menu para baixar um PNG, um ZIP com as oito expressões ou um vídeo WebM.
Veja as [configurações de exportação de mídia](docs/reference.md#export-images-and-video).

Em **Abrir projeto**, escolha **Importar .mavatar** ou solte o arquivo ali. O Studio cria uma nova pasta em
`projects/` e usa outro nome se já existir uma igual. A importação precisa de `npm run dev` e
aceita arquivos de até 128 MiB. Sem a imagem original, o avatar importado pode ser reproduzido,
mas não editado nem remontado. Deixar a imagem original de fora não remove as imagens já montadas.
Veja o conteúdo do arquivo em [formato do avatar](docs/format.md).

## Live e transmissão

![A página Live](docs/images/en/07-live.png)

Abra seu projeto no editor e escolha **Live**. Ligue a câmera, olhe para a frente com os olhos
relaxados e a boca fechada e escolha **Calibrar**. Você pode ajustar o espelhamento, a
sensibilidade e a suavização, ou ligar a boca falando pelo microfone. O vídeo da câmera e o áudio
do microfone ficam no seu computador. Só os valores numéricos do movimento do avatar chegam à
tela da live.

**Acompanhar o corpo (experimental)** vem desligado. Assim, só o rosto é acompanhado, como antes.
Quando está ligado, a página Live também usa os ombros, quadris, cotovelos e pulsos visíveis e
mostra o que o avatar carregado acompanha: a parte de cima do corpo sempre, e as pernas e os
braços só quando o rig os define. Os pontos do corpo captados por uma webcam são menos estáveis
que os do rosto, então espere um pouco mais de balanço, principalmente em saias e outros tecidos.
Veja [Acompanhamento do corpo inteiro](docs/reference.md#full-body-tracking-experimental).

Escolha um fundo e **Copiar URL do OBS**, ou **Abrir tela da live em nova aba** para conferir antes.
Mantenha a página Live aberta e adicione a URL no OBS como **Fonte Navegador**, por exemplo em
**1080 × 1080**. O fundo transparente funciona direto no OBS. Em outros programas de captura,
escolha verde e aplique um chroma key. As duas páginas usam o servidor de desenvolvimento local
(`npm run dev`). A tela da live mostra o movimento parado quando a página Live deixa de enviar
atualizações.

A **Iluminação** é opcional e adiciona um sombreamento que segue uma luz que você arrasta sobre o
avatar. Ela vem desligada. Abra a seção dela perto do fim da página Live ou abaixo da prévia no
editor. A URL do OBS inclui as configurações de iluminação. Veja
[Iluminação](docs/reference.md#lighting).

Se o avatar tiver camadas sobrepostas, como óculos (`built/overlays/`), a seção
**Camadas por cima** da página Live liga e desliga cada uma. A tela da live acompanha na hora, e a
URL do OBS inclui as camadas visíveis.

Mantenha a página Live aberta em uma janela própria. Abra a URL do OBS dentro do OBS ou em outra
aba, e não na aba em que a página Live está aberta. Se a página avisar que o acompanhamento parou
ou ficou lento enquanto estava escondida, traga a janela para a frente.

![A tela da live com fundo verde](docs/images/en/08-stream.png)

Troque de expressão, como sorriso, surpresa ou piscadinha, com os botões de **Expressão** ou as
teclas **1** a **8**, sem interromper o acompanhamento. Um botão do Stream Deck ou um atalho de
teclado pode trocar as expressões enquanto outro app, como o OBS, está na frente. As teclas dos
Atalhos do macOS não funcionam em todos os apps
([detalhes](docs/reference.md#switching-expressions-from-other-apps)).

Salve até oito configurações de iluminação como predefinições, por exemplo uma luz vermelha vinda
de baixo para um jogo de terror. Troque entre elas com **Shift**+**1** a **8** ou com o mesmo tipo
de atalho ([detalhes](docs/reference.md#lighting-presets)).

A câmera é opcional: só com o microfone ligado, o avatar mantém o movimento parado e sua voz move
a boca. Para aparecer como o avatar no Zoom, no Google Meet e em apps parecidos, use a Câmera
Virtual do OBS ([passos](docs/reference.md#video-calls)).

As opções da tela da live, soluções de problemas e detalhes de privacidade estão na
[referência](docs/reference.md#live-and-streaming).

### Sem instalar nada

O [Player](https://shinshin86.github.io/mesh-avatar-studio/play/) (em inglês) faz o acompanhamento
do rosto, a boca falando pelo microfone, as expressões e a iluminação inteiramente no navegador.
Abra o exemplo ou seu próprio arquivo `.mavatar`; nada é enviado. Ele não tem URL de transmissão:
escolha **Open avatar window** (Chrome ou Edge) e adicione essa janela ao OBS com **Captura de
Janela**, usando fundo verde e um filtro Chroma Key. Transparência, Fonte Navegador do OBS e troca
de expressões por outros apps exigem a página Live do Studio.

Na página Live do Studio (**Acompanhamento do rosto**) e no Player (**Face tracking**), o padrão é o
MediaPipe. Escolha **GNM (experimental)** para testar o Google GNM com WebGPU (cerca de 45 MB no
primeiro uso). Para usar na sua máquina, execute antes `npm run fetch:gnm`. O [modelo GNM e o LiteRT.js](vendor/gnm/README.md)
usam a Licença Apache 2.0.

## Runtime nativo experimental

O [guia da versão nativa](native/README.md) apresenta um runtime em Rust, um renderizador de PNG e
um avatar transparente para a área de trabalho do macOS. Eles carregam os mesmos arquivos
`.mavatar` e pastas de projeto montadas que o runtime em JavaScript. A versão nativa é
experimental; as APIs e os controles podem mudar.

## Lançamentos

Para alterações em `mesh-avatar`, execute `npm run changeset` e inclua o arquivo gerado no seu PR.
Na `main`, o GitHub Actions abre ou atualiza um PR `chore: version packages` com a próxima versão e
o changelog. O merge desse PR publica `mesh-avatar` no npm com proveniência. O pacote raiz do
Studio continua privado. A publicação usa o trusted publishing do npm: em npmjs.com, adicione para
`mesh-avatar` um trusted publisher que indique este repositório e o workflow `release.yml`. Nenhum
token do npm fica guardado no repositório. Uma publicação que o npm não consiga associar a um
trusted publisher espera na aba Staged Packages até que um mantenedor a aprove com 2FA. Em
Settings → Actions → General do repositório, ative
**Allow GitHub Actions to create and approve pull requests** para que o workflow possa abrir PRs de
versão. Execute `npm run e2e` no seu computador antes de abrir um PR. A CI faz as outras
verificações e não instala os navegadores do Playwright.

## Mais informações

- [Guia do agente](docs/agent-guide.md): o procedimento passo a passo que os agentes seguem
- [Agentes na nuvem](docs/cloud-agents.md): crie um avatar pelo celular e veja-o em uma página
- [Referência](docs/reference.md): projetos, montagem manual das camadas, todos os controles do editor e testes
- [Campos do rig](docs/rig-fields.md): o significado de cada valor em `rig.json`
- [Formato do avatar](docs/format.md): estrutura das pastas e do `.mavatar`, metadados e validação

## Licença

O código é distribuído sob a [Licença MIT](LICENSE).

A personagem de exemplo Miko (`samples/miko-qipao/`) não é coberta pela Licença MIT. Miko é a
personagem do AITuber OnAir, © Yuki Shindo (AITuber OnAir), e suas imagens são fornecidas sob as
[Diretrizes de Uso da Personagem Miko](https://miko.aituberonair.com/#terms). Veja
[samples/miko-qipao/MIKO_ASSET_TERMS.md](samples/miko-qipao/MIKO_ASSET_TERMS.md). As imagens podem ser
usadas e modificadas como parte das suas próprias obras, mas não redistribuídas sozinhas nem como
coleção de materiais. Este projeto não é um produto oficial do AITuber OnAir.

O acompanhamento padrão do rosto e o acompanhamento experimental do corpo usam o
[MediaPipe](https://github.com/google-ai-edge/mediapipe) (`@mediapipe/tasks-vision` e os modelos Face
Landmarker e Pose Landmarker lite em `vendor/mediapipe/`), © The MediaPipe Authors, sob a Licença
Apache 2.0. Veja [vendor/mediapipe/LICENSE](vendor/mediapipe/LICENSE).
