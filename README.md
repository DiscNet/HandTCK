# HandTCK

Workspace 3D de manipulação de objetos com as mãos, em português.

## Abrir

Sirva a pasta como site estático. Não há build, backend, chave de API ou instalação de dependências. Para desenvolvimento local, execute `python -m http.server 8000` e abra http://localhost:8000. Em hospedagem pública, use HTTPS (necessário para a câmera).

O aplicativo importa Three.js 0.170.0 e MediaPipe Tasks Vision 0.10.21 de um CDN e carrega o modelo Hand Landmarker. Requer conexão para o primeiro carregamento e suporte a WebGL 2. O modelo prioriza GPU inclusive no Web Worker e recorre à CPU caso a inicialização falhe. Os frames da câmera são processados no navegador, sem envio ao servidor do projeto.

## Controles

- Clique em Ativar câmera e permita o acesso.
- Aponte o indicador e o polegar para o cubo, conforme o cursor projetado; una os dedos para agarrar.
- Mover: desloque a pinça; aproxime ou afaste a mão para alterar a profundidade estimada (desativável).
- Girar: gire o pulso ou desloque a mão durante a pinça.
- Escala: desloque a pinça para cima ou para baixo.
- Duas mãos: com uma pinça já agarrando o cubo, feche a segunda para transformar simultaneamente por distância, ângulo e ponto médio.
- Solte a pinça para fixar a transformação.
- Sem câmera: arraste o cubo com mouse/toque nas três ferramentas; a roda do mouse altera a escala.
- Redefinir restaura posição, orientação e escala. O controle de suavidade ajusta a interpolação exponencial.

## Arquitetura

- MediaPipe Hand Landmarker: 21 landmarks por mão; uma mão por padrão, duas opcionais. Inferência em Web Worker dedicado, com transferência de ImageBitmap e apenas um frame em processamento; fallback local com resolução reduzida e processamento dos frames novos.
- Three.js: renderização, raycasting, quaternion de orientação, projeção de cursor e interpolação independente do tracking.
- Pinça normalizada pelo tamanho da palma e histerese para evitar alternância rápida.
- Rastreamento de mão por lateralidade e proximidade.
- Renderização independente do rastreamento, material com cores por vértice, sem iluminação dinâmica nem MSAA; resolução adaptativa e renderização em repouso sob demanda.
- A câmera é desligada ao sair da página ou ocultar a aba.

A profundidade é uma estimativa monocular baseada no tamanho aparente da palma, não uma medição métrica. A experiência é inspirada em VR, mas não requer headset nem implementa WebXR. A inferência síncrona no modo de compatibilidade ainda pode reduzir os FPS em aparelhos de entrada. O desempenho depende da CPU, GPU e navegador; não existe garantia de 60 FPS.

## Validação manual

1. Abra o site em HTTPS ou localhost e arraste o cubo sem câmera.
2. Teste mover, girar, escala e redefinir.
3. Autorize a câmera e verifique imagem espelhada, landmarks e contagem de mãos.
4. Faça uma pinça fora do cubo (não deve agarrar), depois sobre o cubo.
5. Verifique o acompanhamento e a liberação da pinça.
6. Use uma segunda mão para transformação combinada e solte uma mão.
7. Desative a câmera e verifique que a imagem desaparece e o dispositivo libera a captura.
8. Teste a recusa de permissão e mudança de orientação no celular.

Referências: [MediaPipe](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker), [Three.js](https://threejs.org/docs/).

## Desempenho

- Auto: adapta somente a densidade de pixels conforme o FPS medido, sem penalizar o rastreamento.
- Fluido: reduz o tamanho dos frames e a resolução do canvas.
- Qualidade: prioriza nitidez e frequência do tracking.
- Prévia da câmera: pode ser desativada sem interromper o rastreamento.
- O painel informa FPS visual, frequência de tracking, tempo de inferência e modo Worker/Compatibilidade. FPS visual fica sem valor quando a cena está em repouso.

Para verificar, compare os modos durante um movimento contínuo, com câmera ativa. O worker precisa ser servido no mesmo domínio e caminho do index.html.

### Rastreamento de baixa latência

A opção Mãos rastreadas permite escolher uma mão (padrão, mais leve) ou duas. O seletor Motor permite comparar GPU (preferencial, com fallback CPU) e CPU. A câmera solicita 30 FPS; a inferência usa somente frames novos, sem filas e com intervalo-alvo de 33 ms (40 ms em Qualidade), limitado pelo hardware. A métrica Tracking/s conta exclusivamente resultados reais; o painel distingue duração da IA e duração total por frame. A posição do cubo usa extrapolação limitada a 90 ms e interpolação visual, sem inventar detecções nem manter movimento após a perda da pinça. Não há garantia de frequência mínima sem benchmark no dispositivo.

## Gestos estáveis

- Pinça: distância entre polegar e indicador normalizada por largura/comprimento da palma, com verificação de profundidade e histerese de abertura/fechamento.
- Mão fechada: flexão das articulações e alcance relativo dos quatro dedos. A mão fechada usa o centro da palma como âncora.
- Mão aberta: libera o cubo. O seletor Agarrar com permite usar ambos os gestos ou somente um deles. Sensibilidade ajusta o limiar da pinça.
- Pequenas oclusões durante uma manipulação congelam a transformação por 180–460 ms (adaptado à frequência de inferência). Ao recuperar a mão, a âncora é recalculada para não deslocar o cubo abruptamente. Se a perda persistir, é necessário abrir a mão para rearmar.
- A associação por distância da palma e lateralidade reduz a troca de identidade entre mãos. O painel da câmera mostra o gesto classificado.
- O classificador usa os landmarks existentes, sem carregar outro modelo de IA. A largura de inferência no mobile foi ligeiramente aumentada para preservar detalhes dos dedos.

Validação: testes sintéticos de mão aberta, pinça, mão fechada, histerese, confirmação temporal, rejeição de falsa pinça por profundidade e soltura. Ainda é necessária validação com câmera física, diferentes ângulos, iluminação e distância.

## Interface e privacidade facial

A interface foi reformulada a partir dos conceitos visuais de VimoBR (DiscNet/Spoti, tools-ui.css): base neutra, navegação compacta, seletor com lente móvel, hierarquia tipográfica, alternância de tema persistente e controles avançados recolhíveis. Os acentos laranja e azul preservam a identidade HandTCK. Não há blur animado nem um segundo contexto WebGL decorativo.

A câmera dispõe de três modos de visualização:

- Rosto oculto (padrão): o worker facial usa FaceDetector nativo quando disponível ou MediaPipe BlazeFace local. Cada frame exibido é composto pelo worker com máscara opaca ampliada sobre todas as faces detectadas. O vídeo bruto permanece invisível. Quando não há confirmação facial, há erro ou o navegador não é compatível, somente o esqueleto das mãos é mostrado.
- Somente mãos: somente landmarks das mãos, sem qualquer pixel de vídeo. Esta é a opção mais confiável para nunca ver o próprio rosto.
- Sem prévia: nenhuma imagem ou esqueleto na área da câmera; rastreamento continua.

O worker de face funciona independentemente do rastreador das mãos, com resolução reduzida, apenas um frame em processamento e intervalo adaptado ao custo da inferência. A máscara é aplicada ao mesmo frame analisado, nunca a vídeo bruto ao vivo. Detecção facial não identifica pessoas, não salva imagens e não envia frames ao servidor. Detecção pode falhar em rostos parcialmente ocultos ou múltiplas pessoas; somente o modo Somente mãos garante que nenhum pixel da câmera apareça. Testes de sintaxe e integração estática foram realizados; validação visual e benchmark em dispositivo físico continuam pendentes.

## Acompanhamento automático de duas mãos

O modo padrão Seguir mãos ativa dois rastreios e dois cubos independentes: azul para a mão esquerda, laranja para a direita, conforme a lateralidade retornada pelo MediaPipe. O centro da palma é a âncora, independentemente do gesto. Cada cubo mantém seu vínculo mesmo com a alteração da ordem dos resultados; a posição serve como fallback quando a lateralidade não está disponível. Pequenas perdas mantêm a última posição, com escala reduzida durante a recuperação; perdas prolongadas ocultam o cubo. Ao retornar, o cubo reaparece automaticamente, sem pinça. Mover acompanha a palma; Girar também reproduz a orientação relativa do pulso; Escala também ajusta o tamanho pela distância aparente da mão. Profundidade continua opcional e estimada. A opção Agarrar cubo preserva a interação anterior, incluindo mouse/toque. O modo Uma (rápido) continua disponível, embora o padrão agora seja Duas. A inferência continua em um único rastreador de mãos, sem um modelo por cubo.

Validação: sintaxe e testes sintéticos de associação de cores, troca de ordem, cruzamento e reacquisição. Teste com câmera física ainda pendente.

## Mãos articuladas em blocos

O modo Seguir mãos agora usa Mãos em blocos por padrão, com alternativa Cubos simples. Cada mão é formada por 32 blocos (palma, 16 segmentos e 15 juntas), vinculados aos 21 landmarks do MediaPipe. Os blocos acompanham posição, flexão dos dedos e orientação espacial da palma; a profundidade é aproximada a partir dos landmarks monoculares. A geometria é desenhada por instancing (uma chamada de desenho por mão), sem outro modelo de IA.

A interpolação por timestamps usa um buffer adaptativo de 30–175 ms, interpolação entre amostras e extrapolação limitada a 75 ms. A filtragem reage mais rapidamente durante deslocamentos grandes e suaviza oscilações pequenas. Após perdas temporárias de detecção, a pose é retomada sem interpolar com amostras antigas. Cubos simples usam o mesmo princípio temporal. O atraso de interpolação é uma troca deliberada entre continuidade e latência; não aumenta a taxa real da câmera nem recupera movimentos não observados.

A prévia inicial passou a Somente mãos, evitando a inferência facial adicional e qualquer imagem do rosto. Rosto oculto continua disponível. Testes sintéticos de interpolação e limite de previsão, sintaxe e referências de elementos foram executados. Validação em câmera física ainda pendente.

## Modelo articulado refinado

A versão atual usa 37 peças por mão: seis componentes da palma (base, quatro metacarpos e punho), 16 segmentos e 15 juntas. As peças têm chanfros leves, espessura progressiva, orientação de rolagem derivada da palma e cores distintas para falanges e articulações. A renderização mantém uma malha instanciada por mão e os 21 landmarks existentes. A projeção usa escala isotrópica para preservar proporções também em telas estreitas.

O filtro One Euro opera independentemente nos 21 pontos, usando timestamps de captura enviados pelo worker. O buffer visual usa atraso adaptativo de 24–95 ms e previsão limitada a 60 ms com decaimento. A filtragem reinicia após interrupções e as perdas breves mantêm a última pose sem encolher. A câmera solicita 640×480 a 30 FPS; Auto ajusta a entrada entre 320 e 480 pixels de largura com intervalo mínimo entre ajustes, enquanto Fluido usa 320 e Qualidade até 640. O limiar de detecção passou a 0,45 e o de presença a 0,40; o de tracking permanece 0,40. Esses ajustes favorecem a recuperação de mãos pequenas, mas podem aumentar falsos positivos e o custo de inferência, dependendo do dispositivo.

Validação: sintaxe dos dois scripts, testes sintéticos de resposta adaptativa a movimentos lentos/rápidos, reinicialização após intervalo, interpolação e limites/decaimento de previsão. Não foram realizados testes com câmera física nem benchmark real.
