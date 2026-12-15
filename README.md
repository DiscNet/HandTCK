# HandTCK

Workspace 3D de manipulação de objetos com as mãos, em português.

## Abrir

Sirva a pasta como site estático. Não há build, backend, chave de API ou instalação de dependências. Para desenvolvimento local, execute `python -m http.server 8000` e abra http://localhost:8000. Em hospedagem pública, use HTTPS (necessário para a câmera).

O aplicativo importa Three.js 0.170.0 e MediaPipe Tasks Vision 0.10.21 de um CDN e carrega o modelo Hand Landmarker. Requer conexão para o primeiro carregamento e suporte a WebGL 2. O modelo tenta GPU e recorre à CPU caso a inicialização falhe. Os frames da câmera são processados no navegador, sem envio ao servidor do projeto.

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

- MediaPipe Hand Landmarker: 21 landmarks por mão; até duas mãos; inferência limitada a aproximadamente 22 Hz.
- Three.js: renderização, raycasting, quaternion de orientação, projeção de cursor e interpolação independente do tracking.
- Pinça normalizada pelo tamanho da palma e histerese para evitar alternância rápida.
- Rastreamento de mão por lateralidade e proximidade.
- Renderização ajustada ao viewport, limite de densidade de pixels e métricas de FPS.
- A câmera é desligada ao sair da página ou ocultar a aba.

A profundidade é uma estimativa monocular baseada no tamanho aparente da palma, não uma medição métrica. A experiência é inspirada em VR, mas não requer headset nem implementa WebXR. A inferência síncrona pode reduzir os FPS em aparelhos de entrada.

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
