# HandTCK · Motion Lab

Estúdio interativo para visualizar mãos articuladas e manipular objetos com gestos. Aplicação web estática em português. Na raiz do repositório, execute `python -m http.server 8000` e abra http://localhost:8000. Use HTTPS em produção. A cena depende de WebGL 2 e importa Three.js 0.170.0. O primeiro uso da câmera requer conexão para carregar MediaPipe Tasks Vision 0.10.21 e o modelo Hand Landmarker.

## Testar sem câmera

- O modelo anatômico abre em demonstração. Selecione mão aberta, pinça ou punho para experimentar as articulações. As poses são sintéticas e o monitor mostra a projeção dos mesmos pontos. Os números de rastreamento são reservados à captura real.
- Arraste para girar, ajuste a aproximação com os botões ou a roda do mouse e use Redefinir para voltar. Amplie a cena pelo botão no canto superior direito. Para sair, use o mesmo botão ou Esc.
- Em Ajustes, também estão disponíveis mãos em blocos e cubos simples. Em Agarrar cubo, arraste com mouse ou toque usando Mover, Girar ou Escala.

## Testar com câmera

1. Selecione Ativar câmera e autorize o acesso. Mostre as mãos inteiras com iluminação uniforme. O modo padrão acompanha as palmas automaticamente. As pulseiras azul e laranja identificam os dois rastros.
2. Mover reproduz a posição das mãos. Girar fixa os modelos articulados lado a lado para examinar o pulso. Escala amplifica a variação de tamanho em relação à primeira detecção. A opção de profundidade estima a distância pela largura aparente da palma. Uma câmera comum não fornece medidas métricas precisas.
3. Para manipular um objeto, escolha Agarrar cubo, aproxime o cursor do objeto e faça pinça ou feche a mão. Use uma segunda mão para ajustar o centro, o ângulo e a escala. Abra as mãos para soltar. Após perder o rastreamento, mostre a mão aberta antes de tentar de novo.
4. Ajuste sensibilidade e suavidade. Em Desempenho, escolha uma ou duas mãos e o motor. A mudança de motor ou limite de mãos reinicia a câmera. Se houver lentidão, teste Fluido, uma mão ou os blocos. Em caso de falhas na GPU, experimente CPU.
5. Confira separadamente FPS visual e detecções por segundo. A interpolação entre capturas não aumenta a frequência do detector. Em repouso a cena evita redesenhos desnecessários.

## Privacidade

O vídeo bruto fica oculto. Somente mãos, o padrão, mostra apenas articulações. Sem prévia oculta o monitor. Rosto oculto ativa um segundo worker que analisa e mascara a própria imagem exibida. Detecção facial pode falhar, especialmente de perfil, com oclusões ou múltiplas pessoas. Para não mostrar nenhum pixel da câmera, mantenha Somente mãos ou Sem prévia. O processamento ocorre no navegador. Os frames não são enviados ao servidor do projeto. Desativar câmera, ocultar a página ou sair interrompe a captura.

## Implementação

- `studio.js` coordena interface, câmera, cena, interação, filtros One Euro, histórico temporal e previsão limitada. A captura mantém apenas um frame em processamento. O modo automático usa o tempo total para ajustar a entrada e o detalhamento da malha. O tamanho real também depende do vídeo disponível.
- `tracker.worker.js` executa o Hand Landmarker e retorna pontos de imagem, pontos 3D e lateralidade. A inicialização tenta a GPU e recorre à CPU. Sem worker compatível há um caminho local síncrono, que pode reduzir a fluidez.
- `tracking.js` associa conjuntos de até duas mãos por custo total, velocidade, tamanho e lateralidade. Estabiliza comprimentos dos dedos, diferencia pinça, punho e indicador e usa histerese na troca dos gestos. Oclusões e cruzamentos ainda podem causar erros.
- `anatomy.js` monta uma superfície contínua com duas resoluções, pesos de subdivisão pré-calculados, normais dinâmicas e unhas instanciadas. É uma reconstrução aproximada de 21 articulações. Não há escaneamento individual, colisão entre dedos nem reconstrução de detalhes invisíveis.
- `poses.js` usa cinemática direta para interpolar a flexão dos dedos da demonstração. `face.worker.js` cuida da prévia mascarada.

## Verificação

Execute `node --test tracking.test.mjs` com Node.js 22.18+ ou 24. Os testes verificam associação, rejeição de saltos, classificação, escala, profundidade da pinça e ajuste de entrada. Para validação manual, teste também a troca de tema, o modo ampliado, o acesso negado, a retomada após perda de uma mão e a interrupção ao ocultar a aba. Os tempos de inferência e renderização variam conforme câmera, dispositivo, navegador e modelo.

## Modo câmera na cena principal

O botão com ícone de câmera na barra da cena alterna entre o ambiente 3D e a visualização espelhada da câmera com esqueletos. A câmera só é ativada após a interação e a permissão do navegador. No modo câmera, a renderização 3D fica suspensa. A imagem passa pelo worker facial, que aplica uma máscara opaca compacta ao retângulo de cada rosto detectado, com margem lateral de 13%, superior de 19% e inferior de 13%. Uma cópia do mesmo quadro usado na inferência das mãos é enviada ao detector facial, e a composição só é publicada quando os dois resultados correspondem ao mesmo timestamp. Os esqueletos mantêm os 21 pontos de IA e os 47 pontos derivados. Há no máximo um quadro facial em processamento, sem fila crescente. Caso não haja detecção facial, haja erro ou a imagem protegida fique desatualizada, apenas os esqueletos permanecem. A opção Somente mãos continua sendo a única que não exibe nenhum pixel da câmera; a detecção facial pode falhar, especialmente com oclusões, iluminação ruim ou várias pessoas. A visualização protegida pode ter menor FPS que a câmera bruta, conforme o custo dos dois modelos. Testes simulados verificaram cobertura da caixa detectada, ausência de imagem sem detecção, fechamento de bitmaps e sincronização nas duas ordens de conclusão. Câmera física e implantação pública ainda não verificadas.

### Revisão do modo câmera: desfoque e latência

O modo câmera agora utiliza desfoque localizado forte em vez de retângulos opacos. A máscara segue os limites do rosto detectado com margens pequenas (3,5% laterais e inferiores, 5,5% superiores). A validação usa confiança mínima de 0,60, proporção da caixa, geometria dos olhos, nariz e boca e confirmação entre quadros consecutivos, reduzindo falsos positivos em mãos. Se a validação falhar, o vídeo protegido é ocultado e os esqueletos continuam. O desfoque não garante anonimização.

A captura facial é independente da captura das mãos. O worker facial recebe uma imagem com até 640 px de largura e faz a detecção a até 256 px; há somente uma inferência facial em andamento, com intervalo adaptativo de acordo com o custo do rastreador. Os esqueletos usam imediatamente o resultado mais recente das mãos, sem aguardar o rosto ou copiar um bitmap para o detector facial no caminho crítico. Essa escolha pode produzir pequeno desalinhamento em movimentos rápidos, mas evita a espera obrigatória entre os modelos. O modo câmera continua sem renderização WebGL. FPS do vídeo protegido e detecções/s das mãos são contabilizados separadamente.

Testes simulados: confirmação facial consecutiva, rejeição de geometria facial inválida, ausência de imagem sem detecção e fechamento dos bitmaps. Sintaxe e independência do caminho crítico verificadas; FPS, precisão e qualidade visual reais ainda exigem câmera física.

### Legendas ao vivo

No modo câmera, o botão CC ativa o reconhecimento de fala em português brasileiro (Web Speech API, incluindo a implementação prefixada disponível em alguns navegadores). As palavras aparecem na parte inferior da cena, inclusive durante resultados provisórios. A legenda é limitada às últimas 24 palavras e desaparece após 4,2 segundos sem atualização. A captura de voz é opt-in, exige autorização do microfone e informa que o navegador pode processar áudio online. O aplicativo não grava áudio nem persiste transcrições. Ao desativar CC, sair do modo câmera, desligar a câmera ou ocultar/fechar a página, o reconhecimento é interrompido. A disponibilidade e o atraso dependem do navegador e do serviço de voz. Não é executado outro modelo de IA de voz junto aos workers visuais. Testes simulados verificaram ativação, recusa de consentimento, atualização de resultados provisórios, limite de texto e interrupção. Microfone físico ainda não testado.

## Laboratório 3D — interação física

Em Ajustes → Interação → Laboratório 3D, as mãos anatômicas ou em blocos e um cubo compartilham o mesmo sistema de coordenadas tridimensional. O motor Cannon-es 0.20.0 é carregado apenas ao entrar no laboratório. O cubo é um corpo rígido com massa, gravidade, inércia, atrito e restituição, simulado em passos fixos de 1/90 s. Cada mão possui 35 esferas cinemáticas ligadas às falanges e palma, com colisão contra o cubo; as mãos não colidem entre si. Contatos em lados opostos de grupos de dedos distintos criam uma restrição rígida em relação à palma, preservando o deslocamento e orientação do cubo. A sustentação não depende de reconhecimento de pinça nem de raycast na imagem. A restrição é removida quando a oposição dos dedos deixa de existir ou a mão desaparece; o cubo volta a cair. Uma mão por vez sustenta o cubo; a outra pode colidir com ele. Durante a sustentação, os colisores da mão que segura são desativados para evitar forças conflitantes com a restrição. O modelo não simula deformação dos tecidos ou feedback tátil.

A profundidade usa uma referência compartilhada, calibrada automaticamente na primeira detecção e ajustável no botão Calibrar distância das mãos. Com uma única webcam, a posição Z absoluta é estimada pelo tamanho aparente e a profundidade relativa dos landmarks, não medida por um sensor de profundidade. Anéis no chão ajudam a comparar a posição espacial das mãos e do cubo. O botão Redefinir devolve o cubo à posição inicial. O modo câmera e os modos anteriores foram preservados.

Validação realizada: sintaxe, IDs de interface, oposição de superfícies em X e Z, rejeição de contatos no mesmo dedo, em faces adjacentes ou fora da profundidade do cubo. A execução do motor CDN, física no navegador e precisão com webcam real ainda precisam ser testadas.

### Revisão de estabilidade — dezembro de 2026

O MediaPipe permanece como backend por ser compatível com webcam comum e execução em worker. A reconstrução do laboratório agora estima uma escala de profundidade pela mediana de sete relações entre distâncias da palma na imagem e suas projeções nos landmarks 3D, com fallback para o tamanho aparente. O filtro temporal em log-escala rejeita saltos isolados de profundidade e aceita mudanças persistentes. A estabilização anatômica limita variações no comprimento das falanges sem bloquear a direção observada. A associação esquerda/direita usa o instante de captura e a previsão de movimento; a renderização não precisa esperar a inferência.

O laboratório confirma a oposição de dedos em dois resultados distintos do detector antes de criar a restrição. Durante uma perda breve, mantém a última pose por 140–280 ms (dependendo da taxa de amostragem), sem permitir novas pegadas ou colisões de uma mão desatualizada. Perdas mais longas soltam o objeto. O broadphase SAP reduz candidatos à colisão. O agendamento cancela callbacks de vídeo pendentes antes de registrar outro. A câmera virtual continua independente da pose física.

Referências técnicas (implementação própria, sem transplante de código):
- MediaPipe Hand Landmarker: https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker
- One Euro Filter, Casiez, Roussel e Vogel: https://github.com/casiez/OneEuroFilter
- Reconstrução monocular e calibração: https://github.com/ferrolho/hand-tracking-experiments
- Interação por contato e sustentação: https://github.com/ultraleap/UnityPlugin e https://docs.ultraleap.com/xr-and-tabletop/xr/unity/plugin/features/physical-hands.html
- Triangulação métrica com duas webcams (alternativa futura, não integrada): https://github.com/NavehBrenner/stereohand

Validação sintética: invariância da escala projetada durante rotação, rejeição de pico isolado, aceitação de deslocamento persistente, associação em cruzamento de mãos, sintaxe e IDs. O sistema não mede profundidade absoluta; as melhorias não implicam aumento comprovado de FPS nem estabilidade validada com câmera física.
